// ══════════════════════════════════════════════════════
// INVENTORY AGEING (/api/ageing) - how long the stock on hand has been lying in the warehouse.
//
// One row per SKU and inward batch: the stock held now, the day that stock came in, its age in
// days, and the bucket that age falls in (0-30 Fresh ... 365+ Dead Stock). The columns are the
// client's template (10 Dec 2026): SKU, product, category, size, colour, warehouse, inward date,
// quantity, cost price, stock value, last sale date, last 30 days sales, ageing days, bucket.
//
// Where the inward date comes from. Unicommerce tells us only what is on hand now, never when
// a batch came in, so:
//   - Batches the team enters (here, or by Excel) are used first.
//   - Stock they do not cover is dated from the daily stock history: each day the quantity went
//     up is an inward of that many units, and the stock now is taken to be the newest of them
//     (the oldest are sold first). That history starts on 5 Oct 2026, so stock already there
//     that day is dated "on or before 5 Oct" and marked so; it is at least that old.
// Every row says which of the two it is.
//
// Cost price is Sampling's (final costing, else the vendor's, else internal) for the SKU's style.
// ══════════════════════════════════════════════════════
const express = require('express');
const multer = require('multer');
const ExcelJS = require('exceljs');
const { db } = require('../db/pool');
const { requireAuth, requireAdmin, requirePage } = require('../middleware/auth');
const { asyncRoute, httpError } = require('../middleware/errors');
const skuGroup = require('../services/skuGroup');
const { changesOf, logChange, historyRows } = require('../services/editHistory');

const router = express.Router();
const PAGE = requirePage('ageing');

// ── Edit history ("History" button) - the challan/GRN's own header fields.
// What came in per SKU (grn_lines) is not diffed line by line, same as every
// other list with this button.
const GRN_LOG_COLS = ['vendor_id', 'receive_date', 'inward_date', 'note', 'vendor_challan_no', 'vendor_invoice_no', 'colour', 'qc_status'];
const GRN_LOG_LABELS = {
  vendor_id: 'Vendor', receive_date: 'Received on', inward_date: 'Inward date', note: 'Note',
  vendor_challan_no: "Vendor's challan no.", vendor_invoice_no: 'Vendor invoice no.', colour: 'Colour', qc_status: 'Status',
};

const HIDDEN_WH = 'MYNTRA_GUJRAT';   // no longer worked on, holds no stock
const BUCKETS = [
  [30, 'Fresh'], [60, 'Normal'], [90, 'Slow Moving'], [120, 'Ageing'], [180, 'High Ageing'], [365, 'Critical'],
];
const bucketOf = (days) => { for (const [max, name] of BUCKETS) if (days <= max) return name; return 'Dead Stock'; };
const BUCKET_NAMES = [...BUCKETS.map(b => b[1]), 'Dead Stock'];

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
const sampleKey = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

// Newest batch first takes the stock (the oldest has been sold): returns the pieces used and what is left over.
function allocate(batches, qty) {
  const out = [];
  let left = qty;
  for (const b of [...batches].sort((a, c) => (a.date < c.date ? 1 : a.date > c.date ? -1 : 0))) {
    if (left <= 0) break;
    const take = Math.min(left, b.qty);
    if (take > 0) out.push({ ...b, qty: take });
    left -= take;
  }
  return { used: out, left };
}

// The worked-out rows are kept for a minute: the page asks again at every keystroke, filter and click, the
// figures move eight times a day, and working them out takes a few seconds. Saving a GRN or a batch clears it.
let _built = null;
const bust = () => { _built = null; };
async function build() {
  if (_built && Date.now() - _built.at < 60000) return _built.value;
  const value = await buildFresh();
  _built = { at: Date.now(), value };
  return value;
}
async function buildFresh() {
  try { await autoInwardPending(); } catch (e) { console.error('⚠️ GRN auto-inward:', e.message); }
  const stock = await db.rows(
    "SELECT sku, warehouse, qty FROM ims_inventory WHERE qty > 0 AND warehouse <> ?", [HIDDEN_WH]);
  const today = ymd((await db.one("SELECT DATE_FORMAT(UTC_TIMESTAMP() + INTERVAL 330 MINUTE, '%Y-%m-%d') d")).d);
  const skus = [...new Set(stock.map(s => s.sku))];
  const items = new Map(), sales = new Map(), dailyBy = new Map(), batchBy = new Map(), returnsBy = new Map();
  let firstDay = today;

  // Last sale and the last 30 days' sales, for every SKU in one pass. Bounded to the last year: the orders
  // view is a union over half a million lines and looking each SKU up in all of it took twenty seconds
  // (a single pass over the last year takes under one). A SKU that has not sold in a year shows no last sale.
  for (const r of await db.rows(
    `SELECT sku, DATE_FORMAT(MAX(order_date) + INTERVAL 330 MINUTE, '%Y-%m-%d') last_sale,
            SUM(CASE WHEN order_date >= UTC_TIMESTAMP() - INTERVAL 30 DAY THEN order_qty ELSE 0 END) s30
       FROM ims_order_items WHERE order_date >= UTC_TIMESTAMP() - INTERVAL 365 DAY AND LOWER(status) <> 'cancelled' AND sku <> '' GROUP BY sku`)) sales.set(r.sku, r);

  for (const part of chunks(skus, 800)) {
    const ph = part.map(() => '?').join(',');
    for (const r of await db.rows(`SELECT sku, name, category_name FROM uni_items WHERE sku IN (${ph})`, part)) items.set(r.sku, r);
    for (const r of await db.rows(
      `SELECT sku, facility, DATE_FORMAT(day, '%Y-%m-%d') day, inventory FROM uni_inventory_daily
        WHERE sku IN (${ph}) ORDER BY sku, facility, day`, part)) {
      const k = r.sku + '|' + r.facility;
      if (!dailyBy.has(k)) dailyBy.set(k, []);
      dailyBy.get(k).push(r);
      if (r.day < firstDay) firstDay = r.day;
    }
    for (const r of await db.rows(
      `SELECT b.id, b.sku, b.warehouse, DATE_FORMAT(b.inward_date, '%Y-%m-%d') inward_date, DATE_FORMAT(b.receive_date, '%Y-%m-%d') receive_date,
              b.qty, b.note, g.grn_no
         FROM stock_batches b LEFT JOIN grns g ON g.id = b.grn_id WHERE b.sku IN (${ph})`, part)) {
      const k = r.sku + '|' + r.warehouse;
      if (!batchBy.has(k)) batchBy.set(k, []);
      batchBy.get(k).push({ date: r.inward_date, qty: num(r.qty), source: 'Entered', receive: r.receive_date || '', note: r.note || '', grn: r.grn_no || '', id: r.id });
    }
  }

  // Customer returns coming back into stock: a rise in quantity that a return explains is not a new inward -
  // the unit keeps its original inward date. Only the SKUs whose stock ever rose after the first day need
  // their returns looked up (the rest cannot be affected), which keeps this to a few hundred SKUs.
  const rose = new Set();
  for (const [k, arr] of dailyBy) {
    let prev = 0, first = true;
    for (const d of arr) { const inv = num(d.inventory); if (inv > prev && !first) { rose.add(k.split('|')[0]); break; } prev = inv; first = false; }
  }
  try {
    for (const part of chunks([...rose], 400)) {
      for (const r of await db.rows(
        `SELECT ri.sku, DATE_FORMAT(rr.return_date + INTERVAL 330 MINUTE, '%Y-%m-%d') d, SUM(ri.return_qty) q
           FROM ims_return_items ri JOIN ims_returns rr ON rr.return_no = ri.return_no
          WHERE ri.sku IN (${part.map(() => '?').join(',')}) AND rr.return_date >= '2026-09-25' GROUP BY ri.sku, d`, part)) {
        if (!returnsBy.has(r.sku)) returnsBy.set(r.sku, new Map());
        returnsBy.get(r.sku).set(r.d, num(r.q));
      }
    }
  } catch (_) { /* no returns tables: nothing to take off */ }

  // The colours the team filled in for each style (kurta, pant, dupatta).
  const colours = new Map();
  try { for (const c of await db.rows('SELECT style, kurta, pant, dupatta FROM style_colours')) colours.set(c.style, c); } catch (_) { /* no table yet */ }

  // Sampling's cost by style.
  const cost = new Map();
  try {
    for (const x of await db.rows('SELECT style_id, final_costing, costing_vendor, costing_us FROM sample_styles')) {
      cost.set(sampleKey(x.style_id), num(x.final_costing) || num(x.costing_vendor) || num(x.costing_us) || null);
    }
  } catch (_) { /* no Sampling table */ }

  const rows = [];
  for (const s of stock) {
    const k = s.sku + '|' + s.warehouse;
    const qty = num(s.qty);
    // The daily history: each rise in quantity is an inward of that many units.
    const est = [];
    let prev = 0, first = true;
    const pool = new Map(returnsBy.get(s.sku) || []);       // returned units not yet matched to a rise in stock
    const dayBefore = (day) => ymd(new Date(Date.parse(day + 'T00:00:00Z') - 86400000));
    for (const d of dailyBy.get(k) || []) {
      const inv = num(d.inventory);
      let rise = inv - prev;
      if (rise > 0 && !first) {
        for (const day of [d.day, dayBefore(d.day)]) {            // a return is put away the day it is processed or the next
          const have = pool.get(day) || 0, take = Math.min(have, rise);
          if (take > 0) { pool.set(day, have - take); rise -= take; }
        }
      }
      if (rise > 0) est.push({ date: d.day, qty: rise, source: 'Estimated', early: first && d.day === firstDay });
      prev = inv; first = false;
    }
    // Stock the team entered is not also counted from the history: the rise it caused (the same day or
    // the day either side) is taken off the estimate.
    const entered = batchBy.get(k) || [];
    for (const b of entered) {
      let left = b.qty;
      for (const e of est.filter(x => Math.abs(daysBetween(x.date, b.date)) <= 1)
        .sort((x, y) => Math.abs(daysBetween(x.date, b.date)) - Math.abs(daysBetween(y.date, b.date)))) {
        const take = Math.min(e.qty, left); e.qty -= take; left -= take;
        if (left <= 0) break;
      }
    }
    const ent = allocate(entered, qty);
    const fromHist = ent.left > 0 ? allocate(est, ent.left) : { used: [], left: 0 };
    const pieces = [...ent.used, ...fromHist.used];
    // Stock the history does not account for at all is at least as old as the history.
    if (fromHist.left > 0) pieces.push({ date: firstDay, qty: fromHist.left, source: 'Estimated', early: true });

    const it = items.get(s.sku) || {};
    const sp = skuGroup.splitSize(s.sku);
    const base = sp.base || [];
    const col = colours.get(skuGroup.styleKey(s.sku)) || {};
    const unit = cost.get(sampleKey(skuGroup.styleKey(s.sku))) || null;
    const sl = sales.get(s.sku) || {};
    for (const p of pieces) {
      const age = Math.max(0, daysBetween(p.date, today));
      rows.push({
        sku: s.sku, product: it.name || '', category: it.category_name || '', size: sp.size || '', kurta: col.kurta || '', pant: col.pant || '', dupatta: col.dupatta || '',
        warehouse: s.warehouse, inward_date: p.date, early: !!p.early, source: p.source, qty: p.qty,
        receive_date: p.receive || '', grn: p.grn || '', note: p.note || '', batch_id: p.id || null,
        cost: unit, value: unit == null ? null : Math.round(p.qty * unit * 100) / 100,
        last_sale: sl.last_sale || '', sales30: num(sl.s30), age_days: age, bucket: bucketOf(age),
      });
    }
  }
  return { rows, today, historyFrom: firstDay };
}

// The filters, as the page and the Excel download both send them.
function filtered(all, q) {
  const text = clip(q.q, 120).toLowerCase();
  const bucket = BUCKET_NAMES.includes(q.bucket) ? q.bucket : '';
  const min = q.min === '' || q.min == null ? null : Number(q.min);
  const max = q.max === '' || q.max == null ? null : Number(q.max);
  const base = all.filter(r =>
    (!text || r.sku.toLowerCase().includes(text) || r.product.toLowerCase().includes(text) || r.category.toLowerCase().includes(text))
    && (!q.warehouse || r.warehouse === q.warehouse)
    && (!q.source || r.source === q.source)
    && (min == null || !Number.isFinite(min) || r.age_days >= min)
    && (max == null || !Number.isFinite(max) || r.age_days <= max));
  // The bucket cards count everything but the bucket chosen, so they stay choosable.
  return { base, rows: bucket ? base.filter(r => r.bucket === bucket) : base };
}

// One group per style (every size and colour of one design), as the Stock page clubs them: the
// units, their value, and the average age of the units - each unit counts, so a style with 40
// units 10 days old and 2 units 200 days old reads as about 20 days, not 105.
function groupRows(rows) {
  const by = new Map();
  for (const r of rows) {
    const key = skuGroup.styleKey(r.sku);
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r);
  }
  const groups = [];
  for (const [style, members] of by) {
    const qty = members.reduce((t, r) => t + r.qty, 0);
    const avg = qty ? members.reduce((t, r) => t + r.age_days * r.qty, 0) / qty : 0;
    const costs = [...new Set(members.map(r => r.cost).filter(c => c != null))];
    const dates = members.map(r => r.inward_date).sort();
    const sales = members.map(r => r.last_sale).filter(Boolean).sort();
    groups.push({
      style, kurta: members[0].kurta, pant: members[0].pant, dupatta: members[0].dupatta, product: members[0].product.replace(/\s*-\s*[A-Z0-9]{1,5}$/i, ''), category: members[0].category,
      skus: new Set(members.map(r => r.sku)).size, rows: members.length, qty,
      value: members.some(r => r.value != null) ? members.reduce((t, r) => t + (r.value || 0), 0) : null,
      cost: costs.length === 1 ? costs[0] : null,
      oldest: dates[0], newest: dates[dates.length - 1], early: members.some(r => r.early),
      last_sale: sales.length ? sales[sales.length - 1] : '', sales30: members.reduce((t, r) => t + r.sales30, 0),
      avg_age: Math.round(avg), oldest_age: Math.max(...members.map(r => r.age_days)), bucket: bucketOf(avg),
      members: members.sort((a, b) => b.age_days - a.age_days || a.sku.localeCompare(b.sku)),
    });
  }
  return groups.sort((a, b) => b.avg_age - a.avg_age || a.style.localeCompare(b.style));
}

router.get('/ageing', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const data = await build();
  const { base, rows } = filtered(data.rows, req.query);
  const summary = BUCKET_NAMES.map(name => {
    const m = base.filter(r => r.bucket === name);
    return { bucket: name, rows: m.length, units: m.reduce((s, r) => s + r.qty, 0), value: m.reduce((s, r) => s + (r.value || 0), 0) };
  });
  const sorted = rows.sort((a, b) => b.age_days - a.age_days || a.sku.localeCompare(b.sku));
  const rti = await db.one(`SELECT COUNT(*) n, AVG(DATEDIFF(inward_date, receive_date)) avg_days FROM grns WHERE inward_date IS NOT NULL`);
  const receiveToInward = { n: Number(rti.n) || 0, avg: rti.avg_days == null ? null : Math.round(Number(rti.avg_days) * 10) / 10 };
  if (req.query.group === '1') {
    const groups = groupRows(sorted);
    return res.json({
      today: data.today, historyFrom: data.historyFrom, total: sorted.length, groupCount: groups.length, bucketNames: BUCKET_NAMES, summary, receiveToInward,
      warehouses: [...new Set(data.rows.map(r => r.warehouse))].sort(),
      groups: groups.slice(0, 400), truncated: groups.length > 400,
    });
  }
  res.json({
    today: data.today, historyFrom: data.historyFrom, total: sorted.length, bucketNames: BUCKET_NAMES, summary, receiveToInward,
    warehouses: [...new Set(data.rows.map(r => r.warehouse))].sort(),
    rows: sorted.slice(0, 1000), truncated: sorted.length > 1000,
  });
}));

router.get('/ageing/export', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const data = await build();
  const rows = filtered(data.rows, req.query).rows.sort((a, b) => b.age_days - a.age_days || a.sku.localeCompare(b.sku));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bunai Task Manager';
  const ws = wb.addWorksheet('Inventory Ageing', { views: [{ state: 'frozen', ySplit: 1 }] });
  const cols = [
    ['Sr. No.', 8], ['SKU Code', 26], ['Product Name', 44], ['Category', 18], ['Size', 8], ['Kurta Colour', 13], ['Pant Colour', 13], ['Dupatta Colour', 14], ['Warehouse', 14],
    ['Stock Inward Date', 16], ['Date Source', 14], ['Available Stock Qty', 12], ['Cost Price', 11], ['Total Stock Value', 14],
    ['Last Sale Date', 14], ['Last 30 Days Sales', 12], ['Stock Ageing (Days)', 12], ['Ageing Bucket', 14],
    ['Receive Date (GRN)', 16], ['GRN No.', 12],
  ];
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  const head = ws.getRow(1);
  head.font = { name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA63F43' } };
  head.alignment = { vertical: 'middle', wrapText: true };
  head.height = 32;
  rows.forEach((r, i) => {
    const row = ws.addRow([i + 1, r.sku, r.product, r.category, r.size, r.kurta, r.pant, r.dupatta, r.warehouse,
      (r.early ? 'On or before ' : '') + r.inward_date, r.source, r.qty, r.cost, null, r.last_sale, r.sales30, r.age_days, r.bucket, r.receive_date || '', r.grn || '']);
    // The value is a formula, as the template has it: quantity x cost price.
    row.getCell(14).value = r.cost == null ? null : { formula: `L${i + 2}*M${i + 2}`, result: r.value };
  });
  ws.eachRow((row, n) => { if (n > 1) row.font = { name: 'Arial', size: 10 }; });
  ws.autoFilter = { from: 'A1', to: 'T1' };
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="Inventory Ageing ' + data.today + '.xlsx"');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}));

// ── One style in full: its sizes, and each size's batches ──
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL', '6XL', 'FREE', 'ONESIZE'];
const sizeRank = (z) => { const i = SIZE_ORDER.indexOf(String(z || '').toUpperCase()); return i < 0 ? (/^\d+$/.test(z) ? 100 + Number(z) : 999) : i; };
router.get('/ageing/style', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const style = clip(req.query.style, 120);
  const data = await build();
  const members = data.rows.filter(r => skuGroup.styleKey(r.sku) === style);
  if (!members.length) throw httpError(404, 'No stock of this style.');
  const bySku = new Map();
  for (const r of members) { if (!bySku.has(r.sku)) bySku.set(r.sku, []); bySku.get(r.sku).push(r); }
  const skus = [...bySku.entries()].map(([sku, rows]) => {
    const qty = rows.reduce((t, r) => t + r.qty, 0);
    const avg = qty ? rows.reduce((t, r) => t + r.age_days * r.qty, 0) / qty : 0;
    return { sku, size: rows[0].size || 'No size', warehouse: rows[0].warehouse, qty,
      value: rows.some(r => r.value != null) ? rows.reduce((t, r) => t + (r.value || 0), 0) : null, cost: rows[0].cost,
      last_sale: rows[0].last_sale, sales30: rows[0].sales30, avg_age: Math.round(avg), oldest_age: Math.max(...rows.map(r => r.age_days)),
      bucket: bucketOf(avg), batches: rows.sort((a, b) => b.age_days - a.age_days) };
  }).sort((a, b) => sizeRank(a.size) - sizeRank(b.size) || a.sku.localeCompare(b.sku));
  const qty = members.reduce((t, r) => t + r.qty, 0);
  const avg = qty ? members.reduce((t, r) => t + r.age_days * r.qty, 0) / qty : 0;
  res.json({
    style, product: members[0].product.replace(/\s*-\s*[A-Z0-9]{1,5}$/i, ''), category: members[0].category, today: data.today,
    kurta: members[0].kurta, pant: members[0].pant, dupatta: members[0].dupatta,
    qty, value: members.some(r => r.value != null) ? members.reduce((t, r) => t + (r.value || 0), 0) : null,
    avg_age: Math.round(avg), oldest_age: Math.max(...members.map(r => r.age_days)), bucket: bucketOf(avg),
    sales30: skus.reduce((t, k) => t + k.sales30, 0), skus,
  });
}));

// ── GRN: a delivery from a vendor ──
const clipN = (v) => { const n = Number(String(v == null ? '' : v).replace(/,/g, '').trim() || 0); return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : NaN; };
const grnNo = (id) => 'GRN-' + String(id).padStart(4, '0');
// GRN numbers run 1, 2, 3 over the GRNs actually made (a challan does not use one until its QC is done).
async function nextGrnNo() {
  const r = await db.one("SELECT COALESCE(MAX(CAST(SUBSTRING(grn_no, 5) AS UNSIGNED)), 0) + 1 n FROM grns WHERE grn_no LIKE 'GRN-%'");
  return grnNo(Number(r.n) || 1);
}
const todayIST = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

router.get('/ageing/vendors', requireAuth, PAGE, asyncRoute(async (req, res) => {
  res.json(await db.rows('SELECT id, vendor_name AS name, company FROM vendor_book ORDER BY vendor_name'));
}));

// The SKUs (sizes) of a style, to fill a GRN's lines: type a style or the start of a SKU.
router.get('/ageing/style-skus', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const q = clip(req.query.q, 80);
  if (q.length < 3) return res.json([]);
  const like = q.replace(/[%_\\]/g, (c) => '\\' + c) + '%';
  const rows = await db.rows('SELECT sku, name FROM uni_items WHERE sku LIKE ? ORDER BY sku LIMIT 120', [like]);
  rows.forEach(r => { r.size = skuGroup.splitSize(r.sku).size || ''; });
  res.json(rows.sort((a, b) => skuGroup.styleKey(a.sku).localeCompare(skuGroup.styleKey(b.sku)) || sizeRank(a.size) - sizeRank(b.size)));
}));

// What a GRN writes into the ageing: one batch per line (the units that went live), dated the inward date.
// A GRN with no inward date yet (still being checked) writes none.
async function syncBatches(id) {
  bust();
  await db.query('DELETE FROM stock_batches WHERE grn_id = ?', [id]);
  const g = await db.one("SELECT grn_no, receive_date, DATE_FORMAT(inward_date, '%Y-%m-%d') inward_date, created_by, created_by_name FROM grns WHERE id = ?", [id]);
  if (!g) return;
  // Goods still waiting for QC are not stock yet: no batches until the GRN is made.
  if (await db.one("SELECT id FROM grns WHERE id = ? AND qc_status = 'Pending QC'", [id])) return;
  if (!g.inward_date) { await db.query("UPDATE grns SET inward_source = '' WHERE id = ?", [id]); return autoInward(id); }
  await db.query("UPDATE grns SET inward_source = 'Manual' WHERE id = ?", [id]);
  const lines = await db.rows('SELECT sku, inward_qty FROM grn_lines WHERE grn_id = ? AND inward_qty > 0', [id]);
  for (const l of lines) {
    await db.query(
      `INSERT INTO stock_batches (sku, warehouse, inward_date, receive_date, qty, note, grn_id, created_by, created_by_name, created_at)
       VALUES (?, 'bunai', ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [l.sku, g.inward_date, g.receive_date, l.inward_qty, g.grn_no, id, g.created_by, g.created_by_name]);
  }
  bust();
}

// A GRN with no inward date takes it from Unicommerce: the day it first shows more stock of a SKU on
// or after the day the goods were received - that is the day the SKU went live on the website. Each SKU
// gets its own day; the GRN itself is dated once every SKU on it has gone live (the last of them), and
// until then it shows how many have. A date typed by hand is never touched.
async function liveDayOf(sku, receive) {
  const before = await db.one(
    "SELECT inventory FROM uni_inventory_daily WHERE sku = ? AND facility <> ? AND day < ? ORDER BY day DESC LIMIT 1", [sku, HIDDEN_WH, receive]);
  const rows = await db.rows(
    "SELECT DATE_FORMAT(day, '%Y-%m-%d') d, SUM(inventory) inv FROM uni_inventory_daily WHERE sku = ? AND facility <> ? AND day >= ? GROUP BY day ORDER BY day", [sku, HIDDEN_WH, receive]);
  let prev = before ? num(before.inventory) : 0;
  for (const r of rows) { const inv = num(r.inv); if (inv > prev) return r.d; prev = inv; }
  return null;
}
async function autoInward(id) {
  const g = await db.one("SELECT grn_no, DATE_FORMAT(receive_date, '%Y-%m-%d') receive_date, inward_date, created_by, created_by_name FROM grns WHERE id = ?", [id]);
  if (!g || g.inward_date) return null;
  const lines = await db.rows('SELECT sku, inward_qty FROM grn_lines WHERE grn_id = ? AND inward_qty > 0', [id]);
  await db.query('DELETE FROM stock_batches WHERE grn_id = ?', [id]);
  let live = 0, last = '';
  for (const l of lines) {
    const day = await liveDayOf(l.sku, g.receive_date);
    if (!day) continue;
    live++; if (day > last) last = day;
    await db.query(
      `INSERT INTO stock_batches (sku, warehouse, inward_date, receive_date, qty, note, grn_id, created_by, created_by_name, created_at)
       VALUES (?, 'bunai', ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [l.sku, day, g.receive_date, l.inward_qty, g.grn_no, id, g.created_by, g.created_by_name]);
  }
  if (lines.length && live === lines.length) {
    await db.query("UPDATE grns SET inward_date = ?, inward_source = 'Unicommerce', updated_at = UTC_TIMESTAMP() WHERE id = ?", [last, id]);
  }
  bust();
  return { live, total: lines.length };
}
// Every GRN still waiting for its inward date looks again (cheap: only those).
async function autoInwardPending() {
  for (const g of await db.rows("SELECT id FROM grns WHERE inward_date IS NULL AND qc_status = 'Done' ORDER BY id DESC LIMIT 100")) await autoInward(g.id);
}

// stage 'challan': goods just received, pending QC - only what came in is written down.
async function grnFromBody(b, stage) {
  if (!isYmd(b.receive_date)) throw httpError(400, 'Pick the date the goods were received.');
  const inward = stage === 'challan' ? null : (b.inward_date ? b.inward_date : null);
  if (inward && !isYmd(inward)) throw httpError(400, 'The inward date is not a date.');
  if (inward && inward < b.receive_date) throw httpError(400, 'The inward date cannot be before the receive date.');
  let vendor = null;
  if (parseInt(b.vendor_id, 10)) vendor = await db.one('SELECT id, vendor_name FROM vendor_book WHERE id = ?', [parseInt(b.vendor_id, 10)]);
  const lines = [];
  const seen = new Set();
  for (const [i, l] of (Array.isArray(b.lines) ? b.lines : []).slice(0, 300).entries()) {
    const sku = clip(l.sku, 120);
    const rec = clipN(l.received_qty), rej = stage === 'challan' ? 0 : clipN(l.rejected_qty), dmg = stage === 'challan' ? 0 : clipN(l.damaged_qty);
    if (!sku && !rec && !rej && !dmg) continue;
    if (!sku) throw httpError(400, 'Line ' + (i + 1) + ': write the SKU.');
    if ([rec, rej, dmg].some(Number.isNaN)) throw httpError(400, 'Line ' + (i + 1) + ': a quantity is not a number.');
    if (rej + dmg > rec) throw httpError(400, 'Line ' + (i + 1) + ' (' + sku + '): rejected and damaged are more than received.');
    if (seen.has(sku)) throw httpError(400, sku + ' is on two lines. Put both on one.');
    seen.add(sku);
    if (stage === 'challan' && !(rec > 0)) throw httpError(400, 'Line ' + (i + 1) + ' (' + sku + '): write the quantity received.');
    lines.push({ sku, rec, rej, dmg, inward: stage === 'challan' ? 0 : Math.round((rec - rej - dmg) * 1000) / 1000 });
  }
  if (!lines.length) throw httpError(400, 'Add at least one SKU with a received quantity.');
  // Typed in any case (buma-1387-xs): matched to the catalogue's own spelling.
  const known = new Map((await db.rows(`SELECT sku FROM uni_items WHERE sku IN (${lines.map(() => '?').join(',')})`, lines.map(l => l.sku))).map(r => [String(r.sku).toUpperCase(), r.sku]));
  // A genuinely new product's SKU reaches Unicommerce only after this - it is
  // received and QC'd first, listed there second. So a SKU the catalogue does
  // not know yet is not refused outright: the page asks to confirm it is meant
  // (catching a typo of an existing SKU) and resends with it listed here.
  const confirmedNew = new Set((Array.isArray(b.confirmed_new_skus) ? b.confirmed_new_skus : []).map(s => String(s || '').trim().toUpperCase()));
  const unknown = lines.filter(l => !known.has(String(l.sku).toUpperCase()));
  const unconfirmed = unknown.filter(l => !confirmedNew.has(String(l.sku).toUpperCase()));
  if (unconfirmed.length) {
    throw httpError(400,
      unconfirmed.length === 1
        ? 'No SKU "' + unconfirmed[0].sku + '" in the catalogue yet.'
        : unconfirmed.length + ' SKUs are not in the catalogue yet: ' + unconfirmed.map(l => l.sku).join(', '),
      { unknownSkus: unconfirmed.map(l => l.sku) });
  }
  // A known SKU takes the catalogue's own spelling; a confirmed new one is kept
  // exactly as typed - there is no catalogue entry yet to match it to.
  lines.forEach(l => { const hit = known.get(String(l.sku).toUpperCase()); if (hit) l.sku = hit; });
  return { vendor_id: vendor ? vendor.id : null, vendor_name: vendor ? vendor.vendor_name : '', receive_date: b.receive_date, inward_date: inward, note: clip(b.note, 500), vendor_challan_no: clip(b.vendor_challan_no, 60), vendor_invoice_no: clip(b.vendor_invoice_no, 60), colour: clip(b.colour, 80), lines };
}

async function writeGrnLines(id, lines) {
  await db.query('DELETE FROM grn_lines WHERE grn_id = ?', [id]);
  await db.query('INSERT INTO grn_lines (grn_id, sku, received_qty, rejected_qty, damaged_qty, inward_qty) VALUES ?',
    [lines.map(l => [id, l.sku, l.rec, l.rej, l.dmg, l.inward])]);
}

router.get('/ageing/grns', requireAuth, PAGE, asyncRoute(async (req, res) => {
  await autoInwardPending().catch(() => {});
  const rows = await db.rows(
    `SELECT g.id, g.grn_no, g.challan_no, g.qc_status, DATE_FORMAT(g.qc_date, '%Y-%m-%d') qc_date, g.vendor_name, v.company vendor_company, DATE_FORMAT(g.receive_date, '%Y-%m-%d') receive_date, DATE_FORMAT(g.inward_date, '%Y-%m-%d') inward_date,
            DATEDIFF(g.inward_date, g.receive_date) days, g.note, g.created_by_name,
            (SELECT COUNT(*) FROM grn_lines l WHERE l.grn_id = g.id) line_count,
            (SELECT COALESCE(SUM(received_qty),0) FROM grn_lines l WHERE l.grn_id = g.id) received,
            (SELECT COALESCE(SUM(rejected_qty),0) FROM grn_lines l WHERE l.grn_id = g.id) rejected,
            (SELECT COALESCE(SUM(damaged_qty),0) FROM grn_lines l WHERE l.grn_id = g.id) damaged,
            (SELECT COALESCE(SUM(inward_qty),0) FROM grn_lines l WHERE l.grn_id = g.id) inward, g.inward_source,
            (SELECT COUNT(*) FROM stock_batches b WHERE b.grn_id = g.id) live_lines,
            (SELECT COUNT(*) FROM grn_lines l WHERE l.grn_id = g.id AND l.inward_qty > 0) inward_lines,
            (SELECT GROUP_CONCAT(DISTINCT l.sku ORDER BY l.sku SEPARATOR ', ') FROM grn_lines l WHERE l.grn_id = g.id) skus
       FROM grns g LEFT JOIN vendor_book v ON v.id = g.vendor_id ORDER BY g.receive_date DESC, g.id DESC LIMIT 500`);
  const avg = await db.one('SELECT COUNT(*) n, AVG(DATEDIFF(inward_date, receive_date)) d FROM grns WHERE inward_date IS NOT NULL');
  res.json({ rows: rows.map(r => ({ ...r, received: num(r.received), rejected: num(r.rejected), damaged: num(r.damaged), inward: num(r.inward) })),
    avg_days: avg.d == null ? null : Math.round(Number(avg.d) * 10) / 10, counted: Number(avg.n) || 0 });
}));

router.get('/ageing/grns/:id', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const g = await db.one(
    `SELECT id, grn_no, challan_no, vendor_challan_no, vendor_invoice_no, colour, qc_status, vendor_id, vendor_name, DATE_FORMAT(receive_date, '%Y-%m-%d') receive_date, DATE_FORMAT(inward_date, '%Y-%m-%d') inward_date, note, created_by_name
       FROM grns WHERE id = ?`, [id]);
  if (!g) throw httpError(404, 'That GRN is no longer on the list.');
  const lines = await db.rows(
    `SELECT l.sku, l.received_qty, l.rejected_qty, l.damaged_qty, l.inward_qty, COALESCE(i.name, '') name
       FROM grn_lines l LEFT JOIN uni_items i ON i.sku = l.sku WHERE l.grn_id = ? ORDER BY l.id`, [id]);
  res.json({ ...g, lines: lines.map(l => ({ ...l, received_qty: num(l.received_qty), rejected_qty: num(l.rejected_qty), damaged_qty: num(l.damaged_qty), inward_qty: num(l.inward_qty) })) });
}));

// Goods arrive: a receiving challan (pending QC) is made and given to the vendor. Or, for goods that
// are checked on the spot, a GRN straight away (stage 'grn', the default).
router.post('/ageing/grns', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const stage = (req.body || {}).stage === 'challan' ? 'challan' : 'grn';
  const g = await grnFromBody(req.body || {}, stage);
  const name = await whoAmI(req);
  const no = stage === 'grn' ? await nextGrnNo() : '';
  const [ins] = await db.query(
    `INSERT INTO grns (grn_no, vendor_id, vendor_name, receive_date, inward_date, qc_status, qc_date, note, vendor_challan_no, vendor_invoice_no, colour, created_by, created_by_name, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
    [no, g.vendor_id, g.vendor_name, g.receive_date, g.inward_date, stage === 'challan' ? 'Pending QC' : 'Done', stage === 'grn' ? todayIST() : null, g.note, g.vendor_challan_no, g.vendor_invoice_no, g.colour, req.session.userId, name]);
  if (stage === 'challan') await db.query('UPDATE grns SET challan_no = ? WHERE id = ?', ['CH-' + String(ins.insertId).padStart(4, '0'), ins.insertId]);
  await writeGrnLines(ins.insertId, g.lines);
  await syncBatches(ins.insertId);
  await logChange('grn_log', 'grn_id', ins.insertId, 'added', null, req.session.userId, name);
  res.json({ id: ins.insertId, grn_no: no, challan_no: stage === 'challan' ? 'CH-' + String(ins.insertId).padStart(4, '0') : '' });
}));

router.put('/ageing/grns/:id', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  // receive_date/inward_date come back as JS Date objects unless formatted -
  // compared or shown raw they'd read as "Tue Dec 15 2026 00:00:00 GMT+0530...".
  const cur = await db.one(
    `SELECT vendor_id, DATE_FORMAT(receive_date, '%Y-%m-%d') receive_date, DATE_FORMAT(inward_date, '%Y-%m-%d') inward_date,
            note, vendor_challan_no, vendor_invoice_no, colour, qc_status, vendor_name
       FROM grns WHERE id = ?`, [id]);
  if (!cur) throw httpError(404, 'That GRN is no longer on the list.');
  const b = req.body || {};
  // A challan stays a challan until its QC is done (qc_done): then it gets its GRN number.
  const finishing = cur.qc_status === 'Pending QC' && b.qc_done === true;
  const stage = cur.qc_status === 'Pending QC' && !finishing ? 'challan' : 'grn';
  const g = await grnFromBody(b, stage);
  const name = await whoAmI(req);
  const vendorNameOf = { [cur.vendor_id]: cur.vendor_name, [g.vendor_id]: g.vendor_name };
  const changes = changesOf(GRN_LOG_COLS, GRN_LOG_LABELS, [], cur,
    { ...g, qc_status: finishing ? 'Done' : cur.qc_status },
    (c, v) => (c === 'vendor_id' && v ? vendorNameOf[v] || '#' + v : undefined));
  await db.query('UPDATE grns SET vendor_id=?, vendor_name=?, receive_date=?, inward_date=?, note=?, vendor_challan_no=?, vendor_invoice_no=?, colour=?, updated_at=UTC_TIMESTAMP() WHERE id=?',
    [g.vendor_id, g.vendor_name, g.receive_date, g.inward_date, g.note, g.vendor_challan_no, g.vendor_invoice_no, g.colour, id]);
  if (finishing) {
    await db.query("UPDATE grns SET qc_status = 'Done', qc_date = ?, grn_no = ? WHERE id = ?", [isYmd(b.qc_date) ? b.qc_date : todayIST(), await nextGrnNo(), id]);
  }
  if (changes.length) await logChange('grn_log', 'grn_id', id, 'edited', changes, req.session.userId, name);
  await writeGrnLines(id, g.lines);
  await syncBatches(id);
  res.json({ success: true, grn_no: (await db.one('SELECT grn_no FROM grns WHERE id = ?', [id])).grn_no });
}));

// The goods have gone live on the website: this is the day the ageing starts for them.
router.post('/ageing/grns/:id/inward', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const g = await db.one("SELECT DATE_FORMAT(receive_date, '%Y-%m-%d') receive_date FROM grns WHERE id = ?", [id]);
  if (!g) throw httpError(404, 'That GRN is no longer on the list.');
  const d = (req.body || {}).inward_date;
  if (!isYmd(d)) throw httpError(400, 'Pick the inward date.');
  if (d < g.receive_date) throw httpError(400, 'The inward date cannot be before the receive date.');
  await db.query("UPDATE grns SET inward_date = ?, inward_source = 'Manual', updated_at = UTC_TIMESTAMP() WHERE id = ?", [d, id]);
  await syncBatches(id);
  res.json({ success: true });
}));

router.delete('/ageing/grns/:id', requireAuth, PAGE, requireAdmin, asyncRoute(async (req, res) => {
  bust();
  const id = parseInt(req.params.id, 10);
  const name = await whoAmI(req);
  await db.query('DELETE FROM stock_batches WHERE grn_id = ?', [id]);
  await db.query('DELETE FROM grn_lines WHERE grn_id = ?', [id]);
  await db.query('DELETE FROM grns WHERE id = ?', [id]);
  await logChange('grn_log', 'grn_id', id, 'deleted', null, req.session.userId, name);
  bust();
  res.json({ success: true });
}));

router.get('/ageing/grns/:id/history', requireAuth, PAGE, asyncRoute(async (req, res) => {
  res.json({ rows: await historyRows('grn_log', 'grn_id', parseInt(req.params.id, 10)) });
}));

// ── Inward batches ────────────────────────────────────
async function whoAmI(req) {
  const me = await db.one('SELECT name FROM users WHERE id = ?', [req.session.userId]).catch(() => null);
  return clip((me && me.name) || req.session.name || '', 120);
}

router.get('/ageing/batches', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const sku = clip(req.query.sku, 120);
  res.json(await db.rows(
    `SELECT id, sku, warehouse, DATE_FORMAT(inward_date, '%Y-%m-%d') inward_date, DATE_FORMAT(receive_date, '%Y-%m-%d') receive_date,
            qty, note, created_by_name FROM stock_batches ${sku ? 'WHERE sku = ?' : ''} ORDER BY id DESC LIMIT 300`, sku ? [sku] : []));
}));

router.post('/ageing/batches', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const sku = clip(b.sku, 120);
  if (!sku) throw httpError(400, 'Write the SKU.');
  const known = await db.one('SELECT sku FROM ims_inventory WHERE sku = ? LIMIT 1', [sku]);
  if (!known) throw httpError(400, 'No SKU "' + sku + '" in the stock list.');
  if (!isYmd(b.inward_date)) throw httpError(400, 'Pick the inward date.');
  const qty = Number(String(b.qty || '').replace(/,/g, ''));
  if (!(qty > 0)) throw httpError(400, 'The quantity must be more than zero.');
  const receive = isYmd(b.receive_date) ? b.receive_date : null;
  bust();
  const [ins] = await db.query(
    `INSERT INTO stock_batches (sku, warehouse, inward_date, receive_date, qty, note, created_by, created_by_name, created_at)
     VALUES (?,?,?,?,?,?,?,?, UTC_TIMESTAMP())`,
    [sku, clip(b.warehouse, 80) || 'bunai', b.inward_date, receive, qty, clip(b.note, 255), req.session.userId, await whoAmI(req)]);
  bust();
  res.json({ id: ins.insertId });
}));

router.delete('/ageing/batches/:id', requireAuth, PAGE, asyncRoute(async (req, res) => {
  bust();
  await db.query('DELETE FROM stock_batches WHERE id = ?', [parseInt(req.params.id, 10)]);
  bust();
  res.json({ success: true });
}));

// ── The entries behind the three QC outcomes: accepted, rejected, damaged ──
router.get('/ageing/grn-lines', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const kind = { accepted: 'l.inward_qty', rejected: 'l.rejected_qty', damaged: 'l.damaged_qty' }[req.query.kind];
  if (!kind) throw httpError(400, 'Choose accepted, rejected or damaged.');
  const q = clip(req.query.q, 80);
  const args = [];
  let where = `g.qc_status = 'Done' AND ${kind} > 0`;
  if (q) { where += ' AND (l.sku LIKE ? OR i.name LIKE ? OR g.grn_no LIKE ? OR g.vendor_name LIKE ? OR v.company LIKE ?)'; for (let k = 0; k < 5; k++) args.push('%' + q + '%'); }
  const rows = await db.rows(
    `SELECT g.id grn_id, g.grn_no, g.challan_no, g.vendor_name, v.company vendor_company, DATE_FORMAT(g.receive_date, '%Y-%m-%d') receive_date, DATE_FORMAT(g.qc_date, '%Y-%m-%d') qc_date,
            DATE_FORMAT(g.inward_date, '%Y-%m-%d') inward_date, l.sku, COALESCE(i.name, '') product, ${kind} qty, g.note
       FROM grn_lines l JOIN grns g ON g.id = l.grn_id LEFT JOIN uni_items i ON i.sku = l.sku LEFT JOIN vendor_book v ON v.id = g.vendor_id
      WHERE ${where} ORDER BY g.receive_date DESC, g.id DESC, l.sku LIMIT 500`, args);
  rows.forEach(r => { r.size = skuGroup.splitSize(r.sku).size || ''; r.qty = num(r.qty); });
  res.json({ rows, total: rows.reduce((t, r) => t + r.qty, 0) });
}));

// The receiving challan, a page to hand the vendor: what came in, pending QC.
router.get('/ageing/grns/:id/challan.pdf', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const g = await db.one(
    `SELECT g.id, g.challan_no, g.grn_no, g.qc_status, g.vendor_name, DATE_FORMAT(g.receive_date, '%Y-%m-%d') receive_date, g.note, g.created_by_name, g.vendor_challan_no, g.vendor_invoice_no, g.colour,
            v.company, v.address, v.phone, v.gstin FROM grns g LEFT JOIN vendor_book v ON v.id = g.vendor_id WHERE g.id = ?`, [id]);
  if (!g || !g.challan_no) throw httpError(404, 'That challan is not on the list.');
  const lines = await db.rows(
    `SELECT l.sku, l.received_qty qty, COALESCE(i.name, '') product FROM grn_lines l LEFT JOIN uni_items i ON i.sku = l.sku WHERE l.grn_id = ? ORDER BY l.id`, [id]);
  lines.forEach(l => { l.size = skuGroup.splitSize(l.sku).size || ''; l.qty = num(l.qty); });
  const style = [...new Set(lines.map(l => skuGroup.designKey(l.sku)).filter(Boolean))].join(', ');
  const pdf = await require('../services/challanPdf').render({ ...g, style, lines });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', 'attachment; filename="' + (g.challan_no + ' - ' + (g.vendor_name || 'vendor')).replace(/[^\w. -]/g, '_') + '.pdf"');
  res.send(pdf);
}));

// The GRN (goods receipt details), a page made once QC is done: received, rejected, damaged, accepted.
router.get('/ageing/grns/:id/grn.pdf', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const g = await db.one(
    `SELECT g.id, g.grn_no, g.challan_no, g.qc_status, g.vendor_name, DATE_FORMAT(g.receive_date, '%Y-%m-%d') receive_date, DATE_FORMAT(g.inward_date, '%Y-%m-%d') inward_date,
            DATE_FORMAT(g.qc_date, '%Y-%m-%d') qc_date, g.note, g.created_by_name, g.vendor_challan_no, g.vendor_invoice_no, g.colour,
            v.company, v.address, v.phone, v.gstin FROM grns g LEFT JOIN vendor_book v ON v.id = g.vendor_id WHERE g.id = ?`, [id]);
  if (!g || !g.grn_no) throw httpError(404, 'That GRN is not made yet - finish its QC first.');
  const lines = await db.rows(
    `SELECT l.sku, l.received_qty rec, l.rejected_qty rej, l.damaged_qty dmg, l.inward_qty acc, COALESCE(i.name, '') product
       FROM grn_lines l LEFT JOIN uni_items i ON i.sku = l.sku WHERE l.grn_id = ? ORDER BY l.id`, [id]);
  lines.forEach(l => { l.size = skuGroup.splitSize(l.sku).size || ''; ['rec', 'rej', 'dmg', 'acc'].forEach(k => { l[k] = num(l[k]); }); });
  const style = [...new Set(lines.map(l => skuGroup.designKey(l.sku)).filter(Boolean))].join(', ');
  const pdf = await require('../services/grnPdf').render({ ...g, style, lines });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', 'attachment; filename="' + (g.grn_no + ' - ' + (g.vendor_name || 'vendor')).replace(/[^\w. -]/g, '_') + '.pdf"');
  res.send(pdf);
}));

// ── Colours of a style: kurta, pant, dupatta - filled in by the team ──
router.put('/ageing/style-colours', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const style = clip(b.style, 120);
  if (!style) throw httpError(400, 'No style.');
  await db.query(
    `INSERT INTO style_colours (style, kurta, pant, dupatta, updated_by_name, updated_at) VALUES (?,?,?,?,?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE kurta = VALUES(kurta), pant = VALUES(pant), dupatta = VALUES(dupatta), updated_by_name = VALUES(updated_by_name), updated_at = VALUES(updated_at)`,
    [style, clip(b.kurta, 60), clip(b.pant, 60), clip(b.dupatta, 60), await whoAmI(req)]);
  bust();
  res.json({ success: true });
}));

// ── Bulk upload of batches (SKU, Inward Date, Qty, Receive Date, Note) ──
const sheetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });
const HEADS = {
  sku: ['sku', 'sku code', 'sku id'], inward_date: ['inward date', 'stock inward date', 'inward'],
  qty: ['qty', 'quantity', 'inward qty', 'qty.'], receive_date: ['receive date', 'received date', 'grn date', 'receive'],
  note: ['note', 'notes', 'remarks', 'grn no', 'grn'],
};
const norm = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/[.:]+$/, '').replace(/\s+/g, ' ');
function dateCell(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object' && v.result != null) return dateCell(v.result);
  const t = String(v).trim();
  if (isYmd(t)) return t;
  const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(t);   // dd/mm/yyyy, as the client writes dates
  if (!m) return NaN;
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  const out = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isYmd(out) ? out : NaN;
}
const textCell = (c) => { const v = c && c.value; if (v == null) return ''; if (typeof v === 'object') return String(v.text != null ? v.text : v.result != null ? v.result : (v.richText || []).map(t => t.text).join('')).trim(); return String(v).trim(); };

router.get('/ageing/batches/template', requireAuth, PAGE, asyncRoute(async (req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Inward batches');
  ws.columns = [['SKU', 28], ['Inward Date', 14], ['Qty', 10], ['Receive Date', 14], ['Note', 30]].map(([header, width]) => ({ header, width }));
  ws.getRow(1).font = { bold: true };
  for (let r = 2; r <= 301; r++) { ws.getCell(`B${r}`).numFmt = 'dd/mm/yyyy'; ws.getCell(`D${r}`).numFmt = 'dd/mm/yyyy'; }
  const help = wb.addWorksheet('How to fill');
  help.columns = [{ width: 100 }];
  ['One row per batch: the SKU, the day it was inwarded (dd/mm/yyyy), how many.',
   'Receive Date (when the vendor delivered it) and Note (GRN number etc.) are optional.',
   'A SKU that is not in the stock list is skipped. Uploading the same file twice adds nothing twice.'].forEach(t => help.addRow([t]));
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="Inward batches upload.xlsx"');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}));

router.post('/ageing/batches/bulk', requireAuth, PAGE, (req, res, next) => {
  sheetUpload.single('file')(req, res, (err) => {
    if (!err) return next();
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'That file is over 4 MB.' : err.message });
  });
}, asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, 'Choose the Excel file.');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(req.file.buffer); } catch (_) { throw httpError(400, 'That file could not be read. Upload an .xlsx file.'); }
  let ws = null, headerRow = 0, cols = null;
  for (const sheet of wb.worksheets) {
    for (let r = 1; r <= Math.min(10, sheet.rowCount) && !ws; r++) {
      const found = {};
      sheet.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
        const h = norm(textCell(cell));
        for (const [f, words] of Object.entries(HEADS)) if (!(f in found) && words.includes(h)) found[f] = c;
      });
      if (found.sku && found.inward_date && found.qty) { ws = sheet; headerRow = r; cols = found; }
    }
    if (ws) break;
  }
  if (!ws) throw httpError(400, 'No SKU / Inward Date / Qty headings were found in the first rows.');

  const known = new Set((await db.rows('SELECT DISTINCT sku FROM ims_inventory')).map(r => r.sku));
  const have = new Set((await db.rows(
    "SELECT sku, DATE_FORMAT(inward_date,'%Y-%m-%d') d, qty FROM stock_batches")).map(r => r.sku + '|' + r.d + '|' + num(r.qty)));
  const who = await whoAmI(req);
  bust();
  const report = [];
  let added = 0;
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const get = (f) => (cols[f] ? row.getCell(cols[f]) : null);
    const sku = textCell(get('sku'));
    if (!sku) continue;
    const inward = dateCell(get('inward_date') && get('inward_date').value);
    const receive = get('receive_date') ? dateCell(get('receive_date').value) : null;
    const qty = Number(String(textCell(get('qty'))).replace(/,/g, ''));
    const problems = [];
    if (!known.has(sku)) problems.push('SKU not in the stock list');
    if (!inward || Number.isNaN(inward)) problems.push('inward date is missing or not a date');
    if (!(qty > 0)) problems.push('quantity must be more than zero');
    if (Number.isNaN(receive)) problems.push('receive date is not a date');
    if (!problems.length && have.has(sku + '|' + inward + '|' + qty)) problems.push('already entered');
    if (problems.length) { report.push({ row: r, sku, problems }); continue; }
    await db.query(
      `INSERT INTO stock_batches (sku, warehouse, inward_date, receive_date, qty, note, created_by, created_by_name, created_at)
       VALUES (?, 'bunai', ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [sku, inward, receive || null, qty, clip(textCell(get('note')), 255), req.session.userId, who]);
    have.add(sku + '|' + inward + '|' + qty);
    added++;
  }
  bust();
  res.json({ added, skipped: report.length, rows: report.slice(0, 200) });
}));

module.exports = router;
