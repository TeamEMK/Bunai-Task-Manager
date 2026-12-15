// ══════════════════════════════════════════════════════
// AUTH MIDDLEWARE
// The JWT carries userId/role/name; anything else about the user (department,
// week-off…) is read from the database, because a token issued a week ago must
// not decide today's permissions.
// ══════════════════════════════════════════════════════
const jwt = require('jsonwebtoken');
const config = require('../config');
const { db } = require('../db/pool');

function signToken(user) {
  return jwt.sign(
    { userId: user.id, role: user.role, name: user.name },
    config.auth.jwtSecret,
    { expiresIn: config.auth.jwtExpiry });
}

function requireAuth(req, res, next) {
  const token = req.cookies?.token || req.headers['authorization']?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const decoded = jwt.verify(token, config.auth.jwtSecret);
    req.session = { userId: decoded.userId, role: decoded.role, name: decoded.name };
    next();
  } catch (e) { res.status(401).json({ error: 'Invalid token' }); }
}

// Role gates. Each one names the roles it lets through so the route list reads
// as a permission table.
const allowRoles = (roles, message) => (req, res, next) => {
  if (roles.includes(req.session.role)) return next();
  res.status(403).json({ error: message });
};

const requireAdmin = allowRoles(['admin'], 'Admin only');
const requireAdminOrHod = allowRoles(['admin', 'hod', 'pc'], 'Admin or HOD only');
const requireAdminOrHodOnly = allowRoles(['admin', 'hod'], 'Admin or HOD (App Role) only');
const requireAdminOrPC = allowRoles(['admin', 'pc'], 'Admin or PC only');

// ── Per-user page access ──────────────────────────────
// Pages an Admin can hand to a person one by one. Users and HR are left out on
// purpose: they hold accounts, salaries and bank details, and stay Admin-only.
// The Users page keeps its own copy of the labels, so a key added here needs
// adding there too (PAGE_GRANTS in app.js).
const GRANTABLE_PAGES = [
  { key: 'sales', label: 'Sales' },
  { key: 'returns', label: 'Returns' },
  { key: 'shipments', label: 'Shipments' },
  { key: 'vendors', label: 'Vendor Name' },
  { key: 'vendorpo', label: 'Vendor PO' },
  { key: 'ageing', label: 'Inventory Ageing' },
  { key: 'catalog', label: 'Catalog' },
  { key: 'scot', label: 'SCOT' },
  { key: 'warehouse', label: 'Warehouse' },
  { key: 'samples', label: 'Sampling' },
  { key: 'prodcheck', label: 'Production Checklist' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'mulmulcost', label: 'Mulmul Product Cost' },
  { key: 'bunaicost', label: 'Bunai Product Cost' },
  { key: 'vendorcost', label: 'Vendor Product Cost' },
  { key: 'contentcal', label: 'Content Calendar' },
  { key: 'ims', label: 'IMS' },
  { key: 'mis', label: 'MIS Report' },
  { key: 'fms', label: 'FMS Admin' },
  { key: 'clients', label: 'Project Master' },
  { key: 'dailyreports', label: 'Daily Reports' },
  { key: 'compliance', label: 'Compliance Tracker' },
];
const GRANTABLE_KEYS = GRANTABLE_PAGES.map(p => p.key);

async function grantedPages(userId) {
  const rows = await db.rows('SELECT page_key FROM user_page_access WHERE user_id=?', [userId]);
  return rows.map(r => r.page_key).filter(k => GRANTABLE_KEYS.includes(k));
}

// Does this session get the page: an Admin always, anyone else with a row.
// Read from the database on every call, never from the token, so taking a page
// away works on the next request.
async function hasPageGrant(session, key) {
  if (session.role === 'admin') return true;
  const hit = await db.one(
    'SELECT 1 n FROM user_page_access WHERE user_id=? AND page_key=?', [session.userId, key]);
  return !!hit;
}

const requirePage = (key) => (req, res, next) => {
  (async () => {
    if (await hasPageGrant(req.session, key)) return next();
    res.status(403).json({ error: 'You do not have access to this page' });
  })().catch(err => res.status(500).json({ error: err.message }));
};

// A page some roles already had before grants existed (MIS is Admin and HOD):
// those roles keep it, and a grant adds anyone else.
const requirePageOr = (key, roles) => (req, res, next) => {
  if (roles.includes(req.session.role)) return next();
  return requirePage(key)(req, res, next);
};

// ── Department gates (PO section) ─────────────────────
// The JWT has no department, so it comes from the row. Admin always passes.
async function getUserDept(userId) {
  const row = await db.one('SELECT department FROM users WHERE id=?', [userId]);
  return (row?.department || '').trim().toLowerCase();
}

const requireDept = (allowed, message) => (req, res, next) => {
  (async () => {
    if (req.session.role === 'admin') return next();
    const dept = await getUserDept(req.session.userId);
    if (allowed.includes(dept)) return next();
    res.status(403).json({ error: message });
  })().catch(err => res.status(500).json({ error: err.message }));
};

const requirePOFill = requireDept(['production'], 'Only the Production department (or an Admin) can fill a PO.');
const requirePOUpload = requireDept(['finance'], 'Only the Finance department (or an Admin) can upload a PO document.');
const requirePOView = requireDept(['production', 'finance'], 'This PO section is only for Production, Finance or Admin.');

// Cron endpoints have no session — they authenticate with a shared secret sent
// either as a Bearer header (what Vercel Cron does) or ?key=.
function requireCronSecret(req, res, next) {
  const secret = config.cronSecret;
  if (!secret) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  const sent = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || req.query.key || '';
  if (sent !== secret) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

module.exports = {
  signToken, requireAuth,
  requireAdmin, requireAdminOrHod, requireAdminOrHodOnly, requireAdminOrPC,
  GRANTABLE_PAGES, GRANTABLE_KEYS, grantedPages, hasPageGrant, requirePage, requirePageOr,
  getUserDept, requirePOFill, requirePOUpload, requirePOView,
  requireCronSecret,
};
