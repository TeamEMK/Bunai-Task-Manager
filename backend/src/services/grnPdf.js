// ══════════════════════════════════════════════════════
// GOODS RECEIPT DETAILS (the GRN) - made after QC, on the company letterhead.
//
// Laid out like a retailer's goods receipt: a "Goods Receipt Details" bar, the vendor's details on
// the left, the GRN / inward numbers and dates on the right, then the lines with what was received,
// rejected, damaged and finally accepted into stock.
// ══════════════════════════════════════════════════════
const page = require('./letterheadPdf');

const { PINK_FILL, INK, QUIET, LINE, FONT, BOLD, M } = page.STYLE;
const qtyText = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3, useGrouping: false }));

// g: { grn_no, challan_no, vendor_name, company, address, phone, gstin, vendor_challan_no, vendor_invoice_no, colour, style,
//      receive_date, qc_date, inward_date, note, created_by_name, lines: [{ sku, product, size, rec, rej, dmg, acc }] }
function build(g) {
  const { doc, pw, W, top, limit } = page.open({ title: 'GRN ' + (g.grn_no || ''), subject: 'Goods receipt details' });
  let y = top;
  const R = pw - M;

  doc.font(BOLD).fontSize(15).fillColor(INK).text('GOODS RECEIPT DETAILS', M, y + 7, { width: W, align: 'center', lineBreak: false });
  doc.rect(M, y, W, 30).lineWidth(1).strokeColor(INK).stroke();
  y += 40;

  // Two boxes side by side, a ruled row for each detail.
  const GAP = 14, BW = (W - GAP) / 2, LABEL = 92, ROW = 20;
  const box = (title, rows, x) => {
    let by = y;
    if (title) {
      doc.rect(x, by, BW, ROW).lineWidth(0.8).strokeColor(INK).stroke();
      doc.font(BOLD).fontSize(10).fillColor(INK).text(title, x + 6, by + 5, { width: BW - 12, lineBreak: false });
      by += ROW;
    }
    rows.forEach(([k, v]) => {
      const text = String(v == null ? '' : v);
      doc.font(BOLD).fontSize(9);
      const kh = k ? doc.heightOfString(k, { width: LABEL - 6 }) : 0;
      doc.font(FONT).fontSize(9);
      const h = Math.max(ROW, doc.heightOfString(text, { width: BW - LABEL - 8 }) + 10, kh + 10);
      doc.rect(x, by, BW, h).lineWidth(0.8).strokeColor(INK).stroke();
      if (k) doc.font(BOLD).fontSize(9).fillColor(INK).text(k, x + 6, by + 6, { width: LABEL - 6 });
      doc.font(FONT).fontSize(9).fillColor(INK).text(text, k ? x + LABEL : x + 6, by + 6, { width: BW - (k ? LABEL : 6) - 6 });
      by += h;
    });
    return by;
  };
  const vendorName = [g.vendor_name, g.company && g.company !== g.vendor_name ? '(' + g.company + ')' : ''].filter(Boolean).join(' ');
  const leftRows = [[ '', vendorName || '-' ]];
  if (g.address) leftRows.push(['', g.address]);
  if (g.gstin) leftRows.push(['', 'GST : ' + g.gstin]);
  if (g.phone) leftRows.push(['', 'Tel : ' + g.phone]);
  leftRows.push(['', 'Vendor Invoice No. : ' + (g.vendor_invoice_no || '-')]);
  const rightRows = [
    ['GRN NO.', g.grn_no],
    ['GRN DATE', page.longDate(g.qc_date)],
    ['RECEIVED ON', page.longDate(g.receive_date)],
    ['INWARD DATE', g.inward_date ? page.longDate(g.inward_date) : 'Not yet live'],
    ['CHALLAN NO.', [g.challan_no, g.vendor_challan_no ? '(vendor: ' + g.vendor_challan_no + ')' : ''].filter(Boolean).join(' ')],
  ];
  if (g.style) rightRows.push(['STYLE NO.', g.style]);
  if (g.colour) rightRows.push(['COLOUR', g.colour]);
  y = Math.max(box('Vendor Details:', leftRows, M), box('', rightRows, M + BW + GAP)) + 22;

  const C = [
    { key: 'n', label: 'S.No', w: 34, align: 'center' },
    { key: 'sku', label: 'SKU', w: 128, align: 'left' },
    { key: 'product', label: 'Product', w: W - 34 - 128 - 44 - 4 * 56, align: 'left' },
    { key: 'size', label: 'Size', w: 44, align: 'left' },
    { key: 'rec', label: 'Received', w: 56, align: 'right' },
    { key: 'rej', label: 'Rejected', w: 56, align: 'right' },
    { key: 'dmg', label: 'Damaged', w: 56, align: 'right' },
    { key: 'acc', label: 'Accepted', w: 56, align: 'right' },
  ];
  let cx = M; C.forEach(col => { col.x = cx; cx += col.w; });
  const PAD = 5;
  const head = () => {
    doc.rect(M, y, W, 26).fillColor(PINK_FILL).fill();
    doc.font(BOLD).fontSize(8.5).fillColor(INK);
    C.forEach(col => doc.text(col.label, col.x + PAD, y + 9, { width: col.w - PAD * 2, align: col.align, lineBreak: false }));
    y += 26;
  };
  const nextPage = () => { doc.addPage(); y = doc.page.margins.top; doc.font(BOLD).fontSize(9).fillColor(QUIET).text((g.grn_no || '') + ' (continued)', M, y, { width: W, align: 'right', lineBreak: false }); y += 20; };
  head();
  const tot = { rec: 0, rej: 0, dmg: 0, acc: 0 };
  (g.lines || []).forEach((l, i) => {
    Object.keys(tot).forEach(k => { tot[k] += Number(l[k]) || 0; });
    const cells = { n: String(i + 1), sku: l.sku, product: l.product || '', size: l.size || '', rec: qtyText(l.rec), rej: l.rej ? qtyText(l.rej) : '-', dmg: l.dmg ? qtyText(l.dmg) : '-', acc: qtyText(l.acc) };
    doc.font(FONT).fontSize(9);
    const h = Math.max(24, ...C.map(col => doc.heightOfString(String(cells[col.key] || ''), { width: col.w - PAD * 2 }) + 14));
    if (y + h > limit()) { nextPage(); head(); }
    doc.font(FONT).fontSize(9).fillColor(INK);
    C.forEach(col => doc.text(String(cells[col.key] || ''), col.x + PAD, y + 7, { width: col.w - PAD * 2, align: col.align }));
    y += h;
    doc.moveTo(M, y).lineTo(R, y).lineWidth(0.5).strokeColor(LINE).stroke();
  });

  if (y + 150 > limit()) nextPage();
  doc.rect(M, y, W, 26).fillColor('#E6E2E2').fill();
  doc.font(BOLD).fontSize(10).fillColor(INK).text('Total pieces', M, y + 8, { width: C[3].x + C[3].w - M - PAD, align: 'right', lineBreak: false });
  ['rec', 'rej', 'dmg', 'acc'].forEach(k => { const col = C.find(c => c.key === k); doc.text(qtyText(tot[k]), col.x + PAD, y + 8, { width: col.w - PAD * 2, align: 'right', lineBreak: false }); });
  y += 40;
  if (g.note) { doc.font(BOLD).fontSize(9).fillColor(INK).text('Note : ', M, y, { continued: true }).font(FONT).fillColor(QUIET).text(g.note, { width: W }); y += 30; }
  y += 24;
  const sigW = 165;
  [[M, 'Checked by (QC)'], [pw - M - sigW, 'Authorised signatory']].forEach(([x, label]) => {
    doc.moveTo(x, y).lineTo(x + sigW, y).lineWidth(0.8).strokeColor(INK).stroke();
    doc.font(FONT).fontSize(10).fillColor(INK).text(label, x, y + 8, { width: sigW, align: 'center', lineBreak: false });
  });
  return doc;
}

const render = (g) => page.render(() => build(g));
module.exports = { render };
