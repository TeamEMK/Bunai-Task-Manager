/* ══════════════════════════════════════════════════════
   Bunai Task Manager — application script
   Extracted from frontend/app.html so the markup, the styles and the
   behaviour are three files instead of one 9 000-line document. The server
   serves each with its own content-hash ETag, so editing one does not
   invalidate the browser cache of the other two.
   ══════════════════════════════════════════════════════ */
// ── Delegate-by-me modal (was the first inline <script>) ──
// ══════════════════════════════════════════════════════
// DELEGATE BY ME — shows all tasks delegated by the current logged-in user to others
// ══════════════════════════════════════════════════════
let _dbmTasks = [];
let _dbmStatusFilter = 'pending';

async function openDelegateByMeModal() {
  _dbmStatusFilter = 'pending';
  document.querySelectorAll('#delegateByMeModal .tab').forEach(t => t.classList.remove('active'));
  document.getElementById('dbmTabPending').classList.add('active');
  const searchEl = document.getElementById('dbmSearch');
  if (searchEl) searchEl.value = '';
  document.getElementById('delegateByMeModal').classList.add('open');
  document.getElementById('dbmContent').innerHTML = '<div class="empty">Loading…</div>';

  // Fetch delegation tasks only (checklist tasks are mostly self-assigned)
  const data = await api('/api/tasks?type=delegation&mine=1');
  let tasks = [];
  if (data.grouped) {
    data.grouped.forEach(g => g.tasks.forEach(t => tasks.push(t)));
  } else {
    tasks = data.tasks || [];
  }
  // Only tasks assigned by me (assigned_by === ME.id) — server also filters but double-checking client-side
  _dbmTasks = tasks.filter(t => String(t.assigned_by) === String(ME.id));
  renderDbmTable();
}

function filterDbmStatus(status, el) {
  _dbmStatusFilter = status;
  document.querySelectorAll('#delegateByMeModal .tab-group .tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  renderDbmTable();
}

function renderDbmTable() {
  const search = (document.getElementById('dbmSearch')?.value || '').toLowerCase();
  const filtered = _dbmTasks.filter(t => {
    const matchStatus = _dbmStatusFilter === 'all' || t.status === _dbmStatusFilter;
    const matchSearch = !search ||
      (t.description||'').toLowerCase().includes(search) ||
      (t.assignedToName||'').toLowerCase().includes(search) ||
      (t.due_date||'').includes(search) ||
      (t.remarks||'').toLowerCase().includes(search);
    return matchStatus && matchSearch;
  });

  if (!filtered.length) {
    document.getElementById('dbmContent').innerHTML =
      `<div class="empty" style="padding:30px;text-align:center;color:var(--faint)">
        ${_dbmStatusFilter === 'pending' ? 'You have not delegated any pending tasks yet' : 'None of your delegated tasks are completed yet'}
      </div>`;
    return;
  }

  const today = new Date().toISOString().split('T')[0];
  const rows = filtered.map(t => {
    const isOverdue = (t.status === 'pending' || t.status === 'revised') && t.due_date && t.due_date < today;
    return `<tr>
      <td style="font-size:13px">${t.description||'—'}</td>
      <td style="white-space:nowrap;font-size:13px">${t.assignedToName||'—'}</td>
      <td style="white-space:nowrap;font-size:12px">${fmtDate(t.due_date||'')||'—'}${isOverdue?' <span style="color:#dc2626;font-weight:600;font-size:10px">⏰ Overdue</span>':''}</td>
      <td style="font-size:12px;color:var(--muted-foreground)">${t.remarks||'—'}</td>
      <td><span class="status-badge ${t.status}">${t.status==='revised'?'Revision':t.status.charAt(0).toUpperCase()+t.status.slice(1)}</span></td>
    </tr>`;
  }).join('');

  document.getElementById('dbmContent').innerHTML = `
    <div style="border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--card)">
      <div style="overflow-x:auto">
        <table style="width:100%;min-width:600px">
          <thead>
            <tr>
              <th>Task</th><th>Assigned To</th><th>Due Date</th><th>Remarks</th><th>Status</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="padding:8px 12px;background:var(--muted);border-top:1px solid var(--border);font-size:12px;color:var(--muted-foreground)">
        Total: <strong>${filtered.length}</strong> task(s) delegated by you
      </div>
    </div>`;
}

// ── Main application (was the second inline <script>) ──
// ══════════════════════════════════════════════════════
// STATE
// ══════════════════════════════════════════════════════
let ME = null;
// ⬇️⬇️ IMS (Inventory Management System) — admin-only, served natively by this app
// at /ims (reads your Google Sheets via a service account). No Apps Script web
// app needed. Leave as "/ims" unless you host the IMS elsewhere.
const IMS_WEBAPP_URL = "/ims";

// A separate tool of the client's, opened from the dashboard. It lives outside
// this app, so it is a plain link in a new tab rather than anything embedded.
const BUNAI_GRAPHICS_URL = "https://bunai-backup.vercel.app/";

// ══════════════════════════════════════════════════════
// UNIT / LOCATION NAMES  ← rename your production units here
// The two Merchandising FMS forms write to two different sheets, one per unit.
// Change the two strings below and every tab + heading follows; nothing else
// needs touching. (Sheet IDs for each unit live in .env.)
// ══════════════════════════════════════════════════════
const UNIT_NAMES = { 1: 'Unit 1', 2: 'Unit 2' };
function applyUnitNames() {
  document.querySelectorAll('[data-unit]').forEach(el => {
    el.textContent = UNIT_NAMES[el.dataset.unit] || '';
  });
}
let _imsLoaded = false;
let dashType = 'all';
let tasksType = 'delegation';
let dashChartInst = null;
// Holidays now server-backed — loaded fresh each time the holiday modal opens
let holidays = [];
let transferMode = false;
let pendingTransferTaskIds = []; // task IDs that already have pending transfer
// Dashboard date sort: 0=default(API order), 1=asc(oldest first), 2=desc(newest first)
let _dashDateSortState = 0;

// ══════════════════════════════════════════════════════
// INIT
// ══════════════════════════════════════════════════════
async function init() {
  try {
    const token = localStorage.getItem('authToken');
    const headers = {'Content-Type': 'application/json'};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const r = await fetch('/api/me', { credentials: 'include', headers });
    if (!r.ok) {
      localStorage.removeItem('authToken');
      window.location.replace(loginUrl());
      return;
    }
    ME = await r.json();
    if (!ME || !ME.id) { window.location.replace(loginUrl()); return; }
    const initials = ME.name.split(' ').map(w=>w[0]).join('').substring(0,2).toUpperCase();
    document.getElementById('sidebarName').textContent = ME.name;
    const roleLabel = ME.role==='admin' ? '👑 Admin' : ME.role==='hod' ? '🏢 HOD' : ME.role==='pc' ? '🖥️ PC' : '👤 Employee';
    document.getElementById('sidebarRole').textContent = roleLabel;
    document.getElementById('pName').value = ME.name;
    document.getElementById('pEmail').value = ME.email;
    document.getElementById('pPhone').value = ME.phone || '';
    document.getElementById('profileNameDisplay').textContent = ME.name;
    document.getElementById('profileRoleDisplay').textContent = roleLabel;

    setAvatarDisplay(ME.profile_image, initials);

    if (ME.role === 'admin') {
      document.getElementById('nav-users').style.display = 'flex';
      document.getElementById('nav-dailyreports').style.display = 'flex';
      document.getElementById('nav-hr').style.display = 'flex';
      document.getElementById('nav-hrsheet').style.display = 'flex';
      document.getElementById('nav-hrm').style.display = 'flex';
      document.getElementById('nav-mis').style.display = 'flex';
      document.getElementById('nav-fms').style.display = 'flex';
      document.getElementById('nav-ims').style.display = 'flex';
      document.getElementById('nav-sales').style.display = 'flex';
      document.getElementById('nav-returns').style.display = 'flex';
      document.getElementById('nav-shipments').style.display = 'flex';
      document.getElementById('nav-catalog').style.display = 'flex';
      document.getElementById('nav-samples').style.display = 'flex';
      document.getElementById('nav-mulmulcost').style.display = 'flex';
      document.getElementById('nav-contentcal').style.display = 'flex';
      document.getElementById('nav-warehouse').style.display = 'flex';
      document.getElementById('nav-scot').style.display = 'flex';
      document.getElementById('nav-clients').style.display = 'flex';
      document.getElementById('nav-compliance').style.display = 'flex';
      document.getElementById('bulkDeleteBtn').style.display = 'inline-flex';
    }
    // Pages an Admin handed to this person one by one. An Admin already had
    // them above; for everyone else this is what puts them in the menu.
    PAGE_GRANT_KEYS.forEach(k => {
      const n = document.getElementById('nav-' + k);
      if (n && hasPage(k)) n.style.display = 'flex';
    });
    // "Sync now" starts a server-side pull, which stays Admin-only: seeing a
    // page does not include the right to trigger it.
    if (ME.role !== 'admin') {
      ['sales', 'returns'].forEach(k => {
        const b = document.getElementById(k + 'SyncGhBtn');
        if (b) b.style.display = 'none';
      });
    }
    // PO — Production department fills it, Finance department uploads doc against it,
    // Admin sees/does everything.
    window.PO_DEPT = (ME.department || '').trim().toLowerCase();
    window.IS_PO_PROD = window.PO_DEPT === 'production';
    window.IS_PO_FINANCE = window.PO_DEPT === 'finance';
    window.IS_PO_ADMIN = ME.role === 'admin';
    if (ME.role === 'hod') {
      // HOD can view MIS for their own department
      document.getElementById('nav-mis').style.display = 'flex';
      document.getElementById('setPlanBtn').style.display = 'inline-flex';
    }
    if (ME.role === 'pc') {
      // PC: can view all tasks + approve, but cannot edit/delete
      // Nav items same as employee (dashboard, alltasks, approvals, profile, fms-tasks)
    }
    // Leave Tracker — HOD / Admin / PC also see Team tab
    if (ME.role === 'admin' || ME.role === 'hod' || ME.role === 'pc') {
      const tTeam = document.getElementById('lvTabTeam');
      if (tTeam) tTeam.style.display = 'flex';
    }
    // FMS Tasks nav — hide for users who are not a doer in any FMS step.
    // Admin / PC see it regardless (overview / approval role).
    (async () => {
      const fmsNav = document.getElementById('nav-fms-tasks');
      if (!fmsNav) return;
      if (ME.role === 'admin' || ME.role === 'pc') { fmsNav.style.display = 'flex'; return; }
      try {
        const list = await api('/api/fms-tasks');
        const hasFMS = Array.isArray(list) && list.length > 0;
        fmsNav.style.display = hasFMS ? 'flex' : 'none';
      } catch { fmsNav.style.display = 'none'; }
    })();
    setMinDates();
    hideEmptyNavSections();   // drop group headers whose items are all role-hidden
    // Restore whatever page the URL points at instead of always opening the
    // dashboard. Runs after the role checks above, so nav visibility is settled.
    openFromLocation();
    // Just the one: loadApprovalBadge ends by refreshing the transfer badge
    // too, so asking for both fetched the transfer count twice every time.
    loadApprovalBadge();
    startBadgePolling();
  } catch(e) { console.error('Init error:', e); window.location.replace(loginUrl()); }
}

// Set avatar in sidebar + profile page
function setAvatarDisplay(imageData, initials) {
  const sidebar = document.getElementById('sidebarAvatar');
  const profile = document.getElementById('profileAvatar');

  if (imageData) {
    // Sidebar
    sidebar.style.backgroundImage = `url(${imageData})`;
    sidebar.style.backgroundSize = 'cover';
    sidebar.style.backgroundPosition = 'center';
    sidebar.textContent = '';
    // Profile
    profile.style.backgroundImage = `url(${imageData})`;
    profile.style.backgroundSize = 'cover';
    profile.style.backgroundPosition = 'center';
    profile.textContent = '';
  } else {
    sidebar.style.backgroundImage = '';
    sidebar.textContent = initials || '?';
    profile.style.backgroundImage = '';
    profile.textContent = initials || '?';
  }
}

// Handle image file selection
function handleProfileImage(event) {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { showToast('Image size must be under 2MB','error'); return; }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const imageData = e.target.result; // base64
    // Save to DB immediately
    const r = await api('/api/profile/image','POST',{image: imageData});
    if (r.error) { showToast(r.error,'error'); return; }
    ME.profile_image = imageData;
    const initials = ME.name.split(' ').map(w=>w[0]).join('').substring(0,2).toUpperCase();
    setAvatarDisplay(imageData, initials);
    showToast('Profile photo updated!');
  };
  reader.readAsDataURL(file);
}

// Remove profile image
async function removeProfileImage() {
  if (!await uiConfirm('Remove profile photo?')) return;
  await api('/api/profile/image','POST',{image: null});
  ME.profile_image = null;
  const initials = ME.name.split(' ').map(w=>w[0]).join('').substring(0,2).toUpperCase();
  setAvatarDisplay(null, initials);
  showToast('Profile photo removed!');
}

function setMinDates() {
  const today = new Date().toISOString().split('T')[0];
  ['dDate','cDate','hDate'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.min = today;
  });
}

// ══════════════════════════════════════════════════════
// NAVIGATION
// ══════════════════════════════════════════════════════
const pageTitles = {dashboard:'Dashboard',alltasks:'All Tasks',approvals:'Approvals',users:'Users',hr:'Employees',hrsheet:'HR',hrm:'Recruitment',influencers:'Influencers',b2b:'Bunai B2B',b2bexport:'Bunai B2B Exports',profile:'Profile',daily:'Daily Task Form',dailyreports:'Daily Reports',mis:'MIS Report',fms:'FMS Admin','fms-tasks':'FMS Tasks',merchfms:'Form',pms:'PMS — Production',clients:'Project Master',compliance:'Compliance Tracker',leaves:'Leave Tracker',ims:'Inventory (IMS)',stock:'Stock',sales:'Sales',returns:'Returns',shipments:'Shipments',vendors:'Vendor Name',vendorpo:'Vendor PO',ageing:'Inventory Ageing',catalog:'Catalog',samples:'Sample Style MIS',prodcheck:'Production Checklist',attendance:'Attendance',mulmulcost:'Mulmul Product Cost',bunaicost:'Bunai Product Cost',vendorcost:'Vendor Product Cost',contentcal:'Content Calendar',warehouse:'Warehouse',scot:'SCOT — Calling List',inventory:'Team Assets'};

function toggleSidebar() {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('sidebarBackdrop');
  const opening = !sb.classList.contains('open');
  sb.classList.toggle('open', opening);
  bd.classList.toggle('open', opening);
  document.body.style.overflow = opening ? 'hidden' : '';
}
function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebarBackdrop').classList.remove('open');
  document.body.style.overflow = '';
}

// ══════════════════════════════════════════════════════
// DEEP LINKS — every page has a path of its own
// /app is the dashboard and /app/<page> every other page, so a refresh, a
// bookmark, a shared link and back/forward all land where they should. Links
// from before (/app#page, /app?page=x) still open their page and are rewritten
// to the path. pagePath() builds a page's URL and pageFromLocation() reads it
// back; nothing else builds or parses these URLs.
// ══════════════════════════════════════════════════════
const PAGE_NAME_RE = /^[a-z0-9-]+$/;

function pagePath(page) {
  return !page || page === 'dashboard' ? '/app' : '/app/' + page;
}

// The page the address names. An old #page or ?page= link that names a real
// page wins - it is what was just typed or followed, and a hash typed onto
// /app/stock fires popstate before hashchange - then /app/<page>, else the
// dashboard. Any other #fragment is not a page and is ignored.
const isPageName = (v) => !!v && PAGE_NAME_RE.test(v) && !!document.getElementById('page-' + pageDom(v));
function pageFromLocation() {
  const h = (location.hash || '').replace(/^#/, '');
  if (isPageName(h)) return h;
  const q = new URLSearchParams(location.search).get('page');
  if (isPageName(q)) return q;
  const m = /^\/app\/([a-z0-9-]+)\/?$/.exec(location.pathname);
  if (m) return m[1];
  return 'dashboard';
}

// A page's full URL: its path plus whatever other query parameters the address
// already carries, minus the old ?page= and #page.
function urlForPage(page) {
  const q = new URLSearchParams(location.search);
  q.delete('page');
  const s = q.toString();
  return pagePath(page) + (s ? '?' + s : '');
}

// Signed out: to the login page, which brings them back to this page after.
function loginUrl() {
  const back = urlForPage(pageFromLocation());
  return back === '/app' ? '/' : '/?next=' + encodeURIComponent(back);
}
function navElFor(page) {
  return document.querySelector(`.nav-item[onclick*="navigate('${page}'"]`);
}

// A sidebar group header (.nav-section) is only useful when at least one of the
// items under it (up to the next header/divider) is visible for this role. Run
// after the role-based reveal so empty groups' headers don't linger.
function hideEmptyNavSections() {
  const nav = document.querySelector('nav.nav');
  if (!nav) return;
  const kids = [...nav.children];
  kids.forEach((el, i) => {
    if (!el.classList.contains('nav-section')) return;
    let anyVisible = false;
    for (let j = i + 1; j < kids.length; j++) {
      const n = kids[j];
      if (n.classList.contains('nav-section') || n.classList.contains('nav-divider')) break;
      if (n.classList.contains('nav-item') && n.style.display !== 'none') { anyVisible = true; break; }
    }
    el.style.display = anyVisible ? '' : 'none';
  });
}

// ── Sidebar search ──────────────────────────────────
// Shows the tabs whose name - or whose group's name - holds what was typed.
// Only tabs this person has at all: a role-hidden one stays hidden. Enter opens
// the first match, Esc clears, "/" anywhere outside a field jumps here.
function navSearch(q) {
  const s = String(q || '').trim().toLowerCase();
  const nav = document.querySelector('nav.nav');
  if (!nav) return;
  document.getElementById('sidebar').classList.toggle('searching', !!s);
  const kids = [...nav.children];
  let section = null, sectionName = '', any = false;
  const shownIn = new Map();
  kids.forEach(el => {
    if (el.classList.contains('nav-section')) { section = el; sectionName = el.textContent.toLowerCase(); shownIn.set(el, false); return; }
    if (!el.classList.contains('nav-item')) { el.classList.toggle('nav-search-hide', !!s); return; }
    const label = ((el.querySelector('.nav-label-text') || el).textContent || '').toLowerCase();
    const hit = !s || label.includes(s) || sectionName.includes(s);
    el.classList.toggle('nav-search-hide', !hit);
    if (hit && el.style.display !== 'none') { any = true; if (section) shownIn.set(section, true); }
  });
  shownIn.forEach((has, sec) => sec.classList.toggle('nav-search-hide', !!s && !has));
  document.getElementById('navSearchEmpty').style.display = s && !any ? '' : 'none';
}
function navSearchClear() {
  const box = document.getElementById('navSearch');
  if (box) box.value = '';
  navSearch('');
}
function navSearchKey(e) {
  if (e.key === 'Escape') { navSearchClear(); e.target.blur(); return; }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const first = [...document.querySelectorAll('nav.nav .nav-item')]
    .find(n => !n.classList.contains('nav-search-hide') && n.style.display !== 'none');
  if (first) { first.click(); e.target.blur(); }
}
// Picking a tab from the results opens it and puts the whole menu back.
document.addEventListener('click', (e) => {
  const item = e.target.closest && e.target.closest('nav.nav .nav-item');
  if (item && (document.getElementById('navSearch') || {}).value) navSearchClear();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  const box = document.getElementById('navSearch');
  if (!box) return;
  e.preventDefault();
  if (window.innerWidth <= 768 && typeof toggleSidebar === 'function' && !document.getElementById('sidebar').classList.contains('open')) toggleSidebar();
  box.focus();
});

// Pages an Admin can hand to one person. The server has its own list and is the
// one that enforces it; this one only draws the checkboxes and the menu, so a
// key added there needs adding here.
const PAGE_GRANTS = [
  { key: 'sales', label: 'Sales' }, { key: 'returns', label: 'Returns' },
  { key: 'shipments', label: 'Shipments' }, { key: 'vendors', label: 'Vendor Name' }, { key: 'vendorpo', label: 'Vendor PO' }, { key: 'ageing', label: 'Inventory Ageing' }, { key: 'catalog', label: 'Catalog' },
  { key: 'scot', label: 'SCOT' }, { key: 'warehouse', label: 'Warehouse' },
  { key: 'samples', label: 'Sampling' }, { key: 'prodcheck', label: 'Production Checklist' }, { key: 'attendance', label: 'Attendance' }, { key: 'mulmulcost', label: 'Mulmul Product Cost' }, { key: 'bunaicost', label: 'Bunai Product Cost' }, { key: 'vendorcost', label: 'Vendor Product Cost' },
  { key: 'contentcal', label: 'Content Calendar' },
  { key: 'ims', label: 'IMS' },
  { key: 'mis', label: 'MIS Report' }, { key: 'fms', label: 'FMS Admin' },
  { key: 'clients', label: 'Project Master' }, { key: 'dailyreports', label: 'Daily Reports' },
  { key: 'compliance', label: 'Compliance Tracker' },
];
const PAGE_GRANT_KEYS = PAGE_GRANTS.map(g => g.key);

// Does this person get the page - by being an Admin, or because one was handed
// to them. /api/me sends every key for an Admin, but the role is checked too so
// this is right even before that response is read.
function hasPage(key) {
  return !!ME && (ME.role === 'admin' || (Array.isArray(ME.pages) && ME.pages.includes(key)));
}

// The page element a page key shows. Bunai and Vendor Product Cost are Mulmul's page, for the other brands.
const pageDom = (page) => (page === 'bunaicost' || page === 'vendorcost' ? 'mulmulcost' : page === 'b2bexport' ? 'b2b' : page);

// An address can be typed or bookmarked, so never trust it — the page must
// exist and the signed-in role must be allowed to open it.
function canOpenPage(page) {
  if (!page || !document.getElementById('page-' + pageDom(page))) return false;
  if (page === 'mis') return !!ME && (ME.role === 'hod' || hasPage('mis'));
  if (PAGE_GRANT_KEYS.includes(page)) return hasPage(page);
  if (page === 'hr' || page === 'hrsheet') return ME && ME.role === 'admin';
  const el = navElFor(page);
  return !el || el.style.display !== 'none';   // hidden nav item = not their page
}

// Opens the page the address names - on load, on back/forward, and for an old
// #page link pasted in while the app is open. A page this person cannot open
// falls back to the dashboard, as clicking would. The address is then put
// right in place (old link rewritten, refused page shown as /app) without
// adding a history step.
function openFromLocation(asked) {
  const want = asked || pageFromLocation();
  const target = canOpenPage(want) ? want : 'dashboard';
  const url = urlForPage(target);
  if (location.pathname + location.search + location.hash !== url) history.replaceState(null, '', url);
  navigate(target, navElFor(target), true);
}

window.addEventListener('popstate', () => openFromLocation());
// An old #page link while the app is open. Only a real page's name counts; an
// empty "#" or any other fragment is left alone.
window.addEventListener('hashchange', () => {
  const h = (location.hash || '').replace(/^#/, '');
  if (isPageName(h)) openFromLocation(h);
});

// The page navigate() last opened, so that an address change it caused itself,
// or a back/forward step to the page already showing, does not load it twice.
let _navCurrent = null;

function navigate(page, el, fromHistory) {
  if (fromHistory && page === _navCurrent) return;
  // MIS page — admin and HOD (App Role) only
  if (page === 'mis' && ME.role !== 'hod' && !hasPage('mis')) return;
  // HR page — admin only
  if ((page === 'hr' || page === 'hrsheet') && (!ME || ME.role !== 'admin')) return;
  // IMS, Sales, Returns, Shipments, Catalog, Sampling, Warehouse, SCOT — an
  // Admin, or someone an Admin gave that page to. This used to be a line per
  // page asking only "is this an Admin", which left a granted page in the menu
  // that refused to open.
  if (PAGE_GRANT_KEYS.includes(page) && !hasPage(page)) return;
  // Record where we are: a new history step only when the page actually
  // changes, never when back/forward (or the address) is what opened it.
  _navCurrent = page;
  if (!fromHistory && location.pathname !== pagePath(page)) history.pushState(null, '', urlForPage(page));
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n=>n.classList.remove('active'));
  document.getElementById('page-'+pageDom(page)).classList.add('active');
  if (el) el.classList.add('active');
  document.getElementById('topbarTitle').textContent = pageTitles[page] || page;
  // Auto-close mobile drawer after navigation
  if (window.innerWidth <= 768) closeSidebar();
  if (page==='dashboard') loadDashboard();
  if (page==='alltasks') loadAllTasks();
  if (page==='users') loadUsers();
  if (page==='hr') loadHr();
  if (page==='hrm') loadHrm();
  if (page==='influencers') loadInfluencers();
  if (page==='b2b' || page==='b2bexport') { B2B_BOOK = page==='b2bexport' ? 'export' : 'domestic'; loadB2B(); loadB2BParties(); }
  if (page==='approvals') loadApprovals();
  if (page==='fms') loadFMSAdmin();
  if (page==='fms-tasks') loadFMSTasks();
  if (page==='merchfms') loadMerchFMS();
  if (page==='clients') loadClients();
  if (page==='daily') loadDailyForm();
  if (page==='compliance') loadCompliance();
  if (page==='dailyreports') loadDailyReports();
  if (page==='leaves') loadLeaves();
  if (page==='pms') loadPMS();
  if (page==='ims') loadIMS();
  if (page==='stock') { loadStock(); loadStockMovement(); }
  if (page==='sales') loadSales();
  if (page==='returns') loadReturns();
  if (page==='shipments') loadShipments();
  if (page==='vendors') loadVendors();
  if (page==='vendorpo') loadVendorPos();
  if (page==='ageing') loadAgeing();
  if (page==='prodcheck') loadProdCheck();
  if (page==='hrsheet') loadHrSheet();
  if (page==='attendance') loadAttendance();
  if (page==='catalog') loadCatalog(1);
  if (page==='samples') loadSamples();
  if (page==='mulmulcost' || page==='bunaicost' || page==='vendorcost') { MC_BRAND = page==='bunaicost' ? 'bunai' : page==='vendorcost' ? 'vendor' : 'mulmul'; loadMulmulCosts(); }
  if (page==='contentcal') loadContentCal();
  if (page==='warehouse') loadWarehouse();
  if (page==='scot') loadScot();
  if (page==='inventory') loadInventory();
  window.scrollTo(0,0);
}

// ══════════════════════════════════════════════════════
// STOCK — Unicommerce warehouse stock
// Reads /api/stock, which reads the synced tables. Nothing here talks to
// Vinculum directly, so the page renders instantly regardless of their API.
// ══════════════════════════════════════════════════════
let _stockTimer = null;
function stockDebounced() {
  clearTimeout(_stockTimer);
  _stockTimer = setTimeout(loadStock, 300);   // typing shouldn't fire a query per keystroke
}

function stockTile(label, value, note, tone, onclick) {
  const colors = { good: '#16a34a', warn: '#d97706', bad: '#dc2626' };
  return `<div ${onclick ? `onclick="${onclick}" title="Click to see these below" onmouseover="this.style.borderColor='var(--brand)'" onmouseout="this.style.borderColor='var(--border)'" ` : ''}style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px 18px${onclick ? ';cursor:pointer;transition:border-color .15s' : ''}">
    <div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin-bottom:9px">${label}</div>
    <div style="font-size:25px;font-weight:800;letter-spacing:-.02em;line-height:1;color:${colors[tone] || 'var(--foreground)'};font-variant-numeric:tabular-nums">${value}</div>
    ${note ? `<div style="font-size:12px;color:var(--faint);margin-top:6px">${note}</div>` : ''}
  </div>`;
}

// Kicks off a sync and watches it, rather than waiting on one long request.
// A run takes about ten minutes — 20 SKUs per call, plus a forced pause when
// the API's 40-call quota trips — and the server returns as soon as it has
// started. From then on the page just polls, so closing the tab, a flaky
// network or a server restart cannot make a healthy sync look failed.
let _stockPoll = null;

// An alert() is wrong for a job this long — six minutes later the user is on
// another page or another tab, and a modal that hijacks whatever they are doing
// to announce a background task is an interruption, not a courtesy. This says
// the same thing in place, and waits there until it is read.
function stockNotice(kind, text) {
  const el = document.getElementById('stockNotice');
  if (!el) return;
  if (!text) { el.style.display = 'none'; return; }
  const skin = {
    ok:   ['#ECFDF3', '#A6F4C5', '#05603A'],
    busy: ['#FFF8E6', '#FDE68A', '#8A5A00'],
    bad:  ['#FEF3F2', '#FECDCA', '#B42318'],
  }[kind] || ['#F8FAFC', '#E2E8F0', '#334155'];
  el.style.background = skin[0];
  el.style.border = '1px solid ' + skin[1];
  el.style.color = skin[2];
  el.textContent = text;
  el.style.display = 'block';
}

function stockWatch(on) {
  const btn = document.getElementById('stockSyncBtn');
  clearInterval(_stockPoll);
  if (!on) {
    if (btn) { btn.disabled = false; btn.textContent = 'Sync now'; }
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing… (~2 min)'; }
  // Every 20s: cheap for a job this long, and quick enough that the page
  // notices the finish without the user reaching for refresh.
  _stockPoll = setInterval(async () => {
    try {
      const d = await api('/api/stock');
      if (d.lastSync && d.lastSync.ended_at) {
        stockWatch(false);
        stockNotice(d.lastSync.ok ? 'ok' : 'bad', d.lastSync.ok
          ? `Sync finished — ${d.lastSync.rows_seen} stock rows updated. Any new low-stock tasks are in All Tasks.`
          : `Sync failed — ${d.lastSync.error || 'no error recorded'}`);
        await loadStock();
      }
    } catch (_) { /* a blip mid-poll is not a failed sync — keep watching */ }
  }, 20000);
}

async function syncStockNow() {
  try {
    await api('/api/stock/sync', 'POST');
    stockNotice('busy', 'Sync started. It takes about six minutes — you can leave this page, it keeps running.');
    stockWatch(true);
    await loadStock();
  } catch (e) {
    const busy = (e.message || '').includes('already running');
    stockNotice(busy ? 'busy' : 'bad',
      busy ? e.message : 'Could not start the sync — ' + (e.message || 'unknown error'));
    if (busy) stockWatch(true);
  }
}

// ── One-click sync (Stock / Sales / Returns pages) ──
// Triggers the GitHub Actions workflow (stock + orders + returns — Vercel can't
// run the long pull in-process), then watches THIS page's own sync log for the
// fresh run and reloads it. The whole workflow runs regardless of which page's
// button was clicked; each page just waits for its own data to land.
const VIN_SYNC = {
  stock:   { endpoint: '/api/stock',   notice: (k, m) => stockNotice(k, m),  reload: () => loadStock(),   seen: d => d.lastSync && d.lastSync.rows_seen,    label: 'stock rows' },
  // orders_new, not orders_seen: the finish message should report what the run
  // brought back, not the size of the window it re-read.
  sales:   { endpoint: '/api/sales',   notice: (k, m) => salesNotice(k, m),  reload: () => loadSales(),   seen: d => d.lastSync && (d.lastSync.orders_new ?? d.lastSync.orders_seen), label: 'orders pulled' },
  returns: { endpoint: '/api/returns', notice: (k, m) => returnsNotice(k, m), reload: () => loadReturns(), seen: d => d.lastSync && d.lastSync.returns_seen, label: 'returns' },
};
const _vinSyncPoll = {};
function _vinSyncBtn(kind) { return document.getElementById(kind + 'SyncGhBtn'); }
function _vinSyncReset(kind) { const b = _vinSyncBtn(kind); if (b) { b.disabled = false; b.textContent = '↻ Sync now'; } }

async function runVinSync(kind) {
  const cfg = VIN_SYNC[kind]; if (!cfg) return;
  const btn = _vinSyncBtn(kind);
  // Remember the current sync so we can tell when a NEW run has landed.
  let before = null;
  try { const d0 = await api(cfg.endpoint); before = d0.lastSync ? d0.lastSync.started_at : null; } catch (_) {}
  let r;
  try { r = await api('/api/sync/run', 'POST'); } catch (e) { cfg.notice('bad', 'Could not start sync — ' + (e.message || 'error')); return; }
  if (r.error) { cfg.notice('bad', r.error); return; }
  cfg.notice('busy', '⏳ Sync started on GitHub — pulling stock, orders & returns. Takes ~2 min; you can leave this page, it keeps running.');
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing… (~2 min)'; }
  _vinSyncWatch(kind, before, Date.now());
}
function _vinSyncWatch(kind, before, startedAt) {
  const cfg = VIN_SYNC[kind];
  clearInterval(_vinSyncPoll[kind]);
  _vinSyncPoll[kind] = setInterval(async () => {
    if (Date.now() - startedAt > 13 * 60000) {          // stop watching after ~13 min
      clearInterval(_vinSyncPoll[kind]); _vinSyncReset(kind);
      cfg.notice('busy', 'Still running on GitHub — give it another minute, then hit Refresh.');
      return;
    }
    try {
      const d = await api(cfg.endpoint);
      const now = d.lastSync ? d.lastSync.started_at : null;
      if (now && now !== before && d.lastSync.ended_at) {   // a fresh finished run
        clearInterval(_vinSyncPoll[kind]); _vinSyncReset(kind);
        cfg.notice('ok', `✓ Synced — ${Number(cfg.seen(d) || 0).toLocaleString('en-IN')} ${cfg.label} updated.`);
        cfg.reload();
      }
    } catch (_) { /* transient blip — keep watching */ }
  }, 20000);
}

// The warehouse tabs on the Stock page. Codes come from Unicommerce; the names
// are the ones the team uses.
// "warehouse" in the name: the bunai warehouse holds every brand, and the tab
// was read as the Bunai brand.
const STOCK_WH_NAME = { bunai: 'Bunai warehouse', MYNTRA_GUJRAT: 'Gujarat warehouse', __none: 'Not in any warehouse' };
const stockWhName = (w) => STOCK_WH_NAME[w] || w;

function stockDrawWhTabs(list, current, noWh) {
  const host = document.getElementById('stockWhTabs');
  if (!host) return;
  if (list.length < 2 && !noWh && current !== '__none') { host.innerHTML = ''; return; }
  const all = list.reduce((s, w) => s + Number(w.units || 0), 0);
  const tab = (key, label, badge, title) =>
    '<div class="lv-tab' + (current === key ? ' active' : '') + '" onclick="stockPickWh(\'' + dtEscape(key) + '\')"'
    + (title ? ' title="' + dtEscape(title) + '"' : '') + '>'
    + dtEscape(label) + '<span class="lv-tab-badge">' + badge + '</span></div>';
  host.innerHTML = tab('', 'All warehouses', Number(all).toLocaleString('en-IN'))
    + list.map(w => tab(w.warehouse, stockWhName(w.warehouse), Number(w.units).toLocaleString('en-IN'))).join('')
    // Sold, need reordering, and listed by no warehouse - so Bunai + Gujarat +
    // this always add up to the All warehouses reorder count.
    + (noWh || current === '__none'
      ? tab('__none', stockWhName('__none'), Number(noWh || 0).toLocaleString('en-IN') + ' to order',
          'SKUs that sold and need reordering, but no warehouse holds a stock row for them') : '');
}

// The tab answers the click at once and the old figures fade, so it is plain
// that the page is fetching - the new ones take a second or two to arrive.
function stockPickWh(key) {
  document.getElementById('stockWarehouse').value = key;
  document.querySelectorAll('#stockWhTabs .lv-tab').forEach(t => {
    t.classList.toggle('active', (t.getAttribute('onclick') || '').includes("'" + key + "'"));
  });
  stockFade(true);
  loadStock();
  loadStockMovement();
}

// A brand narrows everything the warehouse does: cards, tabs, movement, table.
// The brand sections at the top: All, Bunai, Aaheli, Mulmul, Other - each with
// its units in the warehouse chosen below. A brand comes from the SKU prefix
// (BUNA, BUNAAH, BUNMUL); Other is every SKU with none of them.
const STOCK_BRANDS = [['', 'All brands', 'all'], ['bunai', 'Bunai', 'bunai'], ['aaheli', 'Aaheli', 'aaheli'],
  ['mulmul', 'Mulmul', 'mulmul'], ['other', 'Other', 'other']];
function stockDrawBrandTabs(units, current) {
  const host = document.getElementById('stockBrandTabs');
  if (!host) return;
  const u = units || {};
  host.innerHTML = STOCK_BRANDS.map(([key, label, k]) =>
    '<div class="lv-tab' + (current === key ? ' active' : '') + '" onclick="stockPickBrand(\'' + key + '\')">'
    + label + '<span class="lv-tab-badge">' + Number(u[k] || 0).toLocaleString('en-IN') + '</span></div>').join('');
}

function stockPickBrand(key) {
  if (key !== undefined) document.getElementById('stockBrand').value = key;
  document.querySelectorAll('#stockBrandTabs .lv-tab').forEach(t => {
    t.classList.toggle('active', (t.getAttribute('onclick') || '').includes("('" + (key || '') + "')"));
  });
  stockFade(true);
  loadStock();
  loadStockMovement();
}

// Each card opens the list behind its number: the warehouse, or the stock
// filter that makes the table show exactly those rows.
function stockCard(kind, wh) {
  const low = document.getElementById('stockLow');
  if (kind === 'warehouse') {
    if (low) low.value = '';
    stockPickWh(wh || '');
  } else {
    if (low) low.value = kind;
    stockFade(true);
    loadStock();
  }
  const table = document.getElementById('stockBody');
  if (table) table.closest('table').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function stockFade(on) {
  ['stockTiles', 'stockMovement', 'stockBody'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.style.transition = 'opacity .15s'; el.style.opacity = on ? '0.4' : ''; }
  });
}

// Only the newest request may draw. Two quick tab clicks send two loads, and
// the first can come back last; without this the page would show the warehouse
// that was clicked first under the tab that was clicked second.
let _stockSeq = 0, _stockMoveSeq = 0;
// The page of the list being shown (500 rows a page). Any change of filter, search,
// tab or window starts again at page 1; the page buttons keep the filters.
let _stockPage = 0, _stockSig = null;
const STOCK_FILTER_IDS = ['stockQMin', 'stockQMax', 'stockSMin', 'stockSMax', 'stockFSku', 'stockFName', 'stockSort'];
function stockClearFilters() {
  STOCK_FILTER_IDS.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  stockFilterClose();
  loadStock();
}

// ── Column headings with filters and sort, as in a spreadsheet ──
// [key, label, kind]: text = "contains", range = min/max, list = pick one. The choices live in hidden
// boxes (the page reads them to ask the server, which filters and sorts the whole list, not just the page
// on screen). A heading's ▾ is filled in when a filter or the sort is on it.
const STOCK_COLS = [['sku', 'SKU', 'text'], ['name', 'Product', 'text'], ['warehouse', 'Warehouse', 'list'], ['qty', 'Qty', 'range'], ['sold', 'Sold', 'range']];
const STOCK_BOX = { sku: ['stockFSku'], name: ['stockFName'], qty: ['stockQMin', 'stockQMax'], sold: ['stockSMin', 'stockSMax'] };
let STOCK_POP = null, _stockWhList = [];
const stockVal = (id) => ((document.getElementById(id) || {}).value || '').trim();
function stockColOn(key) {
  if (key === 'warehouse') return !!stockVal('stockWarehouse') || /^-?warehouse$/.test(stockVal('stockSort'));
  return (STOCK_BOX[key] || []).some(id => stockVal(id) !== '') || stockVal('stockSort').replace(/^-/, '') === key;
}
function stockDrawHead() {
  const head = document.getElementById('stockHead');
  if (!head) return;
  const labels = { sku: window._stockSkuLabel || 'SKU', name: 'Product', warehouse: 'Warehouse', qty: 'Qty', sold: window._stockSoldLabel || 'Sold' };
  const sort = stockVal('stockSort');
  head.innerHTML = '<th style="width:44px">#</th>' + STOCK_COLS.map(([key, , ]) => {
    const on = stockColOn(key), right = key === 'qty' || key === 'sold';
    const arrow = sort === key ? ' ↑' : sort === '-' + key ? ' ↓' : '';
    return '<th' + (key === 'sku' ? ' id="stockSkuHeader"' : key === 'sold' ? ' id="stockSoldHeader"' : '') + ' style="white-space:nowrap' + (right ? ';text-align:right' : '') + '">'
      + labels[key] + arrow + ' <button type="button" onclick="stockFilterOpen(event,\'' + key + '\')" title="Sort / filter"'
      + ' style="border:1px solid ' + (on ? 'var(--brand-deep)' : 'transparent') + ';background:' + (on ? 'var(--brand-deep)' : 'transparent') + ';color:' + (on ? '#fff' : 'var(--muted-foreground)')
      + ';border-radius:5px;padding:0 4px;font-size:10px;cursor:pointer;line-height:16px">▾</button></th>';
  }).join('');
}
function stockFilterClose() {
  const pop = document.getElementById('stockFilterPop');
  if (pop) pop.style.display = 'none';
  STOCK_POP = null;
}
document.addEventListener('mousedown', (e) => {
  const pop = document.getElementById('stockFilterPop');
  if (STOCK_POP && pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest('#stockHead button'))) stockFilterClose();
});
function stockFilterOpen(ev, key) {
  ev.stopPropagation();
  const col = STOCK_COLS.find(c => c[0] === key);
  const pop = document.getElementById('stockFilterPop');
  if (STOCK_POP && STOCK_POP.key === key && pop.style.display !== 'none') return stockFilterClose();
  STOCK_POP = { key };
  const label = { sku: window._stockSkuLabel || 'SKU', name: 'Product', warehouse: 'Warehouse', qty: 'Qty', sold: window._stockSoldLabel || 'Sold' }[key];
  const kind = col[2];
  const lab = (t) => '<div style="font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin:10px 0 4px">' + t + '</div>';
  const words = kind === 'range' ? ['Smallest first', 'Largest first'] : ['Sort A → Z', 'Sort Z → A'];
  const sort = stockVal('stockSort');
  const sb = (dir, w) => '<button type="button" class="btn btn-outline" style="padding:4px 10px;font-size:12px;' + (sort === dir + key ? 'background:var(--brand-tint);border-color:var(--brand-deep)' : '')
    + '" onclick="stockSortBy(\'' + dir + key + '\')">' + w + '</button>';
  let h = '<div style="font-weight:700;margin-bottom:4px">' + dtEscape(label) + '</div><div style="display:flex;gap:6px;margin:6px 0 2px">' + sb('', words[0]) + sb('-', words[1]) + '</div>';
  if (kind === 'text') {
    h += lab('Contains') + '<input type="text" id="sfpText" value="' + dtEscape(stockVal(STOCK_BOX[key][0])) + '" placeholder="Type to match" style="width:100%" onkeydown="if(event.key===\'Enter\')stockFilterApply()"/>';
  } else if (kind === 'range') {
    const [a, b] = STOCK_BOX[key];
    h += lab('Between') + '<div style="display:flex;gap:6px"><input type="text" inputmode="numeric" id="sfpMin" placeholder="Min" value="' + dtEscape(stockVal(a)) + '" style="width:100%" onkeydown="if(event.key===\'Enter\')stockFilterApply()"/>'
      + '<input type="text" inputmode="numeric" id="sfpMax" placeholder="Max" value="' + dtEscape(stockVal(b)) + '" style="width:100%" onkeydown="if(event.key===\'Enter\')stockFilterApply()"/></div>';
  } else {
    const cur = stockVal('stockWarehouse');
    h += lab('Show') + [['', 'All warehouses'], ..._stockWhList.map(w => [w, STOCK_WH_NAME[w] || w])].map(([v, t]) =>
      '<label style="display:flex;gap:8px;align-items:center;font-weight:400;margin:4px 0;cursor:pointer"><input type="radio" name="sfpWh" value="' + dtEscape(v) + '"' + (cur === v ? ' checked' : '') + ' style="width:15px;height:15px"/>' + dtEscape(t) + '</label>').join('');
  }
  h += '<div style="display:flex;justify-content:space-between;margin-top:12px">'
    + '<button type="button" class="btn btn-outline" style="padding:5px 12px;font-size:12.5px" onclick="stockFilterClearCol()">Clear</button>'
    + '<button type="button" class="btn btn-primary" style="padding:5px 14px;font-size:12.5px" onclick="stockFilterApply()">Apply</button></div>';
  pop.innerHTML = h;
  const r = ev.currentTarget.getBoundingClientRect();
  pop.style.display = 'block';
  pop.style.top = Math.min(window.innerHeight - 20 - pop.offsetHeight, r.bottom + 6) + 'px';
  pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.left - 100)) + 'px';
  const first = pop.querySelector('input[type=text]');
  if (first) first.focus();
}
// A second click on the same sort takes it off.
function stockSortBy(s) {
  const el = document.getElementById('stockSort');
  el.value = el.value === s ? '' : s;
  stockFilterClose();
  loadStock();
}
function stockFilterApply() {
  const P = STOCK_POP;
  if (!P) return;
  const set = (id, v) => { document.getElementById(id).value = String(v || '').trim(); };
  const kind = STOCK_COLS.find(c => c[0] === P.key)[2];
  if (kind === 'text') set(STOCK_BOX[P.key][0], (document.getElementById('sfpText') || {}).value);
  else if (kind === 'range') { set(STOCK_BOX[P.key][0], (document.getElementById('sfpMin') || {}).value); set(STOCK_BOX[P.key][1], (document.getElementById('sfpMax') || {}).value); }
  else {
    const picked = document.querySelector('input[name=sfpWh]:checked');
    stockFilterClose();
    return stockPickWh(picked ? picked.value : '');
  }
  stockFilterClose();
  loadStock();
}
function stockFilterClearCol() {
  const P = STOCK_POP;
  if (!P) return;
  if (P.key === 'warehouse') { stockFilterClose(); return stockPickWh(''); }
  (STOCK_BOX[P.key] || []).forEach(id => { document.getElementById(id).value = ''; });
  if (stockVal('stockSort').replace(/^-/, '') === P.key) document.getElementById('stockSort').value = '';
  stockFilterClose();
  loadStock();
}
function stockGoPage(p) {
  _stockPage = Math.max(0, p);
  stockFade(true);
  loadStock();
  const table = document.getElementById('stockBody');
  if (table) table.closest('table').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function loadStock() {
  const body = document.getElementById('stockBody');
  const tiles = document.getElementById('stockSynced');
  const syncBtn = document.getElementById('stockSyncBtn');
  if (syncBtn) syncBtn.style.display = 'none';   // replaced by "↻ Sync now" (GitHub trigger)
  const ghBtn = document.getElementById('stockSyncGhBtn');
  if (ghBtn) ghBtn.style.display = (ME && ME.role === 'admin') ? '' : 'none';
  try {
    const q = document.getElementById('stockSearch').value.trim();
    const low = document.getElementById('stockLow').value;
    const soldSel = document.getElementById('stockSoldDays');
    const soldDays = soldSel ? soldSel.value : '';
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (low === 'reorder') params.set('reorder', '1');
    else if (low === 'oos' || low === 'sold') params.set('view', low);
    else if (low !== '') params.set('low', low);
    if (soldDays) params.set('soldDays', soldDays);
    const groupSel = document.getElementById('stockGroupBy');
    const groupBy = groupSel ? groupSel.value : 'sku';
    if (groupBy && groupBy !== 'sku') params.set('groupBy', groupBy);
    const wh = (document.getElementById('stockWarehouse') || {}).value || '';
    if (wh) params.set('warehouse', wh);
    const brand = (document.getElementById('stockBrand') || {}).value || '';
    if (brand) params.set('brand', brand);
    const rangeKeys = { stockQMin: 'qmin', stockQMax: 'qmax', stockSMin: 'smin', stockSMax: 'smax', stockFSku: 'fsku', stockFName: 'fname', stockSort: 'sort' };
    let anyFilter = false;
    for (const [id, key] of Object.entries(rangeKeys)) {
      const v = ((document.getElementById(id) || {}).value || '').trim();
      if (v !== '') { params.set(key, v); anyFilter = true; }
    }
    const clearF = document.getElementById('stockClearF');
    if (clearF) clearF.style.display = anyFilter ? '' : 'none';
    // A different search, filter, tab or window is a different list: back to page 1.
    const sig = params.toString();
    if (sig !== _stockSig) { _stockSig = sig; _stockPage = 0; }
    if (_stockPage > 0) params.set('page', String(_stockPage));

    const ticket = ++_stockSeq;
    const d = await api('/api/stock' + (params.toString() ? '?' + params : ''));
    if (ticket !== _stockSeq) return;
    // A page that no longer exists (the list got shorter): start again.
    if (_stockPage > 0 && !d.notConfigured && d.rows && !d.rows.length) { _stockPage = 0; return loadStock(); }
    stockFade(false);
    stockDrawBrandTabs(d.brandUnits, d.brand || '');
    stockDrawWhTabs(d.warehouses || [], d.warehouse || '', d.noWarehouse || 0);

    if (d.notConfigured) {
      document.getElementById('stockTiles').innerHTML = '';
      body.innerHTML = `<tr><td colspan="6" class="empty">Stock sync hasn't run on this server yet — run <code>npm run sync</code>.</td></tr>`;
      tiles.textContent = '';
      return;
    }

    const totalUnits = d.totals.reduce((s, t) => s + Number(t.units || 0), 0);
    document.getElementById('stockTiles').innerHTML =
      stockTile('Total units', totalUnits.toLocaleString('en-IN'),
        d.totals.length === 1 ? `${d.totals[0].skus} SKUs · ${d.totals[0].styles || 0} styles in ${d.totals[0].warehouse}` : `${d.counts ? d.counts.tracked : 0} SKU-warehouse rows`,
        null, "stockCard('warehouse','')") +
      // Per-warehouse cards only when there is more than one — with a single
      // warehouse the card would just repeat Total units.
      (d.totals.length > 1
        ? d.totals.map(t => stockTile(t.warehouse, Number(t.units).toLocaleString('en-IN'),
            // A SKU is one size, so six sizes of a kurta are six SKUs and one style.
            `${Number(t.skus).toLocaleString('en-IN')} SKUs · ${Number(t.styles || 0).toLocaleString('en-IN')} styles in stock`,
            null, `stockCard('warehouse','${dtEscape(t.warehouse)}')`)).join('') : '') +
      (d.counts && d.counts.out_of_stock > 0
        ? stockTile('Out of stock', d.counts.out_of_stock,
            `sold recently, none left${d.counts.zero_rows ? ` · ${Number(d.counts.zero_rows).toLocaleString('en-IN')} rows at zero` : ''}`,
            'bad', "stockCard('oos')") : '') +
      // Period cards — recompute whenever the "Sold: N days" window changes.
      (d.period && d.period.hasOrders
        ? stockTile(`Sold (${d.period.mtd ? 'MTD' : d.period.soldDays + 'd'})`, Number(d.period.soldUnits).toLocaleString('en-IN'), `${d.period.skusSold} SKUs sold`, null, "stockCard('sold')") +
          stockTile('Needs reorder', Number(d.period.reorderCount).toLocaleString('en-IN'),
            d.period.reorderRule === 'ims' ? `same as IMS To Be Order · ${d.period.mtd ? 'month to date' : 'last ' + d.period.soldDays + ' days'}` : `stock below ${d.period.mtd ? 'month-to-date' : d.period.soldDays + 'd'} sales`, 'warn', "stockCard('reorder')")
        : '');

    // The sync timestamp is the honest part of this page: stale data that looks
    // current is worse than no data, so say plainly when it last ran.
    const agoText = ts => {
      const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
      return mins < 60 ? `${mins} min ago`
           : mins < 1440 ? `${Math.round(mins / 60)} hr ago`
           : `${Math.round(mins / 1440)} days ago`;
    };

    // How old the data is comes from the last SUCCESSFUL run; a failed retry
    // afterwards does not make the numbers on screen any less real. The failure
    // is worth saying, but as a second line, not by hiding the age.
    if (d.lastOk) {
      tiles.textContent = `Synced ${agoText(d.lastOk.started_at)}`;
      tiles.style.color = 'var(--faint)';
    } else {
      tiles.textContent = 'Never synced';
      tiles.style.color = '#d97706';
    }

    // The log row is written when a run starts, so ok=0 with no end time means
    // "still going", not "failed" — reading it as a failure would cry wolf on
    // every sync while it runs.
    if (d.lastSync && !d.lastSync.ended_at) {
      tiles.textContent = `Syncing now — started ${agoText(d.lastSync.started_at)}`;
      tiles.style.color = '#d97706';
      // Landing on the page mid-run (someone else started it, or a refresh)
      // should pick the watch back up, not leave the button looking idle.
      if (!_stockPoll) {
        stockNotice('busy', 'A sync is already running. This page will update on its own when it finishes.');
        stockWatch(true);
      }
    } else if (d.lastSync && !d.lastSync.ok &&
               (!d.lastOk || new Date(d.lastSync.started_at) > new Date(d.lastOk.started_at))) {
      tiles.textContent += ` · last attempt failed: ${d.lastSync.error || 'no error recorded'}`;
      tiles.style.color = '#dc2626';
    }

    const soldHdr = document.getElementById('stockSoldHeader');
    if (d.mtd || d.soldDays) window._stockSoldLabel = 'Sold (' + (d.mtd ? 'MTD' : d.soldDays + 'd') + ')';
    _stockWhList = (d.warehouses || []).map(w => w.warehouse);
    // Live check needs real SKUs to ask Vinculum about, and a clubbed row's
    // "SKU" is a key that exists nowhere in Vinculum — so send its members.
    window._stockSkus = [...new Set(d.rows.flatMap(r => r.skus || [r.sku]))];
    const clubbed = (d.groupBy || 'sku') !== 'sku';
    // Orders live behind an admin-only endpoint, and Stock is not an admin-only
    // page — so the rows only become clickable for someone who could read them.
    const canOrders = hasPage('sales');
    window._stockRows = d.rows;
    const topPager = document.getElementById('stockPagerTop');
    if (topPager) topPager.innerHTML = d.rows.length ? stockPagerInner(d) : '';
    const skuHdr = document.getElementById('stockSkuHeader');
    window._stockSkuLabel = clubbed ? (d.groupBy === 'design' ? 'Design' : 'Style') : 'SKU';
    stockDrawHead();
    body.innerHTML = d.rows.length ? d.rows.map((r, i) => {
      const qty = Number(r.qty);
      const sold = Number(r.sold) || 0;
      // Flagged when the IMS says to order it - the same rule as the card.
      const toOrder = Number(r.toOrder) || 0;
      const reorder = toOrder > 0;
      const colour = qty <= 0 ? '#dc2626' : qty <= 5 ? '#d97706' : 'var(--foreground)';
      const soldCol = reorder ? '#dc2626' : 'var(--muted-foreground)';
      return `<tr${canOrders ? ` onclick="stockOrders(${i})" style="cursor:pointer" title="See the orders behind this row"` : ''}>
        <td style="color:var(--faint);font-variant-numeric:tabular-nums">${(d.offset || 0) + i + 1}</td>
        <td style="white-space:nowrap;font-family:var(--font-mono);font-size:12px">${dtEscape(r.sku)}${r.skuCount > 1
          ? ` <span style="font-family:var(--font-sans);font-size:10.5px;color:var(--faint)" title="${dtEscape((r.skus || []).join(', '))}">${r.skuCount} SKUs</span>`
          : ''}</td>
        <td>${dtEscape(r.description || '—')}${clubbed && r.nameCount > 1
          ? ` <span style="font-size:10.5px;color:var(--faint)">· ${r.nameCount} names</span>`
          : ''}</td>
        <td style="white-space:nowrap">${dtEscape(r.warehouse)}</td>
        <td style="text-align:right;font-weight:600;font-variant-numeric:tabular-nums;color:${colour}">${qty.toLocaleString('en-IN')}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;color:${soldCol}">${sold ? sold.toLocaleString('en-IN') : '—'}${reorder ? ` <span style="font-size:10.5px;font-weight:700;color:#dc2626" title="IMS To Be Order: order ${toOrder}">⚠ order ${toOrder}</span>` : ''}</td>
      </tr>`;
    }).join('') + stockPager(d)
      : `<tr><td colspan="6" class="empty">No stock matches this filter</td></tr>`;

  } catch (e) {
    body.innerHTML = `<tr><td colspan="6" class="empty">Could not load stock — ${dtEscape(e.message || 'unknown error')}</td></tr>`;
  }
}

// Which rows these are, and the way to the next and the previous page: above the table and under it.
function stockPagerInner(d) {
  const from = d.rows.length ? (d.offset || 0) + 1 : 0, to = (d.offset || 0) + d.rows.length;
  const cut = d.truncated ? ' · the list was cut short - narrow the search' : '';
  const btn = (label, page, on) => on
    ? `<button class="btn btn-sm btn-outline" onclick="stockGoPage(${page})">${label}</button>`
    : `<button class="btn btn-sm btn-outline" disabled style="opacity:.45">${label}</button>`;
  return btn('‹ Previous', (d.page || 0) - 1, d.page > 0)
    + `<span style="margin:0 12px">Showing ${from.toLocaleString('en-IN')}–${to.toLocaleString('en-IN')} · page ${(d.page || 0) + 1}${cut}</span>`
    + btn('Next ›', (d.page || 0) + 1, d.hasMore);
}
function stockPager(d) {
  return `<tr><td colspan="6" style="text-align:center;padding:12px;font-size:12.5px;color:var(--muted-foreground)">${stockPagerInner(d)}</td></tr>`;
}

// A row on the Stock page → the orders behind it. A clubbed row is a product
// rather than a SKU, so its members are asked for together: querying them one at
// a time would list the same order once per size the customer bought. The window
// matches the "Sold (Nd)" column the row is already showing, so the count in the
// row and the orders in the popup are the same set of facts.
async function stockOrders(i) {
  const r = (window._stockRows || [])[i];
  if (!r) return;
  const skus = (r.skus && r.skus.length) ? r.skus : [r.sku];
  const soldSel = document.getElementById('stockSoldDays');
  const days = soldSel ? soldSel.value : '';
  const label = skus.length > 1 ? `${r.sku} · ${skus.length} SKUs` : r.sku;

  document.getElementById('salesDetailTitle').textContent = label;
  document.getElementById('salesDetailSummary').textContent = 'Loading…';
  document.getElementById('salesDetailBody').innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';
  const pager = document.getElementById('salesDetailPager');
  if (pager) pager.textContent = '';
  const breakdown = document.getElementById('salesDetailBreakdown');
  if (breakdown) breakdown.innerHTML = '';
  document.getElementById('salesDetailModal').classList.add('open');

  const params = new URLSearchParams({ skus: skus.join(',') });
  if (days === 'mtd') {
    // The sales endpoint takes dates, which say "since the 1st" more exactly
    // than a day count can. India's calendar, like the server's.
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    params.set('from', today.slice(0, 8) + '01');
    params.set('to', today);
  } else if (days) params.set('days', days);
  // The row is one warehouse; the popup must count the same stock the row does.
  if (r.warehouse) params.set('warehouse', r.warehouse);
  const d = await api('/api/sales/sku?' + params.toString());
  if (d.error) {
    document.getElementById('salesDetailSummary').textContent = 'Could not load orders — ' + dtEscape(d.error);
    document.getElementById('salesDetailBody').innerHTML = '<tr><td colspan="9" class="empty">—</td></tr>';
    return;
  }
  const s = d.summary || {};
  const orders = d.orders || [];
  document.getElementById('salesDetailTitle').textContent = label + (r.description ? ' — ' + r.description : '');
  document.getElementById('salesDetailSummary').textContent =
    `${Number(s.qty || 0).toLocaleString('en-IN')} units sold${days === 'mtd' ? ' month to date' : days ? ' in the last ' + days + ' days' : ''}`
    + ` · ${inr(s.value)} · ${d.stock != null ? Number(d.stock).toLocaleString('en-IN') : '—'} in stock`
    + `${r.warehouse ? ' at ' + r.warehouse : ''} · ${Number(s.orders || 0)} orders`;
  // What the row clubbed, spelled out. A product can sit on stock and sell
  // nothing, and then the orders table below is empty — this is the part that
  // still answers "what are those SKUs?", which is what the row's badge promised.
  if (breakdown && (d.members || []).length > 1) {
    breakdown.innerHTML = `<div style="border:1px solid var(--border);border-radius:10px;overflow:hidden">
      <div style="display:flex;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted-foreground);background:var(--muted, #f8fafc);padding:7px 12px">
        <div style="flex:1">SKU</div>
        <div style="width:90px;text-align:right">Stock</div>
        <div style="width:90px;text-align:right">Sold</div>
        <div style="width:90px;text-align:right">Orders</div>
      </div>
      ${d.members.map(m => `<div style="display:flex;padding:6px 12px;font-size:12.5px;border-top:1px solid var(--border)">
        <div style="flex:1;font-family:var(--font-mono);font-size:12px">${dtEscape(m.sku)}</div>
        <div style="width:90px;text-align:right;font-variant-numeric:tabular-nums;color:${Number(m.stock) > 0 ? 'var(--foreground)' : '#dc2626'}">${m.stock == null ? '—' : Number(m.stock).toLocaleString('en-IN')}</div>
        <div style="width:90px;text-align:right;font-variant-numeric:tabular-nums">${m.qty ? Number(m.qty).toLocaleString('en-IN') : '—'}</div>
        <div style="width:90px;text-align:right;font-variant-numeric:tabular-nums;color:var(--muted-foreground)">${m.orders || '—'}</div>
      </div>`).join('')}
    </div>`;
  }

  // The orders query is capped; saying so beats a list that quietly stops.
  if (pager && orders.length >= 200) pager.textContent = 'Showing the 200 most recent of ' + Number(s.orders || 0) + ' orders';
  salesRenderOrders(orders, 'salesDetailBody');
  if (!orders.length) {
    document.getElementById('salesDetailBody').innerHTML =
      `<tr><td colspan="9" class="empty">No orders${days ? ' in the last ' + days + ' days' : ''} for ${skus.length > 1 ? 'these ' + skus.length + ' SKUs' : 'this SKU'}${Number(d.stock) > 0 ? ' — but ' + Number(d.stock).toLocaleString('en-IN') + ' units are in stock' : ''}.</td></tr>`;
  }
}

// Live check — asks Unicommerce for the current stock of the SKUs on screen
// (up to 20, the API's per-call cap) right now, updates the snapshot, and
// re-renders. This is the genuinely-live path: a single fast call, so it works
// even on Vercel where the full sync cannot. Narrow the search first to check
// exactly the product you want.
async function liveCheckStock() {
  const all = window._stockSkus || [];
  const skus = all.slice(0, 20);
  if (!skus.length) { stockNotice('busy', 'Nothing to check — search a SKU or product first, then Live check.'); return; }
  const btn = document.getElementById('stockLiveBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  try {
    const d = await api('/api/stock/live?skus=' + encodeURIComponent(skus.join(',')));
    if (d.error) {
      stockNotice('bad', 'Live check failed — ' + d.error);
    } else {
      stockNotice('ok', `Live checked ${d.checked} SKU(s) from Unicommerce just now — ${d.found} in stock.` +
        (all.length > 20 ? ' (first 20 shown — narrow the search to check others)' : ''));
      await loadStock();
    }
  } catch (e) {
    stockNotice('bad', 'Live check failed — ' + (e.message || 'network error'));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '⚡ Live check'; }
  }
}

// ══════════════════════════════════════════════════════
// IMS (embedded Apps Script web app — Admin, or someone given the page)
// ══════════════════════════════════════════════════════
function loadIMS() {
  if (!hasPage('ims')) return;                    // hard gate
  if (_imsLoaded) return;                         // load the iframe once
  const frame = document.getElementById('imsFrame');
  const note  = document.getElementById('imsConfigNote');
  if (!frame) return;
  if (!IMS_WEBAPP_URL) {                           // no URL set yet
    if (note) note.style.display = 'block';
    frame.style.display = 'none';
    return;
  }
  if (note) note.style.display = 'none';
  frame.style.display = 'block';
  // The page's own "token" cookie can be blocked (strict privacy settings,
  // some extensions) even while this Bearer token still works for every
  // other call, so it rides along on the iframe's URL too - the one request
  // here that cannot carry an Authorization header.
  const authToken = localStorage.getItem('authToken');
  frame.src = IMS_WEBAPP_URL + (authToken ? (IMS_WEBAPP_URL.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(authToken) : '');
  _imsLoaded = true;
}

// ══════════════════════════════════════════════════════
// DASHBOARD
// ══════════════════════════════════════════════════════
async function loadDashboard() {
  const empFilter = document.getElementById('dashEmployeeFilter');
  const empVal = empFilter ? empFilter.value : 'all';
  const isAdmin = ME.role === 'admin';
  const isHod = ME.role === 'hod';
  const isPC = ME.role === 'pc';
  // ME.department may be blank — server will resolve from DB
  const hodParam = isHod ? '&hodDept='+encodeURIComponent(ME.department||'') : '';

  // PC date range params
  const dateFrom = isPC ? (document.getElementById('pcDateFrom')?.value || '') : '';
  const dateTo   = isPC ? (document.getElementById('pcDateTo')?.value || '') : '';
  const dateParams = (isPC && dateFrom && dateTo) ? `&dateFrom=${dateFrom}&dateTo=${dateTo}` : '';

  const baseUrl = (isAdmin || isHod || isPC)
    ? `/api/dashboard?employee=${empVal}${hodParam}${dateParams}&taskType=`
    : `/api/dashboard?taskType=`;
  // FMS goes out with the other two. It counts towards Total and Pending, so
  // fetching it afterwards meant the cards were drawn once without it and then
  // again with it, and the numbers visibly jumped a second after the page
  // settled. Three requests either way - they just travel together now.
  const fmsUrl = `/api/fms-dashboard${(isAdmin || isHod || isPC) ? `?employee=${empVal}` : ''}`;
  const [dDel, dChl, dFms] = await Promise.all([
    api(baseUrl + 'delegation'),
    api(baseUrl + 'checklist'),
    api(fmsUrl)
  ]);

  // Error check: show error to user if DB or API fails
  if (dDel.error || dChl.error) {
    const errMsg = dDel.error || dChl.error;
    console.error('Dashboard API error:', errMsg);
    document.getElementById('dPending').textContent = 'Err';
    document.getElementById('dRevised').textContent = 'Err';
    document.getElementById('dCompleted').textContent = 'Err';
    document.getElementById('dashTbody').innerHTML = `<tr><td colspan="6" style="color:red;padding:16px;text-align:center">⚠️ Data load failed: ${errMsg}<br><small>Check /api/debug for details</small></td></tr>`;
    return;
  }

  // Keep raw per-type stats so the count cards can update per selected tab.
  window._dashStats = { del: dDel, chl: dChl };
  // Before the cards are drawn, not after.
  await loadDashFMS(dFms);
  renderDashStats(dashType);

  if (isAdmin || isHod || isPC) {
    empFilter.style.display = 'block';

    if (isPC) {
      // Show date range filter for PC
      const drFilter = document.getElementById('pcDateRangeFilter');
      if (drFilter) drFilter.style.display = 'flex';
      // Smart dropdown: show only users with pending tasks
      await refreshPCEmployeeDropdown();
    } else if (empFilter.options.length <= 1) {
      const users = await api('/api/users');
      const filtered = isHod
        ? users.filter(u => u.department === ME.department)
        : users;
      filtered.forEach(u => {
        const opt = document.createElement('option');
        opt.value = u.id; opt.textContent = u.name;
        empFilter.appendChild(opt);
      });
    }

    if (isAdmin) {
      document.getElementById('dashBtns').innerHTML = `
        <a class="btn btn-outline" href="${BUNAI_GRAPHICS_URL}" target="_blank" rel="noopener noreferrer"
           style="text-decoration:none">🎨 Bunai Graphics</a>
        <button class="btn btn-yellow" onclick="openHoliday()">🗓 Holidays</button>
        <button class="btn btn-green" onclick="openChecklist()">+ Checklist</button>
        <button class="btn btn-outline" onclick="openChain()" title="One task, several people, one after another">🧱 Step-by-step</button>
        <button class="btn btn-primary" onclick="openDelegate()">+ Delegate</button>`;
    } else if (isHod) {
      document.getElementById('dashBtns').innerHTML = `
        <button class="btn btn-green" onclick="openChecklist()">+ Checklist</button>
        <button class="btn btn-outline" onclick="openChain()" title="One task, several people, one after another">🧱 Step-by-step</button>
        <button class="btn btn-primary" onclick="openDelegate()">+ Delegate</button>`;
    } else if (ME.role === 'user') {
      document.getElementById('dashBtns').innerHTML = `
        <button class="btn btn-outline" onclick="openChain()" title="One task, several people, one after another">🧱 Step-by-step</button>
        <button class="btn btn-primary" onclick="openDelegate()">+ Assign Task</button>`;
    }
  }

  // Chart is (re)built inside renderDashStats() so it always matches the selected tab.

  // Combine both types for the unified pending table
  const allTodayPending = [...(dDel.todayPending||[]), ...(dChl.todayPending||[])];
  window._lastDashTasks = allTodayPending;
  // Rows behind the Completed card — fetched in the same call, filtered client-side.
  window._lastDashCompleted = [...(dDel.todayCompleted||[]), ...(dChl.todayCompleted||[])];
  // Future-dated rows, so the Total view can list what the Total card counts.
  window._lastDashUpcoming  = [...(dDel.upcomingTasks||[]), ...(dChl.upcomingTasks||[])];
  // Keep sort state across reloads (don't reset)
  renderDashTable(allTodayPending, dashType);

  // FMS was loaded above, with the other two, before anything was drawn.
}

// Update the three count cards + chart for the currently selected dashboard tab.
// 'all' → delegation + checklist (+ FMS pending); 'delegation'/'checklist'/'fms' → that type only.
function renderDashStats(type) {
  const s = window._dashStats || {};
  const del = s.del || {}, chl = s.chl || {};
  const fmsPending = (window._lastDashFMS || []).length;
  let pending, revised, completed;
  if (type === 'delegation') {
    pending = del.pending||0; revised = del.revised||0; completed = del.completed||0;
  } else if (type === 'checklist') {
    pending = chl.pending||0; revised = chl.revised||0; completed = chl.completed||0;
  } else if (type === 'fms') {
    pending = fmsPending; revised = 0; completed = 0;
  } else { // 'all'
    pending   = (del.pending||0)   + (chl.pending||0) + fmsPending;
    revised   = (del.revised||0)   + (chl.revised||0);
    completed = (del.completed||0) + (chl.completed||0);
  }
  // Total comes from the server, not pending+revised+completed: those three stop
  // at today, while Total counts future-dated tasks as well.
  const totalAll = (type === 'delegation') ? (del.total || 0)
                 : (type === 'checklist')  ? (chl.total || 0)
                 : (type === 'fms')        ? fmsPending
                 : (del.total || 0) + (chl.total || 0) + fmsPending;
  const upcomingAll = (type === 'delegation') ? (del.upcoming || 0)
                    : (type === 'checklist')  ? (chl.upcoming || 0)
                    : (type === 'fms')        ? 0
                    : (del.upcoming || 0) + (chl.upcoming || 0);
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('dTotal', totalAll);
  setTxt('dUpcoming', upcomingAll);
  setTxt('dPending', pending);
  setTxt('dRevised', revised);
  setTxt('dCompleted', completed);
  renderDashChart(completed, pending, revised);
}

// ── Count cards double as filters for the table below ──────────────────
// 'all' | 'pending' | 'revised' | 'completed'. All four filter in place; the
// completed rows come from the same /api/dashboard call (todayCompleted).
let _dashCard = 'all';

function dashCard(kind, el) {
  _dashCard = kind;
  document.querySelectorAll('.overview-cards .ov-card').forEach(c => {
    const on = c === el;
    c.classList.toggle('is-active', on);
    c.setAttribute('aria-pressed', String(on));
  });
  const title = document.getElementById('dashTableTitle');
  if (title) title.textContent =
    kind === 'pending'   ? 'Pending Tasks'   :
    kind === 'revised'   ? 'Revised Tasks'   :
    kind === 'completed' ? 'Completed Tasks' :
    kind === 'upcoming'  ? 'Upcoming Tasks'  : 'All Pending Tasks';
  if (window._lastDashTasks) renderDashTable(window._lastDashTasks, dashType);
}

// role="button" elements don't fire on Enter/Space by themselves.
function dashCardKey(ev, kind, el) {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  ev.preventDefault();
  dashCard(kind, el);
}

function renderDashChart(completed, pending, revised) {
  const canvas = document.getElementById('dashChart');
  if (!canvas || typeof Chart === 'undefined') return;
  if (dashChartInst) dashChartInst.destroy();
  dashChartInst = new Chart(canvas.getContext('2d'), {
    type:'pie',
    data:{labels:['Completed','Pending','Revised'],datasets:[{data:[completed,pending,revised],backgroundColor:['#10b981','#ef4444','#f59e0b'],borderWidth:3,borderColor:'#fff',hoverOffset:6}]},
    options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>` ${c.label}: ${c.raw}`}}}}
  });
}

// PC: date range change → refresh dropdown then dashboard
async function onPCFilterChange() {
  if (ME.role === 'pc') {
    await refreshPCEmployeeDropdown();
  }
  loadDashboard();
}

function clearPCDateFilter() {
  const df = document.getElementById('pcDateFrom');
  const dt = document.getElementById('pcDateTo');
  if (df) df.value = '';
  if (dt) dt.value = '';
  onPCFilterChange();
}

// Refresh PC employee dropdown — show only users with pending tasks
async function refreshPCEmployeeDropdown() {
  const empFilter = document.getElementById('dashEmployeeFilter');
  if (!empFilter) return;
  const dateFrom = document.getElementById('pcDateFrom')?.value || '';
  const dateTo   = document.getElementById('pcDateTo')?.value   || '';
  const dateQ    = (dateFrom && dateTo) ? `?dateFrom=${dateFrom}&dateTo=${dateTo}` : '';
  const pendingUsers = await api(`/api/users/with-pending-tasks${dateQ}`);
  // Save current dropdown value
  const currentVal = empFilter.value;
  empFilter.innerHTML = '<option value="all">All Employees</option>';
  (pendingUsers || []).forEach(u => {
    const opt = document.createElement('option');
    opt.value = u.id; opt.textContent = u.name;
    empFilter.appendChild(opt);
  });
  // Restore previous selection if still valid
  if (currentVal && [...empFilter.options].some(o => o.value === currentVal)) {
    empFilter.value = currentVal;
  } else {
    empFilter.value = 'all';
  }
}

function dashTab(type, el) {
  dashType = type;
  document.querySelectorAll('#dashTypeTabGroup .tab').forEach(t=>t.classList.remove('active'));
  if(el) el.classList.add('active');
  // Re-render table + count cards without a full API reload
  renderDashStats(dashType);
  if (window._lastDashTasks) {
    renderDashTable(window._lastDashTasks, dashType);
  } else {
    loadDashboard();
  }
}

// FMS Dashboard loader — fetches FMS rows used by the unified pending table
// Takes the payload loadDashboard already fetched. Called without one it
// fetches its own, so it still stands on its own feet.
async function loadDashFMS(prefetched) {
  // Keep the separate section hidden — FMS rows now render inside the main pending table
  const isAdmin = ME.role === 'admin';
  const isHod   = ME.role === 'hod';
  const isPC    = ME.role === 'pc';

  const empFilter = document.getElementById('dashEmployeeFilter');
  const empVal = empFilter ? empFilter.value : 'all';
  const url = `/api/fms-dashboard${(isAdmin||isHod||isPC) ? `?employee=${empVal}` : ''}`;

  const data = prefetched || await api(url);
  if (!data || data.error) {
    window._lastDashFMS = [];
    // Re-render unified table without FMS
    renderDashStats(dashType);
    if (window._lastDashTasks) renderDashTable(window._lastDashTasks, dashType);
    return;
  }

  const rows = data.rows || [];

  // Normalize for unified table
  window._lastDashFMS = rows.map(r => ({
    id: r.stepId || r.id || 0,
    type: 'fms',
    description: `${r.fmsName} — ${r.stepName}`,
    assignedToName: r.doer || '—',
    assignedByName: r.doer || '—',
    due_date: r.planDate || '',
    planValue: r.planValue || '',
    isLate: !!r.isLate,
    status: 'pending'
  }));

  // Re-render unified table + count cards now that FMS data is in
  renderDashStats(dashType);
  if (window._lastDashTasks) renderDashTable(window._lastDashTasks, dashType);
}

function toggleDashDateSort() {
  _dashDateSortState = (_dashDateSortState + 1) % 3; // 0→1→2→0
  const icon = document.getElementById('dashDateSortIcon');
  if (icon) {
    icon.textContent = _dashDateSortState === 0 ? '⇅' : _dashDateSortState === 1 ? '↑' : '↓';
    icon.style.color = _dashDateSortState === 0 ? 'var(--faint)' : 'var(--brand-deep)';
  }
  if (window._lastDashTasks) renderDashTable(window._lastDashTasks, dashType);
}

function renderDashTable(tasks, type) {
  // Show ALL pending tasks (delegation + checklist + FMS) combined
  const isAdmin = ME.role==='admin' || ME.role==='hod';
  const isPC    = ME.role==='pc';
  document.getElementById('dashDoerHead').textContent = (isAdmin||isPC)?'Doer':'Assigned By';
  const showPriority = (type === 'delegation');
  const prioHead = document.getElementById('dashPriorityHead');
  if (prioHead) prioHead.style.display = showPriority ? '' : 'none';
  const tbody = document.getElementById('dashTbody');
  window._dashTaskMap = {};

  // Which rows the active count card draws from. Total means every task, so it
  // reads both lists — otherwise the card could say 4 while the table showed 2.
  const showingCompleted = (_dashCard === 'completed');
  const showingAll       = (_dashCard === 'all');
  const showingUpcoming  = (_dashCard === 'upcoming');
  const openRows  = tasks || [];
  const doneRows  = window._lastDashCompleted || [];
  const laterRows = window._lastDashUpcoming || [];   // open, due after today

  // A revised delegation task comes back in the open list whatever its date, so
  // one dated in the future is in BOTH lists. Merging without this would print
  // it twice and make Total's row count disagree with the card.
  const dedupe = rows => {
    const seen = new Set();
    return rows.filter(t => {
      const key = `${t.type}:${t.id}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  };

  // Total = outstanding work, so completed rows are left out of it entirely.
  const source = showingCompleted ? doneRows
               : showingUpcoming  ? laterRows
               : showingAll       ? dedupe([...openRows, ...laterRows])
               : openRows;

  // Merge in FMS rows when the user wants 'all' or 'fms'. FMS rows are open
  // steps with no completed state, so they are left out of the completed view.
  let combined = (type === 'fms') ? [] : source.slice();
  if (!showingCompleted && !showingUpcoming && (!type || type === 'all' || type === 'fms')) {
    const fmsRows = window._lastDashFMS || [];
    combined = combined.concat(fmsRows);
  }

  // Two independent filters: the tab picks the task type, the count card picks
  // the status. FMS rows carry no status, so they count as plain pending.
  let allPending = combined.filter(t => {
    const matchType = (!type || type === 'all') ? true : t.type === type;
    const st = t.status || 'pending';
    const matchCard = (showingAll || showingUpcoming) ? (st !== 'completed') : (st === _dashCard);
    return matchType && matchCard;
  });
  // Apply date sort
  if (_dashDateSortState === 1) {
    allPending = [...allPending].sort((a,b) => (a.due_date||a.date||'').localeCompare(b.due_date||b.date||''));
  } else if (_dashDateSortState === 2) {
    allPending = [...allPending].sort((a,b) => (b.due_date||b.date||'').localeCompare(a.due_date||a.date||''));
  }
  const colCount = showPriority ? 6 : 5;
  if (!allPending.length) {
    const emptyMsg = showingCompleted ? 'No completed tasks in this range'
                   : showingUpcoming ? 'Nothing scheduled after today'
                   : _dashCard === 'revised' ? 'No revised tasks'
                   : _dashCard === 'pending' ? 'No pending tasks 🎉'
                   : 'No pending tasks 🎉';
    tbody.innerHTML = `<tr><td colspan="${colCount}" class="empty">${emptyMsg}</td></tr>`; return;
  }
  const typeBadge = t => {
    if (t.type === 'fms') return `<span style="font-size:10px;background:#fff7ed;color:#A63F43;padding:2px 8px;border-radius:10px;font-weight:700;border:1px solid #fed7aa">📊 FMS</span>`;
    if (t.type === 'checklist') return `<span style="font-size:10px;background:#f0fdf4;color:#16a34a;padding:2px 8px;border-radius:10px;font-weight:700;border:1px solid #bbf7d0">✅ Checklist</span>`;
    return `<span style="font-size:10px;background:#eff6ff;color:#1d4ed8;padding:2px 8px;border-radius:10px;font-weight:700;border:1px solid #bfdbfe">📋 Delegation</span>`;
  };
  tbody.innerHTML = allPending.map(t => {
    if (t.type === 'fms') {
      const lateBadge = t.isLate
        ? `<span style="font-size:10px;background:#fef2f2;color:#dc2626;padding:2px 8px;border-radius:10px;font-weight:700;border:1px solid #fecaca">⏰ Late</span>`
        : `<span style="font-size:10px;background:#f0fdf4;color:#16a34a;padding:2px 8px;border-radius:10px;font-weight:700;border:1px solid #bbf7d0">✅ On Track</span>`;
      const dateCell = t.due_date
        ? `<span style="${t.isLate?'color:#dc2626;font-weight:600':''}">${fmtDate(t.due_date)}</span>`
        : `<span style="color:var(--faint);font-size:12px">${t.planValue||'—'}</span>`;
      return `<tr>
        <td style="white-space:nowrap">${typeBadge(t)}</td>
        <td>${t.description}</td>
        <td>${t.assignedToName}</td>
        <td>${dateCell}</td>
        ${showPriority ? `<td>—</td>` : ''}
        <td>${lateBadge}</td>
      </tr>`;
    }
    if (t.id) window._dashTaskMap[t.id] = t;
    const clientPill = t.client_name
      ? `<div style="margin-top:3px"><span style="font-size:10px;background:#fff7ed;color:#A63F43;padding:2px 7px;border-radius:6px;font-weight:600">🏢 ${dtEscape(t.client_name)}</span></div>`
      : '';
    const revisedPill = (t.status === 'revised' && t.waiting_approval != 1)
      ? `<div style="margin-top:3px"><span style="font-size:10px;background:#fffbeb;color:#d97706;padding:2px 7px;border-radius:6px;font-weight:600">🔄 Revised</span></div>`
      : '';
    const isDeleg = t.type === 'delegation';
    return `<tr onclick="window._dashTaskMap[${t.id}]&&openTaskDetail(window._dashTaskMap[${t.id}])" style="cursor:pointer" title="Click to view details">
      <td style="white-space:nowrap">${typeBadge(t)}</td>
      <td>${t.description||t.desc}${clientPill}${revisedPill}</td>
      <td>${(isAdmin||isPC)?t.assignedToName:t.assignedByName}</td>
      <td>${fmtDate(t.due_date||t.date)}</td>
      ${showPriority ? `<td>${isDeleg ? `<span class="priority-badge ${t.priority||'low'}">${t.priority||'low'}</span>` : '—'}</td>` : ''}
      <td onclick="event.stopPropagation()">
        ${t.status === 'completed' ? `
          <span class="status-badge completed">✓ Completed</span>
        ` : t.waiting_approval==1 ? `
          <span style="font-size:11px;color:#f59e0b;font-weight:600">⏳ Waiting Approval${t.approverName?` · ${dtEscape(t.approverName)}`:''}</span>
        ` : `
          ${(!isPC || t.type==='checklist') ? `<button class="action-btn done" onclick="updateStatus(${t.id},'completed','dashboard','${t.type}')">Done</button>` : ''}
          ${(!isPC && t.type!=='checklist') ? `<button class="action-btn revise" style="margin-left:3px" onclick="openReviseModal(${t.id},'${t.type}')">Revise</button>` : ''}
        `}
      </td>
    </tr>`;
  }).join('');
}

// ══════════════════════════════════════════════════════
// ALL TASKS
// ══════════════════════════════════════════════════════
let allTasksData = [];
let taskStatusFilter = 'pending';

let allTasksPage = 1;
const ALL_TASKS_PAGE_SIZE = 50;

async function loadAllTasks() {
  const isAdmin = ME.role==='admin';
  const isHod = ME.role==='hod';
  const isPC = ME.role==='pc';
  const isUser = ME.role==='user';
  const isDesktop = window.innerWidth >= 768;

  // Show/hide assign task button based on role
  const assignBtn = document.getElementById('tasksAssignBtn');
  if (assignBtn) assignBtn.style.display = (isAdmin || isHod || isUser) ? '' : 'none';

  // Delegate by Me tab — show only for users who can assign tasks
  const dbmTab = document.getElementById('tasksTabDelByMe');
  if (dbmTab) dbmTab.style.display = (isAdmin || isHod || isUser) ? '' : 'none';

  // All Checklist tab — admin/HOD only: full history (past, today, upcoming) + completed, filterable by employee
  const chlAllTab = document.getElementById('tasksTabChlAll');
  if (chlAllTab) chlAllTab.style.display = (isAdmin || isHod) ? '' : 'none';
  const isChecklistFull = tasksType === 'checklist-full';

  // PC desktop, or Admin/HOD on the All Checklist tab: show user filter + date range
  const filtersDiv = document.getElementById('tasksUserDateFilters');
  const showUserDateFilters = (isPC && isDesktop) || ((isAdmin || isHod) && isChecklistFull);
  if (filtersDiv) {
    filtersDiv.style.display = showUserDateFilters ? 'flex' : 'none';
  }

  const fetchType = tasksType === 'delegatebyme' ? 'delegation' : (isChecklistFull ? 'checklist' : tasksType);
  const mineParam = tasksType === 'delegatebyme' ? '&mine=1' : '';
  const fullParam = isChecklistFull ? '&full=1' : '';
  const data = await api(`/api/tasks?type=${fetchType}${mineParam}${fullParam}`);

  // Flatten all tasks — admin, HOD and PC get grouped response
  let allTasks = [];
  if (tasksType === 'delegatebyme') {
    if (data.grouped) {
      data.grouped.forEach(g => g.tasks.forEach(t => allTasks.push(t)));
    } else {
      allTasks = data.tasks || [];
    }
    allTasks = allTasks.filter(t => String(t.assigned_by) === String(ME.id));
  } else if (isAdmin || isHod || ME.role==='pc') {
    (data.grouped||[]).forEach(g => {
      g.tasks.forEach(t => allTasks.push(t));
    });
  } else {
    allTasks = data.tasks || [];
  }
  allTasksData = allTasks;
  allTasksPage = 1;

  // PC desktop, or Admin/HOD on All Checklist: populate employee dropdown
  if (showUserDateFilters) {
    const userSel = document.getElementById('tasksUserFilter');
    if (userSel) {
      const prevVal = userSel.value;
      const uniqueUsers = {};
      allTasks.forEach(t => {
        if (t.assigned_to && t.assignedToName) uniqueUsers[t.assigned_to] = t.assignedToName;
      });
      userSel.innerHTML = '<option value="all">All Employees</option>';
      Object.entries(uniqueUsers).sort((a,b)=>a[1].localeCompare(b[1])).forEach(([id,name]) => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = name;
        userSel.appendChild(opt);
      });
      if (prevVal && [...userSel.options].some(o => o.value === prevVal)) userSel.value = prevVal;
    }
  }

  renderTasksTable();
}

function clearTasksDateFilter() {
  const f = document.getElementById('tasksDateFrom');
  const t = document.getElementById('tasksDateTo');
  if (f) f.value = '';
  if (t) t.value = '';
  filterTasks();
}

function filterTasks() { allTasksPage = 1; renderTasksTable(); }

function filterTaskStatus(status, el) {
  taskStatusFilter = status;
  allTasksPage = 1;
  document.querySelectorAll('#page-alltasks .tab-group .tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  renderTasksTable();
}

function renderTasksTable() {
  const isAdmin = ME.role==='admin' || ME.role==='hod'; // HOD gets admin-like view
  // PC gets view-only — see ME.role==='pc' branch in actionBtns below
  const search = (document.getElementById('taskSearch')?.value||'').toLowerCase();
  const userFilterVal = document.getElementById('tasksUserFilter')?.value || 'all';
  const dateFrom = document.getElementById('tasksDateFrom')?.value || '';
  const dateTo = document.getElementById('tasksDateTo')?.value || '';
  const container = document.getElementById('tasksContent');

  const todayStr = new Date().toISOString().slice(0, 10);
  let tasks = allTasksData.filter(t => {
    // A revised task is still active (not done), so it belongs under "Pending".
    // "Upcoming" is a date bucket, not a status — any open task dated after
    // today, whether it is pending or was revised into the future.
    const matchStatus =
      taskStatusFilter === 'all'      ? true :
      // A locked step of a step-by-step task cannot be worked on yet, so it is
      // upcoming, not pending, whatever its (empty) date says.
      taskStatusFilter === 'pending'  ? ((t.status === 'pending' || t.status === 'revised') && t.chain_locked != 1 && (!t.due_date || t.due_date <= todayStr)) :
      taskStatusFilter === 'upcoming' ? (t.status !== 'completed' && (t.due_date > todayStr || t.chain_locked == 1)) :
      t.status === taskStatusFilter;
    const matchSearch = !search ||
      (t.description||'').toLowerCase().includes(search) ||
      (t.chain_title||'').toLowerCase().includes(search) ||
      (t.assignedToName||'').toLowerCase().includes(search) ||
      (t.assignedByName||'').toLowerCase().includes(search) ||
      (t.due_date||'').includes(search) ||
      (t.remarks||'').toLowerCase().includes(search) ||
      (t.status||'').toLowerCase().includes(search) ||
      (t.priority||'').toLowerCase().includes(search);
    const matchUser = userFilterVal === 'all' || String(t.assigned_to) === String(userFilterVal);
    const matchDateFrom = !dateFrom || (t.due_date && t.due_date >= dateFrom);
    const matchDateTo = !dateTo || (t.due_date && t.due_date <= dateTo);
    return matchStatus && matchSearch && matchUser && matchDateFrom && matchDateTo;
  });

  if (!tasks.length) {
    container.innerHTML = `<div class="empty tasks-slide-in" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">No tasks found</div>`;
    return;
  }

  const totalPages = Math.ceil(tasks.length / ALL_TASKS_PAGE_SIZE);
  const pageTasks = tasks.slice((allTasksPage-1)*ALL_TASKS_PAGE_SIZE, allTasksPage*ALL_TASKS_PAGE_SIZE);

  // Re-build rows only for this page
  const isDelegateByMe = tasksType === 'delegatebyme';
  const isChecklistFull = tasksType === 'checklist-full';
  const isClickable = tasksType === 'delegation' || isDelegateByMe;
  // Group by doer only for roles that see more than their own work, and only
  // once a single employee has not been picked from the filter.
  const groupByDoer = (isAdmin || ME.role === 'pc') && userFilterVal === 'all';
  if (isClickable) window._taskDetailMap = {};
  // Shared row builder — the flat and grouped views must render rows identically.
  const rowsFor = rowList => rowList.map(t => {
    const isCompleted = t.status === 'completed';
    // A locked step of a step-by-step task is shown, but cannot be acted on
    // until the step ahead of it is done - treated like waiting, with its own label.
    const isLocked = t.chain_locked == 1;
    const isWaiting = t.waiting_approval == 1 || isLocked;
    const isChecklist = tasksType === 'checklist' || isChecklistFull;
    const editType = isDelegateByMe ? 'delegation' : (isChecklistFull ? 'checklist' : tasksType);
    if (isClickable) window._taskDetailMap[t.id] = t;

    const actionBtns = (isAdmin || isDelegateByMe) ? `
      <button class="action-btn edit" style="padding:4px 7px" onclick="openEditTask(${t.id},'${editType}')" title="Edit">✏️</button>
      <button class="action-btn delete" style="padding:4px 7px;margin-left:3px" onclick="deleteTask(${t.id},'${editType}')" title="Delete">🗑</button>
      <button class="action-btn" style="background:#eff6ff;color:#1d4ed8;padding:4px 7px;margin-left:3px" onclick="openComments(${t.id},'${editType}')" title="Comments">💬</button>
      ${!isCompleted && !isWaiting ? `<button class="action-btn done" style="margin-left:3px" onclick="updateStatus(${t.id},'completed','alltasks','${editType}')">Done</button>` : ''}
      ${!isChecklist && !isCompleted && !isWaiting ? `<button class="action-btn revise" style="margin-left:3px" onclick="openReviseModal(${t.id},'${editType}')">Revise</button>` : ''}
      ${isLocked ? `<span style="font-size:11px;color:#64748b;font-weight:600;margin-left:4px">🔒 After step ${t.chain_step - 1}</span>` : isWaiting ? `<span style="font-size:11px;color:#f59e0b;font-weight:600;margin-left:4px">⏳ Waiting</span>` : ''}
    ` : (ME.role==='pc') ? `
      <button class="action-btn" style="background:#eff6ff;color:#1d4ed8;padding:4px 7px" onclick="openComments(${t.id},'${tasksType}')" title="Comments">💬</button>
      ${isChecklist && !isCompleted && !isWaiting ? `<button class="action-btn done" style="margin-left:3px" onclick="updateStatus(${t.id},'completed','alltasks','${tasksType}')">Done</button>` : ''}
      ${isWaiting ? `<span style="font-size:11px;color:#f59e0b;font-weight:600;margin-left:4px">⏳ Waiting</span>` : ''}
    ` : `
      <button class="action-btn" style="background:#eff6ff;color:#1d4ed8;padding:4px 7px" onclick="openComments(${t.id},'${tasksType}')" title="Comments">💬</button>
      ${!isCompleted && !isWaiting ? `
        <button class="action-btn done" style="margin-left:3px" onclick="updateStatus(${t.id},'completed','alltasks','${tasksType}')">Done</button>
        ${!isChecklist ? `<button class="action-btn revise" style="margin-left:3px" onclick="openReviseModal(${t.id},'${tasksType}')">Revise</button>` : ''}
      ` : ''}
      ${isLocked ? `<span style="font-size:11px;color:#64748b;font-weight:600;margin-left:4px">🔒 Waiting for step ${t.chain_step - 1}</span>` : isWaiting ? `<span style="font-size:11px;color:#f59e0b;font-weight:600;margin-left:4px">⏳ Waiting Approval</span>` : ''}
    `;
    const clientCell = (tasksType === 'delegation' || isDelegateByMe)
      ? `<td style="white-space:nowrap;font-size:12px">${t.client_name ? `<span style="background:#fff7ed;color:#A63F43;padding:2px 7px;border-radius:6px;font-weight:600">🏢 ${dtEscape(t.client_name)}</span>` : '<span style="color:var(--faint)">—</span>'}</td>`
      : '';
    const trClick = isClickable
      ? `onclick="openTaskDetail(window._taskDetailMap[${t.id}])" style="cursor:pointer" title="Click to view details"`
      : '';
    return `<tr ${trClick}>
      <td style="white-space:nowrap;padding-right:12px" onclick="event.stopPropagation()">${actionBtns}</td>
      <td>${t.chain_id ? `<a href="#" onclick="event.stopPropagation();openChainView(${t.chain_id});return false" style="display:inline-block;font-size:11px;font-weight:700;color:var(--brand-deep);background:var(--brand-tint);padding:2px 8px;border-radius:6px;margin-bottom:3px;text-decoration:none">🧱 ${dtEscape(t.chain_title || 'Step-by-step')} · Step ${t.chain_step} of ${t.chain_total}</a><br>` : ''}${t.description||''}</td>
      <td style="white-space:nowrap">${t.assignedToName||''}</td>
      <td style="white-space:nowrap">${t.assignedByName||''}</td>
      <td style="white-space:nowrap">${fmtDate(t.due_date||'')||''}${(isChecklist && t.end_date) ? `<div style="font-size:10px;color:var(--faint);font-weight:600">🏁 ends ${fmtDate(t.end_date)}</div>` : ''}</td>
      ${clientCell}
      <td style="color:var(--muted-foreground);max-width:220px;word-break:break-word;overflow-wrap:anywhere;font-size:12px">${t.remarks||'—'}</td>
      <td style="white-space:nowrap"><span class="status-badge ${isLocked ? '' : t.status}"${isLocked ? ' style="background:#f1f5f9;color:#64748b"' : ''}>${isLocked ? '🔒 Locked' : t.waiting_approval==1?'Awaiting Approval':t.status==='revised'?'Revised':t.status.charAt(0).toUpperCase()+t.status.slice(1)}</span></td>
    </tr>`;
  }).join('');
  const pageRows = rowsFor(pageTasks);

  const paginationHtml = totalPages > 1 ? `
    <div style="display:flex;align-items:center;justify-content:center;gap:10px;padding:12px;border-top:1px solid var(--border);font-size:13px;color:var(--muted-foreground)">
      <button onclick="if(allTasksPage>1){allTasksPage--;renderTasksTable();}" 
        style="padding:4px 12px;border:1.5px solid var(--border);border-radius:6px;background:var(--card);cursor:pointer;font-size:12px;${allTasksPage===1?'opacity:.4;cursor:not-allowed;pointer-events:none;':''}" >
        ◀ Prev
      </button>
      <span>Page <strong>${allTasksPage}</strong> of <strong>${totalPages}</strong> &nbsp;(${tasks.length} tasks)</span>
      <button onclick="if(allTasksPage<${totalPages}){allTasksPage++;renderTasksTable();}"
        style="padding:4px 12px;border:1.5px solid var(--border);border-radius:6px;background:var(--card);cursor:pointer;font-size:12px;${allTasksPage===totalPages?'opacity:.4;cursor:not-allowed;pointer-events:none;':''}" >
        Next ▶
      </button>
    </div>` : '';

  const showClientCol = tasksType === 'delegation' || tasksType === 'delegatebyme';
  const headHtml = `<thead><tr>
      <th style="white-space:nowrap">Action</th>
      <th>Desc</th>
      <th>Doer</th>
      <th>Assignee</th>
      <th>Date</th>
      ${showClientCol ? '<th>Project</th>' : ''}
      <th>Remarks</th>
      <th>Status</th>
    </tr></thead>`;
  const minW = showClientCol ? '820px' : '700px';

  // ── Grouped view ──
  // Only worth it when the viewer actually sees several people's work; a normal
  // user has one doer, so a single group would be pure noise. Groups render
  // collapsed, which is why this view drops pagination — the page stays short
  // until something is opened.
  if (groupByDoer) {
    const groups = new Map();
    for (const t of tasks) {
      const key = t.assigned_to || 'unassigned';
      if (!groups.has(key)) groups.set(key, { name: t.assignedToName || 'Unassigned', rows: [] });
      groups.get(key).rows.push(t);
    }
    const ordered = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));

    const pill = (text, bg, fg) =>
      `<span style="background:${bg};color:${fg};font-size:11px;font-weight:600;padding:3px 10px;border-radius:var(--radius-full);white-space:nowrap">${text}</span>`;

    const blocks = ordered.map((g, i) => {
      const done    = g.rows.filter(t => t.status === 'completed').length;
      const revised = g.rows.filter(t => t.status === 'revised').length;
      const pending = g.rows.filter(t => t.status === 'pending').length;
      return `<div class="user-task-block">
        <div class="utb-header" onclick="toggleTaskGroup(this)">
          <div style="display:flex;align-items:center;gap:10px;min-width:0">
            <span class="utb-arrow" style="color:var(--faint);font-size:11px;transition:transform .15s">▶</span>
            <span class="utb-name">${dtEscape(g.name)}</span>
          </div>
          <div class="utb-actions" style="flex-wrap:wrap;justify-content:flex-end">
            ${pill(`${g.rows.length} total`, 'var(--muted)', 'var(--muted-foreground)')}
            ${pending ? pill(`${pending} pending`, '#fef2f2', '#dc2626') : ''}
            ${revised ? pill(`${revised} revised`, '#fffbeb', '#d97706') : ''}
            ${done    ? pill(`${done} completed`, '#f0fdf4', '#16a34a') : ''}
          </div>
        </div>
        <div class="utb-body">
          <div class="flat-tasks-scroll">
            <table style="min-width:${minW};width:100%">${headHtml}<tbody>${rowsFor(g.rows)}</tbody></table>
          </div>
        </div>
      </div>`;
    }).join('');

    container.innerHTML = `
      <div class="tasks-slide-in">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:var(--card);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-xs);padding:12px 18px;margin-bottom:10px">
          <span style="font-size:13px;font-weight:600;color:var(--muted-foreground)">${ordered.length} doer${ordered.length === 1 ? '' : 's'} · ${tasks.length} task${tasks.length === 1 ? '' : 's'}</span>
          <div style="display:flex;gap:8px">
            <button class="btn btn-outline btn-sm" onclick="setAllTaskGroups(true)">Expand all</button>
            <button class="btn btn-outline btn-sm" onclick="setAllTaskGroups(false)">Collapse all</button>
          </div>
        </div>
        ${blocks}
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="flat-tasks-table tasks-slide-in">
      <div class="flat-tasks-scroll">
        <table style="min-width:${minW};width:100%">
          ${headHtml}
          <tbody>${pageRows}</tbody>
        </table>
      </div>
      ${paginationHtml}
    </div>`;
}

function toggleTaskGroup(header) {
  const body = header.nextElementSibling;
  const open = body.classList.toggle('open');
  const arrow = header.querySelector('.utb-arrow');
  if (arrow) arrow.style.transform = open ? 'rotate(90deg)' : '';
}

function setAllTaskGroups(open) {
  document.querySelectorAll('#tasksContent .user-task-block').forEach(b => {
    b.querySelector('.utb-body').classList.toggle('open', open);
    const arrow = b.querySelector('.utb-arrow');
    if (arrow) arrow.style.transform = open ? 'rotate(90deg)' : '';
  });
}

function tasksTab(type, el) {
  tasksType = type;
  document.querySelectorAll('#tasksTypeTabGroup .tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  loadAllTasks();
}

function openTaskDetail(t) {
  const priorityColors = { urgent:'#dc2626', high:'#ea580c', medium:'#d97706', low:'#16a34a' };
  const statusLabels = { pending:'Pending', completed:'Completed', revised:'Revision Requested', transferred:'Transferred' };
  const row = (label, value) => value
    ? `<div style="display:flex;gap:10px;align-items:flex-start;border-bottom:1px solid var(--border);padding-bottom:10px">
        <span style="min-width:110px;color:var(--muted-foreground);font-size:12px;font-weight:600;padding-top:1px">${label}</span>
        <span style="flex:1;word-break:break-word;overflow-wrap:anywhere">${value}</span>
      </div>`
    : '';
  const urlVal = t.url
    ? `<a href="${dtEscape(t.url)}" target="_blank" rel="noopener" style="color:#2563eb;text-decoration:underline;word-break:break-all">${dtEscape(t.url)}</a>`
    : null;
  const priorityBadge = t.priority
    ? `<span style="background:${priorityColors[t.priority]||'var(--muted-foreground)'}22;color:${priorityColors[t.priority]||'var(--muted-foreground)'};padding:2px 9px;border-radius:5px;font-weight:600;font-size:12px">${t.priority.charAt(0).toUpperCase()+t.priority.slice(1)}</span>`
    : null;
  const statusBadge = t.status
    ? `<span class="status-badge ${t.status}" style="font-size:12px">${t.waiting_approval==1?'Awaiting Approval':(statusLabels[t.status]||t.status)}</span>`
    : null;

  document.getElementById('tdTitle').textContent = '📋 ' + (t.description || 'Task Detail');
  document.getElementById('tdBody').innerHTML = [
    row('Description', dtEscape(t.description||'')),
    row('Doer', dtEscape(t.assignedToName||'')),
    row('Assigned By', dtEscape(t.assignedByName||'')),
    row('Due Date', fmtDate(t.due_date||'')),
    row('Project', t.client_name ? `<span style="background:#fff7ed;color:#A63F43;padding:2px 8px;border-radius:6px;font-weight:600">🏢 ${dtEscape(t.client_name)}</span>` : null),
    row('Priority', priorityBadge),
    row('Status', statusBadge),
    row('Approval', t.approval === 'yes' ? '<span style="color:#16a34a;font-weight:600">Required</span>' : '<span style="color:var(--muted-foreground)">Not required</span>'),
    row('Approver', (t.approval === 'yes' && t.approverName) ? dtEscape(t.approverName) : null),
    row('Remarks', t.remarks ? dtEscape(t.remarks) : null),
    // Only present once a revision has actually been requested.
    row('Revision Reason', t.revise_reason
      ? `<span style="background:#fffbeb;color:#d97706;padding:4px 10px;border-radius:6px;display:inline-block">${dtEscape(t.revise_reason)}</span>`
      : null),
    row('URL', urlVal || '<span style="color:var(--faint)">No URL</span>'),
  ].filter(Boolean).join('');
  document.getElementById('taskDetailModal').classList.add('open');
}

function toggleBlock(header) { header.nextElementSibling.classList.toggle('open'); }

// ══════════════════════════════════════════════════════
// TASK ACTIONS
// ══════════════════════════════════════════════════════
async function updateStatus(id, status, from, type) {
  const r = await api(`/api/tasks/${id}/status`,'PUT',{status, type: type || dashType});
  if (r.error) { showToast('⚠️ ' + r.error, 'error'); return; }
  if (r.needsApproval) {
    showToast('✅ Approval request sent to your manager!');
  }
  if (from==='dashboard') loadDashboard(); else loadAllTasks();
  loadApprovalBadge();
}

async function deleteTask(id, type) {
  // A step of a step-by-step task is deleted with the whole task, so say so.
  const t = (window._taskDetailMap || {})[id];
  const msg = t && t.chain_id
    ? `This is step ${t.chain_step} of "${t.chain_title}". Deleting it deletes the whole step-by-step task - all ${t.chain_total} steps. Continue?`
    : 'Delete this task?';
  if (!await uiConfirm(msg)) return;
  const r = await api(`/api/tasks/${id}?type=${type||tasksType}`,'DELETE');
  if (r && r.error) return showToast('⚠️ ' + r.error, 'error');
  if (r && r.chain) showToast(`✅ Whole task deleted (${r.deleted} step${r.deleted === 1 ? '' : 's'})`);
  loadAllTasks();
}

// ══════════════════════════════════════════════════════
// REVISE DATE MODAL
// ══════════════════════════════════════════════════════
function openReviseModal(taskId, taskType) {
  const today = new Date().toISOString().split('T')[0];
  // Min date = tomorrow
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const minDate = tomorrow.toISOString().split('T')[0];

  document.getElementById('reviseTaskId').value = taskId;
  document.getElementById('reviseTaskType').value = taskType;
  document.getElementById('reviseDate').value = '';
  document.getElementById('reviseDate').min = minDate;
  document.getElementById('reviseReason').value = '';
  document.getElementById('reviseErr').style.display = 'none';
  document.getElementById('reviseDateModal').classList.add('open');
}

async function submitRevise() {
  const taskId   = document.getElementById('reviseTaskId').value;
  const taskType = document.getElementById('reviseTaskType').value;
  const newDate  = document.getElementById('reviseDate').value;
  const reason   = document.getElementById('reviseReason').value.trim();
  const err      = document.getElementById('reviseErr');
  err.style.display = 'none';

  if (!newDate) { err.textContent='Please select a new date'; err.style.display='block'; return; }

  // Send revise request with new date
  const r = await api(`/api/tasks/${taskId}/status`,'PUT',{
    status: 'revised',
    type: taskType,
    newDate,
    reason
  });

  if (r.error) { err.textContent = r.error; err.style.display='block'; return; }

  closeModal('reviseDateModal');
  if (r.needsApproval) {
    showToast('✅ Revision request sent to manager!');
  } else {
    showToast('Task revised with new date!');
  }
  loadDashboard();
  loadAllTasks();
  loadApprovalBadge();
}

// ══════════════════════════════════════════════════════
// EDIT TASK MODAL (Admin only)
// ══════════════════════════════════════════════════════
async function openEditTask(id, type) {
  // Fetch task details
  const data = await api(`/api/tasks/${id}/detail?type=${type}`);
  if (data.error) { showToast(data.error,'error'); return; }
  const t = data.task;

  document.getElementById('editTId').value = id;
  document.getElementById('editTType').value = type;
  document.getElementById('editTDesc').value = t.description || '';
  document.getElementById('editTDate').value = t.due_date || '';
  document.getElementById('editTRemarks').value = t.remarks || '';
  document.getElementById('editTaskErr').style.display = 'none';

  // Show/hide priority, approval, and URL for delegation only
  const isDeleg = type === 'delegation';
  document.getElementById('editTPriorityWrap').style.display = isDeleg ? 'block' : 'none';
  document.getElementById('editTApprovalWrap').style.display = isDeleg ? 'block' : 'none';
  const urlWrap = document.getElementById('editTUrlWrap');
  if (urlWrap) urlWrap.style.display = isDeleg ? 'block' : 'none';
  if (isDeleg) {
    document.getElementById('editTPriority').value = t.priority || 'low';
    document.getElementById('editTApproval').value = t.approval || 'no';
    const urlEl = document.getElementById('editTUrl');
    if (urlEl) urlEl.value = t.url || '';
  }

  document.getElementById('editTaskModal').classList.add('open');
}

async function saveEditTask() {
  const id      = document.getElementById('editTId').value;
  const type    = document.getElementById('editTType').value;
  const desc    = document.getElementById('editTDesc').value.trim();
  const date    = document.getElementById('editTDate').value;
  const remarks = document.getElementById('editTRemarks').value.trim();
  const err     = document.getElementById('editTaskErr');
  err.style.display = 'none';

  if (!desc) { err.textContent='Description required'; err.style.display='block'; return; }
  if (!date)  { err.textContent='Date required'; err.style.display='block'; return; }

  const body = { desc, date, remarks, type };
  if (type === 'delegation') {
    body.priority = document.getElementById('editTPriority').value;
    body.approval = document.getElementById('editTApproval').value;
    const urlEl = document.getElementById('editTUrl');
    body.url = urlEl ? (urlEl.value.trim() || null) : null;
  }

  const r = await api(`/api/tasks/${id}/edit`,'PUT', body);
  if (r.error) { err.textContent = r.error; err.style.display='block'; return; }

  closeModal('editTaskModal');
  showToast('Task updated!');
  loadAllTasks();
}

// ══════════════════════════════════════════════════════
// COMMENTS
// ══════════════════════════════════════════════════════
async function openComments(taskId, taskType) {
  document.getElementById('commentTaskId').value = taskId;
  document.getElementById('commentTaskType').value = taskType;
  document.getElementById('commentInput').value = '';
  await loadComments(taskId, taskType);
  document.getElementById('commentModal').classList.add('open');
}

async function loadComments(taskId, taskType) {
  const comments = await api(`/api/comments/${taskType}/${taskId}`);
  const container = document.getElementById('commentsList');
  if (!comments.length) {
    container.innerHTML = `<div class="comment-empty">No comments yet. Be the first!</div>`;
    return;
  }
  container.innerHTML = comments.map(c => `
    <div class="comment-item">
      <div class="comment-header">
        <span class="comment-author">👤 ${c.userName}</span>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="comment-time">${new Date(c.created_at).toLocaleString('en-IN')}</span>
          <button class="action-btn delete" style="padding:2px 7px;font-size:10px" onclick="deleteComment(${c.id})">✕</button>
        </div>
      </div>
      <div class="comment-text">${c.comment}</div>
    </div>`).join('');
  container.scrollTop = container.scrollHeight;
}

async function addComment() {
  const taskId = document.getElementById('commentTaskId').value;
  const taskType = document.getElementById('commentTaskType').value;
  const comment = document.getElementById('commentInput').value.trim();
  if (!comment) return;
  await api('/api/comments','POST',{taskId, taskType, comment});
  document.getElementById('commentInput').value = '';
  await loadComments(taskId, taskType);
}

async function deleteComment(id) {
  if (!await uiConfirm('Delete this comment?')) return;
  await api(`/api/comments/${id}`,'DELETE');
  const taskId = document.getElementById('commentTaskId').value;
  const taskType = document.getElementById('commentTaskType').value;
  await loadComments(taskId, taskType);
}

async function bulkDelete(userId) {
  if (!await uiConfirm(`Delete all ${tasksType} tasks for this user?`)) return;
  await api(`/api/tasks/user/${userId}?type=${tasksType}`,'DELETE');
  loadAllTasks();
}

async function transferToday(userId) {
  await api(`/api/tasks/user/${userId}/transfer-today?type=${tasksType}`,'PUT');
  loadAllTasks();
  showToast('Tasks moved to today!');
}

// ══════════════════════════════════════════════════════
// DELEGATE MODAL
// ══════════════════════════════════════════════════════
async function openDelegate() {
  document.getElementById('delegateErr').style.display='none';
  document.getElementById('dDesc').value='';
  document.getElementById('dUrl').value='';
  document.getElementById('dRemarks').value='';
  document.getElementById('dPriority').value='low';
  document.getElementById('dApproval').value='no';
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('dDate').value=today;
  document.getElementById('dDate').min=today;
  const [users, clients] = await Promise.all([api('/api/users'), api('/api/clients')]);
  // Cache for email lookup in onDelegateApproverChange()
  window._delegateUsers = users || [];
  const opts = (users || []).map(u=>`<option value="${u.id}" data-email="${dtEscape(u.email||'')}">${u.name}</option>`).join('');
  _dDoerPick = _dDoerPick || createUserPicker('dDoer', { placeholder: 'Select doer(s)' });
  _dDoerPick.setUsers(users || []);
  _dDoerPick.clear();
  document.getElementById('dApprover').innerHTML='<option value="">Select Approver</option>'+opts;
  // Client dropdown — pulls from Client Master
  const clientOpts = (clients || []).map(c => `<option value="${c.id}">${dtEscape(c.name)}</option>`).join('');
  document.getElementById('dClient').innerHTML = '<option value="">— No Project —</option>' + clientOpts;
  // Hidden by default — only shown when Approval Required = Yes
  document.getElementById('dApproverGroup').style.display = 'none';
  document.getElementById('dApproverEmail').style.display = 'none';
  document.getElementById('delegateModal').classList.add('open');
}

function onDelegateApprovalChange() {
  const approval = document.getElementById('dApproval').value;
  const group = document.getElementById('dApproverGroup');
  if (approval === 'yes') {
    group.style.display = 'block';
  } else {
    group.style.display = 'none';
    document.getElementById('dApprover').value = '';
    document.getElementById('dApproverEmail').style.display = 'none';
  }
}

function onDelegateApproverChange() {
  const sel = document.getElementById('dApprover');
  const opt = sel.options[sel.selectedIndex];
  const email = opt ? opt.getAttribute('data-email') : '';
  const box = document.getElementById('dApproverEmail');
  const text = document.getElementById('dApproverEmailText');
  if (email) {
    text.textContent = email;
    box.style.display = 'block';
  } else {
    box.style.display = 'none';
  }
}

async function saveDelegate() {
  const err = document.getElementById('delegateErr');
  err.style.display='none';
  const doers = _dDoerPick ? _dDoerPick.getSelected() : [];
  const date = document.getElementById('dDate').value;
  const desc = document.getElementById('dDesc').value.trim();
  const priority = document.getElementById('dPriority').value;
  const approval = document.getElementById('dApproval').value;
  const remarks = document.getElementById('dRemarks').value.trim();
  const url = document.getElementById('dUrl').value.trim() || null;
  const approver = approval === 'yes' ? document.getElementById('dApprover').value : '';
  const client_id = document.getElementById('dClient').value || null;
  if (!doers.length) { err.textContent='Please select at least one doer'; err.style.display='block'; return; }
  if (!date) { err.textContent='Please select a date'; err.style.display='block'; return; }
  if (!desc) { err.textContent='Description is required'; err.style.display='block'; return; }
  if (approval === 'yes' && !approver) { err.textContent='Please select an approver'; err.style.display='block'; return; }
  if (approval === 'yes' && doers.includes(String(approver))) { err.textContent='The approver cannot also be one of the doers — please deselect them.'; err.style.display='block'; return; }
  const r = await api('/api/tasks','POST',{type:'delegation',desc,assignedTo:doers,date,priority,approval,approver,remarks,client_id,url});
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
  closeModal('delegateModal');
  if (doers.length > 1) {
    showToast(`Task delegated to ${r.created ?? doers.length} employees!`);
  } else if (r.adjusted) {
    showToast(`Task delegated! 📅 Moved to ${r.effectiveDate} (holiday/week-off)`);
  } else {
    showToast('Task delegated successfully!');
  }
  loadDashboard();
}

// ══════════════════════════════════════════════════════
// STEP-BY-STEP TASK - one task, several people, in order
// Each step is its own delegated task; only step 1 is open at first, and each
// next one opens (and its doer is told) when the one before is marked Done.
// ══════════════════════════════════════════════════════
let CH_STEPS = [], CH_USERS = [], _chainViewId = null;
const chBlank = () => ({ desc: '', doer: '', days: '1' });

async function openChain() {
  document.getElementById('chainErr').style.display = 'none';
  document.getElementById('chTitle').value = '';
  document.getElementById('chRemarks').value = '';
  document.getElementById('chPriority').value = 'low';
  const [users, clients] = await Promise.all([api('/api/users'), api('/api/clients')]);
  CH_USERS = Array.isArray(users) ? users : [];
  document.getElementById('chClient').innerHTML = '<option value="">— No Project —</option>'
    + (clients || []).map(c => `<option value="${c.id}">${dtEscape(c.name)}</option>`).join('');
  CH_STEPS = [chBlank(), chBlank()];
  chainDraw();
  document.getElementById('chainModal').classList.add('open');
  document.getElementById('chTitle').focus();
}

function chainDraw() {
  const opts = (sel) => '<option value="">Who does it</option>' + CH_USERS.map(u =>
    `<option value="${u.id}"${String(u.id) === String(sel) ? ' selected' : ''}>${dtEscape(u.name)}</option>`).join('');
  const grid = 'display:grid;grid-template-columns:28px 2.4fr 1.4fr .6fr 22px;gap:6px;align-items:center';
  document.getElementById('chSteps').innerHTML =
    `<div style="${grid};font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted-foreground);margin-bottom:4px">
       <span>#</span><span>What to do</span><span>Doer</span><span>Days</span><span></span></div>`
    + CH_STEPS.map((s, i) => `<div style="${grid};margin-bottom:6px">
       <span style="font-weight:700;color:var(--brand-deep)">${i + 1}</span>
       <input type="text" value="${dtEscape(s.desc)}" placeholder="${i === 0 ? 'e.g. Get the bricks' : 'Next step'}" oninput="CH_STEPS[${i}].desc=this.value"/>
       <select onchange="CH_STEPS[${i}].doer=this.value">${opts(s.doer)}</select>
       <input type="number" min="0" max="365" value="${dtEscape(s.days)}" oninput="CH_STEPS[${i}].days=this.value"/>
       <a href="#" onclick="chainDropStep(${i});return false" title="Remove" style="color:#b91c1c;text-decoration:none;text-align:center">✕</a>
     </div>`).join('');
}
function chainAddStep() { CH_STEPS.push(chBlank()); chainDraw(); }
function chainDropStep(i) { CH_STEPS.splice(i, 1); while (CH_STEPS.length < 2) CH_STEPS.push(chBlank()); chainDraw(); }

async function saveChain(btn) {
  const err = document.getElementById('chainErr');
  err.style.display = 'none';
  const fail = (m) => { err.textContent = m; err.style.display = 'block'; };
  const title = document.getElementById('chTitle').value.trim();
  const steps = CH_STEPS.filter(s => s.desc.trim() || s.doer).map(s => ({ desc: s.desc.trim(), assignedTo: s.doer, days: s.days }));
  if (!title) return fail('Write what the main task is.');
  if (steps.length < 2) return fail('Add at least two steps.');
  const bad = steps.findIndex(s => !s.desc || !s.assignedTo);
  if (bad > -1) return fail('Step ' + (bad + 1) + ' needs both what to do and who does it.');
  const done = hrmBusy(btn, 'Assigning…');
  try {
    const r = await api('/api/task-chains', 'POST', {
      title, steps, priority: document.getElementById('chPriority').value,
      client_id: document.getElementById('chClient').value || null,
      remarks: document.getElementById('chRemarks').value.trim(),
    });
    if (r.error) return fail(r.error);
    closeModal('chainModal');
    showToast(`✅ ${steps.length}-step task assigned — step 1 is due ${fmtDate(r.firstDue)}`);
    if (typeof loadDashboard === 'function') loadDashboard();
    if (document.getElementById('page-alltasks')?.classList.contains('active')) loadAllTasks();
  } finally { done(); }
}

// The whole chain: every step, whose it is, and where it stands.
async function openChainView(id) {
  _chainViewId = id;
  const box = document.getElementById('cvSteps');
  box.innerHTML = '<div style="font-size:13px;color:var(--faint)">Loading…</div>';
  document.getElementById('cvTitle').textContent = '🧱 Step-by-step task';
  document.getElementById('cvSub').textContent = '';
  document.getElementById('cvDelete').style.display = 'none';
  document.getElementById('chainViewModal').classList.add('open');
  const d = await api('/api/task-chains/' + id);
  if (d.error) { box.innerHTML = '<div style="color:#b91c1c;font-size:13px">' + dtEscape(d.error) + '</div>'; return; }
  document.getElementById('cvTitle').textContent = '🧱 ' + d.title;
  document.getElementById('cvSub').textContent = (d.status === 'done' ? '✅ Complete' + (d.done ? ' · ' + d.done : '') : d.done + ' of ' + d.steps.length + ' steps done')
    + ' · by ' + d.created_by_name + (d.client_name ? ' · ' + d.client_name : '');
  document.getElementById('cvDelete').style.display = d.canEdit ? '' : 'none';
  const current = d.steps.find(s => s.status !== 'completed');
  box.innerHTML = d.steps.map(s => {
    const isDone = s.status === 'completed';
    const isNow = current && current.id === s.id;
    const icon = isDone ? '✅' : s.locked ? '🔒' : s.waiting_approval ? '⏳' : '🟡';
    const state = isDone ? 'Done'
      : s.locked ? `Waiting for step ${s.step - 1} · gets ${s.days} day${s.days == 1 ? '' : 's'} once it opens`
      : s.waiting_approval ? 'Done, waiting for approval'
      : 'Now · due ' + fmtDate(s.due_date);
    return `<div style="display:flex;gap:12px;align-items:flex-start;padding:10px 12px;border:1px solid var(--border);border-radius:10px;margin-bottom:8px${isNow ? ';background:var(--brand-tint);border-color:var(--brand-mid)' : ''}">
      <div style="font-size:18px;line-height:1.2">${icon}</div>
      <div style="flex:1">
        <div style="font-weight:700;font-size:13.5px">Step ${s.step}: ${dtEscape(s.description)}</div>
        <div style="font-size:12.5px;color:var(--muted-foreground);margin-top:2px">${dtEscape(s.doer)} · ${dtEscape(state)}</div>
      </div></div>`;
  }).join('');
}

async function chainDelete() {
  if (!_chainViewId || !await uiConfirm('Delete this task and all its steps? This cannot be undone.')) return;
  const r = await api('/api/task-chains/' + _chainViewId, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  closeModal('chainViewModal');
  showToast('✅ Deleted');
  if (typeof loadDashboard === 'function') loadDashboard();
  if (document.getElementById('page-alltasks')?.classList.contains('active')) loadAllTasks();
}

// ══════════════════════════════════════════════════════
// CHECKLIST MODAL - Recurring
// ══════════════════════════════════════════════════════
async function openChecklist() {
  document.getElementById('checklistErr').style.display='none';
  document.getElementById('checklistSuccess').style.display='none';
  document.getElementById('cDesc').value='';
  document.getElementById('cRemarks').value='';
  document.getElementById('cFrequency').value='daily';
  document.getElementById('cPreview').style.display='none';
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('cDate').value=today;
  document.getElementById('cDate').min=today;
  document.getElementById('cEndDate').value='';
  document.getElementById('cEndDate').min=today;
  const [users, clients] = await Promise.all([api('/api/users'), api('/api/clients')]);
  _cDoerPick = _cDoerPick || createUserPicker('cDoer', { placeholder: 'Select employee(s)' });
  _cDoerPick.setUsers(users || []);
  _cDoerPick.clear();
  document.getElementById('cClient').innerHTML='<option value="">— No Project —</option>'+
    (clients || []).map(c=>`<option value="${c.id}">${dtEscape(c.name)}</option>`).join('');

  populateFrequencyOptions();
  ['cFrequency','cDate','cEndDate','cDesc'].forEach(id=>{
    document.getElementById(id).onchange = updateChecklistPreview;
    document.getElementById(id).oninput = updateChecklistPreview;
  });

  document.getElementById('checklistModal').classList.add('open');
}

// ══════════════════════════════════════════════════════
// MULTI-SELECT EMPLOYEE PICKER
//
// One task can now go to several people at once. A native <select multiple>
// would have been less code, but it needs Ctrl-click — which people do not
// discover and which barely works on a touchscreen — so this is a checkbox list
// in a dropdown, with a search box and Select all / Clear.
//
// Selection is held here rather than in the DOM, so the caller asks for
// getSelected() instead of scraping checkboxes.
// ══════════════════════════════════════════════════════
// Built once each, the first time their modal opens.
let _dDoerPick = null, _cDoerPick = null;
let _mpickCloserBound = false;
const _mpickOpen = [];

function createUserPicker(hostId, { placeholder = 'Select employees' } = {}) {
  const host = document.getElementById(hostId);
  if (!host) return null;
  let users = [], selected = new Set(), filter = '';

  host.classList.add('mpick');
  host.innerHTML =
    '<button type="button" class="mpick-trigger">' +
      '<span class="mpick-text"></span><span class="mpick-caret">▼</span></button>' +
    '<div class="mpick-panel" hidden>' +
      '<input type="text" class="mpick-search" placeholder="Search employee…">' +
      '<div class="mpick-bar">' +
        '<button type="button" class="mpick-all">Select all</button>' +
        '<button type="button" class="mpick-none">Clear</button></div>' +
      '<div class="mpick-list"></div></div>';

  const trigger = host.querySelector('.mpick-trigger');
  const text    = host.querySelector('.mpick-text');
  const panel   = host.querySelector('.mpick-panel');
  const search  = host.querySelector('.mpick-search');
  const list    = host.querySelector('.mpick-list');

  const visible = () => {
    const q = filter.trim().toLowerCase();
    return q ? users.filter(u => (u.name || '').toLowerCase().includes(q)) : users;
  };

  function label() {
    if (!selected.size) return placeholder;
    if (selected.size === 1) {
      const u = users.find(x => String(x.id) === [...selected][0]);
      return u ? u.name : '1 selected';
    }
    return selected.size + ' employees selected';
  }

  function paintLabel() {
    text.textContent = label();
    text.classList.toggle('mpick-empty', !selected.size);
  }

  function draw() {
    paintLabel();
    const shown = visible();
    list.innerHTML = shown.length
      ? shown.map(u =>
          '<label class="mpick-row"><input type="checkbox" value="' + u.id + '"' +
          (selected.has(String(u.id)) ? ' checked' : '') + '>' +
          '<span>' + dtEscape(u.name || '') + '</span></label>').join('')
      : '<div class="mpick-empty-list">No employee matches that search</div>';
  }

  const close = () => { panel.hidden = true; host.classList.remove('open'); };
  const open  = () => {
    _mpickOpen.forEach(fn => fn());          // only one picker open at a time
    panel.hidden = false; host.classList.add('open'); search.focus();
  };
  _mpickOpen.push(close);

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.hidden ? open() : close();
  });
  // Clicks inside the panel must not reach the document closer below.
  panel.addEventListener('click', (e) => e.stopPropagation());
  search.addEventListener('input', () => { filter = search.value; draw(); });
  // Only the label is repainted on a tick: redrawing the list would rebuild the
  // checkbox the user just clicked and lose their scroll position.
  list.addEventListener('change', (e) => {
    const cb = e.target;
    if (!cb || cb.type !== 'checkbox') return;
    if (cb.checked) selected.add(cb.value); else selected.delete(cb.value);
    paintLabel();
  });
  // Select all applies to what the search is currently showing, which is what
  // "all" means when a filter is on.
  host.querySelector('.mpick-all').addEventListener('click', () => {
    visible().forEach(u => selected.add(String(u.id)));
    draw();
  });
  host.querySelector('.mpick-none').addEventListener('click', () => { selected.clear(); draw(); });

  if (!_mpickCloserBound) {
    document.addEventListener('click', () => _mpickOpen.forEach(fn => fn()));
    _mpickCloserBound = true;
  }

  draw();
  return {
    setUsers(next) { users = next || []; draw(); },
    getSelected() { return [...selected]; },
    count() { return selected.size; },
    clear() { selected.clear(); filter = ''; search.value = ''; close(); draw(); },
  };
}

// ── Checklist frequencies — the single source of truth ──
// This used to be six separate literals (dropdown options, labels, intervals,
// yearly counts, CSV validation, breakdown labels) that all had to be edited
// together. They now derive from this one list, so a new frequency is one row.
//
// step: how the next date is found. `days` walks forward N days; `months` and
// `years` step the calendar so month-ends stay put. `weekday` (0=Sun..6=Sat)
// pins the series to one day of the week — the start date is snapped forward to
// the first matching day, then it repeats weekly, which is what "Every Tuesday"
// has to mean regardless of which day the user picked as the start.
//
// `value` is stored in delegation/checklist rows and validated by the backend
// (VALID_FREQS in utils/dates.js) — keep the two lists in step, and keep every
// value within the column's VARCHAR(20).
const CHECKLIST_FREQS = [
  { value: 'daily',            label: 'Daily',            perYear: 365, step: { days: 1 } },
  { value: 'alternate_days',   label: 'Alternate Days',   perYear: 182, step: { days: 2 } },
  { value: 'weekly',           label: 'Weekly',           perYear: 52,  step: { days: 7 } },
  { value: 'every_tuesday',    label: 'Every Tuesday',    perYear: 52,  step: { days: 7 }, weekday: 2 },
  { value: 'every_thursday',   label: 'Every Thursday',   perYear: 52,  step: { days: 7 }, weekday: 4 },
  { value: 'every_10_days',    label: 'Every 10 Days',    perYear: 36,  step: { days: 10 } },
  { value: 'alternative_week', label: 'Alternative Week', perYear: 26,  step: { days: 14 } },
  { value: 'monthly',          label: 'Monthly',          perYear: 12,  step: { months: 1 } },
  { value: 'quarterly',        label: 'Quarterly',        perYear: 4,   step: { months: 3 } },
  { value: 'yearly',           label: 'Yearly',           perYear: 1,   step: { years: 1 } },
];

const FREQ_BY_VALUE = Object.fromEntries(CHECKLIST_FREQS.map(f => [f.value, f]));
const freqLabel = (v) => (FREQ_BY_VALUE[v] || {}).label || v || '';

// Fills the dropdown from the list above so the markup cannot drift out of step
// with it. Called when the checklist modal opens.
function populateFrequencyOptions() {
  const sel = document.getElementById('cFrequency');
  if (!sel || sel.dataset.filled === '1') return;
  const keep = sel.value;
  sel.innerHTML = CHECKLIST_FREQS.map(f =>
    `<option value="${f.value}">${f.label} (${f.perYear} task${f.perYear === 1 ? '' : 's'}/year)</option>`
  ).join('');
  if (keep && FREQ_BY_VALUE[keep]) sel.value = keep;
  sel.dataset.filled = '1';
}

// Moves `d` forward to the next date falling on `weekday` (0=Sun..6=Sat),
// leaving it alone when it already does.
function snapToWeekday(d, weekday) {
  const diff = (weekday - d.getDay() + 7) % 7;
  if (diff) d.setDate(d.getDate() + diff);
  return d;
}

function updateChecklistPreview() {
  const freq    = document.getElementById('cFrequency').value;
  const date    = document.getElementById('cDate').value;
  const endDate = document.getElementById('cEndDate').value;
  const desc    = document.getElementById('cDesc').value.trim();
  const box     = document.getElementById('cPreview');
  const txt     = document.getElementById('cPreviewText');
  if (!date || !desc) { box.style.display='none'; return; }

  box.style.display='block';

  if (endDate && endDate < date) {
    txt.textContent = '⚠️ End date cannot be earlier than the start date.';
    return;
  }

  // The preview counts only the dates that will actually be generated
  const dates = generateDates(date, freq, '', '', endDate);
  if (!dates.length) {
    txt.textContent = '⚠️ No tasks will be created in this range — please check the dates.';
    return;
  }

  const last = dates[dates.length - 1];
  const tail = endDate
    ? ` · End date: ${endDate}`
    : ' · (End date blank — defaults to 1 year)';
  txt.textContent = `"${desc}" — ${dates.length} task ${date} se ${last} tak banenge (${freqLabel(freq)})${tail}`;
}

function getEndDate(startDate, freq, count) {
  const d = new Date(startDate);
  // Approximate on purpose: this only sizes the default window, and the real
  // dates come from generateDates().
  const st = (FREQ_BY_VALUE[freq] || {}).step || { days: 1 };
  const perStep = (st.days || 0) + (st.months || 0) * 30 + (st.years || 0) * 365;
  d.setDate(d.getDate() + (perStep * (count-1)));
  return d.toISOString().split('T')[0];
}

// endDate (optional, 'YYYY-MM-DD') — di gayi ho to us date tak hi tasks banenge,
// otherwise the old default (daily=365, weekly=52, ...) stays in effect.
function generateDates(startDate, freq, weekOffStr, extraOffStr, endDate) {
  const dates = [];
  const d = new Date(startDate+'T00:00:00');
  const spec = FREQ_BY_VALUE[freq] || FREQ_BY_VALUE.daily;
  // 'Every Tuesday' must land on Tuesdays whatever start date was picked, so the
  // cursor moves forward to the first matching day before anything is emitted.
  if (spec.weekday != null) snapToWeekday(d, spec.weekday);
  const endDt = (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) ? new Date(endDate+'T00:00:00') : null;
  if (endDt && endDt < d) return [];
  // When an end date is set, the count is only a safety cap
  const count = endDt ? 3000 : spec.perYear;
  const weekOff = (weekOffStr||'').split(',').map(s=>parseInt(s.trim())).filter(n=>!isNaN(n));
  let extraOff = [];
  try { extraOff = extraOffStr ? JSON.parse(extraOffStr) : []; } catch(e) {}

  // Helper: get occurrence number of a weekday in its month (1=1st, 2=2nd...)
  function getNthWeekday(date) {
    const day = date.getDate();
    return Math.ceil(day / 7);
  }

  function isExtraOff(date) {
    const dayOfWeek = date.getDay();
    const nth = getNthWeekday(date);
    return extraOff.some(e => e.day === dayOfWeek && e.weeks.includes(nth));
  }

  let added = 0;
  let safety = endDt ? 40000 : count * 14;
  while (added < count && safety-- > 0) {
    if (endDt && d > endDt) break;   // end date passed — stop here
    const day = d.getDay();
    if (freq === 'daily') {
      if (weekOff.includes(day) || isExtraOff(d)) {
        d.setDate(d.getDate() + 1);
        continue;
      }
    }
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth()+1).padStart(2,'0');
    const dd = String(d.getDate()).padStart(2,'0');
    dates.push(`${yyyy}-${mm}-${dd}`);
    added++;
    if (spec.step.days)        d.setDate(d.getDate() + spec.step.days);
    else if (spec.step.months) d.setMonth(d.getMonth() + spec.step.months);
    else if (spec.step.years)  d.setFullYear(d.getFullYear() + spec.step.years);
  }
  return dates;
}

async function saveChecklist() {
  const err = document.getElementById('checklistErr');
  const suc = document.getElementById('checklistSuccess');
  err.style.display='none'; suc.style.display='none';

  const doers   = _cDoerPick ? _cDoerPick.getSelected() : [];
  const date    = document.getElementById('cDate').value;
  const endDate = document.getElementById('cEndDate').value;
  const desc    = document.getElementById('cDesc').value.trim();
  const remarks = document.getElementById('cRemarks').value.trim();
  const freq    = document.getElementById('cFrequency').value;

  if (!doers.length) { err.textContent='Please select at least one employee'; err.style.display='block'; return; }
  if (!date) { err.textContent='Please select a start date'; err.style.display='block'; return; }
  if (!desc) { err.textContent='Task name is required'; err.style.display='block'; return; }
  if (endDate && endDate < date) { err.textContent='End date cannot be earlier than the start date'; err.style.display='block'; return; }

  const btn = document.getElementById('cGenerateBtn');
  btn.disabled=true; btn.textContent='Generating…';

  // No per-user week_off — holiday filtering happens server-side via /api/holidays
  const dates = generateDates(date, freq, '', '', endDate);
  if (!dates.length) {
    btn.disabled=false; btn.textContent='Generate Tasks';
    err.textContent='No tasks fall within this start/end date range — please check the dates';
    err.style.display='block'; return;
  }
  const client_id = document.getElementById('cClient').value || null;

  const result = await api('/api/tasks/bulk-checklist','POST',{
    desc, assignedTo: doers, priority: 'low', remarks, dates, client_id,
    endDate: endDate || dates[dates.length - 1], frequency: freq
  });

  btn.disabled=false; btn.textContent='Generate Tasks';

  if (result.error) { err.textContent=result.error; err.style.display='block'; return; }

  const skippedNote = result.skipped ? ` (${result.skipped} holiday date${result.skipped===1?'':'s'} skipped)` : '';
  const forNote = doers.length > 1 ? ` for ${doers.length} employees` : '';
  suc.textContent = `✅ ${result.count || dates.length} tasks generated${forNote} — ${date} se ${endDate || dates[dates.length-1]} tak!${skippedNote}`;
  suc.style.display='block';

  setTimeout(()=>{ closeModal('checklistModal'); loadDashboard(); }, 2000);
}

// ══════════════════════════════════════════════════════
// HOLIDAYS — server-backed; admin manages
// ══════════════════════════════════════════════════════
async function openHoliday() {
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('hDate').value='';
  document.getElementById('hDate').min=today;
  document.getElementById('hName').value='';
  document.getElementById('holidayErr').style.display = 'none';
  document.getElementById('holidayBulkFile').value = '';
  await refreshHolidays();
  document.getElementById('holidayModal').classList.add('open');
}

async function refreshHolidays() {
  try {
    const data = await api('/api/holidays');
    holidays = Array.isArray(data) ? data : [];
  } catch(e) { holidays = []; }
  renderHolidayList();
}

async function addHoliday() {
  const err = document.getElementById('holidayErr');
  err.style.display = 'none';
  const date = document.getElementById('hDate').value;
  const name = document.getElementById('hName').value.trim();
  if (!date||!name) { err.textContent='Date and name required!'; err.style.display='block'; return; }

  const r = await api('/api/holidays','POST',{ date, name });
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }

  document.getElementById('hDate').value='';
  document.getElementById('hName').value='';
  await refreshHolidays();

  const parts = [];
  if (r.deletedChecklist) parts.push(`${r.deletedChecklist} checklist task(s) removed`);
  if (r.pushedDelegation) parts.push(`${r.pushedDelegation} delegation task(s) pushed forward`);
  const detail = parts.length ? ' — ' + parts.join(', ') : '';
  showToast(`✅ Holiday added${detail}`);
}

async function deleteHoliday(id) {
  if (!await uiConfirm('Remove this holiday?')) return;
  const r = await api('/api/holidays/'+id, 'DELETE');
  if (r.error) { showToast(r.error, 'error'); return; }
  await refreshHolidays();
  showToast('🗑 Holiday removed');
}

function renderHolidayList() {
  const container = document.getElementById('holidayList');
  if (!holidays.length) { container.innerHTML='<div class="empty" style="padding:16px">No holidays added yet</div>'; return; }
  container.innerHTML = holidays.map(h => `
    <div class="holiday-item">
      <span><strong>${formatDate(h.holiday_date || h.date)}</strong> — ${dtEscape(h.name)}</span>
      <button class="action-btn delete" onclick="deleteHoliday(${h.id})">Remove</button>
    </div>`).join('');
}

function downloadHolidaySample() {
  const csv = `date,name\n2026-08-15,Independence Day\n2026-10-02,Gandhi Jayanti\n2026-11-09,Diwali\n2026-12-25,Christmas`;
  downloadFile(csv, 'holidays_sample.csv');
}

async function uploadHolidayBulk() {
  const err = document.getElementById('holidayErr');
  err.style.display = 'none';
  const file = document.getElementById('holidayBulkFile').files[0];
  if (!file) { err.textContent = 'Please select a CSV file'; err.style.display = 'block'; return; }

  const text = await file.text();
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) { err.textContent = 'CSV is empty'; err.style.display = 'block'; return; }

  // Skip header if present (starts with "date" or contains "date,name")
  const firstLow = lines[0].toLowerCase();
  if (firstLow.startsWith('date,') || firstLow === 'date,name') lines.shift();

  const list = [];
  const errors = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(',').map(s => s.trim());
    if (parts.length < 2) { errors.push(`Line ${i+1}: missing name`); continue; }
    let date = parts[0];
    const name = parts.slice(1).join(',').trim();
    // Accept DD-MM-YYYY → convert to YYYY-MM-DD
    if (/^\d{2}-\d{2}-\d{4}$/.test(date)) date = date.split('-').reverse().join('-');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { errors.push(`Line ${i+1}: invalid date "${parts[0]}"`); continue; }
    if (!name) { errors.push(`Line ${i+1}: empty name`); continue; }
    list.push({ date, name });
  }
  if (!list.length) {
    err.textContent = 'No valid rows. ' + (errors[0] || ''); err.style.display = 'block'; return;
  }

  const r = await api('/api/holidays/bulk', 'POST', { holidays: list });
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }

  document.getElementById('holidayBulkFile').value = '';
  await refreshHolidays();
  const parts = [`✅ ${r.added} holiday(s) added`];
  if (r.skipped) parts.push(`${r.skipped} skipped`);
  if (r.cascadeDeleted) parts.push(`${r.cascadeDeleted} checklist removed`);
  if (r.cascadePushed) parts.push(`${r.cascadePushed} delegation pushed`);
  showToast(parts.join(' · '));
}

function formatDate(d) {
  const dt = new Date(d+'T00:00:00');
  return dt.toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'});
}

// ══════════════════════════════════════════════════════
// BULK UPLOAD
// ══════════════════════════════════════════════════════
function downloadSample() {
  const csv = `doer_email,approver_email,due_date,priority,approval,description,remarks,client_name\npriyanka@test.com,aman@test.com,2026-04-01,high,yes,Complete sales report,Follow up needed,Bunai\npooja@test.com,aman@test.com,2026-04-02,medium,no,Prepare presentation,,Sohan Health Care`;
  downloadFile(csv,'delegation_sample.csv');
}

function downloadSampleC() {
  const csv = [
    'user_email,frequency,start_date,end_date,description,remarks',
    'priyanka@test.com,daily,2026-04-01,2026-06-30,Review attendance sheet,',
    'pooja@test.com,weekly,2026-04-01,2027-03-31,Send weekly report,',
    'rahul@test.com,monthly,2026-04-01,,Submit monthly expense report,end_date blank = defaults to 1 year',
    'neha@test.com,yearly,2026-04-01,,Annual performance self-review,',
    'amit@test.com,alternative_week,2026-04-01,2026-12-31,Bi-weekly team sync notes,',
    'sneha@test.com,quarterly,2026-04-01,2027-03-31,Quarterly audit checklist,Q2 2026',
  ].join('\n');
  downloadFile(csv,'checklist_bulk_sample.csv');
}

function downloadFile(content, filename) {
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,'+encodeURIComponent(content);
  a.download = filename;
  a.click();
}

async function uploadCSV() {
  const file = document.getElementById('bulkFile').files[0];
  if (!file) { showToast('Please select a CSV file','error'); return; }
  const text = await file.text();
  const lines = text.trim().split('\n').slice(1);
  if (!lines.length) { showToast('CSV is empty','error'); return; }
  // Fetch users + clients once
  const [allUsers, allClients] = await Promise.all([api('/api/users'), api('/api/clients')]);
  const clientByName = {};
  (allClients || []).forEach(c => { clientByName[c.name.toLowerCase().trim()] = c.id; });
  let count = 0, skipped = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const [doer_email,approver_email,due_date,priority,approval,description,remarks,client_name] = line.split(',').map(s=>s.trim());
    if (!doer_email||!description) { skipped++; continue; }
    const doer = allUsers.find(u=>u.email===doer_email);
    if (!doer) { skipped++; continue; }
    const client_id = client_name ? (clientByName[client_name.toLowerCase()] || null) : null;
    await api('/api/tasks','POST',{type:'delegation',desc:description,assignedTo:doer.id,approverEmail:approver_email,date:due_date,priority,approval,remarks,client_id});
    count++;
  }
  showToast(`✅ ${count} tasks uploaded! ${skipped?`(${skipped} skipped)`:''}`);
  closeModal('delegateModal');
  loadDashboard();
}

async function uploadCSVC() {
  const file = document.getElementById('bulkFileC').files[0];
  if (!file) { showToast('Please select a CSV file','error'); return; }
  const text = await file.text();
  const lines = text.trim().split('\n');
  if (lines.length < 2) { showToast('CSV is empty','error'); return; }

  // Detect format: new (frequency) vs old (due_date)
  const header = lines[0].toLowerCase().replace(/\s/g,'');
  const isNewFormat = header.includes('frequency') || header.includes('start_date');
  const hasEndDateCol = header.includes('end_date');

  const dataLines = lines.slice(1);
  const allUsers = await api('/api/users');

  let totalTasks = 0, skipped = 0;
  const validFreqs = CHECKLIST_FREQS.map(f => f.value);

  showToast('⏳ Generating tasks, please wait…');

  for (const line of dataLines) {
    if (!line.trim()) continue;

    let user_email, frequency, start_date, end_date, description, remarks;

    if (isNewFormat) {
      // New format: user_email, frequency, start_date, end_date, description, remarks
      // (end_date is optional — older CSVs keep working)
      const cols = line.split(',').map(s => s.trim());
      user_email = cols[0]; frequency = cols[1]; start_date = cols[2];
      if (hasEndDateCol) { end_date = cols[3]; description = cols[4]; remarks = cols[5]; }
      else               { end_date = '';      description = cols[3]; remarks = cols[4]; }
      if (!user_email || !description || !frequency || !start_date) { skipped++; continue; }
      frequency = frequency.toLowerCase();
      if (!validFreqs.includes(frequency)) { skipped++; continue; }
      if (end_date && !/^\d{4}-\d{2}-\d{2}$/.test(end_date)) end_date = '';
    } else {
      // Old format fallback: user_email, due_date, priority, description, remarks
      let due_date, priority;
      [user_email, due_date, priority, description, remarks] = line.split(',').map(s => s.trim());
      if (!user_email || !description) { skipped++; continue; }
      const user = allUsers.find(u => u.email === user_email);
      if (!user) { skipped++; continue; }
      await api('/api/tasks','POST',{type:'checklist',desc:description,assignedTo:user.id,date:due_date,priority,remarks});
      totalTasks++;
      continue;
    }

    const user = allUsers.find(u => u.email === user_email);
    if (!user) { skipped++; continue; }

    const weekOff  = user.week_off  || '';
    const extraOff = user.extra_off || '';
    const dates    = generateDates(start_date, frequency, weekOff, extraOff, end_date);

    if (!dates.length) { skipped++; continue; }

    const result = await api('/api/tasks/bulk-checklist','POST',{
      desc: description,
      assignedTo: user.id,
      priority: 'low',
      remarks: remarks || '',
      dates,
      endDate: end_date || dates[dates.length - 1],
      frequency
    });

    if (!result.error) totalTasks += dates.length;
    else skipped++;
  }

  showToast(`✅ ${totalTasks} tasks generated!${skipped ? ` (${skipped} rows skipped)` : ''}`);
  closeModal('checklistModal');
  loadDashboard();
}

// ══════════════════════════════════════════════════════
// USERS
// ══════════════════════════════════════════════════════
let allUsersData = [];

async function loadUsers() {
  allUsersData = await api('/api/users');
  renderUsersTable(allUsersData);
}

function filterUsers() {
  const q = (document.getElementById('userSearch')?.value||'').toLowerCase().trim();
  if (!q) { renderUsersTable(allUsersData); return; }
  const filtered = allUsersData.filter(u =>
    (u.name||'').toLowerCase().includes(q) ||
    (u.email||'').toLowerCase().includes(q) ||
    (u.department||'').toLowerCase().includes(q) ||
    (u.role||'').toLowerCase().includes(q) ||
    (u.phone||'').includes(q)
  );
  renderUsersTable(filtered);
}

// Map to store full user data for safe edit access (avoids inline special-char bugs)
const _usersMap = {};

function renderUsersTable(users) {
  const tbody = document.getElementById('usersTbody');
  if (!users.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--faint)">No users found</td></tr>`;
    return;
  }
  // Store all users in map so openEditUser(id) can safely retrieve data
  users.forEach(u => { _usersMap[u.id] = u; });
  const roleLabel = r => r==='admin'?'👑 Admin':r==='hod'?'🏢 HOD':r==='pc'?'🖥️ PC':'👤 User';
  tbody.innerHTML = users.map(u=>{
    const userRole = u.user_role || u.role;
    const showBoth = userRole !== u.role;
    return `
    <tr>
      <td style="font-weight:600">${u.name}</td>
      <td style="color:var(--muted-foreground)">${u.email}</td>
      <td style="color:var(--muted-foreground)">${u.phone||'—'}</td>
      <td style="color:var(--muted-foreground)">${u.department||'—'}</td>
      <td>
        <span class="role-badge ${u.role}" title="App Role — permissions">${roleLabel(u.role)}</span>
        ${showBoth ? `<br><span class="role-badge ${userRole}" style="font-size:10px;margin-top:3px;display:inline-block;opacity:.85" title="User Role — leave hierarchy">→ ${roleLabel(userRole)}</span>` : ''}
        ${accessSummary(u)}
      </td>
      <td>
        <button class="action-btn edit" onclick="openEditUser(${u.id})">Edit</button>
        <button class="action-btn delete" style="margin-left:6px" onclick="deleteUser(${u.id})">Delete</button>
      </td>
    </tr>`;
  }).join('');
}

// One line under the role: which extra pages this person was given. An Admin
// has everything already, so there is nothing to list for them.
function accessSummary(u) {
  if (u.role === 'admin') return '';
  const names = (u.pages || [])
    .map(k => (PAGE_GRANTS.find(g => g.key === k) || {}).label)
    .filter(Boolean);
  if (!names.length) return '';
  return `<div style="font-size:11px;color:var(--muted-foreground);margin-top:4px;max-width:200px;line-height:1.4" title="Extra pages given by an Admin">+ ${names.join(', ')}</div>`;
}

// The checkboxes on the user form. `picked` is the list of keys already given.
function renderAccessBoxes(picked) {
  const box = document.getElementById('uAccessList');
  if (!box) return;
  box.innerHTML = PAGE_GRANTS.map(g => `
    <label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:500;text-transform:none;letter-spacing:0;cursor:pointer;margin:0">
      <input type="checkbox" class="uacc-cb" value="${g.key}" ${picked.includes(g.key) ? 'checked' : ''}
        style="width:15px;height:15px;accent-color:var(--brand-deep);cursor:pointer"/>
      ${g.label}
    </label>`).join('');
  accessRoleChanged();
}

// An Admin has every page already, so the boxes mean nothing for one - grey them
// out and say why instead of leaving ticks that do nothing.
function accessRoleChanged() {
  const admin = document.getElementById('uRole').value === 'admin';
  document.querySelectorAll('.uacc-cb').forEach(cb => { cb.disabled = admin; if (admin) cb.checked = false; });
  const note = document.getElementById('uAccessNote');
  if (note) {
    note.textContent = admin
      ? 'Admins already have every page.'
      : 'Tick the pages this person can open, on top of what their role gives them. They get the whole page, but not the Sync button. Users and HR stay Admin-only.';
  }
}

function _setWeekOff(s) {
  const offs = (s||'').split(',').map(x=>x.trim()).filter(Boolean);
  document.querySelectorAll('.woff-cb').forEach(cb => { cb.checked = offs.includes(cb.value); });
}
function _getWeekOff() {
  return [...document.querySelectorAll('.woff-cb:checked')].map(cb=>cb.value).join(',');
}

// Extra Off — stored as JSON: [{day:6, weeks:[2,4]}]
let _extraOffData = [];

function _renderExtraOffList() {
  const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const weekNames = {1:'1st',2:'2nd',3:'3rd',4:'4th',5:'5th'};
  const container = document.getElementById('extraOffList');
  if (!container) return;
  container.innerHTML = _extraOffData.map((item,i) => `
    <div style="display:flex;align-items:center;gap:6px;background:var(--muted);border:1px solid var(--border);border-radius:8px;padding:6px 10px">
      <span style="font-size:12px;flex:1">
        <strong>${item.weeks.map(w=>weekNames[w]).join(', ')}</strong> ${dayNames[item.day]}
      </span>
      <select onchange="_extraOffData[${i}].day=parseInt(this.value);_renderExtraOffList()"
        style="padding:3px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px;font-family:var(--font-sans);outline:none">
        ${[0,1,2,3,4,5,6].map(d=>`<option value="${d}" ${item.day===d?'selected':''}>${dayNames[d]}</option>`).join('')}
      </select>
      <div style="display:flex;gap:3px">
        ${[1,2,3,4,5].map(w=>`
          <label style="display:flex;align-items:center;gap:2px;font-size:11px;cursor:pointer;text-transform:none;letter-spacing:0">
            <input type="checkbox" ${item.weeks.includes(w)?'checked':''}
              onchange="if(this.checked)_extraOffData[${i}].weeks.push(${w});else _extraOffData[${i}].weeks=_extraOffData[${i}].weeks.filter(x=>x!==${w});_renderExtraOffList()"
              style="accent-color:var(--brand-deep);width:12px;height:12px"/>
            ${weekNames[w]}
          </label>`).join('')}
      </div>
      <button type="button" onclick="_extraOffData.splice(${i},1);_renderExtraOffList()"
        style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:14px;padding:0 2px">✕</button>
    </div>`).join('');
}

function addExtraOff() {
  _extraOffData.push({ day: 6, weeks: [2,4] }); // default: 2nd & 4th Saturday
  _renderExtraOffList();
}

function _setExtraOff(jsonStr) {
  try { _extraOffData = jsonStr ? JSON.parse(jsonStr) : []; } catch(e) { _extraOffData = []; }
  _renderExtraOffList();
}

function _getExtraOff() {
  return JSON.stringify(_extraOffData.filter(e => e.weeks.length > 0));
}

function openAddUser() {
  document.getElementById('userModalTitle').textContent='Add User';
  ['editUserId','uName','uEmail','uPhone','uDepartment','uPassword'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('uRole').value='user';
  document.getElementById('uUserRole').value='user';
  // Checkboxes are not cleared by the value reset above, so a new user would
  // inherit the tick from whoever was edited last.
  document.getElementById('uLeaveApprover').checked=false;
  renderAccessBoxes([]);
  document.getElementById('pwdOptional').style.display='none';
  document.getElementById('userErr').style.display='none';
  document.getElementById('userSuccess').style.display='none';
  document.getElementById('userModal').classList.add('open');
}

function openEditUser(id) {
  const u = _usersMap[id];
  if (!u) { uiAlert('User data not found. Please refresh the page.'); return; }
  document.getElementById('userModalTitle').textContent='Edit User';
  document.getElementById('editUserId').value=u.id;
  document.getElementById('uName').value=u.name||'';
  document.getElementById('uEmail').value=u.email||'';
  document.getElementById('uPhone').value=u.phone||'';
  document.getElementById('uDepartment').value=u.department||'';
  document.getElementById('uPassword').value='';
  document.getElementById('uRole').value=u.role||'user';
  document.getElementById('uUserRole').value=u.user_role||u.role||'user';
  document.getElementById('uLeaveApprover').checked=Number(u.is_leave_approver)===1;
  renderAccessBoxes(u.pages || []);
  document.getElementById('pwdOptional').style.display='inline';
  document.getElementById('userErr').style.display='none';
  document.getElementById('userSuccess').style.display='none';
  document.getElementById('userModal').classList.add('open');
}

async function saveUser() {
  const err=document.getElementById('userErr'); err.style.display='none';
  const suc=document.getElementById('userSuccess'); suc.style.display='none';
  const id=document.getElementById('editUserId').value;
  const name=document.getElementById('uName').value.trim();
  const email=document.getElementById('uEmail').value.trim();
  const phone=document.getElementById('uPhone').value.trim();
  const department=document.getElementById('uDepartment').value.trim();
  const password=document.getElementById('uPassword').value;
  const role=document.getElementById('uRole').value;
  const user_role=document.getElementById('uUserRole').value;
  const is_leave_approver=document.getElementById('uLeaveApprover').checked?1:0;
  if (!name||!email) { err.textContent='Name and email required'; err.style.display='block'; return; }
  if (!id&&!password) { err.textContent='Password required for new user'; err.style.display='block'; return; }
  const pages=[...document.querySelectorAll('.uacc-cb:checked')].map(cb=>cb.value);
  const body={name,email,role,user_role,phone,department,is_leave_approver,pages};
  if (password) body.password=password;
  const r = id ? await api(`/api/users/${id}`,'PUT',body) : await api('/api/users','POST',body);
  if (r.error) { err.textContent=r.error; err.style.display='block'; return; }
  closeModal('userModal');
  loadUsers();
}

function downloadUserSample() {
  const csv = `name,email,password,role,user_role,phone,department\nJohn Doe,john@test.com,pass123,user,user,9876543210,Sales\nJane Smith,jane@test.com,pass123,hod,hod,9876543211,Production\nIT Admin,it@test.com,pass123,admin,user,9876543212,IT\nAdmin User,admin2@test.com,pass123,admin,admin,,Management`;
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,'+encodeURIComponent(csv);
  a.download = 'users_sample.csv'; a.click();
  showToast('Sample CSV downloaded!');
}

async function uploadUsersCSV() {
  const file = document.getElementById('bulkUserFile').files[0];
  if (!file) { showToast('Please select a CSV file','error'); return; }
  const text = await file.text();
  const lines = text.trim().split('\n');
  const hdrs = lines[0].toLowerCase().split(',').map(h=>h.trim());
  const users = [];
  for (let i=1; i<lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cols = lines[i].split(',').map(c=>c.trim());
    const u = {}; hdrs.forEach((h,hi) => u[h]=cols[hi]||'');
    if (u.name && u.email && u.password) users.push(u);
  }
  if (!users.length) { showToast('No valid rows found','error'); return; }
  const r = await api('/api/users/bulk','POST',{users});
  if (r.error) { showToast(r.error,'error'); return; }
  const suc = document.getElementById('userSuccess');
  suc.textContent = `✅ Added: ${r.added}, Skipped: ${r.skipped}`;
  suc.style.display='block';
  loadUsers();
}


// ══════════════════════════════════════════════════════
// Three counts used to be fetched every 30 seconds for as long as the tab
// existed - 360 requests an hour from a window nobody was even looking at, and
// a server bill for answering them.
//
// Now they stop while the tab is in the background and are fetched once, fresh,
// the moment it is looked at again. Somebody coming back to the tab still sees
// a current number; a tab left open all afternoon costs nothing.
let _badgeTimer = null;
const BADGE_EVERY = 120000;

function refreshBadges() {
  // This refreshes the transfer badge as well, on its way out.
  loadApprovalBadge();
}

function startBadgePolling() {
  const tick = () => {
    clearInterval(_badgeTimer);
    if (document.visibilityState !== 'visible') { _badgeTimer = null; return; }
    _badgeTimer = setInterval(refreshBadges, BADGE_EVERY);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshBadges();
    tick();
  });
  tick();
}

async function loadApprovalBadge() {
  const [d, lv] = await Promise.all([
    api('/api/approvals/count'),
    api('/api/leaves/pending-count')
  ]);
  const taskCnt = d.count || 0;
  const leaveCnt = lv?.count || 0;
  const total = taskCnt + leaveCnt;
  const badge = document.getElementById('approvalBadge');
  if (total > 0) {
    badge.textContent = total;
    badge.style.display = 'flex';
  } else {
    badge.style.display = 'none';
  }
  // Approvals page tab badges — task + leave (transfer is set in loadTransferBadge).
  const taskTabBadge = document.getElementById('apprTaskBadge');
  if (taskTabBadge) {
    if (taskCnt > 0) { taskTabBadge.textContent = taskCnt; taskTabBadge.style.display = 'inline-block'; }
    else taskTabBadge.style.display = 'none';
  }
  const tabBadge = document.getElementById('apprLeaveBadge');
  if (tabBadge) {
    if (leaveCnt > 0) { tabBadge.textContent = leaveCnt; tabBadge.style.display = 'inline-block'; }
    else tabBadge.style.display = 'none';
  }
  // Also refresh transfer badge
  loadTransferBadge();
}

function switchApprovalTab(tab, el) {
  document.querySelectorAll('#page-approvals .tab').forEach(t=>t.classList.remove('active'));
  if (el) el.classList.add('active');
  document.getElementById('approvalsPanel').style.display = tab==='task' ? 'block' : 'none';
  document.getElementById('transferApprovalsPanel').style.display = tab==='transfer' ? 'block' : 'none';
  const leavePanel = document.getElementById('leaveApprovalsPanel');
  if (leavePanel) leavePanel.style.display = tab==='leave' ? 'block' : 'none';
  if (tab==='transfer') loadTransferApprovals();
  if (tab==='leave') loadLeaveApprovals();
}

async function loadApprovals() {
  // Show Transfer tab for admin/HOD/PC
  if (ME.role === 'admin' || ME.role === 'hod' || ME.role === 'pc') {
    document.getElementById('apprTabTransfer').style.display = 'block';
  }
  // Also pre-load leave approvals (so badge stays in sync)
  loadLeaveApprovals();

  const approvals = await api('/api/approvals');
  const container = document.getElementById('approvalsContent');
  const isAdminOrPC = ME.role === 'admin' || ME.role === 'pc';

  if (!approvals.length) {
    container.innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">✅ No pending task approvals!</div>`;
  } else {
    container.innerHTML = `
      <div class="flat-tasks-table">
        <table>
          <thead><tr>
            <th>Employee</th>${isAdminOrPC ? '<th>Approver</th>' : ''}<th>Task</th><th>Action Requested</th><th>Requested On</th><th>Approve / Reject</th>
          </tr></thead>
          <tbody>
            ${approvals.map(a => `
              <tr>
                <td style="font-weight:600">${a.requestedByName}</td>
                ${isAdminOrPC ? `<td style="color:var(--muted-foreground);font-size:12px">${a.requestedToName}</td>` : ''}
                <td>${a.description||'—'}</td>
                <td><span class="status-badge ${a.action_type}">${a.action_type==='completed'?'✅ Mark Complete':'🔄 Revision'}</span>${(a.action_type==='revised' && a.new_date_fmt)?`<div style="font-size:11px;color:var(--muted-foreground);margin-top:3px">${a.currentDueDate?`${fmtDate(a.currentDueDate)} → `:''}<b style="color:#d97706">${fmtDate(a.new_date_fmt)}</b></div>`:''}</td>
                <td style="color:var(--muted-foreground);font-size:12px">${new Date(a.created_at).toLocaleDateString('en-IN')}</td>
                <td>
                  <button class="action-btn done" onclick="handleApproval(${a.id},'approved')">Approve</button>
                  <button class="action-btn delete" style="margin-left:6px" onclick="handleApproval(${a.id},'rejected')">Reject</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }
}

async function handleApproval(id, action) {
  const note = action === 'rejected' ? await uiPrompt('Reason for rejection (optional):') : '';
  const r = await api(`/api/approvals/${id}`,'PUT',{action, note: note||''});
  if (r && r.error) { showToast('⚠️ ' + r.error); }
  else { showToast(action === 'approved' ? '✅ Approved!' : '❌ Rejected!'); }
  loadApprovals();
  loadApprovalBadge();
}

async function deleteUser(id) {
  if (!await uiConfirm('Delete this user?')) return;
  const r=await api(`/api/users/${id}`,'DELETE');
  if (r.error) return uiAlert(r.error);
  loadUsers();
}

// ══════════════════════════════════════════════════════
// HR — employee master (admin only). CRUD over /api/hr/*.
// ══════════════════════════════════════════════════════
// Every editable column, matched to a #hf_<field> input in the modal.
const HR_FIELDS = ['full_name','employee_code','designation','department','joining_date',
  'employment_type','employment_status','exit_date','reporting_manager','work_location','user_id',
  'official_email','kra',
  'gender','dob','blood_group','marital_status','personal_phone','personal_email',
  'current_address','permanent_address','emergency_contact_name','emergency_contact_phone',
  'emergency_contact_relation','pan','aadhaar','uan','pf_number','esic_number',
  'bank_name','bank_holder_name','bank_account','bank_ifsc','ctc','monthly_salary',
  'offer_letter_date','probation_end_date','confirmation_date','appointment_nda_status',
  'code_of_conduct_status','policy_handbook_status','bg_verification_status',
  'performance_remarks','record_log','notes'];

// Fields that map to an <input type=date> and need YYYY-MM-DD on load.
const HR_DATE_FIELDS = ['joining_date', 'exit_date', 'dob', 'probation_end_date', 'confirmation_date'];

const _hrMap = {};
let _hrTimer = null;
function hrDebounced() { clearTimeout(_hrTimer); _hrTimer = setTimeout(loadHr, 300); }

// A stored date/datetime → the YYYY-MM-DD an <input type=date> needs. A plain
// date string is used as-is; a Date/ISO (MySQL DATE comes back UTC-shifted, e.g.
// "…T18:30:00Z" for an IST-midnight date) is read with LOCAL getters so the day
// doesn't slip back by one.
function hrYmd(v) {
  if (!v) return '';
  const s = String(v);
  const plain = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (plain) return plain[1];
  const d = new Date(v); if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function hrDateLabel(v) { const y = hrYmd(v); return y ? new Date(y).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''; }

function hrStatusPill(s) {
  const t = /resign|terminat/i.test(s) ? '#dc2626' : /leave|notice/i.test(s) ? '#d97706' : '#16a34a';
  return `<span style="display:inline-block;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:600;color:${t};background:${t}1a">${dtEscape(s || '—')}</span>`;
}

function hrTile(label, value, tone) {
  const col = tone === 'good' ? '#16a34a' : tone === 'warn' ? '#dc2626' : 'var(--foreground)';
  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:7px">${label}</div>
    <div style="font-size:24px;font-weight:800;letter-spacing:-.02em;line-height:1;color:${col}">${value}</div>
  </div>`;
}

async function loadHr() {
  const q = (document.getElementById('hrSearch') || {}).value || '';
  const status = (document.getElementById('hrStatusFilter') || {}).value || '';
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (status) params.set('status', status);
  const tiles = document.getElementById('hrTiles');
  const tbody = document.getElementById('hrTbody');
  tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;padding:24px;color:var(--faint)">Loading…</td></tr>';
  const d = await api('/api/hr/employees' + (params.toString() ? '?' + params : ''));
  if (d.error) { tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:24px;color:#dc2626">${dtEscape(d.error)}</td></tr>`; return; }
  const c = d.counts || {};
  tiles.innerHTML =
    hrTile('Total employees', Number(c.total || 0).toLocaleString('en-IN')) +
    hrTile('Active', Number(c.active || 0).toLocaleString('en-IN'), 'good') +
    hrTile('Inactive', Number(c.inactive || 0).toLocaleString('en-IN'), Number(c.inactive) ? 'warn' : null);
  renderHrTable(d.employees || []);
}

function renderHrTable(list) {
  const tbody = document.getElementById('hrTbody');
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:24px;color:var(--faint)">No employees yet — click “+ Add Employee”.</td></tr>`;
    return;
  }
  list.forEach(e => { _hrMap[e.id] = e; });
  tbody.innerHTML = list.map((e, i) => `
    <tr class="sales-row" style="cursor:pointer" onclick="openHrDetail(${e.id})">
      <td style="color:var(--faint);font-variant-numeric:tabular-nums">${i + 1}</td>
      <td style="font-weight:600">${dtEscape(e.full_name)}</td>
      <td style="color:var(--muted-foreground)">${dtEscape(e.designation || '—')}</td>
      <td style="color:var(--muted-foreground)">${dtEscape(e.department || '—')}</td>
      <td style="color:var(--muted-foreground)">${dtEscape(e.employment_type || '—')}</td>
      <td>${hrStatusPill(e.employment_status)}</td>
      <td style="color:var(--muted-foreground);white-space:nowrap">${dtEscape(e.personal_phone || '—')}</td>
      <td style="color:var(--muted-foreground)">${dtEscape(e.official_email || '—')}</td>
      <td style="color:var(--muted-foreground)">${e.login_name ? '🔗 ' + dtEscape(e.login_name) : '—'}</td>
      <td onclick="event.stopPropagation()">
        <button class="action-btn edit" onclick="openEditHr(${e.id})">Edit</button>
        <button class="action-btn delete" style="margin-left:6px" onclick="deleteHr(${e.id})">Delete</button>
      </td>
    </tr>`).join('');
}

// Populate the "Linked login account" dropdown; keeps `selectedId` selected.
async function loadHrLinkableUsers(selectedId) {
  const sel = document.getElementById('hf_user_id');
  if (!sel) return;
  const users = await api('/api/hr/linkable-users');
  if (!Array.isArray(users)) return;
  const sid = selectedId != null ? String(selectedId) : '';
  sel.innerHTML = '<option value="">— none —</option>' + users.map(u => {
    const linkedElsewhere = Number(u.already_linked) && String(u.id) !== sid;
    return `<option value="${u.id}" ${String(u.id) === sid ? 'selected' : ''} ${linkedElsewhere ? 'disabled' : ''}>${dtEscape(u.name)} — ${dtEscape(u.email)}${linkedElsewhere ? ' (already linked)' : ''}</option>`;
  }).join('');
}

function _hrClearForm() {
  HR_FIELDS.forEach(f => { const el = document.getElementById('hf_' + f); if (el) el.value = ''; });
  document.getElementById('hf_employment_status').value = 'Active';
  document.getElementById('hrErr').style.display = 'none';
}

function _hrFillForm(e) {
  HR_FIELDS.forEach(f => {
    const el = document.getElementById('hf_' + f); if (!el) return;
    let v = e[f];
    if (HR_DATE_FIELDS.includes(f)) v = hrYmd(v);
    el.value = (v === null || v === undefined) ? '' : v;
  });
  document.getElementById('hrErr').style.display = 'none';
}

async function openAddHr() {
  document.getElementById('hrModalTitle').textContent = 'Add Employee';
  document.getElementById('hrId').value = '';
  _hrClearForm();
  document.getElementById('hrModal').classList.add('open');
  loadHrLinkableUsers(null);
}

async function openEditHr(id) {
  const d = await api('/api/hr/employee?id=' + encodeURIComponent(id));
  if (d.error || d.notFound || !d.employee) { uiAlert('Could not load this employee.'); return; }
  document.getElementById('hrModalTitle').textContent = 'Edit Employee';
  document.getElementById('hrId').value = id;
  _hrFillForm(d.employee);
  document.getElementById('hrModal').classList.add('open');
  loadHrLinkableUsers(d.employee.user_id);
}

async function saveHr() {
  const err = document.getElementById('hrErr'); err.style.display = 'none';
  const body = {};
  HR_FIELDS.forEach(f => { const el = document.getElementById('hf_' + f); if (el) body[f] = el.value; });
  if (!body.full_name || !body.full_name.trim()) { err.textContent = 'Full name is required'; err.style.display = 'block'; return; }
  const id = document.getElementById('hrId').value;
  const r = id ? await api('/api/hr/employees/' + id, 'PUT', body) : await api('/api/hr/employees', 'POST', body);
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
  closeModal('hrModal');
  loadHr();
}

async function deleteHr(id) {
  const e = _hrMap[id];
  if (!await uiConfirm(`Delete employee record${e ? ' for ' + e.full_name : ''}? This cannot be undone.`)) return;
  const r = await api('/api/hr/employees/' + id, 'DELETE');
  if (r.error) return uiAlert(r.error);
  closeModal('hrDetailModal');
  loadHr();
}

async function openHrDetail(id) {
  const body = document.getElementById('hrDetailBody');
  document.getElementById('hrDetailTitle').textContent = 'Employee';
  body.innerHTML = '<div class="empty" style="padding:20px">Loading…</div>';
  document.getElementById('hrDetailModal').classList.add('open');
  document.getElementById('hrDetailEditBtn').onclick = () => { closeModal('hrDetailModal'); openEditHr(id); };
  document.getElementById('hrDetailDelBtn').onclick = () => deleteHr(id);
  const d = await api('/api/hr/employee?id=' + encodeURIComponent(id));
  if (d.error || d.notFound || !d.employee) { body.innerHTML = '<div class="empty" style="padding:20px">Could not load this employee.</div>'; return; }
  const e = d.employee;
  document.getElementById('hrDetailTitle').textContent = `${dtEscape(e.full_name)}${e.employee_code ? ' · ' + dtEscape(e.employee_code) : ''}`;
  const row = (k, v) => (v === null || v === undefined || v === '') ? '' :
    `<div class="hr-drow"><div class="k">${k}</div><div class="v">${dtEscape(String(v))}</div></div>`;
  const money = v => (v === null || v === undefined || v === '' || Number(v) === 0) ? '' : inr(v);
  const sec = t => `<div class="hr-sec">${t}</div>`;
  const linked = e.login_name ? `${e.login_name} (${e.login_email || ''})` : '';
  const noteBlock = v => `<div class="hr-drow"><div class="v" style="white-space:pre-wrap">${dtEscape(v)}</div></div>`;
  const anyNotes = e.performance_remarks || e.record_log || e.notes;
  body.innerHTML =
    sec('Job') +
    row('Designation', e.designation) + row('Department', e.department) +
    row('Joining date', hrDateLabel(e.joining_date)) + row('Employment type', e.employment_type) +
    row('Status', e.employment_status) + row('Exit date', hrDateLabel(e.exit_date)) +
    row('Reporting manager', e.reporting_manager) + row('Work location', e.work_location) +
    row('Official email', e.official_email) + row('Linked login', linked) +
    (e.kra ? `<div class="hr-drow"><div class="k">KRA</div><div class="v" style="white-space:pre-wrap">${dtEscape(e.kra)}</div></div>` : '') +
    sec('Personal') +
    row('Gender', e.gender) + row('Date of birth', hrDateLabel(e.dob)) +
    row('Blood group', e.blood_group) + row('Marital status', e.marital_status) +
    row('Personal phone', e.personal_phone) + row('Personal email', e.personal_email) +
    row('Current address', e.current_address) + row('Permanent address', e.permanent_address) +
    row('Emergency contact', [e.emergency_contact_name, e.emergency_contact_relation && '(' + e.emergency_contact_relation + ')', e.emergency_contact_phone].filter(Boolean).join(' ')) +
    sec('Onboarding & Compliance') +
    row('Offer / expected DOJ', e.offer_letter_date) +
    row('Probation end', hrDateLabel(e.probation_end_date)) + row('Confirmation date', hrDateLabel(e.confirmation_date)) +
    row('Appointment / NDA', e.appointment_nda_status) + row('Code of conduct', e.code_of_conduct_status) +
    row('Policy handbook', e.policy_handbook_status) + row('BG verification', e.bg_verification_status) +
    sec('Statutory') +
    row('PAN', e.pan) + row('Aadhaar', e.aadhaar) + row('UAN', e.uan) + row('PF number', e.pf_number) + row('ESIC number', e.esic_number) +
    sec('Bank') +
    row('Bank name', e.bank_name) + row('Account holder', e.bank_holder_name) + row('Account number', e.bank_account) + row('IFSC', e.bank_ifsc) +
    sec('Salary') +
    row('CTC (annual)', money(e.ctc)) + row('Monthly salary', money(e.monthly_salary)) +
    (anyNotes ? sec('Notes & Log')
      + (e.performance_remarks ? `<div class="hr-drow"><div class="k">Performance</div><div class="v" style="white-space:pre-wrap">${dtEscape(e.performance_remarks)}</div></div>` : '')
      + (e.record_log ? `<div class="hr-drow"><div class="k">Record log</div><div class="v" style="white-space:pre-wrap">${dtEscape(e.record_log)}</div></div>` : '')
      + (e.notes ? noteBlock(e.notes) : '') : '');
}

// ══════════════════════════════════════════════════════
// INVENTORY — company equipment, and who is holding it.
//
// Everybody opens this page. To most people it is "what am I holding, and how
// do I give it back"; to an admin it is the register. The extra tabs, the KPI
// tiles and every lifecycle button belong to the second — and the API refuses
// them for the first regardless of what the page shows.
// ══════════════════════════════════════════════════════
let invItems = [], invAssigns = [], invPeople = [];
let invTab = 'mine', invCanManage = false, invUserId = null;
let invEditId = null, invAssignItemId = null, invHandoverId = null, invReturnId = null;
let invPhoto = null, invSelfAdd = false;

// Plain names, because the type is what names an item — the form has no
// free-text name field. An 'other' item is named by the type typed in instead.
const INV_TYPES = {
  laptop: 'Laptop', keyboard: 'Keyboard', mouse: 'Mouse', mobile: 'Mobile',
  sim: 'SIM', charger: 'Charger', other: 'Other',
};
const INV_ICONS = {
  laptop: '💻', keyboard: '⌨️', mouse: '🖱️', mobile: '📱',
  sim: '📇', charger: '🔌', other: '📦',
};
const INV_CONDITIONS = { new: 'New', good: 'Good', fair: 'Fair', poor: 'Poor' };
const INV_STATUS_COLOR = { available: '#16a34a', assigned: '#d97706', damaged: '#dc2626', retired: '#64748b' };

// Mirrors RETURN_REASONS in backend/src/routes/inventory.routes.js — keep the
// two in step.
const INV_REASONS = {
  offboarding: 'Offboarding — leaving the company',
  damaged: 'Damaged',
  retired: 'Retired — end of life',
};
const INV_REASON_SHORT = { offboarding: 'Offboarding', damaged: 'Damaged', retired: 'Retired' };
// The holder can only say why they are handing it back. Calling an item
// finished is a judgement about the asset, so it stays with the custodian —
// the server enforces this too, this only keeps it out of reach.
const INV_HOLDER_REASONS = ['offboarding', 'damaged'];

const invReasonOptions = keys => '<option value="">— select —</option>'
  + keys.map(k => `<option value="${k}">${dtEscape(INV_REASONS[k])}</option>`).join('');

const invDate = d => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

function invShowErr(id, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!msg) { el.style.display = 'none'; el.textContent = ''; return; }
  el.textContent = msg;
  el.style.display = 'block';
}

function invPill(text, color) {
  return `<span style="display:inline-block;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:600;color:${color};background:${color}1a">${dtEscape(text)}</span>`;
}

function invTile(label, value, tone) {
  const col = tone || 'var(--foreground)';
  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:7px">${label}</div>
    <div style="font-size:24px;font-weight:800;letter-spacing:-.02em;line-height:1;color:${col}">${value}</div>
  </div>`;
}

async function loadInventory() {
  const content = document.getElementById('invContent');
  content.innerHTML = '<div class="empty">Loading…</div>';

  const d = await api('/api/inventory');
  if (d.error) { content.innerHTML = `<div class="empty" style="color:#dc2626">${dtEscape(d.error)}</div>`; return; }

  invItems = d.items || [];
  invCanManage = !!d.canManage;
  invUserId = d.userId;

  document.getElementById('invTabAll').style.display = invCanManage ? '' : 'none';
  document.getElementById('invTabAssign').style.display = invCanManage ? '' : 'none';
  document.getElementById('invTiles').style.display = invCanManage ? 'grid' : 'none';
  // A non-custodian who somehow lands on a custodian tab goes back to their own.
  if (!invCanManage && invTab !== 'mine') invSetTab('mine', document.getElementById('invTabMine'));

  if (invCanManage) {
    const a = await api('/api/inventory/assignments');
    invAssigns = a.error ? [] : (a.assignments || []);
  }

  invFillTypeFilter();
  invRender();
}

function invFillTypeFilter() {
  const el = document.getElementById('invFType');
  const keep = el.value;
  el.innerHTML = '<option value="">All types</option>'
    + Object.keys(INV_TYPES).map(t => `<option value="${t}">${INV_TYPES[t]}</option>`).join('');
  el.value = keep;
}

function invSetTab(tab, el) {
  invTab = tab;
  document.querySelectorAll('#invTabs .tab').forEach(b => b.classList.remove('active'));
  if (el) el.classList.add('active');
  invRender();
}

function invClear() {
  ['invSearch', 'invFType', 'invFStatus'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  invRender();
}

function invRender() {
  const el = document.getElementById('invContent');

  // Adding is contextual to the open tab, so the button says which it is.
  // Assignments is a history view — nothing to add there.
  document.getElementById('invAddBtn').style.display = invTab === 'assignments' ? 'none' : '';
  document.getElementById('invAddBtnLabel').textContent = invTab === 'mine' ? 'Add My Equipment' : 'Add Item';

  document.getElementById('invSubtitle').textContent = {
    mine: 'Equipment issued to you.',
    all: 'Everything the company owns, and who is holding it.',
    assignments: 'Every spell of somebody holding something, including the ones already closed.',
  }[invTab];

  // Status only varies across the shared pool. Everything on My Equipment is
  // by definition assigned, so the filter is noise there — and it is cleared
  // on the way out, or a status picked on All Equipment would go on filtering
  // from a control that is no longer on screen.
  const showStatus = invTab === 'all';
  document.getElementById('invFStatus').style.display = showStatus ? '' : 'none';
  if (!showStatus) document.getElementById('invFStatus').value = '';

  if (invCanManage) {
    const n = s => invItems.filter(i => i.status === s).length;
    document.getElementById('invTiles').innerHTML =
      invTile('Total items', invItems.length) +
      invTile('Assigned', n('assigned'), '#d97706') +
      invTile('Available', n('available'), '#16a34a') +
      invTile('Handover pending', invItems.filter(i => i.handover_status === 'pending_handover').length, '#dc2626');
  }

  if (invTab === 'assignments') { invRenderAssignments(el); return; }

  const q = (document.getElementById('invSearch').value || '').toLowerCase().trim();
  const type = document.getElementById('invFType').value;
  const status = document.getElementById('invFStatus').value;

  let items = invTab === 'mine'
    ? invItems.filter(i => i.assigned_to_id && String(i.assigned_to_id) === String(invUserId))
    : invItems;
  if (type) items = items.filter(i => i.type === type);
  if (status) items = items.filter(i => i.status === status);
  if (q) items = items.filter(i => [i.name, i.brand, i.model, i.serial_number, i.assigned_to_name, i.notes]
    .join(' ').toLowerCase().includes(q));

  if (!items.length) {
    el.innerHTML = `<div class="empty">${invTab === 'mine'
      ? 'Nothing is issued to you. Anything you already hold can be added with the button above.'
      : 'Nothing matches.'}</div>`;
    return;
  }

  // My Equipment is a read-only view of your own kit, even for a custodian.
  // Handing out and taking back is the register's job and lives on All
  // Equipment, so nobody returns their own laptop to stock from the tab that
  // is meant to show what they are holding.
  const actions = invCanManage && invTab !== 'mine';
  el.innerHTML = `<div style="display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(232px,1fr))">${items.map(i => invCard(i, actions)).join('')}</div>`;
}

function invCard(item, withActions) {
  const color = INV_STATUS_COLOR[item.status] || '#64748b';
  const photo = item.photo
    ? `<img src="${dtEscape(item.photo)}" alt="" style="width:100%;height:132px;object-fit:cover;display:block"/>`
    : `<div style="height:132px;display:grid;place-items:center;background:var(--muted);font-size:34px">${INV_ICONS[item.type] || '📦'}</div>`;

  // Brand and condition only. Model, serial, notes and the photo are one click
  // away in the detail dialog, so the grid stays scannable.
  const spec = [item.brand, INV_CONDITIONS[item.item_condition]].filter(Boolean).map(dtEscape).join(' · ');

  const holder = item.assigned_to_name
    ? `<div style="font-size:12px;color:#d97706;font-weight:600;margin-top:5px">👤 ${dtEscape(item.assigned_to_name)}</div>` : '';

  // Who filed it, and only when that is not already obvious: on self-added kit
  // the filer is the holder, and the line right above already says the name.
  // Compare ids, not names — two people can share one.
  const filedByOther = item.created_by && String(item.created_by) !== String(item.assigned_to_id);
  const filedBy = (invTab === 'all' && item.created_by_name && filedByOther)
    ? `<div style="font-size:11.5px;color:var(--faint);margin-top:4px">Added by ${dtEscape(item.created_by_name)}</div>` : '';

  const pending = item.handover_status === 'pending_handover'
    ? `<div style="font-size:11.5px;color:#dc2626;font-weight:700;margin-top:5px">⚠ Handover pending${item.return_reason ? ' · ' + dtEscape(INV_REASON_SHORT[item.return_reason] || item.return_reason) : ''}</div>` : '';

  let buttons = '';
  if (withActions) {
    if (item.status === 'available') {
      buttons += `<button class="action-btn edit" onclick="invOpenAssign(${item.id})">Assign</button>`;
    }
    if (item.handover_status === 'active' && item.assignment_id) {
      buttons += `<button class="action-btn revise" onclick="invOpenHandover(${item.assignment_id})">Handover</button>`;
    }
    if (item.handover_status === 'pending_handover' && item.assignment_id) {
      buttons += `<button class="action-btn done" onclick="invOpenReturn(${item.assignment_id})">Mark Returned</button>`;
    }
    buttons += `<button class="action-btn edit" onclick="invOpenEdit(${item.id})">Edit</button>`;
    buttons += `<button class="action-btn delete" onclick="invDelete(${item.id})">Delete</button>`;
  } else if (invTab === 'mine' && item.handover_status === 'active' && item.assignment_id) {
    // The holder can only raise the intent. Confirming it is physically back
    // stays with the custodian, so there is no Mark Returned here — once it is
    // pending the card shows the badge and no button.
    buttons += `<button class="action-btn revise" onclick="invOpenHandover(${item.assignment_id})">Return</button>`;
  }

  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;overflow:hidden;box-shadow:var(--shadow-xs);display:flex;flex-direction:column">
    <div onclick="invOpenDetail(${item.id})" style="cursor:pointer" title="Click for full details">
      ${photo}
      <div style="padding:12px 14px 10px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <div style="font-weight:700;font-size:14px;line-height:1.3">${dtEscape(item.name)}</div>
          ${invPill(item.status, color)}
        </div>
        ${spec ? `<div style="font-size:12px;color:var(--muted-foreground);margin-top:4px">${spec}</div>` : ''}
        ${filedBy}
        ${holder}
        ${pending}
      </div>
    </div>
    ${buttons ? `<div style="padding:0 14px 12px;display:flex;flex-wrap:wrap;gap:6px;margin-top:auto">${buttons}</div>` : ''}
  </div>`;
}

function invRenderAssignments(el) {
  const q = (document.getElementById('invSearch').value || '').toLowerCase().trim();
  const type = document.getElementById('invFType').value;

  let rows = invAssigns;
  if (type) rows = rows.filter(a => a.item_type === type);
  if (q) rows = rows.filter(a => [a.item_name, a.brand, a.model, a.serial_number, a.user_name, a.assigned_by_name]
    .join(' ').toLowerCase().includes(q));

  if (!rows.length) { el.innerHTML = '<div class="empty">Nothing matches.</div>'; return; }

  const body = rows.map(a => {
    const thumb = a.photo
      ? `<img src="${dtEscape(a.photo)}" onclick="event.stopPropagation();invOpenPhoto(${a.id},'assign')" style="width:38px;height:38px;object-fit:cover;border-radius:6px;cursor:zoom-in;display:block"/>`
      : `<div style="width:38px;height:38px;border-radius:6px;background:var(--muted);display:grid;place-items:center;font-size:17px">${INV_ICONS[a.item_type] || '📦'}</div>`;

    const state = a.handover_status === 'pending_handover' ? invPill('Pending return', '#dc2626')
      : a.handover_status === 'returned' ? invPill('Returned', '#64748b')
        : invPill('Active', '#16a34a');
    const why = a.return_reason
      ? `<div style="font-size:11.5px;color:var(--faint);margin-top:4px">${dtEscape(INV_REASON_SHORT[a.return_reason] || a.return_reason)}</div>` : '';

    let act = '—';
    if (a.handover_status === 'active') {
      act = `<button class="action-btn revise" onclick="invOpenHandover(${a.id})">Handover</button>`;
    } else if (a.handover_status === 'pending_handover') {
      act = `<button class="action-btn done" onclick="invOpenReturn(${a.id})">Mark Returned</button>`;
    }

    return `<tr>
      <td>${thumb}</td>
      <td><div style="font-weight:600">${dtEscape(a.item_name)}</div><div style="font-size:11.5px;color:var(--faint)">${dtEscape([(INV_TYPES[a.item_type] || a.item_type) === a.item_name ? '' : (INV_TYPES[a.item_type] || a.item_type), a.brand, a.model].filter(Boolean).join(" · "))}${a.serial_number ? ' · SN: ' + dtEscape(a.serial_number) : ''}</div></td>
      <td><div style="font-weight:600">${dtEscape(a.user_name)}</div><div style="font-size:11.5px;color:var(--faint)">${dtEscape(a.user_department || a.user_role || '')}</div></td>
      <td style="white-space:nowrap">${invDate(a.assigned_at)}</td>
      <td style="white-space:nowrap">${a.returned_at ? invDate(a.returned_at) : '—'}</td>
      <td>${state}${why}</td>
      <td>${act}</td>
    </tr>`;
  }).join('');

  el.innerHTML = `<div class="users-grid"><table>
    <thead><tr><th style="width:52px"></th><th>Item</th><th>Held by</th><th>Given on</th><th>Back on</th><th>Status</th><th>Action</th></tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

function invOpenDetail(id) {
  const i = invItems.find(x => String(x.id) === String(id));
  if (!i) return;

  const row = (label, value) => value
    ? `<div style="display:flex;gap:14px;padding:8px 0;border-bottom:1px solid var(--border)">
         <div style="width:130px;flex:none;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground)">${label}</div>
         <div style="font-size:13px;white-space:pre-wrap">${dtEscape(String(value))}</div>
       </div>` : '';

  const photo = i.photo
    ? `<img src="${dtEscape(i.photo)}" onclick="invOpenPhoto(${i.id},'item')" style="width:100%;max-height:230px;object-fit:cover;border-radius:10px;margin-bottom:14px;cursor:zoom-in;display:block"/>`
    : `<div style="height:140px;display:grid;place-items:center;background:var(--muted);border-radius:10px;margin-bottom:14px;font-size:44px">${INV_ICONS[i.type] || '📦'}</div>`;

  document.getElementById('invDetailTitle').innerHTML =
    `${INV_ICONS[i.type] || '📦'} ${dtEscape(i.name)} ${invPill(i.status, INV_STATUS_COLOR[i.status] || '#64748b')}`;

  document.getElementById('invDetailBody').innerHTML = photo
    + row('Type', INV_TYPES[i.type] || i.type)
    + row('Brand', i.brand)
    + row('Model', i.model)
    + row('Serial no.', i.serial_number)
    + row('Condition', INV_CONDITIONS[i.item_condition] || i.item_condition)
    + row('Held by', i.assigned_to_name)
    + row('Given on', i.assigned_at ? invDate(i.assigned_at) : '')
    + row('Added by', i.created_by_name)
    + row('Notes', i.notes)
    + row('Return reason', INV_REASON_SHORT[i.return_reason] || i.return_reason)
    + row('Handover notes', i.handover_notes)
    + (i.handover_status === 'pending_handover'
      ? '<div class="alert error" style="display:block;margin-top:14px">⚠ Handover pending — waiting for the custodian to confirm they have it.</div>' : '');

  document.getElementById('invDetailModal').classList.add('open');
}

function invOpenPhoto(id, from) {
  const src = from === 'assign'
    ? (invAssigns.find(a => String(a.id) === String(id)) || {}).photo
    : (invItems.find(i => String(i.id) === String(id)) || {}).photo;
  if (!src) return;
  document.getElementById('invPhotoBig').src = src;
  document.getElementById('invPhotoModal').classList.add('open');
}

// ── ADD / EDIT ────────────────────────────────────────
function invResetForm() {
  document.getElementById('invFieldType').value = 'laptop';
  ['invFieldOther', 'invFieldBrand', 'invFieldModel', 'invFieldSerial', 'invFieldNotes', 'invFieldPhoto']
    .forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('invFieldCondition').value = 'good';
  document.getElementById('invPhotoPreview').style.display = 'none';
  invShowErr('invErr', '');
  invPhoto = null;
  invTypeChanged();
}

// From My Equipment this logs kit the person already holds, and it lands
// assigned to them. From All Equipment a custodian adds it to the shared pool
// as unassigned stock.
function invOpenAdd() {
  invEditId = null;
  invSelfAdd = invTab === 'mine';
  invResetForm();
  document.getElementById('invModalTitle').textContent = invSelfAdd ? 'Add to My Equipment' : 'Add Equipment';
  document.getElementById('invSaveBtn').textContent = invSelfAdd ? 'Add to My Equipment' : 'Save Item';
  // Condition is the custodian's assessment of stock. Somebody logging kit
  // they already hold does not grade it, so it stays hidden and defaults to
  // good.
  document.getElementById('invFieldConditionWrap').style.display = invSelfAdd ? 'none' : '';
  document.getElementById('invModal').classList.add('open');
}

function invOpenEdit(id) {
  const i = invItems.find(x => String(x.id) === String(id));
  if (!i) return;
  invEditId = id;
  invSelfAdd = false;
  invResetForm();

  document.getElementById('invFieldType').value = INV_TYPES[i.type] ? i.type : 'other';
  // An 'other' item is named by whatever type was typed in, so that name goes
  // back into the box it came from.
  if (i.type === 'other') document.getElementById('invFieldOther').value = i.name || '';
  document.getElementById('invFieldBrand').value = i.brand || '';
  document.getElementById('invFieldModel').value = i.model || '';
  document.getElementById('invFieldSerial').value = i.serial_number || '';
  document.getElementById('invFieldCondition').value = i.item_condition || 'good';
  document.getElementById('invFieldNotes').value = i.notes || '';
  invTypeChanged();

  if (i.photo) {
    const p = document.getElementById('invPhotoPreview');
    p.src = i.photo;
    p.style.display = 'block';
  }

  document.getElementById('invModalTitle').textContent = 'Edit Equipment';
  document.getElementById('invSaveBtn').textContent = 'Save Changes';
  document.getElementById('invFieldConditionWrap').style.display = '';
  document.getElementById('invModal').classList.add('open');
}

function invTypeChanged() {
  document.getElementById('invFieldOtherWrap').style.display =
    document.getElementById('invFieldType').value === 'other' ? '' : 'none';
}

// A phone photo is three or four megabytes, and every byte of it would end up
// on the row and then be sent back on every load of the page. Draw it into a
// canvas at a sane size first — what leaves the browser is usually under
// 200KB, and it is still perfectly legible on the card.
function invPickPhoto(event) {
  const file = event.target.files[0];
  if (!file) return;
  if (!/^image\//.test(file.type)) { showToast('That is not an image.', 'error'); event.target.value = ''; return; }
  if (file.size > 10 * 1024 * 1024) { showToast('That photo is too large.', 'error'); event.target.value = ''; return; }

  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const max = 1000;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      invPhoto = canvas.toDataURL('image/jpeg', 0.82);
      const preview = document.getElementById('invPhotoPreview');
      preview.src = invPhoto;
      preview.style.display = 'block';
    };
    // A file the browser cannot decode never fires onload, so say so rather
    // than silently saving the item without its photo.
    img.onerror = () => { showToast('That photo could not be read.', 'error'); event.target.value = ''; };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

async function invSave() {
  const type = document.getElementById('invFieldType').value;
  const other = document.getElementById('invFieldOther').value.trim();
  const brand = document.getElementById('invFieldBrand').value.trim();
  const model = document.getElementById('invFieldModel').value.trim();

  if (type === 'other' && !other) return invShowErr('invErr', 'What kind of item is it?');
  if (!brand) return invShowErr('invErr', 'Brand is required.');
  if (!model) return invShowErr('invErr', 'Model is required.');
  invShowErr('invErr', '');

  const body = {
    // No name field on the form — the type names the item, except for 'other',
    // which is named by whatever type was typed in.
    name: type === 'other' ? other : INV_TYPES[type],
    type, brand, model,
    serial_number: document.getElementById('invFieldSerial').value.trim(),
    item_condition: document.getElementById('invFieldCondition').value,
    notes: document.getElementById('invFieldNotes').value.trim(),
  };
  // Only when a new one was chosen: sending nothing leaves the photo already
  // on the row alone, which is what editing anything else should do.
  if (invPhoto) body.photo = invPhoto;

  const r = invEditId
    ? await api('/api/inventory/' + invEditId, 'PUT', body)
    : await api(invSelfAdd ? '/api/inventory/self-add' : '/api/inventory', 'POST', body);
  if (r.error) return invShowErr('invErr', r.error);

  closeModal('invModal');
  showToast(invEditId ? 'Item updated.' : (invSelfAdd ? 'Added to your equipment.' : 'Item added.'));
  loadInventory();
}

async function invDelete(id) {
  const i = invItems.find(x => String(x.id) === String(id));
  if (!await uiConfirm(`Remove ${i ? i.name : 'this item'} from the register?\n\nThe record is kept, not erased.`)) return;
  const r = await api('/api/inventory/' + id, 'DELETE');
  if (r.error) { showToast(r.error, 'error'); return; }
  showToast('Removed.');
  loadInventory();
}

// ── ASSIGN ────────────────────────────────────────────
async function invOpenAssign(itemId) {
  const i = invItems.find(x => String(x.id) === String(itemId));
  if (!i) return;
  invAssignItemId = itemId;
  invShowErr('invAssignErr', '');
  document.getElementById('invAssignItem').textContent =
    `${i.name} — ${[i.brand, i.model].filter(Boolean).join(' ')}`;

  const sel = document.getElementById('invAssignUser');
  sel.innerHTML = '<option value="">Loading…</option>';
  document.getElementById('invAssignModal').classList.add('open');

  if (!invPeople.length) {
    const people = await api('/api/inventory/people');
    invPeople = Array.isArray(people) ? people : [];
  }
  sel.innerHTML = '<option value="">Select a person…</option>'
    + invPeople.map(p => `<option value="${p.id}">${dtEscape(p.name)}${p.department ? ' — ' + dtEscape(p.department) : ''}</option>`).join('');
}

async function invDoAssign() {
  const userId = document.getElementById('invAssignUser').value;
  if (!userId) return invShowErr('invAssignErr', 'Pick a person.');

  const r = await api('/api/inventory/assign', 'POST', { item_id: invAssignItemId, user_id: userId });
  if (r.error) return invShowErr('invAssignErr', r.error);

  closeModal('invAssignModal');
  showToast('Equipment assigned.');
  loadInventory();
}

// ── HANDOVER (step one) ───────────────────────────────
// What the two lists know about one assignment, whichever tab it was opened
// from: an item card knows it by assignment_id, the history table by its own
// row id.
function invAssignInfo(assignmentId) {
  const item = invItems.find(i => String(i.assignment_id) === String(assignmentId));
  if (item) return { name: item.name, holder: item.assigned_to_name || '', reason: item.return_reason || '' };
  const a = invAssigns.find(x => String(x.id) === String(assignmentId));
  if (a) return { name: a.item_name, holder: a.user_name || '', reason: a.return_reason || '' };
  return { name: 'this item', holder: '', reason: '' };
}

function invOpenHandover(assignmentId) {
  const info = invAssignInfo(assignmentId);
  invHandoverId = assignmentId;
  invShowErr('invHandoverErr', '');

  // The custodian is starting a handover for somebody else; the holder is
  // giving their own kit back. Same act, same endpoint — only the wording and
  // the reasons on offer differ.
  const mine = !invCanManage || invTab === 'mine';
  document.getElementById('invHandoverTitle').textContent = mine ? 'Return Equipment' : 'Initiate Handover';
  document.getElementById('invHandoverDesc').textContent = mine
    ? `${info.name} — it stays listed as yours until the custodian confirms they have it.`
    : `${info.name} — currently with ${info.holder || 'somebody'}.`;
  document.getElementById('invHandoverBtn').textContent = mine ? 'Request Return' : 'Mark as Handover Pending';
  document.getElementById('invHandoverReason').innerHTML =
    invReasonOptions(mine ? INV_HOLDER_REASONS : Object.keys(INV_REASONS));
  document.getElementById('invHandoverReason').value = '';
  document.getElementById('invHandoverNotes').value = '';
  document.getElementById('invHandoverModal').classList.add('open');
}

async function invDoHandover() {
  const reason = document.getElementById('invHandoverReason').value;
  if (!reason) return invShowErr('invHandoverErr', 'Pick a reason.');

  const r = await api('/api/inventory/handover/' + invHandoverId, 'POST',
    { reason, notes: document.getElementById('invHandoverNotes').value.trim() });
  if (r.error) return invShowErr('invHandoverErr', r.error);

  closeModal('invHandoverModal');
  showToast('Marked as coming back — the custodian will confirm receipt.');
  loadInventory();
}

// ── RETURN (step two) ─────────────────────────────────
function invOpenReturn(assignmentId) {
  const info = invAssignInfo(assignmentId);
  invReturnId = assignmentId;
  invShowErr('invReturnErr', '');
  document.getElementById('invReturnDesc').textContent =
    `${info.name}${info.holder ? ' from ' + info.holder : ''} — confirm you have it back.`;
  document.getElementById('invReturnReason').innerHTML = invReasonOptions(Object.keys(INV_REASONS));
  // Prefilled with whatever was claimed at step one, but still editable: this
  // is the final word on where the item lands.
  document.getElementById('invReturnReason').value = info.reason || '';
  invReturnReasonChanged();
  document.getElementById('invReturnModal').classList.add('open');
}

function invReturnReasonChanged() {
  document.getElementById('invReturnEffect').innerHTML = {
    offboarding: 'Goes back into <b>available</b> stock and can be handed out again.',
    damaged: 'Marked <b>damaged</b> — it cannot be handed out.',
    retired: 'Marked <b>retired</b> — it cannot be handed out.',
  }[document.getElementById('invReturnReason').value] || '';
}

async function invDoReturn() {
  const reason = document.getElementById('invReturnReason').value;
  if (!reason) return invShowErr('invReturnErr', 'Pick a reason.');

  const r = await api('/api/inventory/return/' + invReturnId, 'POST', { reason });
  if (r.error) return invShowErr('invReturnErr', r.error);

  closeModal('invReturnModal');
  showToast(r.itemStatus === 'available' ? 'Back in stock.' : `Returned and marked ${r.itemStatus}.`);
  loadInventory();
}

// ══════════════════════════════════════════════════════
// PROFILE
// ══════════════════════════════════════════════════════
async function saveProfile() {
  const s=document.getElementById('profileSuccess'),e=document.getElementById('profileError');
  s.style.display='none'; e.style.display='none';
  const name=document.getElementById('pName').value.trim();
  const email=document.getElementById('pEmail').value.trim();
  const phone=document.getElementById('pPhone').value.trim();
  const currentPassword=document.getElementById('pCurrent').value;
  const newPassword=document.getElementById('pNew').value;
  const confirmPassword=document.getElementById('pConfirm').value;
  if (newPassword&&newPassword!==confirmPassword) { e.textContent='Passwords do not match'; e.style.display='block'; return; }
  const body={name,email,phone};
  if (currentPassword) { body.currentPassword=currentPassword; body.newPassword=newPassword; }
  const r=await api('/api/profile','PUT',body);
  if (r.error) { e.textContent=r.error; e.style.display='block'; return; }
  s.textContent='Profile updated!'; s.style.display='block';
  ME.name=name; ME.phone=phone;
  const initials=name.split(' ').map(w=>w[0]).join('').substring(0,2).toUpperCase();
  document.getElementById('sidebarName').textContent=name;
  document.getElementById('profileNameDisplay').textContent=name;
  if (!ME.profile_image) setAvatarDisplay(null, initials);
  document.getElementById('pCurrent').value='';
  document.getElementById('pNew').value='';
  document.getElementById('pConfirm').value='';
}

// ══════════════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════════════
// Escapes text before it goes into innerHTML. Named dt* because it started in
// the daily-task form; it outlived that feature and is used all over the app.
function dtEscape(s){ return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }


// ══════════════════════════════════════════════════════
// DATE RANGE PICKER
// One button that opens a panel: named periods down the left, two months and an
// explicit from → to on the right, Cancel and Apply at the bottom.
//
// It replaced a <select> plus two bare date inputs. That could only offer a
// fixed set of day counts — no "last month", no "this quarter" — and it applied
// on every keystroke of a half-typed date, so picking a range reloaded the page
// two or three times on the way.
//
// It does not own the state. The hidden salesRange / salesFrom / salesTo inputs
// stay exactly as they were, and this writes into them on Apply, so everything
// that reads them — loadSales, the SKU popup, the Stock page — is untouched.
// ══════════════════════════════════════════════════════
const DRP = {};

const drpYmd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const drpParse = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
};
const drpMonths = ['January', 'February', 'March', 'April', 'May', 'June',
                   'July', 'August', 'September', 'October', 'November', 'December'];
const drpLong = (d) => `${d.getDate()} ${drpMonths[d.getMonth()]} ${d.getFullYear()}`;
const drpShort = (d) => `${d.getDate()} ${drpMonths[d.getMonth()].slice(0, 3)}`;

// Say the month and year once when both ends share them — "5 – 15 Aug 2026"
// rather than "5 Aug 2026 – 15 Aug 2026", which is most of a button's width
// spent repeating itself.
function drpRangeLabel(a, b) {
  const year = b.getFullYear();
  if (drpSameDay(a, b)) return `${a.getDate()} ${drpMonths[a.getMonth()].slice(0, 3)} ${year}`;
  if (a.getFullYear() === year && a.getMonth() === b.getMonth()) {
    return `${a.getDate()} – ${b.getDate()} ${drpMonths[b.getMonth()].slice(0, 3)} ${year}`;
  }
  if (a.getFullYear() === year) return `${drpShort(a)} – ${drpShort(b)} ${year}`;
  return `${drpShort(a)} ${a.getFullYear()} – ${drpShort(b)} ${year}`;
}
const drpMidnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const drpAddDays = (d, n) => { const c = new Date(d); c.setDate(c.getDate() + n); return c; };
const drpSameDay = (a, b) => a && b && drpYmd(a) === drpYmd(b);

// Each entry answers "what does this period mean today?" — null means all time.
const DRP_PRESETS = [
  { key: 'today', label: 'Today', range: () => [drpMidnight(), drpMidnight()] },
  { key: 'yesterday', label: 'Yesterday', range: () => { const y = drpAddDays(drpMidnight(), -1); return [y, y]; } },
  { sep: true },
  { key: '7', label: 'Last 7 days', range: () => [drpAddDays(drpMidnight(), -6), drpMidnight()] },
  { key: '30', label: 'Last 30 days', range: () => [drpAddDays(drpMidnight(), -29), drpMidnight()] },
  { key: '45', label: 'Last 45 days', range: () => [drpAddDays(drpMidnight(), -44), drpMidnight()] },
  { key: '90', label: 'Last 90 days', range: () => [drpAddDays(drpMidnight(), -89), drpMidnight()] },
  { sep: true },
  // These run from the start of the period to TODAY, not across the whole of it.
  // "This month" read as the entire month, which is a different question, so they
  // say what they mean — and every row carries its resolved dates as a tooltip.
  { key: 'wtd', label: 'Week to date', range: () => { const t = drpMidnight(); const back = (t.getDay() + 6) % 7; return [drpAddDays(t, -back), t]; } },
  { key: 'mtd', label: 'Month to date', range: () => { const t = drpMidnight(); return [new Date(t.getFullYear(), t.getMonth(), 1), t]; } },
  { key: 'qtd', label: 'Quarter to date', range: () => { const t = drpMidnight(); return [new Date(t.getFullYear(), Math.floor(t.getMonth() / 3) * 3, 1), t]; } },
  { key: 'ytd', label: 'Year to date', range: () => { const t = drpMidnight(); return [new Date(t.getFullYear(), 0, 1), t]; } },
  { sep: true },
  // Whole periods now past, for comparing against.
  { key: 'lastweek', label: 'Last week', range: () => { const t = drpMidnight(); const mon = drpAddDays(t, -((t.getDay() + 6) % 7)); return [drpAddDays(mon, -7), drpAddDays(mon, -1)]; } },
  { key: 'lastmonth', label: 'Last month', range: () => { const t = drpMidnight(); return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)]; } },
  { key: 'lastquarter', label: 'Last quarter', range: () => { const t = drpMidnight(); const q = Math.floor(t.getMonth() / 3) * 3; return [new Date(t.getFullYear(), q - 3, 1), new Date(t.getFullYear(), q, 0)]; } },
  { key: 'lastyear', label: 'Last year', range: () => { const t = drpMidnight(); return [new Date(t.getFullYear() - 1, 0, 1), new Date(t.getFullYear() - 1, 11, 31)]; } },
  { sep: true },
  { key: 'all', label: 'All time', range: () => [null, null] },
];

// The picker for one page. `onApply` is that page's own loader.
function drpInit(prefix, onApply) {
  const host = document.getElementById(prefix + 'Drp');
  if (!host) return;
  const from = drpParse((document.getElementById(prefix + 'From') || {}).value);
  const to = drpParse((document.getElementById(prefix + 'To') || {}).value);
  const stored = (document.getElementById(prefix + 'Range') || {}).value || '45';
  DRP[prefix] = {
    onApply,
    key: stored,
    from, to,
    // While a range is being picked, `from` is set and `to` is not — the next
    // click closes it. `anchor` remembers which end was clicked first so a
    // backwards second click still produces a sane range.
    anchor: null,
    view: (to || drpMidnight()),
  };
  // Nothing chosen yet on first load: take the stored preset at its word.
  if (!from && !to && stored !== 'all' && stored !== 'custom') drpApplyPreset(prefix, stored, false);
  drpSyncLabel(prefix);
  drpRender(prefix);

  document.addEventListener('click', (e) => {
    if (!host.classList.contains('open')) return;
    // The panel re-renders on every pick, so by the time this runs the day button
    // that was clicked has already been thrown away — contains() would call it an
    // outside click and shut the panel halfway through choosing a range. The
    // event path still holds the nodes as they were when the click happened.
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (path.includes(host) || host.contains(e.target)) return;
    drpClose(prefix);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && host.classList.contains('open')) drpClose(prefix);
  });
}

function drpToggle(prefix) {
  const host = document.getElementById(prefix + 'Drp');
  const s = DRP[prefix];
  if (!host || !s) return;
  const opening = !host.classList.contains('open');
  // Opening starts from what is actually applied, not from a half-finished pick
  // left behind last time.
  if (opening) {
    s.from = drpParse(document.getElementById(prefix + 'From').value);
    s.to = drpParse(document.getElementById(prefix + 'To').value);
    s.key = document.getElementById(prefix + 'Range').value;
    s.anchor = null;
    s.view = s.to || drpMidnight();
    drpRender(prefix);
  }
  host.classList.toggle('open', opening);
}

function drpClose(prefix) {
  const host = document.getElementById(prefix + 'Drp');
  if (host) host.classList.remove('open');
}

// Choosing a named period fills the dates; `apply` false means "set up the
// state without reloading", which is what first load needs.
function drpApplyPreset(prefix, key, apply = true) {
  const s = DRP[prefix];
  const p = DRP_PRESETS.find(x => x.key === key);
  if (!s || !p) return;
  const [a, b] = p.range();
  s.key = key; s.from = a; s.to = b; s.anchor = null;
  s.view = b || drpMidnight();
  if (apply) drpCommit(prefix);
  else { drpWrite(prefix); drpSyncLabel(prefix); drpRender(prefix); }
}

// Clicking a day. The first click opens a range, the second closes it.
function drpPick(prefix, ymd) {
  const s = DRP[prefix];
  const d = drpParse(ymd);
  if (!s || !d) return;
  if (!s.anchor) { s.anchor = d; s.from = d; s.to = d; }
  else {
    // A second click before the first simply turns the range around.
    s.from = d < s.anchor ? d : s.anchor;
    s.to = d < s.anchor ? s.anchor : d;
    s.anchor = null;
  }
  s.key = 'custom';
  drpRender(prefix);
}

// Typing into either box. Only a complete, real date counts — a half-typed one
// must not move the calendar or reload anything.
function drpTyped(prefix, which, text) {
  const s = DRP[prefix];
  if (!s) return;
  const d = drpParseLoose(text);
  if (!d) return;
  if (which === 'from') { s.from = d; if (s.to && s.to < d) s.to = d; }
  else { s.to = d; if (s.from && s.from > d) s.from = d; }
  s.key = 'custom'; s.anchor = null; s.view = s.to || d;
  drpRender(prefix);
}

// Accepts what the boxes show ("14 September 2026") and the shapes people type
// instead — 14/09/2026, 14-09-2026, 2026-09-14.
function drpParseLoose(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(t);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  m = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(t);
  if (m) {
    const mi = drpMonths.findIndex(x => x.toLowerCase().startsWith(m[2].toLowerCase().slice(0, 3)));
    if (mi >= 0) return new Date(+m[3], mi, +m[1]);
  }
  return null;
}

function drpNav(prefix, delta) {
  const s = DRP[prefix];
  if (!s) return;
  s.view = new Date(s.view.getFullYear(), s.view.getMonth() + delta, 1);
  drpRender(prefix);
}

// Apply → write the dates where the rest of the app reads them, then reload.
function drpCommit(prefix) {
  const s = DRP[prefix];
  if (!s) return;
  if (s.anchor) { s.to = s.anchor; s.anchor = null; }   // one click, then Apply
  drpWrite(prefix);
  drpSyncLabel(prefix);
  drpClose(prefix);
  if (typeof s.onApply === 'function') s.onApply();
}

function drpWrite(prefix) {
  const s = DRP[prefix];
  const f = document.getElementById(prefix + 'From');
  const t = document.getElementById(prefix + 'To');
  const r = document.getElementById(prefix + 'Range');
  if (f) f.value = s.from ? drpYmd(s.from) : '';
  if (t) t.value = s.to ? drpYmd(s.to) : '';
  if (r) r.value = s.key;
}

function drpSyncLabel(prefix) {
  const s = DRP[prefix];
  const el = document.getElementById(prefix + 'DrpLabel');
  if (!s || !el) return;
  const named = DRP_PRESETS.find(p => p.key === s.key);
  if (named) { el.textContent = named.label; return; }
  if (!s.from || !s.to) { el.textContent = 'All time'; return; }
  el.textContent = drpRangeLabel(s.from, s.to);
}

// What a named period actually works out to today, shown on hover. "Month to
// date" is only unambiguous once you can see it means 1 Sep - 14 Sep.
function drpPresetHint(p) {
  try {
    const [a, b] = p.range();
    if (!a || !b) return 'Every order on record';
    return drpSameDay(a, b) ? drpLong(a) : `${drpLong(a)} → ${drpLong(b)}`;
  } catch (_) { return ''; }
}

function drpRender(prefix) {
  const s = DRP[prefix];
  const panel = document.getElementById(prefix + 'DrpPanel');
  if (!s || !panel) return;
  const today = drpMidnight();
  const right = new Date(s.view.getFullYear(), s.view.getMonth(), 1);
  const left = new Date(right.getFullYear(), right.getMonth() - 1, 1);

  const presets = DRP_PRESETS.map(p => p.sep
    ? '<div class="drp-sep"></div>'
    : `<button type="button" class="drp-preset ${s.key === p.key ? 'active' : ''}" title="${drpPresetHint(p)}" onclick="drpApplyPreset('${prefix}','${p.key}')">${p.label}</button>`
  ).join('');

  const month = (first, canNavBack, canNavFwd) => {
    const y = first.getFullYear(), m = first.getMonth();
    const lead = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push('<button type="button" class="drp-day blank" disabled></button>');
    for (let d = 1; d <= days; d++) {
      const date = new Date(y, m, d);
      const ymd = drpYmd(date);
      const future = date > today;
      const isStart = drpSameDay(date, s.from);
      const isEnd = drpSameDay(date, s.to);
      const inside = s.from && s.to && date > s.from && date < s.to;
      const spans = s.from && s.to && !drpSameDay(s.from, s.to);
      const cls = ['drp-day'];
      if (inside) cls.push('in-range');
      if (isStart || isEnd) cls.push('edge');
      if (isStart && spans) cls.push('edge-start', 'has-range');
      if (isEnd && spans) cls.push('edge-end', 'has-range');
      cells.push(`<button type="button" class="${cls.join(' ')}" ${future ? 'disabled' : ''} onclick="drpPick('${prefix}','${ymd}')">${d}</button>`);
    }
    const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      .map(x => `<div class="drp-dow">${x}</div>`).join('');
    return `<div class="drp-cal">
      <div class="drp-cal-head">
        ${canNavBack ? `<button type="button" class="drp-nav" onclick="drpNav('${prefix}',-1)">‹</button>` : '<span></span>'}
        <span class="drp-cal-title">${drpMonths[m]} ${y}</span>
        ${canNavFwd !== null ? `<button type="button" class="drp-nav" onclick="drpNav('${prefix}',1)" ${canNavFwd ? '' : 'disabled'}>›</button>` : '<span></span>'}
      </div>
      <div class="drp-grid">${dow}${cells.join('')}</div>
    </div>`;
  };

  // The right month never runs past the current one — there is no data ahead.
  const canFwd = !(right.getFullYear() === today.getFullYear() && right.getMonth() === today.getMonth());

  panel.innerHTML = `
    <div class="drp-side">${presets}</div>
    <div class="drp-main">
      <div class="drp-inputs">
        <input type="text" id="${prefix}DrpFrom" value="${s.from ? drpLong(s.from) : ''}" placeholder="Start date"
          onchange="drpTyped('${prefix}','from',this.value)"/>
        <span class="drp-arrow">→</span>
        <input type="text" id="${prefix}DrpTo" value="${s.to ? drpLong(s.to) : ''}" placeholder="End date"
          onchange="drpTyped('${prefix}','to',this.value)"/>
      </div>
      <div class="drp-months">
        ${month(left, true, null)}
        ${month(right, false, canFwd)}
      </div>
      <div class="drp-foot">
        <span class="drp-hint">${s.from && s.to ? '' : 'All time — every order on record'}</span>
        <span style="display:flex;gap:8px">
          <button type="button" class="btn btn-outline btn-sm" onclick="drpClose('${prefix}')">Cancel</button>
          <button type="button" class="btn btn-sm" onclick="drpCommit('${prefix}')">Apply</button>
        </span>
      </div>
    </div>`;
}

// ══════════════════════════════════════════════════════
// SALES — order analytics from Vin eRetail order exports (admin only).
// Reads /api/sales, which reads the imported vin_orders table. Export-driven,
// not live — the freshness note keeps a stale batch from looking current.
// ══════════════════════════════════════════════════════
function inr(n) { return '₹' + Number(n || 0).toLocaleString('en-IN'); }
function salesTile(label, value, note, tone) { return stockTile(label, value, note, tone); }

function salesNotice(kind, text) {
  const el = document.getElementById('salesNotice');
  if (!el) return;
  if (!text) { el.style.display = 'none'; return; }
  const skin = {
    ok:   ['#ECFDF3', '#A6F4C5', '#05603A'],
    busy: ['#FFF8E6', '#FDE68A', '#8A5A00'],
    bad:  ['#FEF3F2', '#FECDCA', '#B42318'],
  }[kind] || ['#F8FAFC', '#E2E8F0', '#334155'];
  el.style.background = skin[0];
  el.style.border = '1px solid ' + skin[1];
  el.style.color = skin[2];
  el.style.display = 'block';
  el.textContent = text;
}

// A labelled bar row list — used for status / channel / payment / state panels.
// Pass `dim` to make each row clickable → opens the matching orders in a popup.
function salesPanel(title, rows, dim) {
  const max = Math.max(1, ...rows.map(r => r.n));
  const body = rows.map(r => {
    const click = dim ? ` class="sales-row" data-dim="${dim}" data-val="${dtEscape(r.label)}" onclick="salesFilterBy(this.dataset.dim, this.dataset.val)"` : '';
    return `<div${click} style="display:flex;align-items:center;gap:8px;margin:4px 0;padding:3px 5px;border-radius:7px;${dim ? 'cursor:pointer' : ''}">
      <div style="flex:0 0 44%;font-size:12.5px;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${dtEscape(r.label)}</div>
      <div style="flex:1;background:var(--border);border-radius:6px;height:8px;overflow:hidden">
        <div style="width:${Math.round(r.n / max * 100)}%;height:100%;background:#6366f1"></div>
      </div>
      <div style="flex:0 0 auto;font-size:12px;color:var(--muted-foreground);font-variant-numeric:tabular-nums">${r.n}${r.sub ? ' · ' + r.sub : ''}</div>
    </div>`;
  }).join('');
  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px">
    <div style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground);margin-bottom:8px">${title}</div>
    ${body || '<div class="empty">—</div>'}
  </div>`;
}

// Clicking a top product → popup of that SKU's orders, units, value and stock.
async function salesSkuDetail(sku) {
  const rangeSel = document.getElementById('salesRange');
  const fromI = document.getElementById('salesFrom'), toI = document.getElementById('salesTo');
  const params = new URLSearchParams({ sku });
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  document.getElementById('salesDetailTitle').textContent = sku;
  document.getElementById('salesDetailSummary').textContent = 'Loading…';
  // Shared modal — clear anything the Stock page's version left behind.
  const bd = document.getElementById('salesDetailBreakdown');
  if (bd) bd.innerHTML = '';
  const pg = document.getElementById('salesDetailPager');
  if (pg) pg.textContent = '';
  document.getElementById('salesDetailBody').innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';
  document.getElementById('salesDetailModal').classList.add('open');
  const d = await api('/api/sales/sku?' + params.toString());
  if (d.error) { document.getElementById('salesDetailSummary').textContent = 'Error: ' + dtEscape(d.error); return; }
  const s = d.summary || {};
  document.getElementById('salesDetailTitle').textContent = `${sku}${s.name ? ' — ' + s.name : ''}`;
  document.getElementById('salesDetailSummary').textContent =
    `${Number(s.qty || 0).toLocaleString('en-IN')} units sold · ${inr(s.value)} · current stock ${d.stock != null ? Number(d.stock).toLocaleString('en-IN') : '—'} · ${Number(s.orders || 0)} orders`;
  salesRenderOrders(d.orders || [], 'salesDetailBody');
}

// Row click in a breakdown panel → full, paginated popup of orders matching
// that dimension value (channel / status / payment / state).
function salesFilterBy(dim, val) {
  if (!['channel', 'status', 'payment', 'state'].includes(dim)) return;
  salesModalOpen({ [dim]: val }, `${val} — orders`);
}

// A professional KPI card. With `filter`, it becomes clickable and filters the
// recent-orders table to that subset.
// The Sales page has only ever counted the orders Vinculum syncs in. The
// wholesale ones are typed by hand on the Bunai B2B page, and the client's
// question is the obvious one: what did we sell altogether? So the total is
// stated once at the top, and each half keeps its own section below it.
//
// The date window and the cancelled-orders rule are the same on both sides, so
// the two numbers being added really are comparable. Net mode is the exception
// and says so: returns come from the marketplaces, and a B2B return is a credit note
// that nobody has entered anywhere.
function salesCombinedBand(d) {
  const online = Number(d && d.totals && d.totals.revenue) || 0;
  const b2b = Number(d && d.b2b && d.b2b.revenue) || 0;
  const total = online + b2b;
  if (!total) return '';
  const pct = (n) => (total ? Math.round(n / total * 100) : 0);

  const half = (label, value, share, note) => `
    <div style="flex:1 1 180px;min-width:150px">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:6px">${label}</div>
      <div style="font-size:18px;font-weight:800;line-height:1">${value}</div>
      <div style="font-size:11.5px;color:var(--faint);margin-top:5px">${share}% of total${note ? ' \u00b7 ' + note : ''}</div>
    </div>`;

  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:18px 20px">
    <div style="display:flex;gap:26px;flex-wrap:wrap;align-items:flex-start">
      <div style="flex:1 1 220px;min-width:190px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:7px">Total sales</div>
        <div style="font-size:29px;font-weight:800;letter-spacing:-.02em;line-height:1;color:#16a34a">${inr(total)}</div>
        <div style="font-size:11.5px;color:var(--faint);margin-top:6px">online + wholesale, this window</div>
      </div>
      ${half('Online', inr(online), pct(online), d && d.net ? 'net of returns' : '')}
      ${half('Bunai B2B', inr(b2b), pct(b2b), `${Number((d && d.b2b && d.b2b.liveOrders) || 0).toLocaleString('en-IN')} orders`)}
    </div>
  </div>`;
}

// The wholesale section: what was sold, what has actually been collected, and
// who still owes. Outstanding is the figure worth looking at here - a B2B order
// is delivered long before it is paid for.
function salesB2BSection(b) {
  const head = (text, sub) => `<div style="display:flex;align-items:baseline;gap:10px;margin:0 2px 10px;flex-wrap:wrap">
      <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground)">${text}</div>
      ${sub ? `<div style="font-size:12px;color:var(--faint)">${sub}</div>` : ''}
    </div>`;

  if (!b || !b.orders) {
    return head('Bunai B2B', 'wholesale orders, entered on the Bunai B2B page')
      + `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;
           padding:18px 20px;font-size:13px;color:var(--faint)">
           No wholesale orders in this window.</div>`;
  }

  const collected = Number(b.revenue) ? Math.round(Number(b.received) / Number(b.revenue) * 100) : 0;
  const tiles = `<div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));margin-bottom:12px">`
    + salesKpi('B2B sales', inr(b.revenue), `${Number(b.liveOrders || 0).toLocaleString('en-IN')} orders \u00b7 ${Number(b.units || 0).toLocaleString('en-IN')} pieces`, 'good')
    + salesKpi('Received', inr(b.received), collected + '% of B2B sales')
    + salesKpi('Outstanding', inr(b.outstanding), 'still to come in', Number(b.outstanding) > 0 ? 'warn' : null)
    + `</div>`;

  const parties = (b.parties || []).length ? `<div class="table-container">
      <table>
        <thead><tr><th>Party</th><th style="text-align:right">Orders</th>
          <th style="text-align:right">Sales</th><th style="text-align:right">Outstanding</th></tr></thead>
        <tbody>${b.parties.map(p => `<tr>
          <td><b>${dtEscape(p.party_name || '\u2014')}</b></td>
          <td style="text-align:right;font-size:13px">${Number(p.n || 0).toLocaleString('en-IN')}</td>
          <td style="text-align:right;font-size:13px">${inr(p.revenue)}</td>
          <td style="text-align:right;font-size:13px;color:${Number(p.outstanding) > 0 ? '#b45309' : 'var(--faint)'}">
            ${Number(p.outstanding) > 0 ? inr(p.outstanding) : 'settled'}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>` : '';

  return head('Bunai B2B', 'wholesale orders, entered on the Bunai B2B page') + tiles + parties;
}

function salesKpi(label, value, sub, tone, filter) {
  const col = tone === 'good' ? '#16a34a' : tone === 'warn' ? '#dc2626' : 'var(--foreground)';
  const attr = filter ? ` class="sales-kpi" data-filter="${filter}" onclick="salesFilter('${filter}',this)"` : '';
  return `<div${attr} style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px 18px">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:9px">${label}</div>
    <div style="font-size:25px;font-weight:800;letter-spacing:-.02em;line-height:1;color:${col}">${value}</div>
    ${sub ? `<div style="font-size:12px;color:var(--faint);margin-top:6px">${sub}</div>` : ''}
  </div>`;
}

// Daily-revenue bar chart — inline HTML bars, no chart library, theme-aware.
// Every bar is clickable (opens that day's orders) and shows a hover tooltip
// with the exact date, revenue and order count. Left axis carries value marks.
function salesTrendChart(daily) {
  if (!daily || !daily.length) return '';
  // Totals/avg/peak cover the WHOLE selected range so they agree with the
  // Revenue card; only the bars are capped, purely for readability.
  const total = daily.reduce((s, d) => s + (Number(d.revenue) || 0), 0);
  const avg = Math.round(total / daily.length);
  const peak = daily.reduce((a, b) => (Number(b.revenue) || 0) > (Number(a.revenue) || 0) ? b : a, daily[0]);
  const data = daily.length > 92 ? daily.slice(-92) : daily;
  const max = Math.max(1, ...data.map(d => Number(d.revenue) || 0));
  const fmtD = s => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  const ymd = s => salesYmd(new Date(s));   // local YYYY-MM-DD for the day drilldown
  // Compact rupee for the axis marks: ₹1.9L / ₹95k / ₹40.
  const short = v => { v = Number(v) || 0; return v >= 1e5 ? '₹' + (v / 1e5).toFixed(v >= 1e6 ? 0 : 1).replace(/\.0$/, '') + 'L' : v >= 1e3 ? '₹' + Math.round(v / 1e3) + 'k' : '₹' + Math.round(v); };
  const peakYmd = ymd(peak.d);

  // Bars — each clickable (opens that day) and hover-tooltipped; peak highlighted.
  const bars = data.map(d => {
    const rev = Number(d.revenue) || 0;
    const h = rev > 0 ? Math.max(2, rev / max * 100) : 0;
    const isPeak = ymd(d.d) === peakYmd && rev > 0;
    return `<div class="sales-bar" data-d="${ymd(d.d)}" data-lbl="${fmtD(d.d)}" data-rev="${rev}" data-n="${d.n}"
        onmouseenter="salesBarTip(event,this)" onmousemove="salesBarTip(event,this)" onmouseleave="salesBarTipHide()"
        onclick="salesDayDetail(this.dataset.d)"
        style="flex:1;min-width:0;display:flex;align-items:flex-end;height:100%;cursor:pointer">
      <div style="width:100%;height:${h}%;background:${isPeak ? '#4338ca' : '#6366f1'};border-radius:2px 2px 0 0"></div>
    </div>`;
  }).join('');

  // Horizontal gridlines + left-axis value marks at 100/75/50/25 %.
  const marks = [1, .75, .5, .25].map(f => `
    <div style="position:absolute;left:0;right:0;bottom:${(f * 100).toFixed(2)}%;border-top:1px dashed var(--border);opacity:.7"></div>
    <div style="position:absolute;left:-46px;bottom:calc(${(f * 100).toFixed(2)}% - 6px);width:42px;text-align:right;font-size:9px;color:var(--faint)">${short(max * f)}</div>`).join('');

  // ~6 evenly spaced date labels along the bottom.
  const step = Math.max(1, Math.round(data.length / 6));
  const labels = data.map((d, i) =>
    (i % step === 0 || i === data.length - 1)
      ? `<span style="flex:1;text-align:center;font-size:9.5px;color:var(--faint);white-space:nowrap">${fmtD(d.d)}</span>`
      : '<span style="flex:1"></span>').join('');

  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px 18px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px;flex-wrap:wrap;gap:6px">
      <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground)">Daily revenue</div>
      <div style="font-size:11.5px;color:var(--muted-foreground)">Total <b>${inr(total)}</b> · avg <b>${inr(avg)}</b>/day · peak <b>${inr(peak.revenue)}</b> (${fmtD(peak.d)})</div>
    </div>
    <div style="padding-left:46px">
      <div style="position:relative;height:150px;border-bottom:1px solid var(--border)">
        ${marks}
        <div style="display:flex;align-items:flex-end;gap:2px;height:100%;position:relative;z-index:1">${bars}</div>
        <div id="salesChartTip" style="position:absolute;top:2px;display:none;pointer-events:none;z-index:5;background:#1e1b4b;color:#fff;padding:6px 9px;border-radius:8px;font-size:11px;line-height:1.35;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.28)"></div>
      </div>
      <div style="display:flex;gap:2px;margin-top:5px">${labels}</div>
    </div>
    <div style="font-size:10.5px;color:var(--faint);margin-top:9px;padding-left:46px">💡 Hover a bar for the day's figures · click a bar to see that day's orders</div>
  </div>`;
}

// Hover tooltip for a chart bar — filled from the bar's data-* and positioned
// over its centre (clamped inside the plot).
function salesBarTip(e, el) {
  const tip = document.getElementById('salesChartTip');
  if (!tip) return;
  const d = el.dataset;
  tip.innerHTML = `<div style="font-weight:700;margin-bottom:1px">${dtEscape(d.lbl)}</div>
    <div style="font-size:12.5px;font-weight:600">₹${Number(d.rev).toLocaleString('en-IN')}</div>
    <div style="color:#c7d2fe">${d.n} order${d.n === '1' ? '' : 's'}</div>
    <div style="color:#a5b4fc;font-size:9.5px;margin-top:2px">click for orders →</div>`;
  tip.style.display = 'block';
  const plot = tip.parentElement.getBoundingClientRect();
  const bar = el.getBoundingClientRect();
  let left = bar.left - plot.left + bar.width / 2;
  const tw = tip.offsetWidth;
  left = Math.max(tw / 2, Math.min(plot.width - tw / 2, left));
  tip.style.left = left + 'px';
  tip.style.transform = 'translateX(-50%)';
}
function salesBarTipHide() { const t = document.getElementById('salesChartTip'); if (t) t.style.display = 'none'; }

// Clicking a bar → popup listing that single day's orders (uses the paginated
// /sales/orders endpoint scoped to that one date).
async function salesDayDetail(ymd) {
  if (!ymd) return;
  const [Y, M, D] = ymd.split('-').map(Number);
  const title = new Date(Y, M - 1, D).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  document.getElementById('salesDetailTitle').textContent = title + ' — orders';
  document.getElementById('salesDetailSummary').textContent = 'Loading…';
  document.getElementById('salesDetailBody').innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';
  document.getElementById('salesDetailModal').classList.add('open');
  const d = await api('/api/sales/orders?from=' + ymd + '&to=' + ymd + '&page=1');
  if (d.error) { document.getElementById('salesDetailSummary').textContent = 'Error: ' + dtEscape(d.error); return; }
  const list = d.orders || [];
  const total = list.reduce((s, o) => s + Number(o.order_amount || 0), 0);
  const note = (d.pages > 1) ? ` · first ${list.length} shown` : '';
  document.getElementById('salesDetailSummary').textContent =
    `${Number(d.total || list.length).toLocaleString('en-IN')} orders · ${inr(Math.round(total))}${note}`;
  salesRenderOrders(list, 'salesDetailBody');
}

// Top products sold, by units, with a value column and a mini bar.
function salesTopSkus(rows) {
  if (!rows || !rows.length) return '';
  const max = Math.max(1, ...rows.map(r => Number(r.qty) || 0));
  const body = rows.map((r, i) => `<tr class="sales-row" style="cursor:pointer" data-sku="${dtEscape(r.sku)}" onclick="salesSkuDetail(this.dataset.sku)">
    <td style="color:var(--faint)">${i + 1}</td>
    <td style="font-family:var(--font-mono);font-size:11.5px;white-space:nowrap">${dtEscape(r.sku)}</td>
    <td>${dtEscape(r.sku_name || '')}</td>
    <td style="width:120px"><div style="background:var(--border);border-radius:5px;height:7px"><div style="width:${Math.round((Number(r.qty) || 0) / max * 100)}%;height:100%;background:#6366f1;border-radius:5px"></div></div></td>
    <td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600">${Number(r.qty).toLocaleString('en-IN')}</td>
    <td style="text-align:right;font-variant-numeric:tabular-nums;color:var(--muted-foreground)">${inr(r.value)}</td>
  </tr>`).join('');
  return `<div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground);margin:0 2px 8px">Top products sold</div>
    <div class="table-container"><table>
      <thead><tr><th style="width:24px">#</th><th>SKU</th><th>Product</th><th>Units</th><th style="text-align:right">Qty</th><th style="text-align:right">Value</th></tr></thead>
      <tbody>${body}</tbody></table></div>`;
}

// Date-range controls for the Sales page.
function salesYmd(dt) { const p = n => String(n).padStart(2, '0'); return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate()); }
function salesSetRange(days) {
  const to = new Date(), from = new Date(to.getTime() - days * 86400000);
  document.getElementById('salesFrom').value = salesYmd(from);
  document.getElementById('salesTo').value = salesYmd(to);
}
// salesPreset / salesCustom / returnsPreset / returnsCustom used to back the old
// <select> and the two bare date boxes. The picker replaced all four; see drpInit.

async function loadSales() {
  // The picker fills the hidden range inputs on first build, so this has to run
  // before they are read. Initialising here rather than on boot keeps it to the
  // pages that actually have one.
  if (!DRP.sales) drpInit('sales', loadSales);
  const rangeSel = document.getElementById('salesRange');
  const fromI = document.getElementById('salesFrom'), toI = document.getElementById('salesTo');

  const tilesEl = document.getElementById('salesTiles');
  const trendEl = document.getElementById('salesTrend');
  const breakdownEl = document.getElementById('salesBreakdown');
  const topEl = document.getElementById('salesTopSkus');
  const body = document.getElementById('salesRecentBody');
  const spanEl = document.getElementById('salesSpan');
  tilesEl.innerHTML = ''; trendEl.innerHTML = ''; breakdownEl.innerHTML = ''; topEl.innerHTML = '';
  const combinedEl = document.getElementById('salesCombined');
  const b2bEl = document.getElementById('salesB2B');
  if (combinedEl) combinedEl.innerHTML = '';
  if (b2bEl) b2bEl.innerHTML = '';
  body.innerHTML = '<tr><td colspan="7" class="empty">Loading…</td></tr>';

  const params = new URLSearchParams();
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  const netSel = document.getElementById('salesNet');
  if (netSel && netSel.value === '1') params.set('net', '1');
  const d = await api('/api/sales' + (params.toString() ? '?' + params : ''));
  if (d.notConfigured) {
    salesNotice('busy', 'No orders synced on this server yet — run the daily sync to populate this page.');
    body.innerHTML = `<tr><td colspan="7" class="empty">No orders synced yet.</td></tr>`;
    return;
  }
  if (d.error) { body.innerHTML = `<tr><td colspan="7" class="empty">Could not load sales — ${dtEscape(d.error)}</td></tr>`; return; }

  const t = d.totals || {};
  const cancelPct = t.orders ? Math.round(t.cancelled / t.orders * 100) : 0;
  const ret = d.returns || {};
  // The returns tile is shown in both modes on purpose: in net mode it explains
  // what came off, and in gross mode it warns that it has not.
  const retPct = Number(t.revenue) ? Math.round(Number(ret.amount) / (Number(t.revenue) + (d.net ? Number(ret.amount) : 0)) * 100) : 0;
  tilesEl.innerHTML =
    salesKpi(d.net ? 'Net revenue' : 'Revenue', inr(t.revenue),
      d.net ? 'returns taken off' : 'returns still included', 'good', 'live') +
    salesKpi('Orders', Number(t.orders || 0).toLocaleString('en-IN'), `${Number(t.live_orders || 0).toLocaleString('en-IN')} live`, null, 'all') +
    salesKpi(d.net ? 'Net units' : 'Units sold', Number(t.units || 0).toLocaleString('en-IN'), null, null, 'live') +
    salesKpi(d.net ? 'Avg net order' : 'Avg order', inr(t.aov), null, null, 'live') +
    salesKpi('Returned', inr(ret.amount), `${Number(ret.orders || 0).toLocaleString('en-IN')} orders · ${retPct}% of gross`, 'warn') +
    salesKpi('Cancelled', Number(t.cancelled || 0).toLocaleString('en-IN'), cancelPct + '% of orders', 'warn', 'cancelled');

  // Returns whose order is not on file belong to no window, so they are in
  // neither figure. Saying so is the difference between a number that can be
  // reconciled and one that cannot. It sits under the tiles rather than in the
  // notice bar, which the sync freshness line owns and would overwrite.
  const noteEl = document.getElementById('salesReturnsNote');
  if (noteEl) {
    const unl = (ret.unlinked && ret.unlinked.orders)
      ? `${Number(ret.unlinked.orders).toLocaleString('en-IN')} returns worth ${inr(ret.unlinked.amount)} match no order on file, so they are in neither figure.`
      : '';
    const how = d.net
      ? 'Net takes each return off the order it came from, so it lands in the window that order was placed in.'
      : 'Revenue here still includes orders that were later returned — switch to net to take them off.';
    noteEl.innerHTML = dtEscape(how) + (unl ? ' ' + dtEscape(unl) : '');
    noteEl.style.display = '';
  }

  trendEl.innerHTML = salesTrendChart(d.daily);

  breakdownEl.innerHTML =
    salesPanel('By channel', (d.byChannel || []).map(c => ({ label: c.channel, n: c.n, sub: inr(c.revenue) })), 'channel') +
    salesPanel('By status', (d.byStatus || []).map(s => ({ label: s.status, n: s.n })), 'status') +
    salesPanel('Payment', (d.byPayment || []).map(p => ({ label: p.payment, n: p.n, sub: inr(p.revenue) })), 'payment') +
    salesPanel('Top ship-to states', (d.topStates || []).map(s => ({ label: s.state, n: s.n, sub: inr(s.revenue) })), 'state');

  if (combinedEl) combinedEl.innerHTML = salesCombinedBand(d);
  if (b2bEl) b2bEl.innerHTML = salesB2BSection(d.b2b);
  topEl.innerHTML = salesTopSkus(d.topSkus);

  // Echo the chosen filter range so the side text matches what was picked; fall
  // back to the data's actual span only when no explicit range is set.
  const fmtD = ts => ts ? new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '?';
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) {
    spanEl.textContent = `${fmtD(fromI.value)} → ${fmtD(toI.value)}`;
  } else if (d.span) {
    spanEl.textContent = `${fmtD(d.span.first_order)} → ${fmtD(d.span.last_order)}`;
  }
  if (d.lastSync && d.lastSync.started_at) {
    const mins = Math.round((Date.now() - new Date(d.lastSync.started_at).getTime()) / 60000);
    const ago = mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} hr ago` : `${Math.round(mins / 1440)} days ago`;
    // Two different numbers, and they used to be one. "Pulled" is what the run
    // actually brought back — new orders plus ones whose status moved — and on
    // a quiet run that is genuinely 1. It is NOT orders_seen, which counts the
    // whole ten-day window the sync re-reads every time and so sat at 626 next
    // to a card reading 67. "Today" is the figure anyone actually wants.
    //
    // orders_new is null for runs that predate the column, and for the old Vin
    // eRetail side; in that case the segment is left out rather than shown as 0.
    const bits = [`Live from Unicommerce`, `last synced ${ago}`];
    const pulled = d.lastSync.orders_new;
    if (pulled !== null && pulled !== undefined) {
      bits.push(`${Number(pulled).toLocaleString('en-IN')} pulled`);
    }
    bits.push(`${Number(d.today?.orders || 0).toLocaleString('en-IN')} orders today`);
    salesNotice('ok', bits.join(' · '));
  } else {
    salesNotice('busy', 'Orders loaded. Set up the daily order sync to keep this live.');
  }

  window._salesRecent = d.recent || [];
  loadSalesOrders(1);   // paginated full list for the chosen range
}

let _salesOrderSearchTimer = null;
function salesOrderSearchDebounced() {
  clearTimeout(_salesOrderSearchTimer);
  _salesOrderSearchTimer = setTimeout(() => loadSalesOrders(1), 300);
}

// The full, paginated + searchable orders list for the selected range.
async function loadSalesOrders(page) {
  const rangeSel = document.getElementById('salesRange');
  const fromI = document.getElementById('salesFrom'), toI = document.getElementById('salesTo');
  const q = (document.getElementById('salesOrderSearch') || {}).value || '';
  const params = new URLSearchParams({ page: String(page || 1) });
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  if (q.trim()) params.set('q', q.trim());

  const body = document.getElementById('salesRecentBody');
  body.innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';
  const d = await api('/api/sales/orders?' + params.toString());
  if (d.error) { body.innerHTML = `<tr><td colspan="9" class="empty">Could not load orders — ${dtEscape(d.error)}</td></tr>`; return; }

  const lbl = document.getElementById('salesOrdersLabel');
  if (lbl) lbl.textContent = `Orders (${Number(d.total || 0).toLocaleString('en-IN')})`;
  salesRenderOrders(d.orders || [], 'salesRecentBody');

  const pager = document.getElementById('salesOrdersPager');
  if (pager) {
    const p = d.page || 1, pages = d.pages || 1;
    pager.innerHTML = `
      <span>Page ${p} of ${pages} · ${Number(d.total || 0).toLocaleString('en-IN')} orders</span>
      <span style="display:flex;gap:6px">
        <button class="btn btn-sm" ${p <= 1 ? 'disabled' : ''} onclick="loadSalesOrders(${p - 1})">‹ Prev</button>
        <button class="btn btn-sm" ${p >= pages ? 'disabled' : ''} onclick="loadSalesOrders(${p + 1})">Next ›</button>
      </span>`;
  }
}

// Renders an orders list into the given table body.
function salesRenderOrders(list, bodyId) {
  const body = document.getElementById(bodyId || 'salesRecentBody');
  if (!body) return;
  const statusPill = s => {
    const tone = /cancel/i.test(s) ? '#dc2626' : /deliver|shipped|complete/i.test(s) ? '#16a34a' : '#d97706';
    return `<span style="display:inline-block;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:600;color:${tone};background:${tone}1a">${dtEscape(s || '—')}</span>`;
  };
  const fmtDT = ts => ts ? new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '';
  body.innerHTML = (list || []).map(o => `<tr class="sales-row" style="cursor:pointer" data-id="${dtEscape(o.order_id)}" onclick="openOrderDetail(this.dataset.id)">
    <td style="font-family:var(--font-mono);font-size:11.5px;white-space:nowrap">${dtEscape(o.order_id)}</td>
    <td style="white-space:nowrap">${dtEscape(o.customer_name || '—')}</td>
    <td style="white-space:nowrap">${dtEscape(o.customer_phone || '')}</td>
    <td style="white-space:nowrap">${fmtDT(o.order_date)}</td>
    <td>${dtEscape(o.channel_name || '—')}</td>
    <td>${dtEscape(o.payment_method || '')}</td>
    <td>${statusPill(o.status)}</td>
    <td style="text-align:right;font-variant-numeric:tabular-nums">${inr(o.order_amount)}</td>
    <td>${dtEscape([o.ship_city, o.ship_state].filter(Boolean).join(', '))}</td>
  </tr>`).join('') || '<tr><td colspan="9" class="empty">No orders in this view.</td></tr>';
}

// Full detail for one order — every stored field plus its line items.
async function openOrderDetail(id) {
  const bodyEl = document.getElementById('orderDetailBody');
  document.getElementById('orderDetailTitle').textContent = id;
  bodyEl.innerHTML = '<div class="empty" style="padding:20px">Loading…</div>';
  document.getElementById('orderDetailModal').classList.add('open');
  const d = await api('/api/sales/order?id=' + encodeURIComponent(id));
  if (d.error || d.notFound) { bodyEl.innerHTML = '<div class="empty" style="padding:20px">Could not load this order.</div>'; return; }
  const o = d.order || {};
  document.getElementById('orderDetailTitle').textContent = `Order ${dtEscape(o.order_id)}`;
  const dt = v => v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const money = v => Number(v) ? inr(v) : '';
  const row = (label, val) => (val === null || val === undefined || val === '') ? '' :
    `<div style="display:flex;gap:10px;padding:6px 0;border-bottom:1px solid var(--border)">
       <div style="flex:0 0 40%;font-size:12px;color:var(--muted-foreground)">${label}</div>
       <div style="flex:1;font-size:12.5px;word-break:break-word">${dtEscape(String(val))}</div></div>`;
  const fields = [
    ['Order date', dt(o.order_date)], ['Status', o.status], ['Channel', o.channel_name],
    ['Order type', o.order_type], ['Payment', o.payment_method],
    ['Order amount', money(o.order_amount)], ['Discount', money(o.discount_amount)],
    ['Tax', money(o.tax_amount)], ['Shipping', money(o.shipping_charges)], ['COD charge', money(o.cod_charge)],
    ['Collectible', money(o.collectible_amount)], ['Store credit', money(o.store_credit)],
    ['Voucher', o.voucher_code], ['Promo', o.promo_name],
    ['Customer', o.customer_name], ['Phone', o.customer_phone], ['Email', o.customer_email], ['GSTIN', o.customer_gstin],
    ['Ship address', o.ship_address], ['Ship city', o.ship_city], ['Ship state', o.ship_state],
    ['Pincode', o.ship_pincode], ['Country', o.ship_country],
    ['Bill name', o.bill_name], ['Bill city', o.bill_city], ['Bill state', o.bill_state],
    ['Ext order no', o.ext_order_no], ['Fulfillment', o.fulfillment_loc],
    ['Ship by', dt(o.ship_by_date)], ['Shipped', dt(o.ship_date)], ['Delivered', dt(o.delivery_date)], ['Updated', dt(o.updated_date)],
    ['On hold', Number(o.is_on_hold) ? 'Yes' : ''], ['Replacement', Number(o.is_replacement) ? 'Yes' : ''], ['Verified', Number(o.is_verified) ? 'Yes' : ''],
    ['Remarks', o.order_remarks], ['Cancel remark', o.cancel_remark],
  ];
  const items = d.items || [];
  const itemsHtml = items.length ? `
    <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground);margin:16px 0 6px">Items (${items.length})</div>
    <div class="table-container"><table>
      <thead><tr><th>SKU</th><th>Product</th><th style="text-align:right">Qty</th><th style="text-align:right">Price</th><th>Status</th></tr></thead>
      <tbody>${items.map(it => `<tr>
        <td style="font-family:var(--font-mono);font-size:11px;white-space:nowrap">${dtEscape(it.sku || '')}</td>
        <td>${dtEscape(it.sku_name || '')}</td>
        <td style="text-align:right">${Number(it.order_qty)}</td>
        <td style="text-align:right">${inr(it.unit_price)}</td>
        <td>${dtEscape(it.status || '')}</td></tr>`).join('')}</tbody>
    </table></div>` : '';
  // Every scalar field the API returned — covers all the Vin export columns and
  // then some. Collapsed by default so the curated view stays clean.
  const rawHtml = d.raw ? `<details style="margin-top:16px">
    <summary style="cursor:pointer;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground)">All fields (${Object.keys(d.raw).length})</summary>
    <div style="margin-top:8px">${Object.entries(d.raw).filter(([, v]) => v != null && v !== '' && typeof v !== 'object').map(([k, v]) => row(k, String(v))).join('')}</div>
  </details>` : '';
  bodyEl.innerHTML = `<div>${fields.map(f => row(f[0], f[1])).join('')}</div>${itemsHtml}${rawHtml}`;
}

// Shared loader for the orders popup (KPI cards + breakdown rows). Pulls the
// FULL filtered set from the server, paginated — so the count/revenue are exact
// and match the cards, instead of the old "latest 100" cached subset.
function salesModalOpen(base, title) {
  window._salesModal = { base: base || {}, title };
  document.getElementById('salesDetailTitle').textContent = title;
  document.getElementById('salesDetailModal').classList.add('open');
  salesModalLoad(1);
}
async function salesModalLoad(page) {
  const st = window._salesModal; if (!st) return;
  const params = new URLSearchParams(st.base);
  // Apply the page's chosen date range, same as the rest of the Sales view.
  const rangeSel = document.getElementById('salesRange');
  const fromI = document.getElementById('salesFrom'), toI = document.getElementById('salesTo');
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  params.set('page', String(page || 1));
  document.getElementById('salesDetailSummary').textContent = 'Loading…';
  document.getElementById('salesDetailBody').innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';
  const pagerEl = document.getElementById('salesDetailPager'); if (pagerEl) pagerEl.innerHTML = '';
  const d = await api('/api/sales/orders?' + params.toString());
  if (d.error) { document.getElementById('salesDetailSummary').textContent = 'Error: ' + dtEscape(d.error); return; }
  const total = Number(d.total || 0), pages = d.pages || 1, p = d.page || 1;
  const lo = total ? (p - 1) * (d.per || 100) + 1 : 0, hi = Math.min(total, (p - 1) * (d.per || 100) + (d.orders || []).length);
  document.getElementById('salesDetailSummary').textContent =
    `${total.toLocaleString('en-IN')} orders · ${inr(d.revenue || 0)}` + (pages > 1 ? ` · showing ${lo}–${hi}` : '');
  salesRenderOrders(d.orders || [], 'salesDetailBody');
  if (pagerEl && pages > 1) {
    pagerEl.innerHTML =
      `<button class="btn btn-sm" ${p <= 1 ? 'disabled' : ''} onclick="salesModalLoad(${p - 1})">‹ Prev</button>
       <span>Page ${p} / ${pages}</span>
       <button class="btn btn-sm" ${p >= pages ? 'disabled' : ''} onclick="salesModalLoad(${p + 1})">Next ›</button>`;
  }
}

// Clicking a KPI card opens the full, paginated list of matching orders.
function salesFilter(kind) {
  const titles = { all: 'All orders', live: 'Live orders (delivered + shipped)', cancelled: 'Cancelled orders' };
  const base = kind === 'live' ? { flag: 'live' } : kind === 'cancelled' ? { flag: 'cancelled' } : {};
  salesModalOpen(base, titles[kind] || 'Orders');
}

// ══════════════════════════════════════════════════════
// RETURNS — Return / RTO analytics (admin only). Reads /api/returns*, filled
// by returns-sync.js (v1/order/orderreturn). Mirrors the Sales page.
// ══════════════════════════════════════════════════════
function returnsNotice(kind, msg) {
  const el = document.getElementById('returnsNotice'); if (!el) return;
  const map = { ok: ['#059669', '#ecfdf5', '#a7f3d0'], busy: ['#b45309', '#fffbeb', '#fde68a'] };
  const [c, bg, bd] = map[kind] || map.busy;
  el.style.display = 'block'; el.style.color = c; el.style.background = bg; el.style.border = '1px solid ' + bd; el.textContent = msg;
}
function returnsSetRange(days) { const to = new Date(), from = new Date(to.getTime() - days * 86400000); document.getElementById('returnsFrom').value = salesYmd(from); document.getElementById('returnsTo').value = salesYmd(to); }


function returnsTile(label, value, sub, tone, filter) {
  const col = tone === 'warn' ? '#dc2626' : tone === 'good' ? '#16a34a' : 'var(--foreground)';
  const attr = filter ? ` class="sales-kpi" data-filter="${filter}" onclick="returnsFilter('${filter}')"` : '';
  return `<div${attr} style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px 18px">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:9px">${label}</div>
    <div style="font-size:25px;font-weight:800;letter-spacing:-.02em;line-height:1;color:${col}">${value}</div>
    ${sub ? `<div style="font-size:12px;color:var(--faint);margin-top:6px">${sub}</div>` : ''}</div>`;
}

// Daily returns bar chart — interactive: each bar hover-tips (date, count,
// value) and is clickable (opens that day's returns). Left axis marks counts.
function returnsTrendChart(daily) {
  if (!daily || !daily.length) return '';
  const totalN = daily.reduce((s, d) => s + (Number(d.n) || 0), 0);
  const totalAmt = daily.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const avg = Math.round(totalN / daily.length);
  const peak = daily.reduce((a, b) => (Number(b.n) || 0) > (Number(a.n) || 0) ? b : a, daily[0]);
  const data = daily.length > 92 ? daily.slice(-92) : daily;
  const max = Math.max(1, ...data.map(d => Number(d.n) || 0));
  const fmtD = s => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  const ymd = s => salesYmd(new Date(s));
  const peakYmd = ymd(peak.d);
  const bars = data.map(d => {
    const n = Number(d.n) || 0; const h = n > 0 ? Math.max(2, n / max * 100) : 0;
    const isPeak = ymd(d.d) === peakYmd && n > 0;
    return `<div class="returns-bar" data-d="${ymd(d.d)}" data-lbl="${fmtD(d.d)}" data-n="${n}" data-amt="${Number(d.amount) || 0}"
        onmouseenter="returnsBarTip(event,this)" onmousemove="returnsBarTip(event,this)" onmouseleave="returnsBarTipHide()"
        onclick="returnsDayDetail(this.dataset.d)"
        style="flex:1;min-width:0;display:flex;align-items:flex-end;height:100%;cursor:pointer">
      <div style="width:100%;height:${h}%;background:${isPeak ? '#9f1239' : '#e11d48'};border-radius:2px 2px 0 0"></div></div>`;
  }).join('');
  const marks = [1, .75, .5, .25].map(f => `
    <div style="position:absolute;left:0;right:0;bottom:${(f * 100).toFixed(2)}%;border-top:1px dashed var(--border);opacity:.7"></div>
    <div style="position:absolute;left:-42px;bottom:calc(${(f * 100).toFixed(2)}% - 6px);width:38px;text-align:right;font-size:9px;color:var(--faint)">${Math.round(max * f)}</div>`).join('');
  const step = Math.max(1, Math.round(data.length / 6));
  const labels = data.map((d, i) => (i % step === 0 || i === data.length - 1)
    ? `<span style="flex:1;text-align:center;font-size:9.5px;color:var(--faint);white-space:nowrap">${fmtD(d.d)}</span>` : '<span style="flex:1"></span>').join('');
  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px 18px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px;flex-wrap:wrap;gap:6px">
      <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground)">Daily returns</div>
      <div style="font-size:11.5px;color:var(--muted-foreground)">Total <b>${totalN}</b> · <b>${inr(totalAmt)}</b> · avg <b>${avg}</b>/day · peak <b>${peak.n}</b> (${fmtD(peak.d)})</div>
    </div>
    <div style="padding-left:42px">
      <div style="position:relative;height:130px;border-bottom:1px solid var(--border)">
        ${marks}
        <div style="display:flex;align-items:flex-end;gap:2px;height:100%;position:relative;z-index:1">${bars}</div>
        <div id="returnsChartTip" style="position:absolute;top:2px;display:none;pointer-events:none;z-index:5;background:#4c0519;color:#fff;padding:6px 9px;border-radius:8px;font-size:11px;line-height:1.35;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.28)"></div>
      </div>
      <div style="display:flex;gap:2px;margin-top:5px">${labels}</div>
    </div>
    <div style="font-size:10.5px;color:var(--faint);margin-top:9px;padding-left:42px">💡 Hover a bar for the day's figures · click a bar to see that day's returns</div>
  </div>`;
}
function returnsBarTip(e, el) {
  const tip = document.getElementById('returnsChartTip'); if (!tip) return;
  const d = el.dataset;
  tip.innerHTML = `<div style="font-weight:700;margin-bottom:1px">${dtEscape(d.lbl)}</div>
    <div style="font-size:12.5px;font-weight:600">${d.n} return${d.n === '1' ? '' : 's'}</div>
    <div style="color:#fecdd3">₹${Number(d.amt).toLocaleString('en-IN')}</div>
    <div style="color:#fda4af;font-size:9.5px;margin-top:2px">click for returns →</div>`;
  tip.style.display = 'block';
  const plot = tip.parentElement.getBoundingClientRect();
  const bar = el.getBoundingClientRect();
  let left = bar.left - plot.left + bar.width / 2;
  const tw = tip.offsetWidth;
  left = Math.max(tw / 2, Math.min(plot.width - tw / 2, left));
  tip.style.left = left + 'px';
  tip.style.transform = 'translateX(-50%)';
}
function returnsBarTipHide() { const t = document.getElementById('returnsChartTip'); if (t) t.style.display = 'none'; }
async function returnsDayDetail(ymd) {
  if (!ymd) return;
  const [Y, M, D] = ymd.split('-').map(Number);
  const title = new Date(Y, M - 1, D).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  returnsModalOpen({ from: ymd, to: ymd }, title + ' — returns');
}

// Breakdown panel; rows clickable when `dim` is a list filter (type / status).
function returnsPanel(title, rows, dim) {
  const max = Math.max(1, ...rows.map(r => r.n));
  const body = rows.map(r => {
    const click = dim ? ` class="sales-row" style="cursor:pointer" data-val="${dtEscape(r.label)}" onclick="returnsFilterBy('${dim}', this.dataset.val)"` : '';
    return `<div${click} style="display:flex;align-items:center;gap:8px;margin:4px 0;padding:3px 5px;border-radius:7px">
      <div style="flex:0 0 46%;font-size:12.5px;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${dtEscape(r.label)}">${dtEscape(r.label)}</div>
      <div style="flex:1;background:var(--border);border-radius:6px;height:8px;overflow:hidden"><div style="width:${Math.round(r.n / max * 100)}%;height:100%;background:#e11d48"></div></div>
      <div style="flex:0 0 auto;font-size:12px;color:var(--muted-foreground);font-variant-numeric:tabular-nums">${r.n}${r.sub ? ' · ' + r.sub : ''}</div>
    </div>`;
  }).join('');
  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px">
    <div style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground);margin-bottom:8px">${title}</div>
    ${body || '<div class="empty">—</div>'}</div>`;
}
// Breakdown row → popup of matching returns (type / status / channel).
function returnsFilterBy(dim, val) {
  returnsModalOpen({ [dim]: val }, `${val} — returns`);
}
// KPI card → popup of that subset.
function returnsFilter(kind) {
  const titles = { all: 'All returns', rto: 'RTO — courier returns', delivered: 'Delivered returns — customer' };
  const base = kind === 'rto' ? { type: 'RTO' } : kind === 'delivered' ? { type: 'Delivered Return' } : {};
  returnsModalOpen(base, titles[kind] || 'Returns');
}
// Shared loader for the returns popup — pulls the full filtered set, paginated,
// so counts match the cards. `base` may carry from/to (day drill-down) or a
// dimension filter; the page's date range fills in when no from/to is given.
function returnsModalOpen(base, title) {
  window._returnsModal = { base: base || {}, title };
  document.getElementById('returnsModalTitle').textContent = title;
  document.getElementById('returnsListModal').classList.add('open');
  returnsModalLoad(1);
}
async function returnsModalLoad(page) {
  const st = window._returnsModal; if (!st) return;
  const params = new URLSearchParams(st.base);
  if (!params.has('from')) {
    const rangeSel = document.getElementById('returnsRange');
    const fromI = document.getElementById('returnsFrom'), toI = document.getElementById('returnsTo');
    if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  }
  params.set('page', String(page || 1));
  document.getElementById('returnsModalSummary').textContent = 'Loading…';
  document.getElementById('returnsModalBody').innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';
  const pagerEl = document.getElementById('returnsModalPager'); if (pagerEl) pagerEl.innerHTML = '';
  const d = await api('/api/returns/list?' + params.toString());
  if (d.error) { document.getElementById('returnsModalSummary').textContent = 'Error: ' + dtEscape(d.error); return; }
  const total = Number(d.total || 0), pages = d.pages || 1, p = d.page || 1;
  const lo = total ? (p - 1) * (d.per || 100) + 1 : 0, hi = Math.min(total, (p - 1) * (d.per || 100) + (d.returns || []).length);
  document.getElementById('returnsModalSummary').textContent =
    `${total.toLocaleString('en-IN')} returns · ${inr(d.amount || 0)}` + (pages > 1 ? ` · showing ${lo}–${hi}` : '');
  returnsRenderList(d.returns || [], 'returnsModalBody');
  if (pagerEl && pages > 1) {
    pagerEl.innerHTML =
      `<button class="btn btn-sm" ${p <= 1 ? 'disabled' : ''} onclick="returnsModalLoad(${p - 1})">‹ Prev</button>
       <span>Page ${p} / ${pages}</span>
       <button class="btn btn-sm" ${p >= pages ? 'disabled' : ''} onclick="returnsModalLoad(${p + 1})">Next ›</button>`;
  }
}

function returnsTopSkus(rows) {
  if (!rows || !rows.length) return '';
  const max = Math.max(1, ...rows.map(r => Number(r.qty) || 0));
  const body = rows.map((r, i) => `<tr>
    <td style="color:var(--faint)">${i + 1}</td>
    <td style="font-family:var(--font-mono);font-size:11.5px;white-space:nowrap">${dtEscape(r.sku)}</td>
    <td>${dtEscape(r.sku_name || '')}</td>
    <td style="width:120px"><div style="background:var(--border);border-radius:5px;height:7px"><div style="width:${Math.round((Number(r.qty) || 0) / max * 100)}%;height:100%;background:#e11d48;border-radius:5px"></div></div></td>
    <td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600">${Number(r.qty).toLocaleString('en-IN')}</td>
  </tr>`).join('');
  return `<div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground);margin:0 2px 8px">Most returned products</div>
    <div class="table-container"><table><thead><tr><th style="width:24px">#</th><th>SKU</th><th>Product</th><th>Returned</th><th style="text-align:right">Qty</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

async function loadReturns() {
  if (!DRP.returns) drpInit('returns', loadReturns);
  const rangeSel = document.getElementById('returnsRange');
  const fromI = document.getElementById('returnsFrom'), toI = document.getElementById('returnsTo');
  const tiles = document.getElementById('returnsTiles'), trend = document.getElementById('returnsTrend'),
    bd = document.getElementById('returnsBreakdown'), top = document.getElementById('returnsTopSkus'),
    span = document.getElementById('returnsSpan');
  tiles.innerHTML = ''; trend.innerHTML = ''; bd.innerHTML = ''; top.innerHTML = '';
  const params = new URLSearchParams();
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  const d = await api('/api/returns' + (params.toString() ? '?' + params : ''));
  if (d.notConfigured) { returnsNotice('busy', 'No returns synced on this server yet — run the Vin returns sync.'); document.getElementById('returnsBody').innerHTML = '<tr><td colspan="9" class="empty">No returns synced yet.</td></tr>'; return; }
  if (d.error) { document.getElementById('returnsBody').innerHTML = `<tr><td colspan="9" class="empty">Could not load returns — ${dtEscape(d.error)}</td></tr>`; return; }
  const t = d.totals || {};
  tiles.innerHTML =
    returnsTile('Returns', Number(t.returns || 0).toLocaleString('en-IN'), 'RTO + delivered', null, 'all') +
    returnsTile('Return value', inr(t.amount), null, 'warn', 'all') +
    returnsTile('Units returned', Number(t.units || 0).toLocaleString('en-IN'), null, null, 'all') +
    returnsTile('RTO', Number(t.rto || 0).toLocaleString('en-IN'), 'courier returns', null, 'rto') +
    returnsTile('Delivered returns', Number(t.delivered || 0).toLocaleString('en-IN'), 'customer returns', null, 'delivered');
  trend.innerHTML = returnsTrendChart(d.daily);
  bd.innerHTML =
    returnsPanel('By type', (d.byType || []).map(x => ({ label: x.type, n: x.n, sub: inr(x.amount) })), 'type') +
    returnsPanel('By status', (d.byStatus || []).map(x => ({ label: x.status, n: x.n })), 'status') +
    returnsPanel('Top return reasons', (d.byReason || []).map(x => ({ label: x.reason, n: x.n })), null) +
    returnsPanel('By channel', (d.byChannel || []).map(x => ({ label: x.channel, n: x.n, sub: inr(x.amount) })), null);
  top.innerHTML = returnsTopSkus(d.topSkus);
  const fmtD = ts => ts ? new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '?';
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) span.textContent = `${fmtD(fromI.value)} → ${fmtD(toI.value)}`;
  else if (d.span) span.textContent = `${fmtD(d.span.first_return)} → ${fmtD(d.span.last_return)}`;
  if (d.lastSync && d.lastSync.started_at) {
    const mins = Math.round((Date.now() - new Date(d.lastSync.started_at).getTime()) / 60000);
    const ago = mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} hr ago` : `${Math.round(mins / 1440)} days ago`;
    returnsNotice('ok', `Live from Unicommerce · last synced ${ago} · ${Number(d.lastSync.returns_seen || 0).toLocaleString('en-IN')} returns pulled`);
  } else returnsNotice('busy', 'Returns loaded. Set up the daily returns sync to keep this live.');
  loadReturnsList(1);
}

async function loadReturnsList(page) {
  const rangeSel = document.getElementById('returnsRange');
  const fromI = document.getElementById('returnsFrom'), toI = document.getElementById('returnsTo');
  const q = (document.getElementById('returnsSearch') || {}).value || '';
  const params = new URLSearchParams({ page: String(page || 1) });
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  if (q.trim()) params.set('q', q.trim());
  if (Object.keys(RET_F).length) params.set('f', JSON.stringify(RET_F));
  if (RET_SORT) params.set('sort', RET_SORT);
  returnsDrawHead();
  const body = document.getElementById('returnsBody');
  body.innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';
  // Only the newest request may draw: a slow one answering after a filter was
  // changed would otherwise put the old list back on screen.
  const seq = ++_retListSeq;
  const d = await api('/api/returns/list?' + params.toString());
  if (seq !== _retListSeq) return;
  if (d.error) { body.innerHTML = `<tr><td colspan="9" class="empty">Could not load returns — ${dtEscape(d.error)}</td></tr>`; return; }
  document.getElementById('returnsListLabel').textContent = `Returns (${Number(d.total || 0).toLocaleString('en-IN')})`;
  returnsRenderList(d.returns || []);
  const pager = document.getElementById('returnsPager');
  const p = d.page || 1, pages = d.pages || 1;
  pager.innerHTML = `<span>Page ${p} of ${pages} · ${Number(d.total || 0).toLocaleString('en-IN')} returns · ${inr(d.amount || 0)}</span>
    <span style="display:flex;gap:6px">
      <button class="btn btn-sm" ${p <= 1 ? 'disabled' : ''} onclick="loadReturnsList(${p - 1})">‹ Prev</button>
      <button class="btn btn-sm" ${p >= pages ? 'disabled' : ''} onclick="loadReturnsList(${p + 1})">Next ›</button></span>`;
}
// ── Column filters, as in SCOT: a ▾ on every heading, applied by the server ──
// [key, label, type, right-aligned]
const RET_COLS = [
  ['return_no', 'Return', 'text'], ['return_type', 'Type', 'list'], ['order', 'Order', 'text'],
  ['return_date', 'Date', 'date'], ['channel', 'Channel', 'list'], ['customer', 'Customer', 'text'],
  ['city', 'City', 'list'], ['status', 'Status', 'list'], ['amount', 'Amount', 'range', 1],
];
let RET_F = {}, RET_SORT = '', RET_POP = null, _retListSeq = 0;

function returnsDrawHead() {
  const head = document.getElementById('returnsHead');
  if (head) head.innerHTML = '<tr>' + RET_COLS.map(([key, label, , right]) => {
    const on = RET_F[key] !== undefined;
    const arrow = RET_SORT === key ? ' ↑' : RET_SORT === '-' + key ? ' ↓' : '';
    return '<th style="white-space:nowrap' + (right ? ';text-align:right' : '') + '">' + label + arrow
      + ' <button type="button" onclick="returnsFilterOpen(event,\'' + key + '\')" title="Filter / sort"'
      + ' style="border:1px solid ' + (on ? 'var(--brand-deep)' : 'transparent') + ';background:' + (on ? 'var(--brand-deep)' : 'transparent')
      + ';color:' + (on ? '#fff' : 'var(--muted-foreground)') + ';border-radius:5px;padding:0 4px;font-size:10px;cursor:pointer;line-height:16px">▾</button></th>';
  }).join('') + '</tr>';
  const n = Object.keys(RET_F).length;
  const note = document.getElementById('returnsFilterNote');
  if (note) note.innerHTML = n || RET_SORT
    ? '<b style="color:var(--brand-deep)">' + (n ? n + ' filter' + (n === 1 ? '' : 's') + ' on' : 'Sorted') + '</b> · '
      + '<a href="#" onclick="returnsClearFilters();return false" style="color:var(--brand-deep)">Clear all</a>'
    : '';
}

function returnsClearFilters() { RET_F = {}; RET_SORT = ''; returnsFilterClose(); loadReturnsList(1); }
function returnsFilterClose() {
  const pop = document.getElementById('returnsFilterPop');
  if (pop) pop.style.display = 'none';
  RET_POP = null;
}
document.addEventListener('mousedown', (e) => {
  const pop = document.getElementById('returnsFilterPop');
  if (RET_POP && pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest('#returnsHead button'))) returnsFilterClose();
});

function returnsFilterOpen(ev, key) {
  ev.stopPropagation();
  const col = RET_COLS.find(c => c[0] === key);
  if (!col) return;
  const [, label, type] = col;
  const pop = document.getElementById('returnsFilterPop');
  if (RET_POP && RET_POP.key === key && pop.style.display !== 'none') return returnsFilterClose();
  const cur = RET_F[key] || {};
  RET_POP = { key, type, sel: new Set(cur.values || []) };
  const lab = (t) => '<div style="font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin:8px 0 4px">' + t + '</div>';
  const words = type === 'range' ? ['Smallest first', 'Largest first'] : type === 'date' ? ['Oldest first', 'Newest first'] : ['Sort A → Z', 'Sort Z → A'];
  const sb = (dir, w) => '<button type="button" class="btn btn-outline" style="padding:4px 10px;font-size:12px;'
    + (RET_SORT === dir + key ? 'background:var(--brand-tint);border-color:var(--brand-deep)' : '') + '" onclick="returnsSortBy(\'' + dir + key + '\')">' + w + '</button>';
  let h = '<div style="font-weight:700;margin-bottom:4px">' + dtEscape(label) + '</div>'
    + '<div style="display:flex;gap:6px;margin:6px 0 4px">' + sb('', words[0]) + sb('-', words[1]) + '</div>';
  if (type === 'text') {
    h += lab('Contains') + '<input type="text" id="rfText" value="' + dtEscape(cur.text || '') + '" placeholder="Type to match" style="width:100%"'
      + ' onkeydown="if(event.key===\'Enter\')returnsFilterApply()"/>';
  } else if (type === 'list') {
    h += lab('Filter by values') + '<input type="text" id="rfSearch" placeholder="Search" style="width:100%" oninput="returnsFilterValuesDebounced()"/>'
      + '<div style="display:flex;justify-content:space-between;font-size:12px;margin:6px 0">'
      + '<a href="#" onclick="returnsFilterAll(true);return false" style="color:var(--brand-deep)">Select all shown</a>'
      + '<a href="#" onclick="returnsFilterAll(false);return false" style="color:var(--brand-deep)">Clear</a></div>'
      + '<div id="rfList" style="max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px 6px">Loading…</div>';
  } else if (type === 'range') {
    h += lab('Between (₹)') + '<div style="display:flex;gap:6px"><input type="number" id="rfMin" placeholder="Min" value="' + (cur.min != null ? cur.min : '') + '" style="width:100%"/>'
      + '<input type="number" id="rfMax" placeholder="Max" value="' + (cur.max != null ? cur.max : '') + '" style="width:100%"/></div>';
  } else if (type === 'date') {
    h += lab('From') + '<input type="date" id="rfFrom" value="' + dtEscape(cur.from || '') + '" style="width:100%"/>'
      + lab('To') + '<input type="date" id="rfTo" value="' + dtEscape(cur.to || '') + '" style="width:100%"/>';
  }
  h += '<div style="display:flex;justify-content:space-between;margin-top:12px">'
    + '<button type="button" class="btn btn-outline" style="padding:5px 12px;font-size:12.5px" onclick="returnsFilterClear()">Clear</button>'
    + '<button type="button" class="btn btn-primary" style="padding:5px 14px;font-size:12.5px" onclick="returnsFilterApply()">Apply</button></div>';
  pop.innerHTML = h;
  const r = ev.currentTarget.getBoundingClientRect();
  pop.style.display = 'block';
  pop.style.top = Math.min(window.innerHeight - 20 - pop.offsetHeight, r.bottom + 6) + 'px';
  pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.left - 120)) + 'px';
  if (type === 'list') returnsFilterValues();
  const first = pop.querySelector('input[type=text],input[type=number],input[type=date]');
  if (first) first.focus();
}

let _rfTimer = null;
function returnsFilterValuesDebounced() { clearTimeout(_rfTimer); _rfTimer = setTimeout(returnsFilterValues, 250); }
// The column's values in the chosen date range, with how many returns each.
async function returnsFilterValues() {
  const P = RET_POP;
  if (!P || P.type !== 'list') return;
  const params = new URLSearchParams({ col: P.key, q: ((document.getElementById('rfSearch') || {}).value || '').trim() });
  const rangeSel = document.getElementById('returnsRange');
  const fromI = document.getElementById('returnsFrom'), toI = document.getElementById('returnsTo');
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  let rows = [];
  try { rows = await api('/api/returns/values?' + params.toString()); } catch (_) { /* leave the list empty */ }
  if (RET_POP !== P) return;
  rows = Array.isArray(rows) ? rows : [];
  P.shown = rows.map(r => r.v);
  const extra = [...P.sel].filter(v => !P.shown.includes(v)).map(v => ({ v, n: null }));
  document.getElementById('rfList').innerHTML = [...extra, ...rows].map(r =>
    '<label style="display:flex;gap:8px;align-items:center;font-weight:400;text-transform:none;letter-spacing:0;margin:3px 0;cursor:pointer">'
    + '<input type="checkbox" value="' + dtEscape(r.v) + '"' + (P.sel.has(r.v) ? ' checked' : '') + ' onchange="returnsFilterTick(this)" style="width:15px;height:15px;flex:none"/>'
    + '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + dtEscape(r.v || '(blank)') + '</span>'
    + (r.n != null ? '<span style="font-size:11px;color:var(--faint)">' + Number(r.n).toLocaleString('en-IN') + '</span>' : '') + '</label>').join('')
    || '<div style="color:var(--faint);font-size:12px;padding:4px">Nothing matches.</div>';
}
function returnsFilterTick(cb) { if (!RET_POP) return; cb.checked ? RET_POP.sel.add(cb.value) : RET_POP.sel.delete(cb.value); }
function returnsFilterAll(on) {
  if (!RET_POP) return;
  if (on) (RET_POP.shown || []).forEach(v => RET_POP.sel.add(v)); else RET_POP.sel.clear();
  document.querySelectorAll('#rfList input[type=checkbox]').forEach(cb => { cb.checked = RET_POP.sel.has(cb.value); });
}
function returnsSortBy(s) { RET_SORT = RET_SORT === s ? '' : s; returnsFilterClose(); loadReturnsList(1); }
function returnsFilterClear() {
  if (!RET_POP) return;
  delete RET_F[RET_POP.key];
  returnsFilterClose();
  loadReturnsList(1);
}
function returnsFilterApply() {
  const P = RET_POP;
  if (!P) return;
  const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
  let f;
  if (P.type === 'text') { if (v('rfText')) f = { text: v('rfText') }; }
  else if (P.type === 'list') { if (P.sel.size) f = { values: [...P.sel] }; }
  else if (P.type === 'range') {
    const min = v('rfMin'), max = v('rfMax');
    if (min || max) f = { min: min === '' ? null : Number(min), max: max === '' ? null : Number(max) };
  } else if (P.type === 'date') {
    const from = v('rfFrom'), to = v('rfTo');
    if (from || to) f = { from: from || null, to: to || null };
  }
  if (f) RET_F[P.key] = f; else delete RET_F[P.key];
  returnsFilterClose();
  loadReturnsList(1);
}

let _returnsTimer = null;
function returnsSearchDebounced() { clearTimeout(_returnsTimer); _returnsTimer = setTimeout(() => loadReturnsList(1), 300); }

function returnsRenderList(list, bodyId) {
  const body = document.getElementById(bodyId || 'returnsBody');
  if (!body) return;
  const pill = s => { const t = /closed/i.test(s) ? '#16a34a' : '#d97706'; return `<span style="display:inline-block;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:600;color:${t};background:${t}1a">${dtEscape(s || '—')}</span>`; };
  const typeb = ty => { const t = /rto/i.test(ty) ? '#dc2626' : '#7c3aed'; return `<span style="display:inline-block;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:600;color:${t};background:${t}14">${dtEscape(ty || '—')}</span>`; };
  const fmtDT = ts => ts ? new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '';
  body.innerHTML = (list || []).map(o => `<tr class="sales-row" style="cursor:pointer" data-id="${dtEscape(o.return_no)}" onclick="openReturnDetail(this.dataset.id)">
    <td style="font-family:var(--font-mono);font-size:11.5px;white-space:nowrap">${dtEscape(o.return_no)}</td>
    <td>${typeb(o.return_type)}</td>
    <td style="font-family:var(--font-mono);font-size:11px;white-space:nowrap">${dtEscape(o.eretail_order_no || '—')}</td>
    <td style="white-space:nowrap">${fmtDT(o.return_date)}</td>
    <td>${dtEscape(o.channel_name || '—')}</td>
    <td style="white-space:nowrap">${dtEscape(o.customer_name || '—')}</td>
    <td>${dtEscape([o.customer_city, o.customer_state].filter(Boolean).join(', '))}</td>
    <td>${pill(o.status)}</td>
    <td style="text-align:right;font-variant-numeric:tabular-nums">${inr(o.return_amount)}</td>
  </tr>`).join('') || '<tr><td colspan="9" class="empty">No returns in this view.</td></tr>';
}

async function openReturnDetail(id) {
  const bodyEl = document.getElementById('returnDetailBody');
  document.getElementById('returnDetailTitle').textContent = id;
  bodyEl.innerHTML = '<div class="empty" style="padding:20px">Loading…</div>';
  document.getElementById('returnDetailModal').classList.add('open');
  const d = await api('/api/returns/detail?id=' + encodeURIComponent(id));
  if (d.error || d.notFound) { bodyEl.innerHTML = '<div class="empty" style="padding:20px">Could not load this return.</div>'; return; }
  const o = d.ret || {};
  document.getElementById('returnDetailTitle').textContent = `Return ${dtEscape(o.return_no)}`;
  const dt = v => v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const money = v => Number(v) ? inr(v) : '';
  const row = (l, val) => (val === null || val === undefined || val === '') ? '' :
    `<div style="display:flex;gap:10px;padding:6px 0;border-bottom:1px solid var(--border)"><div style="flex:0 0 40%;font-size:12px;color:var(--muted-foreground)">${l}</div><div style="flex:1;font-size:12.5px;word-break:break-word">${dtEscape(String(val))}</div></div>`;
  const fields = [
    ['Type', o.return_type], ['Status', o.status], ['Return date', dt(o.return_date)], ['Confirmed', dt(o.return_confirmdate)], ['Closed', dt(o.return_closedate)],
    ['Return amount', money(o.return_amount)], ['Order no', o.eretail_order_no], ['Order type', o.order_type], ['Channel', o.channel_name],
    ['Return location', o.return_location_name], ['Invoice', o.invoice_no], ['Delivery', o.delivery_no], ['Tracking', o.tracking_no], ['Return tracking', o.return_tracking_no],
    ['Refund status', o.refund_status], ['Refund date', dt(o.refund_date)], ['Credit note', o.credit_note_no],
    ['Customer', o.customer_name], ['Phone', o.customer_phone], ['Email', o.customer_email], ['Address', o.customer_address], ['City', o.customer_city], ['State', o.customer_state], ['Pincode', o.customer_pincode],
    ['Remarks', o.remarks], ['Refund remarks', o.refund_remarks], ['Ext return no', o.ext_return_no], ['Ext invoice', o.ext_invoice_no],
  ];
  const items = d.items || [];
  const itemsHtml = items.length ? `<div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground);margin:16px 0 6px">Items (${items.length})</div>
    <div class="table-container"><table><thead><tr><th>SKU</th><th>Product</th><th style="text-align:right">Ret qty</th><th style="text-align:right">Price</th><th>Reason</th></tr></thead>
    <tbody>${items.map(it => `<tr><td style="font-family:var(--font-mono);font-size:11px;white-space:nowrap">${dtEscape(it.sku || '')}</td><td>${dtEscape(it.sku_name || '')}</td><td style="text-align:right">${Number(it.return_qty)}</td><td style="text-align:right">${inr(it.unit_price)}</td><td>${dtEscape(it.return_reason || '')}</td></tr>`).join('')}</tbody></table></div>` : '';
  const rawHtml = d.raw ? `<details style="margin-top:16px"><summary style="cursor:pointer;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground)">All fields (${Object.keys(d.raw).length})</summary><div style="margin-top:8px">${Object.entries(d.raw).filter(([, v]) => v != null && v !== '' && typeof v !== 'object').map(([k, v]) => row(k, String(v))).join('')}</div></details>` : '';
  bodyEl.innerHTML = `<div>${fields.map(f => row(f[0], f[1])).join('')}</div>${itemsHtml}${rawHtml}`;
}

async function api(url,method='GET',body=null) {
  const token = localStorage.getItem('authToken');
  const opts={method, headers:{'Content-Type':'application/json'}, credentials:'include'};
  if (token) opts.headers['Authorization'] = 'Bearer ' + token;
  if (body) opts.body=JSON.stringify(body);
  const r=await fetch(url,opts);
  if (r.status===401) {
    localStorage.removeItem('authToken');
    window.location.replace(loginUrl());
    return {};
  }
  try {
    const data = await r.json();
    return data;
  } catch(e) {
    console.error('API error:', url, r.status, e);
    return { error: `HTTP ${r.status}` };
  }
}

function closeModal(id) { dismissModal(document.getElementById(id)); }

// Single exit path for every dialog, so ×, Esc and Cancel all behave alike.
function dismissModal(ov) {
  if (!ov) return;
  ov.classList.remove('open');
  // A password left revealed shouldn't still be readable the next time the
  // dialog opens — put any toggled field back to masked on the way out.
  ov.querySelectorAll('input[type="text"][data-pw-toggle]').forEach(inp => {
    inp.type = 'password';
    const b = inp.parentNode.querySelector('.pw-toggle');
    if (b) { b.classList.remove('is-on'); b.setAttribute('aria-pressed','false'); b.setAttribute('aria-label','Show password'); }
  });
  // The offer letter's live preview holds a PDF in memory behind a blob URL.
  // Released here, so ×, Esc and Cancel all let go of it.
  if (ov.id === 'hrmOfferModal') hrmOfferRelease();
  // uiConfirm/uiPrompt are a Promise waiting on this dialog: × and Esc close
  // it exactly like Cancel, through this one exit path, so they must settle
  // that Promise too (as "cancelled"), or the caller would hang forever.
  if (ov.id === 'uiConfirmModal' && _uiModalResolve) { const r = _uiModalResolve; _uiModalResolve = null; r(false); }
}

// ══════════════════════════════════════════════════════
// uiConfirm / uiPrompt / uiAlert — the app's own styled dialogs, in place of
// the browser's native confirm()/prompt()/alert() everywhere in the app.
// One shared modal (#uiConfirmModal) is reused for every call; only one can
// be open at a time, which matches how confirm()/prompt() were always used
// (one blocking question before the next step).
// ══════════════════════════════════════════════════════
let _uiModalResolve = null;
function _uiModalOpen(msg, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    _uiModalResolve = resolve;
    document.getElementById('uiConfirmMsg').textContent = msg;
    const wrap = document.getElementById('uiPromptWrap');
    const input = document.getElementById('uiPromptInput');
    wrap.style.display = opts.isPrompt ? 'block' : 'none';
    input.value = opts.defaultValue || '';
    const ok = document.getElementById('uiConfirmOkBtn');
    ok.textContent = opts.okLabel || 'OK';
    ok.className = 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary');
    document.getElementById('uiConfirmCancelBtn').style.display = opts.okOnly ? 'none' : '';
    document.getElementById('uiConfirmModal').classList.add('open');
    if (opts.isPrompt) setTimeout(() => { input.focus(); input.select(); }, 50);
  });
}
document.addEventListener('DOMContentLoaded', () => {
  const modal = document.getElementById('uiConfirmModal');
  if (!modal) return;
  document.getElementById('uiConfirmOkBtn').addEventListener('click', () => {
    const r = _uiModalResolve; _uiModalResolve = null;
    if (r) r(true);
    dismissModal(modal);
  });
  document.getElementById('uiConfirmCancelBtn').addEventListener('click', () => dismissModal(modal));
  document.getElementById('uiPromptInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('uiConfirmOkBtn').click();
  });
});
// A yes/no question. Resolves true for OK, false for Cancel, Esc or ×.
function uiConfirm(msg, opts) {
  opts = typeof opts === 'string' ? { okLabel: opts } : (opts || {});
  return _uiModalOpen(msg, { okLabel: opts.okLabel || 'Delete', danger: opts.danger !== false }).then(ok => !!ok);
}
// One line of text, with an optional starting value. Resolves the typed
// text for OK, or null for Cancel, Esc or × (never '' for "answered blank").
function uiPrompt(msg, defaultValue) {
  return _uiModalOpen(msg, { isPrompt: true, defaultValue, okLabel: 'OK', danger: false })
    .then(ok => ok ? document.getElementById('uiPromptInput').value : null);
}
// A one-way notice the user must act on (nothing to confirm) - the styled
// dialog's OK-only shape, not the toast, because the caller needs to know
// the user has actually seen and dismissed it before moving on.
function uiAlert(msg, opts) {
  return _uiModalOpen(msg, { okLabel: (opts && opts.okLabel) || 'OK', okOnly: true, danger: false }).then(() => {});
}

// Modals close only via Cancel/Close/Esc — not by clicking outside, so a stray
// click can't wipe out a half-filled form.
// document.querySelectorAll('.modal-overlay').forEach(m=>{
//   m.addEventListener('click',e=>{ if(e.target===m) m.classList.remove('open'); });
// });

// ══════════════════════════════════════════════════════
// DIALOG AFFORDANCES — close button, Esc, password reveal
// Injected at runtime instead of hand-added to all 21 dialogs, so the markup
// stays clean and any dialog added later gets the same behaviour for free.
// ══════════════════════════════════════════════════════
const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const ICON_EYE = '<svg class="pw-icon-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_EYE_OFF = '<svg class="pw-icon-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

function initModalCloseButtons() {
  document.querySelectorAll('.modal-overlay').forEach(ov => {
    const modal = ov.querySelector('.modal');
    if (!modal || modal.querySelector('.modal-close')) return;
    const bar = document.createElement('div');
    bar.className = 'modal-close-bar';
    const btn = document.createElement('button');
    btn.type = 'button';                    // not "submit" — some sit inside forms
    btn.className = 'modal-close';
    btn.setAttribute('aria-label', 'Close');
    btn.innerHTML = ICON_X;
    btn.addEventListener('click', () => dismissModal(ov));
    bar.appendChild(btn);
    modal.prepend(bar);
  });
}

function initPasswordToggles(root) {
  (root || document).querySelectorAll('input[type="password"]').forEach(inp => {
    if (inp.dataset.pwToggle) return;       // already wired
    inp.dataset.pwToggle = '1';
    const wrap = document.createElement('div');
    wrap.className = 'pw-wrap';
    inp.parentNode.insertBefore(wrap, inp); // wrap in place — the input node itself
    wrap.appendChild(inp);                  // is kept, so getElementById still works
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-toggle';
    btn.setAttribute('aria-label', 'Show password');
    btn.setAttribute('aria-pressed', 'false');
    btn.innerHTML = ICON_EYE + ICON_EYE_OFF;
    btn.addEventListener('click', ev => {
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.classList.toggle('is-on', show);
      btn.setAttribute('aria-pressed', String(show));
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      // Mouse click hands focus back to the field with the caret at the end.
      // Keyboard activation reports detail === 0 — there focus stays on the
      // button, else Tab users get thrown out the moment they press it.
      if (ev.detail !== 0) {
        const end = inp.value.length;
        inp.focus();
        try { inp.setSelectionRange(end, end); } catch (_) {}
      }
    });
    wrap.appendChild(btn);
  });
}

// Esc closes the top-most open dialog; with none open it closes the mobile drawer.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const open = document.querySelectorAll('.modal-overlay.open');
  if (open.length) { dismissModal(open[open.length - 1]); return; }
  const sb = document.getElementById('sidebar');
  if (sb && sb.classList.contains('open')) closeSidebar();
});

async function logout() {
  await fetch('/api/logout',{method:'POST', credentials:'include'});
  localStorage.removeItem('authToken');
  window.location.replace('/');
}

// ── Sidebar pin ────────────────────────────────────────
// The rail opens on hover, which is fine for a glance and tiring for an hour's
// work. Pinning keeps it open; the choice is this browser's alone, so it lives
// in localStorage rather than on the account.
function toggleSidebarPin(){
  const bar = document.getElementById('sidebar');
  if (!bar) return;
  const pinned = bar.classList.toggle('pinned');
  const btn = document.getElementById('sidebarPin');
  if (btn) {
    btn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    btn.title = pinned ? 'Unpin the menu' : 'Keep the menu open';
  }
  // Storage can be blocked outright in a private window; the pin still works
  // for this visit, it just will not be remembered.
  try { localStorage.setItem('sidebarPinned', pinned ? '1' : '0'); } catch (e) {}
}

// The class is set before paint by the snippet in app.html; this only catches
// the button up with it.
(function () {
  const apply = () => {
    const bar = document.getElementById('sidebar');
    const btn = document.getElementById('sidebarPin');
    if (!bar || !btn) return;
    const pinned = bar.classList.contains('pinned');
    btn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    btn.title = pinned ? 'Unpin the menu' : 'Keep the menu open';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
})();

// `ms` because not every message is the same size: a tick confirmation is read
// in a glance, an explanation of why the sheet did nothing is not.
function showToast(msg,type='success',ms=3000) {
  const t=document.createElement('div');
  const bg=type==='error'?'#dc2626':'var(--foreground)';
  t.style.cssText=`position:fixed;bottom:24px;right:24px;max-width:min(420px,calc(100vw - 48px));background:${bg};color:#fff;padding:12px 20px;border-radius:10px;font-size:13px;font-weight:500;line-height:1.5;z-index:9999;box-shadow:0 4px 20px rgba(0,0,0,.2);animation:fadeIn .3s ease`;
  t.textContent=msg;
  document.body.appendChild(t);
  setTimeout(()=>t.remove(),ms);
}

// ══════════════════════════════════════════════════════
// ── DATE FORMAT HELPER ──────────────────────────────
// Converts YYYY-MM-DD → DD-MM-YYYY for display only
function fmtDate(d) {
  if (!d) return '';
  const parts = d.split('-');
  if (parts.length !== 3) return d;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}
// ── SET WEEK PLAN ───────────────────────────────────
async function openSetPlanModal() {
  document.getElementById('setPlanErr').style.display = 'none';
  document.getElementById('setPlanErr').textContent = '';
  document.getElementById('planEmpSelect').innerHTML = '<option value="">Select Employee</option>';
  document.getElementById('planStartDate').value = '';
  document.getElementById('planImprovementPct').value = '';
  document.getElementById('planPctPreview').textContent = '';

  // Live preview for improvement pct
  document.getElementById('planImprovementPct').oninput = function() {
    const v = parseInt(this.value);
    const preview = document.getElementById('planPctPreview');
    if (isNaN(v)) { preview.textContent = ''; return; }
    const color = v < 0 ? '#dc2626' : '#16a34a';
    const arrow = v < 0 ? '📉' : '📈';
    preview.innerHTML = `<span style="color:${color};font-weight:600">${arrow} Next week target: ${v > 0 ? '+' : ''}${v}% improvement</span>`;
  };

  // Load department employees
  const allUsers = await api('/api/users');
  const deptUsers = ME.role === 'admin'
    ? allUsers.filter(u => u.role === 'user' || u.role === 'employee')
    : allUsers.filter(u => u.department === ME.department && u.id !== ME.id);
  deptUsers.forEach(u => {
    const opt = document.createElement('option');
    opt.value = u.id;
    opt.textContent = u.name + ' (' + u.email + ')';
    document.getElementById('planEmpSelect').appendChild(opt);
  });

  document.getElementById('setPlanModal').classList.add('open');
}

async function saveWeekPlan() {
  const empId = document.getElementById('planEmpSelect').value;
  const startDate = document.getElementById('planStartDate').value;
  const improvementPct = document.getElementById('planImprovementPct').value;
  const err = document.getElementById('setPlanErr');
  err.style.display = 'none';

  if (!empId) { err.textContent = 'Please select an employee'; err.style.display = 'block'; return; }
  if (!startDate) { err.textContent = 'Please select start date of week'; err.style.display = 'block'; return; }

  const payload = {
    employeeId: parseInt(empId),
    startDate,
    targetCount: 0,
    hodId: ME.id
  };
  if (improvementPct !== '' && !isNaN(parseInt(improvementPct))) {
    payload.improvementPct = parseInt(improvementPct);
  }

  const res = await api('/api/week-plan', 'POST', payload);

  if (res.error) { err.textContent = res.error; err.style.display = 'block'; return; }
  closeModal('setPlanModal');
  showToast('✅ Week plan saved successfully!');
}



// MIS REPORT
// ══════════════════════════════════════════════════════
let misType = 'delegation';
let misData = {};
let misFMSData = [];
let misAllData = [];

function switchMisTab(type, el) {
  misType = type;
  document.querySelectorAll('#page-mis .tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  if (type === 'fms') {
    if (misFMSData.length) renderFMSMIS(misFMSData);
    else document.getElementById('misResults').innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">Click Generate to load FMS MIS</div>`;
  } else if (type === 'all') {
    if (misAllData.length) renderAllMIS(misAllData, misFMSData);
    else document.getElementById('misResults').innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">Click Generate to load All MIS</div>`;
  } else {
    if (Object.keys(misData).length) renderMIS(misData);
  }
}

async function generateMIS() {
  const start = document.getElementById('misStart').value;
  const end   = document.getElementById('misEnd').value;
  if (!start || !end) { showToast('Please select start and end date','error'); return; }
  if (start > end) { showToast('Start date must be before end date','error'); return; }

  document.getElementById('misResults').innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">Loading…</div>`;

  if (misType === 'fms') {
    const data = await api(`/api/mis/fms?start=${start}&end=${end}`);
    if (data.error) { showToast(data.error,'error'); return; }
    misFMSData = data;
    renderFMSMIS(data);
  } else if (misType === 'all') {
    document.getElementById('misResults').innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">Loading…</div>`;
    const [data, fmsData] = await Promise.all([
      api(`/api/mis/all?start=${start}&end=${end}`),
      api(`/api/mis/fms?start=${start}&end=${end}`)
    ]);
    if (data.error) { showToast(data.error,'error'); return; }
    misAllData = data;
    misFMSData = Array.isArray(fmsData) ? fmsData : [];
    renderAllMIS(data, misFMSData);
  } else {
    const data = await api(`/api/mis?start=${start}&end=${end}`);
    if (data.error) { showToast(data.error,'error'); return; }
    misData = data;
    renderMIS(data);
  }
}

function renderMIS(data) {
  const container = document.getElementById('misResults');
  const key = misType === 'delegation' ? 'delegation' : 'checklist';
  const rows = data[key] || [];

  if (!rows.length) {
    container.innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">No data found for this date range</div>`;
    return;
  }

  const tableRows = rows.map((r,i) => {
    const score = parseFloat(r.score);
    const scoreClass = score === 0 ? 'score-zero' : score < 0 ? 'score-negative' : 'score-positive';
    const barWidth = Math.abs(score);
    const barColor = score === 0 ? 'var(--faint)' : score < 0 ? '#ef4444' : '#10b981';
    const scoreLabel = score === 0 ? '✅ Perfect' : score < 0 ? '⚠️ Needs Improvement' : '✅ Good';

    return `<tr style="cursor:pointer" onclick="openMISDetail('${r.userId||r.id}','${r.name}')" title="Click to see task details">
      <td>
        <span style="font-weight:600;color:var(--brand-deep);text-decoration:underline dotted">${r.name}</span>
      </td>
      <td style="font-weight:700">${r.total}</td>
      <td style="color:#ef4444;font-weight:600">${r.pending}</td>
      <td style="color:#10b981;font-weight:600">${r.completed}</td>
      ${misType==='delegation' ? `<td style="color:#f59e0b;font-weight:600">${r.revised||0}</td>` : ''}
      <td style="color:#dc2626;font-weight:600">${r.delayed||0}</td>
      <td>
        <div class="${scoreClass}" style="font-size:14px;font-weight:700">${score.toFixed(1)}%</div>
        <div style="font-size:10px;color:var(--faint);margin-top:1px">${scoreLabel}</div>
        <div class="mis-score-bar">
          <div class="mis-score-fill" style="width:${barWidth}%;background:${barColor}"></div>
        </div>
      </td>
    </tr>`;
  }).join('');

  container.innerHTML = `
    <div class="mis-table-wrap">
      <table>
        <thead><tr>
          <th>Name <span style="font-weight:400;color:var(--faint);font-size:10px">(click for details)</span></th>
          <th>Total</th><th>Pending</th><th>Completed</th>${misType==='delegation'?'<th>Revised</th>':''}<th>Delayed</th><th>Score %</th>
        </tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
    </div>
    <div style="font-size:12px;color:var(--faint);margin-top:10px;padding:0 4px">
      * Score: 0% = All completed | Negative = Pending/delayed tasks reduce score
    </div>`;
}

// Open MIS detail modal for a user
async function openMISDetail(userId, userName) {
  const key = misType === 'delegation' ? 'delegation' : 'checklist';
  // Find row by userId
  const row = (misData[key] || []).find(r => String(r.userId||r.id) === String(userId));
  if (!row) { showToast('Data not found, please Generate again', 'error'); return; }

  const start = document.getElementById('misStart').value;
  const end   = document.getElementById('misEnd').value;

  const data = await api(`/api/mis/detail?userId=${userId}&type=${misType}&start=${start}&end=${end}`);

  const score = parseFloat(row.score);
  const scoreColor = score === 0 ? 'var(--muted-foreground)' : score < 0 ? '#dc2626' : '#16a34a';

  let scoreReason = '';
  if (score === 0) scoreReason = '✅ All tasks completed on time — perfect score!';
  else {
    const parts = [];
    if (parseInt(row.pending) > 0) parts.push(`${row.pending} task(s) still pending`);
    if (parseInt(row.delayed) > 0) parts.push(`${row.delayed} task(s) past due date`);
    if (parseInt(row.revised) > 0) parts.push(`${row.revised} task(s) revised/rejected`);
    scoreReason = '⚠️ Score reduced because: ' + parts.join(', ');
  }

  const taskRows = (data.tasks||[]).map(t => `
    <tr>
      <td>${t.description}</td>
      <td style="color:var(--muted-foreground);font-size:12px">${t.assigned_by_name||'—'}</td>
      <td style="white-space:nowrap;font-size:12px">${fmtDate(t.due_date)}</td>
      <td><span class="status-badge ${t.status}">${t.status==='revised'?'Revision Requested':t.status.charAt(0).toUpperCase()+t.status.slice(1)}</span></td>
      ${(t.status==='pending'||t.status==='revised') && t.due_date < new Date().toISOString().split('T')[0]
        ? `<td style="color:#dc2626;font-size:11px;font-weight:600">⏰ Overdue</td>`
        : `<td></td>`}
    </tr>`).join('');

  document.getElementById('misDetailTitle').textContent = `${row.name} — ${misType === 'delegation' ? 'Delegation' : 'Checklist'} Tasks`;
  document.getElementById('misDetailScore').innerHTML = `
    <div style="font-size:28px;font-weight:800;color:${scoreColor}">${score.toFixed(1)}%</div>
    <div style="font-size:13px;color:var(--muted-foreground);margin-top:4px">${scoreReason}</div>
    <div style="display:flex;gap:16px;margin-top:12px;font-size:13px;flex-wrap:wrap">
      <span>📋 Total: <strong>${row.total}</strong></span>
      <span style="color:#10b981">✅ Done: <strong>${row.completed}</strong></span>
      <span style="color:#ef4444">⏳ Pending: <strong>${row.pending}</strong></span>
      <span style="color:#dc2626">⏰ Delayed: <strong>${row.delayed||0}</strong></span>
      ${misType==='delegation'?`<span style="color:#f59e0b">🔄 Revised: <strong>${row.revised||0}</strong></span>`:''}
    </div>`;
  document.getElementById('misDetailBody').innerHTML = taskRows || `<tr><td colspan="5" class="empty">No tasks found</td></tr>`;
  document.getElementById('misDetailModal').classList.add('open');
}

function exportMIS() {
  if (misType === 'fms') {
    if (!misFMSData || !misFMSData.length) { showToast('Generate FMS report first','error'); return; }
    const rows = [];
    misFMSData.forEach(fms => {
      rows.push([fms.fmsName, 'Total', fms.total, fms.pending, fms.done]);
      (fms.steps||[]).forEach(s => rows.push([fms.fmsName, s.stepName, s.total, s.pending, s.done]));
    });
    const csv = ['FMS Name,Step,Total,Pending,Done', ...rows.map(r=>r.join(','))].join('\n');
    const a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,'+encodeURIComponent(csv);
    a.download = `FMS_MIS_${document.getElementById('misStart').value}_to_${document.getElementById('misEnd').value}.csv`;
    a.click();
    showToast('CSV exported!');
    return;
  }
  if (misType === 'all') {
    const lines = ['Type,Name,Total,Pending,Completed,Revised,Delayed,Score%'];
    ['delegation','checklist'].forEach(type => {
      (misData[type]||[]).forEach(r => lines.push(`${type},${r.name},${r.total},${r.pending},${r.completed},${r.revised||0},${r.delayed||0},${r.score}%`));
    });
    (misFMSData||[]).forEach(fms => {
      lines.push(`fms,${fms.fmsName},${fms.total},${fms.pending},${fms.done},0,0,—`);
    });
    const a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,'+encodeURIComponent(lines.join('\n'));
    a.download = `All_MIS_${document.getElementById('misStart').value}_to_${document.getElementById('misEnd').value}.csv`;
    a.click();
    showToast('CSV exported!');
    return;
  }
  if (!misData || !misData[misType]?.length) { showToast('Generate report first','error'); return; }
  const rows = misData[misType];
  const csv = ['Name,Total,Pending,Completed,Revised,Delayed,Score%',
    ...rows.map(r=>`${r.name},${r.total},${r.pending},${r.completed},${r.revised},${r.delayed},${r.score}%`)
  ].join('\n');
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,'+encodeURIComponent(csv);
  a.download = `MIS_${misType}_${document.getElementById('misStart').value}_to_${document.getElementById('misEnd').value}.csv`;
  a.click();
  showToast('CSV exported!');
}

function renderFMSMIS(data) {
  const container = document.getElementById('misResults');
  if (!data || !data.length) {
    container.innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">No FMS data found</div>`;
    return;
  }
  const sections = data.map(fms => {
    const hasError = fms.error;
    const fmsScore = parseFloat(fms.score)||0;
    const fmsScoreClass = fmsScore === 0 ? 'score-zero' : fmsScore < 0 ? 'score-negative' : 'score-positive';
    const stepRows = (fms.steps||[]).map(s => {
      const score = parseFloat(s.score)||0;
      const scoreClass = score === 0 ? 'score-zero' : score < 0 ? 'score-negative' : 'score-positive';
      const barWidth = Math.min(Math.abs(score), 100);
      const barColor = score === 0 ? 'var(--faint)' : score < 0 ? '#ef4444' : '#10b981';
      return `
      <tr>
        <td style="padding-left:24px;color:var(--muted-foreground);font-size:12px">Step ${s.stepOrder}: ${s.stepName}</td>
        <td style="font-size:12px;color:var(--muted-foreground)">${s.doers}</td>
        <td style="font-weight:600;color:var(--brand-deep)">${s.total}</td>
        <td style="color:#ef4444;font-weight:600">${s.pending}</td>
        <td style="color:#10b981;font-weight:600">${s.done}</td>
        <td style="color:#f59e0b;font-weight:600">${s.delayed||0}</td>
        <td>
          ${s.total > 0 ? `
          <div style="height:6px;background:var(--border);border-radius:3px;overflow:hidden;width:80px">
            <div style="height:100%;background:#10b981;border-radius:3px;width:${Math.round((s.done/s.total)*100)}%"></div>
          </div>
          <div style="font-size:11px;color:var(--muted-foreground);margin-top:2px">${Math.round((s.done/s.total)*100)}% done</div>` : '—'}
        </td>
        <td>
          ${s.total > 0 ? `
          <div class="${scoreClass}" style="font-size:13px;font-weight:700">${score.toFixed(1)}%</div>
          <div style="height:4px;background:var(--border);border-radius:2px;overflow:hidden;width:70px;margin-top:2px">
            <div style="height:100%;background:${barColor};border-radius:2px;width:${barWidth}%"></div>
          </div>` : '—'}
        </td>
      </tr>`;
    }).join('');

    return `
      <div class="mis-table-wrap" style="margin-bottom:16px">
        <div style="background:var(--muted);padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">
          <div style="font-size:14px;font-weight:700;color:var(--foreground)">📊 ${fms.fmsName}</div>
          <div style="display:flex;gap:16px;font-size:13px;align-items:center">
            <span>Total: <strong style="color:var(--brand-deep)">${fms.total}</strong></span>
            <span>Pending: <strong style="color:#ef4444">${fms.pending}</strong></span>
            <span>Done: <strong style="color:#10b981">${fms.done}</strong></span>
            <span>Delayed: <strong style="color:#f59e0b">${fms.delayed||0}</strong></span>
            <span>Score: <strong class="${fmsScoreClass}">${fmsScore.toFixed(1)}%</strong></span>
            ${hasError ? `<span style="color:#dc2626;font-size:11px">⚠️ ${fms.error}</span>` : ''}
          </div>
        </div>
        <table>
          <thead><tr><th>Step</th><th>Doer(s)</th><th>Total</th><th>Pending</th><th>Done</th><th>Delayed</th><th>Progress</th><th>Score</th></tr></thead>
          <tbody>${stepRows || `<tr><td colspan="8" class="empty">No step data</td></tr>`}</tbody>
        </table>
      </div>`;
  }).join('');

  container.innerHTML = sections + `
    <div style="font-size:12px;color:var(--faint);margin-top:10px;padding:0 4px">
      * Score: 0% = All done on time | Negative = Pending/delayed steps reduce score
    </div>`;
  return;
}

function renderAllMIS(data, fmsData) {
  const container = document.getElementById('misResults');
  if (!data || !data.length) {
    container.innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">No data found for this date range. Click Generate.</div>`;
    return;
  }

  const tableRows = data.map(emp => {
    const score = emp.overallScore;
    const scoreClass = score === null ? 'score-zero' : score === 0 ? 'score-zero' : score < 0 ? 'score-negative' : 'score-positive';
    const scoreDisplay = score === null ? '—' : `${score > 0 ? '+' : ''}${score.toFixed(1)}%`;
    const barColor = score === null ? 'var(--faint)' : score < 0 ? '#ef4444' : '#10b981';
    const barWidth = score === null ? 0 : Math.min(Math.abs(score), 100);
    const scoreLabel = score === null ? '—' : score === 0 ? '✅ Perfect' : score < 0 ? '⚠️ Needs Work' : '✅ Good';

    const delScore = emp.delegation.score;
    const chlScore = emp.checklist.score;
    const fmsObj = emp.fms || { total: 0, pending: 0, done: 0, delayed: 0, score: null };
    const completedAll = (emp.delegation.completed||0) + (emp.checklist.completed||0) + (fmsObj.done||0);

    // Mini breakdown badges — Delegation, Checklist, FMS sab
    const delBadge = emp.delegation.total > 0
      ? `<span style="font-size:10px;padding:1px 7px;border-radius:8px;background:${delScore<0?'#fef2f2':'#f0fdf4'};color:${delScore<0?'#dc2626':'#16a34a'};font-weight:600;border:1px solid ${delScore<0?'#fecaca':'#bbf7d0'}">Del: ${delScore>0?'+':''}${delScore.toFixed(0)}%</span>` : '';
    const chlBadge = emp.checklist.total > 0
      ? `<span style="font-size:10px;padding:1px 7px;border-radius:8px;background:${chlScore<0?'#fef2f2':'#f0fdf4'};color:${chlScore<0?'#dc2626':'#16a34a'};font-weight:600;border:1px solid ${chlScore<0?'#fecaca':'#bbf7d0'}">CL: ${chlScore>0?'+':''}${chlScore.toFixed(0)}%</span>` : '';
    const fmsBadge = (fmsObj.total > 0 && fmsObj.score !== null)
      ? `<span title="${fmsObj.delayed||0} delayed task(s)" style="font-size:10px;padding:1px 7px;border-radius:8px;background:${fmsObj.score<0?'#fef2f2':'#f0fdf4'};color:${fmsObj.score<0?'#dc2626':'#16a34a'};font-weight:600;border:1px solid ${fmsObj.score<0?'#fecaca':'#bbf7d0'}">FMS: ${fmsObj.score>0?'+':''}${fmsObj.score.toFixed(0)}%${fmsObj.delayed?` ⏱${fmsObj.delayed}`:''}</span>` : '';

    // Next Week Plan column
    let planHtml = '<span style="color:var(--faint);font-size:12px">—</span>';
    if (emp.plan) {
      const weekDate = fmtDate(emp.plan.start_date);

      let improvBadge = '<span style="font-size:11px;color:var(--faint)">No improvement goal set</span>';
      if (emp.plan.improvement_pct !== null && emp.plan.improvement_pct !== undefined) {
        const ip = emp.plan.improvement_pct;
        const ipColor = ip < 0 ? '#dc2626' : '#16a34a';
        const ipBg = ip < 0 ? '#fef2f2' : '#f0fdf4';
        const ipBorder = ip < 0 ? '#fecaca' : '#bbf7d0';
        const ipArrow = ip < 0 ? '📉' : '📈';
        improvBadge = `<span style="font-size:11px;padding:2px 8px;border-radius:8px;background:${ipBg};color:${ipColor};font-weight:700;border:1px solid ${ipBorder}">${ipArrow} ${ip > 0 ? '+' : ''}${ip}% improvement</span>`;
      }

      planHtml = `
        <div style="font-size:11px;color:var(--muted-foreground);margin-bottom:4px">📅 Week: <strong>${weekDate}</strong></div>
        <div>${improvBadge}</div>`;
    }

    return `<tr style="cursor:pointer" onclick="openAllMISDetail('${emp.userId}','${emp.name.replace(/'/g,"\\'")}')">
      <td>
        <div style="font-weight:600;color:var(--brand-deep);text-decoration:underline dotted">${emp.name}</div>
        <div style="font-size:11px;color:var(--faint);margin-top:2px">${emp.department||'—'}</div>
      </td>
      <td style="font-weight:700">${emp.totalAll}</td>
      <td style="color:#ef4444;font-weight:600">${emp.pendingAll}</td>
      <td style="color:#10b981;font-weight:600">${completedAll}</td>
      <td style="color:#f59e0b;font-weight:600">${emp.revisedAll}</td>
      <td style="color:#dc2626;font-weight:600">${emp.overdueAll}</td>
      <td>${planHtml}</td>
      <td>
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:4px">${delBadge}${chlBadge}${fmsBadge}</div>
        <div class="${scoreClass}" style="font-size:15px;font-weight:800">${scoreDisplay}</div>
        <div style="font-size:10px;color:var(--faint)">${scoreLabel}</div>
        <div class="mis-score-bar" style="margin-top:3px">
          <div class="mis-score-fill" style="width:${barWidth}%;background:${barColor}"></div>
        </div>
      </td>
    </tr>`;
  }).join('');

  container.innerHTML = `
    <div class="mis-table-wrap" style="overflow-x:auto">
      <table style="min-width:900px">
        <thead><tr>
          <th>Employee <span style="font-weight:400;color:var(--faint);font-size:10px">(click for breakdown)</span></th>
          <th>Total</th><th>Pending</th><th>Completed</th><th>Revised</th><th>Delayed</th>
          <th>📅 Next Week Plan</th><th>Overall Score</th>
        </tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
    </div>
    <div style="font-size:12px;color:var(--faint);margin-top:10px;padding:0 4px">
      * Score combines Delegation + Checklist + FMS. Click employee name to see full breakdown.
    </div>`;

  // Append FMS section if data exists
  if (fmsData && fmsData.length) {
    const fmsRows = fmsData.map(f => {
      const pct = f.total > 0 ? Math.round((f.done/f.total)*100) : 0;
      const barColor = pct >= 80 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444';
      return `<tr>
        <td style="font-weight:600;color:var(--foreground)">${f.fmsName}</td>
        <td style="font-weight:700">${f.total}</td>
        <td style="color:#ef4444;font-weight:600">${f.pending}</td>
        <td style="color:#10b981;font-weight:600">${f.done}</td>
        <td>
          <div style="font-size:13px;font-weight:700;color:${barColor}">${pct}%</div>
          <div style="height:5px;border-radius:3px;background:var(--border);margin-top:3px;overflow:hidden">
            <div style="height:100%;width:${pct}%;background:${barColor};border-radius:3px"></div>
          </div>
        </td>
      </tr>`;
    }).join('');

    container.innerHTML += `
      <div style="margin-top:18px">
        <div style="font-size:13px;font-weight:700;color:var(--foreground);margin-bottom:8px">📊 FMS Overview</div>
        <div class="mis-table-wrap">
          <table>
            <thead><tr>
              <th>FMS Name</th><th>Total</th><th>Pending</th><th>Done</th><th>Completion %</th>
            </tr></thead>
            <tbody>${fmsRows}</tbody>
          </table>
        </div>
      </div>`;
  }
}

// Open All MIS detail modal for employee
async function openAllMISDetail(userId, userName) {
  const emp = (misAllData || []).find(e => String(e.userId) === String(userId));
  if (!emp) { showToast('Generate report first', 'error'); return; }

  const start = document.getElementById('misStart').value;
  const end   = document.getElementById('misEnd').value;

  // Fetch task details for both types
  const [delDetail, chlDetail] = await Promise.all([
    emp.delegation.total > 0 ? api(`/api/mis/detail?userId=${userId}&type=delegation&start=${start}&end=${end}`) : Promise.resolve({ tasks: [] }),
    emp.checklist.total > 0  ? api(`/api/mis/detail?userId=${userId}&type=checklist&start=${start}&end=${end}`)  : Promise.resolve({ tasks: [] })
  ]);

  const today = new Date().toISOString().split('T')[0];

  const makeTaskRows = (tasks, showRevised) => tasks.map(t => `
    <tr>
      <td style="font-size:12px">${t.description}</td>
      <td style="color:var(--muted-foreground);font-size:11px;white-space:nowrap">${fmtDate(t.due_date)}</td>
      <td><span class="status-badge ${t.status}">${t.status === 'revised' ? 'Revision' : t.status.charAt(0).toUpperCase()+t.status.slice(1)}</span></td>
      <td>${(t.status==='pending'||t.status==='revised') && t.due_date < today ? '<span style="font-size:10px;color:#dc2626;font-weight:600">⏰ Overdue</span>' : ''}</td>
    </tr>`).join('') || `<tr><td colspan="4" class="empty" style="font-size:12px">No tasks</td></tr>`;

  const score = emp.overallScore;
  const scoreColor = score === null ? 'var(--muted-foreground)' : score < 0 ? '#dc2626' : '#16a34a';

  document.getElementById('misDetailTitle').textContent = `${userName} — All Tasks`;
  const fms = emp.fms || { total: 0, pending: 0, done: 0, score: null };
  const completedTotal = (emp.delegation.completed||0) + (emp.checklist.completed||0) + (fms.done||0);
  document.getElementById('misDetailScore').innerHTML = `
    <div style="font-size:28px;font-weight:800;color:${scoreColor}">${score !== null ? (score>0?'+':'')+ score.toFixed(1)+'%' : '—'}</div>
    <div style="display:flex;gap:16px;margin-top:10px;font-size:13px;flex-wrap:wrap">
      <span>📋 Total: <strong>${emp.totalAll}</strong></span>
      <span style="color:#10b981">✅ Done: <strong>${completedTotal}</strong></span>
      <span style="color:#ef4444">⏳ Pending: <strong>${emp.pendingAll}</strong></span>
      <span style="color:#dc2626">⏰ Delayed: <strong>${emp.overdueAll}</strong></span>
      <span style="color:#f59e0b">🔄 Revised: <strong>${emp.revisedAll}</strong></span>
    </div>

    ${emp.delegation.total > 0 ? `
    <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
      <div style="font-size:13px;font-weight:700;color:#1d4ed8;margin-bottom:8px">📋 Delegation (${emp.delegation.total} tasks) — Score: ${emp.delegation.score > 0 ? '+' : ''}${emp.delegation.score.toFixed(1)}%</div>
      <div style="overflow-x:auto">
        <table style="font-size:12px">
          <thead><tr><th>Task</th><th>Date</th><th>Status</th><th></th></tr></thead>
          <tbody>${makeTaskRows(delDetail.tasks || [], true)}</tbody>
        </table>
      </div>
    </div>` : ''}

    ${emp.checklist.total > 0 ? `
    <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
      <div style="font-size:13px;font-weight:700;color:#16a34a;margin-bottom:8px">✅ Checklist (${emp.checklist.total} tasks) — Score: ${emp.checklist.score > 0 ? '+' : ''}${emp.checklist.score.toFixed(1)}%</div>
      <div style="overflow-x:auto">
        <table style="font-size:12px">
          <thead><tr><th>Task</th><th>Date</th><th>Status</th><th></th></tr></thead>
          <tbody>${makeTaskRows(chlDetail.tasks || [], false)}</tbody>
        </table>
      </div>
    </div>` : ''}

    ${fms.total > 0 ? `
    <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
      <div style="font-size:13px;font-weight:700;color:#7c3aed;margin-bottom:8px">📊 FMS (${fms.total} entries) — Score: ${fms.score !== null ? (fms.score>0?'+':'')+fms.score.toFixed(1) : 0}%</div>
      <div style="display:flex;gap:14px;font-size:12px;flex-wrap:wrap;padding:8px 10px;background:#faf5ff;border-radius:8px">
        <span>Total entries: <strong>${fms.total}</strong></span>
        <span style="color:#10b981">Done: <strong>${fms.done}</strong></span>
        <span style="color:#ef4444">Pending: <strong>${fms.pending}</strong></span>
        <span style="color:#f59e0b">Delayed: <strong>${fms.delayed||0}</strong></span>
        <span style="color:var(--muted-foreground)">Completion: <strong>${Math.round((fms.done/fms.total)*100)}%</strong></span>
      </div>
    </div>` : ''}`;

  // Reuse existing misDetailBody (blank it since we put everything in score div)
  document.getElementById('misDetailBody').innerHTML = '';
  document.getElementById('misDetailModal').classList.add('open');
}

// Set default MIS dates (current week)
function setDefaultMISDates() {
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - today.getDay() + 1);
  document.getElementById('misStart').value = monday.toISOString().split('T')[0];
  document.getElementById('misEnd').value = today.toISOString().split('T')[0];
}

// ══════════════════════════════════════════════════════
// FMS ADMIN
// ══════════════════════════════════════════════════════
let fmsData = { fmsName:'', sheetName:'', sheetId:'', headerRow:1, totalSteps:1 };
let fmsSteps = [];
let fmsDeleteMode = false;
let fmsDupMode = false;
let fmsAllSheets = [];
let fmsActiveId = null;
let fmsActiveStep = 0;
let fmsAllUsers = [];
let fmsSheetHeaders = [];

async function loadFMSAdmin() {
  const usersRes = await api('/api/users');
  fmsAllUsers = Array.isArray(usersRes) ? usersRes : [];
  const sheets = await api('/api/fms');
  fmsAllSheets = sheets;

  const tabsEl = document.getElementById('fmsListTabs');
  const emptyEl = document.getElementById('fmsEmpty');
  const detailEl = document.getElementById('fmsDetailView');

  if (!sheets.length) {
    tabsEl.innerHTML = '';
    emptyEl.style.display = 'block';
    detailEl.style.display = 'none';
    return;
  }

  emptyEl.style.display = 'none';
  // ✅ Use fms_name if available, else sheet_name
  tabsEl.innerHTML = sheets.map(s => `
    <div class="fms-name-tab ${fmsActiveId===s.id?'active':''}" onclick="loadFMSDetail(${s.id})">${s.fms_name||s.sheet_name}</div>
  `).join('');

  if (!fmsActiveId && sheets.length) loadFMSDetail(sheets[0].id);
  else if (fmsActiveId) loadFMSDetail(fmsActiveId);
}

async function loadFMSDetail(id) {
  fmsActiveId = id;
  const sheet_data = fmsAllSheets.find(s=>s.id===id);
  document.querySelectorAll('.fms-name-tab').forEach(t => {
    t.classList.toggle('active', sheet_data && t.textContent.trim() === (sheet_data.fms_name||sheet_data.sheet_name));
  });

  const data = await api(`/api/fms/${id}`);
  const { sheet, steps } = data;
  document.getElementById('fmsDetailView').style.display = 'block';
  document.getElementById('fmsEmpty').style.display = 'none';

  // Sheet info bar
  document.getElementById('fmsSheetInfoText').innerHTML =
    `<strong>${sheet.sheet_name}</strong> &nbsp;·&nbsp; Sheet ID: <code style="background:var(--muted);padding:1px 6px;border-radius:4px;font-size:12px">${sheet.sheet_id}</code> &nbsp;·&nbsp; Header Row: ${sheet.header_row}`;

  // Step tabs
  const stepTabsEl = document.getElementById('fmsStepTabs');
  stepTabsEl.innerHTML = steps.map((s,i) => `
    <div class="fms-step-tab ${i===0?'active':''}" onclick="showFMSStep(${i})" id="fmsStepTab${i}">${s.step_name}</div>
  `).join('');

  fmsActiveStep = 0;
  showFMSStepData(steps, 0);
  document.getElementById('fmsDetailView').dataset.steps = JSON.stringify(steps);
  document.getElementById('fmsSyncResult').style.display = 'none';
}

function showFMSStep(idx) {
  fmsActiveStep = idx;
  document.querySelectorAll('.fms-step-tab').forEach((t,i) => t.classList.toggle('active', i===idx));
  const steps = JSON.parse(document.getElementById('fmsDetailView').dataset.steps || '[]');
  showFMSStepData(steps, idx);
}

function showFMSStepData(steps, idx) {
  const s = steps[idx];
  if (!s) return;
  const doerNames = (s.doers||[]).map(d=>d.name).join(', ') || '—';
  const extraRowsHtml = s.extraInput==='yes' ? `
    <div style="margin-top:12px">
      <div style="font-size:12px;font-weight:600;color:var(--muted-foreground);margin-bottom:6px">Extra Input Rows:</div>
      ${(s.extraRows||[]).map(r=>`<div style="font-size:13px;padding:4px 0;color:var(--foreground)">• ${r.row_label||'(unnamed)'}</div>`).join('')}
    </div>` : '';

  document.getElementById('fmsStepContent').innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.4px">Step Name</div>
        <div style="font-size:15px;font-weight:600;color:var(--foreground);margin-top:4px">${s.step_name}</div>
      </div>
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.4px">Step Doer(s)</div>
        <div style="font-size:14px;color:var(--foreground);margin-top:4px">${doerNames}</div>
      </div>
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.4px">Plan Column</div>
        <div style="font-size:14px;color:var(--foreground);margin-top:4px">${s.plan_col||'—'} <span style="color:var(--faint);font-size:12px">(Plan ${idx+1})</span></div>
      </div>
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.4px">Actual Column</div>
        <div style="font-size:14px;color:var(--foreground);margin-top:4px">${s.actual_col||'—'} <span style="color:var(--faint);font-size:12px">(Actual ${idx+1})</span></div>
      </div>
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.4px">Extra Input</div>
        <div style="font-size:14px;color:var(--foreground);margin-top:4px">${s.extra_input==='yes'?'Yes (Col: '+s.extra_col+')':'No'}</div>
      </div>
    </div>
    ${extraRowsHtml}
    <div style="display:flex;gap:8px;margin-top:16px;border-top:1px solid var(--border);padding-top:14px">
      ${idx>0?`<button class="btn btn-outline btn-sm" onclick="showFMSStep(${idx-1})">← Prev Step</button>`:''}
      ${idx<steps.length-1?`<button class="btn btn-primary btn-sm" onclick="showFMSStep(${idx+1})">Next Step →</button>`:''}
    </div>`;
}

async function deleteFMSSheet(id) {
  if (!await uiConfirm('Delete this FMS? This cannot be undone!')) return;
  await api(`/api/fms/${id}`,'DELETE');
  fmsActiveId = null;
  document.getElementById('fmsDetailView').style.display='none';
  showToast('FMS deleted!');
  loadFMSAdmin();
}

// ── Edit FMS ──
async function openEditFMS() {
  if (!fmsActiveId) return;
  const usersRes = await api('/api/users');
  fmsAllUsers = Array.isArray(usersRes) ? usersRes : [];
  const data = await api(`/api/fms/${fmsActiveId}`);
  const { sheet, steps } = data;

  document.getElementById('editFmsFmsName').value = sheet.fms_name || sheet.sheet_name;
  document.getElementById('editFmsSheetName').value = sheet.sheet_name;
  document.getElementById('editFmsSheetId').value = sheet.sheet_id;
  document.getElementById('editFmsHeaderRow').value = sheet.header_row;
  document.getElementById('fmsEditErr').style.display='none';

  fmsSteps = steps.map(s => ({
    stepName: s.step_name,
    doers: (s.doers||[]).map(d=>parseInt(d.user_id)),
    planCol: s.plan_col||'',
    actualCol: s.actual_col||'',
    extraInput: s.extra_input||'no',
    extraCol: s.extra_col||'',
    extraRows: (s.extraRows||[]).map(r=>({col_letter:r.col_letter||'', field_type:r.field_type||'text', label:r.row_label||r.label||r.col_letter||'', dropdown_options:r.dropdown_options||'', required: r.required==null?1:(r.required?1:0)})),
    showCols: s.show_cols_parsed || [],
    delayReasonCol: s.delay_reason_col||'',
    doerNameCol: s.doer_name_col||'',
    completeCol: s.complete_col||''
  }));

  fmsDeleteMode = false;
  fmsDupMode = false;
  document.getElementById('editFmsDeleteModeBtn').textContent = '🗑 Select to Delete';
  document.getElementById('fmsConfirmDeleteBtn').style.display='none';
  const dupBtn = document.getElementById('editFmsDupModeBtn');
  const dupConfBtn = document.getElementById('editFmsDupConfirmBtn');
  if (dupBtn) dupBtn.textContent = '📋 Duplicate';
  if (dupConfBtn) dupConfBtn.style.display = 'none';

  // Open modal first — show loading
  document.getElementById('fmsEditModal').classList.add('open');
  const container = document.getElementById('fmsEditStepsContainer');
  container.innerHTML = `<div style="text-align:center;padding:20px;color:var(--muted-foreground)">⏳ Loading headers...</div>`;

  // Fetch headers
  fmsSheetHeaders = [];
  try {
    const payload = { sheetId: sheet.sheet_id, sheetName: sheet.sheet_name, headerRow: sheet.header_row };
    console.log('Fetching headers:', payload);
    const hRes = await api('/api/fms/fetch-headers','POST', payload);
    console.log('Headers response:', hRes);
    fmsSheetHeaders = hRes.headers || [];
    if (fmsSheetHeaders.length) showToast(`✅ ${fmsSheetHeaders.length} headers loaded!`);
    else showToast(`⚠️ ${hRes.error || 'No headers found'}`, 'error');
  } catch(e) {
    console.error('Headers fetch error:', e);
    showToast('⚠️ Headers fetch failed','error');
  }

  // Render steps with or without headers
  container.innerHTML = '';
  fmsSteps.forEach((_,i) => appendFMSStepBox(i, 'fmsEditStepsContainer'));
  updateEditStepNav();
}

function updateEditStepNav() {
  const nav = document.getElementById('editFmsStepNav');
  if (!nav) return;
  nav.innerHTML = fmsSteps.map((s,i)=>`
    <div class="fms-step-tab active" onclick="scrollToStep(${i})" style="font-size:11px;padding:4px 10px">${s.stepName||'Step '+(i+1)}</div>
  `).join('');
}

function scrollToStep(idx) {
  const boxes = document.querySelectorAll('.fms-step-box');
  if (boxes[idx]) boxes[idx].scrollIntoView({behavior:'smooth', block:'center'});
}

async function saveEditFMS() {
  const fmsName    = document.getElementById('editFmsFmsName')?.value.trim() || document.getElementById('editFmsSheetName').value.trim();
  const sheetName  = document.getElementById('editFmsSheetName').value.trim();
  const sheetId    = document.getElementById('editFmsSheetId').value.trim();
  const headerRow  = parseInt(document.getElementById('editFmsHeaderRow').value)||1;
  const err = document.getElementById('fmsEditErr');
  err.style.display='none';

  if (!sheetName) { err.textContent='Sheet Tab Name required'; err.style.display='block'; return; }

  // ✅ Read latest values from DOM (same as saveFMS does)
  const boxes = document.querySelectorAll('#fmsEditStepsContainer .fms-step-box');
  boxes.forEach((box, i) => {
    if (!fmsSteps[i]) return;
    const nameInput = box.querySelector('input[type=text]');
    if (nameInput) fmsSteps[i].stepName = nameInput.value.trim() || `Step ${i+1}`;
    fmsSteps[i].step_order = i+1;
    // Flush dropdown_options and labels for all extraRows from DOM
    (fmsSteps[i].extraRows||[]).forEach((_, ri) => {
      const el = document.getElementById(`fmsDropOpt_${i}_${ri}`);
      if (el) fmsSteps[i].extraRows[ri].dropdown_options = el.value;
      const labelEl = document.getElementById(`fmsExtraLabel_${i}_${ri}`);
      if (labelEl) fmsSteps[i].extraRows[ri].label = labelEl.value;
    });
  });

  console.log('Saving steps count:', fmsSteps.length); // debug

  const r = await api(`/api/fms/${fmsActiveId}`,'PUT',{
    fmsName: fmsName || sheetName,
    sheetName, sheetId, headerRow,
    steps: fmsSteps.map(s=>({...s, showCols:s.showCols||[], delayReasonCol:s.delayReasonCol||'', doerNameCol:s.doerNameCol||s.doer_name_col||'', completeCol:s.completeCol||s.complete_col||'', extraRows:(s.extraRows||[]).map(r=>({...r,dropdown_options:r.dropdown_options||''}))}))
  });
  if (r.error) { err.textContent=r.error; err.style.display='block'; return; }

  closeModal('fmsEditModal');
  showToast('✅ FMS updated! Steps: ' + fmsSteps.length);
  fmsSheetHeaders = [];
  loadFMSAdmin();
}

// ── Sync Data ──
async function syncFMSData() {
  const syncBtn = document.querySelector('[onclick="syncFMSData()"]');
  if (syncBtn) { syncBtn.textContent='⏳ Syncing...'; syncBtn.disabled=true; }

  const r = await api(`/api/fms/${fmsActiveId}/sync`);

  if (syncBtn) { syncBtn.textContent='🔄 Sync Data'; syncBtn.disabled=false; }

  const syncEl = document.getElementById('fmsSyncResult');

  if (r.error) {
    syncEl.style.cssText='display:block;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:16px;margin-top:14px';
    syncEl.innerHTML=`<strong style="color:#dc2626">❌ Error:</strong> <span style="color:var(--foreground)">${r.error}</span>`;
    return;
  }

  const headerBadges = r.headers.map(h=>
    `<span style="background:#eff6ff;color:#1d4ed8;padding:3px 10px;border-radius:10px;font-size:12px;font-weight:600">${h}</span>`
  ).join(' ');

  syncEl.style.cssText='display:block;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px;margin-top:14px';
  syncEl.innerHTML=`
    <div style="font-weight:600;color:#16a34a;margin-bottom:10px;font-size:14px">✅ Sync Successful!</div>
    <div style="font-size:13px;color:var(--foreground);margin-bottom:6px">
      📊 Header Row: <strong>${r.headerRow}</strong> &nbsp;·&nbsp; Total Data Rows: <strong>${r.totalRows}</strong>
    </div>
    <div style="font-size:12px;font-weight:600;color:var(--muted-foreground);margin-bottom:6px;text-transform:uppercase;letter-spacing:.4px">
      Headers Found (${r.headers.length}):
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:${r.sample?.length?'12px':'0'}">
      ${headerBadges}
    </div>
    ${r.sample?.length ? `
    <div style="font-size:12px;font-weight:600;color:var(--muted-foreground);margin-bottom:6px;margin-top:8px;text-transform:uppercase;letter-spacing:.4px">All Data (${r.sample.length} rows):</div>
    <div style="overflow-x:auto;max-height:300px;overflow-y:auto">
      <table style="font-size:12px;border-collapse:collapse;width:100%">
        <thead><tr>${r.headers.map(h=>`<th style="padding:4px 8px;background:#e8f5e9;border:1px solid #bbf7d0;text-align:left;font-weight:600;white-space:nowrap">${h}</th>`).join('')}</tr></thead>
        <tbody>${r.sample.map(row=>`<tr>${r.headers.map((_,ci)=>`<td style="padding:4px 8px;border:1px solid var(--border);color:var(--foreground);white-space:nowrap">${row[ci]||'—'}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>` : ''}
  `;
}

// ── Add New FMS Flow ──
function openAddFMS() {
  document.getElementById('fmsFmsName').value='';
  document.getElementById('fmsSheetName').value='';
  document.getElementById('fmsSheetId').value='';
  document.getElementById('fmsHeaderRow').value='1';
  document.getElementById('fmsTotalSteps').value='1';
  document.getElementById('fmsAddErr').style.display='none';
  fmsActiveId = null; // ✅ Reset so saveFMS doesn't PUT on wrong ID
  document.getElementById('fmsAddModal').classList.add('open');
}

function proceedToShareNotice() {
  const fmsName = document.getElementById('fmsFmsName').value.trim();
  const name = document.getElementById('fmsSheetName').value.trim();
  const id   = document.getElementById('fmsSheetId').value.trim();
  const err  = document.getElementById('fmsAddErr');
  if (!fmsName) { err.textContent='FMS Name required'; err.style.display='block'; return; }
  if (!name) { err.textContent='Sheet Tab Name required'; err.style.display='block'; return; }
  if (!id)   { err.textContent='Sheet ID required'; err.style.display='block'; return; }

  fmsData = {
    fmsName,
    sheetName: name,
    sheetId: id,
    headerRow: parseInt(document.getElementById('fmsHeaderRow').value)||1,
    totalSteps: parseInt(document.getElementById('fmsTotalSteps').value)||1
  };

  closeModal('fmsAddModal');
  startShareCountdown();
}

function startShareCountdown() {
  // Set email via JS to avoid Cloudflare masking
  const emailEl = document.getElementById('fmsShareEmail');
  if (emailEl) emailEl.textContent = 'your-service-account' + '@' + 'your-project.iam.gserviceaccount.com';

  document.getElementById('fmsShareModal').classList.add('open');
  const btn = document.getElementById('fmsSkipBtn');
  const cd  = document.getElementById('fmsCountdown');
  let sec = 7;
  btn.style.pointerEvents='none'; btn.style.opacity='.6';
  btn.innerHTML = `Skip (<span id="fmsCountdown">${sec}</span>s)`;
  const timer = setInterval(()=>{
    sec--;
    const cdEl = document.getElementById('fmsCountdown');
    if (cdEl) cdEl.textContent = sec;
    if (sec<=0) {
      clearInterval(timer);
      btn.style.pointerEvents='auto'; btn.style.opacity='1';
      btn.innerHTML = 'Skip & Continue →';
    }
  }, 1000);
}

function copyFMSEmail() {
  const email = 'your-service-account' + '@' + 'your-project.iam.gserviceaccount.com';
  navigator.clipboard.writeText(email).then(()=>showToast('Email copied!')).catch(()=>{
    const el = document.createElement('textarea');
    el.value = email; document.body.appendChild(el);
    el.select(); document.execCommand('copy');
    document.body.removeChild(el); showToast('Email copied!');
  });
}

async function proceedToStepsConfig() {
  closeModal('fmsShareModal');
  if (!fmsAllUsers.length) { const ur = await api('/api/users'); fmsAllUsers = Array.isArray(ur) ? ur : []; }

  // Build default steps
  fmsSteps = [];
  const container = document.getElementById('fmsStepsContainer');
  container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted-foreground)">⏳ Loading headers...</div>';
  for (let i=0; i<fmsData.totalSteps; i++) {
    fmsSteps.push({ stepName:`Step ${i+1}`, doers:[], planCol:'', actualCol:'', extraInput:'no', extraCol:'', extraRows:[], showCols:[], delayReasonCol:'', doerNameCol:'', completeCol:'' }); // extraRows items: {col_letter, field_type, label}
  }

  fmsDeleteMode = false;
  const addDelBtn = document.getElementById('fmsAddDeleteModeBtn');
  const addDelConfBtn = document.getElementById('fmsAddConfirmDeleteBtn');
  if (addDelBtn) addDelBtn.textContent = '🗑 Select to Delete';
  if (addDelConfBtn) addDelConfBtn.style.display='none';
  document.getElementById('fmsStepsModal').classList.add('open');

  // Read the sheet and propose the whole configuration. Everything it fills in
  // is editable right here before saving, so a wrong guess costs nothing — but
  // a silent one would, which is why the server leaves unclear fields empty.
  fmsSheetHeaders = [];
  let detection = null;
  let readError = null;
  try {
    detection = await api('/api/fms/detect-steps', 'POST', {
      sheetId: fmsData.sheetId,
      sheetName: fmsData.sheetName,
      headerRow: fmsData.headerRow
    });
    // api() resolves with the body even on a 4xx, so an error field is the
    // failure — not just a thrown exception.
    if (detection && detection.error) { readError = detection; detection = null; }
    else fmsSheetHeaders = (detection && detection.headers) || [];
  } catch(e) {
    readError = { error: e.message || 'Request failed' };
  }

  if (!detection) {
    // Fall back to headers alone; the admin then fills the steps by hand as before.
    try {
      const hRes = await api('/api/fms/fetch-headers', 'POST', {
        sheetId: fmsData.sheetId, sheetName: fmsData.sheetName, headerRow: fmsData.headerRow
      });
      if (hRes && !hRes.error && (hRes.headers || []).length) {
        fmsSheetHeaders = hRes.headers;
        readError = null;
        showToast('⚠️ Could not auto-detect steps — headers loaded, fill the steps manually','error');
      } else if (hRes && hRes.error && !readError) {
        readError = hRes;
      }
    } catch(e2) {
      if (!readError) readError = { error: e2.message || 'Sheet could not be read' };
    }
  }

  // The server may have found the headers on a different row than the one that
  // was typed. Carry that back into the form: it is saved with the FMS, and
  // every later read of this sheet depends on it being right.
  if (detection && detection.headerRow) {
    fmsData.headerRow = detection.headerRow;
    const hrInput = document.getElementById('fmsHeaderRow');
    if (hrInput) hrInput.value = detection.headerRow;
  }

  if (detection && detection.steps && detection.steps.length) {
    fmsSteps = detection.steps.map(fmsStepFromDetection);
    fmsData.totalSteps = fmsSteps.length;
    showToast(`✅ ${fmsSteps.length} steps detected from the sheet`);
  } else if (fmsSheetHeaders.length) {
    showToast(`✅ ${fmsSheetHeaders.length} headers loaded`);
  }

  // Re-render steps with headers
  container.innerHTML = '';
  renderFMSDetectionNote(detection, readError);
  fmsSteps.forEach((_, i) => appendFMSStepBox(i, 'fmsStepsContainer'));
}

// The server's suggestion, in the shape the step boxes edit.
function fmsStepFromDetection(d) {
  return {
    stepName: d.stepName || '',
    doers: d.doers || [],
    planCol: d.planCol || '',
    actualCol: d.actualCol || '',
    extraInput: d.extraInput || 'no',
    extraCol: '',
    extraRows: (d.extraRows || []).map(r => ({
      col_letter: r.col_letter || '',
      field_type: r.field_type || 'text',
      label: r.label || '',
      dropdown_options: r.dropdown_options || '',
      required: r.required === 1 ? 1 : 0,
    })),
    showCols: d.showCols || [],
    delayReasonCol: d.delayReasonCol || '',
    doerNameCol: d.doerNameCol || '',
    completeCol: d.completeCol || '',
    _detected: true,
    _doerUnmatched: d.doerUnmatched || [],
    _doerSheetNames: d.doerSheetNames || [],
    _doerMatchedNames: (d.doerMatches || []).map(m => m.sheetName),
  };
}

// What the detector filled in, and — just as importantly — what it left out.
// A column dropped without a word is how a doer ends up typing into a cell that
// a formula overwrites an hour later.
function renderFMSDetectionNote(detection, readError) {
  const box = document.getElementById('fmsDetectNote');
  if (!box) return;

  // A sheet that cannot be read used to fail into a toast that disappeared,
  // leaving blank fields and no explanation. The reason stays on screen now.
  if (readError) {
    box.style.background = '#fef2f2';
    box.style.borderColor = '#fecaca';
    box.style.color = '#991b1b';
    box.innerHTML = `<b>The sheet could not be read.</b><div style="margin-top:6px">${dtEscape(readError.error || 'Unknown error')}</div>`
      + (readError.serviceAccount
        ? `<div style="margin-top:6px">Share the sheet with <b>${dtEscape(readError.serviceAccount)}</b> (Viewer is enough), then reopen this screen.</div>`
        : '')
      + `<div style="margin-top:6px;color:#7f1d1d">Until then the columns below are plain text boxes — you can still fill them in by hand.</div>`;
    box.style.display = 'block';
    return;
  }
  box.style.background = '#f0fdf4';
  box.style.borderColor = '#bbf7d0';
  box.style.color = '#166534';

  if (!detection || !detection.steps || !detection.steps.length) {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  const skipped = detection.skipped || [];
  const unmatched = [...new Set((detection.steps || []).flatMap(s => s.doerUnmatched || []))];
  const parts = [
    `<b>${detection.steps.length} step${detection.steps.length === 1 ? '' : 's'}</b> read from the sheet — check each one before saving.`,
  ];
  if (detection.headerRowAdjusted) {
    parts.push(`<div style="margin-top:6px">Headers were found on <b>row ${detection.headerRow}</b>, not the row you entered — the form has been updated to match.</div>`);
  }
  const warnings = detection.warnings || [];
  if (warnings.length) {
    // Columns that were mapped or skipped for a reason worth seeing: a formula
    // the app would otherwise overwrite.
    const seen = new Set();
    const lines = warnings.filter(w => { const k = w.name + w.reason; if (seen.has(k)) return false; seen.add(k); return true; });
    parts.push(`<div style="margin-top:6px;color:#92400e">` +
      lines.map(w => `<div>⚠ <b>${dtEscape(w.name)}</b> — ${dtEscape(w.reason)}</div>`).join('') + `</div>`);
  }
  if (skipped.length) {
    parts.push(`<div style="margin-top:6px">Left out (the sheet fills these itself): ` +
      skipped.map(k => `<span style="background:#fff;border:1px solid var(--border);border-radius:5px;padding:1px 6px;margin-right:4px;display:inline-block">${dtEscape(k.name)} <span style="color:var(--faint)">${dtEscape(k.reason)}</span></span>`).join('') + `</div>`);
  }
  if (unmatched.length) {
    parts.push(`<div style="margin-top:6px">No user matches these names, so no doer was assigned: ` +
      unmatched.map(n => `<span style="background:#fff;border:1px solid var(--border);border-radius:5px;padding:1px 6px;margin-right:4px;display:inline-block">${dtEscape(n)}</span>`).join('') + `</div>`);
  }
  box.innerHTML = parts.join('');
  box.style.display = 'block';
}

function appendFMSStepBox(idx, containerId) {
  const cid = containerId || 'fmsStepsContainer';
  const container = document.getElementById(cid);
  if (!container) return;
  const div = document.createElement('div');
  div.className = 'fms-step-box';
  div.dataset.idx = idx;
  div.draggable = true;
  div.innerHTML = buildStepBoxHTML(idx);
  container.appendChild(div);
  setupDragEvents(div);
  setupMultiSelect(idx);
  // Show existing doer tags
  updateFMSDoerTags(idx);
}

function buildStepBoxHTML(idx) {
  const s = fmsSteps[idx];
  const userOptions = fmsAllUsers.map(u=>`
    <div class="multi-select-item" data-uid="${u.id}" data-name="${dtEscape((u.name||'').toLowerCase())}" onclick="toggleFMSDoer(event,${idx},${u.id})">
      <input type="checkbox" ${(s.doers||[]).map(d=>parseInt(d)).includes(parseInt(u.id))?'checked':''}/> ${u.name}
    </div>`).join('');

  // The sheet named somebody this step could not be assigned to — two people
  // share the name, or nobody in the app is called that. Naming them here beats
  // a silent blank: the admin can see who was meant and pick them in one click.
  const doerLeftover = (s._doerSheetNames || []).filter(n => !(s._doerMatchedNames || []).includes(n));
  const doerHintHTML = doerLeftover.length ? `
    <div style="margin-top:5px;font-size:11px;color:var(--faint);line-height:1.5">
      Sheet says <b style="color:#92400e">${doerLeftover.map(dtEscape).join(', ')}</b> —
      ${(s.doers||[]).length ? 'not matched to a user' : 'no matching user, so nobody was assigned'}
    </div>` : '';


  // Build header options for selects — MUST be declared BEFORE extraRowsHTML
  const headers = fmsSheetHeaders || [];

  const extraRowsHTML = (s.extraRows||[]).map((r,ri)=>{
    return `<div class="extra-row-item" id="fmsExtraRow_${idx}_${ri}" style="background:var(--card);border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:10px">
      ${buildExtraRowHTML(idx, ri, headers)}
    </div>`;
  }).join('');
  const blankOpt = `<option value="">-- Select Column --</option>`;
  const hdrOpts = headers.map(h=>`<option value="${h.col}" title="${h.name}">${h.name} (COL ${h.col})</option>`).join('');

  // Show cols — multi-select badges
  const showColsSelected = s.showCols || [];
  const showColsBadges = showColsSelected.map(ci=>{
    const hdr = headers[ci] || { name:`COL ${ci}`, col:'' };
    return `<span class="hdr-tag" onclick="removeFMSShowCol(${idx},${ci})">${hdr.name} <span class="rm">✕</span></span>`;
  }).join('');
  const unusedHeaders = headers.filter(h=>!showColsSelected.includes(h.index));
  const showColsOpts = `<option value="">+ Add column to show</option>`+unusedHeaders.map(h=>`<option value="${h.index}">${h.name} (COL ${h.col})</option>`).join('');

  return `
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
      <span class="drag-handle" title="Drag to reorder">⠿</span>
      <div class="fms-step-num">Step ${idx+1}</div>
      ${fmsDeleteMode?`<input type="checkbox" class="fms-del-check" style="margin-left:auto" data-idx="${idx}"/>`:''}
      ${fmsDupMode?`<input type="checkbox" class="fms-dup-check" style="margin-left:auto;accent-color:#7c3aed" data-idx="${idx}"/>`:''}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="form-group" style="margin:0">
        <label>Step Name</label>
        <input type="text" value="${s.stepName||''}" placeholder="Step Name"
          oninput="fmsSteps[${idx}].stepName=this.value;updateStepNum(${idx},this.value)"
          style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font-sans);outline:none"/>
      </div>
      <div class="form-group" style="margin:0">
        <label>Step Doer(s)</label>
        <div class="multi-select-wrap" id="fmsDoerWrap_${idx}">
          <div class="selected-tags" id="fmsDoerTags_${idx}" onclick="toggleFMSDropdown(${idx})">
            <span style="color:var(--faint);font-size:12px">Select users...</span>
          </div>
          <div class="multi-select-dropdown" id="fmsDoerDrop_${idx}">
            <div class="multi-select-search">
              <input type="text" id="fmsDoerSearch_${idx}" placeholder="Search users…" autocomplete="off"
                onclick="event.stopPropagation()"
                oninput="filterFMSDoers(${idx},this.value)"
                onkeydown="fmsDoerSearchKey(event,${idx})"/>
            </div>
            <div class="multi-select-list">${userOptions}</div>
            <div class="multi-select-empty" id="fmsDoerEmpty_${idx}" style="display:none">No user by that name</div>
          </div>
        </div>
        ${doerHintHTML}
      </div>
      <div class="form-group" style="margin:0">
        <label>Plan <span style="color:var(--faint);font-weight:400;font-size:11px">(Plan ${idx+1})</span></label>
        ${headers.length ? `
        <select class="header-select" onchange="fmsSteps[${idx}].planCol=this.value">
          ${blankOpt}${headers.map(h=>`<option value="${h.col}" ${s.planCol===h.col?'selected':''}>${h.name} (COL ${h.col})</option>`).join('')}
        </select>` : `
        <input type="text" value="${s.planCol||''}" placeholder="Column e.g. I"
          oninput="fmsSteps[${idx}].planCol=this.value"
          style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font-sans);outline:none"/>`}
      </div>
      <div class="form-group" style="margin:0">
        <label>Actual <span style="color:var(--faint);font-weight:400;font-size:11px">(Actual ${idx+1})</span></label>
        ${headers.length ? `
        <select class="header-select" onchange="fmsSteps[${idx}].actualCol=this.value">
          ${blankOpt}${headers.map(h=>`<option value="${h.col}" ${s.actualCol===h.col?'selected':''}>${h.name} (COL ${h.col})</option>`).join('')}
        </select>` : `
        <input type="text" value="${s.actualCol||''}" placeholder="Column e.g. J"
          oninput="fmsSteps[${idx}].actualCol=this.value"
          style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font-sans);outline:none"/>`}
      </div>
    </div>

    <!-- Columns to show in FMS Tasks -->
    <div class="form-group" style="margin:10px 0 0">
      <label>Columns to Show in FMS Tasks <span style="color:var(--faint);font-weight:400;font-size:11px">(blank = show all)</span></label>
      ${headers.length ? `
      <div style="display:flex;flex-wrap:wrap;gap:6px;padding:8px;border:1.5px solid var(--border);border-radius:8px;background:var(--muted);max-height:160px;overflow-y:auto">
        ${headers.map(h => `
          <label style="display:flex;align-items:center;gap:4px;font-size:11px;font-weight:500;cursor:pointer;text-transform:none;letter-spacing:0;background:var(--card);border:1px solid var(--border);border-radius:6px;padding:3px 8px;white-space:nowrap">
            <input type="checkbox" ${showColsSelected.includes(h.index)?'checked':''}
              onchange="if(this.checked){if(!fmsSteps[${idx}].showCols.includes(${h.index}))fmsSteps[${idx}].showCols.push(${h.index})}else{fmsSteps[${idx}].showCols=fmsSteps[${idx}].showCols.filter(x=>x!==${h.index})}"
              style="accent-color:var(--brand-deep);width:12px;height:12px"/>
            ${h.name}
          </label>`).join('')}
      </div>` : '<span style="color:var(--faint);font-size:12px">Appears once the headers are loaded</span>'}
    </div>

    <!-- Delay Reason Column -->
    <div class="form-group" style="margin:10px 0 0">
      <label>Delay Reason Column <span style="color:var(--faint);font-weight:400;font-size:11px">(jahan delay reason save ho)</span></label>
      ${headers.length ? `
      <select class="header-select" onchange="fmsSteps[${idx}].delayReasonCol=this.value">
        <option value="">-- None (don't save delay reason) --</option>
        ${headers.map(h=>`<option value="${h.col}" ${s.delayReasonCol===h.col?'selected':''}>${h.name} (COL ${h.col})</option>`).join('')}
      </select>` : `
      <input type="text" value="${s.delayReasonCol||''}" placeholder="e.g. K"
        oninput="fmsSteps[${idx}].delayReasonCol=this.value"
        style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font-sans);outline:none"/>`}
    </div>

    <div class="form-group" style="margin:10px 0 0">
      <label>Doer Name Column <span style="color:var(--faint);font-weight:400;font-size:11px">(column where the doer's name is auto-saved on completion)</span></label>
      <div style="display:flex;gap:8px;align-items:stretch">
        ${headers.length ? `
        <select class="header-select" id="fmsDoerNameCol_${idx}" onchange="fmsSteps[${idx}].doerNameCol=this.value" style="flex:1">
          <option value="">-- None (don't save doer name) --</option>
          ${headers.map(h=>`<option value="${h.col}" ${(s.doerNameCol||s.doer_name_col||'')===h.col?'selected':''}>${h.name} (COL ${h.col})</option>`).join('')}
        </select>` : `
        <input type="text" id="fmsDoerNameCol_${idx}" value="${s.doerNameCol||s.doer_name_col||''}" placeholder="e.g. L"
          oninput="fmsSteps[${idx}].doerNameCol=this.value"
          style="flex:1;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font-sans);outline:none"/>`}
        <button class="btn btn-sm" type="button" onclick="loadDoersFromColumn(${idx})"
          style="background:#10b981;color:#fff;border:none;padding:0 14px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap"
          title="Auto-fill Step Doers from this column's unique values">
          🔄 Load Doers
        </button>
      </div>
      <div id="fmsLoadDoersResult_${idx}" style="margin-top:8px;font-size:12px;display:none"></div>
    </div>

    <div class="form-group" style="margin:10px 0 0">
      <label>Complete By Ticking <span style="color:var(--faint);font-weight:400;font-size:11px">(for sheets where a checkbox fills the Actual date itself — leave as None to write the date directly)</span></label>
      ${headers.length ? `
      <select class="header-select" onchange="fmsSteps[${idx}].completeCol=this.value">
        <option value="">-- None (write the timestamp into Actual) --</option>
        ${headers.map(h=>`<option value="${h.col}" ${(s.completeCol||'')===h.col?'selected':''}>${h.name} (COL ${h.col})</option>`).join('')}
      </select>` : `
      <input type="text" value="${s.completeCol||''}" placeholder="e.g. J"
        oninput="fmsSteps[${idx}].completeCol=this.value"
        style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font-sans);outline:none"/>`}
    </div>

    <div class="form-group" style="margin:10px 0 0">
      <label>Extra Input</label>
      <select onchange="toggleFMSExtra(${idx},this.value)"
        style="padding:7px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:var(--font-sans);outline:none">
        <option value="no" ${s.extraInput==='no'?'selected':''}>No</option>
        <option value="yes" ${s.extraInput==='yes'?'selected':''}>Yes</option>
      </select>
    </div>
    <div id="fmsExtraSection_${idx}" style="display:${s.extraInput==='yes'?'block':'none'};margin-top:10px;background:#f0f4ff;border-radius:8px;padding:12px">
      <!-- Column selection moved to individual rows below -->
      <div id="fmsExtraRows_${idx}">${extraRowsHTML}</div>
      <button class="btn btn-outline btn-sm" style="margin-top:8px" onclick="addFMSExtraRow(${idx})">+ Add Row</button>
    </div>`;
}

function addFMSShowCol(idx, colIndex) {
  if (isNaN(colIndex)) return;
  if (!fmsSteps[idx].showCols) fmsSteps[idx].showCols = [];
  if (!fmsSteps[idx].showCols.includes(colIndex)) {
    fmsSteps[idx].showCols.push(colIndex);
    refreshStepBox(idx);
  }
}

function removeFMSShowCol(idx, colIndex) {
  if (!fmsSteps[idx].showCols) return;
  fmsSteps[idx].showCols = fmsSteps[idx].showCols.filter(c=>c!==colIndex);
  refreshStepBox(idx);
}

function updateStepNum(idx, val) {
  const boxes = document.querySelectorAll('.fms-step-box');
  boxes.forEach((b,i)=>{
    const numEl = b.querySelector('.fms-step-num');
    if (numEl) numEl.textContent = `Step ${i+1}`;
  });
}

function toggleFMSExtra(idx, val) {
  fmsSteps[idx].extraInput = val;
  document.getElementById(`fmsExtraSection_${idx}`).style.display = val==='yes'?'block':'none';
}

function addFMSExtraRow(idx) {
  if (!fmsSteps[idx].extraRows) fmsSteps[idx].extraRows=[];
  // Flush any dropdown_options values typed in DOM before re-render
  fmsSteps[idx].extraRows.forEach((_, ri) => {
    const el = document.getElementById(`fmsDropOpt_${idx}_${ri}`);
    if (el) fmsSteps[idx].extraRows[ri].dropdown_options = el.value;
    const labelEl = document.getElementById(`fmsExtraLabel_${idx}_${ri}`);
    if (labelEl) fmsSteps[idx].extraRows[ri].label = labelEl.value;
  });
  fmsSteps[idx].extraRows.push({col_letter:'', field_type:'text', label:'', dropdown_options:'', required:1});
  refreshStepBox(idx);
  setupMultiSelect(idx);
  updateFMSDoerTags(idx);
}

function buildExtraRowHTML(idx, ri, headers) {
  const r = (fmsSteps[idx].extraRows || [])[ri] || {};
  const colSel = headers.length
    ? `<select onchange="onFMSExtraColChange(${idx},${ri},this)"
        style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:7px;font-size:12px;font-family:var(--font-sans);outline:none;background:var(--card)">
        <option value="">-- Select Column --</option>
        ${headers.map(h=>`<option value="${h.col}" data-name="${h.name}" ${r.col_letter===h.col?'selected':''}>${h.name} (COL ${h.col})</option>`).join('')}
      </select>`
    : `<input type="text" value="${r.col_letter||''}" placeholder="Col e.g. AS"
        oninput="fmsSteps[${idx}].extraRows[${ri}].col_letter=this.value"
        style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:7px;font-size:12px;font-family:var(--font-sans);outline:none"/>`;
  const labelField = `<input type="text" value="${(r.label||'').replace(/"/g,'&quot;')}" placeholder="Label (auto-filled from header)"
    oninput="fmsSteps[${idx}].extraRows[${ri}].label=this.value"
    id="fmsExtraLabel_${idx}_${ri}"
    style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:7px;font-size:12px;font-family:var(--font-sans);outline:none"/>`;
  const ftSel = `<select onchange="onFMSExtraTypeChange(${idx},${ri},this.value)"
    style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:7px;font-size:12px;font-family:var(--font-sans);outline:none;background:var(--card)">
    <option value="text" ${(r.field_type||'text')==='text'?'selected':''}>📝 Text</option>
    <option value="number" ${r.field_type==='number'?'selected':''}>🔢 Number</option>
    <option value="date" ${r.field_type==='date'?'selected':''}>📅 Date</option>
    <option value="link" ${r.field_type==='link'?'selected':''}>🔗 Link</option>
    <option value="file" ${r.field_type==='file'?'selected':''}>📎 File</option>
    <option value="dropdown" ${r.field_type==='dropdown'?'selected':''}>🔽 Dropdown</option>
  </select>`;
  const dropOptsSection = r.field_type==='dropdown' ? buildDropdownOptionsHTML(idx, ri, r) : '';
  // required defaults to true (1) — explicit false / 0 means optional
  const isRequired = !(r.required === 0 || r.required === false || r.required === '0');
  return `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">
      <div>
        <div style="font-size:10px;font-weight:600;color:var(--faint);text-transform:uppercase;letter-spacing:.3px;margin-bottom:3px">Column</div>
        ${colSel}
      </div>
      <div>
        <div style="font-size:10px;font-weight:600;color:var(--faint);text-transform:uppercase;letter-spacing:.3px;margin-bottom:3px">Label</div>
        ${labelField}
      </div>
      <div>
        <div style="font-size:10px;font-weight:600;color:var(--faint);text-transform:uppercase;letter-spacing:.3px;margin-bottom:3px">Field Type</div>
        ${ftSel}
      </div>
      <div>
        <div style="font-size:10px;font-weight:600;color:var(--faint);text-transform:uppercase;letter-spacing:.3px;margin-bottom:3px">Required?</div>
        <label style="display:flex;align-items:center;gap:6px;padding:7px 10px;border:1.5px solid var(--border);border-radius:7px;font-size:12px;font-family:var(--font-sans);background:var(--card);cursor:pointer;height:34px;box-sizing:border-box">
          <input type="checkbox" ${isRequired?'checked':''}
            onchange="fmsSteps[${idx}].extraRows[${ri}].required=this.checked?1:0"
            style="accent-color:var(--brand-deep);width:14px;height:14px;cursor:pointer"/>
          <span style="font-weight:600;color:var(--foreground)">${isRequired?'Required':'Optional'}</span>
        </label>
      </div>
    </div>
    <div style="display:flex;justify-content:flex-end;margin-bottom:6px">
      <button class="action-btn delete" style="padding:4px 12px" onclick="removeFMSExtraRow(${idx},${ri})">✕ Remove Row</button>
    </div>
    <div id="fmsDropOptSection_${idx}_${ri}">${dropOptsSection}</div>`;
}

function buildDropdownOptionsHTML(idx, ri, r) {
  const opts = (r.dropdown_options || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return `<div style="margin-top:4px">
    <label style="font-size:11px;font-weight:600;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.3px">Dropdown Options <span style="color:var(--faint);font-weight:400">(comma separated, e.g. Yes,No,N/A)</span></label>
    <input type="text" value="${opts}" placeholder="Yes,No,N/A or Option1,Option2,Option3"
      oninput="fmsSteps[${idx}].extraRows[${ri}].dropdown_options=this.value"
      id="fmsDropOpt_${idx}_${ri}"
      style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:7px;font-size:12px;font-family:var(--font-sans);outline:none;margin-top:4px"/>
  </div>`;
}

function onFMSExtraColChange(idx, ri, sel) {
  fmsSteps[idx].extraRows[ri].col_letter = sel.value;
  // Auto-fill label from header name
  const selectedOpt = sel.options[sel.selectedIndex];
  const headerName = selectedOpt.dataset.name || sel.value;
  fmsSteps[idx].extraRows[ri].label = headerName;
  const labelEl = document.getElementById(`fmsExtraLabel_${idx}_${ri}`);
  if (labelEl) labelEl.value = headerName;
}

function onFMSExtraTypeChange(idx, ri, val) {
  fmsSteps[idx].extraRows[ri].field_type = val;
  const section = document.getElementById(`fmsDropOptSection_${idx}_${ri}`);
  if (section) {
    section.innerHTML = val === 'dropdown' ? buildDropdownOptionsHTML(idx, ri, fmsSteps[idx].extraRows[ri]) : '';
  }
}

function removeFMSExtraRow(idx, ri) {
  // Flush all dropdown_options and labels from DOM before splice so data isn't lost
  fmsSteps[idx].extraRows.forEach((_, i) => {
    const el = document.getElementById(`fmsDropOpt_${idx}_${i}`);
    if (el) fmsSteps[idx].extraRows[i].dropdown_options = el.value;
    const labelEl = document.getElementById(`fmsExtraLabel_${idx}_${i}`);
    if (labelEl) fmsSteps[idx].extraRows[i].label = labelEl.value;
  });
  fmsSteps[idx].extraRows.splice(ri,1);
  refreshStepBox(idx);
  setupMultiSelect(idx);
  updateFMSDoerTags(idx);
}

// A company's whole user list scrolls past in a 240px box, so picking one out
// of it was the slow part of setting an FMS up. The list filters as you type.
function filterFMSDoers(idx, q) {
  const drop = document.getElementById(`fmsDoerDrop_${idx}`);
  if (!drop) return;
  // Each word has to appear somewhere in the name, so "pal swa" finds
  // "Palak Swami" without having to type it in order.
  const parts = String(q || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  let shown = 0;
  drop.querySelectorAll('.multi-select-item').forEach(item => {
    const hit = parts.every(part => (item.dataset.name || '').includes(part));
    item.style.display = hit ? '' : 'none';
    if (hit) shown++;
  });
  const empty = document.getElementById(`fmsDoerEmpty_${idx}`);
  if (empty) empty.style.display = shown ? 'none' : 'block';
}

// Clears whatever was typed and puts the full list back — every open starts
// from the same place rather than from the last search.
function resetFMSDoerSearch(idx) {
  const box = document.getElementById(`fmsDoerSearch_${idx}`);
  if (!box) return;
  box.value = '';
  filterFMSDoers(idx, '');
}

// Enter takes the top name and empties the box, so several doers can be added
// without reaching for the mouse. Escape closes the list.
function fmsDoerSearchKey(e, idx) {
  const drop = document.getElementById(`fmsDoerDrop_${idx}`);
  if (e.key === 'Escape') { if (drop) drop.classList.remove('open'); resetFMSDoerSearch(idx); return; }
  if (e.key !== 'Enter' || !drop) return;
  e.preventDefault();
  const first = Array.from(drop.querySelectorAll('.multi-select-item')).find(i => i.style.display !== 'none');
  if (!first) return;
  toggleFMSDoer(e, idx, first.dataset.uid);
  resetFMSDoerSearch(idx);
}

function toggleFMSDropdown(idx) {
  const drop = document.getElementById(`fmsDoerDrop_${idx}`);
  if (!drop) return;
  const opening = !drop.classList.contains('open');
  drop.classList.toggle('open', opening);
  resetFMSDoerSearch(idx);
  if (opening) setTimeout(() => { const b = document.getElementById(`fmsDoerSearch_${idx}`); if (b) b.focus(); }, 0);
}

function toggleFMSDoer(e, idx, uid) {
  e.stopPropagation();
  uid = parseInt(uid);
  if (!fmsSteps[idx].doers) fmsSteps[idx].doers=[];
  const i = fmsSteps[idx].doers.indexOf(uid);
  if (i===-1) fmsSteps[idx].doers.push(uid);
  else fmsSteps[idx].doers.splice(i,1);
  // Update checkbox state
  const drop = document.getElementById(`fmsDoerDrop_${idx}`);
  if (drop) {
    drop.querySelectorAll('.multi-select-item').forEach(item => {
      const itemUid = parseInt(item.dataset.uid);
      const cb = item.querySelector('input[type=checkbox]');
      if (cb) cb.checked = fmsSteps[idx].doers.includes(itemUid);
    });
  }
  updateFMSDoerTags(idx);
}

function updateFMSDoerTags(idx) {
  const tags = document.getElementById(`fmsDoerTags_${idx}`);
  const doers = fmsSteps[idx].doers||[];
  if (!doers.length) { tags.innerHTML=`<span style="color:var(--faint);font-size:12px">Select users...</span>`; return; }
  const names = doers.map(uid=>{ const u=fmsAllUsers.find(u=>parseInt(u.id)===parseInt(uid)); return u?u.name:''; }).filter(Boolean);
  tags.innerHTML = names.map(n=>`<span class="tag-badge">${n}</span>`).join('');
}

function setupMultiSelect(idx) {
  document.addEventListener('click', function(e) {
    const drop = document.getElementById(`fmsDoerDrop_${idx}`);
    const wrap = document.getElementById(`fmsDoerWrap_${idx}`);
    if (drop && wrap && !wrap.contains(e.target) && drop.classList.contains('open')) {
      drop.classList.remove('open');
      resetFMSDoerSearch(idx);
    }
  });
}

// 🔄 Load Step Doers from a Sheet column (uses doer_name_col)
async function loadDoersFromColumn(idx) {
  const step = fmsSteps[idx];
  const col = (step.doerNameCol || step.doer_name_col || '').trim().toUpperCase();
  const resultBox = document.getElementById(`fmsLoadDoersResult_${idx}`);
  resultBox.style.display = 'block';
  resultBox.innerHTML = '<i style="color:var(--muted-foreground)">Loading...</i>';

  if (!col) {
    resultBox.innerHTML = '<span style="color:#dc2626">⚠️ Please select the "Doer Name Column" first, then click this button.</span>';
    return;
  }

  // Get sheet ID + tab name + header row from whichever modal is open (new or edit)
  const isEdit = document.getElementById('fmsEditModal')?.classList.contains('open');
  const sheetId = isEdit
    ? document.getElementById('editFmsSheetId').value.trim()
    : document.getElementById('fmsSheetId').value.trim();
  const tabName = isEdit
    ? document.getElementById('editFmsSheetName').value.trim()
    : document.getElementById('fmsSheetName').value.trim();
  const headerRow = isEdit
    ? (parseInt(document.getElementById('editFmsHeaderRow').value)||1)
    : (parseInt(document.getElementById('fmsHeaderRow').value)||1);

  if (!sheetId) {
    resultBox.innerHTML = '<span style="color:#dc2626">⚠️ Please enter the Sheet ID above first.</span>';
    return;
  }

  try {
    const params = new URLSearchParams({ sheetId, tabName, col, headerRow });
    const r = await api('/api/fms/sheet-column-values?' + params.toString());
    if (r.error) throw new Error(r.error);

    // Auto-select matched users
    const matchedIds = r.matched.map(m => m.user_id);
    fmsSteps[idx].doers = matchedIds;

    // Update UI: refresh checkboxes & tags
    const drop = document.getElementById(`fmsDoerDrop_${idx}`);
    if (drop) {
      drop.querySelectorAll('.multi-select-item').forEach(item => {
        const itemUid = parseInt(item.dataset.uid);
        const cb = item.querySelector('input[type=checkbox]');
        if (cb) cb.checked = matchedIds.includes(itemUid);
      });
    }
    updateFMSDoerTags(idx);

    // Show result summary
    let html = `<div style="background:#f0fdf4;border:1px solid #86efac;color:#166534;padding:8px 12px;border-radius:6px;line-height:1.5">`;
    html += `<b>✅ Loaded ${r.total_unique} unique name${r.total_unique===1?'':'s'} from Col ${col}</b><br>`;
    html += `Matched & auto-selected: <b>${r.matched_count}</b>`;
    if (r.matched_count) {
      html += ` <span style="color:#475569">(${r.matched.map(m => dtEscape(m.user_name)).join(', ')})</span>`;
    }
    if (r.unmatched_count) {
      html += `<br><span style="color:#b45309">⚠️ Not in users DB (${r.unmatched_count}): ${r.unmatched.map(n => dtEscape(n)).join(', ')}</span>`;
      html += `<br><span style="color:var(--muted-foreground);font-size:11px">→ Add these names in the Users tab, then click Load Doers again.</span>`;
    }
    html += `</div>`;
    resultBox.innerHTML = html;
  } catch (e) {
    resultBox.innerHTML = `<span style="color:#dc2626">❌ ${e.message}</span>`;
  }
}

function getActiveFMSContainer() {
  if (document.getElementById('fmsEditModal')?.classList.contains('open')) return 'fmsEditStepsContainer';
  return 'fmsStepsContainer';
}

function addFMSStep() {
  const idx = fmsSteps.length;
  fmsSteps.push({stepName:`Step ${idx+1}`, doers:[], planCol:'', actualCol:'', extraInput:'no', extraCol:'', extraRows:[], showCols:[], delayReasonCol:'', doerNameCol:'', completeCol:''});
  appendFMSStepBox(idx, getActiveFMSContainer());
  updateEditStepNav();
}

// ── Delete mode (Edit modal) ──
function toggleFMSDeleteMode() {
  fmsDeleteMode = !fmsDeleteMode;
  const btn = document.getElementById('editFmsDeleteModeBtn');
  const delBtn = document.getElementById('fmsConfirmDeleteBtn');
  if (btn) btn.textContent = fmsDeleteMode ? '✕ Cancel' : '🗑 Select to Delete';
  if (delBtn) delBtn.style.display = fmsDeleteMode ? 'inline-block' : 'none';
  refreshAllStepBoxes();
  updateEditStepNav();
}

function confirmFMSDelete() {
  const checked = [...document.querySelectorAll('.fms-del-check:checked')].map(c=>parseInt(c.dataset.idx));
  if (!checked.length) { showToast('No steps selected','error'); return; }
  checked.sort((a,b)=>b-a).forEach(idx=>fmsSteps.splice(idx,1));
  fmsDeleteMode=false;
  const btn = document.getElementById('editFmsDeleteModeBtn');
  if (btn) btn.textContent='🗑 Select to Delete';
  document.getElementById('fmsConfirmDeleteBtn').style.display='none';
  refreshAllStepBoxes();
  updateEditStepNav();
}

// ── Duplicate mode (Edit modal) ──
function toggleFMSDupMode() {
  fmsDupMode = !fmsDupMode;
  const btn = document.getElementById('editFmsDupModeBtn');
  const confBtn = document.getElementById('editFmsDupConfirmBtn');
  if (btn) btn.textContent = fmsDupMode ? '✕ Cancel' : '📋 Duplicate';
  if (confBtn) confBtn.style.display = fmsDupMode ? 'inline-block' : 'none';
  refreshAllStepBoxes();
  updateEditStepNav();
}

function confirmFMSDup() {
  const checked = [...document.querySelectorAll('.fms-dup-check:checked')].map(c=>parseInt(c.dataset.idx));
  if (!checked.length) { showToast('No steps selected','error'); return; }
  // Deep copy selected steps and add at end
  checked.forEach(idx => {
    const orig = fmsSteps[idx];
    const copy = JSON.parse(JSON.stringify(orig));
    copy.stepName = orig.stepName + ' (Copy)';
    fmsSteps.push(copy);
  });
  fmsDupMode = false;
  const btn = document.getElementById('editFmsDupModeBtn');
  if (btn) btn.textContent = '📋 Duplicate';
  document.getElementById('editFmsDupConfirmBtn').style.display = 'none';
  refreshAllStepBoxes();
  updateEditStepNav();
  showToast(`✅ ${checked.length} step(s) duplicated!`);
}

// ── Delete mode (Add modal) ──
function toggleFMSDeleteModeAdd() {
  fmsDeleteMode = !fmsDeleteMode;
  const btn = document.getElementById('fmsAddDeleteModeBtn');
  const delBtn = document.getElementById('fmsAddConfirmDeleteBtn');
  if (btn) btn.textContent = fmsDeleteMode ? '✕ Cancel' : '🗑 Select to Delete';
  if (delBtn) delBtn.style.display = fmsDeleteMode ? 'inline-block' : 'none';
  refreshAllStepBoxes();
}

function confirmFMSDeleteAdd() {
  const checked = [...document.querySelectorAll('.fms-del-check:checked')].map(c=>parseInt(c.dataset.idx));
  if (!checked.length) { showToast('No steps selected','error'); return; }
  checked.sort((a,b)=>b-a).forEach(idx=>fmsSteps.splice(idx,1));
  fmsDeleteMode=false;
  const btn = document.getElementById('fmsAddDeleteModeBtn');
  if (btn) btn.textContent='🗑 Select to Delete';
  document.getElementById('fmsAddConfirmDeleteBtn').style.display='none';
  refreshAllStepBoxes();
}

function refreshAllStepBoxes() {
  const cid = getActiveFMSContainer();
  const container = document.getElementById(cid);
  if (!container) return;
  container.innerHTML='';
  fmsSteps.forEach((_,i) => appendFMSStepBox(i, cid));
  updateEditStepNav();
}

function refreshStepBox(idx) {
  const boxes = document.querySelectorAll('.fms-step-box');
  if (boxes[idx]) {
    boxes[idx].innerHTML = buildStepBoxHTML(idx);
    setupMultiSelect(idx);
  }
}

// ── Drag & Drop reorder ──
let dragSrcIdx = null;

function setupDragEvents(el) {
  el.addEventListener('dragstart', e => {
    dragSrcIdx = parseInt(el.dataset.idx);
    e.dataTransfer.effectAllowed='move';
  });
  el.addEventListener('dragover', e => {
    e.preventDefault();
    el.classList.add('drag-over');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
  el.addEventListener('drop', e => {
    e.preventDefault();
    el.classList.remove('drag-over');
    const destIdx = parseInt(el.dataset.idx);
    if (dragSrcIdx===null || dragSrcIdx===destIdx) return;
    // Swap
    const moved = fmsSteps.splice(dragSrcIdx,1)[0];
    fmsSteps.splice(destIdx,0,moved);
    dragSrcIdx=null;
    refreshAllStepBoxes();
  });
}

// ── Save FMS ──
async function saveFMS() {
  const boxes = document.querySelectorAll('#fmsStepsContainer .fms-step-box');
  boxes.forEach((box,i)=>{
    const nameInput = box.querySelector('input[type=text]');
    if (nameInput) fmsSteps[i].stepName = nameInput.value.trim() || `Step ${i+1}`;
    fmsSteps[i].step_order = i+1;
    // Flush dropdown_options and labels for all extraRows from DOM
    (fmsSteps[i].extraRows||[]).forEach((_, ri) => {
      const el = document.getElementById(`fmsDropOpt_${i}_${ri}`);
      if (el) fmsSteps[i].extraRows[ri].dropdown_options = el.value;
      const labelEl = document.getElementById(`fmsExtraLabel_${i}_${ri}`);
      if (labelEl) fmsSteps[i].extraRows[ri].label = labelEl.value;
    });
  });

  if (fmsSteps.some(s=>!s.stepName)) { showToast('Please enter a name for all steps','error'); return; }

  const body = {
    fmsName: fmsData.fmsName || fmsData.sheetName,
    sheetName: fmsData.sheetName,
    sheetId: fmsData.sheetId,
    headerRow: fmsData.headerRow,
    totalSteps: fmsSteps.length,
    steps: fmsSteps.map(s=>({...s, showCols: s.showCols||[], delayReasonCol: s.delayReasonCol||'', doerNameCol: s.doerNameCol||s.doer_name_col||'', completeCol: s.completeCol||s.complete_col||'', extraRows: (s.extraRows||[]).map(r=>({...r, dropdown_options: r.dropdown_options||''}))}))
  };

  const r = await api('/api/fms', 'POST', body);
  if (r.error) { showToast(r.error,'error'); return; }

  closeModal('fmsStepsModal');
  showToast('✅ FMS saved successfully!');
  fmsActiveId = r.id;
  fmsSheetHeaders = [];
  loadFMSAdmin();
}

// ══════════════════════════════════════════════════════
// FMS TASKS
// ══════════════════════════════════════════════════════
let fmsTasksActiveFmsId = null;
let fmsTasksActiveStepId = null;
let fmsTasksActiveStepData = null;

// ══════════════════════════════════════════════════════
// MERCH FMS — Production Merchandising FMS - Unit 1
// Data-entry form: SO NO, Party Name, SKU, No. of Pcs, Material Name,
// Material Type, Quantity, Unit, Quantity Required, Status — submit → sheet me row add
// ══════════════════════════════════════════════════════
const MERCH_STATUS_OPTIONS = ['Raise PO', 'Material Issue', 'Inhouse'];
const MERCH_UNIT_OPTIONS = ['PCS', 'MTR', 'GRS', 'KGS', 'ROLLS', 'BOX'];
const MERCH_MATERIALTYPE_OPTIONS = ['FABRIC', 'ACCESSORY'];

function mfUnitOptionsHtml(sel) {
  return `<option value="">-- Select --</option>` +
    MERCH_UNIT_OPTIONS.map(o => `<option value="${o}" ${sel===o?'selected':''}>${o}</option>`).join('');
}

function mfMaterialTypeOptionsHtml(sel) {
  return `<option value="">-- Select --</option>` +
    MERCH_MATERIALTYPE_OPTIONS.map(o => `<option value="${o}" ${sel===o?'selected':''}>${o}</option>`).join('');
}

function loadMerchFMS() {
  const tbody = document.getElementById('merchFmsRowsBody');
  if (tbody.children.length === 0) mfAddRow();
  const tbody2 = document.getElementById('merchFmsRowsBody2');
  if (tbody2 && tbody2.children.length === 0) mfAddRow2();
  const tbody3 = document.getElementById('merchFmsRowsBody3');
  if (tbody3 && tbody3.children.length === 0) mfAddRow3();

  // PO tab — only Production / Finance / Admin get to see it at all
  const poTabBtn = document.getElementById('mfTabForm3');
  const canSeePO = window.IS_PO_ADMIN || window.IS_PO_PROD || window.IS_PO_FINANCE;
  if (poTabBtn) poTabBtn.style.display = canSeePO ? '' : 'none';
  // Fill form — only Production / Admin (Finance only views + uploads doc)
  const poFormCard = document.getElementById('poFormCard');
  const canFillPO = window.IS_PO_ADMIN || window.IS_PO_PROD;
  if (poFormCard) poFormCard.style.display = canFillPO ? '' : 'none';
  const hint = document.getElementById('poEntriesHint');
  if (hint) {
    hint.textContent = window.IS_PO_FINANCE && !window.IS_PO_ADMIN
      ? 'For any PO without a document, upload the file in its "PO Document" column.'
      : (canFillPO ? 'The PO document uploaded by Finance appears here as a link — you can download it as well.' : '');
  }
}

function switchMerchFormTab(which, el) {
  document.querySelectorAll('#page-merchfms .tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  document.getElementById('mfFormWrap1').style.display = which === 'form1' ? 'block' : 'none';
  document.getElementById('mfFormWrap2').style.display = which === 'form2' ? 'block' : 'none';
  document.getElementById('mfFormWrap3').style.display = which === 'form3' ? 'block' : 'none';
  document.getElementById('mfFormWrap4').style.display = which === 'form4' ? 'block' : 'none';
  if (which === 'form3') {
    const tbody = document.getElementById('poRowsBody');
    if (tbody.children.length === 0) poAddRow();
    loadPOEntries();
  }
}

function mfStatusOptionsHtml(sel) {
  return `<option value="">-- Select --</option>` +
    MERCH_STATUS_OPTIONS.map(o => `<option value="${o}" ${sel===o?'selected':''}>${o}</option>`).join('');
}

function mfAddRow(prefill) {
  const tbody = document.getElementById('merchFmsRowsBody');
  const tr = document.createElement('tr');
  tr.className = 'dt-row';
  tr.innerHTML = `
    <td><input type="text" class="mf-soNo" value="${prefill?.soNo||''}" placeholder="SO NO"/></td>
    <td><input type="text" class="mf-partyName" value="${prefill?.partyName||''}" placeholder="Party Name"/></td>
    <td><input type="text" class="mf-sku" value="${prefill?.sku||''}" placeholder="SKU"/></td>
    <td><input type="number" class="mf-noOfPcs" value="${prefill?.noOfPcs||''}" placeholder="0"/></td>
    <td><input type="text" class="mf-materialName" value="${prefill?.materialName||''}" placeholder="Material Name"/></td>
    <td><select class="mf-materialType">${mfMaterialTypeOptionsHtml(prefill?.materialType)}</select></td>
    <td><input type="text" class="mf-quantity" value="${prefill?.quantity||''}" placeholder="Quantity"/></td>
    <td><select class="mf-unit">${mfUnitOptionsHtml(prefill?.unit)}</select></td>
    <td><input type="text" class="mf-vendorName" value="${prefill?.vendorName||''}" placeholder="Vendor Name"/></td>
    <td><select class="mf-status">${mfStatusOptionsHtml(prefill?.status)}</select></td>
    <td><button class="dt-row-btn dt-btn-dup" onclick="mfDupRow(this)">Dup</button></td>
    <td><button class="dt-row-btn dt-btn-del" onclick="mfDelRow(this)">Del</button></td>
  `;
  tbody.appendChild(tr);
}

function mfDupRow(btn) {
  const tr = btn.closest('tr');
  mfAddRow({
    soNo: tr.querySelector('.mf-soNo').value,
    partyName: tr.querySelector('.mf-partyName').value,
    sku: tr.querySelector('.mf-sku').value,
    noOfPcs: tr.querySelector('.mf-noOfPcs').value,
    materialName: tr.querySelector('.mf-materialName').value,
    materialType: tr.querySelector('.mf-materialType').value,
    quantity: tr.querySelector('.mf-quantity').value,
    unit: tr.querySelector('.mf-unit').value,
    vendorName: tr.querySelector('.mf-vendorName').value,
    status: tr.querySelector('.mf-status').value
  });
}

function mfDelRow(btn) {
  const tbody = document.getElementById('merchFmsRowsBody');
  if (tbody.children.length <= 1) { showToast('At least 1 row required', 'error'); return; }
  btn.closest('tr').remove();
}

async function mfSubmit() {
  const errEl = document.getElementById('merchFmsErr');
  errEl.style.display = 'none';
  const rows = [];
  for (const tr of document.querySelectorAll('#merchFmsRowsBody tr')) {
    const soNo = tr.querySelector('.mf-soNo').value.trim();
    const status = tr.querySelector('.mf-status').value;
    if (!soNo || !status) {
      errEl.textContent = 'SO NO and Status are required in every row';
      errEl.style.display = 'block';
      return;
    }
    rows.push({
      soNo,
      partyName: tr.querySelector('.mf-partyName').value.trim(),
      sku: tr.querySelector('.mf-sku').value.trim(),
      noOfPcs: tr.querySelector('.mf-noOfPcs').value.trim(),
      materialName: tr.querySelector('.mf-materialName').value.trim(),
      materialType: tr.querySelector('.mf-materialType').value.trim(),
      quantity: tr.querySelector('.mf-quantity').value.trim(),
      unit: tr.querySelector('.mf-unit').value,
      vendorName: tr.querySelector('.mf-vendorName').value.trim(),
      status
    });
  }
  if (!rows.length) { errEl.textContent = 'At least 1 row required'; errEl.style.display = 'block'; return; }

  const btn = document.querySelector('#merchFmsActions .dt-btn-submit');
  btn.disabled = true; btn.textContent = 'Submitting...';
  try {
    const r = await api('/api/merch-fms/submit', 'POST', { rows });
    if (r.error) { errEl.textContent = r.error; errEl.style.display = 'block'; }
    else {
      showToast(`✅ ${r.count} row(s) sheet me add ho gaye!`);
      document.getElementById('merchFmsRowsBody').innerHTML = '';
      mfAddRow();
    }
  } catch (e) {
    errEl.textContent = 'Submit failed: ' + e.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Submit All →';
  }
}

// ── Fourth form: Production Merchandising FMS - Unit 2 (alag sheet, "Form" tab, COL C-K, Row 616+) ──
function mfAddRow3(prefill) {
  const tbody = document.getElementById('merchFmsRowsBody3');
  const tr = document.createElement('tr');
  tr.className = 'dt-row';
  tr.innerHTML = `
    <td><input type="text" class="mf3-soNo" value="${prefill?.soNo||''}" placeholder="SO NO"/></td>
    <td><input type="text" class="mf3-partyName" value="${prefill?.partyName||''}" placeholder="Party Name"/></td>
    <td><input type="text" class="mf3-sku" value="${prefill?.sku||''}" placeholder="SKU"/></td>
    <td><input type="number" class="mf3-noOfPcs" value="${prefill?.noOfPcs||''}" placeholder="0"/></td>
    <td><input type="text" class="mf3-materialName" value="${prefill?.materialName||''}" placeholder="Material Name"/></td>
    <td><input type="text" class="mf3-materialType" value="${prefill?.materialType||''}" placeholder="Material Type"/></td>
    <td><input type="text" class="mf3-quantity" value="${prefill?.quantity||''}" placeholder="Quantity"/></td>
    <td><select class="mf3-unit">${mfUnitOptionsHtml(prefill?.unit)}</select></td>
    <td><input type="text" class="mf3-vendorName" value="${prefill?.vendorName||''}" placeholder="Vendor Name"/></td>
    <td><select class="mf3-status">${mfStatusOptionsHtml(prefill?.status)}</select></td>
    <td><button class="dt-row-btn dt-btn-dup" onclick="mfDupRow3(this)">Dup</button></td>
    <td><button class="dt-row-btn dt-btn-del" onclick="mfDelRow3(this)">Del</button></td>
  `;
  tbody.appendChild(tr);
}

function mfDupRow3(btn) {
  const tr = btn.closest('tr');
  mfAddRow3({
    soNo: tr.querySelector('.mf3-soNo').value,
    partyName: tr.querySelector('.mf3-partyName').value,
    sku: tr.querySelector('.mf3-sku').value,
    noOfPcs: tr.querySelector('.mf3-noOfPcs').value,
    materialName: tr.querySelector('.mf3-materialName').value,
    materialType: tr.querySelector('.mf3-materialType').value,
    quantity: tr.querySelector('.mf3-quantity').value,
    unit: tr.querySelector('.mf3-unit').value,
    vendorName: tr.querySelector('.mf3-vendorName').value,
    status: tr.querySelector('.mf3-status').value
  });
}

function mfDelRow3(btn) {
  const tbody = document.getElementById('merchFmsRowsBody3');
  if (tbody.children.length <= 1) { showToast('At least 1 row required', 'error'); return; }
  btn.closest('tr').remove();
}

async function mfSubmit3() {
  const errEl = document.getElementById('merchFmsErr3');
  errEl.style.display = 'none';
  const rows = [];
  for (const tr of document.querySelectorAll('#merchFmsRowsBody3 tr')) {
    const soNo = tr.querySelector('.mf3-soNo').value.trim();
    const status = tr.querySelector('.mf3-status').value;
    if (!soNo || !status) {
      errEl.textContent = 'SO NO and Status are required in every row';
      errEl.style.display = 'block';
      return;
    }
    rows.push({
      soNo,
      partyName: tr.querySelector('.mf3-partyName').value.trim(),
      sku: tr.querySelector('.mf3-sku').value.trim(),
      noOfPcs: tr.querySelector('.mf3-noOfPcs').value.trim(),
      materialName: tr.querySelector('.mf3-materialName').value.trim(),
      materialType: tr.querySelector('.mf3-materialType').value.trim(),
      quantity: tr.querySelector('.mf3-quantity').value.trim(),
      unit: tr.querySelector('.mf3-unit').value,
      vendorName: tr.querySelector('.mf3-vendorName').value.trim(),
      status
    });
  }
  if (!rows.length) { errEl.textContent = 'At least 1 row required'; errEl.style.display = 'block'; return; }

  const btn = document.querySelector('#merchFmsActions3 .dt-btn-submit');
  btn.disabled = true; btn.textContent = 'Submitting...';
  try {
    const r = await api('/api/merch-fms-22godam/submit', 'POST', { rows });
    if (r.error) { errEl.textContent = r.error; errEl.style.display = 'block'; }
    else {
      showToast(`✅ ${r.count} row(s) sheet me add ho gaye!`);
      document.getElementById('merchFmsRowsBody3').innerHTML = '';
      mfAddRow3();
    }
  } catch (e) {
    errEl.textContent = 'Submit failed: ' + e.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Submit All →';
  }
}

// ── Second form: PRODUCTION MANAGMENT FMS - Unit 1 (Process FMS tab, COL A-F) ──
function mfNowTimestamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2,'0');
  return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function mfAddRow2(prefill) {
  const tbody = document.getElementById('merchFmsRowsBody2');
  const tr = document.createElement('tr');
  tr.className = 'dt-row';
  const ts = mfNowTimestamp();
  tr.innerHTML = `
    <td><span class="mf2-timestamp" style="font-size:12px;color:var(--muted-foreground);font-weight:600;white-space:nowrap">${ts}</span></td>
    <td><input type="text" class="mf2-docLink" value="${prefill?.docLink||''}" placeholder="Doc Link (URL)"/></td>
    <td><input type="number" class="mf2-actualQty" value="${prefill?.actualQty||''}" placeholder="0"/></td>
    <td><input type="text" class="mf2-designNumber" value="${prefill?.designNumber||''}" placeholder="Design Number"/></td>
    <td><input type="text" class="mf2-soNumber" value="${prefill?.soNumber||''}" placeholder="SO Number"/></td>
    <td><input type="text" class="mf2-partyName" value="${prefill?.partyName||''}" placeholder="Party Name"/></td>
    <td><button class="dt-row-btn dt-btn-dup" onclick="mfDupRow2(this)">Dup</button></td>
    <td><button class="dt-row-btn dt-btn-del" onclick="mfDelRow2(this)">Del</button></td>
  `;
  tbody.appendChild(tr);
}

function mfDupRow2(btn) {
  const tr = btn.closest('tr');
  mfAddRow2({
    docLink: tr.querySelector('.mf2-docLink').value,
    actualQty: tr.querySelector('.mf2-actualQty').value,
    designNumber: tr.querySelector('.mf2-designNumber').value,
    soNumber: tr.querySelector('.mf2-soNumber').value,
    partyName: tr.querySelector('.mf2-partyName').value
  });
}

function mfDelRow2(btn) {
  const tbody = document.getElementById('merchFmsRowsBody2');
  if (tbody.children.length <= 1) { showToast('At least 1 row required', 'error'); return; }
  btn.closest('tr').remove();
}

async function mfSubmit2() {
  const errEl = document.getElementById('merchFmsErr2');
  errEl.style.display = 'none';
  const rows = [];
  for (const tr of document.querySelectorAll('#merchFmsRowsBody2 tr')) {
    const soNumber = tr.querySelector('.mf2-soNumber').value.trim();
    if (!soNumber) {
      errEl.textContent = 'SO Number is required in every row';
      errEl.style.display = 'block';
      return;
    }
    rows.push({
      docLink: tr.querySelector('.mf2-docLink').value.trim(),
      actualQty: tr.querySelector('.mf2-actualQty').value.trim(),
      designNumber: tr.querySelector('.mf2-designNumber').value.trim(),
      soNumber,
      partyName: tr.querySelector('.mf2-partyName').value.trim()
    });
  }
  if (!rows.length) { errEl.textContent = 'At least 1 row required'; errEl.style.display = 'block'; return; }

  const btn = document.querySelector('#merchFmsActions2 .dt-btn-submit');
  btn.disabled = true; btn.textContent = 'Submitting...';
  try {
    const r = await api('/api/process-fms/submit', 'POST', { rows });
    if (r.error) { errEl.textContent = r.error; errEl.style.display = 'block'; }
    else {
      showToast(`✅ ${r.count} row(s) sheet me add ho gaye!`);
      document.getElementById('merchFmsRowsBody2').innerHTML = '';
      mfAddRow2();
    }
  } catch (e) {
    errEl.textContent = 'Submit failed: ' + e.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Submit All →';
  }
}

// ── Third form: PO (same database/spreadsheet as Merch FMS, "PO" tab, COL C-M) ──
function poAddRow(prefill) {
  const tbody = document.getElementById('poRowsBody');
  const tr = document.createElement('tr');
  tr.className = 'dt-row';
  tr.innerHTML = `
    <td><input type="text" class="po-orderBy" value="${prefill?.orderBy||''}" placeholder="Order By"/></td>
    <td><input type="text" class="po-partyName" value="${prefill?.partyName||''}" placeholder="Party Name"/></td>
    <td><input type="text" class="po-vendorName" value="${prefill?.vendorName||''}" placeholder="Vendor Name"/></td>
    <td><input type="text" class="po-soNumber" value="${prefill?.soNumber||''}" placeholder="SO Number"/></td>
    <td><input type="text" class="po-materialType" value="${prefill?.materialType||''}" placeholder="Material Type"/></td>
    <td><input type="text" class="po-styleNo" value="${prefill?.styleNo||''}" placeholder="Style No"/></td>
    <td><input type="text" class="po-qtyRequired" value="${prefill?.qtyRequired||''}" placeholder="Qty"/></td>
    <td><input type="text" class="po-price" value="${prefill?.price||''}" placeholder="Price"/></td>
    <td><button class="dt-row-btn dt-btn-dup" onclick="poDupRow(this)">Dup</button></td>
    <td><button class="dt-row-btn dt-btn-del" onclick="poDelRow(this)">Del</button></td>
  `;
  tbody.appendChild(tr);
}

function poDupRow(btn) {
  const tr = btn.closest('tr');
  poAddRow({
    orderBy: tr.querySelector('.po-orderBy').value,
    partyName: tr.querySelector('.po-partyName').value,
    vendorName: tr.querySelector('.po-vendorName').value,
    soNumber: tr.querySelector('.po-soNumber').value,
    materialType: tr.querySelector('.po-materialType').value,
    styleNo: tr.querySelector('.po-styleNo').value,
    qtyRequired: tr.querySelector('.po-qtyRequired').value,
    price: tr.querySelector('.po-price').value
  });
}

function poDelRow(btn) {
  const tbody = document.getElementById('poRowsBody');
  if (tbody.children.length <= 1) { showToast('At least 1 row required', 'error'); return; }
  btn.closest('tr').remove();
}

async function poSubmit() {
  const errEl = document.getElementById('poErr');
  errEl.style.display = 'none';
  const rows = [];
  for (const tr of document.querySelectorAll('#poRowsBody tr')) {
    const partyName = tr.querySelector('.po-partyName').value.trim();
    if (!partyName) {
      errEl.textContent = 'Party Name is required in every row';
      errEl.style.display = 'block';
      return;
    }
    rows.push({
      orderBy: tr.querySelector('.po-orderBy').value.trim(),
      partyName,
      vendorName: tr.querySelector('.po-vendorName').value.trim(),
      soNumber: tr.querySelector('.po-soNumber').value.trim(),
      materialType: tr.querySelector('.po-materialType').value.trim(),
      styleNo: tr.querySelector('.po-styleNo').value.trim(),
      qtyRequired: tr.querySelector('.po-qtyRequired').value.trim(),
      price: tr.querySelector('.po-price').value.trim()
    });
  }
  if (!rows.length) { errEl.textContent = 'At least 1 row required'; errEl.style.display = 'block'; return; }

  const btn = document.querySelector('#poActions .dt-btn-submit');
  btn.disabled = true; btn.textContent = 'Submitting...';
  try {
    const r = await api('/api/po/submit', 'POST', { rows });
    if (r.error) { errEl.textContent = r.error; errEl.style.display = 'block'; }
    else {
      showToast(`✅ ${r.count} row(s) sheet me add ho gaye!`);
      document.getElementById('poRowsBody').innerHTML = '';
      poAddRow();
      loadPOEntries();
    }
  } catch (e) {
    errEl.textContent = 'Submit failed: ' + e.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Submit All →';
  }
}

function poDocCellHtml(e) {
  const canUpload = window.IS_PO_ADMIN || window.IS_PO_FINANCE;
  const linkHtml = e.docUrl
    ? `<a href="${e.docUrl}" target="_blank" rel="noopener" class="btn btn-outline btn-sm" style="text-decoration:none">⬇ Download</a>
       <div style="font-size:10px;color:var(--faint);margin-top:2px">by ${e.uploadedBy||'—'} · ${e.uploadedAt||''}</div>`
    : `<span style="font-size:12px;color:var(--faint)">Not uploaded yet</span>`;
  if (!canUpload) return linkHtml;
  return `
    ${linkHtml}
    <div style="margin-top:6px;display:flex;gap:4px;align-items:center">
      <input type="file" class="po-doc-file" style="max-width:120px;font-size:11px"/>
      <button class="btn btn-outline btn-sm" onclick="poUploadDoc(${e.row}, this)">${e.docUrl?'Replace':'Upload'}</button>
    </div>
  `;
}

async function poUploadDoc(row, btn) {
  const wrap = btn.closest('td');
  const fileInput = wrap.querySelector('.po-doc-file');
  const file = fileInput.files[0];
  if (!file) { showToast('Please choose a file first', 'error'); return; }
  btn.disabled = true; btn.textContent = 'Uploading...';
  try {
    const token = localStorage.getItem('authToken');
    const fd = new FormData();
    fd.append('file', file);
    const opts = { method: 'POST', body: fd, credentials: 'include', headers: {} };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    const r = await fetch(`/api/po/${row}/upload-doc`, opts);
    const data = await r.json();
    if (data.error) { showToast(data.error, 'error'); }
    else { showToast('✅ PO document upload ho gaya!'); loadPOEntries(); }
  } catch (e) {
    showToast('Upload failed: ' + e.message, 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Upload';
  }
}

async function loadPOEntries() {
  const tbody = document.getElementById('poEntriesBody');
  const emptyEl = document.getElementById('poEntriesEmpty');
  try {
    const r = await api('/api/po/entries', 'GET');
    const entries = r.entries || [];
    if (!entries.length) {
      tbody.innerHTML = '';
      emptyEl.style.display = 'block';
      emptyEl.textContent = 'No PO entries yet.';
      return;
    }
    emptyEl.style.display = 'none';
    tbody.innerHTML = entries.map(e => `
      <tr>
        <td>${e.orderBy||''}</td>
        <td>${e.partyName||''}</td>
        <td>${e.vendorName||''}</td>
        <td>${e.soNumber||''}</td>
        <td>${e.materialType||''}</td>
        <td>${e.styleNo||''}</td>
        <td>${e.qtyRequired||''}</td>
        <td>${e.price||''}</td>
        <td>${poDocCellHtml(e)}</td>
      </tr>
    `).join('');
  } catch (e) {
    tbody.innerHTML = '';
    emptyEl.style.display = 'block';
    emptyEl.textContent = 'Load failed: ' + e.message;
  }
}

async function loadFMSTasks() {
  document.getElementById('fmsTasksRefreshBtn').style.display = 'block';
  const sel = document.getElementById('fmsTasksSelect');
  const stepsContainer = document.getElementById('fmsStepsContainer');
  const stepPanel = document.getElementById('fmsTaskStepPanel');
  const emptyEl = document.getElementById('fmsTasksEmpty');

  sel.innerHTML = '<option value="">Loading...</option>';
  stepsContainer.style.display = 'none';
  stepPanel.style.display = 'none';
  emptyEl.style.display = 'none';

  const list = await api('/api/fms-tasks');
  if (!list.length) {
    sel.innerHTML = '<option value="">-- No FMS available --</option>';
    emptyEl.style.display = 'block';
    return;
  }

  sel.innerHTML = '<option value="">-- Select an FMS --</option>' +
    list.map(f => `<option value="${f.id}">${f.fms_name || f.sheet_name}</option>`).join('');

  // Auto-select first
  if (list.length === 1) {
    sel.value = list[0].id;
    onFMSTasksSelect();
  }
}

async function onFMSTasksSelect() {
  const fmsId = document.getElementById('fmsTasksSelect').value;
  const stepsContainer = document.getElementById('fmsStepsContainer');
  const stepPanel = document.getElementById('fmsTaskStepPanel');

  if (!fmsId) {
    stepsContainer.style.display = 'none';
    stepPanel.style.display = 'none';
    return;
  }

  fmsTasksActiveFmsId = parseInt(fmsId);
  fmsTasksActiveStepId = null;
  window._fmsFilter = 'all';
  stepPanel.style.display = 'none';
  stepsContainer.style.display = 'block';

  document.getElementById('fmsStepsRail').innerHTML =
    '<div style="color:var(--muted-foreground);font-size:12px;padding:20px">Loading steps…</div>';

  const data = await api(`/api/fms-tasks/${fmsId}`);
  buildFMSSteps(data.steps || []);
}

// One card per step, in order, each carrying its own counts. The counts arrive
// with the steps from a single sheet read, so this costs nothing extra to draw.
function buildFMSSteps(steps) {
  window._fmsAllSteps = steps;
  const isAdmin = ME.role === 'admin';

  const cards = steps.map((s, i) => {
    const mine = isAdmin || s.isMyStep;
    const c = s.counts;
    // Pending and Overdue are split rather than added together: both are open
    // work, but only one of them is already late, and that is the number people
    // act on. In Progress sits with Pending - it is late only once its date has
    // passed, in which case it is counted as overdue anyway.
    const pend = c ? (c.pending + c.in_progress) : null;
    const over = c ? c.overdue : null;
    const done = c ? c.completed : null;
    const arrow = i < steps.length - 1 ? '<div class="fms-rail-arrow">→</div>' : '';
    return `
      <div class="fms-stepcard ${mine ? '' : 'locked'}" data-step="${s.id}"
           ${mine ? `onclick="selectFMSStep(${s.id})"` : ''}
           title="${mine ? 'Open this step' : 'Not your step'}">
        <div class="fms-stepcard-top">
          <span class="fms-stepcard-num">${s.step_order}</span>
          <span class="fms-stepcard-name">${dtEscape(fmsShortName(s.step_name))}</span>
        </div>
        <div class="fms-stepcard-counts">
          ${[['pending', 'pend', pend, 'Pending'], ['overdue', 'over', over, 'Overdue'], ['completed', 'done', done, 'Completed']].map(([f, cls, n, label]) =>
            `<div class="fms-count${mine ? ' go' : ''}"${mine ? ` onclick="event.stopPropagation();selectFMSStep(${s.id},'${f}')" title="Show the ${label.toLowerCase()} rows of this step"` : ''}>
              <div class="n ${cls}">${n === null ? '—' : n}</div><div class="l">${label}</div></div>`).join('')}
        </div>
      </div>${arrow}`;
  }).join('');

  // Sampling Unit has fourteen steps and Fabric Warehouse twelve. At the full
  // card size that is two screens of sideways scrolling, so the pipeline can
  // never be seen whole. Past eight steps the cards tighten up instead.
  const rail = document.getElementById('fmsStepsRail');
  rail.classList.toggle('compact', steps.length > 8);
  rail.innerHTML = cards;
}

// "STEP 1 — Sample handover to Vendor" reads as "Sample handover to Vendor" on
// a card that already shows the number in its own badge.
function fmsShortName(name) {
  return String(name || '').replace(/^\s*STEP\s*\d+\s*[—–-]\s*/i, '').trim() || String(name || '');
}

// A card opens its step with every row; one of its counts opens it showing just
// those rows - the filter pill below is set to match.
function selectFMSStep(stepId, filter) {
  fmsTasksActiveStepId = stepId;
  window._fmsFilter = filter || 'all';
  document.querySelectorAll('#fmsFilterPills .fms-pill').forEach(p =>
    p.classList.toggle('active', p.dataset.f === window._fmsFilter));
  const step = (window._fmsAllSteps || []).find(s => s.id === stepId) || null;
  window._fmsActiveStepData = step;

  document.querySelectorAll('.fms-stepcard').forEach(c =>
    c.classList.toggle('active', Number(c.dataset.step) === stepId));

  document.getElementById('fmsTaskStepName').textContent =
    step ? `STEP ${step.step_order} — ${fmsShortName(step.step_name)}` : '—';
  document.getElementById('fmsTaskStepDoers').textContent =
    '👤 ' + ((step?.doers || []).map(d => d.name).join(', ') || '—');

  const panel = document.getElementById('fmsTaskStepPanel');
  panel.style.display = 'block';
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Opening a step is the request to see its rows; a second click to load them
  // was only ever an extra step.
  loadFMSTaskRows();
}

function fmsSetFilter(f, el) {
  window._fmsFilter = f;
  document.querySelectorAll('#fmsFilterPills .fms-pill').forEach(p => p.classList.remove('active'));
  if (el) el.classList.add('active');
  renderFMSRows();
}

async function loadFMSTaskRows() {
  if (!fmsTasksActiveFmsId || !fmsTasksActiveStepId) return;
  const btn = document.getElementById('fmsTaskLoadBtn');
  btn.textContent = '⏳ Loading…';
  btn.disabled = true;
  document.getElementById('fmsTaskRowsContainer').innerHTML =
    '<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border)">Loading rows…</div>';

  const r = await api(`/api/fms-tasks/${fmsTasksActiveFmsId}/steps/${fmsTasksActiveStepId}/rows`);
  btn.textContent = 'Refresh';
  btn.disabled = false;
  if (r.error) { showToast(r.error, 'error'); return; }

  window._fmsCurrentRows = r.rows || [];
  window._fmsMeta = r;
  renderFMSRows();
}

const FMS_STATUS_LABEL = {
  pending: 'Pending', overdue: 'Overdue', completed: 'Completed', in_progress: 'In Progress',
};
const fmsStatusPill = (s) =>
  `<span class="fms-badge ${s}">${FMS_STATUS_LABEL[s] || s}</span>`;

// Filtering and searching happen here rather than on the server: the step's rows
// are already in memory, so a pill or a keystroke should not cost a sheet read.
function renderFMSRows() {
  const r = window._fmsMeta;
  const all = window._fmsCurrentRows || [];
  if (!r) return;

  const counts = r.counts || { pending: 0, overdue: 0, completed: 0, in_progress: 0, total: 0 };
  // Split the same way the cards do, so the header cannot appear to disagree
  // with the card the reader just clicked.
  document.getElementById('fmsTaskRowCount').innerHTML =
    `<b class="pend">${counts.pending + counts.in_progress}</b> Pending` +
    ` · <b class="over">${counts.overdue}</b> Overdue` +
    ` · <b class="done">${counts.completed}</b> Completed`;

  const f = window._fmsFilter || 'all';
  const q = (document.getElementById('fmsRowSearch')?.value || '').trim().toLowerCase();
  const rows = all.filter(row => {
    if (f === 'pending' && !(row.status === 'pending' || row.status === 'in_progress')) return false;
    if (f === 'overdue' && row.status !== 'overdue') return false;
    if (f === 'completed' && row.status !== 'completed') return false;
    if (!q) return true;
    return Object.values(row.data || {}).some(v => String(v || '').toLowerCase().includes(q));
  });

  const container = document.getElementById('fmsTaskRowsContainer');
  if (!rows.length) {
    container.innerHTML = `<div class="empty" style="background:var(--card);border-radius:var(--radius);border:1px solid var(--border);box-shadow:var(--shadow-xs);">
      ${all.length ? 'No rows match this filter.' : '✅ Nothing in this step yet.'}</div>`;
    return;
  }

  const colKeys = Object.keys(rows[0].data || {});
  const body = rows.map(row => {
    const ri = all.indexOf(row);
    const done = row.status === 'completed';
    return `<tr>
      <td>${fmsStatusPill(row.status)}</td>
      ${colKeys.map(k => `<td>${dtEscape(row.data[k] || '') || '—'}</td>`).join('')}
      <td>${done
        ? `<button class="fms-row-btn" onclick="openFMSViewModal(${ri})">View</button>`
        : `<button class="fms-row-btn" onclick="openFMSDoneModal(${ri})">Update</button>`}</td>
    </tr>`;
  }).join('');

  container.innerHTML = `
    <div class="fms-step-rows-table">
      <table>
        <thead><tr>
          <th>Status</th>
          ${colKeys.map(k => `<th>${dtEscape(k)}</th>`).join('')}
          <th>Action</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

// A completed row, read only: when it was planned, when it was done and by
// whom, and every column of the row this step shows.
function openFMSViewModal(rowIdx) {
  const row = (window._fmsCurrentRows || [])[rowIdx];
  if (!row) return;
  const stepName = (document.getElementById('fmsTaskStepName') || {}).textContent || '';
  document.getElementById('fmsViewTitle').textContent = 'Row details';
  document.getElementById('fmsViewSub').textContent = (stepName.trim() && stepName.trim() !== '—' ? stepName.trim() + ' · ' : '') + 'sheet row ' + row.sheetRowNumber;
  const line = (k, v, strong) => '<div style="display:grid;grid-template-columns:170px 1fr;gap:10px;padding:7px 0;border-bottom:1px solid var(--border)">'
    + '<div style="font-size:11.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted-foreground)">' + dtEscape(k) + '</div>'
    + '<div style="font-size:13.5px' + (strong ? ';font-weight:700' : '') + ';word-break:break-word">'
    + (/^https?:\/\//.test(String(v || '').trim())
        ? '<a href="' + dtEscape(String(v).trim()) + '" target="_blank" rel="noopener" style="color:var(--brand-deep)">Open link ↗</a>'
        : dtEscape(v || '') || '<span style="color:var(--faint)">—</span>')
    + '</div></div>';
  const top = [
    ['Status', FMS_STATUS_LABEL[row.status] || row.status, true],
    ['Planned', row.planValue],
    ['Done on (actual)', row.actualValue, true],
    ['Doer', row.rowDoerName],
  ];
  if (row.sheetStatus) top.push(['Sheet status', row.sheetStatus]);
  const shown = new Set(['Planned']);
  const rest = Object.entries(row.data || {}).filter(([k]) => !shown.has(k));
  document.getElementById('fmsViewBody').innerHTML = top.map(([k, v, s]) => line(k, v, s)).join('')
    + '<div style="margin:14px 0 4px;font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--brand-deep)">Row</div>'
    + rest.map(([k, v]) => line(k, v)).join('');
  document.getElementById('fmsViewModal').classList.add('open');
}

function openFMSDoneModal(rowIdx) {
  const row = window._fmsCurrentRows[rowIdx];
  if (!row) return;

  document.getElementById('fmsDoneFmsId').value = fmsTasksActiveFmsId;
  document.getElementById('fmsDoneStepId').value = fmsTasksActiveStepId;
  document.getElementById('fmsDoneRowNum').value = row.sheetRowNumber;
  document.getElementById('fmsDonePlanVal').value = row.planValue;
  document.getElementById('fmsDoneErr').style.display = 'none';
  document.getElementById('fmsDoneDelaySection').style.display = 'none';
  document.getElementById('fmsDoneDelayReason').value = '';

  // Show row data
  const colKeys = Object.keys(row.data);
  document.getElementById('fmsDoneRowPreview').innerHTML = colKeys.map(k =>
    `<div style="display:flex;gap:8px;margin-bottom:4px"><span style="font-size:11px;font-weight:600;color:var(--muted-foreground);min-width:120px;flex-shrink:0">${k}</span><span style="color:var(--foreground)">${row.data[k]||'—'}</span></div>`
  ).join('');

  // Set plan display
  document.getElementById('fmsDonePlanDisplay').textContent = row.planValue || '—';

  // The date this is being marked done on — the day, without the clock, which
  // is what anybody reading the row afterwards is looking for.
  const now = new Date();
  const pad = n => String(n).padStart(2,'0');
  const actualStr = `${pad(now.getDate())}/${pad(now.getMonth()+1)}/${now.getFullYear()}`;
  document.getElementById('fmsDoneActualDisplay').textContent = actualStr;

  // Where a sheet stamps the date itself off a checkbox, the app ticks the box
  // and the sheet does the writing. The date above is still the right answer,
  // but it is worth saying which hand writes it — quietly, under the box,
  // rather than in place of the date.
  const completeCol = (window._fmsActiveStepData || {}).complete_col || '';
  const noteEl = document.getElementById('fmsDoneActualNote');
  if (noteEl) {
    noteEl.textContent = completeCol ? `the sheet stamps this when "${completeCol}" is ticked` : '';
    noteEl.style.display = completeCol ? 'block' : 'none';
  }

  // Check delay: actual > plan = delayed
  const planVal = (row.planValue || '').trim();
  let isDelayed = false;
  try {
    // Try various date formats: DD-MM-YYYY, DD/MM/YYYY, YYYY-MM-DD, DD-MM-YYYY HH:MM:SS
    let planDate;
    const ddmmyyyy = planVal.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(.*)?$/);
    const yyyymmdd = planVal.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(.*)?$/);
    if (ddmmyyyy) {
      const [, d, m, y, time=''] = ddmmyyyy;
      planDate = new Date(`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}${time.replace(' ','T')||'T23:59:59'}`);
    } else if (yyyymmdd) {
      planDate = new Date(planVal);
    }
    if (planDate && !isNaN(planDate.getTime()) && now > planDate) isDelayed = true;
  } catch(e) {}

  document.getElementById('fmsDoneDelaySection').style.display = isDelayed ? 'block' : 'none';
  document.getElementById('fmsDoneDelayReason').value = '';

  // Populate extra input fields based on step configuration
  const activeStep = window._fmsActiveStepData;
  const extraRows = (activeStep && activeStep.extraRows) ? activeStep.extraRows.filter(r => r.col_letter) : [];
  const extraSection = document.getElementById('fmsDoneExtraSection');
  const extraFieldsEl = document.getElementById('fmsDoneExtraFields');
  if (extraRows.length > 0) {
    const inputStyle = 'width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);font-size:13px;font-family:var(--font-sans);outline:none;box-sizing:border-box';
    extraFieldsEl.innerHTML = extraRows.map((r, i) => {
      const label = r.label || r.row_label || r.col_letter || `Field ${i+1}`;
      let inputHtml;
      switch(r.field_type || 'text') {
        case 'number':
          inputHtml = `<input type="number" id="fmsExtra_${i}" placeholder="Enter number..." style="${inputStyle}"/>`;
          break;
        case 'date':
          inputHtml = `<input type="date" id="fmsExtra_${i}" style="${inputStyle}"/>`;
          break;
        case 'link':
          inputHtml = `<input type="url" id="fmsExtra_${i}" placeholder="https://..." style="${inputStyle}"/>`;
          break;
        case 'file':
          // Uploaded on save; the cell receives the Drive link.
          inputHtml = `<input type="file" id="fmsExtra_${i}" style="${inputStyle};padding:7px 10px"/>`;
          break;
        case 'dropdown': {
          const rawOpts = (r.dropdown_options || '').split(',').map(o => o.trim()).filter(Boolean);
          const optionsList = rawOpts.length
            ? rawOpts.map(o => `<option value="${o}">${o}</option>`).join('')
            : '<option value="">-- No options configured --</option>';
          inputHtml = `<select id="fmsExtra_${i}" style="${inputStyle};background:var(--card)"><option value="">-- Select --</option>${optionsList}</select>`;
          break;
        }
        default:
          inputHtml = `<input type="text" id="fmsExtra_${i}" placeholder="Enter value..." style="${inputStyle}"/>`;
      }
      const isRequired = !(r.required === 0 || r.required === false || r.required === '0');
      const requiredTag = isRequired
        ? '<span style="color:#ef4444">*</span>'
        : '<span style="color:var(--faint);font-size:10px;font-weight:600">(optional)</span>';
      return `<div style="margin-bottom:12px">
        <label style="font-size:12px;font-weight:600;color:var(--muted-foreground);display:block;margin-bottom:4px">${label} ${requiredTag} <span style="color:var(--faint);font-weight:400">(COL ${r.col_letter})</span></label>
        ${inputHtml}
      </div>`;
    }).join('');
    extraSection.style.display = 'block';
  } else {
    extraSection.style.display = 'none';
    extraFieldsEl.innerHTML = '';
  }

  document.getElementById('fmsDoneModal').classList.add('open');
}

// (delay reason is now a plain text input — no dropdown listener needed)

async function saveFMSDone() {
  const fmsId = document.getElementById('fmsDoneFmsId').value;
  const stepId = document.getElementById('fmsDoneStepId').value;
  const rowNum = document.getElementById('fmsDoneRowNum').value;
  const actualValue = document.getElementById('fmsDoneActualDisplay').textContent;
  const errEl = document.getElementById('fmsDoneErr');
  errEl.style.display = 'none';

  const delaySection = document.getElementById('fmsDoneDelaySection');
  let delayReason = '';
  if (delaySection.style.display !== 'none') {
    delayReason = document.getElementById('fmsDoneDelayReason').value.trim();
    if (!delayReason) { errEl.textContent = 'A delay reason is required!'; errEl.style.display = 'block'; return; }
  }

  const saveBtn = document.getElementById('fmsDoneSaveBtn') || document.querySelector('#fmsDoneModal .btn-green');
  saveBtn.textContent = '⏳ Saving...';
  saveBtn.disabled = true;

  // Collect extra input values — mandatory check only for `required` fields
  const activeStep = window._fmsActiveStepData;
  const extraRows = (activeStep && activeStep.extraRows) ? activeStep.extraRows.filter(r => r.col_letter) : [];
  for (let i = 0; i < extraRows.length; i++) {
    const r = extraRows[i];
    const isRequired = !(r.required === 0 || r.required === false || r.required === '0');
    const el = document.getElementById(`fmsExtra_${i}`);
    const val = el ? (el.type === 'file' ? (el.files && el.files.length ? 'file' : '') : el.value.trim()) : '';
    if (isRequired && !val) {
      const label = r.label || r.row_label || r.col_letter || `Field ${i+1}`;
      errEl.textContent = `"${label}" field is required!`;
      errEl.style.display = 'block';
      saveBtn.textContent = '💾 Save to Sheet';
      saveBtn.disabled = false;
      if (el) { el.style.border = '1.5px solid #ef4444'; el.focus(); }
      return;
    } else {
      if (el) el.style.border = '1.5px solid var(--border)';
    }
  }
  // rowId is what the server maps back to a column. The letter goes along only
  // so an older server still understands the request; the sheet may have moved
  // since this page loaded, and the row id survives that.
  const extraInputs = [];
  for (let i = 0; i < extraRows.length; i++) {
    const r = extraRows[i];
    const el = document.getElementById(`fmsExtra_${i}`);
    if (!el) continue;
    let value = '';
    if (el.type === 'file') {
      if (!el.files || !el.files.length) continue;
      saveBtn.textContent = '⏳ Uploading...';
      try {
        const fd = new FormData();
        fd.append('file', el.files[0]);
        const up = await fetch('/api/fms-tasks/upload', { method: 'POST', credentials: 'include', body: fd });
        const j = await up.json();
        if (!up.ok || j.error) throw new Error(j.error || 'Upload failed');
        value = j.url;
      } catch (err) {
        errEl.textContent = `Upload failed for "${r.label || r.col_letter}": ${err.message}`;
        errEl.style.display = 'block';
        saveBtn.textContent = '💾 Save to Sheet';
        saveBtn.disabled = false;
        return;
      }
    } else {
      value = el.value.trim();
    }
    if (value === '') continue;
    extraInputs.push({ rowId: r.id, colLetter: r.col_letter, value });
  }
  saveBtn.textContent = '⏳ Saving...';

  const r = await api(`/api/fms-tasks/${fmsId}/steps/${stepId}/done`, 'POST', {
    rowNumber: parseInt(rowNum),
    actualValue,
    delayReason,
    extraInputs
  });

  saveBtn.textContent = '💾 Save to Sheet';
  saveBtn.disabled = false;

  if (r.error) { errEl.textContent = r.error; errEl.style.display = 'block'; return; }

  closeModal('fmsDoneModal');
  // The tick can land and the row still not complete, when the sheet has no
  // formula left to answer it. Saying "Saved" then would be a lie the doer
  // only discovers when the row is still sitting there.
  if (r.warning) {
    showToast('⚠️ ' + r.warning, 'error', 12000);
  } else {
    showToast('✅ Saved to Google Sheet!');
  }
  // Reload rows
  loadFMSTaskRows();
}

// ══════════════════════════════════════════════════════
// BULK DELETE
// ══════════════════════════════════════════════════════
let _bdFromUserId = null;
let _bdDateTasks = [];

async function openBulkDeleteModal() {
  document.getElementById('bulkDeleteErr').style.display = 'none';
  document.getElementById('bdStep1').style.display = 'none';
  document.getElementById('bdStep2').style.display = 'none';
  document.getElementById('bdStep3').style.display = 'none';
  document.getElementById('bdCancelBtn').style.display = 'block';
  document.getElementById('bdDate').value = '';
  document.getElementById('bdTasksList').innerHTML = '';
  _bdFromUserId = null;
  _bdDateTasks = [];

  const isAdmin = ME.role === 'admin';
  const isHod = ME.role === 'hod';

  if (isAdmin || isHod) {
    const allUsers = await api('/api/users');
    const eligible = isAdmin
      ? allUsers
      : allUsers.filter(u => u.department === ME.department);
    document.getElementById('bdFromUser').innerHTML =
      '<option value="">-- Select user --</option>' +
      eligible.map(u=>`<option value="${u.id}">${u.name} — ${u.email} (${u.department||u.role})</option>`).join('');
    document.getElementById('bdStep1').style.display = 'block';

    // Checklist series section: admin only
    if (isAdmin) {
      document.getElementById('bdYearSection').style.display = 'block';
      // Populate user dropdown
      document.getElementById('bdYearUser').innerHTML =
        '<option value="">-- Select Employee --</option>' +
        eligible.filter(u => u.role !== 'admin').map(u=>`<option value="${u.id}" data-email="${u.email}">${u.name}</option>`).join('');
      document.getElementById('bdYearUserEmail').style.display = 'none';
      // Series picker reset
      _bdChkGroups = [];
      _bdChkSel.clear();
      document.getElementById('bdChkSearch').value = '';
      document.getElementById('bdChkList').innerHTML = '';
      document.getElementById('bdChkScope').value = 'all';
      document.getElementById('bdChkWrap').style.display = 'none';
      document.getElementById('bdChkEmpty').style.display = 'none';
    } else {
      document.getElementById('bdYearSection').style.display = 'none';
    }
  } else {
    _bdFromUserId = ME.id;
    document.getElementById('bdStep2').style.display = 'block';
    document.getElementById('bdYearSection').style.display = 'none';
  }
  document.getElementById('bulkDeleteModal').classList.add('open');
}

async function onBdFromChange() {
  const val = document.getElementById('bdFromUser').value;
  if (!val) return;
  _bdFromUserId = parseInt(val);
  document.getElementById('bdStep2').style.display = 'block';
  document.getElementById('bdDate').value = '';
  document.getElementById('bdStep3').style.display = 'none';
}

async function onBdDateChange() {
  const date = document.getElementById('bdDate').value;
  if (!date || !_bdFromUserId) return;

  document.getElementById('bulkDeleteErr').style.display = 'none';
  document.getElementById('bdTasksList').innerHTML = '<div style="padding:10px;color:var(--faint);font-size:13px">Loading...</div>';
  document.getElementById('bdStep3').style.display = 'block';
  document.getElementById('bdCancelBtn').style.display = 'none';
  document.getElementById('bdDateLabel').textContent = date;

  // Fetch tasks for this user on this date
  const [delData, chlData] = await Promise.all([
    api('/api/tasks?type=delegation'),
    api('/api/tasks?type=checklist')
  ]);

  const allTasks = [];
  const pick = (data, type) => {
    const list = data.grouped
      ? (data.grouped.find(g => g.userId === _bdFromUserId)?.tasks || [])
      : (data.tasks || []);
    list.forEach(t => { if (t.due_date === date) allTasks.push({...t, taskType: type}); });
  };
  pick(delData, 'delegation');
  pick(chlData, 'checklist');
  _bdDateTasks = allTasks;

  if (!allTasks.length) {
    document.getElementById('bdTasksList').innerHTML =
      '<div style="padding:12px;color:var(--faint);font-size:13px;text-align:center">No tasks on this date</div>';
    return;
  }

  document.getElementById('bdTasksList').innerHTML = allTasks.map((t,i) => `
    <div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--border)">
      <input type="checkbox" class="bd-cb" data-idx="${i}" checked
        style="width:15px;height:15px;accent-color:#dc2626;cursor:pointer;flex-shrink:0"/>
      <span style="font-size:13px;flex:1">${t.description||'—'}</span>
      <span style="font-size:11px;background:${t.status==='pending'?'#fef2f2':'#f0fdf4'};color:${t.status==='pending'?'#dc2626':'#16a34a'};padding:2px 7px;border-radius:8px;font-weight:600">${t.status}</span>
      <span style="font-size:11px;background:#eff6ff;color:#1d4ed8;padding:2px 7px;border-radius:8px;font-weight:600">${t.taskType}</span>
    </div>`).join('');
}

async function _doBulkDelete(tasks) {
  if (!tasks.length) {
    document.getElementById('bulkDeleteErr').textContent = 'No tasks selected';
    document.getElementById('bulkDeleteErr').style.display = 'block';
    return;
  }
  if (!await uiConfirm(`Are you sure you want to permanently delete ${tasks.length} task(s)?`)) return;

  let deleted = 0;
  for (const t of tasks) {
    const r = await api(`/api/tasks/${t.id}?type=${t.taskType}`, 'DELETE');
    if (!r.error) deleted++;
  }

  closeModal('bulkDeleteModal');
  showToast(`🗑 ${deleted} task(s) deleted!`);
  loadAllTasks();
}

async function bulkDeleteAll() { await _doBulkDelete(_bdDateTasks); }

async function bulkDeleteSelected() {
  const checked = [...document.querySelectorAll('.bd-cb:checked')];
  await _doBulkDelete(checked.map(cb => _bdDateTasks[parseInt(cb.dataset.idx)]).filter(Boolean));
}

// ── Checklist series (grouped) delete ──────────────────
// One "checklist" = an entire recurring series sharing the same name. The admin
// picks which ones to delete — the rest are left untouched.
let _bdChkGroups = [];
const _bdChkSel = new Set();

function bdChkKey(g) { return (g.description || '') + '||' + (g.frequency || ''); }

const _bdFreqLabel = Object.fromEntries(CHECKLIST_FREQS.map(f => [f.value, f.value === 'alternative_week' ? 'Alt. Week' : f.label]));

async function onBdYearUserChange() {
  const sel = document.getElementById('bdYearUser');
  const opt = sel.options[sel.selectedIndex];
  const email = opt?.dataset?.email || '';
  const emailDiv = document.getElementById('bdYearUserEmail');
  const emailText = document.getElementById('bdYearUserEmailText');
  if (opt?.value && email) {
    emailText.textContent = email;
    emailDiv.style.display = 'block';
  } else {
    emailDiv.style.display = 'none';
  }

  _bdChkGroups = [];
  _bdChkSel.clear();
  document.getElementById('bdChkSearch').value = '';
  document.getElementById('bdChkWrap').style.display = 'none';
  document.getElementById('bdChkEmpty').style.display = 'none';

  const userId = sel.value;
  if (!userId) return;

  document.getElementById('bdChkList').innerHTML = '<div style="padding:10px;color:var(--faint);font-size:13px">Loading…</div>';
  document.getElementById('bdChkWrap').style.display = 'block';

  const data = await api(`/api/tasks/checklist-groups?userId=${userId}`);
  if (data.error) {
    document.getElementById('bdChkList').innerHTML =
      `<div style="padding:10px;color:#dc2626;font-size:13px">Error: ${dtEscape(data.error)}</div>`;
    return;
  }

  _bdChkGroups = data.groups || [];
  if (!_bdChkGroups.length) {
    document.getElementById('bdChkWrap').style.display = 'none';
    document.getElementById('bdChkEmpty').style.display = 'block';
    return;
  }
  renderBdChecklistGroups();
}

function renderBdChecklistGroups() {
  const q = (document.getElementById('bdChkSearch')?.value || '').toLowerCase().trim();
  const list = document.getElementById('bdChkList');

  const rows = _bdChkGroups
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => !q || (g.description || '').toLowerCase().includes(q));

  if (!rows.length) {
    list.innerHTML = '<div style="padding:12px;color:var(--faint);font-size:13px;text-align:center">No matches found</div>';
    updateBdChkCount();
    return;
  }

  list.innerHTML = rows.map(({ g, i }) => {
    const key = bdChkKey(g);
    const checked = _bdChkSel.has(key) ? 'checked' : '';
    const freq = g.frequency ? (_bdFreqLabel[g.frequency] || g.frequency) : '—';
    const endTxt = g.end_date ? `End: ${g.end_date}` : `Last: ${g.last_date || '—'}`;
    return `
    <div style="display:flex;align-items:flex-start;gap:9px;padding:9px 10px;border-bottom:1px solid var(--border)">
      <input type="checkbox" class="bd-chk-cb" data-idx="${i}" ${checked} onchange="bdChkToggle(this)"
        style="width:15px;height:15px;accent-color:#dc2626;cursor:pointer;flex-shrink:0;margin-top:2px"/>
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:600;color:var(--foreground);word-break:break-word">${dtEscape(g.description || '—')}</div>
        <div style="font-size:11px;color:var(--muted-foreground);margin-top:3px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <span style="background:#eff6ff;color:#1d4ed8;padding:1px 7px;border-radius:8px;font-weight:600">${freq}</span>
          <span>${g.start_date || '—'} → ${g.last_date || '—'}</span>
          <span style="color:var(--faint)">·</span>
          <span>${endTxt}</span>
        </div>
      </div>
      <div style="text-align:right;flex-shrink:0;font-size:11px;line-height:1.6">
        <div style="font-weight:700;color:var(--foreground)">${g.total} tasks</div>
        <div style="color:#dc2626">${g.pending} pending</div>
        <div style="color:#16a34a">${g.completed} done</div>
      </div>
    </div>`;
  }).join('');

  updateBdChkCount();
}

function bdChkToggle(cb) {
  const g = _bdChkGroups[parseInt(cb.dataset.idx)];
  if (!g) return;
  const key = bdChkKey(g);
  if (cb.checked) _bdChkSel.add(key); else _bdChkSel.delete(key);
  updateBdChkCount();
}

function bdChkToggleAll(state) {
  // Applies only to the rows currently on screen (i.e. after the search filter)
  document.querySelectorAll('.bd-chk-cb').forEach(cb => {
    cb.checked = !!state;
    bdChkToggle(cb);
  });
}

function updateBdChkCount() {
  const el = document.getElementById('bdChkCount');
  if (!el) return;
  const selected = _bdChkGroups.filter(g => _bdChkSel.has(bdChkKey(g)));
  const tasks = selected.reduce((s, g) => s + (parseInt(g.total) || 0), 0);
  el.textContent = selected.length
    ? `${selected.length} selected (${tasks} tasks)`
    : `${_bdChkGroups.length} checklist mili`;
}

async function _runChecklistGroupDelete(groups) {
  const sel = document.getElementById('bdYearUser');
  const userId = sel.value;
  if (!userId) { uiAlert('Please select an employee first!'); return; }
  if (!groups.length) { uiAlert('Kam se kam ek checklist select karein!'); return; }

  const userName = sel.options[sel.selectedIndex].text;
  const scope = document.getElementById('bdChkScope').value;
  const scopeTxt = scope === 'future' ? 'Only pending tasks from today onward' : 'Entire checklist (history + future)';

  const names = groups.slice(0, 8).map(g => ` • ${g.description}`).join('\n')
    + (groups.length > 8 ? `\n • …aur ${groups.length - 8} aur` : '');
  const totalTasks = groups.reduce((s, g) => s + (parseInt(scope === 'future' ? g.upcoming : g.total) || 0), 0);

  const ok = await uiConfirm(
    `⚠️ CONFIRM DELETE\n\nEmployee: ${userName}\nScope: ${scopeTxt}\n\n${groups.length} checklists will be deleted:\n${names}\n\n≈ ${totalTasks} task rows will be permanently deleted!\n\nProceed?`
  );
  if (!ok) return;

  const result = await api('/api/tasks/checklist-group-delete', 'POST', {
    userId: parseInt(userId),
    scope,
    groups: groups.map(g => ({ description: g.description, frequency: g.frequency || '' }))
  });
  if (result.error) { uiAlert('Error: ' + result.error); return; }

  showToast(`🗑 ${result.deleted} checklist task(s) deleted — ${userName}`);
  _bdChkSel.clear();
  await onBdYearUserChange();   // list refresh — baaki checklists dikhti rahengi
  loadAllTasks();
}

async function deleteSelectedChecklists() {
  await _runChecklistGroupDelete(_bdChkGroups.filter(g => _bdChkSel.has(bdChkKey(g))));
}

async function deleteAllChecklists() {
  if (!_bdChkGroups.length) { uiAlert('No checklists found!'); return; }
  await _runChecklistGroupDelete(_bdChkGroups.slice());
}


// The admin "WhatsApp Reminder" preview/test panel was removed from All Tasks.
// The daily 10 AM job itself is untouched — it runs on the server's schedule,
// and /api/whatsapp/checklist-daily-preview and -run are still there for a
// manual trigger if one is ever needed again.

let _transferFromUserId = null;
let _transferDateTasks = [];

async function openNewTransferModal() {
  document.getElementById('transferErr').style.display = 'none';
  document.getElementById('transferStep1').style.display = 'none';
  document.getElementById('transferStep2').style.display = 'none';
  document.getElementById('transferStep3').style.display = 'none';
  document.getElementById('transferCancelBtn').style.display = 'block';
  document.getElementById('transferDate').value = '';
  document.getElementById('transferTasksListNew').innerHTML = '';
  document.getElementById('transferToUser').innerHTML = '<option value="">-- Select user --</option>';
  _transferFromUserId = null;
  _transferDateTasks = [];

  const isAdmin = ME.role === 'admin';
  const isHod = ME.role === 'hod';

  if (isAdmin || isHod) {
    const allUsers = await api('/api/users');
    const eligible = isAdmin
      ? allUsers
      : allUsers.filter(u => u.department === ME.department && u.id !== ME.id);
    document.getElementById('transferFromUser').innerHTML =
      '<option value="">-- Select user --</option>' +
      eligible.map(u=>`<option value="${u.id}">${u.name} (${u.department||u.role})</option>`).join('');
    document.getElementById('transferStep1').style.display = 'block';
  } else {
    _transferFromUserId = ME.id;
    document.getElementById('transferStep2').style.display = 'block';
  }
  document.getElementById('transferModal').classList.add('open');
}

async function onTransferFromChange() {
  const val = document.getElementById('transferFromUser').value;
  if (!val) return;
  _transferFromUserId = parseInt(val);
  document.getElementById('transferStep2').style.display = 'block';
  document.getElementById('transferDate').value = '';
  document.getElementById('transferStep3').style.display = 'none';
}

async function onTransferDateChange() {
  const date = document.getElementById('transferDate').value;
  if (!date || !_transferFromUserId) return;

  document.getElementById('transferErr').style.display = 'none';
  document.getElementById('transferTasksListNew').innerHTML =
    '<div style="padding:10px;color:var(--faint);font-size:13px">Loading...</div>';
  document.getElementById('transferStep3').style.display = 'block';
  document.getElementById('transferCancelBtn').style.display = 'none';
  document.getElementById('transferDateLabel').textContent = date;

  const [delData, chlData] = await Promise.all([
    api('/api/tasks?type=delegation'),
    api('/api/tasks?type=checklist')
  ]);

  const allTasks = [];
  const pick = (data, type) => {
    const list = data.grouped
      ? (data.grouped.find(g => g.userId === _transferFromUserId)?.tasks || [])
      : (data.tasks || []);
    // Anything not finished is transferable. Matching on status==='pending'
    // silently hid revised tasks, which are still open work someone has to do.
    list.forEach(t => { if (t.due_date === date && t.status !== 'completed') allTasks.push({...t, taskType: type}); });
  };
  pick(delData, 'delegation');
  pick(chlData, 'checklist');
  _transferDateTasks = allTasks;

  if (!allTasks.length) {
    document.getElementById('transferTasksListNew').innerHTML =
      '<div style="padding:12px;color:var(--faint);font-size:13px;text-align:center">No open tasks on this date</div>';
  } else {
    const pendingRes = await api('/api/transfers/pending-tasks');
    const pendingIds = new Set((pendingRes||[]).map(p=>`${p.task_type}_${p.task_id}`));
    document.getElementById('transferTasksListNew').innerHTML = allTasks.map((t,i) => {
      const isPending = pendingIds.has(`${t.taskType}_${t.id}`);
      return `<div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--border)">
        ${isPending
          ? `<span style="font-size:10px;background:#fef9c3;color:#92400e;padding:2px 7px;border-radius:10px;font-weight:600;border:1px solid #fde68a;white-space:nowrap">⏳ Sent</span>`
          : `<input type="checkbox" class="tr-date-cb" data-idx="${i}" checked
              style="width:15px;height:15px;accent-color:#7c3aed;cursor:pointer;flex-shrink:0"/>`}
        <span style="font-size:13px;flex:1">${t.description||'—'}</span>
        <span style="font-size:11px;background:#eff6ff;color:#1d4ed8;padding:2px 7px;border-radius:8px;font-weight:600">${t.taskType}</span>
      </div>`;
    }).join('');
  }

  const allUsers = await api('/api/users');
  const eligible = (ME.role === 'hod')
    ? allUsers.filter(u => u.department === ME.department && u.id !== _transferFromUserId)
    : allUsers.filter(u => u.id !== _transferFromUserId);
  document.getElementById('transferToUser').innerHTML =
    '<option value="">-- Select user --</option>' +
    eligible.map(u=>`<option value="${u.id}">${u.name} (${u.department||u.role})</option>`).join('');
}

async function _doTransfer(tasks) {
  const err = document.getElementById('transferErr');
  err.style.display = 'none';
  const toUserId = document.getElementById('transferToUser').value;
  if (!toUserId) { err.textContent='Please select a "Transfer To" user'; err.style.display='block'; return; }
  if (!tasks.length) { err.textContent='No tasks selected'; err.style.display='block'; return; }
  const r = await api('/api/transfers','POST',{
    tasks: tasks.map(t => ({ taskId: t.id, taskType: t.taskType })),
    toUserId: parseInt(toUserId)
  });
  if (r.error) { err.textContent = r.error; err.style.display='block'; return; }
  closeModal('transferModal');
  if (r.count > 0) showToast(`✅ ${r.count} transfer request(s) sent for approval!`);
  else showToast('⚠️ All tasks already have a pending transfer request!', 'error');
  loadTransferBadge();
}

async function submitTransferAll() { await _doTransfer(_transferDateTasks); }
async function submitTransferSelected() {
  const checked = [...document.querySelectorAll('.tr-date-cb:checked')];
  await _doTransfer(checked.map(cb => _transferDateTasks[parseInt(cb.dataset.idx)]).filter(Boolean));
}

async function loadTransferBadge() {
  if (ME.role !== 'admin' && ME.role !== 'hod') return;
  try {
    const d = await api('/api/transfers/count');
    const badge = document.getElementById('transferBadge');
    if (badge) { badge.textContent = d.count||0; badge.style.display = d.count>0 ? 'flex' : 'none'; }
    const tabBadge = document.getElementById('apprTransferBadge');
    if (tabBadge) {
      if ((d.count||0) > 0) { tabBadge.textContent = d.count; tabBadge.style.display = 'inline-block'; }
      else tabBadge.style.display = 'none';
    }
  } catch(e) {}
}

async function loadTransferApprovals() {
  const container = document.getElementById('transferApprovalsContent');
  if (!container) return;
  const transfers = await api('/api/transfers');
  if (!transfers.length) { container.innerHTML=`<div class="empty">✅ No pending transfer requests!</div>`; return; }
  container.innerHTML = `
    <table>
      <thead><tr><th>Task</th><th>Type</th><th>From</th><th>To</th><th>Requested By</th><th>Date</th><th>Action</th></tr></thead>
      <tbody>
        ${transfers.map(t=>`<tr>
          <td style="font-size:12px;max-width:180px">${t.description}</td>
          <td><span class="status-badge pending" style="font-size:10px">${t.task_type}</span></td>
          <td style="font-weight:600">${t.fromUserName}</td>
          <td style="color:#7c3aed;font-weight:600">${t.toUserName}</td>
          <td style="color:var(--muted-foreground);font-size:12px">${t.requestedByName}</td>
          <td style="color:var(--muted-foreground);font-size:12px">${new Date(t.created_at).toLocaleDateString('en-IN')}</td>
          <td>
            <button class="action-btn done" onclick="handleTransfer(${t.id},'approved')">✅ Approve</button>
            <button class="action-btn delete" style="margin-left:4px" onclick="handleTransfer(${t.id},'rejected')">❌ Reject</button>
          </td>
        </tr>`).join('')}
      </tbody>
    </table>`;
}

async function handleTransfer(id, action) {
  const note = action === 'rejected' ? await uiPrompt('Reason (optional):') : '';
  await api(`/api/transfers/${id}`,'PUT',{ action, note: note||'' });
  showToast(action === 'approved' ? '✅ Transfer approved!' : '❌ Transfer rejected!');
  loadTransferApprovals();
  loadTransferBadge();
}

// ══════════════════════════════════════════════════════
// 🏢 CLIENT MASTER (admin)
// ══════════════════════════════════════════════════════

async function loadClients(){
  const wrap = document.getElementById('cmListWrap');
  wrap.innerHTML = '<div class="empty">Loading projects…</div>';
  CM_OPEN_ID = null;
  try {
    const clients = await api('/api/clients');
    if (!clients || !clients.length) {
      wrap.innerHTML = '<div class="empty">No projects yet — add one above.</div>';
      return;
    }
    let html = '';
    for (const c of clients) {
      const safeName = dtEscape(c.name);
      html += `<div class="cm-client-row" data-cm-id="${c.id}">
        <div class="cm-client-info">
          <span class="cm-client-name">${safeName}</span>
        </div>
        <button class="cm-client-del" onclick="cmDelete(${c.id},'${safeName}')">Remove</button>
      </div>`;
    }
    wrap.innerHTML = html;
  } catch(e) {
    wrap.innerHTML = '<div class="empty">Failed to load projects</div>';
  }
}

async function cmAdd(){
  const inp = document.getElementById('cmNewClient');
  const name = inp.value.trim();
  if (!name) { showToast('Enter project name', 'error'); return; }
  try {
    const r = await api('/api/clients', 'POST', { name });
    if (r.error) showToast(r.error, 'error');
    else { showToast('✅ Project added'); inp.value = ''; loadClients(); }
  } catch(e) { showToast('Failed to add', 'error'); }
}

async function cmDelete(id, name){
  if (!await uiConfirm(`Remove client "${name}"?`)) return;
  try {
    await api('/api/clients/' + id, 'DELETE');
    showToast('🗑 Project removed');
    loadClients();
  } catch(e) { showToast('Failed to delete', 'error'); }
}

// Download sample CSV
function cmDownloadSample() {
  const csv = `client_name\nVibes\nCCIS\nParty Walls\nA1 India\nKala Textiles`;
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download = 'projects_sample.csv';
  a.click();
  showToast('✅ Sample downloaded');
}

// Bulk upload clients via CSV
async function cmBulkUpload() {
  const fileInput = document.getElementById('cmBulkFile');
  const file = fileInput.files[0];
  if (!file) { showToast('Choose a CSV file first', 'error'); return; }

  try {
    const text = await file.text();
    // Parse: split by newlines, take first column (handles plain list or CSV with header)
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l);
    if (!lines.length) { showToast('CSV file is empty', 'error'); return; }

    // Skip first row if it looks like a header. Old client_* spellings stay accepted so CSVs made before the rename still import.
    let names = lines.map(line => line.split(',')[0].trim().replace(/^["']|["']$/g, ''));
    const firstLower = (names[0] || '').toLowerCase();
    if (['client_name', 'name', 'client name', 'clients', 'unit_name', 'unit name', 'units', 'project_name', 'project name', 'projects'].includes(firstLower)) {
      names = names.slice(1);
    }
    names = names.filter(n => n);
    if (!names.length) { showToast('No valid project names found in CSV', 'error'); return; }

    if (!await uiConfirm(`Upload ${names.length} client${names.length===1?'':'s'} from CSV?`, { danger: false })) return;

    const r = await api('/api/clients/bulk', 'POST', { names });
    if (r.error) { showToast(r.error, 'error'); return; }

    let msg = `✅ Added ${r.added} client${r.added===1?'':'s'}`;
    if (r.skipped) msg += ` · ⚠️ ${r.skipped} duplicate${r.skipped===1?'':'s'} skipped`;
    showToast(msg);

    // Show details if any skipped
    if (r.skipped && r.skippedNames && r.skippedNames.length) {
      console.log('Skipped (already exist):', r.skippedNames.join(', '));
    }
    fileInput.value = '';
    loadClients();
  } catch(e) {
    showToast('Failed to upload: ' + e.message, 'error');
  }
}

// ══════════════════════════════════════════════════════
// 🧑‍💼 RECRUITMENT
// Candidates being interviewed, and the letters sent to them. The HR page next
// door is the other half — people already employed.
//
// Changing a status is the only thing that emails anybody, so it lives in its
// own dialog rather than being a field on the edit form: it is a decision, and
// a stray keystroke should not tell somebody they were rejected.
// ══════════════════════════════════════════════════════
const HRM_STATUS_COLOUR = {
  'Applied':     ['#f1f5f9', '#475569'],
  'Scheduled':   ['#dbeafe', '#1e40af'],
  'Rescheduled': ['#fef3c7', '#92400e'],
  'Selected':    ['#d1fae5', '#065f46'],
  'Rejected':    ['#fee2e2', '#991b1b'],
  'Offer Sent':  ['#ede9fe', '#5b21b6'],
};
// Which statuses write to the candidate, so the dialog can say so honestly
// instead of offering a tick box that does nothing.
const HRM_STATUS_MAILS = { Rescheduled: true, Selected: true, Onboarding: true, Rejected: true };

let HRM_ROWS = [];
let HRM_JOIN = null;
let _hrmSearchTimer = null;
function hrmDebounced(){ clearTimeout(_hrmSearchTimer); _hrmSearchTimer = setTimeout(loadHrm, 300); }

const hrmPill = (status) => {
  const [bg, fg] = HRM_STATUS_COLOUR[status] || ['#f1f5f9', '#334155'];
  return `<span style="background:${bg};color:${fg};font-size:11.5px;font-weight:700;padding:3px 10px;border-radius:6px;white-space:nowrap">${dtEscape(status)}</span>`;
};

// "2026-10-02" → "02 Oct 2026". Empty stays a dash rather than "Invalid Date".
function hrmDate(d){
  if (!d) return '—';
  const dt = new Date(String(d).slice(0,10) + 'T00:00:00');
  if (isNaN(dt)) return dtEscape(String(d));
  return dt.toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });
}
function hrmTime(t){
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '').trim());
  if (!m) return '';
  let h = Number(m[1]); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12;
  return `${h}:${m[2]} ${ap}`;
}

async function loadHrm(){
  const body = document.getElementById('hrmBody');
  const tiles = document.getElementById('hrmTiles');
  if (!body) return;
  body.innerHTML = '<tr><td colspan="8" class="empty">Loading…</td></tr>';

  const params = new URLSearchParams();
  const q = document.getElementById('hrmSearch').value.trim();
  const st = document.getElementById('hrmStatusFilter').value;
  if (q) params.set('q', q);
  if (st) params.set('status', st);

  try {
    const [rows, stats] = await Promise.all([
      api('/api/hrm/candidates' + (params.toString() ? '?' + params : '')),
      api('/api/hrm/stats'),
    ]);
    if (rows.error) { body.innerHTML = `<tr><td colspan="8" class="empty">${dtEscape(rows.error)}</td></tr>`; return; }
    HRM_ROWS = Array.isArray(rows) ? rows : [];

    const tile = (label, value, sub, tone) => {
      const col = tone === 'warn' ? '#dc2626' : tone === 'good' ? '#16a34a' : 'var(--foreground)';
      return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:8px">${label}</div>
        <div style="font-size:23px;font-weight:800;line-height:1;color:${col}">${value}</div>
        ${sub ? `<div style="font-size:11.5px;color:var(--faint);margin-top:6px">${sub}</div>` : ''}
      </div>`;
    };
    const s = stats || {};
    const by = s.byStatus || {};
    tiles.innerHTML =
      tile('Candidates', Number(s.total||0).toLocaleString('en-IN'), 'in the pipeline') +
      tile('Interviews ahead', Number(s.upcoming||0), 'scheduled from today') +
      tile('Selected', Number(by['Selected']||0), null, 'good') +
      tile('Rejected', Number(by['Rejected']||0)) +
      tile('Mail failed', Number(s.failedEmails||0), s.failedEmails ? 'open Sent mail to retry' : 'none', s.failedEmails ? 'warn' : null);

    // A letter that never arrived is the kind of thing nobody notices until a
    // candidate does not turn up, so it is said on the page, not only in a log.
    const note = document.getElementById('hrmNote');
    if (note) {
      if (s.failedEmails) {
        note.innerHTML = `⚠ ${s.failedEmails} letter${s.failedEmails===1?'':'s'} could not be sent. Open <b>Sent mail</b> to see why and send again.`;
        note.style.color = '#92400e';
        note.style.display = 'block';
      } else note.style.display = 'none';
    }

    if (!HRM_ROWS.length) {
      body.innerHTML = `<tr><td colspan="8" class="empty">No candidates yet — use <b>+ Schedule Interview</b>.</td></tr>`;
      return;
    }
    body.innerHTML = HRM_ROWS.map((c, i) => {
      // A rescheduled interview shows the new time; the original is no longer
      // when anybody is meeting.
      const d = c.reschedule_date || c.interview_date;
      const t = c.reschedule_date ? c.reschedule_time : c.interview_time;
      const moved = c.reschedule_date ? ' <span style="font-size:10.5px;color:var(--faint)">(moved)</span>' : '';
      return `<tr>
        <td>
          <b>${dtEscape(c.name)}</b>${moved}
          <div style="font-size:11.5px;color:var(--faint)">${[c.email, c.phone].filter(Boolean).map(dtEscape).join(' · ')}</div>
          ${c.cv_name ? `<a href="/api/hrm/joining-file/${c.id}/cv" target="_blank"
              style="font-size:11.5px;color:var(--brand-deep);text-decoration:none">⬇ CV</a>` : ''}
          ${c.resume_link ? `<a href="${dtEscape(c.resume_link)}" target="_blank" rel="noopener"
              style="font-size:11.5px;color:var(--brand-deep);text-decoration:none;margin-left:${c.cv_name ? '8px' : '0'}">↗ Resume</a>` : ''}
        </td>
        <td style="font-size:13px">${dtEscape(c.profile_position || '—')}
          ${(() => { const bits = [c.location, c.expected_salary ? 'Exp. ' + c.expected_salary : '',
              c.notice_period ? 'Notice ' + c.notice_period : '', c.source ? 'via ' + c.source : ''].filter(Boolean);
            return bits.length ? `<div style="font-size:11.5px;color:var(--faint)">${dtEscape(bits.join(' · '))}</div>` : ''; })()}</td>
        <td style="font-size:13px;white-space:nowrap">${hrmDate(d)}${t ? `<div style="font-size:11.5px;color:var(--faint)">${hrmTime(t)}</div>` : ''}</td>
        <td>${hrmPill(c.status)}</td>
        <td style="font-size:13px;white-space:nowrap">${hrmDate(c.joining_date)}</td>
        <td style="white-space:nowrap">${hrmJoinCell(c)}</td>
        <td style="white-space:nowrap">${hrmOfferCell(c)}</td>
        <td style="white-space:nowrap">
          <button class="action-btn" onclick="openHrmStatus(${i})">Status</button>
          <button class="action-btn" style="margin-left:6px" onclick="openHrmCandidate(${i})">Edit</button>
          <button class="action-btn delete" style="margin-left:6px" onclick="deleteHrmCandidate(${c.id})">Delete</button>
        </td>
      </tr>`;
    }).join('');
  } catch (e) {
    body.innerHTML = `<tr><td colspan="8" class="empty">Could not load candidates — ${dtEscape(e.message||'unknown error')}</td></tr>`;
  }
}

// ── Add / edit ────────────────────────────────────────
function openHrmCandidate(idx){
  const c = (idx === undefined || idx === null) ? null : HRM_ROWS[idx];
  document.getElementById('hrmModalTitle').textContent = c ? 'Edit Candidate' : 'Schedule Interview';
  // A file input cannot be filled in from here, so say what is already on file
  // and let a new pick replace it.
  const cvBox = document.getElementById('hrmCv');
  if (cvBox) cvBox.value = '';
  const have = document.getElementById('hrmCvHave');
  if (have) {
    have.textContent = c && c.cv_name ? '\u2713 on file: ' + c.cv_name + ' \u2014 choosing another replaces it' : '';
    have.style.display = c && c.cv_name ? 'block' : 'none';
  }
  document.getElementById('hrmEditId').value = c ? c.id : '';
  const set = (id, v) => { document.getElementById(id).value = v || ''; };
  set('hrmName', c?.name); set('hrmEmail', c?.email); set('hrmPhone', c?.phone);
  set('hrmPosition', c?.profile_position); set('hrmDate', c?.interview_date);
  set('hrmTime', c?.interview_time);
  set('hrmSalary', c?.salary); set('hrmJoining', c?.joining_date); set('hrmNotes', c?.notes);
  set('hrmIntvEmail', c?.interviewer_email);
  set('hrmLocation', c?.location); set('hrmNotice', c?.notice_period); set('hrmSource', c?.source);
  set('hrmExpSalary', c?.expected_salary); set('hrmResumeLink', c?.resume_link);
  document.getElementById('hrmSendEmail').checked = !c;
  // Editing never emails — only adding, and only then because an invitation is
  // the point of adding somebody.
  document.getElementById('hrmSendWrap').style.display = c ? 'none' : 'flex';
  // The line under it explains that tick and nothing else, so it goes too -
  // on the edit form it was left behind, explaining a box that was not there.
  const sendHint = document.getElementById('hrmSendHint');
  if (sendHint) sendHint.style.display = c ? 'none' : 'block';
  // Salary and joining date have no answer yet when the first interview is
  // being booked — asking for them there is asking somebody to guess.
  document.getElementById('hrmLaterFields').style.display = c ? 'grid' : 'none';
  document.getElementById('hrmErr').style.display = 'none';
  document.getElementById('hrmModal').classList.add('open');
}

// Saving takes a few seconds, because the dialog stays open until the
// invitation and the interviewer's copy have actually gone out. While nothing
// appeared to happen the obvious thing to do was press Save again — and that
// sent both letters twice. The button now says what it is doing and will not
// take a second press; the server refuses a repeat as well.
let HRM_SAVING = false;
function hrmBusy(btn, label) {
  if (!btn) return () => {};
  const was = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  return () => { btn.disabled = false; btn.textContent = was; };
}

async function saveHrmCandidate(btn){
  if (HRM_SAVING) return;
  HRM_SAVING = true;
  const done = hrmBusy(btn, 'Saving…');
  try { await hrmWriteCandidate(); }
  finally { HRM_SAVING = false; done(); }
}

async function hrmWriteCandidate(){
  const err = document.getElementById('hrmErr');
  err.style.display = 'none';
  const val = id => document.getElementById(id).value.trim();
  const id = document.getElementById('hrmEditId').value;
  const body = {
    name: val('hrmName'), email: val('hrmEmail'), phone: val('hrmPhone'),
    profile_position: val('hrmPosition'), interview_date: val('hrmDate'),
    interview_time: val('hrmTime'),
    interviewer_email: val('hrmIntvEmail'),
    salary: val('hrmSalary'), joining_date: val('hrmJoining'), notes: val('hrmNotes'),
    location: val('hrmLocation'), notice_period: val('hrmNotice'), source: val('hrmSource'),
    expected_salary: val('hrmExpSalary'), resume_link: val('hrmResumeLink'),
    sendEmail: document.getElementById('hrmSendEmail').checked,
  };
  if (!body.name) { err.textContent = 'Name is required'; err.style.display = 'block'; return; }

  // Sent as a form rather than JSON: there may be a CV with it, and a file
  // does not fit down a JSON request without being turned into text first.
  const fd = new FormData();
  for (const [k, v] of Object.entries(body)) fd.append(k, v === null || v === undefined ? '' : v);
  const cvFile = document.getElementById('hrmCv')?.files?.[0];
  if (cvFile) {
    if (cvFile.size > 4 * 1024 * 1024) {
      err.textContent = `That CV is ${Math.round(cvFile.size / 1024 / 1024)} MB. The limit is 4 MB \u2014 `
        + 'save it as a PDF and try again.';
      err.style.display = 'block';
      return;
    }
    fd.append('cv', cvFile);
  }
  const token = localStorage.getItem('authToken');
  const res = await fetch('/api/hrm/candidates' + (id ? '/' + id : ''), {
    method: id ? 'PUT' : 'POST',
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    credentials: 'include',
    body: fd,
  });
  let r;
  try { r = await res.json(); } catch (e) { r = { error: 'HTTP ' + res.status }; }
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
  closeModal('hrmModal');
  // The server recognised this as the same save arriving twice. Nothing was
  // written again and nobody was emailed again, so say that rather than
  // reporting a send that never happened.
  if (r.duplicate) { showToast('✅ Already saved a moment ago — nothing was sent twice'); loadHrm(); return; }
  // The letters have already gone by the time this reply arrives, so it can
  // say how they went rather than promising to find out.
  if (!r.sending) {
    showToast('✅ Saved');
  } else {
    const bits = [r.emailed ? 'invitation sent' : 'invitation FAILED (' + (r.emailError || 'see Sent mail') + ')'];
    if (body.interviewer_email) {
      bits.push(r.interviewerEmailed ? 'interviewer told'
        : 'interviewer NOT told (' + (r.interviewerError || 'see Sent mail') + ')');
    }
    const allOk = r.emailed && (!body.interviewer_email || r.interviewerEmailed);
    showToast((allOk ? '✅ Candidate added — ' : '⚠️ Candidate added — ') + bits.join(', '),
      allOk ? 'success' : 'error', allOk ? 3500 : 10000);
  }
  loadHrm();
}


// ── Bulk upload ───────────────────────────────────────
// The template comes from the server, so its dropdown always offers the
// statuses the app knows. An upload is checked first and saved only on Import.
async function hrmBulkTemplate() {
  const token = localStorage.getItem('authToken');
  const r = await fetch('/api/hrm/candidates/template', {
    credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!r.ok) return showToast('\u26a0\ufe0f Could not download the template', 'error');
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'Recruitment bulk upload.xlsx';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function openHrmBulk() {
  document.getElementById('hrmBulkFile').value = '';
  document.getElementById('hrmBulkErr').style.display = 'none';
  document.getElementById('hrmBulkResult').innerHTML = '';
  document.getElementById('hrmBulkImport').style.display = 'none';
  document.getElementById('hrmBulkModal').classList.add('open');
}

async function hrmBulkSend(btn, check) {
  const err = document.getElementById('hrmBulkErr');
  const out = document.getElementById('hrmBulkResult');
  const imp = document.getElementById('hrmBulkImport');
  err.style.display = 'none';
  const file = document.getElementById('hrmBulkFile').files[0];
  if (!file) { err.textContent = 'Choose the filled-in template first.'; err.style.display = 'block'; return; }
  const done = hrmBusy(btn, check ? 'Checking\u2026' : 'Importing\u2026');
  try {
    const fd = new FormData();
    fd.append('file', file);
    const token = localStorage.getItem('authToken');
    const r = await fetch('/api/hrm/candidates/bulk' + (check ? '?check=1' : ''), {
      method: 'POST', credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd });
    let d = {};
    try { d = await r.json(); } catch (_) { d = { error: 'HTTP ' + r.status }; }
    if (d.error) { err.textContent = d.error; err.style.display = 'block'; imp.style.display = 'none'; return; }

    const bad = d.rows.filter(x => x.problems.length);
    const noted = d.rows.filter(x => !x.problems.length && x.notes.length);
    const line = (x, what, colour) => '<div style="font-size:12.5px;padding:5px 0;border-bottom:1px solid var(--border)">'
      + '<b>Row ' + x.row + '</b> \u00b7 ' + dtEscape(x.name) + ' \u2014 <span style="color:' + colour + '">'
      + dtEscape(what.join('; ')) + '</span></div>';
    const head = check
      ? '<div style="font-size:14px;font-weight:700;margin-bottom:8px">' + d.ready + ' of ' + d.total
        + ' rows ready to import' + (bad.length ? ', ' + bad.length + ' will be skipped' : '') + '</div>'
      : '<div style="font-size:14px;font-weight:700;margin-bottom:8px;color:#15803d">\u2705 ' + d.added
        + ' candidate' + (d.added === 1 ? '' : 's') + ' added' + (d.skipped ? ', ' + d.skipped + ' skipped' : '') + '</div>';
    out.innerHTML = head
      + (bad.length ? '<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#b91c1c;margin:10px 0 4px">Skipped</div>'
        + bad.map(x => line(x, x.problems, '#b91c1c')).join('') : '')
      + (noted.length ? '<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#92400e;margin:10px 0 4px">Imported, with a change</div>'
        + noted.map(x => line(x, x.notes, '#92400e')).join('') : '');
    if (check) {
      imp.textContent = 'Import ' + d.ready + ' candidate' + (d.ready === 1 ? '' : 's');
      imp.style.display = d.ready ? '' : 'none';
    } else {
      imp.style.display = 'none';
      document.getElementById('hrmBulkFile').value = '';
      loadHrm();
    }
  } finally { done(); }
}

async function deleteHrmCandidate(id){
  if (!await uiConfirm('Delete this candidate? Their sent-mail history stays.')) return;
  const r = await api('/api/hrm/candidates/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error);
  showToast('🗑 Candidate deleted');
  loadHrm();
}

// ── Status ────────────────────────────────────────────
function openHrmStatus(idx){
  const c = HRM_ROWS[idx];
  if (!c) return;
  document.getElementById('hrmStatusId').value = c.id;
  document.getElementById('hrmStatusTitle').textContent = 'Change Status';
  document.getElementById('hrmStatusWho').innerHTML =
    `<b>${dtEscape(c.name)}</b> · ${dtEscape(c.email)}${c.profile_position ? ' · ' + dtEscape(c.profile_position) : ''}`;
  document.getElementById('hrmStatusPick').value = c.status || 'Scheduled';
  document.getElementById('hrmReschedDate').value = c.reschedule_date || '';
  document.getElementById('hrmReschedTime').value = c.reschedule_time || '';
  document.getElementById('hrmReschedReason').value = c.reschedule_reason || '';
  document.getElementById('hrmJoinDate').value = c.joining_date || '';
  document.getElementById('hrmStatusSendEmail').checked = true;
  document.getElementById('hrmStatusErr').style.display = 'none';
  hrmStatusFields();
  document.getElementById('hrmStatusModal').classList.add('open');
}

// Shows the fields the chosen status actually needs, and says plainly whether
// it writes to the candidate.
function hrmStatusFields(){
  const st = document.getElementById('hrmStatusPick').value;
  document.getElementById('hrmReschedFields').style.display = st === 'Rescheduled' ? 'block' : 'none';
  document.getElementById('hrmJoinFields').style.display = st === 'Selected' ? 'block' : 'none';
  const mails = !!HRM_STATUS_MAILS[st];
  const box = document.getElementById('hrmStatusSendEmail');
  box.disabled = !mails;
  // Follows the status both ways. Only unticking it left the box dead after
  // moving from a status that sends nothing to one that does — the dialog said
  // the candidate would be told, and then quietly told nobody.
  box.checked = mails;
  document.getElementById('hrmStatusMailLabel').textContent =
    mails ? 'Email the candidate' : 'No letter for this status';
  document.getElementById('hrmStatusMailNote').textContent = mails
    ? { Rescheduled: 'They get the new date and time.',
        Selected: 'They are told they have been selected.',
        Rejected: 'They are told the outcome — short, and without false comfort.' }[st]
    : 'Scheduled and Offer Sent change the pipeline only; nothing is sent.';
}

// Same reasoning as the Add form: this one can post a rejection, and posting it
// twice is worse than posting it slowly.
async function saveHrmStatus(btn){
  if (HRM_SAVING) return;
  HRM_SAVING = true;
  const done = hrmBusy(btn, 'Saving…');
  try { await hrmWriteStatus(); }
  finally { HRM_SAVING = false; done(); }
}

async function hrmWriteStatus(){
  const err = document.getElementById('hrmStatusErr');
  err.style.display = 'none';
  const id = document.getElementById('hrmStatusId').value;
  const status = document.getElementById('hrmStatusPick').value;
  const body = { status, sendEmail: document.getElementById('hrmStatusSendEmail').checked };
  if (status === 'Rescheduled') {
    body.reschedule_date = document.getElementById('hrmReschedDate').value;
    body.reschedule_time = document.getElementById('hrmReschedTime').value;
    body.reschedule_reason = document.getElementById('hrmReschedReason').value.trim();
  }
  if (status === 'Selected') body.joining_date = document.getElementById('hrmJoinDate').value;

  const r = await api('/api/hrm/candidates/' + id + '/status', 'PUT', body);
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
  closeModal('hrmStatusModal');
  if (r.duplicate) {
    showToast(`✅ Status set to ${status} — the letter had already gone`);
  } else if (r.formSent === false) {
    showToast(`⚠️ Status set to ${status}, but the joining form failed — `
      + (r.formError || 'see Sent mail'), 'error', 10000);
  } else if (r.formSent) {
    showToast(`✅ Status set to ${status} — the joining form has been emailed`);
  } else if (r.sending) {
    showToast(r.emailed ? `✅ Status set to ${status} and the candidate emailed`
      : `⚠️ Status set to ${status}, but the letter failed — ` + (r.emailError || 'see Sent mail'),
      r.emailed ? 'success' : 'error', r.emailed ? 3500 : 10000);
  } else {
    showToast('✅ Status set to ' + status);
  }
  loadHrm();
}

// ── Onboarding form ──────────────────────────
// Three states, and the row says which: nothing sent, sent and waiting, or the
// details are in. The middle one is the one worth seeing at a glance — a form
// sent a fortnight ago and never filled in is somebody to chase.
function hrmJoinCell(c){
  const open = `onclick="openHrmJoin(${c.id})"`;
  if (c.joining_submitted_at) {
    return `<button class="action-btn" ${open} style="color:#15803d;border-color:#bbf7d0">✓ Received</button>`;
  }
  if (c.joining_form_sent_at) {
    const days = Math.floor((Date.now() - new Date(String(c.joining_form_sent_at).replace(' ', 'T')).getTime()) / 86400000);
    const late = days >= 3;
    return `<button class="action-btn" ${open}${late ? ' style="color:#b45309;border-color:#fde68a"' : ''}>Sent${days > 0 ? ' · ' + days + 'd' : ''}</button>`;
  }
  // Before anybody is selected there is nothing to chase, so the button is
  // quiet rather than absent — it can still be sent by hand.
  return `<button class="action-btn" ${open} style="color:var(--faint)">Send…</button>`;
}

async function openHrmJoin(id){
  const box = document.getElementById('hrmJoinBody');
  document.getElementById('hrmJoinModal').classList.add('open');
  box.innerHTML = '<div style="padding:18px;color:var(--muted-foreground)">Loading…</div>';
  const r = await api('/api/hrm/candidates/' + id + '/joining-details');
  if (r.error) { box.innerHTML = `<div style="padding:18px;color:#b91c1c">${dtEscape(r.error)}</div>`; return; }
  HRM_JOIN = { id, ...r };
  document.getElementById('hrmJoinTitle').textContent = 'Onboarding — ' + ((r.candidate && r.candidate.name) || '');
  hrmJoinRender();
}

function hrmJoinRender(){
  const r = HRM_JOIN || {};
  const d = r.details;
  const box = document.getElementById('hrmJoinBody');
  const when = (v) => dtEscape(String(v || '').slice(0, 16).replace('T', ' '));
  const line = (k, v) => v ? `<tr>
      <td style="padding:7px 14px 7px 0;color:var(--muted-foreground);font-size:12.5px;white-space:nowrap;vertical-align:top">${k}</td>
      <td style="padding:7px 0;font-size:13.5px;color:var(--foreground);font-weight:600">${dtEscape(String(v))}</td></tr>` : '';

  const DOCS = { resume_file:'CV', aadhaar_file:'Aadhaar', aadhaar_file_2:'Aadhaar (back)', pan_file:'PAN', pan_file_2:'PAN (back)' };
  const docs = (r.files || []).map(f =>
    `<a href="/api/hrm/joining-file/${r.id}/${f}" target="_blank"
        style="display:inline-block;margin:0 8px 8px 0;padding:7px 13px;border:1px solid var(--border);
               border-radius:8px;background:var(--card);color:var(--foreground);font-size:12.5px;
               font-weight:600;text-decoration:none">⬇ ${DOCS[f] || f}</a>`).join('');

  const state = d
    ? `<span style="color:#15803d;font-weight:600">Received ${when(d.submitted_at)}</span>`
    : r.sent_at
      ? `<span style="color:#b45309;font-weight:600">Sent ${when(r.sent_at)} — not filled in yet</span>`
      : '<span style="color:var(--muted-foreground)">Not sent yet</span>';

  box.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:2px 2px 14px;border-bottom:1px solid var(--border)">
      <div style="font-size:13px">${state}</div>
      <div style="flex:1"></div>
      <button class="btn btn-sm btn-outline" onclick="hrmCopyJoinLink()">Copy link</button>
      <button class="btn btn-sm btn-primary" onclick="hrmSendJoinForm(this)">${r.sent_at ? 'Send again' : 'Send the form'}</button>
    </div>
    ${d ? `
      <table style="width:100%;border-collapse:collapse;margin:14px 0 4px">
        ${line('Name', d.full_name)}
        ${line('Mobile', d.emp_mobile)}
        ${line('Email', d.email)}
        ${line('Date of birth', hrmDate(d.dob))}
        ${line('Address', [d.street, d.city, d.state, d.pincode].filter(Boolean).join(', '))}
        ${line('Contact 1', [d.guardian1_name, d.guardian1_relation, d.guardian1_mobile].filter(Boolean).join(' · '))}
        ${line('Contact 2', [d.guardian2_name, d.guardian2_relation, d.guardian2_mobile].filter(Boolean).join(' · '))}
        ${line('Aadhaar no.', d.aadhaar_no)}
        ${line('PAN', d.pan_no)}
      </table>
      <div style="margin:10px 0 4px;font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground)">Documents</div>
      <div>${docs || '<span style="font-size:13px;color:var(--faint)">none uploaded</span>'}</div>
    ` : `
      <div style="padding:22px 2px;font-size:13.5px;color:var(--muted-foreground)">
        Nothing has come back yet. ${r.sent_at ? 'The candidate has the link — send it again if they have lost it.'
          : 'Send the form and this page fills in as soon as they submit it.'}
      </div>`}`;
}

// Worth having by hand: a candidate who cannot find the email can be sent the
// link on whatever channel the office already uses.
function hrmCopyJoinLink(){
  const link = HRM_JOIN && HRM_JOIN.link;
  if (!link) return showToast('⚠️ No link yet — send the form once and it is created');
  navigator.clipboard.writeText(link)
    .then(() => showToast('✅ Link copied'))
    .catch(() => showToast('⚠️ Could not copy — ' + link));
}

async function hrmSendJoinForm(btn){
  const done = hrmBusy(btn, 'Sending…');
  try {
    const r = await api('/api/hrm/candidates/' + HRM_JOIN.id + '/joining-form', 'POST');
    if (r.error || r.ok === false) return showToast('⚠️ ' + (r.error || r.reason || 'The letter failed — see Sent mail'));
    showToast('✅ Onboarding form emailed');
    await openHrmJoin(HRM_JOIN.id);
    loadHrm();
  } finally { done(); }
}

// ── Offer letter ──────────────────────────────────────
let HRM_OFFER = null;

// Only worth offering to somebody who has been selected; before that there is
// nothing to write a letter about. Once sent, the cell says so.
function hrmOfferCell(c){
  const open = `onclick="openHrmOffer(${c.id})"`;
  if (c.status === 'Offer Sent') {
    return `<button class="action-btn" ${open} style="color:#15803d;border-color:#bbf7d0">✓ Sent</button>`;
  }
  if (c.status !== 'Selected') return '<span style="color:var(--faint);font-size:12.5px">—</span>';
  return `<button class="action-btn" ${open}>Write…</button>`;
}

async function openHrmOffer(id){
  const r = await api('/api/hrm/candidates/' + id + '/offer');
  if (r.error) return showToast('⚠️ ' + r.error);
  HRM_OFFER = { id, ...r };
  const o = r.offer || {};
  const set = (el, v) => { const e = document.getElementById(el); if (e) e.value = v || ''; };
  set('hrmOfferPosition', o.position || (r.candidate && r.candidate.position));
  set('hrmOfferDept', o.department);
  set('hrmOfferLocation', o.location);
  set('hrmOfferDate', o.offerDate);
  set('hrmOfferJoining', o.joiningDate);
  set('hrmOfferValid', o.validTill);
  set('hrmOfferAddr1', o.address1);
  set('hrmOfferAddr2', o.address2);
  set('hrmOfferSigName', o.signatoryName);
  set('hrmOfferSigRole', o.signatoryDesignation);
  set('hrmOfferSigEmail', o.signatoryEmail);
  set('hrmOfferSigPhone', o.signatoryPhone);

  document.getElementById('hrmOfferTitle').textContent = 'Offer letter — ' + ((r.candidate && r.candidate.name) || '');
  hrmOfferError('');
  // Where the signatory came from, because a name that filled itself in is
  // worth a second look before it goes under a signature.
  const from = document.getElementById('hrmOfferSigFrom');
  if (from) from.textContent = r.signatoryFrom === 'the last offer sent' ? '— carried over from the last offer' : '';
  const note = document.getElementById('hrmOfferSentNote');
  note.style.cssText = 'display:none;background:#f0fdf4;border:1px solid #bbf7d0;color:#15803d;'
    + 'border-radius:9px;padding:10px 14px;font-size:13px;margin-bottom:12px';
  if (r.sentAt) {
    note.textContent = `Already sent on ${r.sentAt}. Sending again replaces it with whatever is on this form.`;
    note.style.display = 'block';
  } else note.style.display = 'none';

  set('hrmOfferCompany', o.company);
  set('hrmOfferCc', o.cc);

  document.getElementById('hrmOfferModal').classList.add('open');
  hrmOfferWatch();
  // Open on whichever half answers the question in front of them: the letter
  // if it can go, their details if that is what it is waiting for.
  hrmOfferTab(r.joining ? 'letter' : 'details');
  hrmOfferGate();
  hrmOfferRedraw();
}

// Which half of the right pane is showing.
function hrmOfferTab(which){
  const letter = which !== 'details';
  document.getElementById('hrmOfferFrame').style.display = letter ? '' : 'none';
  document.getElementById('hrmOfferDetails').style.display = letter ? 'none' : '';
  [['hrmOfferTabLetter', letter], ['hrmOfferTabDetails', !letter]].forEach(([id, on]) => {
    const b = document.getElementById(id);
    if (b) b.style.cssText = on
      ? 'border-color:var(--brand-mid);color:var(--brand-deep);font-weight:700'
      : '';
  });
  if (!letter) hrmOfferRenderDetails();
}

// What the candidate sent back, laid out to be read while the letter is being
// written - the address here is the address that goes on it.
function hrmOfferRenderDetails(){
  const box = document.getElementById('hrmOfferDetails');
  const j = HRM_OFFER && HRM_OFFER.joining;
  if (!j) {
    box.innerHTML = `<div style="padding:26px 6px;font-size:13.5px;color:var(--muted-foreground);line-height:1.6">
      <b style="color:var(--foreground)">Nothing back yet.</b><br>
      Move this candidate to <b>Onboarding</b> and the joining form is emailed to them.
      Their answers land here, and the offer letter can go once they do.</div>`;
    return;
  }
  const row = (k, v) => v ? `<tr>
    <td style="padding:7px 14px 7px 0;color:var(--muted-foreground);font-size:12.5px;white-space:nowrap;vertical-align:top">${k}</td>
    <td style="padding:7px 0;font-size:13.5px;color:var(--foreground);font-weight:600">${dtEscape(String(v))}</td></tr>` : '';
  const DOCS = { resume_file:'CV', aadhaar_file:'Aadhaar', aadhaar_file_2:'Aadhaar (back)', pan_file:'PAN', pan_file_2:'PAN (back)' };
  const docs = (j.files || []).map(f =>
    `<a href="/api/hrm/joining-file/${HRM_OFFER.id}/${f}" target="_blank"
        style="display:inline-block;margin:0 8px 8px 0;padding:7px 13px;border:1px solid var(--border);
               border-radius:8px;background:var(--card);color:var(--foreground);font-size:12.5px;
               font-weight:600;text-decoration:none">\u2b07 ${DOCS[f] || f}</a>`).join('');
  box.innerHTML = `
    <table style="width:100%;border-collapse:collapse">
      ${row('Name', j.full_name)}
      ${row('Mobile', j.emp_mobile)}
      ${row('Email', j.email)}
      ${row('Date of birth', hrmDate(j.dob))}
      ${row('Address', [j.street, j.city, j.state, j.pincode].filter(Boolean).join(', '))}
      ${row('Contact 1', j.guardian1)}
      ${row('Contact 2', j.guardian2)}
      ${row('Aadhaar no.', j.aadhaar_no)}
      ${row('PAN', j.pan_no)}
    </table>
    <div style="margin:14px 0 6px;font-size:11.5px;font-weight:700;letter-spacing:.06em;
      text-transform:uppercase;color:var(--muted-foreground)">Documents</div>
    <div>${docs || '<span style="font-size:13px;color:var(--faint)">none uploaded</span>'}</div>`;
}

// The letter waits for the details. Saying why, on the button that is refusing
// to work, beats a red line after somebody has filled the whole form in.
function hrmOfferGate(){
  const btn = document.getElementById('hrmOfferSendBtn');
  if (!btn) return;
  const ready = !!(HRM_OFFER && HRM_OFFER.joining);
  btn.disabled = !ready;
  btn.title = ready ? '' : 'Waiting on the candidate\u2019s joining details';
  const note = document.getElementById('hrmOfferSentNote');
  if (!ready && note && !(HRM_OFFER && HRM_OFFER.sentAt)) {
    note.textContent = 'The offer cannot go until this candidate sends their joining details. '
      + 'Move them to Onboarding to email the form.';
    note.style.cssText = 'display:block;background:#fef9c3;border:1px solid #fde68a;color:#92400e;'
      + 'border-radius:9px;padding:10px 14px;font-size:13px;margin-bottom:12px';
  }
}

// Every field redraws the letter, once they stop typing. Bound once - the
// dialog is built with the page, so the inputs outlive any one candidate.
let HRM_OFFER_WATCHED = false;
let HRM_OFFER_TIMER = null;
let HRM_OFFER_URL = null;
function hrmOfferWatch(){
  if (HRM_OFFER_WATCHED) return;
  HRM_OFFER_WATCHED = true;
  document.querySelectorAll('#hrmOfferBody input').forEach(el => {
    // Typing waits for a pause; picking a date should not have to.
    el.addEventListener('input', () => hrmOfferRedrawSoon(650));
    el.addEventListener('change', () => hrmOfferRedrawSoon(120));
  });
}

function hrmOfferRedrawSoon(ms){
  clearTimeout(HRM_OFFER_TIMER);
  const note = document.getElementById('hrmOfferDrawing');
  if (note) note.style.display = 'inline';
  HRM_OFFER_TIMER = setTimeout(hrmOfferRedraw, ms);
}

// The letter as the server builds it, not a guess at it in HTML: what is on
// screen is the file that would be attached, down to the page breaks.
async function hrmOfferRedraw(){
  clearTimeout(HRM_OFFER_TIMER);
  const frame = document.getElementById('hrmOfferFrame');
  const note = document.getElementById('hrmOfferDrawing');
  if (!frame || !HRM_OFFER) return;
  try {
    const token = localStorage.getItem('authToken');
    const res = await fetch('/api/hrm/candidates/' + HRM_OFFER.id + '/offer/preview', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      credentials: 'include',
      body: JSON.stringify(hrmOfferBody()),
    });
    if (!res.ok) return;
    const url = URL.createObjectURL(await res.blob());
    // The old one is released only after the new one is showing, or the frame
    // blanks for a moment on every keystroke.
    const old = HRM_OFFER_URL;
    HRM_OFFER_URL = url;
    frame.src = url + '#toolbar=0&navpanes=0&view=FitH';
    if (old) setTimeout(() => URL.revokeObjectURL(old), 1500);
  } catch (e) {
    // A redraw that fails is not worth interrupting the form for; the send
    // still checks, and the next keystroke tries again.
  } finally {
    if (note) note.style.display = 'none';
  }
}

function hrmOfferBody(){
  const val = id => document.getElementById(id).value.trim();
  return {
    position: val('hrmOfferPosition'), department: val('hrmOfferDept'), location: val('hrmOfferLocation'),
    offerDate: val('hrmOfferDate'), joiningDate: val('hrmOfferJoining'), validTill: val('hrmOfferValid'),
    address1: val('hrmOfferAddr1'), address2: val('hrmOfferAddr2'),
    signatoryName: val('hrmOfferSigName'), signatoryDesignation: val('hrmOfferSigRole'),
    signatoryEmail: val('hrmOfferSigEmail'), signatoryPhone: val('hrmOfferSigPhone'),
    company: val('hrmOfferCompany'),
    cc: val('hrmOfferCc'),
  };
}

function hrmOfferError(msg){
  const el = document.getElementById('hrmOfferErr');
  if (!el) return;
  el.textContent = msg || '';
  el.style.display = msg ? 'block' : 'none';
  if (msg) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// The letter itself, in a tab. A POST because the form has not been saved yet:
// what opens is what is on screen right now, not what is stored.
async function previewHrmOffer(btn){
  const done = hrmBusy(btn, 'Opening…');
  try {
    hrmOfferError('');
    const token = localStorage.getItem('authToken');
    const res = await fetch('/api/hrm/candidates/' + HRM_OFFER.id + '/offer/preview', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      credentials: 'include',
      body: JSON.stringify(hrmOfferBody()),
    });
    if (!res.ok) {
      let msg = 'The letter could not be made';
      try { msg = (await res.json()).error || msg; } catch (e) {}
      return hrmOfferError(msg);
    }
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank');
    // Freed once the tab has had it; revoking straight away closes it on them.
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } finally { done(); }
}

// A blob URL holds the PDF in memory until it is revoked, and this dialog is
// opened again and again over an afternoon.
function hrmOfferRelease(){
  clearTimeout(HRM_OFFER_TIMER);
  if (HRM_OFFER_URL) { URL.revokeObjectURL(HRM_OFFER_URL); HRM_OFFER_URL = null; }
  const frame = document.getElementById('hrmOfferFrame');
  if (frame) frame.removeAttribute('src');
}

async function saveHrmOffer(btn){
  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = await api('/api/hrm/candidates/' + HRM_OFFER.id + '/offer', 'POST', hrmOfferBody());
    if (r.error) return hrmOfferError(r.error);
    closeModal('hrmOfferModal');
    showToast('✅ Saved — nothing sent');
  } finally { done(); }
}

async function sendHrmOffer(btn){
  const b = hrmOfferBody();
  if (!b.joiningDate || !b.validTill || !b.signatoryName) {
    return hrmOfferError('The letter needs a joining date, a valid-till date and the signatory’s name.');
  }
  if (!await uiConfirm('Send the offer letter to the candidate? This also moves them to Offer Sent.', { okLabel: 'Send', danger: false })) return;
  const done = hrmBusy(btn, 'Sending…');
  try {
    const r = await api('/api/hrm/candidates/' + HRM_OFFER.id + '/offer/send', 'POST', b);
    if (r.error) return hrmOfferError(r.error);
    closeModal('hrmOfferModal');
    showToast(r.ok ? '✅ Offer letter sent'
      : '⚠️ Saved and status moved, but the email failed — ' + (r.reason || 'see Sent mail'),
      r.ok ? 'success' : 'error', r.ok ? 3000 : 10000);
    loadHrm();
  } finally { done(); }
}

// ── Sent mail ─────────────────────────────────────────
async function openHrmLog(){
  const body = document.getElementById('hrmLogBody');
  body.innerHTML = '<tr><td colspan="5" class="empty">Loading…</td></tr>';
  document.getElementById('hrmLogModal').classList.add('open');
  const rows = await api('/api/hrm/messages');
  if (rows.error) { body.innerHTML = `<tr><td colspan="5" class="empty">${dtEscape(rows.error)}</td></tr>`; return; }
  if (!rows.length) { body.innerHTML = '<tr><td colspan="5" class="empty">Nothing sent yet.</td></tr>'; return; }
  body.innerHTML = rows.map(m => `<tr>
    <td style="font-size:11.5px;color:var(--muted-foreground);white-space:nowrap">${dtEscape(m.created_at||'')}</td>
    <td style="font-size:13px"><b>${dtEscape(m.candidate_name||'—')}</b>
      <div style="font-size:11.5px;color:var(--faint)">${dtEscape(m.email||'')}</div></td>
    <td style="font-size:12.5px">${dtEscape(m.action||'')}
      <div style="font-size:11px;color:var(--faint)">${dtEscape(m.subject||'')}</div></td>
    <td style="white-space:nowrap">
      ${m.status === 'Sent'
        ? '<span style="color:#16a34a;font-weight:700;font-size:12px">Sent</span>'
        : `<span style="color:#dc2626;font-weight:700;font-size:12px">Failed</span>
           <div style="font-size:11px;color:var(--faint);max-width:220px">${dtEscape(m.error_detail||'')}</div>`}
      ${m.retry_count ? `<div style="font-size:10.5px;color:var(--faint)">retried ${m.retry_count}×</div>` : ''}
    </td>
    <td style="white-space:nowrap">
      ${m.status === 'Failed' ? `<button class="action-btn" onclick="retryHrmMail(${m.id},this)">Send again</button>` : ''}
      <button class="action-btn delete" style="margin-left:6px" onclick="deleteHrmMail(${m.id})">Delete</button>
    </td>
  </tr>`).join('');
}

async function retryHrmMail(id, btn){
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  const r = await api('/api/hrm/messages/' + id + '/retry', 'POST', {});
  showToast(r.ok ? '✅ Sent' : '⚠️ Still failing — ' + (r.reason || r.error || 'unknown'));
  openHrmLog();
  loadHrm();
}

async function deleteHrmMail(id){
  const r = await api('/api/hrm/messages/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error);
  openHrmLog();
  loadHrm();
}

// ══════════════════════════════════════════════════════
// 📣 INFLUENCERS
// The marketing team's tracker. A row is started when an influencer is first
// approached and finished weeks later, as the product ships, lands and the
// post goes up — so this is a list you come back to, not a form you submit.
//
// Every save also writes the row into the team's Google Sheet, which is where
// they read it. When that write fails the record is still saved here and the
// page says so, because a tracker that silently loses half its rows is worse
// than one that admits it.
// ══════════════════════════════════════════════════════
let INF_ROWS = [];
let _infSearchTimer = null;
function infDebounced(){ clearTimeout(_infSearchTimer); _infSearchTimer = setTimeout(loadInfluencers, 300); }

const infDate = (d) => {
  if (!d) return '—';
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  if (isNaN(dt)) return dtEscape(String(d));
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

function infPickProject(p) {
  document.getElementById('infProjectFilter').value = p;
  loadInfluencers();
}

async function loadInfluencers(){
  const body = document.getElementById('infBody');
  if (!body) return;
  body.innerHTML = '<tr><td colspan="11" class="empty">Loading…</td></tr>';

  const params = new URLSearchParams();
  const q = document.getElementById('infSearch').value.trim();
  if (q) params.set('q', q);
  // The tiles ask the same question the list does, so both get the project.
  const pj = document.getElementById('infProjectFilter').value;
  if (pj) params.set('project', pj);

  try {
    const [rows, meta] = await Promise.all([
      api('/api/influencers' + (params.toString() ? '?' + params : '')),
      api('/api/influencers/meta' + (pj ? '?project=' + encodeURIComponent(pj) : '')),
    ]);
    if (rows.error) { body.innerHTML = `<tr><td colspan="11" class="empty">${dtEscape(rows.error)}</td></tr>`; return; }
    INF_ROWS = Array.isArray(rows) ? rows : [];

    const tile = (label, value, sub, tone) => {
      const col = tone === 'warn' ? '#dc2626' : tone === 'good' ? '#16a34a' : 'var(--foreground)';
      return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:8px">${label}</div>
        <div style="font-size:23px;font-weight:800;line-height:1;color:${col}">${value}</div>
        ${sub ? `<div style="font-size:11.5px;color:var(--faint);margin-top:6px">${sub}</div>` : ''}
      </div>`;
    };
    const m = meta || {};
    // A section per project: All, then each project with how many it has.
    const tabs = document.getElementById('infProjectTabs');
    if (tabs) {
      const count = (n) => '<span class="lv-tab-badge">' + Number(n || 0).toLocaleString('en-IN') + '</span>';
      tabs.innerHTML = [['', 'All projects', m.all], ...(m.projects || ['Bunai', 'Mulmul', 'Aaheli']).map(p => [p, p, (m.byProject || {})[p]])]
        .map(([key, label, n]) => '<div class="lv-tab' + (pj === key ? ' active' : '') + '" onclick="infPickProject(\'' + key + '\')">'
          + dtEscape(label) + count(n) + '</div>').join('');
    }
    document.getElementById('infTiles').innerHTML =
      tile('Influencers', Number(m.total || 0), 'on the list') +
      tile('Awaiting delivery', Number(m.awaitingDelivery || 0), 'shipped, not confirmed', m.awaitingDelivery ? 'warn' : null) +
      tile('Posted', Number(m.posted || 0), 'post is live');

    // The influencer list lives in the app's database; a Google Sheet copy is
    // optional and the team does not use one, so no sheet is not a warning.
    const note = document.getElementById('infNote');
    if (note) note.style.display = 'none';

    if (!INF_ROWS.length) {
      body.innerHTML = `<tr><td colspan="11" class="empty">No influencers yet — use <b>+ Add Influencer</b>.</td></tr>`;
      return;
    }
    body.innerHTML = INF_ROWS.map((r, i) => `<tr>
      <td>
        <b>${dtEscape(r.name)}</b>
        <div style="font-size:11.5px;color:var(--faint)">${[r.email, r.phone].filter(Boolean).map(dtEscape).join(' · ') || '—'}</div>
        ${r.profile_link ? `<a href="${dtEscape(r.profile_link)}" target="_blank"
            style="font-size:11.5px;color:var(--brand-deep);text-decoration:none">↗ profile</a>` : ''}
      </td>
      <td style="font-size:13px">${dtEscape(r.project || '—')}</td>
      <td style="font-size:13px">${dtEscape(r.collaboration_type || '—')}</td>
      <td style="font-size:13px;max-width:200px" title="${dtEscape(r.outfit || '')}"><div class="inf-clamp">${dtEscape(r.outfit || '—')}</div></td>
      <td style="font-size:13px;white-space:nowrap">${infDate(r.message_sent_on)}</td>
      <td style="font-size:13px;white-space:nowrap">${infDate(r.shipped_on)}</td>
      <td style="font-size:13px;white-space:nowrap">${infDate(r.received_on)}</td>
      <td style="font-size:13px;white-space:nowrap">${infDate(r.post_date)}</td>
      <td style="font-size:12.5px;max-width:200px" onclick="event.stopPropagation()">
        ${r.content_link ? `<a href="${dtEscape(r.content_link)}" target="_blank" rel="noopener"
            style="font-weight:600;color:var(--brand-deep);text-decoration:none">↗ content</a>` : ''}
        ${r.content_note ? `<div class="inf-clamp" style="color:var(--muted-foreground)" title="${dtEscape(r.content_note)}">${dtEscape(r.content_note)}</div>` : ''}
        ${!r.content_link && !r.content_note ? '—' : ''}
      </td>
      <td style="font-size:12.5px;max-width:220px;color:var(--muted-foreground)" title="${dtEscape(r.remark || '')}"><div class="inf-clamp">${dtEscape(r.remark || '—')}</div></td>
      <td style="white-space:nowrap">
        <button class="action-btn" onclick="openInfluencer(${i})">Edit</button>
        <button class="action-btn delete" style="margin-left:6px" onclick="deleteInfluencer(${r.id})">Delete</button>
      </td>
    </tr>`).join('');
    infMarkMore();
  } catch (e) {
    body.innerHTML = `<tr><td colspan="11" class="empty">Could not load influencers — ${dtEscape(e.message || 'unknown error')}</td></tr>`;
  }
}

// A remark or outfit cut off at two lines gets a "more" that opens it in place
// and a "less" that closes it again. Text that fits gets nothing.
function infMarkMore() {
  document.querySelectorAll('#infBody .inf-clamp').forEach(el => {
    if (el.scrollHeight <= el.clientHeight + 1) return;
    const b = document.createElement('a');
    b.href = '#'; b.className = 'inf-more'; b.textContent = 'more';
    b.onclick = (e) => {
      e.preventDefault();
      const open = el.classList.toggle('open');
      b.textContent = open ? 'less' : 'more';
    };
    el.after(b);
  });
}

function openInfluencer(idx){
  const r = (idx === undefined || idx === null) ? null : INF_ROWS[idx];
  document.getElementById('infModalTitle').textContent = r ? 'Edit Influencer' : 'Add Influencer';
  document.getElementById('infErr').style.display = 'none';
  const set = (el, v) => { document.getElementById(el).value = v || ''; };
  document.getElementById('infEditId').value = r ? r.id : '';
  set('infName', r?.name);
  set('infProfile', r?.profile_link);
  set('infProject', r?.project);
  set('infType', r?.collaboration_type);
  set('infOutfit', r?.outfit);
  set('infEmail', r?.email);
  set('infPhone', r?.phone);
  set('infAddress', r?.shipping_address);
  set('infMessaged', r?.message_sent_on);
  set('infShipped', r?.shipped_on);
  set('infReceived', r?.received_on);
  set('infPosted', r?.post_date);
  set('infRemark', r?.remark);
  set('infContentLink', r?.content_link);
  set('infContentNote', r?.content_note);
  document.getElementById('infModal').classList.add('open');
}

async function saveInfluencer(btn){
  const err = document.getElementById('infErr');
  err.style.display = 'none';
  const val = (id) => document.getElementById(id).value.trim();
  const id = document.getElementById('infEditId').value;
  const body = {
    name: val('infName'), profile_link: val('infProfile'),
    project: val('infProject'), collaboration_type: val('infType'), outfit: val('infOutfit'),
    email: val('infEmail'), phone: val('infPhone'),
    shipping_address: val('infAddress'), message_sent_on: val('infMessaged'),
    shipped_on: val('infShipped'), received_on: val('infReceived'), post_date: val('infPosted'),
    remark: val('infRemark'),
    content_link: val('infContentLink'), content_note: val('infContentNote'),
  };
  if (!body.name) { err.textContent = 'The influencer’s name is required'; err.style.display = 'block'; return; }

  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = id ? await api('/api/influencers/' + id, 'PUT', body)
                 : await api('/api/influencers', 'POST', body);
    if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
    closeModal('infModal');
    // Saved either way; whether it reached the sheet is a separate fact and is
    // reported as one.
    if (r.sheet && (r.sheetMissing || []).length) {
      // Written, but the sheet has no column for the new fields yet. Said so,
      // because otherwise the outfit typed here would never be seen there.
      showToast('⚠️ Saved — but the sheet has no ' + r.sheetMissing.join(' / ') + ' column yet', 'error', 9000);
    } else if (r.sheet) showToast('✅ Saved — and written to the sheet');
    // No sheet set up is the normal case: saved in the app is all there is.
    // Only a sheet that is set up and refused the row is worth a warning.
    else if (!r.sheetError || /no sheet configured/i.test(r.sheetError)) showToast('✅ Saved');
    else showToast('⚠️ Saved here, but not to the sheet — ' + r.sheetError, 'error', 9000);
    loadInfluencers();
  } finally { done(); }
}

async function deleteInfluencer(id){
  if (!await uiConfirm('Remove this influencer from the list? Their line in the sheet is left where it is.')) return;
  const r = await api('/api/influencers/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error);
  showToast('✅ Removed');
  loadInfluencers();
}

// ══════════════════════════════════════════════════════
// 🧾 BUNAI B2B
// The wholesale order book. Unlike the Sales page, which reads orders Vinculum
// syncs in, every one of these is typed by a person and then edited for weeks
// as the money arrives and the goods move — so this is a list you come back to.
//
// Every save also writes the order into the client's Google Sheet, which is the
// copy they read. When that write fails the order is still saved here and the
// page says so, because a book that silently loses half its orders is worse
// than one that admits it.
// ══════════════════════════════════════════════════════
let B2B_ROWS = [];
// Bunai B2B and Bunai B2B Exports: one page, two books. Exports carry each
// order's own currency; the money on screen is in the currency of the order
// being drawn (_b2bCur), rupees on the domestic book.
let B2B_BOOK = 'domestic';
let _b2bCur = 'INR';
const b2bExport = () => B2B_BOOK === 'export';
const B2B_CUR_SIGN = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ', AUD: 'A$', CAD: 'C$', SGD: 'S$', JPY: '¥', CHF: 'CHF ' };
const b2bSign = (c) => B2B_CUR_SIGN[c || _b2bCur] || ((c || _b2bCur) + ' ');
let _b2bSearchTimer = null;
function b2bDebounced(){ clearTimeout(_b2bSearchTimer); _b2bSearchTimer = setTimeout(loadB2B, 300); }

const b2bNum = (v) => {
  const n = Number(String(v ?? '').trim().replace(/[, ]/g, ''));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};
// Indian grouping for rupees, the usual one for other currencies; no decimals
// unless there are paise (or cents) worth showing.
const b2bMoney = (v, dash = '—', cur) => {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return dash;
  const c = cur || _b2bCur;
  return b2bSign(c) + n.toLocaleString(c === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: Math.round(n) === n ? 0 : 2 });
};
// The form's currency: the symbol in its labels and lines follows it.
function b2bCurrencyPicked() {
  _b2bCur = document.getElementById('b2bCurrency').value || 'INR';
  document.querySelectorAll('#b2bModal .b2bCurSym').forEach(s => { s.textContent = b2bSign().trim(); });
  b2bDrawLines();
  b2bRecalc();
}
const b2bDate = (d) => {
  if (!d) return '—';
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  if (isNaN(dt)) return dtEscape(String(d));
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const B2B_PAY_PILL = {
  'Paid': ['#dcfce7', '#15803d'],
  'Partial': ['#fef3c7', '#b45309'],
  'Pending': ['#fee2e2', '#b91c1c'],
};
const B2B_STATUS_PILL = {
  'Delivered': ['#dcfce7', '#15803d'],
  'Dispatched': ['#dbeafe', '#1d4ed8'],
  'Processing': ['#fef3c7', '#b45309'],
  'New': ['#f1f5f9', '#334155'],
  'Cancelled': ['#fee2e2', '#b91c1c'],
};
const b2bPill = (value, map) => {
  if (!value) return '<span style="color:var(--faint);font-size:12.5px">—</span>';
  const [bg, fg] = map[value] || ['#f1f5f9', '#334155'];
  return `<span style="background:${bg};color:${fg};font-size:11.5px;font-weight:700;padding:3px 10px;border-radius:6px;white-space:nowrap">${dtEscape(value)}</span>`;
};

// The dialog's two worked-out figures. The total follows pieces × rate until
// somebody types their own number, and then it stops arguing with them — a
// negotiated price is a fact the multiplication does not know about.
// The GST rate on the form: 5 or 18 from the dropdown, or the typed custom one.
function b2bGstRate() {
  const sel = document.getElementById('b2bGst').value;
  if (sel !== 'custom') return Number(sel);
  const n = b2bNum(document.getElementById('b2bGstCustom').value);
  return n === null ? 0 : Math.max(0, Math.min(100, n));
}
function b2bGstPicked() {
  const custom = document.getElementById('b2bGst').value === 'custom';
  const c = document.getElementById('b2bGstCustom');
  c.style.display = custom ? '' : 'none';
  if (custom) c.focus();
  b2bRecalc();
}

function b2bRecalc(totalWasTyped){
  const pieces = b2bNum(document.getElementById('b2bPieces').value);
  const rate = b2bNum(document.getElementById('b2bRate').value);
  const totalEl = document.getElementById('b2bTotal');
  const hint = document.getElementById('b2bTotalHint');

  // With SKU lines the order is their sum, worked out and not typed.
  const lined = B2B_LINES.filter(l => l.sku.trim());
  const byLines = lined.length > 0;
  totalEl.readOnly = byLines;
  totalEl.style.background = byLines ? '#f1f5f9' : '';
  if (byLines) {
    const amounts = lined.map(b2bLineAmount);
    totalEl.value = amounts.some(a => a !== null)
      ? Math.round(amounts.reduce((a, x) => a + (x || 0), 0) * 100) / 100 : '';
    delete totalEl.dataset.typed;
  }

  if (totalWasTyped && !byLines) totalEl.dataset.typed = '1';
  const computed = byLines ? null : (pieces !== null && rate !== null) ? Math.round(pieces * rate * 100) / 100 : null;
  if (!byLines && !totalEl.dataset.typed && computed !== null) totalEl.value = computed;

  const sub = b2bNum(totalEl.value);
  const gstRate = b2bGstRate();
  const total = sub === null ? null : Math.round(sub * (1 + gstRate / 100) * 100) / 100;
  document.getElementById('b2bGrand').value = total === null ? '' : b2bMoney(total, '');
  document.getElementById('b2bGstHint').textContent = sub === null ? ''
    : `GST ${gstRate}% = ${b2bMoney(Math.round((total - sub) * 100) / 100, '₹0')}`;
  const received = b2bNum(document.getElementById('b2bReceived').value);
  document.getElementById('b2bBalance').value =
    total === null ? '' : b2bMoney(Math.round((total - (received || 0)) * 100) / 100, '');

  if (hint) {
    hint.textContent = byLines ? 'The sum of the SKU lines above, after their discounts.'
      : (computed !== null && total !== null && total !== computed)
      ? `Pieces × rate comes to ${b2bMoney(computed)} — this order is saved at ${b2bMoney(total)}.`
      : 'Filled in from pieces × rate. Type over it if the agreed price is different.';
  }
  const sum = document.getElementById('b2bLinesSum');
  if (sum) {
    const pcs = lined.reduce((a, l) => a + (Math.max(1, Math.round(b2bNum(l.qty) || 1))), 0);
    sum.textContent = byLines ? `${lined.length} SKU${lined.length === 1 ? '' : 's'} · ${pcs} pcs · ${b2bMoney(total, '₹0')}` : '';
  }

  // Whether an order is paid is not an opinion - it is what the two amounts say.
  // So the status follows them, exactly as the total follows pieces x rate, and
  // stops arguing once somebody picks one for themselves. What it will not do is
  // let "Paid" sit quietly above a balance of thirty-four thousand rupees.
  const payEl = document.getElementById('b2bPayStatus');
  const payHint = document.getElementById('b2bPayHint');
  if (!payEl) return;
  const bal = total === null ? null : Math.round((total - (received || 0)) * 100) / 100;
  const says = total === null ? ''
    : (received === null || received <= 0) ? 'Pending'
    : (bal > 0) ? 'Partial' : 'Paid';
  if (!payEl.dataset.typed && says) payEl.value = says;

  let warn = '';
  const chosen = payEl.value;
  if (chosen && says && chosen !== says) {
    if (chosen === 'Paid') warn = `${b2bMoney(bal)} is still outstanding — that is ${says}, not Paid.`;
    else if (chosen === 'Pending') warn = `${b2bMoney(received)} has already come in — that is ${says}.`;
    else if (chosen === 'Partial' && (received === null || received <= 0)) warn = 'Nothing has come in yet — that is Pending.';
    else if (chosen === 'Partial') warn = 'The whole amount has come in — that is Paid.';
    else warn = `The amounts say ${says}.`;
  }
  if (payHint) {
    payHint.textContent = warn;
    payHint.style.display = warn ? 'block' : 'none';
    payHint.style.color = '#b45309';
  }
}

// Once it is picked by hand it stays picked - but the warning above still has
// its say, so a contradiction is visible rather than merely permitted.
function b2bPayChosen(){
  document.getElementById('b2bPayStatus').dataset.typed = '1';
  b2bRecalc();
}

// ── SKU lines of an order ─────────────────────────────
// One line per SKU: qty, price, and a discount that is either a percentage of
// the line or a rupee amount off it. The amount is worked out as you type; the
// server works it out again when the order is saved.
let B2B_LINES = [];
const b2bBlankLine = () => ({ sku: '', name: '', qty: '1', price: '', disc_type: 'pct', disc_value: '' });

function b2bLineAmount(l) {
  const price = b2bNum(l.price);
  if (price === null) return null;
  const qty = Math.max(1, Math.round(b2bNum(l.qty) || 1));
  const gross = qty * price;
  let d = b2bNum(l.disc_value);
  if (d === null) d = 0;
  const off = l.disc_type === 'amt' ? Math.max(0, d) : gross * Math.min(100, Math.max(0, d)) / 100;
  return Math.round(Math.max(0, gross - off) * 100) / 100;
}

function b2bDrawLines() {
  const box = document.getElementById('b2bLines');
  if (!box) return;
  const head = '<div style="display:grid;grid-template-columns:24px 2.2fr .7fr 1fr 1.25fr 1fr 24px;gap:6px;'
    + 'font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted-foreground);margin-bottom:4px">'
    + '<span>#</span><span>SKU</span><span>Qty</span><span>Price ' + dtEscape(b2bSign().trim()) + '</span><span>Discount</span><span style="text-align:right">Amount</span><span></span></div>';
  box.innerHTML = head + B2B_LINES.map((l, i) => {
    const a = b2bLineAmount(l);
    return '<div style="display:grid;grid-template-columns:24px 2.2fr .7fr 1fr 1.25fr 1fr 24px;gap:6px;align-items:start;margin-bottom:6px">'
      + '<span style="font-size:12px;color:var(--faint);padding-top:9px">' + (i + 1) + '</span>'
      + '<div><input type="text" list="b2bSkuList" value="' + dtEscape(l.sku) + '" placeholder="Type to search SKU"'
      + ' oninput="b2bLineSet(' + i + ',\'sku\',this.value);b2bSkuSuggest(this.value)" onchange="b2bSkuPicked(' + i + ',this.value)" style="width:100%"/>'
      + '<div id="b2bLineName' + i + '" style="font-size:11px;color:var(--faint);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + dtEscape(l.name || '') + '</div></div>'
      + '<input type="number" min="1" step="1" value="' + dtEscape(l.qty) + '" oninput="b2bLineSet(' + i + ',\'qty\',this.value)" style="width:100%"/>'
      + '<input type="number" min="0" step="0.01" value="' + dtEscape(l.price) + '" placeholder="0.00" oninput="b2bLineSet(' + i + ',\'price\',this.value)" style="width:100%"/>'
      + '<div style="display:flex;gap:4px"><input type="number" min="0" step="0.01" value="' + dtEscape(l.disc_value) + '" placeholder="0"'
      + ' oninput="b2bLineSet(' + i + ',\'disc_value\',this.value)" style="width:100%;min-width:0"/>'
      + '<select onchange="b2bLineSet(' + i + ',\'disc_type\',this.value)" style="width:52px;padding-left:6px;padding-right:2px">'
      + '<option value="pct"' + (l.disc_type !== 'amt' ? ' selected' : '') + '>%</option>'
      + '<option value="amt"' + (l.disc_type === 'amt' ? ' selected' : '') + '>' + dtEscape(b2bSign().trim()) + '</option></select></div>'
      + '<div id="b2bLineAmt' + i + '" style="text-align:right;font-weight:700;font-size:13px;padding-top:9px">' + b2bMoney(a) + '</div>'
      + '<a href="#" onclick="b2bDropLine(' + i + ');return false" title="Remove" style="color:#b91c1c;text-decoration:none;padding-top:8px;text-align:center">✕</a>'
      + '</div>';
  }).join('');
  b2bRecalc();
}

// Typing changes the line and its amount without redrawing, so focus stays.
function b2bLineSet(i, field, value) {
  const l = B2B_LINES[i];
  if (!l) return;
  l[field] = value;
  if (field === 'sku') { l.name = ''; const n = document.getElementById('b2bLineName' + i); if (n) n.textContent = ''; }
  const amt = document.getElementById('b2bLineAmt' + i);
  if (amt) amt.textContent = b2bMoney(b2bLineAmount(l));
  b2bRecalc();
}
function b2bAddLine() { B2B_LINES.push(b2bBlankLine()); b2bDrawLines(); }
function b2bDropLine(i) {
  B2B_LINES.splice(i, 1);
  if (!B2B_LINES.length) B2B_LINES.push(b2bBlankLine());
  b2bDrawLines();
}

// Suggestions from the Unicommerce catalogue, as the SKU is typed.
let _b2bSkuTimer = null, B2B_SKU_NAMES = {};
function b2bSkuSuggest(q) {
  clearTimeout(_b2bSkuTimer);
  _b2bSkuTimer = setTimeout(async () => {
    q = String(q || '').trim();
    if (q.length < 2) return;
    let rows = [];
    try { rows = await api('/api/b2b/skus?q=' + encodeURIComponent(q)); } catch (_) { return; }
    if (!Array.isArray(rows)) return;
    rows.forEach(r => { B2B_SKU_NAMES[r.sku] = r.name || ''; });
    document.getElementById('b2bSkuList').innerHTML =
      rows.map(r => '<option value="' + dtEscape(r.sku) + '">' + dtEscape(r.name || '') + '</option>').join('');
  }, 200);
}
// The name comes from the suggestions already fetched, or from a lookup of
// that exact SKU - a SKU typed or pasted faster than the suggestions arrive
// is not "not in the catalogue".
async function b2bSkuPicked(i, value) {
  const l = B2B_LINES[i];
  if (!l) return;
  const sku = String(value || '').trim();
  l.sku = sku;
  const show = (t) => { const n = document.getElementById('b2bLineName' + i); if (n && B2B_LINES[i] === l && l.sku === sku) n.textContent = t; };
  if (!sku) return show('');
  if (!(sku in B2B_SKU_NAMES)) {
    try {
      const rows = await api('/api/b2b/skus?q=' + encodeURIComponent(sku));
      (Array.isArray(rows) ? rows : []).forEach(r => { B2B_SKU_NAMES[r.sku] = r.name || ''; });
    } catch (_) { return; }
  }
  if (sku in B2B_SKU_NAMES) { l.name = B2B_SKU_NAMES[sku]; show(l.name || sku); }
  else show('Not in the Unicommerce catalogue');
}

// Everything about one order on one screen, read only - the row in the table
// shows a summary, and opening the edit form just to read it invited mistakes.
function b2bView(idx) {
  const r = B2B_ROWS[idx];
  if (!r) return;
  _b2bCur = r.currency || 'INR';
  const sec = (t) => '<div style="margin:16px 0 6px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--brand-deep)">' + t + '</div>';
  const pair = (k, v) => '<div style="padding:6px 0;border-bottom:1px solid var(--border)"><div style="font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted-foreground)">'
    + k + '</div><div style="font-size:13.5px;margin-top:2px;word-break:break-word;white-space:pre-line">' + (v ? dtEscape(v) : '<span style="color:var(--faint)">—</span>') + '</div></div>';
  const grid = (items) => '<div style="display:grid;grid-template-columns:1fr 1fr;gap:0 18px">' + items.map(([k, v]) => pair(k, v)).join('') + '</div>';
  const lines = r.lines || [];
  const itemsHtml = lines.length
    ? '<div class="table-container" style="overflow-x:auto"><table><thead><tr><th>#</th><th>SKU</th><th style="text-align:right">Qty</th><th style="text-align:right">Price</th><th style="text-align:right">Discount</th><th style="text-align:right">Amount</th></tr></thead><tbody>'
      + lines.map((l, k) => '<tr><td>' + (k + 1) + '</td><td><b>' + dtEscape(l.sku) + '</b>' + (l.name ? '<div style="font-size:11.5px;color:var(--faint)">' + dtEscape(l.name) + '</div>' : '') + '</td>'
        + '<td style="text-align:right">' + l.qty + '</td><td style="text-align:right">' + b2bMoney(l.price) + '</td>'
        + '<td style="text-align:right">' + (l.disc_value ? (l.disc_type === 'amt' ? b2bMoney(l.disc_value) : l.disc_value + '%') : '—') + '</td>'
        + '<td style="text-align:right;font-weight:700">' + b2bMoney(l.amount) + '</td></tr>').join('')
      + '</tbody></table></div>'
    : grid([['What was sold', r.what_was_sold], ['Pieces × rate', (r.pieces != null ? r.pieces + ' pcs' : '') + (r.rate_per_piece != null ? ' × ' + b2bMoney(r.rate_per_piece) : '')]]);
  document.getElementById('b2bViewTitle').textContent = r.party_name;
  document.getElementById('b2bViewSub').innerHTML = [b2bPill(r.order_status, B2B_STATUS_PILL), b2bPill(r.payment_status, B2B_PAY_PILL),
    r.created_by_name ? '<span>Added by ' + dtEscape(r.created_by_name) + '</span>' : ''].filter(Boolean).join(' &nbsp; ');
  document.getElementById('b2bViewBody').innerHTML =
    sec('Party')
    + grid([['Owner', r.owner_name], ['Contact person', r.contact_person], ['Email 1', r.email], ['Email 2', r.email2],
            ['WhatsApp', r.whatsapp], ['Phone', r.phone]])
    + pair('Address', [r.address, [r.city, r.state, r.pincode].filter(Boolean).join(', ')].filter(Boolean).join('\n'))
    + sec('What was sold' + (lines.length ? ' · ' + lines.length + ' SKUs · ' + Number(r.pieces || 0).toLocaleString('en-IN') + ' pcs' : ''))
    + itemsHtml
    + sec('Money')
    + (r.gst_rate !== null && r.gst_rate !== undefined
      ? grid([['Before GST', b2bMoney(r.subtotal)], ['GST ' + Number(r.gst_rate) + '%',
              b2bMoney(Math.round((Number(r.total_order_value) - Number(r.subtotal)) * 100) / 100)]]) : '')
    + grid([['Order value' + (r.gst_rate !== null && r.gst_rate !== undefined ? ' (with GST)' : ''), b2bMoney(r.total_order_value)],
            ['Received', b2bMoney(r.amount_received)],
            ['Balance', b2bMoney(r.balance_amount)], ['Payment status', r.payment_status]])
    + sec('Dates')
    + grid([['Ordered', r.order_date ? b2bDate(r.order_date) : ''], ['Dispatched', r.dispatch_date ? b2bDate(r.dispatch_date) : ''],
            ['Delivered', r.delivery_date ? b2bDate(r.delivery_date) : ''], ['Order status', r.order_status]])
    + (r.remarks ? sec('Remarks') + '<div style="font-size:13.5px;white-space:pre-line">' + dtEscape(r.remarks) + '</div>' : '');
  document.getElementById('b2bViewEdit').onclick = () => { closeModal('b2bViewModal'); openB2B(idx); };
  document.getElementById('b2bViewModal').classList.add('open');
}

// The full list behind "N SKUs" in the table.
function b2bShowItems(idx) {
  const r = B2B_ROWS[idx];
  if (!r) return;
  _b2bCur = r.currency || 'INR';
  document.getElementById('b2bItemsTitle').textContent = r.party_name;
  document.getElementById('b2bItemsSub').textContent = r.lines.length + ' SKUs · '
    + Number(r.pieces || 0).toLocaleString('en-IN') + ' pcs · ' + b2bMoney(r.total_order_value)
    + (r.order_date ? ' · ordered ' + b2bDate(r.order_date) : '');
  document.getElementById('b2bItemsBody').innerHTML = r.lines.map((l, k) => '<tr>'
    + '<td>' + (k + 1) + '</td>'
    + '<td><b>' + dtEscape(l.sku) + '</b>' + (l.name ? '<div style="font-size:11.5px;color:var(--faint)">' + dtEscape(l.name) + '</div>' : '') + '</td>'
    + '<td style="text-align:right">' + l.qty + '</td>'
    + '<td style="text-align:right">' + b2bMoney(l.price) + '</td>'
    + '<td style="text-align:right">' + (l.disc_value ? (l.disc_type === 'amt' ? b2bMoney(l.disc_value) : l.disc_value + '%') : '—') + '</td>'
    + '<td style="text-align:right;font-weight:700">' + b2bMoney(l.amount) + '</td></tr>').join('')
    + (r.gst_rate !== null && r.gst_rate !== undefined
      ? '<tr><td></td><td>Before GST</td><td></td><td></td><td></td><td style="text-align:right">' + b2bMoney(r.subtotal) + '</td></tr>'
        + '<tr><td></td><td>GST ' + Number(r.gst_rate) + '%</td><td></td><td></td><td></td><td style="text-align:right">'
        + b2bMoney(Math.round((Number(r.total_order_value) - Number(r.subtotal)) * 100) / 100) + '</td></tr>' : '')
    + '<tr><td></td><td><b>Total</b></td><td style="text-align:right"><b>' + Number(r.pieces || 0) + '</b></td><td></td><td></td>'
    + '<td style="text-align:right"><b>' + b2bMoney(r.total_order_value) + '</b></td></tr>';
  document.getElementById('b2bItemsModal').classList.add('open');
}

async function loadB2B(){
  const body = document.getElementById('b2bBody');
  if (!body) return;
  body.innerHTML = '<tr><td colspan="9" class="empty">Loading…</td></tr>';

  const params = new URLSearchParams();
  const q = document.getElementById('b2bSearch').value.trim();
  const os = document.getElementById('b2bOrderFilter').value;
  const ps = document.getElementById('b2bPayFilter').value;
  if (q) params.set('q', q);
  if (os) params.set('order_status', os);
  if (ps) params.set('payment_status', ps);

  try {
    const [rows, meta] = await Promise.all([
      api('/api/b2b?book=' + B2B_BOOK + (params.toString() ? '&' + params : '')),
      api('/api/b2b/meta?book=' + B2B_BOOK),
    ]);
    if (rows.error) { body.innerHTML = `<tr><td colspan="9" class="empty">${dtEscape(rows.error)}</td></tr>`; return; }
    B2B_ROWS = Array.isArray(rows) ? rows : [];

    const tile = (label, value, sub, tone) => {
      const col = tone === 'warn' ? '#dc2626' : tone === 'good' ? '#16a34a' : 'var(--foreground)';
      return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:8px">${label}</div>
        <div style="font-size:22px;font-weight:800;line-height:1;color:${col}">${value}</div>
        ${sub ? `<div style="font-size:11.5px;color:var(--faint);margin-top:6px">${sub}</div>` : ''}
      </div>`;
    };
    const m = meta || {};
    const cancelled = Number((m.byOrderStatus || {})['Cancelled'] || 0);
    // Exports are totalled per currency - dollars and euros do not add up.
    const money = (k) => b2bExport()
      ? ((m.byCurrency || []).filter(c => c[k]).map(c => b2bMoney(c[k], '', c.currency)).join(' · ') || '0')
      : b2bMoney(m[k], '₹0', 'INR');
    const owed = b2bExport() ? (m.byCurrency || []).some(c => c.outstanding > 0) : Number(m.outstanding) > 0;
    document.getElementById('b2bTiles').innerHTML =
      tile('Orders', Number(m.liveOrders || 0), cancelled ? `${cancelled} cancelled, not counted` : 'on the book') +
      tile('Total sales', money('revenue'), `${Number(m.pieces || 0).toLocaleString('en-IN')} pieces`) +
      tile('Received', money('received'), null, 'good') +
      tile('Outstanding', money('outstanding'), 'still to come in', owed ? 'warn' : null);

    // The sheet is half the point of this page, so its absence is said out
    // loud rather than left for somebody to notice a week later.
    const note = document.getElementById('b2bNote');
    if (note) {
      if (m.sheet === false) {
        note.innerHTML = `⚠ Nothing is being written to the Bunai B2B Google Sheet yet — orders are saved here only. `
          + `Share the sheet with <b>${dtEscape(m.serviceAccount || 'the service account')}</b> as an Editor `
          + `and set B2B_SHEET_ID, and every order will go to both.`;
        note.style.cssText = 'display:block;font-size:12.5px;margin:0 2px 14px;padding:10px 14px;'
          + 'border-radius:9px;background:#fef9c3;border:1px solid #fde68a;color:#92400e';
      } else note.style.display = 'none';
    }

    if (!B2B_ROWS.length) {
      body.innerHTML = `<tr><td colspan="9" class="empty">No B2B orders yet — use <b>+ Add Order</b>.</td></tr>`;
      return;
    }
    body.innerHTML = B2B_ROWS.map((r, i) => {
      _b2bCur = r.currency || 'INR';
      const bal = Number(r.balance_amount);
      const owes = Number.isFinite(bal) && bal > 0;
      return `<tr onclick="b2bView(${i})" style="cursor:pointer" title="Click to see the whole order">
      <td>
        <b>${dtEscape(r.party_name)}</b>
        <div style="font-size:11.5px;color:var(--faint)">${[r.owner_name || r.contact_person, r.city, r.state].filter(Boolean).map(dtEscape).join(' · ') || '—'}</div>
        ${r.phone ? `<div style="font-size:11.5px;color:var(--faint)">${dtEscape(r.phone)}</div>` : ''}
      </td>
      <td style="font-size:13px;max-width:220px">
        ${(r.lines || []).length
          ? `<a href="#" onclick="event.stopPropagation();b2bShowItems(${i});return false" style="font-weight:600;color:var(--brand-deep);text-decoration:none">
               ${r.lines.length} SKU${r.lines.length === 1 ? '' : 's'} · ${Number(r.pieces || 0).toLocaleString('en-IN')} pcs</a>
             <div style="font-size:11.5px;color:var(--faint)">click for details</div>`
          : `${dtEscape(r.what_was_sold || '—')}
        ${(r.pieces !== null && r.pieces !== undefined) ? `<div style="font-size:11.5px;color:var(--faint)">${Number(r.pieces).toLocaleString('en-IN')} pcs${r.rate_per_piece !== null && r.rate_per_piece !== undefined ? ` × ${b2bMoney(r.rate_per_piece)}` : ''}</div>` : ''}`}
      </td>
      <td style="text-align:right;white-space:nowrap">
        <b style="font-size:13.5px">${b2bMoney(r.total_order_value)}</b>
        <div style="font-size:11.5px;color:${owes ? '#b45309' : 'var(--faint)'}">
          ${owes ? `${b2bMoney(r.balance_amount)} due` : 'settled'}</div>
      </td>
      <td>${b2bPill(r.payment_status, B2B_PAY_PILL)}</td>
      <td style="font-size:13px;white-space:nowrap">${b2bDate(r.order_date)}</td>
      <td style="font-size:13px;white-space:nowrap">${b2bDate(r.dispatch_date)}</td>
      <td style="font-size:13px;white-space:nowrap">${b2bDate(r.delivery_date)}</td>
      <td>${b2bPill(r.order_status, B2B_STATUS_PILL)}</td>
      <td style="white-space:nowrap" onclick="event.stopPropagation()">
        <button class="action-btn" onclick="openB2B(${i})">Edit</button>
        <button class="action-btn delete" style="margin-left:6px" onclick="deleteB2B(${r.id})">Delete</button>
      </td>
    </tr>`; }).join('');
  } catch (e) {
    body.innerHTML = `<tr><td colspan="9" class="empty">Could not load B2B orders — ${dtEscape(e.message || 'unknown error')}</td></tr>`;
  }
}

function openB2B(idx){
  const r = (idx === undefined || idx === null) ? null : B2B_ROWS[idx];
  const what = b2bExport() ? 'Export Order' : 'B2B Order';
  document.getElementById('b2bModalTitle').textContent = (r ? 'Edit ' : 'Add ') + what;
  // An export order picks its currency (dollars for a new one); domestic is rupees.
  const curSel = document.getElementById('b2bCurrency');
  curSel.innerHTML = Object.keys(B2B_CUR_SIGN).map(c => '<option value="' + c + '">' + c + ' (' + B2B_CUR_SIGN[c].trim() + ')</option>').join('');
  curSel.value = r ? (r.currency || 'INR') : (b2bExport() ? 'USD' : 'INR');
  document.getElementById('b2bCurWrap').style.display = b2bExport() ? '' : 'none';
  _b2bCur = curSel.value;
  document.querySelectorAll('#b2bModal .b2bCurSym').forEach(s => { s.textContent = b2bSign().trim(); });
  document.getElementById('b2bErr').style.display = 'none';
  const set = (el, v) => { document.getElementById(el).value = (v === null || v === undefined) ? '' : v; };
  document.getElementById('b2bEditId').value = r ? r.id : '';
  set('b2bParty', r?.party_name);
  set('b2bContact', r?.contact_person);
  set('b2bOwner', r?.owner_name);
  set('b2bEmail', r?.email);
  set('b2bEmail2', r?.email2);
  set('b2bPhone', r?.phone);
  set('b2bWhatsapp', r?.whatsapp);
  set('b2bAddress', r?.address);
  set('b2bCity', r?.city);
  set('b2bState', r?.state);
  set('b2bPincode', r?.pincode);
  // An order typed before SKU lines keeps its text; everything else is lines.
  const legacy = !!(r && !(r.lines || []).length && (r.what_was_sold || r.pieces !== null && r.pieces !== undefined));
  document.getElementById('b2bLegacy').style.display = legacy ? '' : 'none';
  document.getElementById('b2bLinesWrap').style.display = legacy ? 'none' : '';
  B2B_LINES = legacy ? [] : (r && r.lines && r.lines.length
    ? r.lines.map(l => ({ sku: l.sku, name: l.name || '', qty: String(l.qty), price: l.price === null ? '' : String(l.price),
        disc_type: l.disc_type || 'pct', disc_value: l.disc_value === null ? '' : String(l.disc_value) }))
    : [b2bBlankLine()]);
  b2bDrawLines();
  set('b2bSold', r?.what_was_sold);
  set('b2bPieces', r?.pieces);
  set('b2bRate', r?.rate_per_piece);
  // Before GST: the saved subtotal; an order from before GST has none, and its
  // total was the whole value, with no GST on it.
  set('b2bTotal', r ? (r.subtotal ?? r.total_order_value) : null);
  // Exports are zero-rated, so a new export order starts at 0%; domestic at 5%.
  const rate = !r ? (b2bExport() ? 0 : 5) : (r.gst_rate === null || r.gst_rate === undefined ? 0 : Number(r.gst_rate));
  const preset = rate === 0 || rate === 5 || rate === 18;
  document.getElementById('b2bGst').value = preset ? String(rate) : 'custom';
  document.getElementById('b2bGstCustom').value = preset ? '' : String(rate);
  document.getElementById('b2bGstCustom').style.display = preset ? 'none' : '';
  set('b2bPayStatus', r?.payment_status);
  set('b2bReceived', r?.amount_received);
  set('b2bOrdered', r?.order_date);
  set('b2bDispatched', r?.dispatch_date);
  set('b2bDelivered', r?.delivery_date);
  set('b2bStatus', r?.order_status);
  set('b2bRemarks', r?.remarks);
  // A saved order's total is its own; only a blank form lets pieces × rate
  // fill it in as you type.
  const totalEl = document.getElementById('b2bTotal');
  if (r && r.total_order_value !== null && r.total_order_value !== undefined) totalEl.dataset.typed = '1';
  else delete totalEl.dataset.typed;
  const payEl = document.getElementById('b2bPayStatus');
  if (r && r.payment_status) payEl.dataset.typed = '1';
  else delete payEl.dataset.typed;
  b2bRecalc();
  document.getElementById('b2bModal').classList.add('open');
}

async function saveB2B(btn){
  const err = document.getElementById('b2bErr');
  err.style.display = 'none';
  const val = (id) => document.getElementById(id).value.trim();
  const id = document.getElementById('b2bEditId').value;
  const body = {
    party_name: val('b2bParty'), contact_person: val('b2bContact'), owner_name: val('b2bOwner'),
    email: val('b2bEmail'), email2: val('b2bEmail2'), phone: val('b2bPhone'), whatsapp: val('b2bWhatsapp'),
    address: val('b2bAddress'), city: val('b2bCity'), state: val('b2bState'), pincode: val('b2bPincode'),
    what_was_sold: val('b2bSold'),
    lines: B2B_LINES.filter(l => l.sku.trim()).map(l => ({ sku: l.sku.trim(), qty: l.qty, price: l.price,
      disc_type: l.disc_type, disc_value: l.disc_value })),
    pieces: val('b2bPieces'), rate_per_piece: val('b2bRate'), total_order_value: val('b2bTotal'), gst_rate: b2bGstRate(),
    book: B2B_BOOK, currency: b2bExport() ? val('b2bCurrency') : 'INR',
    payment_status: val('b2bPayStatus'), amount_received: val('b2bReceived'),
    order_date: val('b2bOrdered'), dispatch_date: val('b2bDispatched'),
    delivery_date: val('b2bDelivered'), order_status: val('b2bStatus'), remarks: val('b2bRemarks'),
  };
  if (!body.party_name) { err.textContent = 'The party name is required'; err.style.display = 'block'; return; }
  const noPrice = body.lines.findIndex(l => b2bNum(l.price) === null);
  if (noPrice > -1) { err.textContent = 'Line ' + (noPrice + 1) + ' (' + body.lines[noPrice].sku + ') has no price.'; err.style.display = 'block'; return; }

  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = id ? await api('/api/b2b/' + id, 'PUT', body)
                 : await api('/api/b2b', 'POST', body);
    if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
    closeModal('b2bModal');
    // Saved either way; whether it reached the sheet is a separate fact and is
    // reported as one.
    if (r.sheet === null) showToast('✅ Saved');
    else if (r.sheet) showToast('✅ Saved — and written to the sheet');
    else showToast('⚠️ Saved here, but not to the sheet — ' + (r.sheetError || 'no sheet configured'),
      'error', 9000);
    loadB2B();
    loadB2BParties();   // a first order turns a party into a customer: the counts move
  } finally { done(); }
}

// ══════════════════════════════════════════════════════
// INVENTORY AGEING — stock on hand by how long it has been in the warehouse.
// ══════════════════════════════════════════════════════
const AG_COLOUR = { 'Fresh': '#15803d', 'Normal': '#0369a1', 'Slow Moving': '#b45309', 'Ageing': '#c2410c', 'High Ageing': '#b91c1c', 'Critical': '#991b1b', 'Dead Stock': '#4b5563' };
let _agBucket = '', _agTimer = null, _agSeq = 0, _agWhFilled = false;
// Grouped by style (one row per design, the average age outside, the SKUs inside) unless unticked.
let _agGroup = true;
function agToggleGroup(on) { _agGroup = on; loadAgeing(); }
function agDebounced() { clearTimeout(_agTimer); _agTimer = setTimeout(loadAgeing, 300); }
function agParams() {
  const p = new URLSearchParams();
  const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
  [['q', 'agSearch'], ['warehouse', 'agWarehouse'], ['source', 'agSource'], ['min', 'agMin'], ['max', 'agMax']].forEach(([k, id]) => { if (v(id)) p.set(k, v(id)); });
  if (_agBucket) p.set('bucket', _agBucket);
  return p;
}
function agClearFilters() {
  ['agSearch', 'agWarehouse', 'agSource', 'agMin', 'agMax'].forEach(id => { document.getElementById(id).value = ''; });
  _agBucket = '';
  loadAgeing();
}
function agPickBucket(name) { _agBucket = _agBucket === name ? '' : name; loadAgeing(); }

async function loadAgeing() {
  const body = document.getElementById('agBody');
  const seq = ++_agSeq;
  let d;
  const gp = agParams(); if (_agGroup) gp.set('group', '1');
  try { d = await api('/api/ageing?' + gp); } catch (e) { d = { error: e.message || 'error' }; }
  if (seq !== _agSeq) return;
  if (d.error) { body.innerHTML = '<tr><td colspan="14" class="empty">Could not load — ' + dtEscape(d.error) + '</td></tr>'; return; }
  const sel = document.getElementById('agWarehouse');
  if (!_agWhFilled) { sel.innerHTML = '<option value="">All warehouses</option>' + d.warehouses.map(w => '<option>' + dtEscape(w) + '</option>').join(''); _agWhFilled = true; }
  const num = (v) => Number(v || 0).toLocaleString('en-IN');
  document.getElementById('agBuckets').innerHTML = d.summary.map(b =>
    '<div onclick="agPickBucket(\'' + b.bucket + '\')" style="cursor:pointer;border:1px solid ' + (_agBucket === b.bucket ? AG_COLOUR[b.bucket] : 'var(--border)') + ';border-radius:12px;padding:10px 12px;background:' + (_agBucket === b.bucket ? 'var(--brand-tint)' : 'var(--card)') + '">'
    + '<div style="font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:' + AG_COLOUR[b.bucket] + '">' + b.bucket + '</div>'
    + '<div style="font-size:20px;font-weight:800">' + num(b.units) + '<span style="font-size:11px;font-weight:500;color:var(--muted-foreground)"> units</span></div>'
    + '<div style="font-size:11.5px;color:var(--muted-foreground)">' + num(b.rows) + ' rows' + (b.value ? ' · ₹' + num(Math.round(b.value)) : '') + '</div></div>').join('');
  const anyFilter = [...agParams().keys()].length > 0;
  const grouped = !!d.groups;
  document.getElementById('agClear').style.display = anyFilter ? '' : 'none';
  document.getElementById('agNote').textContent = grouped
    ? d.groupCount.toLocaleString('en-IN') + ' styles · ' + d.total.toLocaleString('en-IN') + ' rows' + (d.truncated ? ' · first 400 styles shown (the Excel has all)' : '')
    : d.total.toLocaleString('en-IN') + ' rows' + (d.truncated ? ' · first 1,000 shown (the Excel has all)' : '');
  const rti = d.receiveToInward;
  document.getElementById('agRti').textContent = rti && rti.avg != null ? 'Receive → inward: ' + rti.avg + ' days avg (' + rti.n + ' GRN' + (rti.n === 1 ? '' : 's') + ')' : '';
  document.getElementById('agHistoryNote').textContent = 'Ageing as of ' + d.today + '. "Estimated" dates come from the daily stock history, which starts on ' + d.historyFrom
    + ' - stock already there that day shows "on or before" it. Add the real inward dates with + Inward batch or Upload batches.';
  const date = (r) => (r.early ? '≤ ' : '') + r.inward_date;
  const head = document.getElementById('agHead');
  if (grouped) {
    // As on the Stock page: the style (no size), its product, the pieces in all sizes, the average age. A click opens the details.
    head.innerHTML = '<tr><th style="width:44px">#</th><th>SKU</th><th>Product</th><th style="text-align:right">Total qty</th><th style="text-align:right">Ageing (avg days)</th><th>Bucket</th></tr>';
    body.innerHTML = d.groups.length ? d.groups.map((g, i) => '<tr onclick="agDetailOpen(\'' + dtEscape(g.style).replace(/'/g, '') + '\')" style="cursor:pointer" title="Click for the sizes and batches of this style">'
      + '<td style="color:var(--faint);font-variant-numeric:tabular-nums">' + (i + 1) + '</td>'
      + '<td style="white-space:nowrap;font-family:var(--font-mono);font-size:12.5px;font-weight:700">' + dtEscape(g.style) + '</td>'
      + '<td>' + dtEscape(g.product || '—') + '</td>'
      + '<td style="text-align:right;font-weight:600;font-variant-numeric:tabular-nums">' + num(g.qty) + '</td>'
      + '<td style="text-align:right;font-weight:800;font-variant-numeric:tabular-nums" title="Average age of the units. Oldest unit: ' + g.oldest_age + ' days">' + (g.early ? '≥ ' : '') + g.avg_age + '</td>'
      + '<td><span style="font-size:11.5px;font-weight:700;color:' + AG_COLOUR[g.bucket] + '">' + g.bucket + '</span></td></tr>').join('')
      : '<tr><td colspan="6" class="empty">No stock matches this filter</td></tr>';
    return;
  }
  head.innerHTML = '<tr><th>SKU</th><th>Product</th><th>Category</th><th>Size</th><th>Colours</th><th>Warehouse</th><th>Inward date</th><th style="text-align:right">Qty</th><th style="text-align:right">Cost</th><th style="text-align:right">Stock value</th><th>Last sale</th><th style="text-align:right">Sales 30d</th><th style="text-align:right">Age (days)</th><th>Bucket</th></tr>';
  body.innerHTML = d.rows.length ? d.rows.map(r => '<tr>'
    + '<td style="font-family:var(--font-mono);font-size:12px;white-space:nowrap">' + dtEscape(r.sku) + '</td>'
    + '<td>' + dtEscape(r.product || '—') + '</td><td>' + dtEscape(r.category || '—') + '</td><td>' + dtEscape(r.size || '—') + '</td><td style="font-size:11.5px">' + (r.kurta || r.pant || r.dupatta ? 'K: ' + dtEscape(r.kurta || '—') + '<br>P: ' + dtEscape(r.pant || '—') + '<br>D: ' + dtEscape(r.dupatta || '—') : '—') + '</td>'
    + '<td style="white-space:nowrap">' + dtEscape(r.warehouse) + '</td>'
    + '<td style="white-space:nowrap">' + date(r) + '<div style="font-size:10.5px;color:' + (r.source === 'Entered' ? '#15803d' : 'var(--faint)') + '">' + r.source + '</div></td>'
    + '<td style="text-align:right;font-weight:600">' + num(r.qty) + '</td>'
    + '<td style="text-align:right">' + (r.cost == null ? '—' : '₹' + num(r.cost)) + '</td>'
    + '<td style="text-align:right">' + (r.value == null ? '—' : '₹' + num(Math.round(r.value))) + '</td>'
    + '<td style="white-space:nowrap">' + (r.last_sale || '—') + '</td>'
    + '<td style="text-align:right">' + num(r.sales30) + '</td>'
    + '<td style="text-align:right;font-weight:700">' + (r.early ? '≥ ' : '') + r.age_days + '</td>'
    + '<td><span style="font-size:11.5px;font-weight:700;color:' + AG_COLOUR[r.bucket] + '">' + r.bucket + '</span></td></tr>').join('')
    : '<tr><td colspan="14" class="empty">No stock matches this filter</td></tr>';
}

// ── One style in full: the sizes, and under each the batches it is made of ──
let _agdStyle = '';
// The colours (kurta, pant, dupatta) of the style open in the details window.
async function agSaveColours(btn) {
  const v = (k) => (document.getElementById('agc-' + k) || {}).value || '';
  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = await api('/api/ageing/style-colours', 'PUT', { style: _agdStyle, kurta: v('kurta'), pant: v('pant'), dupatta: v('dupatta') });
    if (r.error) return showToast('⚠️ ' + r.error, 'error');
    showToast('✅ Colours saved');
  } finally { done(); }
}
async function agDetailOpen(style) {
  _agdStyle = style;
  document.getElementById('agdTitle').textContent = style;
  document.getElementById('agdBody').innerHTML = '<div class="empty">Loading…</div>';
  document.getElementById('agDetailModal').classList.add('open');
  let d;
  try { d = await api('/api/ageing/style?style=' + encodeURIComponent(style)); }
  catch (e) { d = { error: 'Could not load this just now (' + (e && e.message ? e.message : 'no answer') + '). Close it and try again.' }; }
  if (_agdStyle !== style) return;
  if (d.error) { document.getElementById('agdBody').innerHTML = '<div class="empty">' + dtEscape(d.error) + '</div>'; return; }
  const num = (v) => Number(v || 0).toLocaleString('en-IN');
  const chip = (l, v, c) => '<div style="border:1px solid var(--border);border-radius:10px;padding:8px 12px;min-width:120px"><div style="font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted-foreground)">' + l
    + '</div><div style="font-size:17px;font-weight:800' + (c ? ';color:' + c : '') + '">' + v + '</div></div>';
  document.getElementById('agdTitle').textContent = d.style + ' · ' + (d.product || '');
  const early = d.skus.some(k => k.batches.some(b => b.early));
  let h = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">'
    + chip('Units in stock', num(d.qty)) + chip('Average age', (early ? '≥ ' : '') + d.avg_age + ' days', AG_COLOUR[d.bucket]) + chip('Bucket', d.bucket, AG_COLOUR[d.bucket])
    + chip('Oldest unit', (early ? '≥ ' : '') + d.oldest_age + ' days') + chip('Sold, last 30 days', num(d.sales30)) + (d.value != null ? chip('Stock value', '₹' + num(Math.round(d.value))) : '') + '</div>'
    + '<div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px"><b style="font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted-foreground)">Colours</b>'
    + [['kurta', 'Kurta'], ['pant', 'Pant'], ['dupatta', 'Dupatta']].map(([k2, lab]) => '<label style="font-size:12px;margin:0">' + lab + '<input type="text" id="agc-' + k2 + '" maxlength="60" value="' + dtEscape(d[k2] || '') + '" placeholder="' + lab + ' colour" style="width:150px;display:block"/></label>').join('')
    + '<button class="btn btn-sm btn-outline" onclick="agSaveColours(this)">Save colours</button></div>'
    + '<div style="font-size:12px;color:var(--muted-foreground);margin-bottom:8px">The average counts each unit: a size with more units weighs more. Oldest stock is taken as sold first, so what is left is the newest batches.</div>';
  h += d.skus.map(k => '<div style="border:1px solid var(--border);border-radius:12px;margin-bottom:10px;overflow:hidden">'
    + '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:9px 12px;background:var(--muted)">'
    + '<span style="font-size:15px;font-weight:800;min-width:56px">' + dtEscape(k.size) + '</span>'
    + '<span style="font-family:var(--font-mono);font-size:12px">' + dtEscape(k.sku) + '</span><span style="flex:1"></span>'
    + '<span><b>' + num(k.qty) + '</b> units</span>'
    + '<span>avg <b>' + (k.batches.some(b => b.early) ? '≥ ' : '') + k.avg_age + '</b> days</span>'
    + '<span style="font-weight:700;color:' + AG_COLOUR[k.bucket] + '">' + k.bucket + '</span>'
    + '<span style="color:var(--muted-foreground)">sold 30d: ' + num(k.sales30) + (k.last_sale ? ' · last sale ' + k.last_sale : '') + '</span></div>'
    + '<table style="width:100%;font-size:12.5px"><thead><tr><th>Inward (live)</th><th>Received from vendor</th><th>GRN</th><th style="text-align:right">Units</th><th style="text-align:right">Age (days)</th><th>Source</th></tr></thead><tbody>'
    + k.batches.map(b => '<tr><td>' + (b.early ? '≤ ' : '') + b.inward_date + '</td><td>' + (b.receive_date || '<span style="color:var(--faint)">—</span>') + '</td>'
      + '<td>' + dtEscape(b.grn || b.note || '—') + '</td><td style="text-align:right;font-weight:600">' + num(b.qty) + '</td>'
      + '<td style="text-align:right;font-weight:700">' + (b.early ? '≥ ' : '') + b.age_days + '</td>'
      + '<td style="font-size:11.5px;color:' + (b.source === 'Entered' ? '#15803d' : 'var(--faint)') + '">' + (b.source === 'Entered' ? 'Entered' : 'Estimated from stock history') + '</td></tr>').join('')
    + '</tbody></table></div>').join('');
  document.getElementById('agdBody').innerHTML = h;
}

// ── Receiving: challan → QC → GRN ──
// Goods arrive: a challan (pending QC) is given to the vendor. After QC the GRN is made with what was accepted,
// rejected and damaged. The stock then goes live in Unicommerce and the ageing starts by itself.
let _grnVendors = null, _grnTab = 'pending', _grnMode = 'grn', _grnTimer = null;
const GRN_TABS = [['all', 'All'], ['pending', 'Pending QC'], ['grns', 'GRNs'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['damaged', 'Damaged']];
const grnNum = (v) => { const t = String(v == null ? '' : v).replace(/,/g, '').trim(); if (t === '') return 0; const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : NaN; };
function grnDebounced() { clearTimeout(_grnTimer); _grnTimer = setTimeout(grnListLoad, 300); }
function grnListOpen(tab) {
  if (tab) _grnTab = tab;
  document.getElementById('grnListModal').classList.add('open');
  grnListLoad();
}
function grnPickTab(t) { _grnTab = t; document.getElementById('grnSearch').value = ''; grnListLoad(); }
async function grnListLoad() {
  const n = (v) => Number(v || 0).toLocaleString('en-IN');
  const head = document.getElementById('grnListHead'), body = document.getElementById('grnListBody');
  const seq = ++_grnSeq;
  const q = document.getElementById('grnSearch').value.trim();
  document.getElementById('grnTabs').innerHTML = GRN_TABS.map(([k, label]) => '<div class="lv-tab' + (_grnTab === k ? ' active' : '') + '" onclick="grnPickTab(\'' + k + '\')">' + label + '</div>').join('');
  body.innerHTML = '<tr><td colspan="10" class="empty">Loading…</td></tr>';
  if (['accepted', 'rejected', 'damaged'].includes(_grnTab)) {
    const d = await api('/api/ageing/grn-lines?kind=' + _grnTab + (q ? '&q=' + encodeURIComponent(q) : ''));
    if (seq !== _grnSeq) return;
    if (d.error) { body.innerHTML = '<tr><td colspan="10" class="empty">' + dtEscape(d.error) + '</td></tr>'; return; }
    const colour = { accepted: '#15803d', rejected: '#b91c1c', damaged: '#b45309' }[_grnTab];
    head.innerHTML = '<tr><th>GRN</th><th>Vendor</th><th>Received</th><th>QC done</th><th>SKU</th><th>Product</th><th>Size</th><th style="text-align:right">' + _grnTab[0].toUpperCase() + _grnTab.slice(1) + ' qty</th><th>Inward (live)</th></tr>';
    document.getElementById('grnTotal').textContent = d.rows.length + ' entries · ' + n(d.total) + ' pieces ' + _grnTab;
    body.innerHTML = d.rows.length ? d.rows.map(r => '<tr><td><b>' + dtEscape(r.grn_no) + '</b>' + (r.challan_no ? '<div style="font-size:10.5px;color:var(--faint)">' + dtEscape(r.challan_no) + '</div>' : '') + '</td><td>' + dtEscape(r.vendor_company || r.vendor_name || '—') + '</td><td>' + r.receive_date + '</td><td>' + (r.qc_date || '—') + '</td>'
      + '<td style="font-family:var(--font-mono);font-size:12px">' + dtEscape(r.sku) + '</td><td>' + dtEscape(r.product || '—') + '</td><td>' + dtEscape(r.size || '—') + '</td>'
      + '<td style="text-align:right;font-weight:700;color:' + colour + '">' + n(r.qty) + '</td><td>' + (r.inward_date || '—') + '</td></tr>').join('')
      : '<tr><td colspan="9" class="empty">No ' + _grnTab + ' entries.</td></tr>';
    return;
  }
  const d = await api('/api/ageing/grns');
  if (seq !== _grnSeq) return;
  if (d.error) { body.innerHTML = '<tr><td colspan="10" class="empty">' + dtEscape(d.error) + '</td></tr>'; return; }
  document.getElementById('grnAvg').textContent = d.avg_days != null ? 'Receive → inward: ' + d.avg_days + ' days on average (' + d.counted + ' GRN' + (d.counted === 1 ? '' : 's') + ' with both dates).' : '';
  const admin = ME && ME.role === 'admin';
  if (_grnTab === 'all') {
    // Every challan and GRN ever made, whoever made it - sorted by the
    // vendor's company so the same vendor's entries sit together.
    const rows = d.rows.filter(g => !q || [g.grn_no, g.challan_no, g.vendor_name, g.vendor_company, g.created_by_name, g.skus, g.note].join(' ').toLowerCase().includes(q.toLowerCase()))
      .slice().sort((a, b) => (a.vendor_company || a.vendor_name || '').localeCompare(b.vendor_company || b.vendor_name || ''));
    document.getElementById('grnTotal').textContent = rows.length + ' challan' + (rows.length === 1 ? '' : 's') + ' and GRNs';
    head.innerHTML = '<tr><th>GRN / Challan</th><th>Vendor</th><th>Receiver</th><th>Received on</th><th>Status</th><th>SKUs</th><th style="text-align:right">Received qty</th><th>Action</th></tr>';
    body.innerHTML = rows.length ? rows.map(g => {
      const pending = g.qc_status === 'Pending QC';
      const no = pending
        ? '<b>' + dtEscape(g.challan_no) + '</b>'
        : '<b>' + dtEscape(g.grn_no) + '</b>' + (g.challan_no ? '<div style="font-size:10.5px;color:var(--faint)">' + dtEscape(g.challan_no) + '</div>' : '');
      const status = pending
        ? '<span style="color:#b45309;font-weight:600">Pending QC</span>'
        : '<span style="color:#15803d;font-weight:600">Done</span>';
      const action = pending
        ? '<button class="btn btn-sm btn-primary" onclick="grnOpen(' + g.id + ',\'qc\')">Do QC → GRN</button> '
          + '<button class="btn btn-sm btn-outline" onclick="grnChallan(' + g.id + ', this)">Challan PDF</button> <button class="btn btn-sm btn-outline" onclick="grnOpen(' + g.id + ',\'challan\')">Edit</button>'
        : (g.challan_no ? '<button class="btn btn-sm btn-outline" onclick="grnChallan(' + g.id + ', this)">Challan</button> ' : '')
          + '<button class="btn btn-sm btn-outline" onclick="grnPdf(' + g.id + ', this)">GRN PDF</button> '
          + '<button class="btn btn-sm btn-outline" onclick="grnOpen(' + g.id + ',\'grn\')">Edit</button>';
      return '<tr><td>' + no + '</td><td>' + dtEscape(g.vendor_company || g.vendor_name || '—') + '</td>'
        + '<td>' + dtEscape(g.created_by_name || '—') + '</td><td>' + g.receive_date + '</td><td>' + status + '</td>'
        + '<td style="font-size:12px;color:var(--muted-foreground);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + dtEscape(g.skus || '') + '">' + g.line_count + ' SKU' + (g.line_count === 1 ? '' : 's') + '</td>'
        + '<td style="text-align:right;font-weight:700">' + n(g.received) + '</td>'
        + '<td style="white-space:nowrap">' + action + (admin ? ' <button class="btn btn-sm btn-outline" onclick="grnDelete(' + g.id + ')">Delete</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="8" class="empty">No challans or GRNs yet.</td></tr>';
    return;
  }
  const pending = _grnTab === 'pending';
  const rows = d.rows.filter(g => (pending ? g.qc_status === 'Pending QC' : g.qc_status !== 'Pending QC')
    && (!q || [g.grn_no, g.challan_no, g.vendor_name, g.vendor_company, g.skus, g.note].join(' ').toLowerCase().includes(q.toLowerCase())));
  document.getElementById('grnTotal').textContent = rows.length + (pending ? ' challan' : ' GRN') + (rows.length === 1 ? '' : 's');
  head.innerHTML = pending
    ? '<tr><th>Challan</th><th>Vendor</th><th>Received on</th><th style="text-align:right">Pieces received</th><th>SKUs</th><th>Action</th></tr>'
    : '<tr><th>GRN</th><th>Vendor</th><th>Received</th><th>Inward (live)</th><th style="text-align:right">Days</th><th style="text-align:right">Received qty</th><th style="text-align:right">Rejected</th><th style="text-align:right">Damaged</th><th style="text-align:right">Accepted</th><th>Action</th></tr>';
  body.innerHTML = rows.length ? rows.map(g => pending
    ? '<tr><td><b>' + dtEscape(g.challan_no) + '</b></td><td>' + dtEscape(g.vendor_company || g.vendor_name || '—') + '</td><td>' + g.receive_date + '</td><td style="text-align:right;font-weight:700">' + n(g.received) + '</td>'
      + '<td style="font-size:12px;color:var(--muted-foreground);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + dtEscape(g.skus || '') + '">' + g.line_count + ' SKU' + (g.line_count === 1 ? '' : 's') + '</td>'
      + '<td style="white-space:nowrap"><button class="btn btn-sm btn-primary" onclick="grnOpen(' + g.id + ',\'qc\')">Do QC → GRN</button> '
      + '<button class="btn btn-sm btn-outline" onclick="grnChallan(' + g.id + ', this)">Challan PDF</button> <button class="btn btn-sm btn-outline" onclick="grnOpen(' + g.id + ',\'challan\')">Edit</button>'
      + (admin ? ' <button class="btn btn-sm btn-outline" onclick="grnDelete(' + g.id + ')">Delete</button>' : '') + '</td></tr>'
    : '<tr><td><b>' + dtEscape(g.grn_no) + '</b>' + (g.challan_no ? '<div style="font-size:10.5px;color:var(--faint)">' + dtEscape(g.challan_no) + '</div>' : '') + '<div style="font-size:11px;color:var(--muted-foreground)">' + g.line_count + ' SKU' + (g.line_count === 1 ? '' : 's') + '</div></td>'
      + '<td>' + dtEscape(g.vendor_company || g.vendor_name || '—') + '</td><td>' + g.receive_date + '</td>'
      + '<td>' + (g.inward_date
        ? g.inward_date + '<div style="font-size:10.5px;color:' + (g.inward_source === 'Unicommerce' ? '#15803d' : 'var(--faint)') + '">' + (g.inward_source === 'Unicommerce' ? 'from Unicommerce' : 'set by hand') + '</div>'
        : '<span style="color:#b45309;font-weight:600">' + (g.live_lines > 0 ? g.live_lines + ' of ' + g.inward_lines + ' SKUs live' : 'Waiting for stock in Unicommerce') + '</span>') + '</td>'
      + '<td style="text-align:right">' + (g.days == null ? '—' : g.days) + '</td><td style="text-align:right">' + n(g.received) + '</td>'
      + '<td style="text-align:right;color:' + (g.rejected ? '#b91c1c' : '') + '">' + n(g.rejected) + '</td><td style="text-align:right;color:' + (g.damaged ? '#b91c1c' : '') + '">' + n(g.damaged) + '</td>'
      + '<td style="text-align:right;font-weight:700">' + n(g.inward) + '</td>'
      + '<td style="white-space:nowrap">' + (g.inward_date ? '' : '<button class="btn btn-sm btn-outline" title="Only if Unicommerce does not show the stock yet" onclick="grnMarkInward(' + g.id + ')">Set date by hand</button> ')
      + (g.challan_no ? '<button class="btn btn-sm btn-outline" onclick="grnChallan(' + g.id + ', this)">Challan</button> ' : '')
      + '<button class="btn btn-sm btn-outline" onclick="grnPdf(' + g.id + ', this)">GRN PDF</button> '
      + '<button class="btn btn-sm btn-outline" onclick="grnOpen(' + g.id + ',\'grn\')">Edit</button>'
      + (admin ? ' <button class="btn btn-sm btn-outline" onclick="grnDelete(' + g.id + ')">Delete</button>' : '') + '</td></tr>').join('')
    : '<tr><td colspan="10" class="empty">' + (pending ? 'No goods waiting for QC.' : 'No GRNs yet.') + '</td></tr>';
}
let _grnSeq = 0;
const grnPdf = (id, btn) => downloadPdf('/api/ageing/grns/' + id + '/grn.pdf', btn, 'GRN.pdf', 'Could not make the GRN');
const grnChallan = (id, btn) => downloadPdf('/api/ageing/grns/' + id + '/challan.pdf', btn, 'Challan.pdf', 'Could not make the challan');
async function grnMarkInward(id) {
  const d = await uiPrompt('Date the goods went live on the website (YYYY-MM-DD):', new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
  if (!d) return;
  const r = await api('/api/ageing/grns/' + id + '/inward', 'POST', { inward_date: d.trim() });
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  showToast('✅ Ageing starts from ' + d.trim());
  grnListLoad(); loadAgeing();
}
async function grnDelete(id) {
  if (!await uiConfirm('Delete this and the stock batches it made?')) return;
  const r = await api('/api/ageing/grns/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  grnListLoad(); loadAgeing();
}
// Suggestions while typing a SKU (or a style): from 3 letters, the catalogue's SKUs that start with it.
const _grnNames = new Map();
let _grnSuggestT = null;
function grnSuggest(inp, forStyle) {
  const q = inp.value.trim();
  if (!forStyle) { const tr = inp.closest('tr'); const nm = _grnNames.get(q.toUpperCase()); if (tr && nm !== undefined) tr.querySelector('.grn-name').textContent = nm; }
  clearTimeout(_grnSuggestT);
  if (q.length < 3) return;
  _grnSuggestT = setTimeout(async () => {
    const rows = await api('/api/ageing/style-skus?q=' + encodeURIComponent(q));
    if (!Array.isArray(rows)) return;
    rows.forEach(r => _grnNames.set(String(r.sku).toUpperCase(), r.name || ''));
    const dl = document.getElementById(forStyle ? 'grnStyleList' : 'grnSkuList');
    const seen = new Set();
    dl.innerHTML = rows.map(r => {
      const v = forStyle && r.size ? r.sku.slice(0, r.sku.length - r.size.length - 1) : r.sku;
      if (seen.has(v)) return '';
      seen.add(v);
      return '<option value="' + dtEscape(v) + '">' + dtEscape(r.name || '') + '</option>';
    }).join('');
    if (!forStyle) { const tr = inp.closest('tr'); const nm = _grnNames.get(inp.value.trim().toUpperCase()); if (tr && nm !== undefined) tr.querySelector('.grn-name').textContent = nm; }
  }, 250);
}
function grnLineHtml(l) {
  const ro = _grnMode === 'qc' ? ' readonly style="text-align:right;background:var(--muted)"' : ' style="text-align:right"';
  return '<tr class="grn-line"><td class="grn-n" style="color:var(--faint);text-align:center;font-size:12.5px"></td>'
    + '<td><input type="text" class="grn-sku" maxlength="120" list="grnSkuList" autocomplete="off" oninput="grnSuggest(this, false)" value="' + dtEscape(l.sku || '') + '"' + (_grnMode === 'qc' ? ' readonly' : '') + '/></td>'
    + '<td class="grn-name" style="font-size:12px;color:var(--muted-foreground)">' + dtEscape(l.name || '') + '</td>'
    + '<td><input type="text" class="grn-rec" inputmode="decimal" value="' + (l.received_qty || '') + '" oninput="grnRecalc()"' + ro + '/></td>'
    + '<td class="grn-bad"><input type="text" class="grn-rej" inputmode="decimal" value="' + (l.rejected_qty || '') + '" oninput="grnRecalc()" style="text-align:right"/></td>'
    + '<td class="grn-bad"><input type="text" class="grn-dmg" inputmode="decimal" value="' + (l.damaged_qty || '') + '" oninput="grnRecalc()" style="text-align:right"/></td>'
    + '<td class="grn-in grn-bad" style="text-align:right;font-weight:700">0</td>'
    + '<td><button type="button" class="btn btn-sm btn-outline" onclick="this.closest(\'tr\').remove();grnRecalc()">✕</button></td></tr>';
}
function grnAddLine(l) { document.getElementById('grnLines').insertAdjacentHTML('beforeend', grnLineHtml(l || {})); grnRecalc(); }
function grnRecalc() {
  let rec = 0, bad = 0, inw = 0;
  document.querySelectorAll('#grnLines tr').forEach((tr, i) => {
    tr.querySelector('.grn-n').textContent = i + 1;
    const q = ['.grn-rec', '.grn-rej', '.grn-dmg'].map(c => { const el = tr.querySelector(c), v = grnNum(el.value); el.style.borderColor = Number.isNaN(v) ? '#dc2626' : ''; return Number.isNaN(v) ? 0 : v; });
    const live = q[0] - q[1] - q[2];
    const cell = tr.querySelector('.grn-in');
    cell.textContent = live.toLocaleString('en-IN'); cell.style.color = live < 0 ? '#dc2626' : '';
    rec += q[0]; bad += q[1] + q[2]; inw += Math.max(0, live);
  });
  document.getElementById('grnTotRec').textContent = rec.toLocaleString('en-IN');
  document.getElementById('grnTotBad').textContent = bad.toLocaleString('en-IN');
  document.getElementById('grnTotIn').textContent = inw.toLocaleString('en-IN');
}
// A style's sizes, from the catalogue, as lines to fill the received quantities into.
async function grnAddStyle() {
  const q = document.getElementById('grnStyleQ').value.trim();
  if (q.length < 3) return showToast('Type at least 3 letters of the style or SKU', 'error');
  const rows = await api('/api/ageing/style-skus?q=' + encodeURIComponent(q));
  if (!Array.isArray(rows) || !rows.length) return showToast('⚠️ No SKU starts with "' + q + '"', 'error');
  const have = new Set([...document.querySelectorAll('#grnLines .grn-sku')].map(x => x.value.trim()));
  const fresh = rows.filter(r => !have.has(r.sku));
  const first = document.querySelector('#grnLines tr');
  if (first && !first.querySelector('.grn-sku').value.trim() && !first.querySelector('.grn-rec').value.trim()) first.remove();
  fresh.forEach(r => grnAddLine({ sku: r.sku, name: r.name }));
  document.getElementById('grnStyleQ').value = '';
  showToast(fresh.length + ' SKU' + (fresh.length === 1 ? '' : 's') + ' added - fill in the quantities');
}
// mode: 'challan' (goods just received, pending QC), 'qc' (QC done on a challan: makes the GRN), 'grn' (a GRN, new or edited).
async function grnOpen(id, mode) {
  if (!_grnVendors) { const v = await api('/api/ageing/vendors'); _grnVendors = Array.isArray(v) ? v : []; }
  let g = null;
  if (id) { g = await api('/api/ageing/grns/' + id); if (g.error) return showToast('⚠️ ' + g.error, 'error'); }
  _grnMode = mode || 'grn';
  const m = _grnMode, el = (i) => document.getElementById(i);
  el('grnTitle').textContent = m === 'challan' ? (g ? 'Challan ' + g.challan_no : 'Receive goods - challan') : m === 'qc' ? 'QC → GRN for ' + g.challan_no : (g ? g.grn_no : 'New GRN');
  el('grnHint').innerHTML = m === 'challan'
    ? '<b>Goods received, pending QC.</b> Write what came in (pieces per SKU). A challan is made to give the vendor; the stock is not counted until the GRN.'
    : m === 'qc' ? '<b>Quality check done.</b> The received pieces are fixed; write how many were <b>rejected</b> and <b>damaged</b>. The rest is accepted. Saving makes the GRN. The ageing then starts on the day Unicommerce shows the stock (leave "Inward on" empty).'
    : '<b>Received</b> is the day the goods came in. The <b>inward date</b> comes from Unicommerce by itself - the first day the SKU\'s stock goes up on or after it - unless you set it. Ageing counts the accepted pieces.';
  // A class on the modal, not a style on the cells: the rows are added after this runs, and cells set one by one missed them.
  document.getElementById('grnModal').classList.toggle('grn-challan', m === 'challan');
  document.getElementById('grnSaveBtn').textContent = m === 'challan' ? 'Save challan' : m === 'qc' ? 'Save GRN' : 'Save GRN';
  el('grnInwardWrap').style.display = m === 'challan' ? 'none' : '';
  el('grnQcWrap').style.display = m === 'qc' ? '' : 'none';
  el('grnEditId').value = g ? g.id : '';
  el('grnVendor').innerHTML = '<option value="">—</option>' + _grnVendors.map(v => '<option value="' + v.id + '">' + dtEscape(v.name) + '</option>').join('');
  el('grnVendor').value = g && g.vendor_id ? String(g.vendor_id) : '';
  el('grnReceive').value = g ? g.receive_date : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  el('grnQcDate').value = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  el('grnInward').value = g && m !== 'qc' ? (g.inward_date || '') : '';
  el('grnNote').value = g ? (g.note || '') : '';
  el('grnVChallan').value = g ? (g.vendor_challan_no || '') : '';
  el('grnVInvoice').value = g ? (g.vendor_invoice_no || '') : '';
  // Whoever receives the goods: the signed-in user, always - set once, on the
  // first save, and never changed by a later edit (even by someone else).
  el('grnReceiver').value = g ? (g.created_by_name || '') : ((ME && ME.name) || '');
  el('grnStyleQ').value = '';
  el('grnMeta').innerHTML = g
    ? '<a href="#" onclick="showHistory(\'/api/ageing/grns/' + g.id + '/history\',\'' + dtEscape(g.grn_no || g.challan_no || '').replace(/'/g, '') + '\');return false" style="color:var(--brand-deep)">See history</a>'
    : '';
  el('grnErr').style.display = 'none';
  el('grnLines').innerHTML = '';
  (g && g.lines.length ? g.lines : [{}]).forEach(l => grnAddLine(l));
  closeModal('grnListModal');
  el('grnModal').classList.add('open');
}
async function grnSave(btn) {
  const err = document.getElementById('grnErr');
  const show = (m) => { err.textContent = m; err.style.display = 'block'; };
  err.style.display = 'none';
  const id = document.getElementById('grnEditId').value;
  const v = (i) => document.getElementById(i).value.trim();
  const m = _grnMode;
  const lines = [...document.querySelectorAll('#grnLines tr')].map(tr => ({ sku: tr.querySelector('.grn-sku').value.trim(), received_qty: tr.querySelector('.grn-rec').value.trim(), rejected_qty: tr.querySelector('.grn-rej').value.trim(), damaged_qty: tr.querySelector('.grn-dmg').value.trim() }))
    .filter(l => l.sku || l.received_qty || l.rejected_qty || l.damaged_qty);
  if (!v('grnReceive')) return show('Pick the date the goods were received.');
  if (!lines.length) return show('Add at least one SKU with a received quantity.');
  const body = { vendor_id: v('grnVendor'), receive_date: v('grnReceive'), inward_date: m === 'challan' ? '' : v('grnInward'), note: v('grnNote'), vendor_challan_no: v('grnVChallan'), vendor_invoice_no: v('grnVInvoice'), lines };
  if (m === 'challan' && !id) body.stage = 'challan';
  if (m === 'qc') { body.qc_done = true; body.qc_date = v('grnQcDate'); }
  const done = hrmBusy(btn, 'Saving…');
  try {
    let r = await api('/api/ageing/grns' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', body);
    // A SKU the catalogue (Unicommerce) does not know yet: goods are received
    // and QC'd here before they are ever listed there, so this asks rather
    // than refusing outright - it still catches a typo of an existing SKU.
    if (r.error && Array.isArray(r.unknownSkus) && r.unknownSkus.length) {
      const ok = await uiConfirm((r.unknownSkus.length === 1
        ? 'SKU "' + r.unknownSkus[0] + '" is not in the Unicommerce catalogue yet.'
        : r.unknownSkus.length + ' SKUs are not in the Unicommerce catalogue yet:\n' + r.unknownSkus.join(', '))
        + '\n\nSave anyway as new product(s)? Make sure these are correct, not typos of an existing SKU.',
        { okLabel: 'Save anyway', danger: false });
      if (!ok) return show(r.error);
      body.confirmed_new_skus = r.unknownSkus;
      r = await api('/api/ageing/grns' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', body);
    }
    if (r.error) return show(r.error);
    closeModal('grnModal');
    if (m === 'challan' && !id) {
      showToast('✅ ' + r.challan_no + ' made - pending QC');
      grnChallan(r.id, null);
      grnListOpen('pending');
    } else if (m === 'qc') {
      showToast('✅ ' + r.grn_no + ' made. The ageing starts when Unicommerce shows the stock.');
      grnListOpen('grns');
    } else {
      showToast('✅ Saved');
      grnListOpen(m === 'challan' ? 'pending' : 'grns');
    }
    loadAgeing();
  } finally { done(); }
}

async function agDownload(btn) {
  const done = hrmBusy(btn, 'Preparing…');
  try {
    const token = localStorage.getItem('authToken');
    const r = await fetch('/api/ageing/export?' + agParams(), { credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {} });
    if (!r.ok) return showToast('⚠️ Could not make the Excel', 'error');
    const name = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'Inventory Ageing.xlsx';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await r.blob()); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } finally { done(); }
}

async function agbList(sku) {
  const rows = await api('/api/ageing/batches' + (sku ? '?sku=' + encodeURIComponent(sku) : ''));
  const host = document.getElementById('agbList');
  host.innerHTML = Array.isArray(rows) && rows.length
    ? '<div style="font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin-bottom:4px">' + (sku ? 'Batches of this SKU' : 'Latest batches') + '</div>'
      + rows.slice(0, 15).map(b => '<div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px;padding:4px 0;border-bottom:1px solid var(--border)">'
        + '<span><b>' + dtEscape(b.sku) + '</b> · ' + b.inward_date + ' · ' + Number(b.qty) + ' pcs' + (b.note ? ' · ' + dtEscape(b.note) : '') + '</span>'
        + '<a href="#" onclick="agbDelete(' + b.id + ');return false" style="color:#b91c1c">Delete</a></div>').join('') : '';
}
function agBatchOpen() {
  ['agbSku', 'agbQty', 'agbInward', 'agbReceive', 'agbNote'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('agbErr').style.display = 'none';
  document.getElementById('agBatchModal').classList.add('open');
  agbList('');
}
async function agbSkuList() {
  const q = document.getElementById('agbSku').value.trim();
  if (q.length < 3) return;
  const d = await api('/api/stock?q=' + encodeURIComponent(q));
  document.getElementById('agbSkus').innerHTML = (d.rows || []).slice(0, 20).map(r => '<option value="' + dtEscape(r.sku) + '">' + dtEscape(r.description || '') + '</option>').join('');
}
async function agBatchSave(btn) {
  const err = document.getElementById('agbErr');
  err.style.display = 'none';
  const v = (id) => document.getElementById(id).value.trim();
  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = await api('/api/ageing/batches', 'POST', { sku: v('agbSku'), qty: v('agbQty'), inward_date: v('agbInward'), receive_date: v('agbReceive'), note: v('agbNote') });
    if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
    showToast('✅ Batch saved');
    ['agbQty', 'agbNote'].forEach(id => { document.getElementById(id).value = ''; });
    agbList(v('agbSku'));
    loadAgeing();
  } finally { done(); }
}
async function agbDelete(id) {
  if (!await uiConfirm('Delete this batch?')) return;
  await api('/api/ageing/batches/' + id, 'DELETE');
  agbList(document.getElementById('agbSku').value.trim());
  loadAgeing();
}
async function agTemplate() {
  const token = localStorage.getItem('authToken');
  const r = await fetch('/api/ageing/batches/template', { credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!r.ok) return showToast('⚠️ Could not download the template', 'error');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob()); a.download = 'Inward batches upload.xlsx';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function agBulkOpen() {
  document.getElementById('agBulkFile').value = '';
  document.getElementById('agBulkErr').style.display = 'none';
  document.getElementById('agBulkResult').innerHTML = '';
  document.getElementById('agBulkModal').classList.add('open');
}
async function agBulkSend(btn) {
  const err = document.getElementById('agBulkErr'), out = document.getElementById('agBulkResult');
  err.style.display = 'none';
  const file = document.getElementById('agBulkFile').files[0];
  if (!file) { err.textContent = 'Choose the Excel file first.'; err.style.display = 'block'; return; }
  const done = hrmBusy(btn, 'Uploading…');
  try {
    const fd = new FormData(); fd.append('file', file);
    const token = localStorage.getItem('authToken');
    const r = await fetch('/api/ageing/batches/bulk', { method: 'POST', credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd });
    let d = {}; try { d = await r.json(); } catch (_) { d = { error: 'HTTP ' + r.status }; }
    if (d.error) { err.textContent = d.error; err.style.display = 'block'; return; }
    out.innerHTML = '<div style="font-size:14px;font-weight:700;color:#15803d;margin-bottom:6px">✅ ' + d.added + ' batch' + (d.added === 1 ? '' : 'es') + ' added' + (d.skipped ? ', ' + d.skipped + ' skipped' : '') + '</div>'
      + d.rows.map(x => '<div style="font-size:12.5px;padding:4px 0;border-bottom:1px solid var(--border)"><b>Row ' + x.row + '</b> · ' + dtEscape(x.sku) + ' — <span style="color:#b91c1c">' + dtEscape(x.problems.join('; ')) + '</span></div>').join('');
    document.getElementById('agBulkFile').value = '';
    loadAgeing();
  } finally { done(); }
}

// ══════════════════════════════════════════════════════
// VENDOR PO — what is issued to a vendor: the vendor, the date and as many
// particulars as there are, the total quantity added up from them.
// ══════════════════════════════════════════════════════
let VPO = { rows: [], vendors: [], units: [], today: '' };
let _vpoOpenSeq = 0;
const vpoQty = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 }));
// What a quantity box holds: null when empty, NaN when not a number.
const vpoNum = (s) => {
  const t = String(s == null ? '' : s).replace(/,/g, '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

async function loadVendorPos() {
  const body = document.getElementById('vpoBody');
  let d;
  try { d = await api('/api/vendor-pos'); } catch (e) { d = { error: e.message || 'error' }; }
  if (d.error) { body.innerHTML = '<tr><td colspan="9" class="empty">Could not load — ' + dtEscape(d.error) + '</td></tr>'; return; }
  VPO = d;
  vpoDraw();
}

function vpoDraw() {
  const body = document.getElementById('vpoBody');
  const q = document.getElementById('vpoSearch').value.trim().toLowerCase();
  const rows = VPO.rows.filter(p => !q
    || [p.po_no, p.vendor_name, p.vendor_company, p.particulars, p.notes].join(' ').toLowerCase().includes(q));
  document.getElementById('vpoNote').textContent = VPO.rows.length ? rows.length + ' of ' + VPO.rows.length + ' POs' : '';
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9" class="empty">' + (VPO.rows.length ? 'No PO matches.' : 'No POs yet — use <b>+ New PO</b>.') + '</td></tr>';
    return;
  }
  const admin = ME && ME.role === 'admin';
  body.innerHTML = rows.map(p => '<tr onclick="vpoOpen(' + p.id + ')" style="cursor:pointer" title="Click to open this PO">'
    + '<td style="white-space:nowrap"><b>' + dtEscape(p.po_no) + '</b></td>'
    + '<td style="white-space:nowrap">' + vbDate(p.po_date) + '</td>'
    + '<td>' + dtEscape(p.vendor_name || '—') + '</td>'
    + '<td>' + dtEscape(p.vendor_company || '—') + '</td>'
    + '<td><div style="max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + dtEscape(p.particulars) + '">'
      + '<span style="color:var(--muted-foreground)">' + p.line_count + ' · </span>' + dtEscape(p.particulars) + '</div></td>'
    + '<td style="text-align:right;font-weight:700">' + vpoQty(p.total_qty) + '</td>'
    + '<td style="text-align:right;white-space:nowrap">' + (p.net_amount == null ? '—' : '₹' + Number(p.net_amount).toLocaleString('en-IN')) + '</td>'
    + '<td style="font-size:12.5px">' + dtEscape(p.created_by_name || '—')
      + '<div style="font-size:11px;color:var(--muted-foreground)">' + dtEscape(p.updated || '') + '</div></td>'
    + '<td style="white-space:nowrap" onclick="event.stopPropagation()">'
      + '<button class="action-btn" style="font-weight:700;color:var(--brand-deep)" onclick="vpoDownload(' + p.id + ', this)">⬇ Download PO</button>'
      + '<button class="action-btn" style="margin-left:6px" onclick="vpoOpen(' + p.id + ')">Edit</button>'
      + (admin ? '<button class="action-btn delete" style="margin-left:6px" onclick="vpoDelete(' + p.id + ')">Delete</button>' : '')
    + '</td></tr>').join('');
}

// One text box in a line's row (right = numbers, aligned right).
const vpoBox = (cls, v, max, right, oninput) => '<td><input type="text" class="' + cls + '" maxlength="' + max + '"'
  + (right ? ' inputmode="decimal" style="text-align:right"' : '') + (oninput ? ' oninput="' + oninput + '"' : '')
  + ' value="' + dtEscape(v == null ? '' : String(v)) + '"/></td>';

// A line's photo: a small button, the thumbnail once there is one, and the link kept in a hidden box.
function vpoPhotoCellHtml(url) {
  const t = url ? mcThumb(url, 120) : '';
  return '<input type="hidden" class="vpo-img" value="' + dtEscape(url || '') + '"/>'
    + '<img class="vpo-thumb" alt="" referrerpolicy="no-referrer"' + (t ? ' src="' + t + '"' : '')
    + ' style="height:34px;width:34px;object-fit:cover;border-radius:5px;border:1px solid var(--border);vertical-align:middle' + (t ? '' : ';display:none') + '"/> '
    + '<input type="file" class="vpo-file" accept="image/*" style="display:none" onchange="vpoLinePhoto(this)"/>'
    + '<button type="button" class="btn btn-sm btn-outline" title="Photo of this item" onclick="this.parentNode.querySelector(\'.vpo-file\').click()">📷</button>';
}

// A photo to Drive (shrunk in the browser first, as Sampling's are); gives back its link.
async function vpoUploadPhoto(file) {
  if (!/^image\//i.test(file.type || '')) throw new Error('That file is not an image.');
  const { blob, preview } = await sampleShrink(file);
  const fd = new FormData();
  fd.append('file', blob, (file.name || 'po').replace(/\.[^.]+$/, '') + '.jpg');
  const token = localStorage.getItem('authToken');
  const up = await fetch('/api/vendor-pos/image', { method: 'POST', credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd });
  let j = {};
  try { j = await up.json(); } catch (_) { /* a non-JSON error page */ }
  if (!up.ok || j.error || !j.url) throw new Error(j.error || 'Upload failed (' + up.status + ').');
  return { url: j.url, preview };
}
async function vpoLinePhoto(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const cell = input.closest('td'), btn = cell.querySelector('button');
  btn.disabled = true; btn.textContent = '…';
  try {
    const { url, preview } = await vpoUploadPhoto(file);
    cell.querySelector('.vpo-img').value = url;
    const img = cell.querySelector('.vpo-thumb'); img.src = preview; img.style.display = '';
  } catch (e) { showToast('⚠️ Photo not uploaded: ' + e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = '📷'; input.value = ''; }
}
// The PO's own front and back photos.
function vpoShowPhoto(which, url, preview) {
  const cap = which === 'front' ? 'Front' : 'Back';
  document.getElementById('vpo' + cap).value = url || '';
  const img = document.getElementById('vpo' + cap + 'Img');
  const src = preview || (url ? mcThumb(url, 160) : '');
  img.style.display = src ? '' : 'none';
  if (src) img.src = src; else img.removeAttribute('src');
  document.getElementById('vpo' + cap + 'Clear').style.display = url ? '' : 'none';
  document.getElementById('vpo' + cap + 'Btn').textContent = url ? 'Replace photo' : 'Upload photo';
}
async function vpoPhotoPick(input, which) {
  const file = input.files && input.files[0];
  if (!file) return;
  const cap = which === 'front' ? 'Front' : 'Back', btn = document.getElementById('vpo' + cap + 'Btn');
  btn.disabled = true; btn.textContent = 'Uploading…';
  try {
    const { url, preview } = await vpoUploadPhoto(file);
    vpoShowPhoto(which, url, preview);
  } catch (e) { showToast('⚠️ Photo not uploaded: ' + e.message, 'error'); vpoShowPhoto(which, document.getElementById('vpo' + cap).value); }
  finally { btn.disabled = false; input.value = ''; }
}
function vpoPhotoClear(which) { vpoShowPhoto(which, ''); }

function vpoLineHtml(l) {
  const units = (VPO.units || []).map(u => '<option value="' + u + '"' + (l.unit === u ? ' selected' : '') + '>' + u + '</option>').join('');
  return '<tr class="vpo-line">'
    + '<td class="vpo-n" style="color:var(--faint);text-align:center;font-size:12.5px"></td>'
    + '<td class="vpo-photo" style="white-space:nowrap">' + vpoPhotoCellHtml(l.image_url) + '</td>'
    + '<td><input type="text" class="vpo-part" maxlength="255" value="' + dtEscape(l.particular || '') + '" placeholder="e.g. Cotton Satin fabric"/></td>'
    + vpoBox('vpo-bar', l.barcode, 60) + vpoBox('vpo-hsn', l.hsn, 20) + vpoBox('vpo-col', l.colour, 60) + vpoBox('vpo-size', l.size, 40)
    + vpoBox('vpo-des', l.design_no, 80) + vpoBox('vpo-qps', l.qty_per_set, 12, 1) + vpoBox('vpo-mrp', l.mrp, 12, 1, 'vpoRecalc()')
    + '<td><input type="text" class="vpo-qty" inputmode="decimal" value="' + (l.qty == null ? '' : l.qty) + '" oninput="vpoRecalc()" style="text-align:right"/></td>'
    + '<td><select class="vpo-unit"><option value="">—</option>' + units + '</select></td>'
    + vpoBox('vpo-rate', l.rate, 12, 1, 'vpoRecalc()')
    + '<td class="vpo-amt" style="text-align:right;font-weight:700;white-space:nowrap">—</td>'
    + '<td><input type="text" class="vpo-rem" maxlength="500" value="' + dtEscape(l.remarks || '') + '"/></td>'
    + '<td><button type="button" class="btn btn-sm btn-outline" title="Remove this line" onclick="vpoRemoveLine(this)">✕</button></td>'
    + '</tr>';
}

function vpoNumber() {
  document.querySelectorAll('#vpoLines .vpo-n').forEach((td, i) => { td.textContent = i + 1; });
}

function vpoAddLine(l) {
  const host = document.getElementById('vpoLines');
  host.insertAdjacentHTML('beforeend', vpoLineHtml(l || {}));
  vpoNumber();
  if (!l) host.lastElementChild.querySelector('.vpo-part').focus();
}

function vpoRemoveLine(btn) {
  btn.closest('tr').remove();
  if (!document.querySelector('#vpoLines tr')) vpoAddLine({});
  vpoNumber();
  vpoRecalc();
}

// Total quantity: every quantity that is a number, added up. A box holding
// something else turns red rather than being counted as nothing.
// Each line's amount is Quantity x Rate; the total, the GST on it and the net
// (rounded to a whole rupee, as the PDF shows) follow. The server works the same.
function vpoRecalc() {
  let total = 0, sub = 0, anyAmt = false;
  document.querySelectorAll('#vpoLines tr').forEach(tr => {
    const q = tr.querySelector('.vpo-qty'), rt = tr.querySelector('.vpo-rate'), mp = tr.querySelector('.vpo-mrp');
    const n = vpoNum(q.value), rate = vpoNum(rt.value), mrp = vpoNum(mp.value);
    q.style.borderColor = Number.isNaN(n) ? '#dc2626' : '';
    rt.style.borderColor = Number.isNaN(rate) ? '#dc2626' : '';
    mp.style.borderColor = Number.isNaN(mrp) ? '#dc2626' : '';
    if (n != null && !Number.isNaN(n)) total += n;
    const a = n != null && rate != null && !Number.isNaN(n) && !Number.isNaN(rate) ? Math.round(n * rate * 100) / 100 : null;
    tr.querySelector('.vpo-amt').textContent = a == null ? '—' : a.toLocaleString('en-IN', { maximumFractionDigits: 2 });
    if (a != null) { sub += a; anyAmt = true; }
  });
  document.getElementById('vpoTotal').textContent = vpoQty(Math.round(total * 1000) / 1000);
  const money = (v) => '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const gstRate = vpoNum(document.getElementById('vpoGst').value);
  document.getElementById('vpoGst').style.borderColor = Number.isNaN(gstRate) || gstRate > 100 ? '#dc2626' : '';
  if (!anyAmt) {
    ['vpoSub', 'vpoGstAmt', 'vpoNet'].forEach(id => { document.getElementById(id).textContent = '—'; });
    return;
  }
  sub = Math.round(sub * 100) / 100;
  const gst = gstRate != null && !Number.isNaN(gstRate) ? Math.round(sub * gstRate) / 100 : 0;
  document.getElementById('vpoSub').textContent = money(sub);
  document.getElementById('vpoGstAmt').textContent = gstRate == null ? '—' : money(gst);
  document.getElementById('vpoNet').textContent = money(Math.round(sub + gst));
}

// Picking the vendor fills in their company from the Vendor Name list.
function vpoVendorPicked() {
  const v = (VPO.vendors || []).find(x => String(x.id) === document.getElementById('vpoVendor').value);
  document.getElementById('vpoCompany').value = v ? (v.company || '') : '';
  document.getElementById('vpoVendorHint').textContent = v && !v.company ? 'No company on this vendor in the Vendor Name list.' : '';
}

async function vpoOpen(id) {
  const seq = ++_vpoOpenSeq;
  let p = null;
  if (id) {
    p = await api('/api/vendor-pos/' + id);
    if (seq !== _vpoOpenSeq) return;
    if (p.error) return showToast('⚠️ ' + p.error, 'error');
  }
  document.getElementById('vpoModalTitle').textContent = p ? 'PO ' + p.po_no : 'New PO';
  document.getElementById('vpoMeta').innerHTML = p
    ? 'Made by ' + dtEscape(p.created_by_name || '—') + (p.updated ? ' · last saved ' + dtEscape(p.updated) + (p.updated_by_name ? ' by ' + dtEscape(p.updated_by_name) : '') : '')
      + ' · <a href="#" onclick="showHistory(\'/api/vendor-pos/' + p.id + '/history\',\'' + dtEscape(p.po_no).replace(/'/g, '') + '\');return false" style="color:var(--brand-deep)">See history</a>'
    : 'The date is today unless you change it. The PO number is given on save.';
  document.getElementById('vpoEditId').value = p ? p.id : '';
  const dl = document.getElementById('vpoDlBtn');
  dl.style.display = p ? '' : 'none';
  dl.onclick = p ? () => vpoDownload(p.id, dl) : null;
  const sel = document.getElementById('vpoVendor');
  const vendors = VPO.vendors || [];
  sel.innerHTML = '<option value="">— Pick a vendor —</option>'
    + vendors.map(v => '<option value="' + v.id + '">' + dtEscape(v.name) + '</option>').join('')
    // A PO whose vendor has since left the list still shows who it was for.
    + (p && p.vendor_id && !vendors.some(v => v.id === p.vendor_id)
      ? '<option value="' + p.vendor_id + '">' + dtEscape(p.vendor_name) + ' (no longer in the list)</option>' : '');
  sel.value = p && p.vendor_id ? String(p.vendor_id) : '';
  document.getElementById('vpoVendorHint').textContent = vendors.length ? '' : 'Add vendors on the Vendor Name page first.';
  document.getElementById('vpoCompany').value = p ? (p.vendor_company || '') : '';
  document.getElementById('vpoDate').value = p ? p.po_date : (VPO.today || '');
  document.getElementById('vpoValidFrom').value = p ? (p.valid_from || '') : '';
  document.getElementById('vpoValidUpto').value = p ? (p.valid_upto || '') : '';
  document.getElementById('vpoMerch').value = p ? (p.merchandiser || '') : ((ME && ME.name) || '');
  // A new PO starts at 5% GST; a saved one keeps what it was saved with (an older PO had none).
  document.getElementById('vpoGst').value = p ? (p.gst_rate == null ? '' : p.gst_rate) : '5';
  document.getElementById('vpoNotes').value = p ? (p.notes || '') : '';
  vpoShowPhoto('front', p ? p.front_image : '');
  vpoShowPhoto('back', p ? p.back_image : '');
  document.getElementById('vpoErr').style.display = 'none';
  const host = document.getElementById('vpoLines');
  host.innerHTML = '';
  (p && p.lines.length ? p.lines : [{}, {}, {}]).forEach(l => host.insertAdjacentHTML('beforeend', vpoLineHtml(l)));
  vpoNumber();
  vpoRecalc();
  document.getElementById('vpoModal').classList.add('open');
}

async function vpoSave(btn) {
  const err = document.getElementById('vpoErr');
  const show = (m) => { err.textContent = m; err.style.display = 'block'; };
  err.style.display = 'none';
  const id = document.getElementById('vpoEditId').value;
  // n is the line's number as the form shows it, so a message points at the right row.
  const lines = [...document.querySelectorAll('#vpoLines tr')].map((tr, i) => ({
    n: i + 1,
    particular: tr.querySelector('.vpo-part').value.trim(),
    barcode: tr.querySelector('.vpo-bar').value.trim(), hsn: tr.querySelector('.vpo-hsn').value.trim(),
    colour: tr.querySelector('.vpo-col').value.trim(), size: tr.querySelector('.vpo-size').value.trim(),
    design_no: tr.querySelector('.vpo-des').value.trim(), qty_per_set: tr.querySelector('.vpo-qps').value.trim(),
    mrp: tr.querySelector('.vpo-mrp').value.trim(),
    qty: tr.querySelector('.vpo-qty').value.trim(),
    unit: tr.querySelector('.vpo-unit').value,
    rate: tr.querySelector('.vpo-rate').value.trim(),
    remarks: tr.querySelector('.vpo-rem').value.trim(),
    image_url: tr.querySelector('.vpo-img').value,
  })).filter(l => l.particular || l.qty || l.remarks || l.rate || l.barcode || l.hsn || l.colour || l.size || l.design_no || l.image_url);
  const body = {
    vendor_id: document.getElementById('vpoVendor').value,
    vendor_company: document.getElementById('vpoCompany').value.trim(),
    po_date: document.getElementById('vpoDate').value,
    valid_from: document.getElementById('vpoValidFrom').value, valid_upto: document.getElementById('vpoValidUpto').value,
    merchandiser: document.getElementById('vpoMerch').value.trim(),
    gst_rate: document.getElementById('vpoGst').value.trim(),
    front_image: document.getElementById('vpoFront').value, back_image: document.getElementById('vpoBack').value,
    notes: document.getElementById('vpoNotes').value.trim(),
    lines,
  };
  if (!body.vendor_id) return show('Pick the vendor.');
  if (!lines.length) return show('Add at least one particular.');
  const gstNum = vpoNum(body.gst_rate);
  if (Number.isNaN(gstNum) || (gstNum != null && gstNum > 100)) return show('The GST % is not a valid percent.');
  const bad = lines.findIndex(l => !l.particular || ['qty', 'qty_per_set', 'mrp', 'rate'].some(k => Number.isNaN(vpoNum(l[k]))));
  if (bad >= 0) {
    const l = lines[bad];
    const what = !l.particular ? 'write the particular.' : 'the ' + (['qty', 'qty_per_set', 'mrp', 'rate'].find(k => Number.isNaN(vpoNum(l[k]))).replace('qty_per_set', 'qty per set').replace('qty', 'quantity')) + ' is not a number.';
    return show('Line ' + l.n + ': ' + what);
  }
  lines.forEach(l => { delete l.n; });
  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = await api('/api/vendor-pos' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', body);
    if (r.error) return show(r.error);
    closeModal('vpoModal');
    showToast('✅ ' + (id ? 'PO saved' : 'PO ' + r.po_no + ' made') + ' · use ⬇ Download PO for the PDF');
    loadVendorPos();
  } finally { done(); }
}

// The PO as a PDF on the letterhead, saved as "BUN-PO-0012 - Harsh.pdf".
const vpoDownload = (id, btn) => downloadPdf('/api/vendor-pos/' + id + '/pdf', btn, 'PO.pdf', 'Could not make the PO');

// A PDF from the server saved under the name the server gives it. Fetched
// rather than linked, so a login held as a token (not a cookie) still counts.
async function downloadPdf(url, btn, fallbackName, failMsg) {
  const done = hrmBusy(btn, 'Preparing…');
  try {
    const token = localStorage.getItem('authToken');
    const res = await fetch(url, { credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {} });
    if (!res.ok) {
      let msg = failMsg || 'Could not make the PDF';
      try { msg = (await res.json()).error || msg; } catch (_) { /* not JSON */ }
      return showToast('⚠️ ' + msg, 'error');
    }
    const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || fallbackName;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } finally { done(); }
}

async function vpoDelete(id) {
  const p = VPO.rows.find(x => x.id === id);
  if (!await uiConfirm('Delete ' + (p ? p.po_no : 'this PO') + '? This cannot be undone.')) return;
  const r = await api('/api/vendor-pos/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  showToast('PO deleted');
  loadVendorPos();
}

// ══════════════════════════════════════════════════════
// VENDOR NAME — the vendor book, with a call log per vendor (as SCOT has).
// ══════════════════════════════════════════════════════
let VB_ROWS = [];
const vbDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const vbTel = (p) => String(p || '').replace(/[^\d+]/g, '');

async function loadVendors() {
  const body = document.getElementById('vbBody');
  const r = await api('/api/vendors');
  if (r.error) { body.innerHTML = `<tr><td colspan="6" class="empty">${dtEscape(r.error)}</td></tr>`; return; }
  VB_ROWS = Array.isArray(r) ? r : [];
  vbDraw();
  if (_vbOpenId) {
    const i = VB_ROWS.findIndex(v => v.id === _vbOpenId);
    _vbOpenId = null;
    if (i >= 0) vbView(i);
  }
}
// A vendor another page asked to open (a sample style's vendor).
let _vbOpenId = null;

function vbDraw() {
  const body = document.getElementById('vbBody');
  const q = document.getElementById('vbSearch').value.trim().toLowerCase();
  const rows = VB_ROWS.map((v, i) => [v, i]).filter(([v]) => !q
    || [v.vendor_name, v.company, v.phone, v.address, ...v.styles].join(' ').toLowerCase().includes(q));
  document.getElementById('vbNote').textContent = VB_ROWS.length ? `${rows.length} of ${VB_ROWS.length} vendors` : '';
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="6" class="empty">${VB_ROWS.length ? 'No vendor matches.' : 'No vendors yet — use <b>+ Add vendor</b>.'}</td></tr>`;
    return;
  }
  body.innerHTML = rows.map(([v, i]) => `<tr onclick="vbView(${i})" style="cursor:pointer" title="Click to see everything about this vendor">
    <td><b>${dtEscape(v.vendor_name)}</b></td>
    <td>${dtEscape(v.company || '—')}</td>
    <td style="white-space:nowrap">${dtEscape(v.phone || '—')}</td>
    <td style="text-align:right">${v.styles.length}</td>
    <td style="font-size:13px;white-space:nowrap">${v.last_call ? vbDate(v.last_call) + ` <span style="color:var(--faint)">· ${v.calls} call${v.calls === 1 ? '' : 's'}</span>` : '—'}
      ${v.next_call ? `<div style="font-size:11.5px;color:${v.next_call <= new Date().toISOString().slice(0, 10) ? '#dc2626' : 'var(--faint)'}">next: ${vbDate(v.next_call)}</div>` : ''}</td>
    <td style="white-space:nowrap" onclick="event.stopPropagation()">
      <button class="action-btn" onclick="vbView(${i}, true)">📞 Call</button>
      <button class="action-btn" style="margin-left:6px" onclick="vbOpen(${i})">Edit</button>
      ${ME && ME.role === 'admin' ? `<button class="action-btn delete" style="margin-left:6px" onclick="vbDelete(${v.id})">Delete</button>` : ''}
    </td></tr>`).join('');
}

// Styles qty sets how many style boxes there are; what is typed in them is kept.
function vbStyleQty(values) {
  const host = document.getElementById('vbStyles');
  const keep = values || [...host.querySelectorAll('input')].map(x => x.value);
  const n = Math.max(0, Math.min(200, parseInt(document.getElementById('vbStyleQty').value, 10) || 0));
  host.innerHTML = Array.from({ length: n }, (_, k) =>
    `<input type="text" class="vbStyle" placeholder="Style ${k + 1}" value="${dtEscape(keep[k] || '')}"/>`).join('');
}

function vbOpen(idx) {
  const v = idx === undefined ? null : VB_ROWS[idx];
  document.getElementById('vbModalTitle').textContent = v ? 'Edit vendor' : 'Add vendor';
  document.getElementById('vbEditId').value = v ? v.id : '';
  document.getElementById('vbName').value = v ? v.vendor_name : '';
  document.getElementById('vbCompany').value = v ? v.company : '';
  document.getElementById('vbGstin').value = v ? (v.gstin || '') : '';
  document.getElementById('vbAddress').value = v ? v.address : '';
  document.getElementById('vbPhone').value = v ? v.phone : '';
  document.getElementById('vbStyleQty').value = v ? v.styles.length : '';
  vbStyleQty(v ? v.styles : []);
  document.getElementById('vbMeta').innerHTML = v
    ? '<a href="#" onclick="showHistory(\'/api/vendors/' + v.id + '/history\',\'' + dtEscape(v.vendor_name).replace(/'/g, '') + '\');return false" style="color:var(--brand-deep)">See history</a>'
    : '';
  document.getElementById('vbErr').style.display = 'none';
  document.getElementById('vbModal').classList.add('open');
}

async function vbSave(btn) {
  const err = document.getElementById('vbErr');
  const id = document.getElementById('vbEditId').value;
  const body = {
    vendor_name: document.getElementById('vbName').value.trim(),
    company: document.getElementById('vbCompany').value.trim(),
    gstin: document.getElementById('vbGstin').value.trim(),
    address: document.getElementById('vbAddress').value.trim(),
    phone: document.getElementById('vbPhone').value.trim(),
    styles: [...document.querySelectorAll('#vbStyles input')].map(x => x.value.trim()),
  };
  if (!body.vendor_name) { err.textContent = 'The vendor name is required'; err.style.display = 'block'; return; }
  btn.disabled = true;
  const r = await api('/api/vendors' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', body);
  btn.disabled = false;
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
  closeModal('vbModal');
  showToast('✅ Saved');
  loadVendors();
}

async function vbDelete(id) {
  if (!await uiConfirm('Delete this vendor and its call history?')) return;
  const r = await api('/api/vendors/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error);
  showToast('✅ Deleted');
  loadVendors();
}

// Everything about one vendor, and its calls: ring the number, then write down
// what was said and when to call next.
async function vbView(idx, focusCall) {
  const v = VB_ROWS[idx];
  if (!v) return;
  const row = (label, val) => `<div style="padding:8px 0;border-bottom:1px solid var(--border)">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted-foreground)">${label}</div>
    <div style="font-size:14px;white-space:pre-line">${val || '—'}</div></div>`;
  const sec = (t) => `<div style="margin:16px 0 6px;font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--brand-deep)">${t}</div>`;
  const tel = vbTel(v.phone);
  VB_CUR = v;
  document.getElementById('vbViewTitle').textContent = v.vendor_name;
  document.getElementById('vbViewBody').innerHTML =
    `<div style="display:grid;grid-template-columns:1fr 1fr;gap:0 18px">
      ${row('Vendor name', dtEscape(v.vendor_name))}${row('Vendor company', dtEscape(v.company))}
      ${row('Phone', tel ? `<a href="tel:${tel}" style="color:var(--brand-deep);font-weight:600">${dtEscape(v.phone)}</a>` : '')}
      ${row('Styles qty', String(v.styles.length))}${row('GSTIN', dtEscape(v.gstin || ''))}</div>`
    + row('Company address', dtEscape(v.address))
    + sec('Styles · ' + v.styles.length + (v.styles.length ? ' <span style="text-transform:none;letter-spacing:0;font-weight:500;color:var(--faint)">· click a style to see what was discussed about it</span>' : ''))
    + (v.styles.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${v.styles.map((s, k) =>
        `<button type="button" class="vb-style" id="vbStyleChip${k}" onclick="vbStyleShow(${k})"><span style="color:var(--faint)">${k + 1}.</span> ${dtEscape(vbStyleName(v, k))}<span class="vb-style-n"></span></button>`).join('')}</div>
        <div id="vbStyleHist"></div>`
      : '<div style="color:var(--faint);font-size:13px">No styles added.</div>')
    + sec('📞 Calls')
    + `<div style="border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px;background:var(--card)">
        ${tel ? `<a class="btn btn-outline btn-sm" href="tel:${tel}" style="margin-bottom:10px;display:inline-flex">📞 Call ${dtEscape(v.phone)}</a>` : ''}
        <input type="hidden" id="vbCallId"/>
        <div class="form-row">
          <div class="form-group"><label>Call date</label><input type="date" id="vbCallDate"/></div>
          <div class="form-group"><label>Next call date</label><input type="date" id="vbCallNext"/></div>
        </div>
        <div class="form-group"><label>What was said</label><textarea id="vbCallNotes" rows="2" placeholder="Rates, delivery, samples, follow-up…"></textarea></div>
        ${v.styles.length ? `<div class="form-group"><label>Styles discussed - S.No.</label>
          <input type="text" id="vbCallSnos" placeholder="e.g. 1, 2, 3" oninput="vbSnosTyped()"/>
          <div id="vbCallPick" style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px"></div>
          <div id="vbCallStyleNotes"></div></div>` : ''}
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button class="btn btn-outline btn-sm" id="vbCallCancel" style="display:none" onclick="vbCallReset()">Cancel edit</button>
          <button class="btn btn-primary btn-sm" onclick="vbCallSave(${v.id}, this)">Save call</button>
        </div></div>
      <div id="vbCalls"><div class="empty">Loading…</div></div>`;
  document.getElementById('vbViewEdit').onclick = () => { closeModal('vbViewModal'); vbOpen(idx); };
  document.getElementById('vbViewModal').classList.add('open');
  vbCallReset();
  if (focusCall) document.getElementById('vbCallNotes').focus();
  vbLoadCalls(v.id);
}

let VB_CALLS = [];
let VB_CUR = null;
// Styles picked on the call being written: style index -> what was said about it.
const VB_PICK = new Map();
const vbStyleName = (v, k) => (v.styles[k] || '').trim() || 'Style ' + (k + 1);

function vbPickDraw() {
  const pick = document.getElementById('vbCallPick');
  if (!pick || !VB_CUR) return;
  pick.innerHTML = VB_CUR.styles.map((s, k) => `<button type="button" class="vb-style${VB_PICK.has(k) ? ' on' : ''}" onclick="vbPickToggle(${k})">`
    + `<span style="color:var(--faint)">${k + 1}.</span> ${dtEscape(vbStyleName(VB_CUR, k))}</button>`).join('');
  const keys = [...VB_PICK.keys()].sort((a, b) => a - b);
  document.getElementById('vbCallStyleNotes').innerHTML = keys.map(k => `<div style="margin-top:8px">
      <div style="font-size:12px;font-weight:700">${k + 1}. ${dtEscape(vbStyleName(VB_CUR, k))}</div>
      <textarea rows="2" style="width:100%" placeholder="What was said about this style" oninput="VB_PICK.set(${k}, this.value)">${dtEscape(VB_PICK.get(k) || '')}</textarea></div>`).join('');
  const sn = document.getElementById('vbCallSnos');
  if (sn && document.activeElement !== sn) sn.value = keys.map(k => k + 1).join(', ');
}
function vbPickToggle(k) {
  if (VB_PICK.has(k)) VB_PICK.delete(k); else VB_PICK.set(k, '');
  vbPickDraw();
}
// "1, 2, 3" typed in the S.No. box picks those styles; notes already written stay.
function vbSnosTyped() {
  const n = VB_CUR ? VB_CUR.styles.length : 0;
  const want = new Set(String(document.getElementById('vbCallSnos').value).split(/[^0-9]+/)
    .map(x => parseInt(x, 10) - 1).filter(k => k >= 0 && k < n));
  [...VB_PICK.keys()].forEach(k => { if (!want.has(k)) VB_PICK.delete(k); });
  want.forEach(k => { if (!VB_PICK.has(k)) VB_PICK.set(k, ''); });
  vbPickDraw();
}

// Every call that said something about this style, newest first.
function vbStyleShow(k) {
  const host = document.getElementById('vbStyleHist');
  if (!host || !VB_CUR) return;
  const chip = document.getElementById('vbStyleChip' + k);
  const open = chip && chip.classList.contains('on');
  document.querySelectorAll('[id^="vbStyleChip"]').forEach(c => c.classList.remove('on'));
  if (open) { host.innerHTML = ''; return; }
  if (chip) chip.classList.add('on');
  const name = vbStyleName(VB_CUR, k);
  const hits = VB_CALLS.map(c => ({ c, s: (c.style_notes || []).find(x => x.style === name) })).filter(x => x.s);
  host.innerHTML = `<div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-top:8px;background:var(--card)">
    <div style="font-weight:700;font-size:13px;margin-bottom:4px">${k + 1}. ${dtEscape(name)} · ${hits.length} call${hits.length === 1 ? '' : 's'}</div>
    ${hits.length ? hits.map(({ c, s }) => `<div style="border-top:1px solid var(--border);padding:6px 0">
        <b style="font-size:12.5px">${vbDate(c.call_date)}</b> <span style="font-size:11.5px;color:var(--faint)">by ${dtEscape(c.by_name || '—')}</span>
        <div style="font-size:13.5px;white-space:pre-line">${dtEscape(s.note || '—')}</div></div>`).join('')
      : '<div style="font-size:13px;color:var(--faint)">Not discussed on any call yet.</div>'}</div>`;
}

function vbCallReset() {
  document.getElementById('vbCallId').value = '';
  document.getElementById('vbCallDate').value = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  document.getElementById('vbCallNext').value = '';
  document.getElementById('vbCallNotes').value = '';
  document.getElementById('vbCallCancel').style.display = 'none';
  VB_PICK.clear();
  vbPickDraw();
}

async function vbLoadCalls(vendorId) {
  const host = document.getElementById('vbCalls');
  const r = await api('/api/vendors/' + vendorId + '/calls');
  if (r.error) { host.innerHTML = `<div class="empty">${dtEscape(r.error)}</div>`; return; }
  VB_CALLS = r;
  host.innerHTML = r.length ? r.map((c, k) => `<div style="border-bottom:1px solid var(--border);padding:9px 2px">
      <div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap">
        <b style="font-size:13px">${vbDate(c.call_date)}</b>
        <span style="font-size:11.5px;color:var(--faint)">by ${dtEscape(c.by_name || '—')} · ${dtEscape(c.created_at_ist)}</span>
        <span style="flex:1"></span>
        <a href="#" style="font-size:12px" onclick="vbCallEdit(${k});return false">Edit</a>
        <a href="#" style="font-size:12px;color:#dc2626" onclick="vbCallDelete(${c.id}, ${vendorId});return false">Delete</a>
      </div>
      ${c.notes ? `<div style="font-size:13.5px;white-space:pre-line;margin-top:3px">${dtEscape(c.notes)}</div>` : ''}
      ${(c.style_notes || []).map(s => `<div style="font-size:13px;margin-top:3px;padding-left:10px;border-left:3px solid var(--brand-tint)">
        <b>${dtEscape(s.style)}</b>${s.note ? ' - ' + dtEscape(s.note) : ''}</div>`).join('')}
      ${c.next_call_date ? `<div style="font-size:12px;color:var(--brand-deep);margin-top:3px">Next call: ${vbDate(c.next_call_date)}</div>` : ''}
    </div>`).join('') : '<div style="color:var(--faint);font-size:13px">No calls yet.</div>';
  // How many calls mention each style, on its chip.
  if (VB_CUR) VB_CUR.styles.forEach((s, k) => {
    const chip = document.getElementById('vbStyleChip' + k);
    const n = r.filter(c => (c.style_notes || []).some(x => x.style === vbStyleName(VB_CUR, k))).length;
    if (chip) chip.querySelector('.vb-style-n').textContent = n ? ' · ' + n : '';
  });
}

function vbCallEdit(k) {
  const c = VB_CALLS[k];
  document.getElementById('vbCallId').value = c.id;
  document.getElementById('vbCallDate').value = c.call_date;
  document.getElementById('vbCallNext').value = c.next_call_date || '';
  document.getElementById('vbCallNotes').value = c.notes || '';
  document.getElementById('vbCallCancel').style.display = '';
  VB_PICK.clear();
  (c.style_notes || []).forEach(s => {
    const k = VB_CUR ? VB_CUR.styles.findIndex((x, i) => vbStyleName(VB_CUR, i) === s.style) : -1;
    if (k >= 0) VB_PICK.set(k, s.note || '');
  });
  vbPickDraw();
  document.getElementById('vbCallNotes').focus();
}

async function vbCallSave(vendorId, btn) {
  const id = document.getElementById('vbCallId').value;
  const body = { call_date: document.getElementById('vbCallDate').value,
    next_call_date: document.getElementById('vbCallNext').value,
    notes: document.getElementById('vbCallNotes').value.trim(),
    style_notes: [...VB_PICK.keys()].sort((a, b) => a - b).map(k => ({ style: vbStyleName(VB_CUR, k), note: (VB_PICK.get(k) || '').trim() })) };
  if (!body.notes && !body.style_notes.some(s => s.note)) return showToast('⚠️ Write what was said on the call');
  btn.disabled = true;
  const r = await api(id ? '/api/vendors/calls/' + id : '/api/vendors/' + vendorId + '/calls', id ? 'PUT' : 'POST', body);
  btn.disabled = false;
  if (r.error) return showToast('⚠️ ' + r.error);
  showToast('✅ Call saved');
  vbCallReset();
  vbLoadCalls(vendorId);
  loadVendors();
}

async function vbCallDelete(id, vendorId) {
  if (!await uiConfirm('Delete this call entry?')) return;
  const r = await api('/api/vendors/calls/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error);
  vbLoadCalls(vendorId);
  loadVendors();
}

async function deleteB2B(id){
  if (!await uiConfirm('Remove this order from the book? Its line in the sheet is left where it is.')) return;
  const r = await api('/api/b2b/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error);
  showToast('✅ Removed');
  loadB2B();
}

// ══════════════════════════════════════════════════════
// 🗓 LEAVE TRACKER
// ══════════════════════════════════════════════════════
const LEAVE_TYPE_LABEL = {
  full_day: 'Full Day Leave',
  half_day: 'Half Day Leave',
  work_from_home: 'Work From Home',
  extra_working: 'Extra Working',
  early_leaving: 'Leaving Early'
};
const LEAVE_TYPE_ICON = {
  full_day: '🛌', half_day: '⏱', work_from_home: '🏠', extra_working: '⚡', early_leaving: '🕒'
};
// 14:30 reads as 2:30 PM on screen. Stored as 24-hour so it sorts and compares
// without ceremony; shown as 12-hour because that is how the office says it.
function lvTime12(t){
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m) return String(t || '');
  let h = Number(m[1]);
  const ampm = h < 12 ? 'AM' : 'PM';
  h = h % 12 || 12;
  return `${h}:${m[2]} ${ampm}`;
}

let LEAVE_DATA = [];
let LEAVE_TAB = 'mine';
let LEAVE_STATUS = '';
let LEAVE_PICKED_TYPE = '';
let LEAVE_DECIDE_ID = null;
// Calendar state
let LEAVE_CAL_VIEW = new Date(); // month being viewed
const LEAVE_SELECTED = new Map(); // dateStr -> hours (only meaningful for extra_working)

async function loadLeaves(){
  const wrap = document.getElementById('lvListWrap');
  wrap.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const qs = `?scope=${LEAVE_TAB}${LEAVE_STATUS ? '&status='+LEAVE_STATUS : ''}`;
    const [data, approverRes] = await Promise.all([
      api('/api/leaves' + qs),
      api('/api/leaves/my-approvers')
    ]);
    if (data.error) throw new Error(data.error);
    LEAVE_DATA = Array.isArray(data) ? data : [];
    lvRegisterPool(LEAVE_DATA);
    renderLeaves();
    // Show approver names in page header
    const approverLine = document.getElementById('lvApproverLine');
    if (approverLine && approverRes?.names) {
      approverLine.textContent = `Your approver${approverRes.names.includes(',') ? 's' : ''}: ${approverRes.names}`;
    }
  } catch(e){
    wrap.innerHTML = `<div class="empty" style="color:#dc2626">⚠️ ${dtEscape(e.message)}</div>`;
  }
  loadApprovalBadge();
}

function renderLeaves(){
  const wrap = document.getElementById('lvListWrap');
  if (!LEAVE_DATA.length) {
    wrap.innerHTML = '<div class="empty">No leave records yet.</div>';
    return;
  }
  const search = (document.getElementById('lvSearch')?.value || '').toLowerCase();
  let rows = LEAVE_DATA;
  if (search) {
    rows = rows.filter(r =>
      (r.user_name||'').toLowerCase().includes(search) ||
      (r.reason||'').toLowerCase().includes(search) ||
      (LEAVE_TYPE_LABEL[r.leave_type]||'').toLowerCase().includes(search)
    );
  }
  if (!rows.length) {
    wrap.innerHTML = '<div class="empty">No leaves match the filters.</div>';
    return;
  }

  // Group by user_name
  const groups = {};
  for (const r of rows) {
    const key = r.user_id + '|' + r.user_name;
    if (!groups[key]) groups[key] = { name: r.user_name, dept: r.user_department, items: [] };
    groups[key].items.push(r);
  }

  let html = '';
  for (const key of Object.keys(groups)) {
    const g = groups[key];
    html += `<div class="lv-user-group">
      <div class="lv-user-head">
        <span>${dtEscape(g.name)}</span>
        ${g.dept ? `<small>${dtEscape(g.dept)}</small>` : ''}
      </div>`;
    for (const r of g.items) {
      const dates = Array.isArray(r.dates) && r.dates.length
        ? r.dates : [{ date: r.from_date }];
      const dateLine = dates.map(d => {
        const dStr = fmtDate(d.date);
        if (r.leave_type === 'extra_working' && d.hours) return `${dStr}<span class="lv-hours-pill">${d.hours}h</span>`;
        // The leaving time is the whole point of the request, so it travels with
        // the date rather than being buried in the reason.
        if (r.leave_type === 'early_leaving' && d.time) return `${dStr}<span class="lv-hours-pill">leaves ${lvTime12(d.time)}</span>`;
        return dStr;
      }).join(' · ');
      const countLabel = dates.length > 1
        ? `<span style="color:var(--faint);font-weight:500"> · ${dates.length} day${dates.length===1?'':'s'}</span>`
        : '';
      const canDelete = (r.user_id === ME.id && r.status === 'pending') || ME.role === 'admin';
      html += `<div class="lv-item">
        <div class="lv-item-main">
          <div class="lv-item-row1">
            <span class="lv-type-pill lv-type-${r.leave_type}">${LEAVE_TYPE_ICON[r.leave_type]||''} ${LEAVE_TYPE_LABEL[r.leave_type]||r.leave_type}</span>
            <span class="lv-status lv-status-${r.status}">${r.status}</span>
          </div>
          <div class="lv-item-reason">${dtEscape(r.reason)}</div>
          <div class="lv-item-meta">
            <b>Applied:</b> ${dtEscape((r.created_at||'').slice(0,16))}
            ${r.status === 'pending'
              ? (r.approver_names
                  ? ` · <b>Approver:</b> ${dtEscape(r.approver_names)}`
                  : r.dept_hod_names
                    ? ` · <b>Approver:</b> ${dtEscape(r.dept_hod_names)}`
                    : (r.approver_name ? ` · <b>Approver:</b> ${dtEscape(r.approver_name)}` : ''))
              : (r.approver_name ? ` · <b>Decided by:</b> ${dtEscape(r.approver_name)}` : '')}
            ${r.decided_at ? ` · <b>Decided:</b> ${dtEscape(r.decided_at.slice(0,16))}` : ''}
            ${r.approver_note ? ` · <b>Note:</b> ${dtEscape(r.approver_note)}` : ''}
          </div>
        </div>
        <div class="lv-item-actions">
          <div class="lv-item-date">${dateLine}${countLabel}</div>
          ${canDelete ? `<div class="lv-item-btns"><button class="lv-btn-delete" onclick="deleteLeave(${r.id})">🗑 Delete</button></div>` : ''}
        </div>
      </div>`;
    }
    html += `</div>`;
  }
  wrap.innerHTML = html;
}

function lvSwitchTab(tab, el){
  LEAVE_TAB = tab;
  document.querySelectorAll('.lv-tab').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  loadLeaves();
}

function lvSetStatus(status, el){
  LEAVE_STATUS = status;
  document.querySelectorAll('.lv-pill').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  loadLeaves();
}

function openLeaveForm(){
  document.getElementById('leaveErr').style.display = 'none';
  // Timestamp
  const now = new Date();
  const pad = n => String(n).padStart(2,'0');
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const tsStr = `${pad(now.getDate())}-${months[now.getMonth()]}-${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  document.getElementById('lvTimestamp').value = tsStr;
  document.getElementById('lvEmpName').value = ME.name || '';
  document.getElementById('lvEmpEmail').value = ME.email || '';
  // Reset form
  document.querySelectorAll('#lvTypeGrid .lv-type-btn').forEach(b => b.classList.remove('active'));
  LEAVE_PICKED_TYPE = '';
  LEAVE_SELECTED.clear();
  LEAVE_CAL_VIEW = new Date();
  LEAVE_CAL_VIEW.setDate(1);
  lvRenderCalendar();
  lvRenderSelectedList();
  document.getElementById('lvReason').value = '';
  // Approver hint — show actual HOD names from API
  const hintBox = document.getElementById('lvApproverHint');
  const hintName = document.getElementById('lvApproverHintName');
  hintBox.style.display = 'block';
  hintName.textContent = '…';
  api('/api/leaves/my-approvers').then(r => {
    hintName.textContent = r?.names || 'HOD';
  }).catch(() => {
    if (ME.role === 'admin') hintName.textContent = 'Another Admin';
    else if (ME.role === 'hod' || ME.role === 'pc') hintName.textContent = 'Admin';
    else hintName.textContent = `HOD${ME.department ? ' — '+ME.department : ''}`;
  });
  document.getElementById('leaveModal').classList.add('open');
}

function lvPickType(type, el){
  LEAVE_PICKED_TYPE = type;
  document.querySelectorAll('#lvTypeGrid .lv-type-btn').forEach(b => b.classList.remove('active'));
  if (el) el.classList.add('active');
  // Show / hide selected list (hours input panel)
  lvRenderSelectedList();
}

// ── Calendar render & navigation ──────────────────────
function lvCalNav(dir){
  LEAVE_CAL_VIEW.setMonth(LEAVE_CAL_VIEW.getMonth() + dir);
  lvRenderCalendar();
}

function lvDateKey(d){
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}

function lvRenderCalendar(){
  const view = LEAVE_CAL_VIEW;
  const year = view.getFullYear();
  const month = view.getMonth();
  const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  document.getElementById('lvCalMonthLabel').textContent = `${monthNames[month]} ${year}`;

  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const startWeekday = firstDay.getDay(); // 0=Sun
  const today = new Date(); today.setHours(0,0,0,0);
  const todayKey = lvDateKey(today);
  const minAllowed = new Date(today); minAllowed.setDate(minAllowed.getDate() - 33);

  let html = '';
  // Leading blanks
  for (let i = 0; i < startWeekday; i++) html += `<button type="button" class="lv-cal-day lv-cal-day-other" disabled></button>`;
  for (let d = 1; d <= lastDay.getDate(); d++) {
    const cur = new Date(year, month, d);
    const key = lvDateKey(cur);
    const isPast = cur < minAllowed;
    const isToday = key === todayKey;
    const isSelected = LEAVE_SELECTED.has(key);
    const classes = ['lv-cal-day'];
    if (isPast) classes.push('lv-cal-day-disabled');
    if (isToday && !isSelected) classes.push('lv-cal-day-today');
    if (isSelected) classes.push('lv-cal-day-selected');
    const dis = isPast ? 'disabled' : '';
    html += `<button type="button" class="${classes.join(' ')}" ${dis} onclick="lvToggleDate('${key}')">${d}</button>`;
  }
  document.getElementById('lvCalGrid').innerHTML = html;

  // Count
  const cnt = LEAVE_SELECTED.size;
  document.getElementById('lvCalCount').textContent =
    cnt === 0 ? '0 dates selected' : `${cnt} date${cnt===1?'':'s'} selected`;
}

function lvToggleDate(key){
  if (LEAVE_SELECTED.has(key)) {
    LEAVE_SELECTED.delete(key);
  } else {
    LEAVE_SELECTED.set(key, '');
  }
  lvRenderCalendar();
  lvRenderSelectedList();
}

function lvRenderSelectedList(){
  const box = document.getElementById('lvSelectedBox');
  const list = document.getElementById('lvSelectedList');
  const label = document.getElementById('lvSelectedLabel');
  const isExtra = LEAVE_PICKED_TYPE === 'extra_working';
  const isEarly = LEAVE_PICKED_TYPE === 'early_leaving';

  if (!LEAVE_SELECTED.size) {
    box.style.display = 'none';
    return;
  }
  // Leaving early asks for the time per date, the same way extra working asks
  // for hours — one value against each date the request covers.
  if (isEarly) {
    box.style.display = 'block';
    label.textContent = 'Leaving Time';
    const sortedE = [...LEAVE_SELECTED.keys()].sort();
    list.innerHTML = sortedE.map(k => `
      <div class="lv-selected-row">
        <span class="lv-selected-date">📅 ${fmtDate(k)}</span>
        <div class="lv-selected-hours lv-selected-time">
          <input type="time" step="300" value="${LEAVE_SELECTED.get(k) || ''}"
            oninput="lvUpdateHours('${k}', this.value)"/>
        </div>
        <button type="button" class="lv-selected-remove" onclick="lvToggleDate('${k}')">✕</button>
      </div>`).join('');
    return;
  }
  if (!isExtra) {
    // Show a compact summary only when not extra_working
    box.style.display = 'block';
    label.textContent = 'Selected Dates';
    const sorted = [...LEAVE_SELECTED.keys()].sort();
    const first = sorted[0], last = sorted[sorted.length - 1];
    const summary = sorted.length === 1
      ? `${fmtDate(first)}`
      : `${sorted.length} days leave — ${fmtDate(first)} … ${fmtDate(last)}`;
    list.innerHTML = `<div class="lv-selected-row">
      <span style="font-size:14px">📅</span>
      <span class="lv-selected-date">${summary}</span>
    </div>`;
    return;
  }
  // Extra working — show hours input per date
  box.style.display = 'block';
  label.textContent = 'Hours per Date';
  const sorted = [...LEAVE_SELECTED.keys()].sort();
  list.innerHTML = sorted.map(k => `
    <div class="lv-selected-row">
      <span class="lv-selected-date">📅 ${fmtDate(k)}</span>
      <div class="lv-selected-hours">
        <input type="number" min="0.5" max="24" step="0.5" placeholder="0"
          value="${LEAVE_SELECTED.get(k) || ''}"
          oninput="lvUpdateHours('${k}', this.value)"/>
        <span class="lv-selected-hours-label">hrs</span>
      </div>
      <button type="button" class="lv-selected-remove" onclick="lvToggleDate('${k}')">✕</button>
    </div>`).join('');
}

function lvUpdateHours(key, val){
  if (!LEAVE_SELECTED.has(key)) return;
  LEAVE_SELECTED.set(key, val);
}

async function saveLeave(){
  const errBox = document.getElementById('leaveErr');
  errBox.style.display = 'none';
  const showErr = (m) => { errBox.textContent = m; errBox.style.display = 'block'; };

  if (!LEAVE_PICKED_TYPE) return showErr('Please pick a Leave Type');
  if (!LEAVE_SELECTED.size) return showErr('Select at least one date');

  const reason = document.getElementById('lvReason').value.trim();
  if (!reason) return showErr('Reason is required');

  const isExtra = LEAVE_PICKED_TYPE === 'extra_working';
  const isEarly = LEAVE_PICKED_TYPE === 'early_leaving';
  const dates = [];
  for (const key of [...LEAVE_SELECTED.keys()].sort()) {
    const item = { date: key };
    if (isExtra) {
      const h = parseFloat(LEAVE_SELECTED.get(key));
      if (!h || h <= 0) return showErr(`Enter hours for ${fmtDate(key)}`);
      item.hours = h;
    }
    if (isEarly) {
      const t = String(LEAVE_SELECTED.get(key) || '').trim();
      if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(t)) return showErr(`Enter the leaving time for ${fmtDate(key)}`);
      item.time = t;
    }
    dates.push(item);
  }

  const r = await api('/api/leaves', 'POST', {
    leave_type: LEAVE_PICKED_TYPE, dates, reason
  });
  if (r.error) return showErr(r.error);
  closeModal('leaveModal');
  showToast('✅ Leave request submitted for approval');
  loadLeaves();
  loadApprovalBadge();
}

// Pool of leaves currently shown (Leave Tracker page + Approvals page) — used by decision modal
let LEAVE_DECISION_POOL = {};

function lvRegisterPool(list){
  for (const r of (list || [])) LEAVE_DECISION_POOL[r.id] = r;
}

function openLeaveDecision(id, action){
  LEAVE_DECIDE_ID = id;
  const lr = LEAVE_DECISION_POOL[id] || (LEAVE_DATA.find(x => x.id === id));
  if (!lr) return;
  document.getElementById('lvDecisionErr').style.display = 'none';
  document.getElementById('lvDecisionNote').value = '';
  document.getElementById('lvDecisionTitle').textContent =
    action === 'approve' ? 'Approve Leave' : 'Reject Leave';
  const dates = Array.isArray(lr.dates) && lr.dates.length ? lr.dates : [{date: lr.from_date}];
  const datesHtml = dates.map(d => {
    const pill = (txt) => ` <span style="background:#fef3c7;color:#92400e;padding:1px 6px;border-radius:5px;font-size:10px;font-weight:700;margin-left:3px">${txt}</span>`;
    if (lr.leave_type === 'extra_working' && d.hours) return fmtDate(d.date) + pill(`${d.hours}h`);
    // The approver is being asked to agree to a time, so show them the time.
    if (lr.leave_type === 'early_leaving' && d.time) return fmtDate(d.date) + pill(`leaves ${lvTime12(d.time)}`);
    return fmtDate(d.date);
  }).join(' · ');
  document.getElementById('lvDecisionInfo').innerHTML = `
    <div><b>Employee:</b> ${dtEscape(lr.user_name)}</div>
    <div><b>Type:</b> ${LEAVE_TYPE_LABEL[lr.leave_type]||lr.leave_type}</div>
    <div><b>Dates (${dates.length}):</b> ${datesHtml}</div>
    <div><b>Reason:</b> ${dtEscape(lr.reason)}</div>`;
  const approveBtn = document.getElementById('lvApproveBtn');
  const rejectBtn = document.getElementById('lvRejectBtn');
  approveBtn.style.opacity = action === 'approve' ? '1' : '.7';
  rejectBtn.style.opacity = action === 'reject' ? '1' : '.7';
  document.getElementById('leaveDecisionModal').classList.add('open');
}

async function submitLeaveDecision(action){
  if (!LEAVE_DECIDE_ID) return;
  const note = document.getElementById('lvDecisionNote').value.trim();
  const r = await api('/api/leaves/' + LEAVE_DECIDE_ID, 'PUT', { action, note });
  if (r.error) {
    const e = document.getElementById('lvDecisionErr');
    e.textContent = r.error; e.style.display = 'block';
    return;
  }
  closeModal('leaveDecisionModal');
  showToast(action === 'approve' ? '✅ Leave approved' : '❌ Leave rejected');
  LEAVE_DECIDE_ID = null;
  loadLeaveApprovals();
  loadApprovalBadge();
  // If user is currently on Leave Tracker, also refresh that view
  if (document.getElementById('page-leaves')?.classList.contains('active')) loadLeaves();
}

async function deleteLeave(id){
  if (!await uiConfirm('Delete this leave request?')) return;
  const r = await api('/api/leaves/' + id, 'DELETE');
  if (r.error) { showToast(r.error, 'error'); return; }
  showToast('🗑 Leave deleted');
  loadLeaves();
  loadApprovalBadge();
}

// Builds the "N requests are still with someone else" line, or nothing at all.
async function lvStaleNotice(){
  if (!ME || ME.role !== 'admin') return '';
  try {
    const s = await api('/api/leaves/stale-approvals');
    if (!s || !s.count) return '';
    const who = (s.approvers || []).join(' or ') || 'the current approvers';
    return `<div style="background:#FFF8E6;border:1px solid #FDE68A;color:#8A5A00;border-radius:10px;padding:11px 14px;margin-bottom:12px;font-size:13px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
      <span style="flex:1;min-width:240px"><b>${s.count}</b> pending request${s.count === 1 ? '' : 's'} ${s.count === 1 ? 'is' : 'are'} still with the person who was the approver when ${s.count === 1 ? 'it' : 'they'} ${s.count === 1 ? 'was' : 'were'} applied for. Move ${s.count === 1 ? 'it' : 'them'} to ${dtEscape(who)}?</span>
      <button class="btn btn-sm" onclick="lvReassignPending(this)">Move to ${dtEscape(who)}</button>
    </div>`;
  } catch (_) { return ''; }
}

async function lvReassignPending(btn){
  if (btn) { btn.disabled = true; btn.textContent = 'Moving…'; }
  const r = await api('/api/leaves/reassign-pending', 'POST', {});
  if (r.error) { showToast('⚠️ ' + r.error); if (btn) { btn.disabled = false; btn.textContent = 'Move'; } return; }
  showToast(`✅ ${r.moved} request${r.moved === 1 ? '' : 's'} moved`);
  loadLeaveApprovals();
  loadApprovalBadge();
}

async function loadLeaveApprovals(){
  const wrap = document.getElementById('leaveApprovalsContent');
  if (!wrap) return;
  try {
    const list = await api('/api/leaves?scope=approvals&status=pending');
    const rows = Array.isArray(list) ? list : [];
    lvRegisterPool(rows);

    // Update tab badge
    const tabBadge = document.getElementById('apprLeaveBadge');
    if (tabBadge) {
      if (rows.length > 0) { tabBadge.textContent = rows.length; tabBadge.style.display = 'inline-block'; }
      else tabBadge.style.display = 'none';
    }

    // Changing who approves only steers new requests. Anything already waiting
    // keeps its original approver, so say so and offer to move it rather than
    // leaving it sitting somewhere nobody is looking.
    const stale = await lvStaleNotice();

    if (!rows.length) {
      wrap.innerHTML = stale + `<div class="empty" style="padding:36px">✅ No pending leave approvals!</div>`;
      return;
    }
    wrap.innerHTML = stale + `
      <table>
        <thead><tr>
          <th>Employee</th><th>Type</th><th>Dates</th><th>Reason</th><th>Approver</th><th>Applied</th><th>Action</th>
        </tr></thead>
        <tbody>
          ${rows.map(r => {
            const dates = Array.isArray(r.dates) && r.dates.length ? r.dates : [{date: r.from_date}];
            const datesHtml = dates.map(d => {
              if (r.leave_type === 'extra_working' && d.hours) return `${fmtDate(d.date)}<span class="lv-hours-pill">${d.hours}h</span>`;
              if (r.leave_type === 'early_leaving' && d.time) return `${fmtDate(d.date)}<span class="lv-hours-pill">leaves ${lvTime12(d.time)}</span>`;
              return fmtDate(d.date);
            }).join(' · ');
            return `<tr>
              <td><b>${dtEscape(r.user_name)}</b>${r.user_department ? `<br><span style="color:var(--faint);font-size:11px">${dtEscape(r.user_department)}</span>` : ''}</td>
              <td><span class="lv-type-pill lv-type-${r.leave_type}">${LEAVE_TYPE_ICON[r.leave_type]||''} ${LEAVE_TYPE_LABEL[r.leave_type]||r.leave_type}</span></td>
              <td style="font-size:12px;line-height:1.5">${datesHtml}<br><span style="color:var(--faint);font-size:11px">${dates.length} day${dates.length===1?'':'s'}</span></td>
              <td style="font-size:12px;max-width:240px">${dtEscape(r.reason)}</td>
              <!-- With two people approving, the queue is shared - this says which of
                   them a given request is actually sitting with. -->
              <td style="font-size:12px">${dtEscape(r.approver_names || r.approver_name || '—')}</td>
              <td style="color:var(--muted-foreground);font-size:11px">${dtEscape((r.created_at||'').slice(0,16))}</td>
              <td style="white-space:nowrap">
                <button class="action-btn done" onclick="openLeaveDecision(${r.id},'approve')">Approve</button>
                <button class="action-btn delete" style="margin-left:6px" onclick="openLeaveDecision(${r.id},'reject')">Reject</button>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>`;
  } catch(e) {
    wrap.innerHTML = `<div class="empty" style="color:#dc2626">⚠️ ${dtEscape(e.message)}</div>`;
  }
}


// "16:30" → "4:30 PM". Display only; inputs and the API stay on 24-hour time.
function to12h(hhmm) {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return hhmm || "";
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return hour + ":" + String(m).padStart(2, "0") + " " + suffix;
}

// Quick ranges. 0 = this calendar month; N = the last N months ending today.
function e360Range(months) {
  const now = new Date();
  const iso = d => d.toISOString().slice(0, 10);
  let from, to;
  if (!months) {
    from = new Date(now.getFullYear(), now.getMonth(), 1);
    to   = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  } else {
    to = now;
    from = new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
  }
  document.getElementById('e360From').value = iso(from);
  document.getElementById('e360To').value = iso(to);
  loadEmp360();
}

// ══════════════════════════════════════════════════════
// EMPLOYEE 360
// ══════════════════════════════════════════════════════
let _e360 = null;

async function loadEmp360() {
  const sel = document.getElementById('e360User');
  const body = document.getElementById('e360Body');

  // First visit: fill the employee picker and default the window to this month.
  if (!sel.options.length) {
    const users = await api('/api/users');
    const list = Array.isArray(users) ? users : [];
    sel.innerHTML = list.map(u => `<option value="${u.id}">${dtEscape(u.name)}</option>`).join('');
    if (!list.length) { body.innerHTML = '<div class="empty">No employees yet</div>'; return; }
    // Default to the signed-in user when they are in the list.
    if (list.some(u => String(u.id) === String(ME.id))) sel.value = ME.id;
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last  = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const iso = d => d.toISOString().slice(0, 10);
    document.getElementById('e360From').value = iso(first);
    document.getElementById('e360To').value   = iso(last);
  }

  const id = sel.value;
  const from = document.getElementById('e360From').value;
  const to   = document.getElementById('e360To').value;
  if (!id) return;

  body.innerHTML = '<div class="empty">Loading…</div>';
  const d = await api(`/api/compliance/employee/${id}?from=${from}&to=${to}`);
  if (d.error) { body.innerHTML = `<div class="empty" style="color:#dc2626">${dtEscape(d.error)}</div>`; return; }
  _e360 = d;
  renderEmp360(d);
}

function renderEmp360(d) {
  const card = (inner, extra = '') =>
    `<div style="background:var(--card);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-xs);padding:18px;${extra}">${inner}</div>`;
  const label = t => `<div style="font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);font-weight:600;margin-bottom:10px">${t}</div>`;
  const stat = (k, v, color) =>
    `<div style="text-align:center;min-width:44px;flex:1 1 auto"><div style="font-size:17px;font-weight:700;line-height:1.15;color:${color || 'var(--foreground)'}">${v}</div>
     <div style="font-size:10px;color:var(--muted-foreground)">${k}</div></div>`;
  const row = (a, b) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);font-size:13px"><span style="color:var(--muted-foreground)">${a}</span><span style="font-weight:600">${b}</span></div>`;

  // Grade colour doubles as the score bar colour, so the two always agree.
  const gradeColor = g => g === 'Excellent' ? '#16a34a' : g === 'Good' ? '#0ea5e9' : g === 'Average' ? '#d97706' : '#dc2626';
  const sc = d.scores;
  const gc = gradeColor(sc.grade);

  const catRows = Object.entries(sc.categories).map(([k, v]) => {
    const nice = { delegation: 'Delegation', checklist: 'Checklist', clients: 'Projects' }[k] || k;
    if (v === null) {
      // Nothing to measure — say so rather than showing a misleading zero.
      return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:9px">
        <span style="width:104px;font-size:12px;color:var(--muted-foreground)">${nice}</span>
        <span style="flex:1;font-size:11px;color:var(--faint)">no data — weight ${sc.weights[k]}% shared out</span></div>`;
    }
    return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:9px">
      <span style="width:104px;font-size:12px;color:var(--muted-foreground)">${nice}</span>
      <span style="flex:1;height:8px;background:var(--muted);border-radius:99px;overflow:hidden">
        <span style="display:block;height:100%;width:${100 + v}%;background:${gradeColor(v >= -15 ? 'Excellent' : v >= -30 ? 'Good' : v >= -50 ? 'Average' : 'x')}"></span></span>
      <span style="width:42px;text-align:right;font-size:12px;font-weight:700">${v}</span>
      <span style="width:34px;text-align:right;font-size:11px;color:var(--faint)">${sc.weights[k]}%</span></div>`;
  }).join('');

  const units = d.clients.list.length ? d.clients.list.map(c =>
    `<tr><td>${dtEscape(c.name)}</td>
     <td><span class="status-badge ${c.is_active ? 'completed' : 'pending'}">${c.is_active ? 'Active' : 'Inactive'}</span></td>
     <td>${c.tasks}</td><td>${c.pending}</td></tr>`).join('')
    : `<tr><td colspan="4" class="empty">No projects handled</td></tr>`;

  const weekly = d.weekly.length ? d.weekly.map(w =>
    `<tr onclick="openWeekTasks('${w.weekStart}','${w.weekEnd}')" style="cursor:pointer" title="Click to see this week's tasks">
      <td style="white-space:nowrap">${fmtDate(w.weekStart)} – ${fmtDate(w.weekEnd)}</td>
      <td>${w.committed === null ? '<span style="color:var(--faint)">not set</span>' : w.committed}</td>
      <td>${w.achieved === null ? '<span style="color:var(--faint)">—</span>' : w.achieved}</td>
      <td>${w.gap === null ? '—' : `<span style="color:${w.gap >= 0 ? '#16a34a' : '#dc2626'};font-weight:600">${w.gap > 0 ? '+' : ''}${w.gap}</span>`}</td>
      <td>${w.taskTotal}</td><td>${w.taskPending}</td>
      <td>${w.regression ? '<span style="font-size:11px;color:#dc2626;font-weight:600">⚠ lower than last week</span>' : ''}</td>
    </tr>`).join('')
    : `<tr><td colspan="7" class="empty">No weeks in this range</td></tr>`;

  document.getElementById('e360Body').innerHTML = `
    <div style="display:grid;grid-template-columns:minmax(280px,1fr) minmax(320px,1.4fr);gap:14px;margin-bottom:14px">
      ${card(`
        ${label('Final Score')}
        <div style="display:flex;align-items:baseline;gap:12px">
          <span style="font-size:46px;font-weight:800;line-height:1;color:${gc}">${sc.final ?? '—'}</span>
          <span style="font-size:14px;font-weight:700;color:${gc}">${dtEscape(sc.grade)}</span>
        </div>
        <div style="font-size:12px;color:var(--muted-foreground);margin-top:8px">
          ${dtEscape(d.user.name)} · ${dtEscape(d.user.department)} · unweighted average ${sc.average ?? '—'}
        </div>
        <div style="font-size:11px;color:var(--faint);margin-top:6px">
          Scores run −100 to 0 — 0 means nothing slipped.
        </div>`)}
      ${card(label('Score Breakdown') + catRows)}
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-bottom:14px">
      ${card(label('Delegation') + `<div style="display:flex;flex-wrap:wrap;gap:8px 4px;justify-content:space-around">
        ${stat('total', d.delegation.total)}${stat('done', d.delegation.completed, '#16a34a')}
        ${stat('pending', d.delegation.pending, '#dc2626')}${stat('revised', d.delegation.revised, '#d97706')}
        ${stat('overdue', d.delegation.overdue, '#dc2626')}</div>`)}
      ${card(label('Checklist') + `<div style="display:flex;flex-wrap:wrap;gap:8px 4px;justify-content:space-around">
        ${stat('total', d.checklist.total)}${stat('done', d.checklist.completed, '#16a34a')}
        ${stat('pending', d.checklist.pending, '#dc2626')}${stat('overdue', d.checklist.overdue, '#dc2626')}</div>`)}
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;margin-bottom:14px">
      ${card(label(`Projects handled — ${d.clients.active} active / ${d.clients.total}`) +
        `<div class="flat-tasks-scroll"><table style="width:100%"><thead><tr>
          <th>Project</th><th>Status</th><th>Tasks</th><th>Pending</th>
        </tr></thead><tbody>${units}</tbody></table></div>`)}
    </div>

    ${card(label('Week by week — committed vs achieved') +
      `<div class="flat-tasks-scroll"><table style="min-width:640px;width:100%"><thead><tr>
        <th>Week</th><th>Committed</th><th>Achieved</th><th>Gap</th><th>Tasks</th><th>Pending</th><th></th>
      </tr></thead><tbody>${weekly}</tbody></table></div>
      <div style="font-size:11px;color:var(--faint);margin-top:8px">
        Gap is achieved minus committed, so positive beats the commitment.
      </div>`)}`;
}

// Drill-down: the tasks behind one week of the table.
async function openWeekTasks(from, to) {
  if (!_e360) return;
  const box = document.getElementById('weekTasksBody');
  document.getElementById('weekTasksTitle').textContent = `📋 ${fmtDate(from)} – ${fmtDate(to)}`;
  box.innerHTML = '<div class="empty">Loading…</div>';
  document.getElementById('weekTasksModal').classList.add('open');
  const rows = await api(`/api/compliance/employee/${_e360.user.id}/week-tasks?from=${from}&to=${to}`);
  if (rows.error) { box.innerHTML = `<div class="empty" style="color:#dc2626">${dtEscape(rows.error)}</div>`; return; }
  if (!rows.length) { box.innerHTML = '<div class="empty">No tasks that week</div>'; return; }
  box.innerHTML = `<div class="flat-tasks-scroll"><table style="width:100%"><thead><tr>
      <th>Date</th><th>Task</th><th>Type</th><th>Project</th><th>Status</th>
    </tr></thead><tbody>${rows.map(t => `<tr>
      <td style="white-space:nowrap">${fmtDate(t.due_date)}</td>
      <td>${dtEscape(t.title || '')}</td>
      <td style="white-space:nowrap">${t.task_type}</td>
      <td style="white-space:nowrap">${dtEscape(t.client_name || '—')}</td>
      <td><span class="status-badge ${t.status}">${t.status}</span></td>
    </tr>`).join('')}</tbody></table></div>`;
}

// PMS lives in assets/pms.js.



// ══════════════════════════════════════════════════════
// DAILY TASK · COMPLIANCE TRACKER · DAILY REPORTS
// Restored from before the removal commit. The Scheduler that was taken out
// alongside them stays out, so nothing here touches meetings.
// ══════════════════════════════════════════════════════
let DT_CLIENTS = [];
let DT_DEPARTMENTS = [];
let DT_LOCKED = false;
let CM_OPEN_ID = null;
let CP_DATA = null;
let DR_DATA = null;

function dtPad(n){ return n<10 ? '0'+n : n; }

function dtFormatDate(d){ return `${d.getFullYear()}-${dtPad(d.getMonth()+1)}-${dtPad(d.getDate())}`; }

function dtFormatDDMMYYYY(d){ return `${dtPad(d.getDate())}/${dtPad(d.getMonth()+1)}/${d.getFullYear()}`; }

function dtTickClock(){
  const now = new Date();
  const t = `${dtFormatDDMMYYYY(now)} ${dtPad(now.getHours())}:${dtPad(now.getMinutes())}:${dtPad(now.getSeconds())}`;
  const el = document.getElementById('dtNow');
  if (el) el.textContent = t;
}

async function loadDailyForm(){
  dtTickClock();
  document.getElementById('dtUserName').textContent = ME.name;
  document.getElementById('dtDoerName').value = ME.name;

  // Date dropdown — today + yesterday only
  const sel = document.getElementById('dtEntryDate');
  sel.innerHTML = '';
  const today = new Date();
  for (let i = 0; i < 2; i++){
    const d = new Date(today); d.setDate(d.getDate() - i);
    const v = dtFormatDate(d);
    const label = i === 0 ? `Today (${dtFormatDDMMYYYY(d)})` : `Yesterday (${dtFormatDDMMYYYY(d)})`;
    const opt = document.createElement('option');
    opt.value = v; opt.textContent = label;
    sel.appendChild(opt);
  }
  sel.onchange = dtCheckLockAndRender;

  // Load clients + departments
  try {
    const [clients, departments] = await Promise.all([
      api('/api/clients'),
      api('/api/departments')
    ]);
    DT_CLIENTS = Array.isArray(clients) ? clients : [];
    DT_DEPARTMENTS = Array.isArray(departments) ? departments : [];
  } catch(e) {
    DT_CLIENTS = []; DT_DEPARTMENTS = [];
  }

  await dtCheckLockAndRender();
  await dtLoadHistory();
}

async function dtCheckLockAndRender(){
  const date = document.getElementById('dtEntryDate').value;
  try {
    const r = await api('/api/daily-tasks/status?date=' + date);
    DT_LOCKED = !!r.submitted;
  } catch(e) { DT_LOCKED = false; }

  const lockNotice = document.getElementById('dtLockedNotice');
  const tableWrap = document.getElementById('dtTableWrap');
  const actions = document.getElementById('dtActions');

  if (DT_LOCKED) {
    lockNotice.style.display = 'block';
    tableWrap.style.display = 'none';
    actions.style.display = 'none';
  } else {
    lockNotice.style.display = 'none';
    tableWrap.style.display = 'block';
    actions.style.display = 'flex';
    // Reset rows to a single empty row
    document.getElementById('dtRowsBody').innerHTML = '';
    dtAddRow();
  }
  dtRecalcTotal();
}

function dtClientOptions(selected){
  let html = '<option value="">--select--</option>';
  for (const c of DT_CLIENTS) {
    const sel = (selected === c.name) ? 'selected' : '';
    html += `<option value="${dtEscape(c.name)}" ${sel}>${dtEscape(c.name)}</option>`;
  }
  return html;
}

function dtDeptOptions(selected){
  let html = '<option value="">--select--</option>';
  for (const d of DT_DEPARTMENTS) {
    const sel = (selected === d) ? 'selected' : '';
    html += `<option value="${dtEscape(d)}" ${sel}>${dtEscape(d)}</option>`;
  }
  return html;
}

function dtAddRow(prefill){
  const tbody = document.getElementById('dtRowsBody');
  const tr = document.createElement('tr');
  tr.className = 'dt-row';
  tr.innerHTML = `
    <td><select class="dt-client">${dtClientOptions(prefill?.client)}</select></td>
    <td><select class="dt-dept">${dtDeptOptions(prefill?.dept)}</select></td>
    <td><textarea class="dt-desc" placeholder="What did you do?">${dtEscape(prefill?.desc||'')}</textarea></td>
    <td><input type="number" min="1" class="dt-time" value="${prefill?.time||''}" placeholder="0" oninput="dtRecalcTotal()"/></td>
    <td><button class="dt-row-btn dt-btn-dup" onclick="dtDupRow(this)">Dup</button></td>
    <td><button class="dt-row-btn dt-btn-del" onclick="dtDelRow(this)">Del</button></td>
  `;
  tbody.appendChild(tr);
}

function dtDupRow(btn){
  const tr = btn.closest('tr');
  const prefill = {
    client: tr.querySelector('.dt-client').value,
    dept: tr.querySelector('.dt-dept').value,
    desc: tr.querySelector('.dt-desc').value,
    time: tr.querySelector('.dt-time').value,
  };
  dtAddRow(prefill);
  dtRecalcTotal();
}

function dtDelRow(btn){
  const tbody = document.getElementById('dtRowsBody');
  if (tbody.children.length <= 1) {
    showToast('At least 1 row required','error');
    return;
  }
  btn.closest('tr').remove();
  dtRecalcTotal();
}

function dtRecalcTotal(){
  let total = 0;
  document.querySelectorAll('.dt-time').forEach(inp => {
    const v = parseInt(inp.value) || 0;
    if (v > 0) total += v;
  });
  const el = document.getElementById('dtTotalMin');
  if (el) el.textContent = total;
}

async function dtSubmit(){
  if (DT_LOCKED) { showToast('Already submitted for this date','error'); return; }
  const date = document.getElementById('dtEntryDate').value;
  const rows = [];
  for (const tr of document.querySelectorAll('#dtRowsBody tr')) {
    const client = tr.querySelector('.dt-client').value.trim();
    const dept = tr.querySelector('.dt-dept').value.trim();
    const desc = tr.querySelector('.dt-desc').value.trim();
    const time = parseInt(tr.querySelector('.dt-time').value) || 0;
    if (!client || !desc || time <= 0) {
      showToast('Each row needs Unit, Description and Time (>0)','error');
      return;
    }
    rows.push({ client_name: client, department: dept, description: desc, duration_min: time });
  }
  if (!rows.length) { showToast('Add at least 1 row','error'); return; }

  const btn = document.querySelector('.dt-btn-submit');
  btn.disabled = true; btn.textContent = 'Submitting...';
  try {
    const r = await api('/api/daily-tasks', 'POST', { entry_date: date, rows });
    if (r.error) { showToast(r.error, 'error'); }
    else {
      showToast(`✅ ${r.count} entries submitted!`);
      DT_LOCKED = true;
      await dtCheckLockAndRender();
      await dtLoadHistory();
    }
  } catch(e) {
    showToast('Submit failed: ' + e.message, 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Submit All →';
  }
}

async function dtLoadHistory(){
  const wrap = document.getElementById('dtHistoryWrap');
  try {
    const rows = await api('/api/daily-tasks/mine');
    if (!rows || !rows.length) {
      wrap.innerHTML = '<div class="empty">No past submissions yet.</div>';
      return;
    }
    // Group by date
    const byDate = {};
    for (const r of rows) {
      if (!byDate[r.entry_date]) byDate[r.entry_date] = [];
      byDate[r.entry_date].push(r);
    }
    let html = '';
    for (const date of Object.keys(byDate)) {
      const items = byDate[date];
      const total = items.reduce((a,b) => a + (b.duration_min||0), 0);
      html += `<div class="dt-history-day">
        <div class="dt-history-date">📅 ${date}  ·  ${items.length} task${items.length>1?'s':''}  ·  ${total} min total</div>`;
      for (const it of items) {
        html += `<div class="dt-history-row">
          <span class="pill">${dtEscape(it.client_name)}</span>
          ${it.department ? `<span class="pill" style="background:#dbeafe;color:#1e40af">${dtEscape(it.department)}</span>` : ''}
          <span style="flex:1">${dtEscape(it.description)}</span>
          <span style="color:#A63F43;font-weight:600">${it.duration_min} min</span>
        </div>`;
      }
      html += `</div>`;
    }
    wrap.innerHTML = html;
  } catch(e) {
    wrap.innerHTML = '<div class="empty">Failed to load history</div>';
  }
}

async function cmToggleDetail(id) {
  const detail = document.getElementById('cm-detail-' + id);
  const row = document.querySelector(`[data-cm-id="${id}"]`);

  if (CM_OPEN_ID === id) {
    detail.style.display = 'none';
    row.classList.remove('cm-active');
    CM_OPEN_ID = null;
    return;
  }

  // Close any open panel
  if (CM_OPEN_ID) {
    const prev = document.getElementById('cm-detail-' + CM_OPEN_ID);
    const prevRow = document.querySelector(`[data-cm-id="${CM_OPEN_ID}"]`);
    if (prev) prev.style.display = 'none';
    if (prevRow) prevRow.classList.remove('cm-active');
  }

  detail.style.display = 'block';
  row.classList.add('cm-active');
  CM_OPEN_ID = id;

  if (detail.dataset.loaded) return;
  detail.innerHTML = '<div style="padding:14px;text-align:center;color:var(--faint);font-size:13px">Loading stats…</div>';

  try {
    const stats = await api('/api/clients/' + id + '/stats');
    detail.dataset.loaded = '1';
    const totalHrs = (stats.total_minutes / 60).toFixed(1);
    const medals = ['🥇','🥈','🥉'];
    let workersHtml = '';
    if (!stats.top_workers || !stats.top_workers.length) {
      workersHtml = '<div style="color:var(--faint);font-size:13px;padding:6px 0">No work recorded yet</div>';
    } else {
      for (let i = 0; i < stats.top_workers.length; i++) {
        const w = stats.top_workers[i];
        const hrs = (w.total_minutes / 60).toFixed(1);
        workersHtml += `<div class="cm-worker-row">
          <span class="cm-worker-rank">${medals[i]}</span>
          <span class="cm-worker-name">${dtEscape(w.name)}</span>
          ${w.department ? `<span class="cm-worker-dept">${dtEscape(w.department)}</span>` : ''}
          <span class="cm-worker-hrs">${hrs} hrs</span>
        </div>`;
      }
    }
    detail.innerHTML = `<div class="cm-detail-inner">
      <div class="cm-detail-total">
        <span class="cm-detail-label">Total Hours</span>
        <span class="cm-detail-val">${totalHrs}</span>
        <span style="font-size:11px;color:#92400e;font-weight:600">hrs</span>
      </div>
      <div class="cm-detail-workers">
        <div class="cm-detail-workers-title">Top 3 Contributors</div>
        ${workersHtml}
      </div>
    </div>`;
  } catch(e) {
    detail.innerHTML = '<div style="padding:14px;color:#ef4444;font-size:13px">Failed to load stats</div>';
  }
}

async function loadCompliance(){
  const wrap = document.getElementById('cpGridWrap');
  wrap.innerHTML = '<div class="empty">Loading...</div>';
  try {
    CP_DATA = await api('/api/compliance/last7');
    renderCompliance();
  } catch(e) {
    wrap.innerHTML = '<div class="empty">Failed to load compliance data</div>';
  }
}

function renderCompliance(){
  if (!CP_DATA) return;
  const wrap = document.getElementById('cpGridWrap');
  const search = (document.getElementById('cpSearch')?.value || '').toLowerCase();
  const roleF = document.getElementById('cpRoleFilter')?.value || '';

  const dates = CP_DATA.dates;
  let users = CP_DATA.users;

  if (search) {
    users = users.filter(u =>
      u.name.toLowerCase().includes(search) ||
      u.email.toLowerCase().includes(search) ||
      (u.department||'').toLowerCase().includes(search)
    );
  }
  if (roleF) users = users.filter(u => u.role === roleF);

  if (!users.length) { wrap.innerHTML = '<div class="empty">No users match filters</div>'; return; }

  let html = `<table class="cp-grid"><thead><tr>
    <th style="text-align:left">Name</th>
    <th style="text-align:left">Role</th>
    <th style="text-align:left">Department</th>`;
  for (const d of dates) {
    const dt = new Date(d);
    const dayLabel = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dt.getDay()];
    html += `<th>${dayLabel}<br><span style="font-weight:400;font-size:10px;opacity:.85">${d.slice(5)}</span></th>`;
  }
  html += `<th>Score</th></tr></thead><tbody>`;

  for (const u of users) {
    // Working days = days that aren't user's off/holiday
    const workingDays = u.status.filter(s => !s.off).length;
    const filledCnt = u.status.filter(s => s.filled).length;
    const denom = workingDays || 1;
    const pct = Math.round((filledCnt/denom)*100);
    const pillClass = pct >= 80 ? 'cp-summary-good' : pct >= 50 ? 'cp-summary-meh' : 'cp-summary-bad';

    html += `<tr>
      <td>${dtEscape(u.name)}</td>
      <td>${u.role}</td>
      <td>${dtEscape(u.department)}</td>`;
    for (const s of u.status) {
      let cell;
      if (s.off) {
        cell = s.isHoliday
          ? '<span class="cp-cell-holiday" title="Holiday">🎉 Off</span>'
          : '<span class="cp-cell-off" title="Week off">Off</span>';
      } else if (s.filled) {
        cell = '<span class="cp-cell-yes">✓</span>';
      } else {
        cell = '<span class="cp-cell-no">✗</span>';
      }
      html += `<td>${cell}</td>`;
    }
    html += `<td><span class="cp-summary-pill ${pillClass}">${filledCnt}/${workingDays} (${pct}%)</span></td></tr>`;
  }
  html += `</tbody></table>`;
  wrap.innerHTML = html;
}

// Compliance page has two views; Employee 360 loads lazily on first open.
function complianceTab(which, el) {
  document.querySelectorAll('#page-compliance .tab-group .tab').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  const fill = which === 'fill';
  document.getElementById('cpFillView').style.display = fill ? 'block' : 'none';
  document.getElementById('cpE360View').style.display = fill ? 'none' : 'block';
  if (!fill) loadEmp360();
}

async function loadDailyReports(){
  const monthInput = document.getElementById('drMonth');
  if (!monthInput.value) {
    const now = new Date();
    monthInput.value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  }
  document.getElementById('drStats').innerHTML = '<div class="empty">Loading...</div>';
  document.getElementById('drSummaryWrap').innerHTML = '<div class="empty">Loading...</div>';
  document.getElementById('drEntriesWrap').innerHTML = '<div class="empty">Loading...</div>';

  try {
    DR_DATA = await api('/api/daily-tasks/report?month=' + monthInput.value);
    if (DR_DATA.error) throw new Error(DR_DATA.error);
    renderDRStats();
    renderDRSummary();
    renderDREntriesUserDropdown();
    renderDREntries();
  } catch(e) {
    document.getElementById('drStats').innerHTML = `<div class="empty">Failed: ${e.message}</div>`;
    document.getElementById('drSummaryWrap').innerHTML = '';
    document.getElementById('drEntriesWrap').innerHTML = '';
  }
}

function renderDRStats(){
  const d = DR_DATA;
  const totalHours = (d.total_minutes / 60).toFixed(1);
  const monthLabel = new Date(d.month + '-01').toLocaleString('en-US', { month: 'long', year: 'numeric' });
  document.getElementById('drStats').innerHTML = `
    <div class="dr-stat">
      <div class="dr-stat-label">Month</div>
      <div class="dr-stat-value" style="font-size:20px">${monthLabel}</div>
    </div>
    <div class="dr-stat">
      <div class="dr-stat-label">Total Entries</div>
      <div class="dr-stat-value">${d.total_entries}</div>
      <div class="dr-stat-sub">across ${d.summary.length} user${d.summary.length===1?'':'s'}</div>
    </div>
    <div class="dr-stat">
      <div class="dr-stat-label">Total Time</div>
      <div class="dr-stat-value">${d.total_minutes}<span style="font-size:14px"> min</span></div>
      <div class="dr-stat-sub">≈ ${totalHours} hours</div>
    </div>
    <div class="dr-stat">
      <div class="dr-stat-label">Active Users</div>
      <div class="dr-stat-value">${d.summary.length}</div>
      <div class="dr-stat-sub">submitted at least once</div>
    </div>
  `;
}

function renderDRSummary(){
  const wrap = document.getElementById('drSummaryWrap');
  if (!DR_DATA.summary.length) {
    wrap.innerHTML = '<div class="empty">No submissions in this month yet.</div>';
    return;
  }
  let html = `<table class="dr-table"><thead><tr>
    <th>User</th><th>Department</th><th>Days Filled</th>
    <th>Total Tasks</th><th>Total Minutes</th><th>Hours</th><th>Avg/Day</th>
  </tr></thead><tbody>`;
  for (const u of DR_DATA.summary) {
    const hours = (u.total_minutes / 60).toFixed(1);
    const avg = u.days_filled > 0 ? Math.round(u.total_minutes / u.days_filled) : 0;
    html += `<tr>
      <td><b>${dtEscape(u.name)}</b><br><span style="color:var(--muted-foreground);font-size:11px">${dtEscape(u.email)}</span></td>
      <td>${dtEscape(u.department || '—')}</td>
      <td>${u.days_filled} day${u.days_filled===1?'':'s'}</td>
      <td>${u.total_tasks}</td>
      <td><span class="pill-min">${u.total_minutes} min</span></td>
      <td>${hours} hr</td>
      <td>${avg} min/day</td>
    </tr>`;
  }
  html += `</tbody></table>`;
  wrap.innerHTML = html;
}

function renderDREntriesUserDropdown(){
  const sel = document.getElementById('drUserFilter');
  const cur = sel.value;
  let html = '<option value="">All Users</option>';
  for (const u of DR_DATA.summary) {
    const selected = cur == u.user_id ? 'selected' : '';
    html += `<option value="${u.user_id}" ${selected}>${dtEscape(u.name)}</option>`;
  }
  sel.innerHTML = html;
}

function renderDREntries(){
  if (!DR_DATA) return;
  const wrap = document.getElementById('drEntriesWrap');
  const search = (document.getElementById('drSearch')?.value || '').toLowerCase();
  const userId = document.getElementById('drUserFilter')?.value || '';

  let entries = DR_DATA.entries;
  if (userId) entries = entries.filter(e => String(e.user_id) === String(userId));
  if (search) {
    entries = entries.filter(e =>
      e.doer_name.toLowerCase().includes(search) ||
      e.client_name.toLowerCase().includes(search) ||
      (e.description||'').toLowerCase().includes(search) ||
      (e.department||'').toLowerCase().includes(search)
    );
  }

  if (!entries.length) {
    wrap.innerHTML = '<div class="empty">No entries match the filters.</div>';
    return;
  }

  let html = `<table class="dr-table"><thead><tr>
    <th>Date</th><th>User</th><th>Project</th><th>Department</th>
    <th>Description</th><th>Time</th>
  </tr></thead><tbody>`;
  for (const e of entries) {
    html += `<tr>
      <td><b>${e.entry_date}</b></td>
      <td>${dtEscape(e.doer_name)}</td>
      <td><span class="pill-tag">${dtEscape(e.client_name)}</span></td>
      <td>${e.department ? `<span class="pill-dept">${dtEscape(e.department)}</span>` : '—'}</td>
      <td>${dtEscape(e.description)}</td>
      <td><span class="pill-min">${e.duration_min} min</span></td>
    </tr>`;
  }
  html += `</tbody></table>`;
  wrap.innerHTML = html;
}

function drExportCSV(){
  if (!DR_DATA || !DR_DATA.entries.length) {
    showToast('No data to export', 'error'); return;
  }
  const rows = [['Date', 'User', 'Email', 'Unit', 'Department', 'Description', 'Minutes']];
  for (const e of DR_DATA.entries) {
    rows.push([
      e.entry_date,
      (e.doer_name||'').replace(/,/g,';'),
      e.doer_email,
      (e.client_name||'').replace(/,/g,';'),
      (e.department||'').replace(/,/g,';'),
      (e.description||'').replace(/,/g,';').replace(/\n/g,' '),
      e.duration_min
    ]);
  }
  const csv = rows.map(r => r.join(',')).join('\n');
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download = `daily_tasks_${DR_DATA.month}.csv`;
  a.click();
  showToast('✅ CSV downloaded');
}

setInterval(dtTickClock, 1000);

init();
setDefaultMISDates();
initModalCloseButtons();
initPasswordToggles();
applyUnitNames();

// ══════════════════════════════════════════════════════
// SHIPMENTS — dispatch and courier tracking (admin only).
//
// Reads uni_shipments, which arrives inside the order payload, so this page
// costs no API call of its own. It is the tracking module the client asked
// Vin eRetail for and never got.
//
// The list is filtered and searched in the browser rather than on the server:
// the window returns at most 200 rows, and a dispatch desk flicks between
// "not dispatched" and "in transit" constantly — a round trip per flick would
// make that feel broken.
// ══════════════════════════════════════════════════════
let SHIPMENTS = [];

function shipNotice(kind, msg) {
  const el = document.getElementById('shipmentsNotice'); if (!el) return;
  const map = { ok: ['#059669', '#ecfdf5', '#a7f3d0'], busy: ['#b45309', '#fffbeb', '#fde68a'] };
  const [c, bg, bd] = map[kind] || map.busy;
  el.style.display = 'block'; el.style.color = c; el.style.background = bg;
  el.style.border = '1px solid ' + bd; el.textContent = msg;
}

function shipTile(label, value, sub, tone) {
  const col = tone === 'warn' ? '#dc2626' : tone === 'good' ? '#16a34a'
            : tone === 'amber' ? '#b45309' : 'var(--foreground)';
  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px 18px">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:9px">${label}</div>
    <div style="font-size:25px;font-weight:800;letter-spacing:-.02em;line-height:1;color:${col}">${value}</div>
    ${sub ? `<div style="font-size:12px;color:var(--faint);margin-top:6px">${sub}</div>` : ''}</div>`;
}

function shipPanel(title, rows) {
  if (!rows || !rows.length) return '';
  const max = Math.max(...rows.map(r => Number(r.n) || 0), 1);
  return `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:15px 17px">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:11px">${title}</div>
    ${rows.map(r => `<div style="margin-bottom:9px">
      <div style="display:flex;justify-content:space-between;gap:10px;font-size:13px;margin-bottom:3px">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${dtEscape(String(r.label || '(blank)'))}</span>
        <span style="font-weight:700;white-space:nowrap">${Number(r.n || 0).toLocaleString('en-IN')}${r.sub ? ` <span style="font-weight:500;color:var(--faint)">${dtEscape(r.sub)}</span>` : ''}</span>
      </div>
      <div style="height:5px;border-radius:3px;background:var(--border)"><div style="height:5px;border-radius:3px;background:#2563eb;width:${Math.round((Number(r.n) || 0) / max * 100)}%"></div></div>
    </div>`).join('')}</div>`;
}

const shipFmtDate = ts => ts
  ? new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
  : '<span style="color:var(--faint)">—</span>';

async function loadShipments() {
  if (!DRP.shipments) drpInit('shipments', loadShipments);
  const rangeSel = document.getElementById('shipmentsRange');
  const fromI = document.getElementById('shipmentsFrom'), toI = document.getElementById('shipmentsTo');
  const tiles = document.getElementById('shipmentsTiles'),
    stuck = document.getElementById('shipmentsStuck'),
    bd = document.getElementById('shipmentsBreakdown'),
    span = document.getElementById('shipmentsSpan');
  tiles.innerHTML = ''; stuck.innerHTML = ''; bd.innerHTML = '';

  const params = new URLSearchParams();
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) {
    params.set('from', fromI.value); params.set('to', toI.value);
  }
  const d = await api('/api/shipments' + (params.toString() ? '?' + params : ''));

  if (d.notConfigured) {
    shipNotice('busy', 'No shipments synced on this server yet — run the daily sync.');
    document.getElementById('shipmentsBody').innerHTML = '<tr><td colspan="10" class="empty">No shipments synced yet.</td></tr>';
    return;
  }
  if (d.error) {
    document.getElementById('shipmentsBody').innerHTML =
      `<tr><td colspan="10" class="empty">Could not load shipments — ${dtEscape(d.error)}</td></tr>`;
    return;
  }

  const t = d.totals || {};
  // Pending is the number this page exists for, so it is coloured even when
  // it is small — it is work nobody has done yet, not a statistic.
  tiles.innerHTML =
    shipTile('Shipments', Number(t.shipments || 0).toLocaleString('en-IN'), 'in this window') +
    shipTile('Not dispatched', Number(t.pending || 0).toLocaleString('en-IN'), 'waiting to go out', Number(t.pending) ? 'amber' : null) +
    shipTile('In transit', Number(t.transit || 0).toLocaleString('en-IN'), 'with the courier') +
    shipTile('Delivered', Number(t.delivered || 0).toLocaleString('en-IN'), null, 'good') +
    shipTile('With AWB', Number(t.tracked || 0).toLocaleString('en-IN'), 'tracking number assigned') +
    shipTile('COD value', inr(t.cod_value), 'to be collected');

  // Only shown when there is something to chase. An empty "nothing is stuck"
  // panel trains people to ignore the space it sits in.
  const st = d.stuck || [];
  if (st.length) {
    stuck.innerHTML = `<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:14px;padding:15px 17px">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#b45309;margin-bottom:10px">
        ${st.length} shipment${st.length > 1 ? 's' : ''} dispatched but not delivered after ${d.stuckDays} days</div>
      <div style="display:flex;flex-direction:column;gap:6px;font-size:13px">
        ${st.slice(0, 12).map(s => `<div style="display:flex;gap:10px;flex-wrap:wrap">
          <span style="font-weight:600">${dtEscape(s.code || '')}</span>
          <span style="color:var(--faint)">${dtEscape(s.courier || '—')}</span>
          <span>${dtEscape(s.tracking_number || '—')}</span>
          <span style="color:var(--faint)">${dtEscape(s.city || '')}</span>
          <span style="margin-left:auto;font-weight:700;color:#b45309">${s.days} days</span>
        </div>`).join('')}
      </div>${st.length > 12 ? `<div style="font-size:12px;color:var(--faint);margin-top:8px">+${st.length - 12} more</div>` : ''}</div>`;
  }

  bd.innerHTML =
    shipPanel('By status', (d.byStatus || []).map(x => ({ label: x.status, n: x.n }))) +
    shipPanel('By courier', (d.byCourier || []).map(x => ({
      label: x.courier, n: x.n,
      sub: x.avg_days != null ? `${x.avg_days}d avg` : (x.delivered ? `${x.delivered} delivered` : ''),
    })));

  const fmtD = ts => ts ? new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '?';
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) span.textContent = `${fmtD(fromI.value)} → ${fmtD(toI.value)}`;
  else if (d.span) span.textContent = `${fmtD(d.span.first_shipment)} → ${fmtD(d.span.last_shipment)}`;

  const n = Number(t.shipments || 0);
  shipNotice('ok', `Live from Unicommerce · ${n.toLocaleString('en-IN')} shipment${n === 1 ? '' : 's'}` +
    (Number(t.pending) ? ` · ${Number(t.pending).toLocaleString('en-IN')} still to dispatch` : ''));

  _shipPage = 0;
  renderShipmentsList(true);
}

// The shipments list, 100 a page, searched and filtered by the server over every shipment.
let _shipPage = 0, _shipTimer = null, _shipSeq = 0;
function shipDebounced() { clearTimeout(_shipTimer); _shipTimer = setTimeout(() => renderShipmentsList(true), 300); }
function shipGoPage(p) { _shipPage = Math.max(0, p); renderShipmentsList(); const t = document.getElementById('shipmentsBody'); if (t) t.closest('table').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
// Previous / Next, shown above and below the list.
function shipPagerHtml(d) {
  const from = d.total ? d.page * d.pageSize + 1 : 0, to = d.page * d.pageSize + d.rows.length, last = Math.max(0, Math.ceil(d.total / d.pageSize) - 1);
  const btn = (label, page, on) => '<button class="btn btn-sm btn-outline"' + (on ? ' onclick="shipGoPage(' + page + ')"' : ' disabled style="opacity:.45"') + '>' + label + '</button>';
  return btn('‹ Previous', d.page - 1, d.page > 0) + '<span style="margin:0 12px">' + from.toLocaleString('en-IN') + '–' + to.toLocaleString('en-IN') + ' of ' + d.total.toLocaleString('en-IN')
    + ' · page ' + (d.page + 1) + ' of ' + (last + 1) + '</span>' + btn('Next ›', d.page + 1, d.page < last);
}

async function renderShipmentsList(fresh) {
  const body = document.getElementById('shipmentsBody'); if (!body) return;
  if (fresh) _shipPage = 0;
  const params = new URLSearchParams();
  const rangeSel = document.getElementById('shipmentsRange'), fromI = document.getElementById('shipmentsFrom'), toI = document.getElementById('shipmentsTo');
  if (rangeSel && rangeSel.value !== 'all' && fromI.value && toI.value) { params.set('from', fromI.value); params.set('to', toI.value); }
  const q = (document.getElementById('shipmentsSearch').value || '').trim(), f = document.getElementById('shipmentsStatusFilter').value;
  if (q) params.set('q', q);
  if (f) params.set('status', f);
  if (_shipPage) params.set('page', String(_shipPage));
  const seq = ++_shipSeq;
  const d = await api('/api/shipments/list' + (params.toString() ? '?' + params : ''));
  if (seq !== _shipSeq) return;     // a newer search is on its way
  if (d.error || d.notConfigured) { body.innerHTML = '<tr><td colspan="10" class="empty">' + dtEscape(d.error || 'No shipments synced yet.') + '</td></tr>'; return; }
  const PENDING = ['CREATED', 'READY_TO_SHIP', 'PICKING', 'PACKED'];
  const TRANSIT = ['SHIPPED', 'DISPATCHED', 'MANIFESTED'];
  const rows = d.rows;
  const top = document.getElementById('shipmentsPagerTop');
  if (top) top.innerHTML = d.total > d.pageSize || d.page > 0 ? shipPagerHtml(d) : '';
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="10" class="empty">No shipments match.</td></tr>';
    return;
  }

  const pill = s => {
    const c = PENDING.includes(s) ? ['#b45309', '#fffbeb'] : TRANSIT.includes(s) ? ['#1d4ed8', '#eff6ff']
            : s === 'DELIVERED' ? ['#059669', '#ecfdf5'] : s === 'CANCELLED' ? ['#dc2626', '#fef2f2']
            : ['var(--muted-foreground)', 'var(--muted)'];
    return `<span style="display:inline-block;padding:2px 8px;border-radius:99px;font-size:11.5px;font-weight:600;color:${c[0]};background:${c[1]}">${dtEscape(s || '—')}</span>`;
  };

  body.innerHTML = rows.map(s => `<tr onclick="shipToggleDetail(this, '${dtEscape(s.code || '')}')" style="cursor:pointer">
    <td style="font-weight:600">${dtEscape(s.code || '')}</td>
    <td style="font-size:12px;color:var(--faint)">${dtEscape(String(s.display_code || s.order_code || '').slice(0, 12))}</td>
    <td style="font-size:12.5px">${dtEscape(s.channel || '—')}</td>
    <td style="font-size:12.5px">${dtEscape(s.courier || '—')}</td>
    <td style="font-size:12.5px">${dtEscape(s.tracking_number || '—')}</td>
    <td>${pill(s.status)}</td>
    <td style="font-size:12.5px">${shipFmtDate(s.dispatched_at)}</td>
    <td style="font-size:12.5px">${shipFmtDate(s.delivered_at)}</td>
    <td style="font-size:12.5px">${dtEscape(s.city || '—')}</td>
    <td style="text-align:right">${Number(s.collectable_amount) ? inr(s.collectable_amount) : '<span style="color:var(--faint)">—</span>'}</td>
  </tr>`).join('') + (d.total > d.pageSize || d.page > 0
    ? '<tr><td colspan="10" style="text-align:center;padding:12px;font-size:12.5px;color:var(--muted-foreground)">' + shipPagerHtml(d) + '</td></tr>' : '');
}

// ── Stock movement — what changed since the last snapshot ────────────────
// uni_inventory_daily is the only record of a stock change there is:
// Unicommerce has no read API for adjustments, and its ledger is a UI report.
// Without this the app could show today's number and nothing about how it got
// there — which is exactly what made the Vin eRetail stock going to zero so
// hard to explain.
async function loadStockMovement() {
  const host = document.getElementById('stockMovement');
  if (!host) return;

  // The old card stays (faded) until the new one is ready, rather than the
  // section vanishing for the second the request takes.
  let d;
  const wh = (document.getElementById('stockWarehouse') || {}).value || '';
  const brand = (document.getElementById('stockBrand') || {}).value || '';
  const ticket = ++_stockMoveSeq;
  try {
    d = await api('/api/stock/movement?days=30&limit=12' + (wh ? '&warehouse=' + encodeURIComponent(wh) : '')
      + (brand ? '&brand=' + encodeURIComponent(brand) : ''));
  } catch (_) { return; }
  if (ticket !== _stockMoveSeq) return;
  host.innerHTML = '';
  host.style.opacity = '';
  if (!d || d.notConfigured || d.error) return;

  // One snapshot cannot show a change. Say so plainly rather than drawing an
  // empty panel that looks broken.
  if (d.onlyOneDay) {
    host.innerHTML = `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:13px 16px;font-size:13px;color:var(--muted-foreground)">
      Stock history started today — movement shows from tomorrow's sync.</div>`;
    return;
  }

  const t = d.totals || {}, ap = d.appeared || {};
  const up = Number(t.up) || 0, down = Number(t.down) || 0;
  const n = v => Number(v || 0).toLocaleString('en-IN');
  const fmtDay = s => new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

  const movers = (d.movers || []).map(m => {
    const diff = Number(m.diff) || 0;
    const col = diff > 0 ? '#16a34a' : '#dc2626';
    return `<div style="display:flex;gap:10px;align-items:baseline;font-size:13px;padding:4px 0">
      <span style="font-weight:600;min-width:120px">${dtEscape(m.sku)}</span>
      <span style="color:var(--faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${dtEscape(String(m.name || ''))}</span>
      <span style="color:var(--faint)">${n(m.was)} → ${n(m.now_qty)}</span>
      <span style="font-weight:700;color:${col};min-width:62px;text-align:right">${diff > 0 ? '+' : ''}${n(diff)}</span>
    </div>`;
  }).join('');

  host.innerHTML = `<div style="background:var(--card);border:1px solid var(--border);border-radius:14px;padding:15px 17px">
    <div style="display:flex;gap:12px;align-items:baseline;flex-wrap:wrap;margin-bottom:12px">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground)">Stock movement</div>
      <div style="font-size:12px;color:var(--faint)">${fmtDay(d.pair.from)} → ${fmtDay(d.pair.to)}</div>
      <div style="margin-left:auto;display:flex;gap:16px;font-size:13px;flex-wrap:wrap">
        <span style="color:#16a34a;font-weight:700">+${n(up)}</span>
        <span style="color:var(--faint)">${n(t.up_skus)} SKUs up</span>
        <span style="color:#dc2626;font-weight:700">${n(down)}</span>
        <span style="color:var(--faint)">${n(t.down_skus)} SKUs down</span>
        ${Number(ap.n) ? `<span style="color:var(--faint)">· ${n(ap.n)} new rows (${n(ap.units)} units)</span>` : ''}
      </div>
    </div>
    ${movers || '<div style="font-size:13px;color:var(--faint)">Nothing moved.</div>'}
  </div>`;
}


// Ek shipment kholo — usi row ke neeche, modal ke bina. Table mein yeh behtar
// baithta hai: jagah apni hi rehti hai aur do shipments saath mein dekhe ja
// sakte hain. Dobara click par band.
async function shipToggleDetail(tr, code) {
  const open = tr.nextElementSibling;
  if (open && open.dataset.detailFor === code) { open.remove(); return; }
  if (open && open.dataset.detailFor) open.remove();

  const row = document.createElement('tr');
  row.dataset.detailFor = code;
  row.innerHTML = `<td colspan="10" style="background:var(--muted);padding:12px 16px;font-size:13px">Loading…</td>`;
  tr.insertAdjacentElement('afterend', row);

  let d;
  try { d = await api('/api/shipments/detail?id=' + encodeURIComponent(code)); }
  catch (e) { row.firstElementChild.textContent = 'Could not load — ' + (e.message || 'error'); return; }
  if (!d || d.notFound) { row.firstElementChild.textContent = 'Not found.'; return; }

  const s = d.shipment || {}, o = d.order || {}, items = d.items || [];
  const fmt = t => t ? new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const bit = (k, v) => `<div><span style="color:var(--faint)">${k}</span><br><span style="font-weight:600">${dtEscape(String(v == null || v === '' ? '—' : v))}</span></div>`;

  row.firstElementChild.innerHTML = `
    <div style="display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-bottom:12px">
      ${bit('Order', o.display_code || s.order_code)}
      ${bit('Channel', o.channel)}
      ${bit('Courier', s.courier || s.shipping_provider)}
      ${bit('AWB', s.tracking_number)}
      ${bit('Invoice', s.invoice_code)}
      ${bit('Dispatched', fmt(s.dispatched_at))}
      ${bit('Delivered', fmt(s.delivered_at))}
      ${bit('Customer', o.customer_name)}
      ${bit('Ship to', [o.ship_city, o.ship_state, o.ship_pincode].filter(Boolean).join(', '))}
      ${bit('COD', Number(s.collectable_amount) ? inr(s.collectable_amount) : '—')}
    </div>
    ${items.length ? `<table style="width:100%;font-size:12.5px">
      <thead><tr><th style="text-align:left">SKU</th><th style="text-align:left">Product</th><th style="text-align:left">Status</th><th style="text-align:right">Price</th></tr></thead>
      <tbody>${items.map(i => `<tr>
        <td style="padding:3px 0">${dtEscape(i.sku || '')}</td>
        <td>${dtEscape(String(i.item_name || ''))}</td>
        <td>${dtEscape(i.status || '')}</td>
        <td style="text-align:right">${Number(i.total_price) ? inr(i.total_price) : '—'}</td>
      </tr>`).join('')}</tbody></table>`
      : '<div style="color:var(--faint)">No line items recorded against this package.</div>'}`;
}


// ── CATALOG — the SKU master, with stock alongside ───────────────────────
// Vin eRetail never opened its SKU master, so the list was CSV-seeded and went
// stale whenever somebody added a product. Unicommerce hands the whole thing
// over; this is the first place in the app it can be seen.
let CATALOG_T = null;

function catalogSearchDebounced() {
  clearTimeout(CATALOG_T);
  CATALOG_T = setTimeout(() => loadCatalog(1), 300);
}

async function loadCatalog(page) {
  const body = document.getElementById('catalogBody');
  const tiles = document.getElementById('catalogTiles');
  const pager = document.getElementById('catalogPager');
  if (!body) return;

  const q = (document.getElementById('catalogSearch').value || '').trim();
  const filter = document.getElementById('catalogFilter').value;
  const params = new URLSearchParams({ page: page || 1 });
  if (q) params.set('q', q);
  if (filter) params.set('filter', filter);

  let d;
  try { d = await api('/api/catalog?' + params); }
  catch (e) { body.innerHTML = `<tr><td colspan="9" class="empty">Could not load — ${dtEscape(e.message || 'error')}</td></tr>`; return; }

  if (d.notConfigured) {
    body.innerHTML = '<tr><td colspan="9" class="empty">No SKU master synced yet — run the daily sync.</td></tr>';
    return;
  }

  const t = d.totals || {};
  const n = v => Number(v || 0).toLocaleString('en-IN');
  // Gaps are shown as counts of what is MISSING, because that is the number
  // somebody has to act on. "2,403 priced" reads as progress; "3,510 without a
  // price" reads as work.
  tiles.innerHTML =
    stockTile('SKUs', n(t.skus), 'in the catalogue') +
    stockTile('Without price', n(Number(t.skus) - Number(t.priced)), 'cannot be valued',
      Number(t.skus) - Number(t.priced) > 0 ? 'bad' : null) +
    stockTile('Without HSN', n(Number(t.skus) - Number(t.with_hsn)), 'cannot be invoiced',
      Number(t.skus) - Number(t.with_hsn) > 0 ? 'bad' : null) +
    stockTile('Disabled', n(t.disabled), 'not sellable') +
    stockTile('Average price', t.avg_price ? inr(t.avg_price) : '—', 'where a price is set');

  const rows = d.rows || [];
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9" class="empty">Nothing matches.</td></tr>';
    pager.innerHTML = '';
    return;
  }

  const dash = '<span style="color:var(--faint)">—</span>';
  body.innerHTML = rows.map(r => {
    const qty = Number(r.qty) || 0;
    return `<tr${r.enabled ? '' : ' style="opacity:.55"'}>
      <td style="font-weight:600">${dtEscape(r.sku || '')}</td>
      <td>${dtEscape(String(r.name || ''))}</td>
      <td style="font-size:12.5px">${dtEscape(r.size || '')}</td>
      <td style="text-align:right">${Number(r.price) ? inr(r.price) : dash}</td>
      <td style="text-align:right;font-weight:${qty ? 600 : 400};color:${qty ? 'inherit' : '#dc2626'}">${qty}</td>
      <td style="font-size:12.5px">${dtEscape(r.hsn_code || '') || dash}</td>
      <td style="font-size:12.5px">${dtEscape(r.gst_tax_type || '') || dash}</td>
      <td style="text-align:right;font-size:12.5px">${Number(r.weight) || dash}</td>
      <td style="font-size:12px;color:var(--faint)">${dtEscape(r.ean || '') || dash}</td>
    </tr>`;
  }).join('');

  const p = d.page, last = d.pages;
  pager.innerHTML = `<span>${n(d.total)} SKU${d.total === 1 ? '' : 's'} · page ${p} of ${last}</span>
    <span style="display:flex;gap:6px">
      <button class="btn btn-sm" ${p <= 1 ? 'disabled' : ''} onclick="loadCatalog(${p - 1})">‹ Prev</button>
      <button class="btn btn-sm" ${p >= last ? 'disabled' : ''} onclick="loadCatalog(${p + 1})">Next ›</button>
    </span>`;
}

// ══════════════════════════════════════════════════════
// SAMPLE STYLE MIS
//
// The design stage, before a style is a product: sampled, costed against a
// vendor's quote, priced for the website and for Myntra, then either in
// production or outstanding. The columns are the client's own, taken from the
// workbook they sent rather than invented.
// ══════════════════════════════════════════════════════
let _sampleRows = [];
let _sampleSearchTimer = null;
function sampleSearchDebounced(){ clearTimeout(_sampleSearchTimer); _sampleSearchTimer = setTimeout(loadSamples, 300); }

// Blank stays blank. A style half way through costing has most of these empty
// for weeks, and a 0 would read as "free" where the truth is "not decided yet".
const sampleMoney = v => (v === null || v === undefined || v === ''
  ? '—' : '₹' + Number(v).toLocaleString('en-IN'));

// ══════════════════════════════════════════════════════
// MULMUL PRODUCT COST
// One product, one line per cost component, as in the client's cost sheet.
// The amount and total shown while typing are a preview; the server works the
// amount out again when it saves, so the list can never disagree with it.
// ══════════════════════════════════════════════════════
let MC = { components: [], uoms: [], rows: [] };
let MC_BRAND = 'mulmul';
let _mcTimer = null;
function mcSearchDebounced() { clearTimeout(_mcTimer); _mcTimer = setTimeout(loadMulmulCosts, 300); }
const mcInr = (v) => (v == null || v === '' ? '—' : '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
// Every component has a fixed line of its own, in the order of the brand's
// cost sheet - a dropdown on each line let the same one be picked twice.
// Mulmul: one line each; "+ Add component" adds an Other line, named in the
// first column. Bunai's sheet has several lines under one component (three
// main fabrics, six laces), so "+" beside a component adds another line of it.
// Empty lines are not saved.
const MC_FIXED_BRAND = {
  mulmul: ['Main Fabric', 'Dye', 'Second Fabric', 'Lining', 'Dupatta Fabric', 'Dupatta Dye',
    'Dupatta Making', 'Laces', 'Pikow', 'Handwork', 'Machine Embroidery', 'Stitching', 'Accessories',
    'Packaging', 'Finishing'],
  bunai: ['Main Fabric', 'Second Fabric', 'Lining', 'Dupatta Fabric', 'Handwork', 'Machine Embroidery',
    'Stitching', 'Dupatta Making', 'Laces', 'Material', 'Pikow', 'Miscellaneous', 'Finishing'],
};
// Vendor is laid out exactly like Bunai - same particulars, same summary box,
// same PDF - only the order of profit and overhead is swapped (see mcRecalc).
MC_FIXED_BRAND.vendor = MC_FIXED_BRAND.bunai;
const mcBunai = () => MC_BRAND === 'bunai';
const mcVendor = () => MC_BRAND === 'vendor';
// The Bunai-style summary box (total → overhead/profit → selling), the photo
// and the PDF download: Bunai and Vendor share all of this, in either order.
const mcHasSummary = () => mcBunai() || mcVendor();
// A Drive link is a page, not a picture; Drive's thumbnail address for the same
// file is one (the upload makes every photo readable by link). Drive refuses it
// when the request names our page as its referrer, so every <img> using it
// carries referrerpolicy="no-referrer".
const mcThumb = (url, w) => {
  const id = (String(url || '').match(/\/d\/([\w-]+)/) || String(url || '').match(/[?&]id=([\w-]+)/) || [])[1];
  return id ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w' + (w || 400) : '';
};
const mcFixed = () => MC_FIXED_BRAND[MC_BRAND] || MC_FIXED_BRAND.mulmul;

async function loadMulmulCosts() {
  const body = document.getElementById('mcBody');
  if (!body) return;
  const bun = mcHasSummary();
  const cols = bun ? 7 : 8;
  document.getElementById('mcHead').innerHTML = '<tr><th>SKU</th><th>Category</th><th style="text-align:right">Cost lines</th>'
    + (bun ? '<th style="text-align:right">Total (&#8377;)</th><th style="text-align:right">Internal price (&#8377;)</th>'
           : '<th style="text-align:right">Internal costing (&#8377;)</th><th style="text-align:right">Vendor costing (&#8377;)</th>'
             + '<th style="text-align:right">Final costing (&#8377;)</th>')
    + '<th>Last updated</th><th></th></tr>';
  const q = (document.getElementById('mcSearch').value || '').trim();
  let d;
  try { d = await api('/api/mulmul-costs?brand=' + MC_BRAND + '&q=' + encodeURIComponent(q)); }
  catch (e) { d = { error: e.message || 'error' }; }
  if (d.error) { body.innerHTML = '<tr><td colspan="' + cols + '" class="empty">Could not load — ' + dtEscape(d.error) + '</td></tr>'; return; }
  MC.components = d.components || []; MC.uoms = d.uoms || []; MC.rows = d.rows || [];
  document.getElementById('mcNote').textContent = MC.rows.length ? MC.rows.length + ' product' + (MC.rows.length === 1 ? '' : 's') : '';
  const cats = [...new Set(MC.rows.map(r => r.category).filter(Boolean).concat(['Kurta Set']))];
  document.getElementById('mcCategoryList').innerHTML = cats.map(c => '<option value="' + dtEscape(c) + '">').join('');
  if (!MC.rows.length) {
    body.innerHTML = '<tr><td colspan="' + cols + '" class="empty">' + (q ? 'No product matches that.' : 'No products yet — use <b>+ Add product</b>.') + '</td></tr>';
    return;
  }
  // The whole row opens the product; the buttons do their own thing.
  const pgm = pgSlice('mc', MC.rows, [q, MC_BRAND].join('|'));
  body.innerHTML = pgm.rows.map(r => '<tr onclick="mcOpen(' + r.id + ')" style="cursor:pointer" title="Click to see this product\'s cost">'
    + '<td style="font-weight:600">' + (bun && mcThumb(r.image_url)
      ? '<img src="' + mcThumb(r.image_url, 120) + '" alt="" loading="lazy" referrerpolicy="no-referrer" style="width:36px;height:36px;object-fit:cover;border-radius:6px;vertical-align:middle;margin-right:8px;border:1px solid var(--border)"/>' : '')
    + dtEscape(r.sku) + '</td>'
    + '<td>' + dtEscape(r.category || '—') + '</td>'
    + '<td style="text-align:right">' + r.lines
    + (r.unpriced ? '<div style="font-size:11px;color:#b45309">' + r.unpriced + ' not priced</div>' : '') + '</td>'
    + '<td style="text-align:right;font-weight:700">' + mcInr(r.total) + '</td>'
    + (bun
      ? '<td style="text-align:right;font-weight:700;color:var(--brand-deep)">' + mcInr(r.selling_price) + '</td>'
      : '<td style="text-align:right">' + mcInr(r.vendor_cost) + '</td>'
        + '<td style="text-align:right;font-weight:700;color:var(--brand-deep)">' + mcInr(r.final_cost) + '</td>')
    + '<td style="font-size:12.5px;color:var(--muted-foreground)">' + dtEscape(r.updated || '') + (r.updated_by_name ? '<div style="font-size:11px">by ' + dtEscape(r.updated_by_name) + '</div>' : '') + '</td>'
    + '<td style="white-space:nowrap" onclick="event.stopPropagation()">'
    + (bun ? '<button class="btn btn-sm btn-outline" style="font-weight:700;color:var(--brand-deep)" onclick="mcDownload(' + r.id + ', this)" title="The cost sheet as a PDF">⬇ Download</button> ' : '')
    + '<button class="btn btn-sm" onclick="mcOpen(' + r.id + ')">Edit</button> '
    + '<button class="btn btn-sm btn-outline" onclick="mcOpen(' + r.id + ', true)" title="Start a new product from this one">Copy</button> '
    + '<button class="btn btn-sm btn-outline" onclick="mcDelete(' + r.id + ')">Delete</button>'
    + '</td></tr>').join('') + pgDraw('mc', pgm, 'mcRedraw', 'mcBody', cols);
}
// Redraws the product list from the rows already loaded (the page buttons use this).
function mcRedraw() { loadMulmulCosts(true); }

// extra: a second (third...) line under one of Bunai's components.
function mcLineHtml(l, extra) {
  const opt = (list, cur) => list.map(v => '<option value="' + dtEscape(v) + '"' + (v === cur ? ' selected' : '') + '>' + dtEscape(v) + '</option>').join('');
  const val = (v) => (v == null ? '' : dtEscape(String(v)));
  const comp = l.component || 'Other';
  // Anything that is not one of the fixed components is an Other line: its name
  // is typed in the first column instead of being a label.
  const other = !mcFixed().includes(comp);
  const remove = '<a href="#" onclick="this.closest(\'tr\').remove();mcRecalc();return false" title="Remove this line" style="color:#b91c1c;text-decoration:none">✕</a>';
  return '<tr class="mc-line">'
    + (other
      ? '<td><input type="text" class="mc-comp-name" maxlength="60" value="' + (comp === 'Other' ? '' : dtEscape(comp))
        + '" placeholder="Other — type a name"/></td>'
      : '<td><input type="hidden" class="mc-comp" value="' + dtEscape(comp) + '"/>'
        + (extra ? '<span style="font-size:12px;color:var(--faint);padding-left:12px">↳ ' + dtEscape(comp) + '</span>'
                 : '<span style="font-weight:600;font-size:13px">' + dtEscape(comp) + '</span>') + '</td>')
    + '<td><input type="text" class="mc-mat" value="' + val(l.material) + '" placeholder="'
    + (comp === 'Main Fabric' && !extra ? 'e.g. Cotton satin' : '') + '"/></td>'
    + '<td><input type="text" inputmode="decimal" class="mc-qty" value="' + val(l.qty) + '" style="text-align:right" oninput="mcRecalc()"/></td>'
    + '<td class="mc-x"><select class="mc-uom"><option value="">—</option>' + opt(MC.uoms.length ? MC.uoms : ['piece', 'meters', 'kg', 'grams', 'roll', 'job', 'other'], l.uom || '') + '</select></td>'
    + '<td><input type="text" inputmode="decimal" class="mc-rate" value="' + val(l.rate) + '" style="text-align:right" oninput="mcRecalc()"/></td>'
    + '<td class="mc-amt" style="text-align:right;font-weight:600;white-space:nowrap">—</td>'
    + '<td class="mc-x"><input type="text" class="mc-ven" value="' + val(l.vendor) + '"/></td>'
    + '<td class="mc-x"><input type="text" class="mc-note" value="' + val(l.notes) + '"/></td>'
    // A fixed line is left empty rather than removed; Other lines and Bunai's
    // extra lines go. Bunai's fixed line has a "+" for another line of it.
    + '<td style="white-space:nowrap">' + (other || extra ? remove
      : mcHasSummary() ? '<a href="#" class="mc-plus" onclick="mcAddSame(this);return false" title="Another line of ' + dtEscape(comp) + '">+</a>' : '') + '</td>'
    + '</tr>';
}

// Another line of the same component, under its last one.
function mcAddSame(a) {
  let tr = a.closest('tr');
  const comp = tr.querySelector('.mc-comp').value;
  while (tr.nextElementSibling && tr.nextElementSibling.querySelector('.mc-comp')
         && tr.nextElementSibling.querySelector('.mc-comp').value === comp
         && !tr.nextElementSibling.querySelector('.mc-plus')) tr = tr.nextElementSibling;
  tr.insertAdjacentHTML('afterend', mcLineHtml({ component: comp }, true));
  tr.nextElementSibling.querySelector('.mc-mat').focus();
}

const mcNum = (v) => { const s = String(v || '').replace(/[^0-9.]/g, ''); return s === '' ? null : Number(s); };
const mcR2 = (n) => Math.round(n * 100) / 100;

function mcRecalc() {
  let total = 0, any = false;
  document.querySelectorAll('#mcLines .mc-line').forEach(tr => {
    const q = mcNum(tr.querySelector('.mc-qty').value), r = mcNum(tr.querySelector('.mc-rate').value);
    const a = q != null && r != null ? mcR2(q * r) : null;
    tr.querySelector('.mc-amt').textContent = mcInr(a);
    if (a != null) { total += a; any = true; }
  });
  total = mcR2(total);
  document.getElementById('mcTotal').textContent = any ? mcInr(total) : '—';
  document.getElementById('mcTentative').value = any ? mcInr(total) : '';
  // Bunai: total, overhead, profit, selling price (no GST on this sheet).
  // Vendor is the same sheet worked the other way round - profit first, then
  // overhead on top of that - see mcOpen() for the label swap that goes with it.
  if (mcHasSummary()) {
    const part = (id, base) => {
      const v = mcNum(document.getElementById(id).value);
      const pct = document.getElementById(id + 'Type').value === 'pct';
      const amt = v == null ? 0 : mcR2(pct ? base * v / 100 : v);
      document.getElementById(id + 'Amt').textContent = v != null && pct ? '= ' + mcInr(amt) : '';
      return amt;
    };
    document.getElementById('mcBTotal').value = any ? mcInr(total) : '';
    let middle, selling;
    if (mcVendor()) {
      const profit = part('mcProfit', total);
      middle = mcR2(total + profit);
      const overhead = part('mcOverhead', middle);
      selling = mcR2(middle + overhead);
    } else {
      // One on top of the other: overhead on the total, profit on the total with
      // its overhead (200 + 10% = 220, + 15% = 253).
      const overhead = part('mcOverhead', total);
      middle = mcR2(total + overhead);
      const profit = part('mcProfit', middle);
      selling = mcR2(middle + profit);
    }
    document.getElementById('mcBeforeProfit').value = any ? mcInr(middle) : '';
    document.getElementById('mcSelling').value = any ? mcInr(selling) : '';
  }
}

function mcAddLine(l, extra) {
  document.getElementById('mcLines').insertAdjacentHTML('beforeend', mcLineHtml(l || { component: 'Other' }, extra));
  mcRecalc();
}

function mcShowPhoto(url, localPreview) {
  const img = document.getElementById('mcPhotoImg');
  const src = localPreview || mcThumb(url);
  img.style.display = src ? '' : 'none';
  if (src) img.src = src; else img.removeAttribute('src');
  document.getElementById('mcImage').value = url || '';
  document.getElementById('mcPhotoFile').value = '';
  const view = document.getElementById('mcPhotoView');
  view.style.display = url ? '' : 'none';
  if (url) view.href = url;
  document.getElementById('mcPhotoClear').style.display = url ? '' : 'none';
  document.getElementById('mcPhotoBtn').textContent = url ? 'Replace photo' : 'Upload photo';
  document.getElementById('mcPhotoNote').textContent = url ? 'Photo attached' : 'No photo yet';
}

// The photo is shrunk in the browser (as sample photos are), then stored in Drive.
async function mcPhotoPicked(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const err = document.getElementById('mcErr');
  if (!/^image\//i.test(file.type || '')) { err.textContent = 'That file is not an image.'; err.style.display = 'block'; input.value = ''; return; }
  const btn = document.getElementById('mcPhotoBtn');
  btn.disabled = true;
  document.getElementById('mcPhotoNote').textContent = 'Uploading…';
  try {
    const { blob, preview } = await sampleShrink(file);
    const fd = new FormData();
    fd.append('file', blob, (file.name || 'product').replace(/\.[^.]+$/, '') + '.jpg');
    const headers = {};
    const token = localStorage.getItem('authToken');
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const up = await fetch('/api/mulmul-costs/image?brand=' + MC_BRAND, { method: 'POST', credentials: 'include', headers, body: fd });
    let j = {};
    try { j = await up.json(); } catch (_) { /* non-JSON error page */ }
    if (!up.ok || j.error || !j.url) throw new Error(j.error || 'Upload failed (' + up.status + ').');
    mcShowPhoto(j.url, preview);
  } catch (e) {
    err.textContent = 'Photo not uploaded — ' + e.message;
    err.style.display = 'block';
    mcShowPhoto(document.getElementById('mcImage').value);
  } finally { btn.disabled = false; }
}

// id: edit that product. copy: start a new one from it, SKU left empty.
// Only the latest call fills the form, and the lines are cleared only once its
// product has arrived: a row clicked twice used to clear, then fill the lines
// twice over, and saving that wrote every line two times.
let _mcOpenSeq = 0;
async function mcOpen(id, copy) {
  const seq = ++_mcOpenSeq;
  let p = null;
  if (id) {
    p = await api('/api/mulmul-costs/' + id);
    if (seq !== _mcOpenSeq) return;
    if (p.error) return showToast('⚠️ ' + p.error, 'error');
  }
  document.getElementById('mcErr').style.display = 'none';
  document.getElementById('mcLines').innerHTML = '';
  document.getElementById('mcMeta').textContent = '';
  const bun = mcBunai();
  const ven = mcVendor();
  const summary = bun || ven;
  const brand = bun ? 'Bunai' : ven ? 'Vendor' : 'Mulmul';
  // Bunai's sheet (and Vendor's, laid out the same way): Particular / Fabric /
  // Quantity / Rate / Amount, no UOM, vendor or notes; and a selling price
  // under the total.
  document.getElementById('mcModal').classList.toggle('mc-bunai', summary);
  document.getElementById('mcThComp').textContent = summary ? 'Particular' : 'Cost component';
  document.getElementById('mcThMat').textContent = summary ? 'Fabric' : 'Material / particular';
  document.getElementById('mcTotalLabel').colSpan = summary ? 4 : 5;
  document.getElementById('mcTotalLabel').textContent = summary ? 'Total' : 'Internal costing';
  document.getElementById('mcTotalTail').colSpan = summary ? 1 : 3;
  document.getElementById('mcHint').textContent = summary
    ? 'Amount is Quantity × Rate. Use + beside a particular to add another line of it; lines left empty are not saved.'
    : 'One line per cost component. Amount is Quantity × Rate; lines left empty are not saved.';
  document.getElementById('mcBunSum').style.display = summary ? '' : 'none';
  document.getElementById('mcMulSum').style.display = summary ? 'none' : 'grid';
  // Vendor works the sheet the other way round - profit first, then overhead
  // on top of that - so the Profit and Overhead boxes swap places, and the
  // running-subtotal field between them is relabelled to match.
  document.getElementById('mcBeforeProfitLabel').textContent = ven ? 'Total before overhead (₹)' : 'Total before profit (₹)';
  document.getElementById('mcBeforeProfitNote').textContent = ven
    ? 'Total + profit. The overhead is worked on this.'
    : 'Total + overhead. The profit is worked on this.';
  {
    const og = document.getElementById('mcOverheadGroup'), mg = document.getElementById('mcBeforeProfitGroup'),
          pg = document.getElementById('mcProfitGroup'), anchor = document.getElementById('mcSelling').closest('.form-group');
    (ven ? [pg, mg, og] : [og, mg, pg]).forEach(el => anchor.parentElement.insertBefore(el, anchor));
  }
  document.getElementById('mcTitle').textContent = !p ? 'Add ' + brand + ' product cost' : copy ? 'New product, copied from ' + p.sku : p.sku + ' · ' + brand + ' product cost';
  document.getElementById('mcSku').placeholder = bun ? 'e.g. BUNA-2972' : ven ? 'e.g. VEN-1001' : 'e.g. MUL-1001';
  document.getElementById('mcVendorCost').value = p && p.vendor_cost != null ? p.vendor_cost : '';
  document.getElementById('mcFinalCost').value = p && p.final_cost != null ? p.final_cost : '';
  document.getElementById('mcOverhead').value = p && p.overhead != null ? p.overhead : '';
  // A new product starts in rupees; a saved one keeps what it was saved in.
  document.getElementById('mcOverheadType').value = (p && p.overhead_type) || 'amt';
  document.getElementById('mcProfit').value = p && p.profit != null ? p.profit : '';
  document.getElementById('mcProfitType').value = (p && p.profit_type) || 'pct';
  mcShowPhoto(p && !copy ? p.image_url : '');
  document.getElementById('mcEditId').value = p && !copy ? p.id : '';
  document.getElementById('mcSku').value = p && !copy ? p.sku : '';
  document.getElementById('mcCategory').value = p ? (p.category || '') : '';
  // The fixed lines always show, filled from the saved product where it has
  // them - Bunai with every line it has under each - then its Other lines,
  // or one empty Other line to start with.
  const saved = p ? p.lines.slice() : [];
  mcFixed().forEach(c => {
    const mine = saved.filter(l => l.component === c);
    if (!summary) mine.splice(1);
    mine.forEach(l => saved.splice(saved.indexOf(l), 1));
    (mine.length ? mine : [{ component: c }]).forEach((l, k) => mcAddLine(l, k > 0));
  });
  // Whatever is left is Other lines, kept under the names they were saved with.
  const rest = saved;
  (rest.length ? rest : [{ component: 'Other' }]).forEach(l => mcAddLine(l));
  if (p && !copy) document.getElementById('mcMeta').innerHTML = (p.updated ? 'Last updated ' + dtEscape(p.updated) + (p.updated_by_name ? ' by ' + dtEscape(p.updated_by_name) : '') + ' · ' : '')
    + '<a href="#" onclick="showHistory(\'/api/mulmul-costs/' + p.id + '/history\',\'' + dtEscape(p.sku).replace(/'/g, '') + '\');return false" style="color:var(--brand-deep)">See history</a>';
  // A saved Bunai or Vendor product can be downloaded as it was last saved.
  const dl = document.getElementById('mcDlBtn');
  const canDl = !!(p && !copy && mcHasSummary());
  dl.style.display = canDl ? '' : 'none';
  dl.onclick = canDl ? () => mcDownload(p.id, dl) : null;
  document.getElementById('mcModal').classList.add('open');
  document.getElementById(p && !copy ? 'mcCategory' : 'mcSku').focus();
}

async function mcSave(btn) {
  const err = document.getElementById('mcErr');
  err.style.display = 'none';
  const id = document.getElementById('mcEditId').value;
  const lines = [...document.querySelectorAll('#mcLines .mc-line')].map(tr => ({
    component: tr.querySelector('.mc-comp-name') ? (tr.querySelector('.mc-comp-name').value.trim() || 'Other')
                                                 : tr.querySelector('.mc-comp').value,
    material: tr.querySelector('.mc-mat').value.trim(),
    qty: tr.querySelector('.mc-qty').value.trim(),
    uom: tr.querySelector('.mc-uom').value,
    rate: tr.querySelector('.mc-rate').value.trim(),
    vendor: tr.querySelector('.mc-ven').value.trim(),
    notes: tr.querySelector('.mc-note').value.trim(),
  }));
  const v = (id) => document.getElementById(id).value.trim();
  const body = { brand: MC_BRAND, sku: v('mcSku'), category: v('mcCategory'),
    vendor_cost: v('mcVendorCost'), final_cost: v('mcFinalCost'), lines };
  if (mcHasSummary()) Object.assign(body, {
    overhead: v('mcOverhead'), overhead_type: v('mcOverheadType'), profit: v('mcProfit'), profit_type: v('mcProfitType'),
    image_url: v('mcImage'),
  });
  if (!body.sku) { err.textContent = 'SKU is required.'; err.style.display = 'block'; return; }
  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = id ? await api('/api/mulmul-costs/' + id, 'PUT', body) : await api('/api/mulmul-costs', 'POST', body);
    if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
    closeModal('mcModal');
    // A Bunai product's selling price also became its sample style's internal costing.
    showToast(r.sample ? '✅ Saved · ' + r.sample.style_id + ' internal costing set to ₹' + Number(r.sample.to).toLocaleString('en-IN') + ' in Sample Style MIS' : '✅ Saved');
    loadMulmulCosts();
  } finally { done(); }
}

// ── Bunai product cost: the form, downloaded as it looks ──
// The client wants the PDF to be the product's own page, same to same (26 Nov
// 2026): every particular in the sheet's order, empty ones too, then total,
// overhead, total before profit, profit, internal price and the photo. So the
// page is laid out again from the saved product, off screen, in the app's own
// styles, and photographed into an A4 PDF in the browser. The two libraries
// load only when someone downloads.
const MC_PDF_LIBS = [
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
];
let _mcPdfLibs = null;
function mcLoadPdfLibs() {
  if (!_mcPdfLibs) {
    _mcPdfLibs = Promise.all(MC_PDF_LIBS.map(src => new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok;
      s.onerror = () => no(new Error('could not load ' + src.split('/').pop()));
      document.head.appendChild(s);
    }))).catch(e => { _mcPdfLibs = null; throw e; });
  }
  return _mcPdfLibs;
}

// The lines in the order the form shows them: each of Bunai's particulars with
// every line it has (an empty one where it has none), then the Other lines.
function mcSheetRows(p) {
  const saved = (p.lines || []).slice();
  const out = [];
  MC_FIXED_BRAND.bunai.forEach(c => {
    const mine = saved.filter(l => l.component === c);
    mine.forEach(l => saved.splice(saved.indexOf(l), 1));
    (mine.length ? mine : [{ component: c }]).forEach(l => out.push(l));
  });
  (saved.length ? saved : [{ component: 'Other' }]).forEach(l => out.push(l));
  return out;
}

function mcSheetHtml(p, photo) {
  const e = dtEscape;
  const box = (v, o = {}) => '<div class="mcp-box' + (o.ro ? ' ro' : '') + '" style="' + (o.right ? 'text-align:right;' : '') + (o.css || '') + '">'
    + (v === '' || v == null ? '&nbsp;' : e(String(v))) + '</div>';
  const field = (label, inner, note) => '<div class="mcp-field"><div class="mcp-label">' + label + '</div>' + inner
    + (note ? '<div class="mcp-note">' + note + '</div>' : '') + '</div>';
  let total = 0, any = false;
  const rows = mcSheetRows(p).map(l => {
    const a = l.amount != null ? Number(l.amount) : (l.qty != null && l.rate != null ? mcR2(l.qty * l.rate) : null);
    if (a != null) { total += a; any = true; }
    return '<tr><td class="mcp-comp">' + e(l.component || 'Other') + '</td>'
      + '<td>' + box(l.material || '') + '</td>'
      + '<td>' + box(l.qty == null ? '' : l.qty, { right: 1 }) + '</td>'
      + '<td>' + box(l.rate == null ? '' : l.rate, { right: 1 }) + '</td>'
      + '<td class="mcp-amt">' + mcInr(a) + '</td></tr>';
  }).join('');
  total = mcR2(total);
  const ven = p.brand === 'vendor';
  // Overhead on the total, profit on the total with its overhead - as Bunai's
  // form works it. Vendor's is the same sheet the other way round: profit
  // first, then overhead on top of that.
  const part = (v, t, base) => (v == null ? 0 : mcR2(t === 'pct' ? base * v / 100 : v));
  const sign = (t) => (t === 'amt' ? '₹' : '%');
  const withType = (v, t, amt) => '<div style="display:flex;gap:6px">' + box(v == null ? '' : v, { css: 'flex:1' })
    + box(sign(t), { css: 'width:60px;text-align:center' }) + '</div>'
    + (v != null && t === 'pct' ? '<div class="mcp-note">= ' + mcInr(amt) + '</div>' : '');
  let middle, selling;
  if (ven) {
    const profit = part(p.profit, p.profit_type, total);
    middle = mcR2(total + profit);
    selling = mcR2(middle + part(p.overhead, p.overhead_type, middle));
  } else {
    const overhead = part(p.overhead, p.overhead_type, total);
    middle = mcR2(total + overhead);
    selling = mcR2(middle + part(p.profit, p.profit_type, middle));
  }
  // The field positions stay put either way (Overhead box, then Profit box) -
  // only the figures and the running-subtotal's label change - so the sheet
  // reads the same as the on-screen form, which does not swap box positions.
  const overheadField = field('Overhead', withType(p.overhead, p.overhead_type,
    ven ? part(p.overhead, p.overhead_type, middle) : part(p.overhead, p.overhead_type, total)));
  const profitField = field('Profit', withType(p.profit, p.profit_type,
    ven ? part(p.profit, p.profit_type, total) : part(p.profit, p.profit_type, middle)));
  return '<div class="mcp">'
    + '<div class="mcp-title">' + e(p.sku) + ' · ' + (ven ? 'Vendor' : 'Bunai') + ' product cost</div>'
    + '<div class="mcp-grid2">' + field('SKU', box(p.sku)) + field('Category', box(p.category || '')) + '</div>'
    + '<table class="mcp-table"><thead><tr><th style="width:190px">Particular</th><th>Fabric</th>'
    + '<th style="width:100px;text-align:right">Quantity</th><th style="width:110px;text-align:right">Rate (₹)</th>'
    + '<th style="width:120px;text-align:right">Amount (₹)</th></tr></thead><tbody>' + rows + '</tbody>'
    + '<tfoot><tr><td colspan="4" style="text-align:right;font-weight:700">Total</td><td class="mcp-amt" style="font-size:15px;font-weight:800">' + (any ? mcInr(total) : '—') + '</td></tr></tfoot></table>'
    + '<div class="mcp-grid3">'
    + field('Total (₹)', box(any ? mcInr(total) : '', { ro: 1, css: 'font-weight:700' }))
    + overheadField
    + field(ven ? 'Total before overhead (₹)' : 'Total before profit (₹)', box(any ? mcInr(middle) : '', { ro: 1, css: 'font-weight:700' }),
        ven ? 'Total + profit. The overhead is worked on this.' : 'Total + overhead. The profit is worked on this.')
    + profitField
    + field('Internal Price (₹)', box(any ? mcInr(selling) : '', { ro: 1, css: 'font-weight:800;color:var(--brand-deep)' }))
    + field('Image', photo ? '<img src="' + photo + '" alt="" style="max-width:100%;max-height:220px;border:1px solid var(--border);border-radius:8px;object-fit:contain"/>' : '<div class="mcp-note">No photo</div>')
    + '</div>'
    + (p.updated ? '<div class="mcp-note" style="margin-top:10px">Last updated ' + e(p.updated) + (p.updated_by_name ? ' by ' + e(p.updated_by_name) : '') + '</div>' : '')
    + '</div>';
}

// The product photo from this site (Drive's own address cannot be drawn into the PDF).
async function mcPhotoBlobUrl(id) {
  try {
    const token = localStorage.getItem('authToken');
    const r = await fetch('/api/mulmul-costs/' + id + '/photo', { credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {} });
    if (!r.ok) return '';
    return URL.createObjectURL(await r.blob());
  } catch (_) { return ''; }
}

async function mcDownload(id, btn) {
  const done = hrmBusy(btn, 'Preparing…');
  let host = null, photo = '';
  try {
    const [p] = await Promise.all([api('/api/mulmul-costs/' + id), mcLoadPdfLibs()]);
    if (p.error) return showToast('⚠️ ' + p.error, 'error');
    if (p.image_url) photo = await mcPhotoBlobUrl(id);
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-12000px;top:0;width:1100px;background:#fff';
    host.innerHTML = mcSheetHtml(p, photo);
    document.body.appendChild(host);
    await Promise.all([...host.querySelectorAll('img')].map(i => (i.decode ? i.decode().catch(() => {}) : null)));
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const sheet = host.firstElementChild;
    const scale = 2;
    const canvas = await window.html2canvas(sheet, { scale, backgroundColor: '#ffffff', logging: false });
    // A4 with an 8 mm edge; a page breaks between rows, never through one.
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const edge = 8, pageW = 210 - edge * 2, pageH = 297 - edge * 2;
    const pxPerMm = canvas.width / pageW, sliceMax = Math.floor(pageH * pxPerMm);
    const top0 = sheet.getBoundingClientRect().top;
    const breaks = [...sheet.querySelectorAll('tr, .mcp-grid3, .mcp-field')]
      .map(el => Math.round((el.getBoundingClientRect().top - top0) * scale)).filter(v => v > 0).sort((a, b) => a - b);
    for (let y = 0, n = 0; y < canvas.height; n++) {
      let end = Math.min(y + sliceMax, canvas.height);
      if (end < canvas.height) {
        const fit = breaks.filter(b => b > y + sliceMax * 0.5 && b <= end);
        if (fit.length) end = fit[fit.length - 1];
      }
      const part = document.createElement('canvas');
      part.width = canvas.width; part.height = end - y;
      part.getContext('2d').drawImage(canvas, 0, y, canvas.width, end - y, 0, 0, canvas.width, end - y);
      if (n) pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', edge, edge, pageW, (end - y) / pxPerMm);
      y = end;
    }
    pdf.save((String(p.sku || 'Product').replace(/[^\w \-.]/g, '').trim() || 'Product') + ' - Cost Sheet.pdf');
  } catch (err) {
    showToast('⚠️ Could not make the cost sheet: ' + (err.message || err), 'error');
  } finally {
    if (host) host.remove();
    if (photo) URL.revokeObjectURL(photo);
    done();
  }
}

async function mcDelete(id) {
  const r0 = MC.rows.find(r => r.id === id);
  if (!await uiConfirm('Delete the cost of ' + (r0 ? r0.sku : 'this product') + '? This cannot be undone.')) return;
  const r = await api('/api/mulmul-costs/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  showToast('✅ Deleted');
  loadMulmulCosts();
}

// ══════════════════════════════════════════════════════
// CONTENT CALENDAR
// The brand's content plan, kept in the app: a month at a time, a row a day,
// a column a channel. Click a cell to write or change its plan; tick an item
// when it has gone out. Today's plan sits on top; in the month below, today's
// row is shaded, ticked items are green and past unticked ones red.
// ══════════════════════════════════════════════════════
let CC = null, _ccMonth = '', _ccScrolled = '', _ccCell = null;
// One calendar per brand, picked from the tabs; the month from the dropdown.
const CC_BRANDS = [['bunai', 'Bunai'], ['aaheli', 'Aaheli'], ['mulmul', 'Mulmul']];
let _ccBrand = 'bunai';
const ccBrandName = () => (CC_BRANDS.find(b => b[0] === _ccBrand) || CC_BRANDS[0])[1];
const CC_NO_COPY = ['influencer', 'special-insta-creative'];   // change every month

const ccMonthName = (ym) => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Text from the plan, with any link in it made clickable.
function ccText(t) {
  return dtEscape(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener" onclick="event.stopPropagation()">link ↗</a>');
}

async function loadContentCal() {
  const grid = document.getElementById('ccGrid');
  if (!grid) return;
  const note = document.getElementById('ccNote');
  note.textContent = 'Loading…';
  document.getElementById('ccTabs').innerHTML = CC_BRANDS.map(([k, label]) =>
    '<div class="lv-tab' + (k === _ccBrand ? ' active' : '') + '" onclick="ccPickBrand(\'' + k + '\')">' + label + '</div>').join('');
  const brand = _ccBrand;
  const d = await api('/api/content-calendar?brand=' + brand + (_ccMonth ? '&month=' + encodeURIComponent(_ccMonth) : ''));
  if (brand !== _ccBrand) return;               // another brand was picked meanwhile
  if (d.error) { note.textContent = ''; grid.innerHTML = '<tr><td class="empty">' + dtEscape(d.error) + '</td></tr>'; return; }
  CC = d; _ccMonth = d.month || '';
  const sel = document.getElementById('ccMonthSel');
  sel.innerHTML = d.months.slice().reverse().map(m =>
    '<option value="' + m + '"' + (m === d.month ? ' selected' : '') + '>' + dtEscape(ccMonthName(m)) + '</option>').join('');
  sel.style.display = d.months.length ? '' : 'none';
  document.getElementById('ccDeleteMonth').style.display = d.month ? '' : 'none';
  document.getElementById('ccBulkBtn').style.display = d.month ? '' : 'none';
  if (!d.month) {
    note.textContent = '';
    document.getElementById('ccToday').innerHTML = '';
    grid.innerHTML = '<tr><td class="empty">No months yet for ' + ccBrandName() + ' — use <b>+ New month</b>.</td></tr>';
    return;
  }
  ccDraw();
}

function ccPick(m) { _ccMonth = m; loadContentCal(); }
function ccPickBrand(b) {
  if (b === _ccBrand) return;
  _ccBrand = b; _ccMonth = ''; _ccScrolled = '';
  loadContentCal();
}

function ccDraw() {
  const d = CC; if (!d || !d.month) return;
  const label = Object.fromEntries(d.channels.map(c => [c.key, c.label]));
  const all = d.days.flatMap(x => x.items.map(i => ({ ...i, date: x.date })));
  // Counted only from the day ticking began; before it nothing was ever ticked.
  const from = d.trackFrom || d.today;
  const due = all.filter(i => i.date >= from && i.date <= d.today);
  const doneN = due.filter(i => i.done).length;
  const missed = due.filter(i => !i.done && i.date < d.today).length;
  document.getElementById('ccNote').textContent =
    (due.length ? doneN + ' of ' + due.length + ' items done so far' + (missed ? ' · ' + missed + ' missed' : '') + ' · ' : '')
    + all.length + ' planned in ' + ccBrandName() + ', ' + ccMonthName(d.month);

  // Today's plan, as a checklist.
  const t = d.days.find(x => x.date === d.today);
  const todayBox = document.getElementById('ccToday');
  if (t) {
    todayBox.innerHTML = '<div style="background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px">'
      + '<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--brand-deep);margin-bottom:8px">Today · '
      + dtEscape(t.day) + ', ' + dtEscape(new Date(t.date + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })) + '</div>'
      + (t.items.length ? '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px 18px">'
        + t.items.map(i => '<label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:400;margin:0">'
          + '<input type="checkbox" ' + (i.done ? 'checked ' : '') + 'onchange="ccTick(\'' + t.date + '\',\'' + i.channel + '\',this.checked)" style="width:16px;height:16px;accent-color:var(--brand-deep);margin-top:2px;flex:none"/>'
          + '<span><b>' + dtEscape(label[i.channel] || i.channel) + '</b> — <span class="cc-text">' + ccText(i.text) + '</span>'
          + (i.done ? '<span style="display:block;font-size:11px;color:#15803d">✓ ' + dtEscape(i.done.by) + ', ' + dtEscape(i.done.at) + '</span>' : '')
          + '</span></label>').join('') + '</div>'
        : '<div style="font-size:13px;color:var(--faint)">Nothing planned for today.</div>')
      + '</div>';
  } else todayBox.innerHTML = '';

  // The month. Every cell can be clicked to write its plan.
  const head = '<thead><tr><th class="cc-date">Date</th>' + d.channels.map(c => '<th>' + dtEscape(c.label) + '</th>').join('') + '</tr></thead>';
  const body = d.days.map(x => {
    const by = Object.fromEntries(x.items.map(i => [i.channel, i]));
    return '<tr class="' + (x.date === d.today ? 'cc-today' : '') + '"><td class="cc-date">'
      + dtEscape(new Date(x.date + 'T00:00:00Z').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }))
      + '<div style="font-size:11px;font-weight:400;color:var(--muted-foreground)">' + dtEscape(x.day) + '</div></td>'
      + d.channels.map(c => {
        const i = by[c.key];
        const open = ' onclick="ccEdit(\'' + x.date + '\',\'' + c.key + '\')"';
        if (!i) return '<td class="cc-edit"' + open + '><span class="cc-add">+ add</span></td>';
        const cls = i.done ? 'cc-done' : (x.date < d.today && x.date >= from ? 'cc-missed' : '');
        return '<td class="cc-edit ' + cls + '"' + open + '><div class="cc-cell"><input type="checkbox" ' + (i.done ? 'checked ' : '')
          + 'title="' + (i.done ? dtEscape('Done by ' + i.done.by + ', ' + i.done.at) : 'Mark as done') + '" '
          + 'onclick="event.stopPropagation()" onchange="ccTick(\'' + x.date + '\',\'' + c.key + '\',this.checked)"/>'
          + '<span class="cc-text">' + ccText(i.text) + '</span></div></td>';
      }).join('') + '</tr>';
  }).join('');
  document.getElementById('ccGrid').innerHTML = head + '<tbody>' + body + '</tbody>';
  // Another month opens at its top, not where the last one was left.
  const row = document.querySelector('#ccGrid tr.cc-today');
  if (_ccScrolled !== d.month) {
    _ccScrolled = d.month;
    const box = document.getElementById('ccGrid').parentElement;
    box.scrollTop = row ? Math.max(0, row.offsetTop - 60) : 0;
  }
}

async function ccTick(date, channel, done) {
  const day = CC && CC.days.find(x => x.date === date);
  const item = day && day.items.find(i => i.channel === channel);
  const r = await api('/api/content-calendar/done', 'POST', { brand: _ccBrand, date, channel, done, text: item ? item.text : '' });
  if (r.error) showToast('⚠️ ' + r.error, 'error');
  loadContentCal();
}

// ── one cell ──────────────────────────────────────────
function ccEdit(date, channel) {
  const day = CC.days.find(x => x.date === date);
  const item = day && day.items.find(i => i.channel === channel);
  const ch = CC.channels.find(c => c.key === channel);
  _ccCell = { date, channel };
  document.getElementById('ccCellTitle').textContent = ch ? ch.label : channel;
  document.getElementById('ccCellSub').textContent = day.day + ', '
    + new Date(date + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    + (item && item.done ? ' · ticked by ' + item.done.by : '');
  document.getElementById('ccCellText').value = item ? item.text : '';
  document.getElementById('ccCellErr').style.display = 'none';
  document.getElementById('ccCellModal').classList.add('open');
  document.getElementById('ccCellText').focus();
}

async function ccCellSave(btn) {
  const err = document.getElementById('ccCellErr');
  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = await api('/api/content-calendar/item', 'PUT',
      { ..._ccCell, brand: _ccBrand, text: document.getElementById('ccCellText').value });
    if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
    closeModal('ccCellModal');
    // Shown at once; the reload that follows takes a second or two.
    const text = document.getElementById('ccCellText').value.replace(/\r\n/g, '\n').trim();
    const day = CC.days.find(x => x.date === _ccCell.date);
    if (day) {
      day.items = day.items.filter(i => i.channel !== _ccCell.channel);
      if (text) day.items.push({ channel: _ccCell.channel, text, done: null });
      ccDraw();
    }
    loadContentCal();
  } finally { done(); }
}

// ── many cells at once ────────────────────────────────
let _ccBulkDates = new Set();
const CC_WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function ccBulkOpen() {
  if (!CC || !CC.month) return;
  _ccBulkDates = new Set();
  document.getElementById('ccBulkTitle').textContent = 'Bulk edit — ' + ccBrandName() + ', ' + ccMonthName(CC.month);
  document.getElementById('ccBulkChannels').innerHTML = CC.channels.map(c =>
    '<label style="display:flex;gap:6px;align-items:center;font-size:13px;font-weight:400;text-transform:none;letter-spacing:0;margin:0;cursor:pointer">'
    + '<input type="checkbox" class="cc-bulk-ch" value="' + c.key + '" style="width:15px;height:15px;accent-color:var(--brand-deep)"/>' + dtEscape(c.label) + '</label>').join('');
  document.getElementById('ccBulkQuick').innerHTML =
    '<span class="cc-chip" onclick="ccBulkQuick(\'all\')">Every day</span>'
    + '<span class="cc-chip" onclick="ccBulkQuick(\'none\')">None</span>'
    + [1, 2, 3, 4, 5, 6, 0].map(w => '<span class="cc-chip" onclick="ccBulkQuick(' + w + ')">All ' + CC_WD[w] + '</span>').join('');
  document.querySelector('input[name=ccBulkAction][value=add]').checked = true;
  document.getElementById('ccBulkText').value = '';
  document.getElementById('ccBulkErr').style.display = 'none';
  ccBulkActionChanged();
  ccBulkDraw();
  document.getElementById('ccBulkModal').classList.add('open');
}

function ccBulkActionChanged() {
  const a = document.querySelector('input[name=ccBulkAction]:checked').value;
  document.getElementById('ccBulkTextWrap').style.display = a === 'clear' ? 'none' : '';
  document.getElementById('ccBulkHint').textContent = {
    add: 'Adds the text as a new line under whatever is already planned. A day that already has that line is left as it is.',
    set: 'Replaces whatever is planned with this text.',
    clear: 'Removes the plan for those channels on those dates.',
  }[a];
}

// A month laid out by week, Monday first; click a date to pick or unpick it.
function ccBulkDraw() {
  const days = CC.days.map(x => x.date);
  const lead = (new Date(days[0] + 'T00:00:00Z').getUTCDay() + 6) % 7;
  document.getElementById('ccBulkDates').innerHTML =
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(w => '<div class="cc-day head">' + w + '</div>').join('')
    + '<div></div>'.repeat(lead)
    + days.map(d => '<div class="cc-day' + (_ccBulkDates.has(d) ? ' on' : '') + '" onclick="ccBulkToggle(\'' + d + '\')">' + Number(d.slice(8)) + '</div>').join('');
  document.getElementById('ccBulkCount').textContent = _ccBulkDates.size ? _ccBulkDates.size + ' date' + (_ccBulkDates.size === 1 ? '' : 's') + ' chosen' : 'No dates chosen';
}

function ccBulkToggle(d) { _ccBulkDates.has(d) ? _ccBulkDates.delete(d) : _ccBulkDates.add(d); ccBulkDraw(); }

function ccBulkQuick(w) {
  const days = CC.days.map(x => x.date);
  if (w === 'all') days.forEach(d => _ccBulkDates.add(d));
  else if (w === 'none') _ccBulkDates.clear();
  else {
    const those = days.filter(d => new Date(d + 'T00:00:00Z').getUTCDay() === w);
    // A second click on the same weekday takes it off again.
    const allOn = those.every(d => _ccBulkDates.has(d));
    those.forEach(d => (allOn ? _ccBulkDates.delete(d) : _ccBulkDates.add(d)));
  }
  ccBulkDraw();
}

async function ccBulkApply(btn) {
  const err = document.getElementById('ccBulkErr');
  err.style.display = 'none';
  const action = document.querySelector('input[name=ccBulkAction]:checked').value;
  const channels = [...document.querySelectorAll('.cc-bulk-ch:checked')].map(x => x.value);
  const dates = [..._ccBulkDates].sort();
  const text = document.getElementById('ccBulkText').value;
  const fail = (m) => { err.textContent = m; err.style.display = 'block'; };
  if (!channels.length) return fail('Choose at least one channel.');
  if (!dates.length) return fail('Choose at least one date.');
  if (action !== 'clear' && !text.trim()) return fail('Write what to put in.');
  if (action === 'clear' && !await uiConfirm('Clear ' + channels.length + ' channel' + (channels.length === 1 ? '' : 's') + ' on ' + dates.length + ' date' + (dates.length === 1 ? '' : 's') + '?')) return;
  const done = hrmBusy(btn, 'Applying…');
  try {
    const r = await api('/api/content-calendar/bulk', 'PUT', { brand: _ccBrand, month: CC.month, action, channels, dates, text });
    if (r.error) return fail(r.error);
    closeModal('ccBulkModal');
    showToast('✅ ' + r.changed + ' cell' + (r.changed === 1 ? '' : 's') + ' updated');
    loadContentCal();
  } finally { done(); }
}

// ── a new month ───────────────────────────────────────
function ccNewMonth() {
  const months = (CC && CC.months) || [];
  // The month after the latest one there is, or this month.
  const last = months[months.length - 1];
  let next = (CC && CC.today ? CC.today : new Date().toISOString()).slice(0, 7);
  if (last) {
    const [y, m] = last.split('-').map(Number);
    next = m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0');
  }
  document.getElementById('ccMonthPick').value = next;
  document.getElementById('ccMonthFrom').innerHTML = '<option value="">Blank — nothing planned yet</option>'
    + months.slice().reverse().map(m => '<option value="' + m + '">Copy the pattern of ' + dtEscape(ccMonthName(m)) + '</option>').join('');
  if (last) document.getElementById('ccMonthFrom').value = last;
  document.getElementById('ccMonthChannelList').innerHTML = ((CC && CC.channels) || []).map(c =>
    '<label style="display:flex;gap:8px;align-items:center;font-size:13px;font-weight:400;text-transform:none;letter-spacing:0;margin:0;cursor:pointer">'
    + '<input type="checkbox" class="cc-copy-ch" value="' + c.key + '" ' + (CC_NO_COPY.includes(c.key) ? '' : 'checked ')
    + 'style="width:15px;height:15px;accent-color:var(--brand-deep)"/>' + dtEscape(c.label) + '</label>').join('');
  ccMonthFromChanged();
  document.querySelector('#ccMonthModal h3').textContent = 'New month — ' + ccBrandName();
  document.getElementById('ccMonthErr').style.display = 'none';
  document.getElementById('ccMonthModal').classList.add('open');
}

function ccMonthFromChanged() {
  document.getElementById('ccMonthChannels').style.display = document.getElementById('ccMonthFrom').value ? '' : 'none';
}

async function ccMonthCreate(btn) {
  const err = document.getElementById('ccMonthErr');
  err.style.display = 'none';
  const month = document.getElementById('ccMonthPick').value;
  const copyFrom = document.getElementById('ccMonthFrom').value;
  const channels = [...document.querySelectorAll('.cc-copy-ch:checked')].map(x => x.value);
  if (!month) { err.textContent = 'Choose a month.'; err.style.display = 'block'; return; }
  const done = hrmBusy(btn, 'Creating…');
  try {
    const r = await api('/api/content-calendar/months', 'POST', { brand: _ccBrand, month, copyFrom: copyFrom || null, channels });
    if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
    closeModal('ccMonthModal');
    showToast('✅ ' + ccBrandName() + ' ' + ccMonthName(month) + ' created' + (copyFrom ? ' — ' + r.copied + ' items copied' : ''));
    _ccMonth = month;
    loadContentCal();
  } finally { done(); }
}

async function ccDeleteMonth() {
  if (!CC || !CC.month) return;
  const name = ccBrandName() + ' ' + ccMonthName(CC.month);
  if (!await uiConfirm('Delete ' + name + '? Everything planned and ticked in it goes. This cannot be undone.')) return;
  const r = await api('/api/content-calendar/months/' + CC.month + '?brand=' + _ccBrand, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  showToast('✅ ' + name + ' deleted');
  _ccMonth = '';
  loadContentCal();
}

// One colour per stage, in the order a style moves through them.
const SAMPLE_STATUS_STYLE = {
  'Production Pending': 'background:#fef3c7;color:#92400e',
  'In Production': 'background:#dcfce7;color:#166534',
  'Handover Pending': 'background:#ede9fe;color:#5b21b6',
  'On Hold': 'background:#fee2e2;color:#991b1b',
  'Live': 'background:#dbeafe;color:#1d4ed8',
};

async function loadSamples() {
  const body = document.getElementById('sampleBody');
  if (!body) return;
  const q = (document.getElementById('sampleSearch').value || '').trim();
  const status = document.getElementById('sampleFilter').value;

  let d;
  try {
    d = await api('/api/samples?q=' + encodeURIComponent(q) + '&status=' + encodeURIComponent(status));
  } catch (e) {
    body.innerHTML = '<tr><td colspan="17" class="empty">Could not load styles — '
      + dtEscape(e.message || 'error') + '</td></tr>';
    return;
  }
  _sampleAll = d.rows || [];
  _sampleVendors = d.vendors || [];

  const tabs = document.getElementById('sampleTabs');
  if (tabs) {
    const cur = document.getElementById('sampleFilter').value;
    const num = v => Number(v || 0).toLocaleString('en-IN');
    const tab = (key, label, count) =>
      '<div class="lv-tab' + (cur === key ? ' active' : '') + '"'
      + ' onclick="samplePick(\'' + key + '\')">' + label
      + '<span class="lv-tab-badge">' + num(count) + '</span></div>';
    tabs.innerHTML = tab('', 'All styles', d.counts.all)
      + (d.statuses || []).map(s => tab(s, s, (d.counts.byStatus || {})[s])).join('');
  }

  sampleRender();
}

// ── Column filters, as in SCOT: a ▾ on every heading ──
// The page has every style already (a few hundred), so the filters and sort
// work on those rows in the browser, on top of the status tab and the search.
// [key, label, type, right-aligned]; type is text (contains, or picked values),
// money (between) or list (picked values).
const SAMPLE_COLS = [
  ['style_id', 'Style ID', 'text'], ['vendor_name', 'Vendor name', 'text'], ['vendor_company', 'Vendor company', 'text'], ['kurta_fabric', 'Kurta', 'text'], ['pant_fabric', 'Pant', 'text'],
  ['dupatta_fabric', 'Dupatta', 'text'], ['has_lining', 'Lining', 'list'], ['status', 'Status', 'list'],
  ['costing_us', 'Internal', 'money', 1], ['costing_vendor', 'Vendor', 'money', 1], ['final_costing', 'Final', 'money', 1],
  ['repeat_status', 'Repeat', 'list'],
  ['price_website', 'Website', 'money', 1], ['price_myntra', 'Myntra', 'money', 1], ['price_wholesale', 'Wholesale', 'money', 1],
  ['updated_by_name', 'Last edited', 'text'],
];
// ── Paging a list that is already on the page: 100 rows at a time, Previous / Next above and below ──
// The page goes back to the first whenever the search, a filter or the sort changes (its "sig").
const PG_SIZE = 100, _pg = {};
function pgSlice(key, all, sig) {
  const s = _pg[key] || (_pg[key] = { page: 0, sig: null });
  if (s.sig !== sig) { s.sig = sig; s.page = 0; }
  const last = Math.max(0, Math.ceil(all.length / PG_SIZE) - 1);
  if (s.page > last) s.page = last;
  return { rows: all.slice(s.page * PG_SIZE, (s.page + 1) * PG_SIZE), page: s.page, last, total: all.length };
}
function pgGo(key, page, redraw) { _pg[key].page = Math.max(0, page); window[redraw](); const el = document.getElementById(key + 'PagerTop'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
function pgHtml(key, m, redraw) {
  if (m.total <= PG_SIZE) return '';
  const btn = (label, page, on) => '<button class="btn btn-sm btn-outline"' + (on ? ' onclick="pgGo(\'' + key + '\',' + page + ',\'' + redraw + '\')"' : ' disabled style="opacity:.45"') + '>' + label + '</button>';
  const from = m.page * PG_SIZE + 1, to = Math.min(m.total, (m.page + 1) * PG_SIZE);
  return btn('‹ Previous', m.page - 1, m.page > 0) + '<span style="margin:0 12px">' + from + '–' + to + ' of ' + m.total + ' · page ' + (m.page + 1) + ' of ' + (m.last + 1) + '</span>' + btn('Next ›', m.page + 1, m.page < m.last);
}
function pgDraw(key, m, redraw, bodyId, cols) {
  const top = document.getElementById(key + 'PagerTop');
  if (top) top.innerHTML = pgHtml(key, m, redraw);
  const bar = pgHtml(key, m, redraw);
  return bar ? '<tr><td colspan="' + cols + '" style="text-align:center;padding:12px;font-size:12.5px;color:var(--muted-foreground)">' + bar + '</td></tr>' : '';
}

let _sampleAll = [];
let _sampleVendors = [];
let SAMPLE_F = {}, SAMPLE_SORT = '', SAMPLE_POP = null;
const sampleCellText = (r, k) => String(r[k] == null ? '' : r[k]).trim();
const sampleColOn = (k) => SAMPLE_F[k] !== undefined;

function sampleHeadHtml() {
  return SAMPLE_COLS.map(([key, label, , right]) => {
    const on = sampleColOn(key);
    const arrow = SAMPLE_SORT === key ? ' ↑' : SAMPLE_SORT === '-' + key ? ' ↓' : '';
    return '<th style="white-space:nowrap' + (right ? ';text-align:right' : '') + '">' + label + arrow
      + ' <button type="button" onclick="sampleFilterOpen(event,\'' + key + '\')" title="Filter / sort"'
      + ' style="border:1px solid ' + (on ? 'var(--brand-deep)' : 'transparent') + ';background:' + (on ? 'var(--brand-deep)' : 'transparent')
      + ';color:' + (on ? '#fff' : 'var(--muted-foreground)') + ';border-radius:5px;padding:0 4px;font-size:10px;cursor:pointer;line-height:16px">▾</button></th>';
  }).join('') + '<th></th>';
}

function sampleMatches(r) {
  for (const [key, , type] of SAMPLE_COLS) {
    const f = SAMPLE_F[key];
    if (f === undefined) continue;
    if (type === 'money') {
      const v = r[key] == null || r[key] === '' ? null : Number(r[key]);
      if (v == null) return false;
      if (f.min != null && v < f.min) return false;
      if (f.max != null && v > f.max) return false;
    } else {
      const v = sampleCellText(r, key);
      if (f.text && !v.toLowerCase().includes(f.text.toLowerCase())) return false;
      if (f.values && !f.values.includes(v)) return false;
    }
  }
  return true;
}

function sampleRender() {
  const body = document.getElementById('sampleBody');
  const head = document.getElementById('sampleHead');
  if (head) head.innerHTML = sampleHeadHtml();
  _sampleRows = _sampleAll.filter(sampleMatches);
  if (SAMPLE_SORT) {
    const desc = SAMPLE_SORT[0] === '-', key = SAMPLE_SORT.replace(/^-/, '');
    const money = (SAMPLE_COLS.find(c => c[0] === key) || [])[2] === 'money';
    // Blanks always last, whichever way round.
    _sampleRows = _sampleRows.slice().sort((a, b) => {
      const x = money ? (a[key] == null ? null : Number(a[key])) : sampleCellText(a, key).toLowerCase() || null;
      const y = money ? (b[key] == null ? null : Number(b[key])) : sampleCellText(b, key).toLowerCase() || null;
      if (x == null || y == null) return (x == null) - (y == null);
      const c = money ? x - y : x.localeCompare(y, undefined, { numeric: true });
      return desc ? -c : c;
    });
  }
  const n = SAMPLE_COLS.filter(([k]) => sampleColOn(k)).length;
  const note = document.getElementById('sampleFilterNote');
  if (note) note.innerHTML = n || SAMPLE_SORT
    ? '<b style="color:var(--brand-deep)">' + (n ? n + ' filter' + (n === 1 ? '' : 's') + ' on · ' + _sampleRows.length + ' of ' + _sampleAll.length : 'Sorted') + '</b> · '
      + '<a href="#" onclick="sampleClearFilters();return false" style="color:var(--brand-deep)">Clear all</a>'
    : '';

  if (!_sampleRows.length) {
    const q = (document.getElementById('sampleSearch').value || '').trim();
    const status = document.getElementById('sampleFilter').value;
    body.innerHTML = '<tr><td colspan="17" class="empty">'
      + (q || status || n ? 'No styles match that.' : 'No sample styles yet — add the first one.')
      + '</td></tr>';
    return;
  }

  const pgm = pgSlice('sample', _sampleRows, [(document.getElementById('sampleSearch') || {}).value, (document.getElementById('sampleFilter') || {}).value, JSON.stringify(SAMPLE_F), SAMPLE_SORT].join('|'));
  body.innerHTML = pgm.rows.map(r => {
    const id = r.image_url
      ? '<a href="' + dtEscape(r.image_url) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()"'
        + ' title="Open the sample photo">' + dtEscape(r.style_id) + ' ↗</a>'
      : dtEscape(r.style_id);
    const lining = r.has_lining === 'Yes'
      ? 'Yes' + (r.lining_fabric ? ' · ' + dtEscape(r.lining_fabric) : '')
      : dtEscape(r.has_lining || '—');
    const repeat = r.repeat_status === 'Other'
      ? (r.repeat_note ? dtEscape(r.repeat_note) : 'Other')
      : dtEscape(r.repeat_status || '—');
    const badge = '<span class="status-badge" style="' + (SAMPLE_STATUS_STYLE[r.status] || '') + '">' + dtEscape(r.status || '—') + '</span>';
    const num = v => '<td style="text-align:right">' + sampleMoney(v) + '</td>';
    // The whole row opens the style; the photo link and buttons do their own thing.
    // The vendor opens on the Vendor Name page, for whoever may see that page.
    // The vendor's company opens the same details.
    const vendorLink = (text) => !text ? '—'
      : hasPage('vendors') && r.vendor_ref
        ? '<a href="' + pagePath('vendors') + '" onclick="event.stopPropagation();sampleOpenVendor(' + r.vendor_ref + ');return false"'
          + ' title="Open this vendor\'s details" style="color:var(--brand-deep);font-weight:600">' + dtEscape(text) + '</a>'
        : dtEscape(text);
    const vendor = vendorLink(r.vendor_name);
    const company = vendorLink(r.vendor_company);
    return '<tr onclick="sampleOpen(' + r.id + ')" style="cursor:pointer" title="Click to see this style">'
      + '<td style="font-weight:600;white-space:nowrap">' + id + '</td>'
      + '<td style="white-space:nowrap">' + vendor + '</td>'
      + '<td>' + company + '</td>'
      + '<td>' + dtEscape(r.kurta_fabric || '—') + '</td>'
      + '<td>' + dtEscape(r.pant_fabric || '—') + '</td>'
      + '<td>' + dtEscape(r.dupatta_fabric || '—') + '</td>'
      + '<td>' + lining + '</td>'
      + '<td>' + badge + '</td>'
      + num(r.costing_us) + num(r.costing_vendor) + num(r.final_costing)
      + '<td>' + repeat + '</td>'
      + num(r.price_website) + num(r.price_myntra) + num(r.price_wholesale)
      + '<td style="white-space:nowrap;font-size:12.5px" onclick="event.stopPropagation()">'
      + '<a href="#" onclick="sampleHistory(' + r.id + ');return false" title="See who changed what" style="color:var(--brand-deep)">'
      + (r.updated_by_name ? '<b>' + dtEscape(r.updated_by_name) + '</b>' : '<span style="color:var(--faint)">—</span>')
      + '<div style="font-size:11px;color:var(--muted-foreground)">' + dtEscape(r.updated || '') + '</div></a></td>'
      + '<td style="white-space:nowrap" onclick="event.stopPropagation()">'
      + '<button class="btn btn-sm" onclick="sampleOpen(' + r.id + ')">Edit</button> '
      + '<button class="btn btn-sm btn-outline" onclick="sampleDelete(' + r.id + ')">Delete</button>'
      + '</td></tr>';
  }).join('') + pgDraw('sample', pgm, 'sampleRender', 'sampleBody', 16);
}

// ══════════════════════════════════════════════════════
// ATTENDANCE - a month at a time: a row a day, a column a person, a status in
// each cell, and the month's summary counted from the cells underneath.
// ══════════════════════════════════════════════════════
let ATT = null, _attPop = null, _attPeopleDraft = [];
const ATT_COLOR = {
  'Present': ['#dcfce7', '#166534'], 'Leave (Full Day)': ['#fee2e2', '#991b1b'], 'Half Day': ['#fef3c7', '#92400e'],
  'WFH': ['#dbeafe', '#1d4ed8'], 'Holiday': ['#ede9fe', '#5b21b6'], 'Week off': ['#f1f5f9', '#475569'],
};
const attPill = (s) => { const [bg, fg] = ATT_COLOR[s] || ['#f1f5f9', '#334155']; return '<span class="att-pill" style="background:' + bg + ';color:' + fg + '">' + dtEscape(s) + '</span>'; };
const attMonthName = (ym) => new Date(ym + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

async function loadAttendance(month) {
  const body = document.getElementById('attBody');
  let d;
  try { d = await api('/api/attendance' + (month ? '?month=' + encodeURIComponent(month) : (ATT ? '?month=' + ATT.month : ''))); }
  catch (e) { d = { error: e.message || 'error' }; }
  if (d.error) { body.innerHTML = '<tr><td class="empty">Could not load — ' + dtEscape(d.error) + '</td></tr>'; return; }
  ATT = d;
  const sel = document.getElementById('attMonth');
  sel.innerHTML = d.months.map(m => '<option value="' + m + '"' + (m === d.month ? ' selected' : '') + '>' + attMonthName(m) + '</option>').join('');
  document.getElementById('attPeopleBtn').style.display = d.canEditPeople ? '' : 'none';
  document.getElementById('attLegend').innerHTML = d.statuses.map(attPill).join('')
    + '<span style="font-size:11.5px;color:var(--faint);margin-left:6px">Click a cell to mark it · click a date to mark the whole day</span>';
  attDraw();
}

function attStep(dir) {
  if (!ATT) return;
  const [y, m] = ATT.month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + dir, 1));
  loadAttendance(d.toISOString().slice(0, 7));
}

function attDraw() {
  const d = ATT, ppl = d.people;
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  document.getElementById('attHead').innerHTML = '<tr><th class="att-day">Day</th>'
    + ppl.map(p => '<th style="text-align:center">' + dtEscape(p.name) + (p.active ? '' : ' <span style="color:var(--faint)">(off)</span>') + '</th>').join('') + '</tr>';
  if (!ppl.length) {
    document.getElementById('attBody').innerHTML = '<tr><td class="empty">No one on the list yet' + (d.canEditPeople ? ' — add people with <b>People</b>.' : '.') + '</td></tr>';
    document.getElementById('attFoot').innerHTML = '';
    document.getElementById('attNote').textContent = '';
    return;
  }
  let rows = '', filled = 0;
  for (let i = 1; i <= d.days; i++) {
    const day = d.month + '-' + String(i).padStart(2, '0');
    const dt = new Date(day + 'T00:00:00');
    const wd = dt.toLocaleDateString('en-IN', { weekday: 'long' });
    rows += '<tr class="' + (day === today ? 'att-today ' : '') + (dt.getDay() === 0 ? 'att-sun' : '') + '">'
      + '<td class="att-day" style="cursor:pointer" title="Mark this whole day" onclick="attPopOpen(event,null,\'' + day + '\')">'
      + '<b>' + String(i).padStart(2, '0') + '</b> <span style="color:var(--faint)">' + wd + '</span></td>'
      + ppl.map(p => {
          const c = d.cells[p.id + '|' + day];
          if (c) filled++;
          return '<td class="att-cell" onclick="attPopOpen(event,' + p.id + ',\'' + day + '\')"'
            + (c ? ' title="' + dtEscape(c.status + ' · ' + (c.by || '') + ' · ' + c.at) + '"' : '') + '>'
            + (c ? attPill(c.status) : '<span style="color:var(--border)">·</span>') + '</td>';
        }).join('') + '</tr>';
  }
  document.getElementById('attBody').innerHTML = rows;
  // The summary the sheet keeps under each month, counted from the cells.
  const SUM = ['Present', 'Leave (Full Day)', 'WFH', 'Half Day'];
  const label = { 'Leave (Full Day)': 'Leave' };
  document.getElementById('attFoot').innerHTML = '<tr><th class="att-day" style="background:var(--muted)">Attendance summary</th>'
    + ppl.map(() => '<th style="background:var(--muted)"></th>').join('') + '</tr>'
    + SUM.map(s => '<tr><td class="att-day"><b>' + (label[s] || s) + '</b></td>' + ppl.map(p => {
        let n = 0;
        for (let i = 1; i <= d.days; i++) { const c = d.cells[p.id + '|' + d.month + '-' + String(i).padStart(2, '0')]; if (c && c.status === s) n++; }
        return '<td style="text-align:center;font-weight:700">' + n + '</td>';
      }).join('') + '</tr>').join('');
  document.getElementById('attNote').textContent = attMonthName(d.month) + ' · ' + ppl.length + ' people · ' + filled + ' of ' + (ppl.length * d.days) + ' marked';
}

// The status menu for one cell, or (person null) for the whole day.
function attPopOpen(ev, personId, day) {
  ev.stopPropagation();
  const pop = document.getElementById('attPop');
  const who = personId ? (ATT.people.find(p => p.id === personId) || {}).name : 'Everyone';
  _attPop = { personId, day };
  pop.innerHTML = '<div style="font-weight:700;padding:4px 8px 6px">' + dtEscape(who) + ' · ' + vbDate(day) + '</div>'
    + ATT.statuses.map(s => '<button type="button" class="att-opt" onclick="attSet(\'' + s.replace(/'/g, "\\'") + '\')">' + attPill(s) + '</button>').join('')
    + '<button type="button" class="att-opt" style="color:var(--faint)" onclick="attSet(\'\')">Clear</button>';
  const r = ev.currentTarget.getBoundingClientRect();
  pop.style.display = 'block';
  pop.style.top = Math.min(window.innerHeight - pop.offsetHeight - 10, r.bottom + 4) + 'px';
  pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.left)) + 'px';
}
function attPopClose() { document.getElementById('attPop').style.display = 'none'; _attPop = null; }
document.addEventListener('mousedown', (e) => {
  const pop = document.getElementById('attPop');
  if (_attPop && pop && !pop.contains(e.target)) attPopClose();
});
async function attSet(status) {
  const P = _attPop;
  attPopClose();
  if (!P) return;
  const r = P.personId
    ? await api('/api/attendance/mark', 'POST', { person_id: P.personId, day: P.day, status })
    : await api('/api/attendance/day', 'POST', { day: P.day, status });
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  loadAttendance(ATT.month);
}

// ── People (Admin) ──
function attPeopleOpen() {
  _attPeopleDraft = ATT.allPeople.map(p => ({ ...p }));
  attPeopleDraw();
  document.getElementById('attPeopleModal').classList.add('open');
}
function attPeopleDraw() {
  document.getElementById('attPeopleList').innerHTML = _attPeopleDraft.map((p, i) =>
    '<div style="display:flex;gap:6px;align-items:center;margin:5px 0">'
    + '<input type="text" value="' + dtEscape(p.name) + '" oninput="_attPeopleDraft[' + i + '].name=this.value" style="flex:1' + (p.active ? '' : ';opacity:.5') + '"/>'
    + '<button type="button" class="btn btn-sm btn-outline" onclick="attPersonMove(' + i + ',-1)"' + (i ? '' : ' disabled') + '>↑</button>'
    + '<button type="button" class="btn btn-sm btn-outline" onclick="attPersonMove(' + i + ',1)"' + (i < _attPeopleDraft.length - 1 ? '' : ' disabled') + '>↓</button>'
    + '<label style="display:flex;gap:4px;align-items:center;font-size:12px;text-transform:none;letter-spacing:0;font-weight:500;margin:0">'
    + '<input type="checkbox"' + (p.active ? ' checked' : '') + ' onchange="_attPeopleDraft[' + i + '].active=this.checked;attPeopleDraw()"/> on</label></div>').join('')
    || '<div style="color:var(--faint);font-size:13px">No one yet.</div>';
}
function attPersonMove(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= _attPeopleDraft.length) return;
  [_attPeopleDraft[i], _attPeopleDraft[j]] = [_attPeopleDraft[j], _attPeopleDraft[i]];
  attPeopleDraw();
}
async function attAddPerson() {
  const box = document.getElementById('attNewPerson');
  const name = box.value.trim();
  if (!name) return;
  const r = await api('/api/attendance/people', 'POST', { name });
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  box.value = '';
  _attPeopleDraft.push({ id: r.id, name, active: true });
  attPeopleDraw();
}
async function attPeopleSave(btn) {
  btn.disabled = true;
  const r = await api('/api/attendance/people', 'PUT', { people: _attPeopleDraft });
  btn.disabled = false;
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  closeModal('attPeopleModal');
  showToast('✅ Saved');
  loadAttendance(ATT.month);
}

// ══════════════════════════════════════════════════════
// HR - the HR team's employee sheet ("Bunai" tab), live: its headings, its
// rows, and "+ Add" writing a new row into the sheet with the same fields.
// ══════════════════════════════════════════════════════
let HS = { fields: [], rows: [] };

async function loadHrSheet() {
  const body = document.getElementById('hsBody');
  body.innerHTML = '<tr><td class="empty">Loading from the sheet…</td></tr>';
  let d;
  try { d = await api('/api/hrsheet'); } catch (e) { d = { error: e.message || 'error' }; }
  if (d.error) { body.innerHTML = '<tr><td class="empty">' + dtEscape(d.error) + '</td></tr>'; return; }
  HS = d;
  document.getElementById('hsOpenSheet').href = d.sheetUrl;
  document.getElementById('hsTabName').textContent = d.tab;
  hsDraw();
}

function hsDraw() {
  const q = (document.getElementById('hsSearch').value || '').trim().toLowerCase();
  const rows = HS.rows.filter(r => !q || r.cells.join(' ').toLowerCase().includes(q));
  document.getElementById('hsNote').textContent = 'Live from the sheet (' + (HS.tab || '') + ') · ' + rows.length + ' of ' + HS.rows.length + ' employees';
  // The first column (the name) stays in view while the rest scroll sideways.
  const stick = 'position:sticky;left:0;background:var(--card);z-index:1;';
  document.getElementById('hsHead').innerHTML = '<tr>' + HS.fields.map((f, k) =>
    '<th style="white-space:normal;min-width:' + (f.type === 'long' ? 220 : 130) + 'px;' + (k ? '' : stick) + '">' + dtEscape(f.label) + '</th>').join('') + '</tr>';
  document.getElementById('hsBody').innerHTML = rows.length ? rows.map(r => '<tr>' + r.cells.map((c, k) =>
    '<td style="font-size:12.5px;vertical-align:top;' + (k ? '' : stick + 'font-weight:600;') + '">'
    + (c ? '<div class="inf-clamp" title="' + dtEscape(c) + '">' + dtEscape(c) + '</div>' : '<span style="color:var(--faint)">—</span>') + '</td>').join('') + '</tr>').join('')
    : '<tr><td colspan="' + HS.fields.length + '" class="empty">' + (HS.rows.length ? 'No one matches.' : 'The sheet has no employees yet.') + '</td></tr>';
}

function hsOpen() {
  document.getElementById('hsFields').innerHTML = HS.fields.map(f => {
    const id = 'hsF' + f.i;
    const input = f.type === 'select'
      ? '<select id="' + id + '"><option value="">—</option>' + f.options.map(o => '<option>' + dtEscape(o) + '</option>').join('') + '</select>'
      : f.type === 'date' ? '<input type="date" id="' + id + '"/>'
      : f.type === 'long' ? '<textarea id="' + id + '" rows="2"></textarea>'
      : '<input type="text" id="' + id + '"/>';
    return '<div class="form-group"' + (f.type === 'long' ? ' style="grid-column:1/-1"' : '') + '><label>' + dtEscape(f.label)
      + (f.i === 0 ? ' <span style="color:var(--brand-mid)">*</span>' : '') + '</label>' + input + '</div>';
  }).join('');
  document.getElementById('hsErr').style.display = 'none';
  document.getElementById('hsModal').classList.add('open');
  const first = document.getElementById('hsF0');
  if (first) first.focus();
}

async function hsSave(btn) {
  const cells = HS.fields.map(f => ((document.getElementById('hsF' + f.i) || {}).value || '').trim());
  const err = document.getElementById('hsErr');
  if (!cells[0]) { err.textContent = 'The employee name is required.'; err.style.display = 'block'; return; }
  btn.disabled = true;
  const r = await api('/api/hrsheet', 'POST', { cells });
  btn.disabled = false;
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
  closeModal('hsModal');
  showToast('✅ Added to the sheet (row ' + r.row + ')');
  loadHrSheet();
}

// ══════════════════════════════════════════════════════
// PRODUCTION CHECKLIST - a row per style, a tick per production step.
// A style waits at the first step not ticked; the chips on top count how many
// wait at each, and filter to them.
// ══════════════════════════════════════════════════════
let PC = { steps: [], items: [], styleIds: [], canEditSteps: false };
let _pcView = 'progress', _pcAt = null, _pcStepsDraft = [];
const pcActive = () => PC.steps.filter(s => s.active);
const pcDone = (it) => pcActive().filter(s => it.ticks[s.id]).length;
const pcWaitingAt = (it) => pcActive().find(s => !it.ticks[s.id]) || null;
const pcToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

async function loadProdCheck() {
  const body = document.getElementById('pcBody');
  let d;
  try { d = await api('/api/prodcheck'); } catch (e) { d = { error: e.message || 'error' }; }
  if (d.error) { body.innerHTML = '<tr><td class="empty">Could not load — ' + dtEscape(d.error) + '</td></tr>'; return; }
  PC = d;
  document.getElementById('pcStepsBtn').style.display = PC.canEditSteps ? '' : 'none';
  document.getElementById('pcStyleList').innerHTML = (PC.styleIds || []).map(s => '<option value="' + dtEscape(s) + '">').join('');
  pcDraw();
}

function pcPickView(v) { _pcView = v; _pcAt = null; pcDraw(); }
function pcPickAt(id) { _pcAt = _pcAt === id ? null : id; _pcView = 'progress'; pcDraw(); }

function pcDraw() {
  const steps = pcActive(), n = steps.length;
  const isDone = (it) => n > 0 && pcDone(it) === n;
  const counts = { all: PC.items.length, progress: PC.items.filter(it => !isDone(it)).length, done: PC.items.filter(isDone).length };
  document.getElementById('pcTabs').innerHTML = [['progress', 'In progress'], ['done', 'Done'], ['all', 'All styles']].map(([k, l]) =>
    '<div class="lv-tab' + (_pcView === k ? ' active' : '') + '" onclick="pcPickView(\'' + k + '\')">' + l
    + '<span class="lv-tab-badge">' + counts[k] + '</span></div>').join('');
  // Where the work is waiting: how many styles stand at each step.
  const at = {};
  PC.items.forEach(it => { const w = pcWaitingAt(it); if (w) at[w.id] = (at[w.id] || 0) + 1; });
  document.getElementById('pcStepTiles').innerHTML = steps.map(s =>
    '<button type="button" class="pc-chip' + (_pcAt === s.id ? ' on' : '') + '" onclick="pcPickAt(' + s.id + ')" title="Styles waiting at this step">'
    + dtEscape(s.label) + ' · <b>' + (at[s.id] || 0) + '</b></button>').join('');

  const q = (document.getElementById('pcSearch').value || '').trim().toLowerCase();
  const rows = PC.items.filter(it =>
    (_pcView === 'all' || (_pcView === 'done' ? isDone(it) : !isDone(it)))
    && (!_pcAt || (pcWaitingAt(it) || {}).id === _pcAt)
    && (!q || [it.style_id, it.product, it.notes].join(' ').toLowerCase().includes(q)));
  document.getElementById('pcNote').textContent = rows.length + ' of ' + PC.items.length + ' styles' + (_pcAt ? ' · waiting at ' + (steps.find(s => s.id === _pcAt) || {}).label : '');

  document.getElementById('pcHead').innerHTML = '<tr><th>Style</th><th style="text-align:right">Qty</th><th>Due</th>'
    + steps.map(s => '<th class="pc-step-th">' + dtEscape(s.label) + '</th>').join('') + '<th>Progress</th></tr>';
  const cols = 4 + n;
  if (!rows.length) {
    document.getElementById('pcBody').innerHTML = '<tr><td colspan="' + cols + '" class="empty">'
      + (PC.items.length ? 'No style matches.' : 'No styles yet — use <b>+ Add style</b>.') + '</td></tr>';
    return;
  }
  const today = pcToday();
  document.getElementById('pcBody').innerHTML = rows.map(it => {
    const done = pcDone(it), late = it.due_date && it.due_date < today && done < n;
    return '<tr onclick="pcOpen(' + it.id + ')" style="cursor:pointer" title="Click to edit this style">'
      + '<td><b>' + dtEscape(it.style_id) + '</b>' + (it.product ? '<div style="font-size:11.5px;color:var(--faint)">' + dtEscape(it.product) + '</div>' : '') + '</td>'
      + '<td style="text-align:right">' + (it.qty == null ? '—' : Number(it.qty).toLocaleString('en-IN')) + '</td>'
      + '<td style="white-space:nowrap;' + (late ? 'color:#dc2626;font-weight:700' : '') + '">' + (it.due_date ? vbDate(it.due_date) : '—') + (late ? ' · late' : '') + '</td>'
      + steps.map(s => {
          const t = it.ticks[s.id];
          return '<td style="text-align:center" onclick="event.stopPropagation()"><input type="checkbox" class="pc-tick"'
            + (t ? ' checked title="' + dtEscape('Done by ' + (t.by || '—') + ' · ' + t.at) + '"' : ' title="Not done yet"')
            + ' onchange="pcTick(' + it.id + ',' + s.id + ',this)"/></td>';
        }).join('')
      + '<td style="white-space:nowrap"><div class="pc-bar"><i style="width:' + (n ? Math.round(done / n * 100) : 0) + '%"></i></div>'
      + '<div style="font-size:11.5px;color:var(--faint);margin-top:2px">' + done + '/' + n + (done === n && n ? ' · done' : '') + '</div></td></tr>';
  }).join('');
}

async function pcTick(itemId, stepId, box) {
  box.disabled = true;
  const r = await api('/api/prodcheck/items/' + itemId + '/tick', 'POST', { step_id: stepId, done: box.checked });
  box.disabled = false;
  if (r.error) { box.checked = !box.checked; return showToast('⚠️ ' + r.error, 'error'); }
  loadProdCheck();
}

function pcOpen(id) {
  const it = id ? PC.items.find(x => x.id === id) : null;
  document.getElementById('pcModalTitle').textContent = it ? 'Edit ' + it.style_id : 'Add style';
  document.getElementById('pcEditId').value = it ? it.id : '';
  document.getElementById('pcStyle').value = it ? it.style_id : '';
  document.getElementById('pcQty').value = it && it.qty != null ? it.qty : '';
  document.getElementById('pcProduct').value = it ? it.product : '';
  document.getElementById('pcDue').value = it ? (it.due_date || '') : '';
  document.getElementById('pcNotes').value = it ? it.notes : '';
  document.getElementById('pcDeleteBtn').style.display = it ? '' : 'none';
  document.getElementById('pcErr').style.display = 'none';
  document.getElementById('pcModal').classList.add('open');
}

async function pcSave(btn) {
  const id = document.getElementById('pcEditId').value;
  const v = (x) => document.getElementById(x).value.trim();
  const body = { style_id: v('pcStyle'), qty: v('pcQty'), product: v('pcProduct'), due_date: v('pcDue'), notes: v('pcNotes') };
  const err = document.getElementById('pcErr');
  if (!body.style_id) { err.textContent = 'Style ID is required.'; err.style.display = 'block'; return; }
  btn.disabled = true;
  const r = await api(id ? '/api/prodcheck/items/' + id : '/api/prodcheck/items', id ? 'PUT' : 'POST', body);
  btn.disabled = false;
  if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
  closeModal('pcModal');
  showToast('✅ Saved');
  loadProdCheck();
}

async function pcDelete() {
  const id = document.getElementById('pcEditId').value;
  if (!id || !await uiConfirm('Delete this style and its ticks from the checklist?')) return;
  const r = await api('/api/prodcheck/items/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  closeModal('pcModal');
  showToast('✅ Deleted');
  loadProdCheck();
}

// ── Steps (Admin): rename, reorder, switch on/off, add ──
function pcStepsOpen() {
  _pcStepsDraft = PC.steps.map(s => ({ ...s }));
  pcStepsDraw();
  document.getElementById('pcStepsModal').classList.add('open');
}
function pcStepsDraw() {
  document.getElementById('pcStepsList').innerHTML = _pcStepsDraft.map((s, i) =>
    '<div style="display:flex;gap:6px;align-items:center;margin:5px 0">'
    + '<span style="width:20px;color:var(--faint);font-size:12px">' + (i + 1) + '.</span>'
    + '<input type="text" value="' + dtEscape(s.label) + '" oninput="_pcStepsDraft[' + i + '].label=this.value" style="flex:1' + (s.active ? '' : ';opacity:.5') + '"/>'
    + '<button type="button" class="btn btn-sm btn-outline" title="Move up" onclick="pcStepMove(' + i + ',-1)"' + (i ? '' : ' disabled') + '>↑</button>'
    + '<button type="button" class="btn btn-sm btn-outline" title="Move down" onclick="pcStepMove(' + i + ',1)"' + (i < _pcStepsDraft.length - 1 ? '' : ' disabled') + '>↓</button>'
    + '<label style="display:flex;gap:4px;align-items:center;font-size:12px;text-transform:none;letter-spacing:0;font-weight:500;margin:0">'
    + '<input type="checkbox"' + (s.active ? ' checked' : '') + ' onchange="_pcStepsDraft[' + i + '].active=this.checked;pcStepsDraw()"/> on</label></div>').join('');
}
function pcStepMove(i, d) {
  const j = i + d;
  if (j < 0 || j >= _pcStepsDraft.length) return;
  [_pcStepsDraft[i], _pcStepsDraft[j]] = [_pcStepsDraft[j], _pcStepsDraft[i]];
  pcStepsDraw();
}
async function pcAddStep() {
  const box = document.getElementById('pcNewStep');
  const label = box.value.trim();
  if (!label) return;
  const r = await api('/api/prodcheck/steps', 'POST', { label });
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  box.value = '';
  _pcStepsDraft.push({ id: r.id, label, active: true });
  pcStepsDraw();
}
async function pcStepsSave(btn) {
  btn.disabled = true;
  const r = await api('/api/prodcheck/steps', 'PUT', { steps: _pcStepsDraft.map(s => ({ id: s.id, label: s.label, active: !!s.active })) });
  btn.disabled = false;
  if (r.error) return showToast('⚠️ ' + r.error, 'error');
  closeModal('pcStepsModal');
  showToast('✅ Steps saved');
  loadProdCheck();
}

// From a style to its vendor's details on the Vendor Name page.
function sampleOpenVendor(id) {
  _vbOpenId = id;
  navigate('vendors', navElFor('vendors'));
}

function sampleClearFilters() {
  SAMPLE_F = {}; SAMPLE_SORT = '';
  sampleFilterClose();
  sampleRender();
}

function sampleFilterClose() {
  const pop = document.getElementById('sampleFilterPop');
  if (pop) pop.style.display = 'none';
  SAMPLE_POP = null;
}
document.addEventListener('mousedown', (e) => {
  const pop = document.getElementById('sampleFilterPop');
  if (SAMPLE_POP && pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest('#sampleHead button'))) sampleFilterClose();
});

function sampleFilterOpen(ev, key) {
  ev.stopPropagation();
  const col = SAMPLE_COLS.find(c => c[0] === key);
  if (!col) return;
  const [, label, type] = col;
  const pop = document.getElementById('sampleFilterPop');
  if (SAMPLE_POP && SAMPLE_POP.key === key && pop.style.display !== 'none') return sampleFilterClose();
  const cur = SAMPLE_F[key] || {};
  SAMPLE_POP = { key, type, sel: new Set(cur.values || []) };
  const lab = (t) => '<div style="font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin:8px 0 4px">' + t + '</div>';
  const words = type === 'money' ? ['Smallest first', 'Largest first'] : ['Sort A → Z', 'Sort Z → A'];
  const sb = (dir, w) => '<button type="button" class="btn btn-outline" style="padding:4px 10px;font-size:12px;'
    + (SAMPLE_SORT === dir + key ? 'background:var(--brand-tint);border-color:var(--brand-deep)' : '') + '" onclick="sampleSortBy(\'' + dir + key + '\')">' + w + '</button>';
  let h = '<div style="font-weight:700;margin-bottom:4px">' + dtEscape(label) + '</div>'
    + '<div style="display:flex;gap:6px;margin:6px 0 4px">' + sb('', words[0]) + sb('-', words[1]) + '</div>';
  if (type === 'money') {
    h += lab('Between (₹)') + '<div style="display:flex;gap:6px"><input type="number" id="sfMin" placeholder="Min" value="' + (cur.min != null ? cur.min : '') + '" style="width:100%"/>'
      + '<input type="number" id="sfMax" placeholder="Max" value="' + (cur.max != null ? cur.max : '') + '" style="width:100%"/></div>';
  } else {
    if (type === 'text') h += lab('Contains') + '<input type="text" id="sfText" value="' + dtEscape(cur.text || '') + '" placeholder="Type to match" style="width:100%"'
      + ' onkeydown="if(event.key===\'Enter\')sampleFilterApply()"/>';
    h += lab('Filter by values') + '<input type="text" id="sfSearch" placeholder="Search" style="width:100%" oninput="sampleFilterValues()"/>'
      + '<div style="display:flex;justify-content:space-between;font-size:12px;margin:6px 0">'
      + '<a href="#" onclick="sampleFilterAll(true);return false" style="color:var(--brand-deep)">Select all shown</a>'
      + '<a href="#" onclick="sampleFilterAll(false);return false" style="color:var(--brand-deep)">Clear</a></div>'
      + '<div id="sfList" style="max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px 6px"></div>';
  }
  h += '<div style="display:flex;justify-content:space-between;margin-top:12px">'
    + '<button type="button" class="btn btn-outline" style="padding:5px 12px;font-size:12.5px" onclick="sampleFilterClear()">Clear</button>'
    + '<button type="button" class="btn btn-primary" style="padding:5px 14px;font-size:12.5px" onclick="sampleFilterApply()">Apply</button></div>';
  pop.innerHTML = h;
  const r = ev.currentTarget.getBoundingClientRect();
  pop.style.display = 'block';
  pop.style.top = Math.min(window.innerHeight - 20 - pop.offsetHeight, r.bottom + 6) + 'px';
  pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.left - 120)) + 'px';
  if (type !== 'money') sampleFilterValues();
  const first = pop.querySelector('input[type=text],input[type=number]');
  if (first) first.focus();
}

// The values of this column among the styles the tab and the search left, with
// how many of each - ticked ones stay listed even when the search would hide them.
function sampleFilterValues() {
  const P = SAMPLE_POP;
  if (!P || P.type === 'money') return;
  const q = ((document.getElementById('sfSearch') || {}).value || '').trim().toLowerCase();
  const counts = new Map();
  _sampleAll.forEach(r => { const v = sampleCellText(r, P.key); counts.set(v, (counts.get(v) || 0) + 1); });
  const rows = [...counts.entries()].filter(([v]) => !q || v.toLowerCase().includes(q))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 300);
  P.shown = rows.map(r => r[0]);
  const extra = [...P.sel].filter(v => !P.shown.includes(v)).map(v => [v, null]);
  document.getElementById('sfList').innerHTML = [...extra, ...rows].map(([v, n]) =>
    '<label style="display:flex;gap:8px;align-items:center;font-weight:400;text-transform:none;letter-spacing:0;margin:3px 0;cursor:pointer">'
    + '<input type="checkbox" value="' + dtEscape(v) + '"' + (P.sel.has(v) ? ' checked' : '') + ' onchange="sampleFilterTick(this)" style="width:15px;height:15px;flex:none"/>'
    + '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + dtEscape(v || '(blank)') + '</span>'
    + (n != null ? '<span style="font-size:11px;color:var(--faint)">' + n + '</span>' : '') + '</label>').join('')
    || '<div style="color:var(--faint);font-size:12px;padding:4px">Nothing matches.</div>';
}
function sampleFilterTick(cb) { if (!SAMPLE_POP) return; cb.checked ? SAMPLE_POP.sel.add(cb.value) : SAMPLE_POP.sel.delete(cb.value); }
function sampleFilterAll(on) {
  if (!SAMPLE_POP) return;
  if (on) (SAMPLE_POP.shown || []).forEach(v => SAMPLE_POP.sel.add(v)); else SAMPLE_POP.sel.clear();
  document.querySelectorAll('#sfList input[type=checkbox]').forEach(cb => { cb.checked = SAMPLE_POP.sel.has(cb.value); });
}
function sampleSortBy(s) {
  SAMPLE_SORT = SAMPLE_SORT === s ? '' : s;   // a second click takes it off
  sampleFilterClose();
  sampleRender();
}
function sampleFilterClear() {
  if (!SAMPLE_POP) return;
  delete SAMPLE_F[SAMPLE_POP.key];
  sampleFilterClose();
  sampleRender();
}
function sampleFilterApply() {
  const P = SAMPLE_POP;
  if (!P) return;
  const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
  let f;
  if (P.type === 'money') {
    const min = v('sfMin'), max = v('sfMax');
    if (min || max) f = { min: min === '' ? null : Number(min), max: max === '' ? null : Number(max) };
  } else {
    const text = P.type === 'text' ? v('sfText') : '';
    if (text || P.sel.size) f = { text: text || undefined, values: P.sel.size ? [...P.sel] : undefined };
  }
  if (f) SAMPLE_F[P.key] = f; else delete SAMPLE_F[P.key];
  sampleFilterClose();
  sampleRender();
}

function sampleLiningChanged() {
  // A lining fabric left under a "No" is a leftover from changing the answer,
  // and on the page it reads as a contradiction.
  const yes = document.getElementById('sampleLining').value === 'Yes';
  const f = document.getElementById('sampleLiningFabric');
  f.disabled = !yes;
  if (!yes) f.value = '';
}

function sampleRepeatChanged() {
  const other = document.getElementById('sampleRepeat').value === 'Other';
  const f = document.getElementById('sampleRepeatNote');
  f.disabled = !other;
  if (!other) f.value = '';
}

function sampleOpen(id) {
  const r = id ? _sampleRows.find(x => x.id === id) : null;
  document.getElementById('sampleModalTitle').textContent = r ? 'Edit Sample Style' : 'Add Sample Style';
  document.getElementById('sampleErr').style.display = 'none';
  const set = (el, v) => { document.getElementById(el).value = (v === null || v === undefined) ? '' : v; };
  set('sampleEditId', r ? r.id : '');
  set('sampleStyleId', r ? r.style_id : '');
  set('sampleStatus', r ? r.status : 'Production Pending');
  set('sampleImage', r ? r.image_url : '');
  sampleShowPhoto(r ? r.image_url : '');
  set('sampleNotes', r ? r.notes : '');
  set('sampleKurta', r ? r.kurta_fabric : '');
  set('samplePant', r ? r.pant_fabric : '');
  set('sampleDupatta', r ? r.dupatta_fabric : '');
  set('sampleFabricRemarks', r ? r.fabric_remarks : '');
  set('sampleLining', r ? r.has_lining : '');
  set('sampleLiningFabric', r ? r.lining_fabric : '');
  set('sampleCostUs', r ? r.costing_us : '');
  set('sampleCostVendor', r ? r.costing_vendor : '');
  set('sampleCostFinal', r ? r.final_costing : '');
  set('sampleRepeat', r ? r.repeat_status : '');
  set('sampleRepeatNote', r ? r.repeat_note : '');
  set('samplePriceWeb', r ? r.price_website : '');
  set('samplePriceMyntra', r ? r.price_myntra : '');
  set('samplePriceWholesale', r ? r.price_wholesale : '');
  // The vendor picked on the style; with none picked, the one whose list in the
  // Vendor Name book has this style is offered.
  const vs = document.getElementById('sampleVendor');
  vs.innerHTML = '<option value="">—</option>' + _sampleVendors.map(v => '<option value="' + v.id + '">' + dtEscape(v.name) + '</option>').join('');
  vs.value = r && r.vendor_ref ? String(r.vendor_ref) : '';
  document.getElementById('sampleVendorHint').textContent = r && r.vendor_from === 'book'
    ? 'From the Vendor Name list of ' + r.vendor_name + ' - save to keep it on the style.'
    : _sampleVendors.length ? '' : 'Add vendors on the Vendor Name page to pick one here.';
  sampleLiningChanged();
  sampleRepeatChanged();
  const meta = document.getElementById('sampleMeta');
  meta.innerHTML = r
    ? 'Last edited ' + dtEscape(r.updated || '') + (r.updated_by_name ? ' by <b>' + dtEscape(r.updated_by_name) + '</b>' : '')
      + ' · <a href="#" onclick="sampleHistory(' + r.id + ');return false" style="color:var(--brand-deep)">See history</a>'
    : '';
  meta.style.display = r ? '' : 'none';
  document.getElementById('sampleModal').classList.add('open');
}

// Who changed a style, when, and which fields - from the server's log.
let _sampleHistSeq = 0;
async function sampleHistory(id) {
  const seq = ++_sampleHistSeq;
  const r = _sampleAll.find(x => x.id === id);
  const body = document.getElementById('sampleHistBody');
  document.getElementById('sampleHistTitle').textContent = 'History · ' + (r ? r.style_id : 'style');
  body.innerHTML = '<div class="empty">Loading…</div>';
  document.getElementById('sampleHistModal').classList.add('open');
  let d;
  try { d = await api('/api/samples/' + id + '/history'); } catch (e) { d = { error: e.message || 'error' }; }
  if (seq !== _sampleHistSeq) return;
  if (d.error) { body.innerHTML = '<div class="empty">Could not load — ' + dtEscape(d.error) + '</div>'; return; }
  const val = (v) => v ? dtEscape(v) : '<span style="color:var(--faint)">blank</span>';
  const what = { added: 'Added the style', edited: 'Edited', deleted: 'Deleted the style' };
  body.innerHTML = d.rows.length ? d.rows.map(h =>
    '<div style="padding:10px 0;border-bottom:1px solid var(--border)">'
    + '<div style="font-size:13px"><b>' + dtEscape(h.by || 'Someone') + '</b> · ' + (what[h.action] || dtEscape(h.action))
    + '<span style="float:right;font-size:12px;color:var(--muted-foreground)">' + dtEscape(h.at) + '</span></div>'
    + (h.changes.length ? '<ul style="margin:6px 0 0;padding-left:18px;font-size:12.5px;line-height:1.7">'
      + h.changes.map(c => '<li><b>' + dtEscape(c.label) + ':</b> ' + val(c.from) + ' → ' + val(c.to) + '</li>').join('') + '</ul>' : '')
    + '</div>').join('')
    : '<div class="empty">No changes recorded yet. The history starts from today - edits made before it were not written down'
      + (r && r.updated ? ' (last saved ' + dtEscape(r.updated) + ')' : '') + '.</div>';
}

// ══════════════════════════════════════════════════════
// Shared "who changed what, when" dialog - the same button Sample Style MIS
// has, reused by Product Cost, Vendor PO, Vendor Name and GRN/Challan rather
// than one copy each. apiPath is the entity's own GET .../:id/history route;
// title is what shows after "History · " (a SKU, a PO number, a name...).
// ══════════════════════════════════════════════════════
let _genHistSeq = 0;
async function showHistory(apiPath, title) {
  const seq = ++_genHistSeq;
  const body = document.getElementById('genHistBody');
  document.getElementById('genHistTitle').textContent = 'History' + (title ? ' · ' + title : '');
  body.innerHTML = '<div class="empty">Loading…</div>';
  document.getElementById('genHistModal').classList.add('open');
  let d;
  try { d = await api(apiPath); } catch (e) { d = { error: e.message || 'error' }; }
  if (seq !== _genHistSeq) return;
  if (d.error) { body.innerHTML = '<div class="empty">Could not load — ' + dtEscape(d.error) + '</div>'; return; }
  const val = (v) => v ? dtEscape(v) : '<span style="color:var(--faint)">blank</span>';
  const what = { added: 'Added', edited: 'Edited', deleted: 'Deleted' };
  body.innerHTML = d.rows.length ? d.rows.map(h =>
    '<div style="padding:10px 0;border-bottom:1px solid var(--border)">'
    + '<div style="font-size:13px"><b>' + dtEscape(h.by || 'Someone') + '</b> · ' + (what[h.action] || dtEscape(h.action))
    + '<span style="float:right;font-size:12px;color:var(--muted-foreground)">' + dtEscape(h.at) + '</span></div>'
    + (h.changes.length ? '<ul style="margin:6px 0 0;padding-left:18px;font-size:12.5px;line-height:1.7">'
      + h.changes.map(c => '<li><b>' + dtEscape(c.label) + ':</b> ' + val(c.from) + ' → ' + val(c.to) + '</li>').join('') + '</ul>' : '')
    + '</div>').join('')
    : '<div class="empty">No changes recorded yet - the history starts from today.</div>';
}

// -- Sample photo: pick from the device, shrink in the browser, store as a link --
// Phone photos run to 5-10 MB; a Vercel function refuses a body over 4.5 MB, and
// nobody needs 12 megapixels to recognise a kurta. So the picture is scaled to
// 1600px on its long side and re-encoded before it leaves the page, which lands
// it well under a megabyte. What comes back from the server is a Drive link,
// the same kind of value the old text box held.
let _samplePhotoBusy = false;

function sampleShowPhoto(url, localPreview) {
  const q = id => document.getElementById(id);
  q('sampleImage').value = url || '';
  q('samplePhotoFile').value = '';
  const thumb = q('samplePhotoThumb');
  // A Drive link is a page, not an image file, so it cannot be drawn in an img.
  // Only a photo picked a moment ago has something to show.
  thumb.style.display = localPreview ? '' : 'none';
  if (localPreview) thumb.src = localPreview;
  q('samplePhotoNote').textContent = url ? 'Photo attached' : 'No photo yet';
  q('samplePhotoBtn').textContent = url ? 'Replace photo' : 'Upload from device';
  const view = q('samplePhotoView');
  view.style.display = url ? '' : 'none';
  if (url) view.href = url;
  q('samplePhotoClear').style.display = url ? '' : 'none';
}

function samplePhotoClear() { sampleShowPhoto(''); }

function sampleShrink(file) {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1600;
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      // JPEG has no transparency; a PNG cut-out would otherwise turn black.
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(src);
      c.toBlob(b => b ? resolve({ blob: b, preview: c.toDataURL('image/jpeg', 0.5) })
                      : reject(new Error('Could not process that image.')), 'image/jpeg', 0.85);
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      reject(new Error('Could not read that image. Please use a JPG or PNG.'));
    };
    img.src = src;
  });
}

async function samplePhotoPicked(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const err = document.getElementById('sampleErr');
  const note = document.getElementById('samplePhotoNote');
  err.style.display = 'none';
  if (!/^image\//i.test(file.type || '')) {
    err.textContent = 'That file is not an image.';
    err.style.display = 'block';
    input.value = '';
    return;
  }
  _samplePhotoBusy = true;
  document.getElementById('samplePhotoBtn').disabled = true;
  note.textContent = 'Uploading…';
  try {
    const { blob, preview } = await sampleShrink(file);
    const fd = new FormData();
    const base = (file.name || 'sample').replace(/\.[^.]+$/, '');
    fd.append('file', blob, base + '.jpg');
    const headers = {};
    const token = localStorage.getItem('authToken');
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const up = await fetch('/api/samples/image', { method: 'POST', credentials: 'include', headers, body: fd });
    let j = {};
    try { j = await up.json(); } catch (_) { /* non-JSON error page */ }
    if (!up.ok || j.error || !j.url) throw new Error(j.error || 'Upload failed (' + up.status + ').');
    sampleShowPhoto(j.url, preview);
  } catch (e) {
    err.textContent = 'Photo not uploaded — ' + e.message;
    err.style.display = 'block';
    sampleShowPhoto(document.getElementById('sampleImage').value);
  } finally {
    _samplePhotoBusy = false;
    document.getElementById('samplePhotoBtn').disabled = false;
  }
}

async function saveSample(btn) {
  const val = el => document.getElementById(el).value.trim();
  const id = val('sampleEditId');
  const err = document.getElementById('sampleErr');
  err.style.display = 'none';

  if (_samplePhotoBusy) {
    err.textContent = 'The photo is still uploading - give it a moment.';
    err.style.display = 'block';
    return;
  }

  if (!val('sampleStyleId')) {
    err.textContent = 'Sample Style ID is required.';
    err.style.display = 'block';
    return;
  }

  const payload = {
    style_id: val('sampleStyleId'), image_url: val('sampleImage'), notes: val('sampleNotes'),
    kurta_fabric: val('sampleKurta'), pant_fabric: val('samplePant'),
    dupatta_fabric: val('sampleDupatta'), fabric_remarks: val('sampleFabricRemarks'),
    has_lining: val('sampleLining'), lining_fabric: val('sampleLiningFabric'),
    status: val('sampleStatus'),
    costing_us: val('sampleCostUs'), costing_vendor: val('sampleCostVendor'),
    final_costing: val('sampleCostFinal'),
    repeat_status: val('sampleRepeat'), repeat_note: val('sampleRepeatNote'),
    price_website: val('samplePriceWeb'), price_myntra: val('samplePriceMyntra'),
    price_wholesale: val('samplePriceWholesale'),
    vendor_id: val('sampleVendor'),
  };

  btn.disabled = true;
  const was = btn.textContent;
  btn.textContent = 'Saving…';
  try {
    await api(id ? '/api/samples/' + id : '/api/samples', id ? 'PUT' : 'POST', payload);
    closeModal('sampleModal');
    showToast(id ? 'Style updated' : 'Style added');
    loadSamples();
  } catch (e) {
    err.textContent = e.message || 'Could not save';
    err.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = was;
  }
}

function samplePick(key) {
  document.getElementById('sampleFilter').value = key;
  loadSamples();
}

async function sampleDelete(id) {
  const r = _sampleRows.find(x => x.id === id);
  if (!await uiConfirm('Delete ' + (r ? r.style_id : 'this style') + '? This cannot be undone.')) return;
  try {
    await api('/api/samples/' + id, 'DELETE');
    showToast('Style deleted');
    loadSamples();
  } catch (e) {
    showToast(e.message || 'Could not delete', 'error');
  }
}

// ══════════════════════════════════════════════════════
// WAREHOUSE — Bunai and Surat, kept apart
//
// They read as one business everywhere else and they are not one warehouse:
// different ranges (not a single SKU in both), different channels.
//
// The two cards are the switch. There was a dropdown as well, and the four
// numbers appeared twice — once on the card and again in a row of tiles under
// it — which left the same figures on screen two ways and nothing to click.
// ══════════════════════════════════════════════════════
let _whRows = [];
// Opens on the Bunai warehouse: Surat's stock was taken out of Unicommerce.
let _whFacility = 'bunai';
let _whBrand = '';

function whPeriodChanged() {
  const range = document.getElementById('whPeriod').value === 'range';
  document.getElementById('whRange').style.display = range ? 'inline-flex' : 'none';
  // A range with only one end chosen falls back to lifetime on the server, so
  // asking now would show numbers nobody picked.
  if (range && !(document.getElementById('whFrom').value && document.getElementById('whTo').value)) return;
  loadWarehouse();
}

function whPick(key) {
  if (key === _whFacility) return;
  _whFacility = key;
  loadWarehouse();
}

// The brand sections, as on Stock: All, Bunai, Aaheli, Mulmul, Other, each with
// its stock in the chosen warehouse.
function whPickBrand(key) {
  if (key === _whBrand) return;
  _whBrand = key;
  loadWarehouse();
}
function whBrandStrip(units, current) {
  const u = units || {};
  return STOCK_BRANDS.map(([key, label, k]) =>
    '<div class="lv-tab' + (current === key ? ' active' : '') + '" onclick="whPickBrand(\'' + key + '\')">'
    + label + '<span class="lv-tab-badge">' + whNum(u[k]) + '</span></div>').join('');
}

function whQuery() {
  const p = document.getElementById('whPeriod').value;
  let q = 'period=' + encodeURIComponent(p);
  if (p === 'range') {
    q += '&from=' + encodeURIComponent(document.getElementById('whFrom').value || '')
       + '&to=' + encodeURIComponent(document.getElementById('whTo').value || '');
  }
  return q;
}

const whNum = n => Number(n || 0).toLocaleString('en-IN');

// Two tabs and a line of figures, where there were two cards carrying four
// numbers each. The cards were the only way to switch warehouse, so the tabs
// take that job.
function whTabStrip(list, current) {
  return list.map(w =>
    '<div class="lv-tab' + (w.key === current ? ' active' : '') + '"'
    + ' onclick="whPick(\'' + w.key + '\')">' + dtEscape(w.label) + '</div>').join('');
}

function whFigureLine(w) {
  if (!w) return '';
  const fig = (label, value) =>
    '<span style="margin-right:20px"><span style="font-size:11px;font-weight:700;'
    + 'letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground)">'
    + label + '</span> <span style="font-size:17px;font-weight:700">' + whNum(value) + '</span></span>';
  return '<div style="display:flex;flex-wrap:wrap;align-items:baseline">'
    + fig('Stock', w.stock) + fig('Shipped', w.shipped)
    + fig('RTO', w.rto) + fig('Return', w.returned)
    + '<span style="font-size:12px;color:var(--faint)">'
    + whNum(w.skus) + ' variants in stock · ' + dtEscape(w.code) + '</span></div>';
}

async function loadWarehouse() {
  const body = document.getElementById('whBody');
  if (!body) return;
  const q = whQuery();
  body.innerHTML = '<tr><td colspan="6" class="empty">Loading…</td></tr>';

  let d, cmp;
  try {
    [d, cmp] = await Promise.all([
      api('/api/warehouse?facility=' + encodeURIComponent(_whFacility) + '&brand=' + encodeURIComponent(_whBrand) + '&' + q),
      api('/api/warehouse/compare?brand=' + encodeURIComponent(_whBrand) + '&' + q),
    ]);
  } catch (e) {
    body.innerHTML = '<tr><td colspan="6" class="empty">Could not load — '
      + dtEscape(e.message || 'error') + '</td></tr>';
    return;
  }

  const btabs = document.getElementById('whBrandTabs');
  if (btabs) btabs.innerHTML = whBrandStrip(d.brandStock, _whBrand);
  const tabs = document.getElementById('whTabs');
  if (tabs) tabs.innerHTML = whTabStrip(cmp.warehouses || [], _whFacility);
  const figures = document.getElementById('whFigures');
  if (figures) {
    figures.innerHTML = whFigureLine((cmp.warehouses || []).find(w => w.key === _whFacility));
  }

  const t = d.totals || {};
  const title = document.getElementById('whTableTitle');
  if (title) {
    const bl = (STOCK_BRANDS.find(b => b[0] === _whBrand) || [])[1];
    title.textContent = d.facility.label + (_whBrand ? ' · ' + bl : '') + ' — ' + whNum(t.skus) + ' variants';
  }

  // One line, not a paragraph. The thing worth saying is that the period moves
  // three of the four columns and not the first; the rest was explaining the
  // difference between two counts that no longer sit next to each other.
  const note = document.getElementById('whNote');
  if (note) {
    note.textContent = '· stock is live, shipped/RTO/return over '
      + (d.period || 'Lifetime').toLowerCase()
      + (d.truncated ? ' · showing the first 2,000' : '');
  }

  _whRows = d.rows || [];
  whFilterRows();
}

function whFilterRows() {
  const body = document.getElementById('whBody');
  if (!body) return;
  const q = (document.getElementById('whSearch').value || '').trim().toLowerCase();
  const rows = q
    ? _whRows.filter(r => (r.sku || '').toLowerCase().includes(q) || (r.name || '').toLowerCase().includes(q))
    : _whRows;

  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="6" class="empty">'
      + (q ? 'No variant matches that.' : 'Nothing in this warehouse for the chosen period.')
      + '</td></tr>';
    return;
  }

  body.innerHTML = rows.map(r => {
    // A dash, not a nought: nothing happened here, rather than something that
    // amounted to zero.
    const n = (v, tone) => '<td style="text-align:right'
      + (tone && v ? ';color:' + tone + ';font-weight:600' : '') + '">'
      + (v ? whNum(v) : '<span style="color:var(--faint)">—</span>') + '</td>';
    // Out of stock but still shipping is the row worth noticing.
    const gone = !r.stock && r.shipped;
    return '<tr' + (gone ? ' style="background:var(--muted)"' : '') + '>'
      + '<td style="font-weight:600;white-space:nowrap">' + dtEscape(r.sku) + '</td>'
      + '<td>' + dtEscape(r.name || '—')
      + (gone ? ' <span class="status-badge revised">out of stock</span>' : '')
      + '</td>'
      + n(r.stock) + n(r.shipped) + n(r.rto, 'var(--brand-deep)') + n(r.returned, '#b45309')
      + '</tr>';
  }).join('');
}

// ══════════════════════════════════════════════════════
// BUNAI B2B — Customers and Prospects
//
// Two sub-tabs over one idea: a party with an order is a customer, one without
// is a prospect. Nothing stores which. The first order moves them across by
// itself, so nobody has to remember to change a field — and a prospect that
// quietly became a customer cannot sit in the wrong list.
// ══════════════════════════════════════════════════════
let _b2bParties = { customers: [], prospects: [] };
let _b2bTab = 'orders';
let _b2bPartyTimer = null;
function b2bPartyDebounced(){ clearTimeout(_b2bPartyTimer); _b2bPartyTimer = setTimeout(loadB2BParties, 300); }

// ── Prospects: bulk upload ────────────────────────────
// A sheet is checked first (nothing saved, every row's fate listed) and saved
// only on Import, into the book (Bunai B2B or Exports) the page is showing.
async function b2bBulkTemplate() {
  const token = localStorage.getItem('authToken');
  const r = await fetch('/api/b2b/parties/template', { credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!r.ok) return showToast('⚠️ Could not download the template', 'error');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob());
  a.download = 'Prospects bulk upload.xlsx';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function b2bBulkOpen() {
  document.getElementById('b2bBulkFile').value = '';
  document.getElementById('b2bBulkErr').style.display = 'none';
  document.getElementById('b2bBulkResult').innerHTML = '';
  document.getElementById('b2bBulkImport').style.display = 'none';
  document.getElementById('b2bBulkModal').classList.add('open');
}

async function b2bBulkSend(btn, check) {
  const err = document.getElementById('b2bBulkErr');
  const out = document.getElementById('b2bBulkResult');
  const imp = document.getElementById('b2bBulkImport');
  err.style.display = 'none';
  const file = document.getElementById('b2bBulkFile').files[0];
  if (!file) { err.textContent = 'Choose the Excel file first.'; err.style.display = 'block'; return; }
  const done = hrmBusy(btn, check ? 'Checking…' : 'Importing…');
  try {
    const fd = new FormData();
    fd.append('file', file);
    const token = localStorage.getItem('authToken');
    const r = await fetch('/api/b2b/parties/bulk?book=' + B2B_BOOK + (check ? '&check=1' : ''), {
      method: 'POST', credentials: 'include', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd });
    let d = {};
    try { d = await r.json(); } catch (_) { d = { error: 'HTTP ' + r.status }; }
    if (d.error) { err.textContent = d.error; err.style.display = 'block'; imp.style.display = 'none'; return; }

    const bad = d.rows.filter(x => x.problems.length);
    const noted = d.rows.filter(x => !x.problems.length && x.notes.length);
    const label = (t, c) => '<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:' + c + ';margin:10px 0 4px">' + t + '</div>';
    const line = (x, what, colour) => '<div style="font-size:12.5px;padding:5px 0;border-bottom:1px solid var(--border)">'
      + '<b>Row ' + x.row + '</b> · ' + dtEscape(x.name) + ' — <span style="color:' + colour + '">' + dtEscape(what.join('; ')) + '</span></div>';
    const head = check
      ? '<div style="font-size:14px;font-weight:700;margin-bottom:8px">' + d.ready + ' of ' + d.total + ' rows ready to import'
        + (bad.length ? ', ' + bad.length + ' will be skipped' : '') + '</div>'
      : '<div style="font-size:14px;font-weight:700;margin-bottom:8px;color:#15803d">✅ ' + d.added + ' prospect' + (d.added === 1 ? '' : 's')
        + ' added' + (d.skipped ? ', ' + d.skipped + ' skipped' : '') + '</div>';
    out.innerHTML = head
      + (bad.length ? label('Skipped', '#b91c1c') + bad.map(x => line(x, x.problems, '#b91c1c')).join('') : '')
      + (noted.length ? label(check ? 'Will be imported, with a note' : 'Imported, with a note', '#92400e') + noted.map(x => line(x, x.notes, '#92400e')).join('') : '');
    if (check) {
      imp.textContent = 'Import ' + d.ready + ' prospect' + (d.ready === 1 ? '' : 's');
      imp.style.display = d.ready ? '' : 'none';
    } else {
      imp.style.display = 'none';
      document.getElementById('b2bBulkFile').value = '';
      loadB2BParties();
    }
  } finally { done(); }
}

function b2bTab(which) {
  _b2bTab = which;
  for (const [t, id] of [['orders', 'b2bTabOrders'], ['customers', 'b2bTabCustomers'], ['prospects', 'b2bTabProspects']]) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('active', t === which);
  }
  document.getElementById('b2bViewOrders').style.display = which === 'orders' ? '' : 'none';
  document.getElementById('b2bViewParties').style.display = which === 'orders' ? 'none' : '';

  // Only a prospect can be added by hand. A customer becomes one by ordering,
  // so a button offering to create one would be offering the wrong thing.
  const addBtn = document.getElementById('b2bAddPartyBtn');
  if (addBtn) addBtn.style.display = which === 'prospects' ? '' : 'none';

  // Fetched afresh: an order saved a moment ago makes its party a customer.
  if (which === 'orders') loadB2B(); else loadB2BParties();
}

async function loadB2BParties() {
  const q = (document.getElementById('b2bPartySearch')?.value || '').trim();
  try {
    _b2bParties = await api('/api/b2b/parties?book=' + B2B_BOOK + '&q=' + encodeURIComponent(q));
  } catch (e) {
    document.getElementById('b2bPartyBody').innerHTML =
      '<tr><td colspan="9" class="empty">Could not load — ' + dtEscape(e.message || 'error') + '</td></tr>';
    return;
  }
  const c = document.getElementById('b2bCustCount');
  const p = document.getElementById('b2bProsCount');
  if (c) c.textContent = _b2bParties.counts.customers;
  if (p) p.textContent = _b2bParties.counts.prospects;
  if (_b2bTab !== 'orders') b2bRenderParties();
}

function b2bRenderParties() {
  const head = document.getElementById('b2bPartyHead');
  const body = document.getElementById('b2bPartyBody');
  const note = document.getElementById('b2bPartyNote');
  if (!head || !body) return;

  // A customer's money in their orders' currency; one with orders in more than
  // one currency cannot be summed into a single figure, and says so.
  let inr = v => '₹' + Number(v || 0).toLocaleString('en-IN');
  const partyMoney = (r) => {
    const cs = String(r.currencies || 'INR').split(',').filter(Boolean);
    inr = cs.length > 1 ? () => '<span style="color:var(--faint)" title="Orders in ' + dtEscape(cs.join(', ')) + '">mixed</span>'
      : (v) => b2bMoney(v || 0, '0', cs[0] || 'INR');
  };
  const when = d => (d ? new Date(d).toLocaleDateString('en-IN',
    { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

  if (_b2bTab === 'customers') {
    note.textContent = 'Parties that have placed at least one order. A prospect moves here on its first order.';
    head.innerHTML = '<tr><th>Party</th><th>Contact</th><th>City</th>'
      + '<th style="text-align:right">Orders</th><th style="text-align:right">Pieces</th>'
      + '<th style="text-align:right">Value</th><th style="text-align:right">Balance</th>'
      + '<th>Last order</th></tr>';
    const rows = _b2bParties.customers || [];
    body.innerHTML = rows.length ? rows.map(r => (partyMoney(r), '')
      + '<tr>'
      + '<td style="font-weight:600">' + dtEscape(r.party_name) + '</td>'
      + '<td>' + dtEscape(r.contact_person || '—')
      + (r.phone ? '<div style="font-size:11.5px;color:var(--muted-foreground)">' + dtEscape(r.phone) + '</div>' : '')
      + '</td>'
      + '<td>' + dtEscape(r.city || '—') + '</td>'
      + '<td style="text-align:right">' + Number(r.orders).toLocaleString('en-IN') + '</td>'
      + '<td style="text-align:right">' + Number(r.pieces || 0).toLocaleString('en-IN') + '</td>'
      + '<td style="text-align:right">' + inr(r.value) + '</td>'
      // Money still owed is the one number on this row worth catching the eye.
      + '<td style="text-align:right' + (Number(r.balance) > 0 ? ';color:var(--brand-deep);font-weight:600' : '') + '">'
      + (Number(r.balance) > 0 ? inr(r.balance) : '<span style="color:var(--faint)">—</span>') + '</td>'
      + '<td style="white-space:nowrap">' + when(r.last_order) + '</td>'
      + '</tr>').join('')
      : '<tr><td colspan="8" class="empty">No customers yet — a party appears here once it has an order.</td></tr>';
    return;
  }

  note.textContent = 'Parties being talked to that have not ordered yet. They move to Customers on their first order.';
  head.innerHTML = '<tr><th>Party</th><th>Owner / contact</th><th>Email</th><th>Address</th>'
    + '<th>Notes</th><th>Added</th><th></th></tr>';
  const rows = _b2bParties.prospects || [];
  body.innerHTML = rows.length ? rows.map(r =>
    '<tr>'
    + '<td style="font-weight:600">' + dtEscape(r.party_name) + '</td>'
    + '<td>' + dtEscape(r.owner_name || r.contact_person || '—')
    + (r.owner_name && r.contact_person ? '<div style="font-size:11.5px;color:var(--muted-foreground)">Contact: ' + dtEscape(r.contact_person) + '</div>' : '')
    + (r.whatsapp ? '<div style="font-size:11.5px;color:var(--muted-foreground)">WhatsApp ' + dtEscape(r.whatsapp) + '</div>' : '')
    + (r.phone ? '<div style="font-size:11.5px;color:var(--muted-foreground)">' + dtEscape(r.phone) + '</div>' : '')
    + '</td>'
    + '<td>' + dtEscape(r.email || '—') + '</td>'
    + '<td>' + dtEscape([r.city, r.state, r.pincode].filter(Boolean).join(', ') || '—')
    + (r.address ? '<div style="font-size:11.5px;color:var(--muted-foreground);max-width:220px">' + dtEscape(r.address) + '</div>' : '')
    + '</td>'
    + '<td style="max-width:280px">' + dtEscape(r.notes || '—') + '</td>'
    + '<td style="white-space:nowrap">' + when(r.created_at) + '</td>'
    + '<td style="white-space:nowrap">'
    + '<button class="btn btn-sm" onclick="b2bPartyOpen(' + r.party_id + ')">Edit</button> '
    + '<button class="btn btn-sm btn-outline" onclick="b2bPartyDelete(' + r.party_id + ')">Delete</button>'
    + '</td></tr>').join('')
    : '<tr><td colspan="7" class="empty">No prospects yet — add the first one.</td></tr>';
}

function b2bPartyOpen(id) {
  const r = id ? (_b2bParties.prospects || []).find(x => x.party_id === id) : null;
  document.getElementById('b2bPartyModalTitle').textContent = r ? 'Edit Prospect' : 'Add Prospect';
  document.getElementById('b2bPartyErr').style.display = 'none';
  const set = (el, v) => { document.getElementById(el).value = (v === null || v === undefined) ? '' : v; };
  set('b2bPartyEditId', r ? r.party_id : '');
  set('b2bPartyName', r ? r.party_name : '');
  set('b2bPartyContact', r ? r.contact_person : '');
  set('b2bPartyOwner', r ? r.owner_name : '');
  set('b2bPartyEmail', r ? r.email : '');
  set('b2bPartyPhone', r ? r.phone : '');
  set('b2bPartyWhatsapp', r ? r.whatsapp : '');
  set('b2bPartyAddress', r ? r.address : '');
  set('b2bPartyCity', r ? r.city : '');
  set('b2bPartyState', r ? r.state : '');
  set('b2bPartyPincode', r ? r.pincode : '');
  set('b2bPartyNotes', r ? r.notes : '');
  document.getElementById('b2bPartyModal').classList.add('open');
}

async function saveB2BParty(btn) {
  const val = el => document.getElementById(el).value.trim();
  const id = val('b2bPartyEditId');
  const err = document.getElementById('b2bPartyErr');
  err.style.display = 'none';
  if (!val('b2bPartyName')) {
    err.textContent = 'Party name is required.';
    err.style.display = 'block';
    return;
  }
  const payload = {
    party_name: val('b2bPartyName'), contact_person: val('b2bPartyContact'), owner_name: val('b2bPartyOwner'),
    email: val('b2bPartyEmail'), phone: val('b2bPartyPhone'), whatsapp: val('b2bPartyWhatsapp'),
    address: val('b2bPartyAddress'), city: val('b2bPartyCity'), state: val('b2bPartyState'),
    pincode: val('b2bPartyPincode'), notes: val('b2bPartyNotes'),
    book: B2B_BOOK,
  };
  btn.disabled = true;
  const was = btn.textContent;
  btn.textContent = 'Saving…';
  try {
    await api(id ? '/api/b2b/parties/' + id : '/api/b2b/parties', id ? 'PUT' : 'POST', payload);
    closeModal('b2bPartyModal');
    showToast(id ? 'Prospect updated' : 'Prospect added');
    loadB2BParties();
  } catch (e) {
    err.textContent = e.message || 'Could not save';
    err.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = was;
  }
}

async function b2bPartyDelete(id) {
  const r = (_b2bParties.prospects || []).find(x => x.party_id === id);
  if (!await uiConfirm('Remove ' + (r ? r.party_name : 'this prospect') + ' from the list?')) return;
  try {
    await api('/api/b2b/parties/' + id, 'DELETE');
    showToast('Prospect removed');
    loadB2BParties();
  } catch (e) {
    showToast(e.message || 'Could not remove', 'error');
  }
}

// ══════════════════════════════════════════════════════
// SCOT — the customer calling list
//
// The sheet draws 364 date columns because that is how a spreadsheet shows a
// history. The question behind it is smaller: who to ring today, and who has
// gone quiet. That is what this page answers.
// ══════════════════════════════════════════════════════
let _scotTimer = null;
function scotDebounced(){ clearTimeout(_scotTimer); _scotTimer = setTimeout(loadScot, 300); }

const SCOT_LOOK = {
  overdue:    { label: 'Overdue',    cls: 'status-badge pending' },
  due:        { label: 'Due soon',   cls: 'status-badge revised' },
  gone:       { label: 'Gone quiet', cls: 'status-badge',
                style: 'background:var(--muted);color:var(--muted-foreground)' },
  'on-track': { label: 'On track',   cls: 'status-badge completed' },
  'one-time': { label: 'One-time',   cls: 'status-badge',
                style: 'background:var(--muted);color:var(--faint)' },
};

// Each load takes a ticket; only the newest may draw. Typing in the search box
// fires several loads, and the unfiltered one can come back last - the table
// then showed everyone while the box said one phone number, and an entry made
// from that table went onto the wrong customer.
let _scotLoadSeq = 0;

async function loadScot() {
  const body = document.getElementById('scotBody');
  if (!body) return;
  const q = (document.getElementById('scotSearch').value || '').trim();
  const status = document.getElementById('scotFilter').value;
  const ticket = ++_scotLoadSeq;
  const fm = status === 'never' ? 'never' : 'customers';

  let d;
  try {
    d = await api('/api/scot?q=' + encodeURIComponent(q) + '&status=' + encodeURIComponent(status)
      + '&f=' + encodeURIComponent(JSON.stringify(SCOT_F[fm])) + '&sort=' + encodeURIComponent(SCOT_SORT[fm]));
    if (ticket !== _scotLoadSeq) return;     // a newer load is on its way
  } catch (e) {
    if (ticket !== _scotLoadSeq) return;
    body.innerHTML = '<tr><td colspan="12" class="empty">Could not load — '
      + dtEscape(e.message || 'error') + '</td></tr>';
    return;
  }

  const n = v => Number(v || 0).toLocaleString('en-IN');
  // Stored as the two-letter code; shown as the country's name.
  let regionName = null;
  try { regionName = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (_) { /* shows the code */ }
  const country = c => {
    if (!c) return '\u2014';
    try { return (regionName && regionName.of(c)) || c; } catch (_) { return c; }
  };
  const inr = v => '₹' + n(v);
  const when = s => (s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-IN',
    { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

  // The counts are what the page is for, so they double as the filter. They
  // were five boxed cards, which is a lot of chrome for five numbers; this is
  // the tab strip the rest of the app already uses.
  const tabs = document.getElementById('scotTabs');
  if (tabs) {
    const cur = document.getElementById('scotFilter').value;
    const tab = (key, label) =>
      '<div class="lv-tab' + (cur === key ? ' active' : '') + '"'
      + ' onclick="scotPick(\'' + key + '\')">' + label
      + '<span class="lv-tab-badge">' + n(d.counts[key === '' ? 'all' : key]) + '</span></div>';
    tabs.innerHTML = tab('', 'Everyone') + tab('overdue', 'Overdue')
      + tab('due', 'Due soon') + tab('gone', 'Gone quiet')
      + tab('on-track', 'On track') + tab('one-time', 'One-time')
      + tab('abroad', 'Outside India') + tab('never', 'Never ordered');
  }

  window._scotRows = d.rows;
  // The two lists have different columns, each with its own filter button.
  const head = document.getElementById('scotHead');
  if (head) head.innerHTML = scotHeadHtml(d.mode === 'never' ? 'never' : 'customers');
  scotDrawFilterNote(d.mode === 'never' ? 'never' : 'customers');
  if (d.mode === 'never') return scotDrawNever(d, body, { n, country, when });
  const note = document.getElementById('scotNote');
  if (note) {
    note.textContent = (d.rows.length < d.total
      ? 'first ' + n(d.rows.length) + ' of ' + n(d.total)
      : n(d.total) + ' customers')
      + ' · lifetime figures, all years'
      + (d.sheet && d.sheet.scot ? ' · Google Sheet updated ' + d.sheet.scot + ' IST' : '');
  }

  if (!d.rows.length) {
    body.innerHTML = '<tr><td colspan="12" class="empty">Nobody matches that.</td></tr>';
    return;
  }

  body.innerHTML = d.rows.map((r, i) => {
    const look = SCOT_LOOK[r.status] || SCOT_LOOK['on-track'];
    // How late, in their own rhythm — "28 days late" means more to someone
    // who buys fortnightly than a raw date does.
    const late = (r.gap != null && r.daysSince != null) ? r.daysSince - r.gap : null;
    return '<tr>'
      + '<td><div style="font-weight:600">' + dtEscape(r.name) + '</div>'
      + '<div style="font-size:11.5px;color:var(--muted-foreground)">' + dtEscape(r.phone) + '</div></td>'
      + '<td>' + dtEscape(r.city || '—') + '</td>'
      + '<td>' + dtEscape(country(r.country)) + '</td>'
      + '<td><span class="' + look.cls + '"'
      + (look.style ? ' style="' + look.style + '"' : '') + '>' + look.label + '</span>'
      + (late > 0 ? '<div style="font-size:11px;color:var(--muted-foreground);margin-top:3px">'
         + n(late) + ' days late</div>' : '')
      + '</td>'
      + '<td style="text-align:right">' + n(r.orders) + '</td>'
      + '<td style="text-align:right">' + n(r.units) + '</td>'
      + '<td style="text-align:right;font-weight:600">' + inr(r.value) + '</td>'
      + '<td style="white-space:nowrap">' + when(r.lastOrder)
      + (r.daysSince != null ? '<div style="font-size:11px;color:var(--muted-foreground)">'
         + n(r.daysSince) + ' days ago</div>' : '')
      + '</td>'
      + '<td style="white-space:nowrap">' + when(r.callOn)
      + (r.gap ? '<div style="font-size:11px;color:var(--muted-foreground)">buys every '
         + n(r.gap) + ' days</div>' : '')
      + '</td>'
      + scContactCell(r, i, 'whatsapp') + scContactCell(r, i, 'email') + scContactCell(r, i, 'call')
      + '</tr>';
  }).join('');
}

// ══════════════════════════════════════════════════════
// SCOT contact log: WhatsApp, Email and Calling
//
// Three columns beside "Call on", each showing only ITS OWN latest entry, so a
// newer WhatsApp never hides an older email. Clicking one opens a popup with
// the form and the whole history of that channel for that customer.
// ══════════════════════════════════════════════════════
const SC_CH = {
  whatsapp: { label: 'WhatsApp', icon: '\u{1F4AC}', msg: 'Message sent', noun: 'message' },
  email:    { label: 'Email',    icon: '✉️', msg: 'Message / what was sent', noun: 'email' },
  call:     { label: 'Calling',  icon: '\u{1F4DE}', msg: 'What was discussed', noun: 'call' },
};
const scDate = (iso) => (iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN',
  { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const scPlural = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
let SC = { phone: '', name: '', row: null, channel: 'whatsapp', files: [], uploading: 0, data: null };

function scContactCell(r, i, ch) {
  const c = (r.contacts || {})[ch];
  const meta = SC_CH[ch];
  const base = '<td style="cursor:pointer;min-width:150px;max-width:210px" onclick="scotOpenContact(' + i + ",'" + ch + "')\">";
  if (!c) {
    return base + '<span style="color:var(--brand-deep);font-size:12.5px;font-weight:600">'
      + meta.icon + ' + Add</span></td>';
  }
  const next = (ch === 'call' && c.nextCall)
    ? '<div style="font-size:11px;color:var(--brand-deep);margin-top:2px">Next call ' + dtEscape(scDate(c.nextCall)) + '</div>' : '';
  return base + '<div style="font-weight:600;white-space:nowrap">' + meta.icon + ' ' + dtEscape(scDate(c.date))
    + ' <span style="font-weight:500;font-size:11px;color:var(--muted-foreground)">· '
    + dtEscape(scPlural(c.count, meta.noun)) + '</span></div>'
    + '<div style="font-size:12px;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="'
    + dtEscape(c.text) + '">' + dtEscape(c.text || '—') + '</div>'
    + next + '</td>';
}

function scotOpenContact(i, ch) {
  const r = (window._scotRows || [])[i];
  if (!r) return;
  SC = { phone: r.phone, name: r.name, row: r, channel: ch, files: [], uploading: 0, data: null };
  const meta = SC_CH[ch];
  document.getElementById('scTitle').textContent = meta.icon + ' ' + meta.label;
  // A never-ordered prospect is filed under their phone, or their Shopify id
  // when they have none - which is no use to show; the email is.
  const reach = r.phoneShow !== undefined ? (r.phoneShow || r.email || 'no phone or email') : r.phone;
  document.getElementById('scSub').textContent = r.name + ' · ' + reach;
  document.getElementById('scMsgLabel').textContent = meta.msg;
  document.getElementById('scCount').textContent = 'Loading…';
  document.getElementById('scHistory').innerHTML = '';
  document.getElementById('scErr').style.display = 'none';
  scResetForm();
  document.getElementById('scContactModal').classList.add('open');
  scLoadHistory();
}

async function scLoadHistory() {
  const box = document.getElementById('scHistory');
  let d;
  try { d = await api('/api/scot/contacts?phone=' + encodeURIComponent(SC.phone)); }
  catch (e) { d = { error: e.message || 'error' }; }
  if (d.error) { box.innerHTML = '<div style="color:#b91c1c;font-size:13px">' + dtEscape(d.error) + '</div>'; return; }
  SC.data = d;
  const ch = SC.channel, list = d.entries[ch] || [], meta = SC_CH[ch];
  document.getElementById('scCount').textContent = list.length
    ? 'Total so far: ' + scPlural(list.length, meta.noun) : 'Nothing logged yet';
  if (!list.length) {
    box.innerHTML = '<div style="font-size:13px;color:var(--faint);padding:6px 0">No ' + meta.noun + 's logged for this customer yet.</div>';
    return;
  }
  box.innerHTML = list.map((e, k) => {
    const files = (e.files || []).map(f => '<a href="' + dtEscape(f.url) + '" target="_blank" rel="noopener" '
      + 'style="font-size:12px;color:var(--brand-deep);text-decoration:none;margin-right:10px">\u{1F4CE} ' + dtEscape(f.name) + '</a>').join('');
    const part = (label, text) => text
      ? '<div style="font-size:13px;margin-top:5px;white-space:pre-wrap"><span style="font-size:11px;font-weight:700;'
        + 'color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.05em">' + label + '</span> ' + dtEscape(text) + '</div>' : '';
    return '<div style="border:1px solid var(--border);border-radius:10px;padding:10px 14px;margin-bottom:8px'
      + (k === 0 ? ';background:var(--brand-tint)' : '') + '">'
      + '<div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline">'
      + '<b style="font-size:13.5px">' + dtEscape(scDate(e.date)) + (k === 0 ? ' <span style="font-size:10.5px;font-weight:700;color:var(--brand-deep)">LATEST</span>' : '') + '</b>'
      + '<span style="white-space:nowrap"><button class="action-btn" onclick="scEdit(' + e.id + ')">Edit</button>'
      + '<button class="action-btn delete" style="margin-left:6px" onclick="scDelete(' + e.id + ')">Delete</button></span></div>'
      + (e.email ? '<div style="font-size:12px;color:var(--muted-foreground);margin-top:3px">To: ' + dtEscape(e.email) + '</div>' : '')
      + part(ch === 'call' ? 'Discussed' : 'Sent', e.message)
      + part('Reply', e.reply)
      + (e.nextCall ? '<div style="font-size:12.5px;margin-top:5px;color:var(--brand-deep)">Next call: ' + dtEscape(scDate(e.nextCall)) + '</div>' : '')
      + (files ? '<div style="margin-top:6px">' + files + '</div>' : '')
      + '<div style="font-size:11px;color:var(--faint);margin-top:6px">By ' + dtEscape(e.by || '—')
      + ' · added ' + dtEscape(e.at) + ' · <b>last updated ' + dtEscape(e.updated) + '</b></div>'
      + '</div>';
  }).join('');
}

// Empties the form for a new entry. The date starts as today (India's), and
// the email as the one on file unless that is the placeholder Shopify wrote.
function scResetForm() {
  const ch = SC.channel;
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const have = SC.row && SC.row.email && !/noemail|^sfy@/i.test(SC.row.email) ? SC.row.email : '';
  document.getElementById('scEditId').value = '';
  document.getElementById('scDate').value = today;
  document.getElementById('scEmail').value = ch === 'email' ? have : '';
  document.getElementById('scNext').value = '';
  document.getElementById('scMessage').value = '';
  document.getElementById('scReply').value = '';
  document.getElementById('scFile').value = '';
  SC.files = [];
  scDrawFiles();
  document.getElementById('scEmailWrap').style.display = ch === 'email' ? '' : 'none';
  document.getElementById('scNextWrap').style.display = ch === 'call' ? '' : 'none';
  document.getElementById('scReplyWrap').style.display = ch === 'call' ? 'none' : '';
  document.getElementById('scFilesWrap').style.display = ch === 'call' ? 'none' : '';
  document.getElementById('scFormTitle').textContent = 'Add an entry';
  document.getElementById('scSave').textContent = 'Save entry';
  document.getElementById('scCancelEdit').style.display = 'none';
}

function scEdit(id) {
  const e = ((SC.data && SC.data.entries[SC.channel]) || []).find(x => x.id === id);
  if (!e) return;
  document.getElementById('scErr').style.display = 'none';
  document.getElementById('scEditId').value = e.id;
  document.getElementById('scDate').value = e.date;
  document.getElementById('scEmail').value = e.email || '';
  document.getElementById('scNext').value = e.nextCall || '';
  document.getElementById('scMessage').value = e.message;
  document.getElementById('scReply').value = e.reply;
  SC.files = (e.files || []).map(f => ({ name: f.name, url: f.url }));
  scDrawFiles();
  document.getElementById('scFormTitle').textContent = 'Editing the entry of ' + scDate(e.date);
  document.getElementById('scSave').textContent = 'Save changes';
  document.getElementById('scCancelEdit').style.display = '';
  document.getElementById('scMessage').focus();
}

function scDrawFiles() {
  const box = document.getElementById('scFileList');
  box.innerHTML = SC.files.map((f, k) =>
    '<span style="display:inline-flex;align-items:center;gap:6px;font-size:12px;background:var(--muted);'
    + 'border:1px solid var(--border);border-radius:999px;padding:3px 10px">\u{1F4CE} ' + dtEscape(f.name)
    + ' <a href="#" onclick="scDropFile(' + k + ');return false" style="color:#b91c1c;text-decoration:none" title="Remove">✕</a></span>').join('')
    + (SC.uploading ? '<span style="font-size:12px;color:var(--muted-foreground)">Uploading…</span>' : '');
}
function scDropFile(k) { SC.files.splice(k, 1); scDrawFiles(); }

async function scFilesPicked(input) {
  const err = document.getElementById('scErr');
  err.style.display = 'none';
  const picked = [...input.files];
  input.value = '';
  for (const f of picked) {
    if (f.size > 4 * 1024 * 1024) {
      err.textContent = '"' + f.name + '" is over 4 MB, so it was not attached.';
      err.style.display = 'block';
      continue;
    }
    SC.uploading++; scDrawFiles();
    try {
      const fd = new FormData();
      fd.append('file', f, f.name);
      const headers = {};
      const token = localStorage.getItem('authToken');
      if (token) headers['Authorization'] = 'Bearer ' + token;
      const up = await fetch('/api/scot/attachment', { method: 'POST', credentials: 'include', headers, body: fd });
      let j = {};
      try { j = await up.json(); } catch (_) { /* a non-JSON error page */ }
      if (!up.ok || j.error || !j.url) throw new Error(j.error || 'Upload failed (' + up.status + ').');
      SC.files.push({ name: j.name || f.name, url: j.url });
    } catch (e) {
      err.textContent = 'Not attached — ' + e.message;
      err.style.display = 'block';
    } finally { SC.uploading--; scDrawFiles(); }
  }
}

async function scSave(btn) {
  const err = document.getElementById('scErr');
  err.style.display = 'none';
  if (SC.uploading) { err.textContent = 'A file is still uploading — give it a moment.'; err.style.display = 'block'; return; }
  const val = (id) => document.getElementById(id).value.trim();
  const id = val('scEditId');
  const body = {
    phone: SC.phone, channel: SC.channel, date: val('scDate'), email: val('scEmail'),
    message: val('scMessage'), reply: val('scReply'), nextCall: val('scNext'), files: SC.files,
  };
  const done = hrmBusy(btn, 'Saving…');
  try {
    const r = id ? await api('/api/scot/contacts/' + id, 'PUT', body) : await api('/api/scot/contacts', 'POST', body);
    if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
    showToast('✅ Saved');
    scResetForm();
    await scLoadHistory();
    loadScot();                       // the column behind the popup shows the new latest
  } finally { done(); }
}

async function scDelete(id) {
  if (!await uiConfirm('Delete this entry? This cannot be undone.')) return;
  const r = await api('/api/scot/contacts/' + id, 'DELETE');
  if (r.error) return showToast('⚠️ ' + r.error);
  showToast('✅ Deleted');
  if (document.getElementById('scEditId').value === String(id)) scResetForm();
  await scLoadHistory();
  loadScot();
}

function scotPick(key) {
  document.getElementById('scotFilter').value = key;
  scotFilterClose();
  loadScot();
}

// ══════════════════════════════════════════════════════
// SCOT column filters - a ▾ on every column, as in Google Sheets.
// The filters are applied by the server, so they cover every customer, not
// just the 1,500 on the page. Each list (customers, never ordered) keeps its
// own filters and sort.
// ══════════════════════════════════════════════════════
let SCOT_F = { customers: {}, never: {} }, SCOT_SORT = { customers: '', never: '' };
// [key, label, type, right-aligned]
const SCOT_COLS = {
  customers: [
    ['name', 'Customer', 'text'], ['city', 'City', 'list'], ['country', 'Country', 'list'], ['status', 'Status', 'status'],
    ['orders', 'Orders', 'range', 1], ['units', 'Units', 'range', 1], ['value', 'Lifetime', 'range', 1],
    ['last_order', 'Last order', 'date'], ['call_on', 'Call on', 'date'],
    ['whatsapp', 'WhatsApp', 'has'], ['email', 'Email', 'has'], ['call', 'Calling', 'has'],
  ],
  never: [
    ['name', 'Customer', 'text'], ['emailtext', 'Email', 'text'], ['city', 'City', 'list'], ['country', 'Country', 'list'],
    ['signed_up', 'Signed up', 'date'], ['mkt', 'Marketing', 'mkt'],
    ['whatsapp', 'WhatsApp', 'has'], ['email', 'Email', 'has'], ['call', 'Calling', 'has'],
  ],
};
const SCOT_SORTABLE = ['text', 'list', 'range', 'date'];
const scotMode = () => (document.getElementById('scotFilter').value === 'never' ? 'never' : 'customers');
const scotColOn = (mode, key) => key === 'mkt'
  ? !!(SCOT_F[mode].mkt_email || SCOT_F[mode].mkt_sms) : SCOT_F[mode][key] !== undefined;

function scotHeadHtml(mode) {
  const sort = SCOT_SORT[mode];
  return '<tr>' + SCOT_COLS[mode].map(([key, label, type, right]) => {
    const on = scotColOn(mode, key);
    const arrow = sort === key ? ' ↑' : sort === '-' + key ? ' ↓' : '';
    return '<th style="white-space:nowrap' + (right ? ';text-align:right' : '') + '">' + label + arrow
      + ' <button type="button" onclick="scotFilterOpen(event,\'' + key + '\')" title="Filter / sort"'
      + ' style="border:1px solid ' + (on ? 'var(--brand-deep)' : 'transparent') + ';background:' + (on ? 'var(--brand-deep)' : 'transparent')
      + ';color:' + (on ? '#fff' : 'var(--muted-foreground)') + ';border-radius:5px;padding:0 4px;font-size:10px;cursor:pointer;line-height:16px">▾</button></th>';
  }).join('') + '</tr>';
}

function scotDrawFilterNote(mode) {
  const el = document.getElementById('scotFilterNote');
  if (!el) return;
  const n = SCOT_COLS[mode].filter(([k]) => scotColOn(mode, k)).length;
  el.innerHTML = n || SCOT_SORT[mode]
    ? '<b style="color:var(--brand-deep)">' + (n ? n + ' filter' + (n === 1 ? '' : 's') + ' on' : 'Sorted') + '</b> · '
      + '<a href="#" onclick="scotClearFilters();return false" style="color:var(--brand-deep)">Clear all</a>'
    : '';
}

function scotClearFilters() {
  const mode = scotMode();
  SCOT_F[mode] = {}; SCOT_SORT[mode] = '';
  scotFilterClose();
  loadScot();
}

let SCOT_POP = null;   // { mode, key, type, sel:Set }
function scotFilterClose() {
  const pop = document.getElementById('scotFilterPop');
  if (pop) pop.style.display = 'none';
  SCOT_POP = null;
}
document.addEventListener('mousedown', (e) => {
  const pop = document.getElementById('scotFilterPop');
  if (SCOT_POP && pop && !pop.contains(e.target) && !(e.target.closest && e.target.closest('#scotHead button'))) scotFilterClose();
});

function scotFilterOpen(ev, key) {
  ev.stopPropagation();
  const mode = scotMode();
  const col = SCOT_COLS[mode].find(c => c[0] === key);
  if (!col) return;
  const [, label, type] = col;
  const pop = document.getElementById('scotFilterPop');
  if (SCOT_POP && SCOT_POP.key === key && pop.style.display !== 'none') return scotFilterClose();
  const cur = SCOT_F[mode][key];
  SCOT_POP = { mode, key, type, sel: new Set(Array.isArray(cur) ? cur : []) };
  const lab = (t) => '<div style="font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin:8px 0 4px">' + t + '</div>';
  let h = '<div style="font-weight:700;margin-bottom:4px">' + dtEscape(label) + '</div>';
  if (SCOT_SORTABLE.includes(type)) {
    const words = type === 'range' ? ['Smallest first', 'Largest first'] : type === 'date' ? ['Oldest first', 'Newest first'] : ['Sort A → Z', 'Sort Z → A'];
    const s = SCOT_SORT[mode];
    const sb = (dir, w) => '<button type="button" class="btn btn-outline" style="padding:4px 10px;font-size:12px;'
      + (s === dir + key ? 'background:var(--brand-tint);border-color:var(--brand-deep)' : '') + '" onclick="scotSortBy(\'' + dir + key + '\')">' + w + '</button>';
    h += '<div style="display:flex;gap:6px;margin:6px 0 4px">' + sb('', words[0]) + sb('-', words[1]) + '</div>';
  }
  if (type === 'text') {
    h += lab('Contains') + '<input type="text" id="scfText" value="' + dtEscape(cur || '') + '" placeholder="Type to match" style="width:100%"'
      + ' onkeydown="if(event.key===\'Enter\')scotFilterApply()"/>';
  } else if (type === 'list') {
    h += lab('Filter by values') + '<input type="text" id="scfSearch" placeholder="Search" style="width:100%" oninput="scotFilterValuesDebounced()"/>'
      + '<div style="display:flex;justify-content:space-between;font-size:12px;margin:6px 0">'
      + '<a href="#" onclick="scotFilterAll(true);return false" style="color:var(--brand-deep)">Select all shown</a>'
      + '<a href="#" onclick="scotFilterAll(false);return false" style="color:var(--brand-deep)">Clear</a></div>'
      + '<div id="scfList" style="max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px 6px">Loading…</div>';
  } else if (type === 'status') {
    const names = { overdue: 'Overdue', due: 'Due soon', gone: 'Gone quiet', 'on-track': 'On track', 'one-time': 'One-time' };
    h += lab('Show only') + Object.entries(names).map(([v, n]) => '<label style="display:flex;gap:8px;align-items:center;font-weight:400;text-transform:none;letter-spacing:0;margin:3px 0;cursor:pointer">'
      + '<input type="checkbox" value="' + v + '"' + (SCOT_POP.sel.has(v) ? ' checked' : '') + ' onchange="scotFilterTick(this)" style="width:15px;height:15px"/>' + n + '</label>').join('');
  } else if (type === 'range') {
    h += lab('Between') + '<div style="display:flex;gap:6px"><input type="number" id="scfMin" placeholder="Min" value="' + dtEscape(cur && cur.min != null ? cur.min : '') + '" style="width:100%"/>'
      + '<input type="number" id="scfMax" placeholder="Max" value="' + dtEscape(cur && cur.max != null ? cur.max : '') + '" style="width:100%"/></div>';
  } else if (type === 'date') {
    h += lab('From') + '<input type="date" id="scfFrom" value="' + dtEscape(cur && cur.from || '') + '" style="width:100%"/>'
      + lab('To') + '<input type="date" id="scfTo" value="' + dtEscape(cur && cur.to || '') + '" style="width:100%"/>';
  } else if (type === 'has') {
    const v = cur || '';
    h += lab('Show') + [['', 'Everyone'], ['yes', 'Has an entry'], ['no', 'No entry yet']].map(([k, n]) =>
      '<label style="display:flex;gap:8px;align-items:center;font-weight:400;text-transform:none;letter-spacing:0;margin:3px 0;cursor:pointer">'
      + '<input type="radio" name="scfHas" value="' + k + '"' + (v === k ? ' checked' : '') + ' style="width:15px;height:15px"/>' + n + '</label>').join('');
  } else if (type === 'mkt') {
    const sel = (id, v) => '<select id="' + id + '" style="width:100%"><option value="">Any</option><option value="yes"' + (v === 'yes' ? ' selected' : '')
      + '>Said yes ✓</option><option value="no"' + (v === 'no' ? ' selected' : '') + '>Said no ✕</option></select>';
    h += lab('Email marketing') + sel('scfMktEmail', SCOT_F[mode].mkt_email) + lab('SMS marketing') + sel('scfMktSms', SCOT_F[mode].mkt_sms);
  }
  h += '<div style="display:flex;justify-content:space-between;margin-top:12px">'
    + '<button type="button" class="btn btn-outline" style="padding:5px 12px;font-size:12.5px" onclick="scotFilterClear()">Clear</button>'
    + '<button type="button" class="btn btn-primary" style="padding:5px 14px;font-size:12.5px" onclick="scotFilterApply()">Apply</button></div>';
  pop.innerHTML = h;
  const r = ev.currentTarget.getBoundingClientRect();
  pop.style.display = 'block';
  pop.style.top = Math.min(window.innerHeight - 20 - pop.offsetHeight, r.bottom + 6) + 'px';
  pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.left - 120)) + 'px';
  if (type === 'list') scotFilterValues();
  const first = pop.querySelector('input[type=text],input[type=number],input[type=date]');
  if (first) first.focus();
}

let _scfTimer = null;
function scotFilterValuesDebounced() { clearTimeout(_scfTimer); _scfTimer = setTimeout(scotFilterValues, 250); }
async function scotFilterValues() {
  const P = SCOT_POP;
  if (!P || P.type !== 'list') return;
  const q = (document.getElementById('scfSearch') || {}).value || '';
  let rows = [];
  try { rows = await api('/api/scot/values?col=' + P.key + '&mode=' + P.mode + '&q=' + encodeURIComponent(q)); } catch (_) { /* leave the list empty */ }
  if (SCOT_POP !== P) return;
  let rn = null;
  try { rn = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (_) { /* codes */ }
  const show = (v) => !v ? '(blank)' : P.key === 'country' ? ((rn && (() => { try { return rn.of(v); } catch (_) { return v; } })()) || v) : v;
  P.shown = (Array.isArray(rows) ? rows : []).map(r => r.v);
  // Ticked values stay listed even when the search would hide them.
  const extra = [...P.sel].filter(v => !P.shown.includes(v));
  const list = document.getElementById('scfList');
  list.innerHTML = [...extra.map(v => ({ v, n: null })), ...(Array.isArray(rows) ? rows : [])].map(r =>
    '<label style="display:flex;gap:8px;align-items:center;font-weight:400;text-transform:none;letter-spacing:0;margin:3px 0;cursor:pointer">'
    + '<input type="checkbox" value="' + dtEscape(r.v) + '"' + (P.sel.has(r.v) ? ' checked' : '') + ' onchange="scotFilterTick(this)" style="width:15px;height:15px;flex:none"/>'
    + '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + dtEscape(show(r.v)) + '</span>'
    + (r.n != null ? '<span style="font-size:11px;color:var(--faint)">' + Number(r.n).toLocaleString('en-IN') + '</span>' : '') + '</label>').join('')
    || '<div style="color:var(--faint);font-size:12px;padding:4px">Nothing matches.</div>';
}
function scotFilterTick(cb) { if (!SCOT_POP) return; cb.checked ? SCOT_POP.sel.add(cb.value) : SCOT_POP.sel.delete(cb.value); }
function scotFilterAll(on) {
  if (!SCOT_POP) return;
  (SCOT_POP.shown || []).forEach(v => (on ? SCOT_POP.sel.add(v) : SCOT_POP.sel.delete(v)));
  if (!on) SCOT_POP.sel.clear();
  document.querySelectorAll('#scfList input[type=checkbox]').forEach(cb => { cb.checked = SCOT_POP.sel.has(cb.value); });
}
function scotSortBy(s) {
  const mode = scotMode();
  SCOT_SORT[mode] = SCOT_SORT[mode] === s ? '' : s;   // a second click takes it off
  scotFilterClose();
  loadScot();
}
function scotFilterClear() {
  const P = SCOT_POP;
  if (!P) return;
  if (P.key === 'mkt') { delete SCOT_F[P.mode].mkt_email; delete SCOT_F[P.mode].mkt_sms; }
  else delete SCOT_F[P.mode][P.key];
  scotFilterClose();
  loadScot();
}
function scotFilterApply() {
  const P = SCOT_POP;
  if (!P) return;
  const F = SCOT_F[P.mode];
  const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
  const set = (k, val) => { if (val === undefined) delete F[k]; else F[k] = val; };
  if (P.type === 'text') set(P.key, v('scfText') || undefined);
  else if (P.type === 'list' || P.type === 'status') set(P.key, P.sel.size ? [...P.sel] : undefined);
  else if (P.type === 'range') {
    const min = v('scfMin'), max = v('scfMax');
    set(P.key, min || max ? { min: min === '' ? null : Number(min), max: max === '' ? null : Number(max) } : undefined);
  } else if (P.type === 'date') {
    const from = v('scfFrom'), to = v('scfTo');
    set(P.key, from || to ? { from: from || null, to: to || null } : undefined);
  } else if (P.type === 'has') {
    const r = document.querySelector('input[name=scfHas]:checked');
    set(P.key, r && r.value ? r.value : undefined);
  } else if (P.type === 'mkt') {
    set('mkt_email', v('scfMktEmail') || undefined);
    set('mkt_sms', v('scfMktSms') || undefined);
  }
  scotFilterClose();
  loadScot();
}

// "Never ordered": Shopify accounts with no order. No spend or rhythm to show,
// so the columns are who they are, when they signed up, and whether they said
// yes to marketing - the thing that decides whether to message them at all.
function scotDrawNever(d, body, f) {
  const note = document.getElementById('scotNote');
  if (note) {
    note.textContent = (d.rows.length < d.total
      ? 'first ' + f.n(d.rows.length) + ' of ' + f.n(d.total)
      : f.n(d.total) + ' people')
      + ' · signed up on Shopify, never ordered · newest first'
      + (d.asOf ? ' · updated ' + d.asOf + ' IST' : '');
  }
  if (!d.rows.length) {
    body.innerHTML = '<tr><td colspan="9" class="empty">Nobody matches that.</td></tr>';
    return;
  }
  const chip = (label, yes) => yes == null ? ''
    : '<span class="status-badge' + (yes ? ' completed' : '') + '" style="margin-right:4px'
      + (yes ? '' : ';background:var(--muted);color:var(--faint)') + '">' + label + (yes ? ' ✓' : ' ✕') + '</span>';
  body.innerHTML = d.rows.map((r, i) => '<tr>'
    + '<td><div style="font-weight:600">' + dtEscape(r.name) + '</div>'
    + '<div style="font-size:11.5px;color:var(--muted-foreground)">' + dtEscape(r.phoneShow || 'no phone') + '</div></td>'
    + '<td style="max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + dtEscape(r.email) + '">'
    + dtEscape(r.email || '—') + '</td>'
    + '<td>' + dtEscape(r.city || '—') + '</td>'
    + '<td>' + dtEscape(f.country(r.country)) + '</td>'
    + '<td style="white-space:nowrap">' + f.when(r.signedUp) + '</td>'
    + '<td style="white-space:nowrap">' + (chip('Email', r.acceptsEmail) + chip('SMS', r.acceptsSms) || '—') + '</td>'
    + scContactCell(r, i, 'whatsapp') + scContactCell(r, i, 'email') + scContactCell(r, i, 'call')
    + '</tr>').join('');
}
