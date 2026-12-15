// ══════════════════════════════════════════════════════
// EDIT HISTORY — who changed what, and when, reused across every list that
// wants the same "History" button Sample Style MIS has (samples.routes.js
// has its own copy of this, written first and not worth disturbing).
//
// One log table per entity (e.g. mulmul_cost_log, vendor_po_log), always the
// same shape: id, <the entity's own id column>, action ('added'|'edited'|
// 'deleted'), changes (JSON array of {field, label, from, to}), user_id,
// user_name, at. A save that changed nothing writes no row and does not
// touch "last edited by" - a no-op save should not read as an edit.
// ══════════════════════════════════════════════════════
const { db } = require('../db/pool');

// A field counts as changed only if its *value* differs - "01-01-2026" typed
// over "1-1-2026" is not an edit, and neither is 1200 vs "1,200.00".
const same = (col, a, b, moneyCols) => (moneyCols || []).includes(col)
  ? (a == null || a === '' ? null : Number(a)) === (b == null || b === '' ? null : Number(b))
  : String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim();

// cols: the field names to compare. labels: field -> display label.
// moneyCols: which of those are money (shown with a ₹ and compared numerically).
// showOverride(field, value): optional - return a string to use instead of the
// default display (e.g. a vendor id shown as the vendor's name); return
// undefined to fall through to the default.
function changesOf(cols, labels, moneyCols, before, after, showOverride) {
  const changed = cols.filter((c) => !same(c, before[c], after[c], moneyCols));
  if (!changed.length) return [];
  const show = (c, v) => {
    if (showOverride) {
      const r = showOverride(c, v);
      if (r !== undefined) return r;
    }
    if (v == null || String(v).trim() === '') return '';
    if ((moneyCols || []).includes(c)) return '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    const t = String(v).trim();
    return t.length > 300 ? t.slice(0, 300) + '…' : t;
  };
  return changed.map((c) => ({ field: c, label: labels[c] || c, from: show(c, before[c]), to: show(c, after[c]) }));
}

// table/idCol are always literal strings written by the route itself, never
// taken from the request, so building the query with them is safe.
async function logChange(table, idCol, id, action, changes, userId, userName) {
  await db.query(
    `INSERT INTO ${table} (${idCol}, action, changes, user_id, user_name, at) VALUES (?,?,?,?,?, UTC_TIMESTAMP())`,
    [id, action, changes ? JSON.stringify(changes) : null, userId || null, String(userName || '').slice(0, 120)]);
}

async function historyRows(table, idCol, id) {
  const rows = await db.rows(
    `SELECT action, changes, user_name, DATE_FORMAT(at + INTERVAL 330 MINUTE, '%e %b %Y, %l:%i %p') AS at
       FROM ${table} WHERE ${idCol} = ? ORDER BY at DESC, id DESC LIMIT 200`, [id]);
  return rows.map((r) => {
    let changes = [];
    try { changes = JSON.parse(r.changes || '[]'); } catch (_) { /* a bad row shows no fields */ }
    return { action: r.action, by: r.user_name, at: r.at, changes: Array.isArray(changes) ? changes : [] };
  });
}

module.exports = { changesOf, logChange, historyRows };
