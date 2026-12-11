// ══════════════════════════════════════════════════════
// VENDOR PO - the PDF.
//
// On the company letterhead, in the layout of the purchase order the client gave
// as the model (10 Dec 2026, a retail chain's PO): the title, then Supplier on
// the left and Order No. / dates / merchandiser on the right between two rules,
// then the items table - Barcode, HSN, Colour, Size, Design No., Qty./Set, MRP,
// Ord. Qty., Rate, Basic Amount - with the Total, the GST, Rounded Off and Net
// Amount under it, and the Amount in Words.
//
// No terms and conditions for now, by the client's word. A PO from before the
// prices were added has no rates; it prints its quantities and no money.
// A long PO runs onto more pages, the table's header repeated at the top of each.
// ══════════════════════════════════════════════════════
const page = require('./letterheadPdf');

const { PINK_FILL, INK, QUIET, LINE, FONT, BOLD, M } = page.STYLE;
const { longDate } = page;

// A photo as bytes pdfkit can draw (JPEG or PNG): Drive's thumbnail of the uploaded photo, which
// is link-viewable, in about a second. Slow, gone or not a picture: the PO goes out without it.
async function photoOf(url) {
  const id = (/\/d\/([\w-]{20,})/.exec(url || '') || /[?&]id=([\w-]{20,})/.exec(url || '') || [])[1];
  if (!id) return null;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 6000);
  try {
    const res = await fetch('https://drive.google.com/thumbnail?id=' + id + '&sz=w500', { signal: stop.signal, redirect: 'follow' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    const jpeg = buf[0] === 0xff && buf[1] === 0xd8, png = buf[0] === 0x89 && buf[1] === 0x50;
    return jpeg || png ? buf : null;
  } catch (err) {
    console.warn('⚠️ PO PDF: no photo -', err.message);
    return null;
  } finally { clearTimeout(timer); }
}

// Bunai's own registration numbers, printed under the title when set. They are
// the company's, so they come from the environment (BUNAI_GSTIN, BUNAI_CIN).
const COMPANY_GSTIN = () => String(process.env.BUNAI_GSTIN || '').trim();
const COMPANY_CIN = () => String(process.env.BUNAI_CIN || '').trim();

const qtyText = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3, useGrouping: false }));
// 612500, or 30625.5 -> 30625.50: as the model shows it, no thousands commas.
const moneyText = (v) => (v == null || v === '' ? '' : Number.isInteger(Number(v)) ? String(Number(v)) : Number(v).toFixed(2));

// 643125 -> "Six lakh forty three thousand one hundred and twenty five", in the Indian way.
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function below100(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''); }
function below1000(n) {
  const h = Math.floor(n / 100), r = n % 100;
  return [h ? ONES[h] + ' hundred' : '', r ? (h ? 'and ' : '') + below100(r) : ''].filter(Boolean).join(' ');
}
function inWords(amount) {
  let n = Math.round(Number(amount) || 0);
  if (n === 0) return 'Zero';
  const parts = [];
  for (const [size, name] of [[10000000, 'crore'], [100000, 'lakh'], [1000, 'thousand']]) {
    if (n >= size) { parts.push(below1000(Math.floor(n / size)) + ' ' + name); n %= size; }
  }
  if (n) parts.push(below1000(n));
  const s = parts.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// po: { po_no, po_date, valid_from, valid_upto, merchandiser, vendor_name, vendor_company, vendor_address, vendor_phone, vendor_gstin,
//       notes, total_qty, gst_rate, subtotal, gst_amount, round_off, net_amount, lines: [...] }
function build(po) {
  const { doc, pw, W, top, limit } = page.open({
    title: 'Purchase Order ' + (po.po_no || ''), subject: 'Purchase Order to ' + (po.vendor_name || ''),
  });
  let y = top;
  const R = pw - M;

  // ── Title, and the company's numbers when we have them ──
  doc.font(BOLD).fontSize(20).fillColor(INK).text('Purchase Order', M, y, { width: W, align: 'center', lineBreak: false });
  y += 30;
  const gstin = COMPANY_GSTIN(), cin = COMPANY_CIN();
  if (gstin || cin) {
    doc.font(FONT).fontSize(8.5).fillColor(QUIET);
    if (cin) doc.text('CIN: ' + cin, M, y, { width: W / 2, lineBreak: false });
    if (gstin) doc.text('GSTIN: ' + gstin, M + W / 2, y, { width: W / 2, align: 'right', lineBreak: false });
    y += 16;
  }

  // ── Supplier (left) and the order's own details (right), between two heavy rules ──
  doc.moveTo(M, y).lineTo(R, y).lineWidth(1.6).strokeColor(INK).stroke();
  y += 8;
  const colW = W / 2 - 14, LABEL = 62;
  const left = [
    ['Supplier :', [po.vendor_name, po.vendor_company && po.vendor_company !== po.vendor_name ? '(' + po.vendor_company + ')' : ''].filter(Boolean).join(' ')],
    ['Address :', po.vendor_address],
    ['GSTIN :', po.vendor_gstin],
    ['Phone :', po.vendor_phone],
  ];
  const right = [
    ['Company :', 'Bunai Private Limited'],
    ['Order No. :', po.po_no],
    ['Date :', longDate(po.po_date)],
    ['Valid From :', po.valid_from ? longDate(po.valid_from) : ''],
    ['Valid Upto :', po.valid_upto ? longDate(po.valid_upto) : ''],
    ['Merchandiser :', po.merchandiser],
  ];
  const block = (rows, x) => {
    let by = y;
    rows.forEach(([k, v]) => {
      if (!v) return;
      doc.font(BOLD).fontSize(9).fillColor(INK).text(k, x, by, { width: LABEL + 14, lineBreak: false });
      doc.font(FONT).fontSize(9).fillColor(INK).text(String(v), x + LABEL + 14, by, { width: colW - LABEL - 14 });
      by += Math.max(14, doc.font(FONT).fontSize(9).heightOfString(String(v), { width: colW - LABEL - 14 }) + 4);
    });
    return by;
  };
  y = Math.max(block(left, M), block(right, M + W / 2 + 6)) + 4;
  doc.moveTo(M, y).lineTo(R, y).lineWidth(1.6).strokeColor(INK).stroke();
  y += 14;

  // ── Front and back of the product, when the PO has them ──
  if (po.front_buf || po.back_buf) {
    const IW = 100, IH = 120;
    let x = M;
    [['Front Image', po.front_buf], ['Back Image', po.back_buf]].forEach(([label, buf]) => {
      if (!buf) return;
      doc.font(BOLD).fontSize(8.5).fillColor(INK).text(label, x, y, { width: IW, align: 'center', lineBreak: false });
      try { doc.image(buf, x, y + 13, { fit: [IW, IH], align: 'center', valign: 'center' }); } catch (_) { /* unreadable picture: leave the box */ }
      doc.rect(x, y + 13, IW, IH).lineWidth(0.5).strokeColor(LINE).stroke();
      x += IW + 16;
    });
    y += 13 + IH + 14;
  }

  // ── The items ──
  // A photo column appears only when some item has one; it takes its width from the wider columns.
  const hasImg = (po.lines || []).some(l => l.image_buf);
  const C = [
    ...(hasImg ? [{ key: 'image', label: 'Photo', w: 38, align: 'left' }] : []),
    { key: 'particular', label: 'Particular', w: hasImg ? 68 : 90, align: 'left' },
    { key: 'barcode', label: 'Barcode', w: hasImg ? 48 : 52, align: 'left' },
    { key: 'hsn', label: 'HSN', w: hasImg ? 42 : 44, align: 'left' },
    { key: 'colour', label: 'Colour', w: 40, align: 'left' },
    { key: 'size', label: 'Size', w: 34, align: 'left' },
    { key: 'design_no', label: 'Design No.', w: hasImg ? 54 : 62, align: 'left' },
    { key: 'qty_per_set', label: 'Qty./Set', w: 30, align: 'right' },
    { key: 'mrp', label: 'MRP', w: 32, align: 'right' },
    { key: 'qty', label: 'Ord. Qty.', w: 40, align: 'right' },
    { key: 'rate', label: 'Rate', w: 32, align: 'right' },
  ];
  C.push({ key: 'amount', label: 'Basic Amount', w: W - C.reduce((t, c) => t + c.w, 0), align: 'right' });
  const col = (k) => C.find(c => c.key === k);
  let cx = M;
  C.forEach(c => { c.x = cx; cx += c.w; });
  const PAD = 3, HEAD_H = 30, FS = 7.5;
  const head = () => {
    doc.rect(M, y, W, HEAD_H).fillColor(PINK_FILL).fill();
    doc.font(BOLD).fontSize(FS).fillColor(INK);
    C.forEach(c => doc.text(c.label, c.x + PAD, y + 5, { width: c.w - PAD * 2, align: c.align }));
    y += HEAD_H;
  };
  const nextPage = () => {
    doc.addPage();
    y = doc.page.margins.top;
    doc.font(BOLD).fontSize(9).fillColor(QUIET).text((po.po_no || 'PO') + ' (continued)', M, y, { width: W, align: 'right', lineBreak: false });
    y += 18;
  };
  head();
  (po.lines || []).forEach((l) => {
    const unit = l.unit ? ' ' + l.unit : '';
    const cells = {
      particular: l.particular || '', barcode: l.barcode, hsn: l.hsn, colour: l.colour, size: l.size, design_no: l.design_no,
      qty_per_set: qtyText(l.qty_per_set), mrp: moneyText(l.mrp), qty: l.qty == null ? '' : qtyText(l.qty) + unit,
      rate: moneyText(l.rate), amount: moneyText(l.amount),
    };
    doc.font(FONT).fontSize(FS);
    const remarks = l.remarks ? String(l.remarks) : '';
    const pw0 = col('particular').w - PAD * 2;
    const remarkH = remarks ? doc.fontSize(FS - 0.5).heightOfString(remarks, { width: pw0 }) + 1 : 0;
    doc.fontSize(FS);
    const h = Math.max(l.image_buf ? 40 : 24, ...C.map(c => c.key === 'image' ? 0 : doc.heightOfString(String(cells[c.key] || ''), { width: c.w - PAD * 2 }) + (c.key === 'particular' ? remarkH : 0) + 12));
    if (y + h > limit()) { nextPage(); head(); }
    doc.font(FONT).fontSize(FS).fillColor(INK);
    C.forEach(c => { if (c.key !== 'image') doc.text(String(cells[c.key] || ''), c.x + PAD, y + 6, { width: c.w - PAD * 2, align: c.align }); });
    if (l.image_buf) {
      try { doc.image(l.image_buf, col('image').x + 3, y + 3, { fit: [col('image').w - 6, h - 6], align: 'center', valign: 'center' }); } catch (_) { /* leave it blank */ }
    }
    if (remarks) {
      const ph = doc.heightOfString(cells.particular, { width: pw0 });
      doc.font(FONT).fontSize(FS - 0.5).fillColor(QUIET).text(remarks, col('particular').x + PAD, y + 6 + ph + 1, { width: pw0 });
    }
    y += h;
    doc.moveTo(M, y).lineTo(R, y).lineWidth(0.5).strokeColor(LINE).stroke();
  });

  // ── Total, GST, Rounded Off, Net Amount, Amount in Words, notes - kept together ──
  const hasMoney = po.subtotal != null;
  const notes = String(po.notes || '').trim();
  doc.font(FONT).fontSize(8.5);
  const notesH = notes ? doc.heightOfString(notes, { width: W }) + 22 : 0;
  // The totals stay together; the notes follow them, on the next page only if they do not fit.
  const tailH = 30 + (hasMoney ? 3 * 22 + 40 : 0);
  if (y + tailH > limit()) nextPage();

  const amtX = col('amount').x, qtyX = col('qty').x;
  const band = (h) => { doc.rect(M, y, W, h).fillColor('#E6E2E2').fill(); };
  band(22);
  doc.font(BOLD).fontSize(9).fillColor(INK).text('Total', col('design_no').x, y + 6, { width: col('design_no').w + col('qty_per_set').w + col('mrp').w - 6, align: 'right', lineBreak: false });
  doc.text(qtyText(po.total_qty), qtyX + PAD, y + 6, { width: col('qty').w - PAD * 2, align: 'right', lineBreak: false });
  if (hasMoney) doc.text(moneyText(po.subtotal), amtX + PAD, y + 6, { width: col('amount').w - PAD * 2, align: 'right', lineBreak: false });
  y += 22;

  if (hasMoney) {
    const row = (label, value) => {
      doc.font(FONT).fontSize(9).fillColor(INK).text(label, M, y + 5, { width: amtX - M - 8, align: 'right', lineBreak: false });
      doc.text(value, amtX + PAD, y + 5, { width: col('amount').w - PAD * 2, align: 'right', lineBreak: false });
      y += 20;
    };
    if (po.gst_rate != null) row('GST [@ ' + moneyText(po.gst_rate) + '% on ' + moneyText(po.subtotal) + ']', moneyText(po.gst_amount));
    const raw = po.subtotal + (po.gst_amount || 0);
    row('Rounded Off [@ ' + moneyText(po.round_off || 0) + ' on ' + moneyText(Math.round(raw * 100) / 100) + ']', moneyText(po.round_off || 0));
    band(24);
    doc.font(BOLD).fontSize(10).fillColor(INK).text('Net Amount', M, y + 7, { width: amtX - M - 8, align: 'right', lineBreak: false });
    doc.text(moneyText(po.net_amount), amtX + PAD, y + 7, { width: col('amount').w - PAD * 2, align: 'right', lineBreak: false });
    y += 36;
    doc.font(BOLD).fontSize(9).fillColor(INK).text('Amount in Words : Rs. ' + inWords(po.net_amount) + ' Only', M, y, { width: W });
    y += doc.heightOfString('Amount in Words : Rs. ' + inWords(po.net_amount) + ' Only', { width: W }) + 12;
  } else {
    y += 12;
  }

  if (notes) {
    if (y + notesH > limit()) nextPage();
    doc.font(BOLD).fontSize(8.5).fillColor(INK).text('Notes :', M, y, { width: W, lineBreak: false });
    y += 13;
    doc.font(FONT).fontSize(8.5).fillColor(QUIET).text(notes, M, y, { width: W });
  }

  return doc;
}

// The photos are fetched first (all at once), then the page is drawn from them.
async function render(po) {
  const [front, back, ...lineBufs] = await Promise.all([
    photoOf(po.front_image), photoOf(po.back_image), ...(po.lines || []).map(l => photoOf(l.image_url))]);
  const withPhotos = { ...po, front_buf: front, back_buf: back, lines: (po.lines || []).map((l, i) => ({ ...l, image_buf: lineBufs[i] })) };
  return page.render(() => build(withPhotos));
}

// "BUN-PO-0012 - Harsh.pdf"
function fileName(po) {
  const who = String(po.vendor_name || '').replace(/[^\w \-.]/g, '').trim();
  return (po.po_no || 'PO') + (who ? ' - ' + who : '') + '.pdf';
}

module.exports = { render, fileName, inWords };
