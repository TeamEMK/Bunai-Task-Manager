# CHANGES.md

Read this file first in every session. Use the Project Map below to find the relevant files before touching anything. Only scan the whole codebase when the Map has no entry for the area you need.

## Rules

- Before editing a file, read its current content and confirm the Map below is still correct for that area.
- After every change: add a Change Log entry at the top (newest first) and update the Project Map / Known Issues if anything in them changed.
- Never write secrets, keys, passwords or customer data in this file.
- No emojis, no AI/tool mentions, no Co-authored-by lines in code, comments or commits.
- Never push to git without explicit approval first (ask before every push, even to the BTM branch; `main` only on an explicit "merge" instruction).
- Test locally against `bunai_local` (MySQL copy), not the production DB, unless a fix is deliberately targeted at prod.

## Change Log

<!-- Newest entry on top. Template:
### YYYY-MM-DD — short title
- Type: feature | fix | refactor | chore
- What:
- Why:
- Files:
- DB/API impact:
- Risks:
- How to test:
- Status: done | in progress | blocked
-->

### 2026-12-14 — IMS: Net Sales window/date/channel dropdowns did nothing on first load
- Type: fix
- What: `currentTab` defaulted to `'dashboard'` even though the Net Sales tab is the one marked active in the HTML and loaded directly by `window.onload`. Changing the "Sales: last N days" window, a custom date range, or the channel dropdown calls `loadCurrentTab()`, which read the stale `currentTab` and silently refreshed the hidden Dashboard tab instead of Net Sales — so the visible numbers never changed until the user clicked a tab button at least once. Fixed by defaulting `currentTab` to `'netsales'`.
- Why: User reported the Net Sales numbers not changing when switching the "Sales: last 7 days" dropdown or dates.
- Files: `frontend/ims-app/index.html` (line ~905)
- DB/API impact: none — confirmed via direct calls to `/api/ims/getNetSalesData` with different `X-IMS-Window`/`X-IMS-Channel`/custom-date headers that the backend (`backend/src/services/imsData.js`) already computed correct, different totals per window; the bug was frontend-only.
- Risks: low, one-line default change; only affects which tab a global variable initializes to.
- How to test: Verified end-to-end with Playwright against the local server/DB — loaded `/ims` fresh (no tab click), switched the window dropdown from "month to date" to "30 days", confirmed a new `/api/ims/getNetSalesData` request fired with the new window header and the Net Sales chips updated (Pieces sold 122 → 1,380, etc).
- Status: done

### 2026-12-14 — Bootstrap CHANGES.md and CLAUDE.md
- Type: chore
- What: Created this file and CLAUDE.md with the working-rules process (read CHANGES.md first, update it after every change).
- Why: Avoid re-explaining working rules in every new session; give Claude a durable map of the codebase.
- Files: CHANGES.md, CLAUDE.md
- DB/API impact: none
- Risks: none
- How to test: start a new session and ask "what are your working rules for this project?"
- Status: done

## Project Map

Backend is Node/Express under `backend/`, entry at `backend/src/app.js` (older top-level files in `backend/` like `backend/server.js`, `backend/ims.js`, `backend/*-sync.js` are legacy/standalone scripts, not part of the `src` app — check which is actually wired in before assuming). Frontend is static HTML/JS under `frontend/` (no build step observed), with a separate IMS mini-app at `frontend/ims-app/`.

| Area | Where | Notes |
|---|---|---|
| App entry / wiring | `backend/src/app.js`, `backend/src/routes/index.js` | Route mounting happens here |
| Config / env | `backend/src/config/index.js` | |
| DB pool / schema / migrations | `backend/src/db/pool.js`, `backend/src/db/schema.js`, `backend/src/db/migrations.js` | Views revert on every deploy — see memory `views-revert-on-every-deploy` |
| Auth | `backend/src/middleware/auth.js`, `backend/src/routes/auth.routes.js` | |
| IMS (inventory management) | `backend/src/routes/ims.routes.js`, `backend/src/services/imsData.js`, `frontend/ims-app/index.html` | Sale value, Net Sales tab, size popup |
| Stock / stock movement | `backend/src/routes/stock.routes.js`, `backend/src/routes/stockMovement.routes.js` | |
| Ageing | `backend/src/routes/ageing.routes.js` | Last-sale lookup — bounded single pass, see memory `db-clock-not-js-clock` |
| Returns / RTO | `backend/src/routes/returns.routes.js`, `backend/uni-returns-sync.js` | Unicommerce returns module — DONE & live (Vinculum extra-modules project) |
| Orders sync (Vinculum / Unicommerce) | `backend/vinculum-sync.js`, `backend/vinculum.js`, `backend/unicommerce-sync.js`, `backend/unicommerce.js`, `backend/uni-orders-sync.js`, `backend/orders-sync.js` | Vinculum → Unicommerce migration in progress, see memory `vinculum-to-unicommerce-migration`; order date timezone differs by source (IST vs UTC) |
| Shopify sync | `backend/shopify-sync.js`, `backend/shopify.js`, `backend/shopify-prospects.js` | |
| Challan / GRN / QC | `backend/src/services/challanPdf.js`, `backend/src/services/grnPdf.js`, `backend/src/routes/*` (check `ims.routes.js` / `stock.routes.js` for wiring) | Challan form hides QC columns until QC; GRN PDF added |
| Vendor PO | `backend/src/routes/vendorPo.routes.js`, `backend/src/services/vendorPoPdf.js` | Baazar-format PO |
| HR / HRM / attendance / leaves | `backend/src/routes/hr.routes.js`, `hrm.routes.js`, `hrsheet.routes.js`, `attendance.routes.js`, `leaves.routes.js`, `holidays.routes.js`; services `hrmBulk.js`, `hrmEmail.js`, `holidays.js` | Phase-1 scope for new HR employee-data section is locked but build is paused — see memory `hr-section-scope` |
| Joining / offer letters | `backend/src/routes/joining.routes.js`, `backend/src/services/offerLetter.js`, `backend/src/services/letterheadPdf.js`, `uploads/joining/` | |
| PMS / tasks / task chains / reminders | `backend/src/routes/pms.routes.js`, `tasks.routes.js`, `taskChains.routes.js`, `dailyTasks.routes.js`, `reminders.routes.js`; services `taskChain.js`, `taskReminder.js`, `checklistReminder.js`, `doerMatch.js` | Notification chain (WhatsApp + email + overdue reminders) — see memory `bunai-notification-chain` |
| WhatsApp / email notifications | `backend/src/services/whatsapp.js`, `backend/src/services/email.js` | |
| Content calendar / brand calendar | `backend/src/routes/contentCalendar.routes.js`, `backend/scripts/import-content-calendar.js`, `import-brand-calendar.js` | |
| Influencers | `backend/src/routes/influencers.routes.js`, `backend/scripts/migrate-influencer-sheet*.js` | |
| Compliance / approvals | `backend/src/routes/compliance.routes.js`, `approvals.routes.js` | |
| Samples / sample internal sync | `backend/src/routes/samples.routes.js`, `backend/scripts/sync-sample-internal.js` | |
| B2B / clients / vendors | `backend/src/routes/b2b.routes.js`, `clients.routes.js`, `vendors.routes.js`, `backend/src/services/b2bPartyBulk.js` | |
| Catalog | `backend/src/routes/catalog.routes.js` | |
| Transfers | `backend/src/routes/transfers.routes.js` | |
| Shipments | `backend/src/routes/shipments.routes.js` | Paging added |
| MIS / dashboard / SCOT sheet | `backend/src/routes/mis.routes.js`, `dashboard.routes.js`, `scot.routes.js`, `backend/scot-sheet.js`, `backend/scripts/migrate-scot-sheet.js` | |
| Mulmul cost | `backend/src/routes/mulmulCost.routes.js` | |
| Offers | `backend/src/routes/offer.routes.js` | |
| FMS (file/form management?) | `backend/src/routes/fms.routes.js`, services `fmsColumns.js`, `fmsDetect.js`, `fmsRepo.js`, `sheetIntrospect.js`, `sheetForms.routes.js` | |
| Warehouse / week plan | `backend/src/routes/warehouse.routes.js`, `weekPlan.routes.js` | |
| Prodcheck | `backend/src/routes/prodcheck.routes.js` | |
| Users | `backend/src/routes/users.routes.js` | |
| Google integration | `backend/src/services/google.js` | Sheets import/export, see `backend/scripts/import-*` and `export-vinculum-to-sheet.js` |
| PDF generation (general) | `backend/src/services/challanPdf.js`, `grnPdf.js`, `vendorPoPdf.js`, `letterheadPdf.js`, `offerLetter.js` | Fonts must be in `vercel.json` `includeFiles` or PDFs break on Vercel but work locally — see memory `vercel-misses-pdfkit-fonts` |
| Static asset serving | `backend/src/middleware/staticAssets.js` | |
| Utilities | `backend/src/utils/collections.js`, `dates.js`, `scores.js`, `sheetCells.js` | |
| Tests | `backend/tests/*.test.js`, runner `backend/tests/run.js` | |
| Frontend main app | `frontend/app.html`, `frontend/index.html` | No separate build step observed — verify before assuming a bundler |
| Frontend join page | `frontend/join.html` | Joining/offer flow UI |
| Deployment config | `vercel.json`, `railway.cron.json`, `RAILWAY-CRON-SETUP.md` | Cron runs 8x/day on Railway (every 3h on the IST hour) — see memory `bunai-sync-runs-8x-daily` |
| Backup scripts | `scripts/backup-db.ps1`, `scripts/install-backup-task.ps1` | |
| Secrets | `secrets/`, `.env`, `credentials.json` | Never print contents in chat or this file |
| Docs | `docs/DEPLOY.md`, `docs/IMS-SETUP.md`, `docs/VINCULUM-API-ACCESS-REQUEST.md`, `docs/VINCULUM-API-NOTES.md` | |

## Known Issues

- Views revert on every hand-applied deploy; must go through migrations, not manual SQL. (memory: `views-revert-on-every-deploy`)
- Vinculum inventory API now reads zero for every SKU post-migration to Unicommerce — any code still reading Vinculum inventory is stale. (memory: `vinculum-to-unicommerce-migration`)
- `order_date` timezone differs by source: Vinculum stores IST, Unicommerce stores UTC; naive `new Date()` handling shifts the day on both. (memory: `order-date-timezone-differs-by-source`)
- Sync start time must come from `SELECT NOW()` (DB clock), not JS `new Date()` — prod MySQL is UTC. (memory: `db-clock-not-js-clock`)
- PDF fonts work locally but fail on Vercel unless listed in `vercel.json` `includeFiles`. (memory: `vercel-misses-pdfkit-fonts`)
- Bunai source files are CRLF; exact-string patch tools can fail with a bare "not found" — check actual bytes, not `cat -A`. (memory: `bunai-files-are-crlf-cat-a-hides-it`)
- Heredoc/template-literal patches can silently eat regex escapes (`\s`, `\b`) — always read the patched line back. (memory: `heredoc-template-literal-eats-backslashes`)
- HR employee-data section: Phase-1 scope/model/access locked, but build paused — do not start coding it without re-confirming scope first. (memory: `hr-section-scope`)
- Of the 5 extra Vinculum modules requested, only Returns/RTO is done and live; PO, tracking, catalog, masters are pending. (memory: `vinculum-extra-modules-request`)
