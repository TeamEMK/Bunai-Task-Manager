// ══════════════════════════════════════════════════════
// VENDOR PO (/api/vendor-pos) - what the team issues to a vendor.
//
// A PO is a vendor from the Vendor Name book, the date (today unless changed)
// and as many particulars as there are, each with a quantity, a unit and an
// optional remark. The total quantity is the particulars' quantities added
// up, worked out here so the list and the PO always agree with the lines.
//
// The vendor's name and company are kept on the PO as they were when it was
// made: a vendor renamed later does not rewrite a PO already sent.
// ══════════════════════════════════════════════════════
const express = require('express');
const { db } = require('../db/pool');
const { requireAuth, requireAdmin, requirePage } = require('../middleware/auth');
const { asyncRoute, httpError } = require('../middleware/errors');
const vendorPoPdf = require('../services/vendorPoPdf');
const multer = require('multer');
const google = require('../services/google');
const { changesOf, logChange, historyRows } = require('../services/editHistory');

const router = express.Router();
const PAGE = requirePage('vendorpo');

// ── Edit history ("History" button) ──────────────────
const LOG_COLS = ['vendor_id', 'po_date', 'valid_from', 'valid_upto', 'merchandiser', 'notes', 'gst_rate'];
const LOG_LABELS = {
  vendor_id: 'Vendor', po_date: 'PO date', valid_from: 'Valid from', valid_upto: 'Valid upto',
  merchandiser: 'Merchandiser', notes: 'Notes', gst_rate: 'GST rate',
};
const LOG_MONEY = ['gst_rate'];

const UNITS = ['pcs', 'mtr', 'kg', 'set', 'roll', 'dozen'];
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const TODAY_IST = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const poNo = (id) => 'BUN-PO-' + String(id).padStart(4, '0');
// Blank is blank; "25", "25.5" and "1,000" are numbers; anything else is refused.
const qtyOf = (v) => {
  const t = String(v == null ? '' : v).replace(/,/g, '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : NaN;
};
const num = (v) => (v == null ? null : Number(v));
const round2 = (n) => Math.round(n * 100) / 100;
// A photo is a link (the Drive link the upload gave back); anything else is no photo.
const linkOf = (v) => { const t = clip(v, 1000); return /^https?:\/\//.test(t) ? t : ''; };
// A price: blank is blank, "1,250.50" is a number, anything else is refused (NaN).
const moneyOf = (v) => {
  const t = String(v == null ? '' : v).replace(/[,₹\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? round2(n) : NaN;
};

async function whoAmI(req) {
  const me = await db.one('SELECT name FROM users WHERE id = ?', [req.session.userId]).catch(() => null);
  return clip((me && me.name) || req.session.name || '', 120);
}

async function fromBody(b) {
  const vendorId = parseInt(b.vendor_id, 10);
  if (!vendorId) throw httpError(400, 'Pick the vendor.');
  const v = await db.one('SELECT id, vendor_name, company FROM vendor_book WHERE id = ?', [vendorId]);
  if (!v) throw httpError(400, 'That vendor is no longer in the Vendor Name list.');
  const date = isYmd(b.po_date) ? b.po_date : TODAY_IST();
  const lines = [];
  (Array.isArray(b.lines) ? b.lines : []).slice(0, 500).forEach((l, i) => {
    const particular = clip(l.particular, 255), fabric = clip(l.fabric, 255), remarks = clip(l.remarks, 500);
    // Barcode, HSN, design no. and qty/set are kept only so an older PO's saved
    // lines still read back whole - the form no longer asks for them.
    const text = { barcode: clip(l.barcode, 60), hsn: clip(l.hsn, 20), colour: clip(l.colour, 60), size: clip(l.size, 40), design_no: clip(l.design_no, 80) };
    const qty = qtyOf(l.qty), qtyPerSet = qtyOf(l.qty_per_set), mrp = moneyOf(l.mrp), rate = moneyOf(l.rate);
    // A row left empty is not a particular.
    if (!particular && !fabric && !remarks && qty === null && rate === null && !Object.values(text).some(Boolean) && !linkOf(l.image_url)) return;
    if (!particular) throw httpError(400, 'Line ' + (i + 1) + ': write the style no.');
    for (const [name, v] of [['quantity', qty], ['qty per set', qtyPerSet], ['MRP', mrp], ['rate', rate]]) {
      if (Number.isNaN(v)) throw httpError(400, 'Line ' + (i + 1) + ': the ' + name + ' is not a number.');
    }
    lines.push({ particular, fabric, ...text, image_url: linkOf(l.image_url), qty_per_set: qtyPerSet, mrp, qty, unit: UNITS.includes(l.unit) ? l.unit : '', rate,
      amount: qty != null && rate != null ? round2(qty * rate) : null, remarks });
  });
  if (!lines.length) throw httpError(400, 'Add at least one particular.');
  const counted = lines.filter(l => l.qty != null);
  const total = counted.length ? Math.round(counted.reduce((s, l) => s + l.qty, 0) * 1000) / 1000 : null;
  // The money: the lines' amounts, GST on top at the rate asked for, and the net
  // rounded to a whole rupee as the layout shows ("Rounded Off"). No GST rate, no
  // GST line; no rates on the lines, no money at all (an older, quantity-only PO).
  const gstRate = moneyOf(b.gst_rate);
  if (Number.isNaN(gstRate) || (gstRate != null && gstRate > 100)) throw httpError(400, 'The GST rate is not a valid percent.');
  const priced = lines.filter(l => l.amount != null);
  const subtotal = priced.length ? round2(priced.reduce((t, l) => t + l.amount, 0)) : null;
  const gstAmount = subtotal != null && gstRate != null ? round2(subtotal * gstRate / 100) : null;
  const exact = subtotal == null ? null : subtotal + (gstAmount || 0);
  const net = exact == null ? null : Math.round(exact);
  const ymdOrNull = (x) => (isYmd(x) ? x : null);
  return {
    vendor_id: v.id, vendor_name: v.vendor_name,
    // The company as typed on the PO, else the one in the book.
    vendor_company: clip(b.vendor_company, 200) || v.company || '',
    po_date: date, valid_from: ymdOrNull(b.valid_from), valid_upto: ymdOrNull(b.valid_upto),
    merchandiser: clip(b.merchandiser, 120), notes: clip(b.notes, 2000), total_qty: total,
    front_image: linkOf(b.front_image), back_image: linkOf(b.back_image),
    gst_rate: gstRate, subtotal, gst_amount: gstAmount, round_off: exact == null ? null : round2(net - exact), net_amount: net, lines,
  };
}

async function writeLines(poId, lines) {
  await db.query('DELETE FROM vendor_po_lines WHERE po_id = ?', [poId]);
  await db.query(
    `INSERT INTO vendor_po_lines (po_id, position, particular, fabric, barcode, hsn, colour, size, design_no, qty_per_set, mrp,
                                  qty, unit, rate, amount, remarks, image_url) VALUES ?`,
    [lines.map((l, i) => [poId, i + 1, l.particular, l.fabric, l.barcode, l.hsn, l.colour, l.size, l.design_no, l.qty_per_set, l.mrp,
      l.qty, l.unit, l.rate, l.amount, l.remarks, l.image_url])]);
}

// The list, newest first, and the vendors to pick from (this page may be
// granted without the Vendor Name page, so it brings its own list).
router.get('/vendor-pos', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const [rows, vendors] = await Promise.all([
    db.rows(
      `SELECT p.id, p.po_no, p.vendor_id, p.vendor_name, p.vendor_company,
              DATE_FORMAT(p.po_date, '%Y-%m-%d') AS po_date, p.total_qty, p.net_amount, p.notes,
              p.created_by_name, p.updated_by_name,
              DATE_FORMAT(p.updated_at + INTERVAL 330 MINUTE, '%e %b %Y, %l:%i %p') AS updated,
              (SELECT COUNT(*) FROM vendor_po_lines l WHERE l.po_id = p.id) AS line_count,
              (SELECT GROUP_CONCAT(l.particular ORDER BY l.position SEPARATOR ' · ') FROM vendor_po_lines l WHERE l.po_id = p.id) AS particulars
         FROM vendor_pos p ORDER BY p.po_date DESC, p.id DESC LIMIT 2000`),
    db.rows('SELECT id, vendor_name AS name, company, gstin FROM vendor_book ORDER BY vendor_name'),
  ]);
  res.json({
    units: UNITS, today: TODAY_IST(), vendors,
    rows: rows.map(r => ({ ...r, total_qty: num(r.total_qty), net_amount: num(r.net_amount), line_count: Number(r.line_count) || 0, particulars: r.particulars || '' })),
  });
}));

router.get('/vendor-pos/:id', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const p = await db.one(
    `SELECT p.id, p.po_no, p.vendor_id, p.vendor_name, p.vendor_company,
            DATE_FORMAT(p.po_date, '%Y-%m-%d') AS po_date, p.total_qty, p.notes, p.created_by_name, p.updated_by_name,
            DATE_FORMAT(p.valid_from, '%Y-%m-%d') AS valid_from, DATE_FORMAT(p.valid_upto, '%Y-%m-%d') AS valid_upto, p.merchandiser,
            p.gst_rate, p.subtotal, p.gst_amount, p.round_off, p.net_amount, p.front_image, p.back_image,
            DATE_FORMAT(p.updated_at + INTERVAL 330 MINUTE, '%e %b %Y, %l:%i %p') AS updated
       FROM vendor_pos p WHERE p.id = ?`, [id]);
  if (!p) throw httpError(404, 'That PO is no longer on the list.');
  const lines = await db.rows('SELECT particular, fabric, barcode, hsn, colour, size, design_no, qty_per_set, mrp, qty, unit, rate, amount, remarks, image_url FROM vendor_po_lines WHERE po_id = ? ORDER BY position, id', [id]);
  res.json({ ...p, total_qty: num(p.total_qty), gst_rate: num(p.gst_rate), subtotal: num(p.subtotal), gst_amount: num(p.gst_amount),
    round_off: num(p.round_off), net_amount: num(p.net_amount), lines: lines.map(l => ({ ...l, qty: num(l.qty), qty_per_set: num(l.qty_per_set), mrp: num(l.mrp), rate: num(l.rate), amount: num(l.amount) })) });
}));

// The PO as a PDF on the letterhead, downloaded. The vendor's address and phone
// come from the Vendor Name book as it is now; the name and company are the PO's.
router.get('/vendor-pos/:id/pdf', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const p = await db.one(
    `SELECT p.po_no, p.vendor_id, p.vendor_name, p.vendor_company, DATE_FORMAT(p.po_date, '%Y-%m-%d') AS po_date,
            DATE_FORMAT(p.valid_from, '%Y-%m-%d') AS valid_from, DATE_FORMAT(p.valid_upto, '%Y-%m-%d') AS valid_upto, p.merchandiser,
            p.gst_rate, p.subtotal, p.gst_amount, p.round_off, p.net_amount, p.front_image, p.back_image,
            p.notes, p.total_qty, v.address AS vendor_address, v.phone AS vendor_phone, v.gstin AS vendor_gstin
       FROM vendor_pos p LEFT JOIN vendor_book v ON v.id = p.vendor_id WHERE p.id = ?`, [id]);
  if (!p) throw httpError(404, 'That PO is no longer on the list.');
  const lines = await db.rows('SELECT particular, fabric, barcode, hsn, colour, size, design_no, qty_per_set, mrp, qty, unit, rate, amount, remarks, image_url FROM vendor_po_lines WHERE po_id = ? ORDER BY position, id', [id]);
  const po = { ...p, total_qty: num(p.total_qty), gst_rate: num(p.gst_rate), subtotal: num(p.subtotal), gst_amount: num(p.gst_amount),
    round_off: num(p.round_off), net_amount: num(p.net_amount), lines: lines.map(l => ({ ...l, qty: num(l.qty), qty_per_set: num(l.qty_per_set), mrp: num(l.mrp), rate: num(l.rate), amount: num(l.amount) })) };
  const pdf = await vendorPoPdf.render(po);
  const name = vendorPoPdf.fileName(po).replace(/[^\w. -]/g, '_');
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', (req.query.view ? 'inline' : 'attachment') + '; filename="' + name + '"');
  res.send(pdf);
}));

// A photo for the PO, to the client's Drive folder; the link comes back to be kept on the item or on the PO.
// The browser shrinks it first; this limit is a backstop under Vercel's 4.5 MB request cap.
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });
router.post('/vendor-pos/image', requireAuth, PAGE, (req, res, next) => {
  photoUpload.single('file')(req, res, (err) => {
    if (!err) return next();
    const big = err.code === 'LIMIT_FILE_SIZE';
    res.status(big ? 413 : 400).json({ error: big ? 'That photo is too large - keep it under 4 MB.' : err.message });
  });
}, asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, 'Choose a photo to upload.');
  if (!/^image\//i.test(req.file.mimetype || '')) throw httpError(400, 'That file is not an image.');
  try {
    res.json({ url: await google.uploadToDrive(req.file.buffer, req.file.originalname, req.file.mimetype, 'PO') });
  } catch (e) {
    throw httpError(502, 'Could not upload the photo to Drive: ' + (e.message || e));
  }
}));

router.post('/vendor-pos', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const p = await fromBody(req.body || {});
  const name = await whoAmI(req);
  const [ins] = await db.query(
    `INSERT INTO vendor_pos (vendor_id, vendor_name, vendor_company, po_date, valid_from, valid_upto, merchandiser, notes, total_qty,
                             front_image, back_image, gst_rate, subtotal, gst_amount, round_off, net_amount,
                             created_by, created_by_name, updated_by_name, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
    [p.vendor_id, p.vendor_name, p.vendor_company, p.po_date, p.valid_from, p.valid_upto, p.merchandiser || name, p.notes, p.total_qty,
     p.front_image, p.back_image, p.gst_rate, p.subtotal, p.gst_amount, p.round_off, p.net_amount, req.session.userId, name, name]);
  await db.query('UPDATE vendor_pos SET po_no = ? WHERE id = ?', [poNo(ins.insertId), ins.insertId]);
  await writeLines(ins.insertId, p.lines);
  await logChange('vendor_po_log', 'po_id', ins.insertId, 'added', null, req.session.userId, name);
  res.json({ id: ins.insertId, po_no: poNo(ins.insertId) });
}));

router.put('/vendor-pos/:id', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  // The three dates come back as JS Date objects unless formatted - compared
  // or shown raw they'd read as "Tue Dec 15 2026 00:00:00 GMT+0530 (India...)".
  const existing = await db.one(
    `SELECT vendor_id, DATE_FORMAT(po_date, '%Y-%m-%d') po_date, DATE_FORMAT(valid_from, '%Y-%m-%d') valid_from,
            DATE_FORMAT(valid_upto, '%Y-%m-%d') valid_upto, merchandiser, notes, gst_rate, vendor_name
       FROM vendor_pos WHERE id = ?`, [id]);
  if (!existing) throw httpError(404, 'That PO is no longer on the list.');
  const p = await fromBody(req.body || {});
  const name = await whoAmI(req);
  const vendorNameOf = { [existing.vendor_id]: existing.vendor_name, [p.vendor_id]: p.vendor_name };
  const changes = changesOf(LOG_COLS, LOG_LABELS, LOG_MONEY, existing, p,
    (c, v) => (c === 'vendor_id' && v ? vendorNameOf[v] || '#' + v : undefined));
  await db.query(
    `UPDATE vendor_pos SET vendor_id=?, vendor_name=?, vendor_company=?, po_date=?, valid_from=?, valid_upto=?, merchandiser=?, notes=?, total_qty=?, front_image=?, back_image=?,
            gst_rate=?, subtotal=?, gst_amount=?, round_off=?, net_amount=?, updated_by_name=?, updated_at=UTC_TIMESTAMP() WHERE id=?`,
    [p.vendor_id, p.vendor_name, p.vendor_company, p.po_date, p.valid_from, p.valid_upto, p.merchandiser, p.notes, p.total_qty,
     p.front_image, p.back_image, p.gst_rate, p.subtotal, p.gst_amount, p.round_off, p.net_amount, name, id]);
  if (changes.length) await logChange('vendor_po_log', 'po_id', id, 'edited', changes, req.session.userId, name);
  await writeLines(id, p.lines);
  res.json({ success: true });
}));

// Deleting a PO that may already be with a vendor is an Admin's call, as
// deleting a vendor is.
router.delete('/vendor-pos/:id', requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const name = await whoAmI(req);
  await db.query('DELETE FROM vendor_po_lines WHERE po_id = ?', [id]);
  await db.query('DELETE FROM vendor_pos WHERE id = ?', [id]);
  await logChange('vendor_po_log', 'po_id', id, 'deleted', null, req.session.userId, name);
  res.json({ success: true });
}));

router.get('/vendor-pos/:id/history', requireAuth, PAGE, asyncRoute(async (req, res) => {
  res.json({ rows: await historyRows('vendor_po_log', 'po_id', parseInt(req.params.id, 10)) });
}));

module.exports = router;
