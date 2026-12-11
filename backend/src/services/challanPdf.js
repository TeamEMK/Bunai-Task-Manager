// ══════════════════════════════════════════════════════
// RECEIVING CHALLAN - the page handed to the vendor the day their goods are received.
//
// It says how many pieces of what were taken in, and that they are pending QC. The GRN (what was
// accepted, rejected and damaged) is made after the quality check and replaces it as the record.
// On the company letterhead, as the Vendor PO is.
// ══════════════════════════════════════════════════════
const page = require('./letterheadPdf');

const { PINK, PINK_FILL, PINK_TINT, INK, QUIET, LINE, FONT, BOLD, M } = page.STYLE;
const qtyText = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3, useGrouping: false }));

// c: { challan_no, grn_no, qc_status, vendor_name, company, address, phone, gstin, receive_date, note, lines: [{ sku, product, size, qty }] }
function build(c) {
  const { doc, pw, W, top, limit } = page.open({ title: 'Receiving Challan ' + (c.challan_no || ''), subject: 'Goods received, pending QC' });
  let y = top;
  const R = pw - M;

  doc.font(BOLD).fontSize(20).fillColor(INK).text('Receiving Challan', M, y, { width: W, align: 'center', lineBreak: false });
  y += 28;
  doc.font(BOLD).fontSize(10).fillColor(PINK).text(c.qc_status === 'Pending QC' ? 'GOODS RECEIVED - PENDING FOR QC' : 'QC DONE - GRN ' + (c.grn_no || ''), M, y, { width: W, align: 'center', lineBreak: false });
  y += 20;

  doc.moveTo(M, y).lineTo(R, y).lineWidth(1.6).strokeColor(INK).stroke();
  y += 8;
  const colW = W / 2 - 14, LABEL = 78;
  const left = [['Received from :', [c.vendor_name, c.company && c.company !== c.vendor_name ? '(' + c.company + ')' : ''].filter(Boolean).join(' ')], ['Address :', c.address], ['GSTIN :', c.gstin], ['Phone :', c.phone]];
  const right = [['Challan No. :', c.challan_no], ['Vendor challan :', c.vendor_challan_no], ['Vendor invoice :', c.vendor_invoice_no], ['Style No. :', c.style], ['Colour :', c.colour], ['Received on :', page.longDate(c.receive_date)], ['Received by :', c.created_by_name], ['Company :', 'Bunai Private Limited']];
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
  y += 16;

  const C = [
    { key: 'n', label: 'S.No', w: 40, align: 'center' },
    { key: 'sku', label: 'SKU', w: 150, align: 'left' },
    { key: 'product', label: 'Product', w: W - 40 - 150 - 60 - 90, align: 'left' },
    { key: 'size', label: 'Size', w: 60, align: 'left' },
    { key: 'qty', label: 'Pieces received', w: 90, align: 'right' },
  ];
  let cx = M; C.forEach(col => { col.x = cx; cx += col.w; });
  const PAD = 6;
  const head = () => {
    doc.rect(M, y, W, 26).fillColor(PINK_FILL).fill();
    doc.font(BOLD).fontSize(9).fillColor(INK);
    C.forEach(col => doc.text(col.label, col.x + PAD, y + 9, { width: col.w - PAD * 2, align: col.align, lineBreak: false }));
    y += 26;
  };
  const nextPage = () => { doc.addPage(); y = doc.page.margins.top; doc.font(BOLD).fontSize(9).fillColor(QUIET).text((c.challan_no || '') + ' (continued)', M, y, { width: W, align: 'right', lineBreak: false }); y += 20; };
  head();
  let total = 0;
  (c.lines || []).forEach((l, i) => {
    total += Number(l.qty) || 0;
    const cells = { n: String(i + 1), sku: l.sku, product: l.product || '', size: l.size || '', qty: qtyText(l.qty) };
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
  doc.font(BOLD).fontSize(10).fillColor(INK).text('Total pieces received', M, y + 8, { width: W - 90 - PAD, align: 'right', lineBreak: false });
  doc.text(qtyText(total), C[4].x + PAD, y + 8, { width: C[4].w - PAD * 2, align: 'right', lineBreak: false });
  y += 40;
  doc.font(FONT).fontSize(9).fillColor(QUIET).text(
    'These goods have been received for quality check (QC) and are pending QC. The quantity accepted, rejected and damaged will be confirmed in the GRN issued after QC. This challan is not an acceptance of the goods.',
    M, y, { width: W });
  y += 38;
  if (c.note) { doc.font(BOLD).fontSize(9).fillColor(INK).text('Note : ', M, y, { continued: true }).font(FONT).fillColor(QUIET).text(c.note, { width: W }); y += 30; }
  y += 30;
  const sigW = 165;
  [[M, 'Received by (Bunai)'], [pw - M - sigW, "Vendor's signature"]].forEach(([x, label]) => {
    doc.moveTo(x, y).lineTo(x + sigW, y).lineWidth(0.8).strokeColor(INK).stroke();
    doc.font(FONT).fontSize(10).fillColor(INK).text(label, x, y + 8, { width: sigW, align: 'center', lineBreak: false });
  });
  return doc;
}

const render = (c) => page.render(() => build(c));
module.exports = { render };
