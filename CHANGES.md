# CHANGES.md

Read this file first in every session. Use the Project Map below to find the relevant files before touching anything. Only scan the whole codebase when the Map has no entry for the area you need.

## Rules

- Before editing a file, read its current content and confirm the Map below is still correct for that area.
- After every change: add a Change Log entry at the top (newest first) and update the Project Map / Known Issues if anything in them changed.
- Never write secrets, keys, passwords or customer data in this file.
- No emojis, no AI/tool mentions, no Co-authored-by lines in code, comments or commits.
- Never push to git without explicit approval first (ask before every push, even to the BTM branch; `main` only on an explicit "merge" instruction).
- Test locally against `bunai_local` (MySQL copy), not the production DB, unless a fix is deliberately targeted at prod. But `.env` points Google Sheets/Drive integrations (Sample Style MIS, B2B import, etc.) at the *real* production sheets regardless — a local API test that creates/updates a sheet-backed row writes to the live sheet. Delete/clean up any such test row immediately (the app's own DELETE route also clears the sheet row).

## Change Log

### 2026-12-19 — Vendor Name: a "Blacklisted" option with a red mark
- Type: feature
- What: Added a "Blacklisted" checkbox to the Add/Edit Vendor form. Once ticked, the vendor shows a small red dot beside their name in the Vendor Name list, and a red "BLACKLISTED" badge next to their name when their detail view is opened. Tracked in Edit History like any other field (shows as "No" → "Yes").
- Why: Pooja asked over WhatsApp - wants blacklisted vendors visibly flagged in the Vendor Name section.
- Files: `backend/src/db/schema.js` (new `vendor_book.blacklisted` column, widened, default 0), `backend/src/routes/vendors.routes.js` (`fromBody`/`shape` read and return it, INSERT/UPDATE save it, added to the history `LOG_COLS` with a Yes/No `logShow`), `frontend/app.html` (checkbox in the vendor form), `frontend/assets/app.js` (`vbOpen`/`vbSave` read and send it; `vbDraw`'s list row shows the red dot; `vbView`'s title shows the red badge).
- DB/API impact: one additive column, default 0 (not blacklisted) for every existing vendor. No other page reads this flag - it does not block picking a blacklisted vendor on a PO or elsewhere, by design; scope was the Vendor Name section only, as asked.
- Risks: low, purely additive.
- How to test: Verified against the local server - created a vendor, confirmed `blacklisted: false` by default, then edited it to `true` and confirmed the list/detail view reflect it and the history shows "Blacklisted: No → Yes". Test vendor deleted afterward.
- Status: done

### 2026-12-18 — Mulmul Product Cost can now have a photo too
- Type: feature
- What: Added the same "Image" upload (a photo of the product, uploaded to Drive and shown as a thumbnail in the list) that Bunai and Vendor Product Cost already had, to Mulmul Product Cost as well. The backend already stored and returned `image_url` for any brand - only the form and the list were hiding it for Mulmul.
- Why: Client asked ("Add an option to add image in Mulmul Product Cost") over WhatsApp.
- Files: `frontend/app.html` (moved the Image upload field out of the Bunai/Vendor-only `#mcBunSum` block into its own always-visible block, shown for every brand), `frontend/assets/app.js` (the list's photo thumbnail no longer gated to `bun` only; `mcSave()` now always sends `image_url`, not only when `mcHasSummary()`).
- DB/API impact: none - `mulmul_costs.image_url` and the `/api/mulmul-costs/image` upload route already worked for any brand.
- Risks: low, UI-only change; no data migration needed.
- How to test: Verified against the local server - created a Mulmul product with an `image_url`, confirmed the detail GET and the list both return it. Test record deleted afterward.
- Status: done

### 2026-12-16 — Vendor PO form simplified: photos dropped, Fabric column added
- Type: feature
- What: Simplified the "New PO" particulars table per the client's actual process. Removed: the PO's own Front/Back image upload, the per-line photo picker, and the Barcode / HSN / Design No. / Qty-per-Set / MRP / Unit columns. Renamed "Particular *" to "Style No. *". Added a new "Fabric" column right after Style No. The PDF's items table was updated the same way (Style No., Fabric, Colour, Size, Ord. Qty., Rate, Basic Amount) so a new PO's printout matches what was actually entered.
- Why: The client's real line-item data for a PO is just the style, the fabric, colour/size and quantity/rate - the dropped fields were never filled in practice and the photo step duplicated the receive-goods QC photo already taken elsewhere.
- Files: `backend/src/db/schema.js` (new `vendor_po_lines.fabric` column, widened), `backend/src/routes/vendorPo.routes.js` (line parsing/validation/INSERT/SELECT include `fabric`; dropped fields are still accepted and stored if sent, so an older PO's saved lines still read back whole, but the form no longer asks for them), `backend/src/services/vendorPoPdf.js` (items table columns), `frontend/app.html` (Particulars table header/width; Front/Back image fields removed from the New PO modal), `frontend/assets/app.js` (`vpoLineHtml`/`vpoSave`/`vpoOpen`/`vpoRecalc` updated; the six now-unused photo-upload functions - `vpoPhotoCellHtml`, `vpoUploadPhoto`, `vpoLinePhoto`, `vpoShowPhoto`, `vpoPhotoPick`, `vpoPhotoClear` - deleted).
- DB/API impact: one additive column (`vendor_po_lines.fabric`). `POST`/`PUT /api/vendor-pos` lines no longer need `barcode`/`hsn`/`design_no`/`qty_per_set`/`mrp`/`unit`/`image_url`, and the PO body no longer needs `front_image`/`back_image` - all still accepted harmlessly if some other caller sends them. A PO made before this change still shows its stored photos and old field values when opened (the GET routes and PDF still read those columns), just not on the New PO form going forward.
- Risks: low - purely a form/PDF simplification, no data loss (dropped columns stay in the DB). The `/api/vendor-pos/image` upload endpoint is now unused by this form but left in place, harmless.
- How to test: Verified against the local server - created a vendor and a PO with a Style No., Fabric, Colour, Size, Qty and Rate (no photos, no barcode/HSN/etc.), confirmed the detail GET returns `fabric` correctly and the totals compute right, then downloaded the PDF and confirmed its table shows Style No./Fabric/Colour/Size/Ord. Qty./Rate/Basic Amount with no blank Barcode/HSN/MRP columns. Test PO and vendor deleted afterward.
- Status: done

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

### 2026-12-15 — Edit history ("who changed what, when") added to 4 more lists
- Type: feature
- What: Added the same "History" button Sample Style MIS already has to four more lists: Product Cost (Mulmul/Bunai/Vendor - one shared table, `mulmul_costs`), Vendor PO, Vendor Name, and Receiving (challan/GRN). Each shows every save as a timeline - who made it, when, and (for an edit) exactly which fields changed, old value → new value. A save that changes nothing writes no entry. Line-item tables (Product Cost's cost lines, Vendor PO's particulars, GRN's SKU lines) are not diffed line by line - same as Sample Style MIS, which has no equivalent either; only the record's own header fields are tracked. A vendor picked on a Vendor PO or a GRN shows by name in the diff, not as a bare id, resolved from whichever vendor_id (old or new) it actually is.
- Why: User asked for this everywhere Sample Style MIS has it; scoped first to the four areas worked on this session, with the rest of the app to follow.
- Files: `backend/src/services/editHistory.js` (new - `changesOf`/`logChange`/`historyRows`, a generic version of the comparison/logging logic `samples.routes.js` already had for itself, reused instead of copied four more times), `backend/src/db/schema.js` (four new log tables: `mulmul_cost_log`, `vendor_po_log`, `vendor_book_log`, `grn_log` - same shape as the existing `sample_style_log`), `backend/src/routes/mulmulCost.routes.js` / `vendorPo.routes.js` / `vendors.routes.js` / `ageing.routes.js` (log on add/edit/delete, new `GET .../:id/history` route each), `frontend/app.html` (one shared `#genHistModal` reused by all four, plus a `#vbMeta`/`#grnMeta` line each didn't have before), `frontend/assets/app.js` (`showHistory()` - one generic renderer instead of a fourth near-copy of `sampleHistory()` - and a "See history" link wired into each entity's edit modal), `frontend/assets/app.css` (`#genHistModal` needs its own higher z-index - see Risks).
- DB/API impact: four new tables, additive only. Four new `GET` endpoints (`/api/mulmul-costs/:id/history`, `/api/vendor-pos/:id/history`, `/api/vendors/:id/history`, `/api/ageing/grns/:id/history`).
- Risks: low, but one real bug was caught and fixed in testing, worth flagging for the next list this is added to: (1) a date column (e.g. `po_date`, `receive_date`) comes back from MySQL as a JS `Date` object unless the query itself does `DATE_FORMAT(...)` - read raw, it diffs/displays as `"Tue Dec 15 2026 00:00:00 GMT+0530 (India Standard Time)"` instead of `"2026-12-15"`; both `vendorPo.routes.js` and `ageing.routes.js` format their date columns explicitly in the "existing" query for this reason. (2) `showHistory()` opens `#genHistModal` *from inside* another already-open modal (the Product Cost/Vendor PO/Vendor Name/GRN edit form) - every `.modal-overlay` shares one `z-index:1000`, so with two open at once the one later in `app.html`'s markup paints on top regardless of which opened second, silently swallowing every click on the other. Sample Style MIS's own history modal happens to sit later in the file than its edit modal, so it was never affected; `#genHistModal` needed an explicit higher z-index to not depend on that same luck.
- How to test: Verified against the local server for all four entities - created a record, edited it (confirming the right fields show as changed, with the before-fix date bug reproduced and then fixed), and for GRN also did the Pending QC → Done transition and a vendor reassignment (confirmed the vendor shows by name on both sides of the change, not as a raw id). Then confirmed with Playwright that each edit modal's "See history" link opens `#genHistModal` on top with the correct title and content, and that it can be closed again without clicking through to the parent modal underneath. All test records deleted afterward.
- Status: done

### 2026-12-15 — Every native browser popup replaced with the app's own styled dialog
- Type: feature
- What: Replaced all ~44 uses of the browser's native `confirm()`, `alert()` and `prompt()` (the ugly "mis.bunai.in says" box) across the app with the app's own styled equivalents:
  - `uiConfirm(message, { okLabel, danger })` — a yes/no question (used for every Delete/Remove and a handful of non-destructive confirms like "Send the offer letter?"), returns a Promise resolving `true`/`false`. The OK button is red ("btn-danger") by default, matching what a native `confirm()` for a delete implied; pass `{ danger: false }` for a non-destructive confirm (e.g. upload, send), and `{ okLabel: '...' }` to rename the button (e.g. "Send", "Save anyway").
  - `uiPrompt(message, defaultValue)` — one line of text with OK/Cancel, returns a Promise resolving the typed text, or `null` on Cancel (never `''` for "answered blank", same contract `prompt()` had).
  - `uiAlert(message)` — a one-way notice, same shape as `uiConfirm` but OK-only.
  All three share one reusable modal (`#uiConfirmModal` in `frontend/app.html`) - only one can be open at a time, matching how the native dialogs were always used (one blocking question before the next step). × and Esc behave exactly like Cancel (resolve `false`/`null`), through the same single exit path (`dismissModal()`) every other dialog in the app already uses.
  The separate IMS screen (`frontend/ims-app/index.html`, its own standalone page in an iframe, sharing none of the main app's JS) only ever used `alert()` for one-way "nothing to export" notices - those became a small self-dismissing toast there instead, in that page's own style, rather than a full modal.
- Why: User asked for this directly, after seeing the Sample Style MIS delete confirmation as a native "mis.bunai.in says" browser popup; confirmed the request was for the whole app, not just that one screen.
- Files: `frontend/app.html` (`#uiConfirmModal`), `frontend/assets/app.js` (`uiConfirm`/`uiPrompt`/`uiAlert`, `dismissModal()` extended, and every former `confirm()`/`alert()`/`prompt()` call site), `frontend/assets/pms.js` (one `prompt()` call), `frontend/ims-app/index.html` (its own small toast helper, `uiAlert()`, and its 14 `alert()` call sites)
- DB/API impact: none - purely client-side UI.
- Risks: low-medium given the number of call sites, but mechanical and uniform: every affected function was already `async`, so each change was `confirm(` → `await uiConfirm(` (or the `alert`/`prompt` equivalent) with no other logic touched. The one real risk - a native dialog's synchronous, page-blocking nature masked a few assumptions - was tested directly (see below) rather than assumed away.
- How to test: Verified against the local server with Playwright. Confirmed: no native dialog ever fires for any of `uiConfirm`/`uiPrompt` (a `page.on('dialog', ...)` listener never triggers); Cancel, ×, and Esc all resolve `uiConfirm` to `false` and `uiPrompt` to `null`; the danger/non-danger button style switches correctly; a prompt's default value pre-fills and a typed value comes back correctly. Then reproduced the exact scenario reported - deleted a real (throwaway) Sample Style through the actual UI button - and confirmed the app's own styled box opens with the right message ("Delete TEST-UI-CONFIRM-1? This cannot be undone."), no native popup appears, and the delete completes normally.
- Status: done

### 2026-12-15 — Vendor Product Cost: Profit and Overhead boxes swap places too
- Type: fix
- What: When the Vendor Product Cost feature was built, only the calculation order and the running-subtotal label were swapped (profit worked out first, then overhead) - the on-screen boxes themselves stayed in the same Overhead-then-Profit position as Bunai. User pointed out they'd asked for the boxes themselves to swap too, so for Vendor the Profit box now appears first, then "Total before overhead", then the Overhead box - Bunai is unchanged (Overhead, then "Total before profit", then Profit). The math was already correct from the earlier change; this only moves which box sits where.
- Why: User said the visual order should match what they'd originally asked for - profit entered first, overhead after - not just the math.
- Files: `frontend/app.html` (added stable ids `mcOverheadGroup`/`mcBeforeProfitGroup`/`mcProfitGroup` to the three field wrappers), `frontend/assets/app.js` (`mcOpen()`: reorders those three DOM nodes by brand, right beside the existing label/note swap)
- DB/API impact: none - purely a DOM reorder in the Add/Edit modal.
- Risks: low. The reorder runs every time the modal opens, is idempotent (safe to run repeatedly), and does not touch the elements' own ids, so `mcRecalc()`/`mcSave()` keep working unchanged by field id regardless of position.
- How to test: Verified with Playwright - Bunai's modal still shows Overhead, then the subtotal, then Profit; Vendor's now shows Profit, then the subtotal (relabelled "Total before overhead"), then Overhead. Re-ran the ₹1,000 + 10% profit + ₹200 overhead test and confirmed the Internal Price is still ₹1,300, unaffected by the reorder.
- Status: done

### 2026-12-15 — Vendor PO header: Bunai's own GSTIN and CIN
- Type: chore
- What: `backend/src/services/vendorPoPdf.js` already prints Bunai's own GSTIN and CIN in the PO header from env vars `BUNAI_GSTIN`/`BUNAI_CIN` if set (code needed no change) — they just weren't set anywhere yet. Documented both as optional vars in `.env.example` and filled the real values into local `.env` for testing, using the numbers Pooja shared (GSTIN 08AAOCB2100K1ZT, CIN U13921RJ2025PTC109683).
- Why: Pooja sent Bunai's GSTIN/CIN in response to our earlier request for the Vendor PO header.
- Files: `.env.example` (new optional section, pushed), local `.env` (not pushed — gitignored)
- DB/API impact: none.
- Risks: none — purely additive env vars with no code change; blank still means the line is skipped, same as before.
- How to test: Verified locally — created a test vendor, a test PO, downloaded its PDF, and confirmed the header now shows "CIN: U13921RJ2025PTC109683" and "GSTIN: 08AAOCB2100K1ZT". Deleted the test vendor/PO afterward.
- Status: done — production still needs `BUNAI_GSTIN`/`BUNAI_CIN` added in Vercel's project settings (Environment Variables) and a redeploy; told the user how, not done by me since it's a production dashboard change.

### 2026-12-15 — Challans & GRN list: new "All" tab, every challan and GRN together
- Type: feature
- What: Added an "All" tab (now first/default-ordered in the tab strip, before Pending QC) to the Challans & GRN list showing every challan and GRN ever made - pending or done - in one list, sorted by the vendor's company name so the same vendor's entries sit together. Adds a Receiver column (who made it, from `created_by_name`) and a Status column (Pending QC / Done); actions per row match whichever stage it's actually in (Do QC → GRN for a pending challan, GRN PDF/Challan/Edit for a done one). The other tabs (Pending QC, GRNs, Accepted, Rejected, Damaged) are unchanged.
- Why: User asked for a separate tab showing everything made so far, with who made it, sorted by vendor company.
- Files: `frontend/assets/app.js` (`GRN_TABS`, `grnListLoad()` - new `'all'` branch; no backend change needed, it reuses the existing `/api/ageing/grns` response which already carries `vendor_company` and `created_by_name`)
- DB/API impact: none - purely a new client-side view over data already returned by the existing endpoint.
- Risks: low. Additive UI only; no existing tab's query, rendering or actions changed.
- How to test: Verified with Playwright against the local server - created one pending challan (vendor company "Zeta Fabrics") and one completed GRN (vendor company "Alpha Textiles"), opened the All tab, and confirmed both rows appear together sorted alphabetically by company (Alpha before Zeta), each showing the correct Receiver, Status and context-appropriate actions. Deleted the test data afterward.
- Status: done

### 2026-12-15 — Challans & GRN list: Vendor column shows the company name, not the person's
- Type: fix
- What: The "Vendor" column in the Challans & GRN list (all its tabs: Pending QC, GRNs, Accepted, Rejected, Damaged) was showing `grns.vendor_name` — the vendor's own personal name, denormalized onto the GRN row at save time. Now it shows the vendor's company name instead (`vendor_book.company`, joined live by `vendor_id`, so it reflects the vendor's current company even if that changes after the GRN was saved), falling back to the person's name only if that vendor has no company on file. The search box in that modal now also matches on company name.
- Why: User asked for the company name here instead of the person's name.
- Files: `backend/src/routes/ageing.routes.js` (`/ageing/grns` and `/ageing/grn-lines`: added `LEFT JOIN vendor_book v ON v.id = g.vendor_id`, selecting `v.company AS vendor_company`), `frontend/assets/app.js` (`grnListLoad()`: all four Vendor-column cells and the search filter)
- DB/API impact: none to the schema — no new column, just an extra joined field (`vendor_company`) on two existing GET endpoints. A GRN with no vendor picked, or whose vendor has no company filled in, still shows the person's name (or "—"), same as before.
- Risks: low. Purely a display/search change; the underlying `vendor_name`/`vendor_id` data and everything else in these endpoints is untouched.
- How to test: Verified locally — created a vendor ("Abhisek Agarwal", company "AA Textiles Pvt Ltd"), created a test challan against them, and confirmed via Playwright that the Pending QC tab's Vendor column shows "AA Textiles Pvt Ltd". Deleted the test challan and vendor afterward.
- Status: done

### 2026-12-15 — Receive goods (challan/GRN): a brand-new SKU can be received before it exists in Unicommerce
- Type: feature
- What: Receiving (challan) and GRN used to hard-refuse any SKU not already in the Unicommerce catalogue (`uni_items`, synced from Unicommerce) with "No SKU ... in the catalogue." The client's real process is the other way round: goods are received and QC'd *here* first, and only then listed in Unicommerce. So an unrecognized SKU is no longer a hard block - the save now comes back asking to confirm ("SKU ... is not in the Unicommerce catalogue yet. Save anyway as new product(s)?"); accepting resends the save with those SKUs explicitly confirmed, and it goes through, kept exactly as typed (there is no catalogue spelling yet to correct it to). This still catches a genuine typo of an *existing* SKU, since only genuinely-unmatched SKUs trigger the prompt, and nothing is saved until the prompt is answered either way. Works the same for both the challan stage and the QC→GRN stage, and for mixed challans (some known SKUs, some new) — only the new ones need confirming.
- Why: User explained the real receiving process (receive → QC → add to Unicommerce after), which the old hard block didn't fit — a brand-new product could never be received at all until someone first created it in Unicommerce. Confirmed with the user that a confirm-before-save prompt (rather than silently accepting any typed SKU with no check at all) was the wanted behavior, to keep catching typos of existing SKUs.
- Files: `backend/src/middleware/errors.js` (`httpError`/`errorHandler` now carry an optional `extra` object through to the JSON response, a small generic addition used by this feature - every other route is unaffected since `extra` is only set here), `backend/src/routes/ageing.routes.js` (`grnFromBody`: unmatched SKUs are reported as `unknownSkus` unless already in the new `confirmed_new_skus` body field), `frontend/assets/app.js` (`grnSave()`: on an `unknownSkus` response, confirms with the user and resends once with `confirmed_new_skus` set)
- DB/API impact: none to the schema. `/api/ageing/grns` POST/PUT accept a new optional `confirmed_new_skus: string[]` field; a 400 response may now include `unknownSkus: string[]` alongside `error`. A SKU saved this way has no catalogue match yet, so it stays "not yet synced" in the ageing/stock views until it is actually added in Unicommerce and the next sync (daily 6 AM IST, or Admin's "Sync now" on the Stock page) picks it up - at that point it starts behaving like any other SKU.
- Risks: low-medium. This relaxes a data-integrity safeguard, but only after an explicit confirm naming the exact SKU(s) in question, and the confirm step cannot be skipped (the first save attempt always fails first if anything is unmatched). A user who clicks through without reading risks a genuine typo being saved as a "new" SKU - no different in kind from any other confirm dialog.
- How to test: Verified against the local server. API: a brand-new SKU is rejected with `{error, unknownSkus:[...]}` on the first attempt, and succeeds (SKU kept exactly as typed) once resent with `confirmed_new_skus` including it; a request mixing one known SKU and one new SKU only required confirming the new one. UI: Playwright confirmed the browser's confirm dialog appears with the right SKU name and message, and accepting it saves the challan and closes the modal. All test challans deleted afterward.
- Status: done

### 2026-12-15 — Receive goods (challan/GRN): Colour field replaced with a locked Receiver field
- Type: feature
- What: Removed the "Colour" text field from the Receive goods / GRN modal (shared by the challan, GRN and QC→GRN flows) and put a "Receiver" field in its place. Receiver is read-only and always shows the signed-in user's name - for a new challan/GRN it shows whoever is filling the form right now (`ME.name`, read from `/api/me`, itself sourced from the database, not the login token); once saved it shows `created_by_name`, the person who originally created it, and stays that way even if someone else later edits the same record (the backend already set `created_by`/`created_by_name` from the session on insert and never took it from the request body, so there was nothing to change there - only the display needed adding).
- Why: User asked to remove Colour and add a Receiver field that auto-fills with whoever is logged in and cannot be changed.
- Files: `frontend/app.html` (`#grnModal` form row), `frontend/assets/app.js` (`grnOpen()`, `grnSave()`)
- DB/API impact: none. The `grns.colour` column and its backend read/write (`ageing.routes.js`) are untouched - the field still accepts and stores a colour if ever sent, the frontend form simply no longer sends one (so new rows save it blank; old rows' historical colour data is unaffected).
- Risks: low. Removing a column from a request payload that the backend already treats as optional; the Receiver value itself was never attacker-controlled on the server side to begin with.
- How to test: Verified with Playwright against the local server - the Colour input is gone, a new challan's Receiver field shows the real signed-in user's name (resolved from the database, not the test JWT's own name claim), is `readonly`, and typing into it has no effect. Also saved a test challan end-to-end with no `colour` key in the payload (confirmed it still succeeds) and confirmed the saved record's `created_by_name` is what the Receiver field would show on edit; deleted the test record afterward.
- Status: done

### 2026-12-15 — New "Vendor Product Cost" page: same as Bunai, profit before overhead
- Type: feature
- What: Added a third Product Cost brand, Vendor, laid out exactly like Bunai Product Cost (same fixed particulars list, repeatable fixed lines, photo upload, PDF download, Total→summary box layout) except the order the summary is worked: Vendor adds **profit on the total first**, then **overhead on top of that**; Bunai does the reverse (overhead first, then profit). Its own nav item, page ("Vendor Product Cost"), page-grant key (`vendorcost`, grantable like every other page), and its own product list (SKU prefix suggestion `VEN-...`), sharing the Mulmul/Bunai page's DOM and most of its code since the two brands are otherwise identical. The on-screen running-subtotal field relabels itself to "Total before overhead" for Vendor (it reads "Total before profit" for Bunai) so the figure it holds always matches its label; the downloaded PDF does the same. Box positions on screen (Overhead field, then Profit field) do not swap between the two brands — only the math and the running-subtotal's label and value change — so the form always looks the same regardless of which one is open.
- Why: User asked for a Vendor Product Cost page just like Bunai's, but with profit added before overhead instead of after.
- Files: `backend/src/middleware/auth.js` (new `vendorcost` grantable page), `backend/src/routes/mulmulCost.routes.js` (`BRAND_PAGE`/`BRAND_NAME`/`brandOf`, `priceUp()` takes a brand and reverses the order for `'vendor'`, repeat-component validation extended to vendor), `frontend/app.html` (new nav item, `id`s added to the running-subtotal's label/note so they can be swapped by brand), `frontend/assets/app.js` (`MC_FIXED_BRAND.vendor`, `mcVendor()`/`mcHasSummary()` helpers, `pageTitles`/`pageDom`/`PAGE_GRANTS`/page-switch updated for the third brand, `mcRecalc()` and `mcSheetHtml()` (PDF) both branch on brand for calc order and labels, `mcOpen()`/`mcSave()`/`loadMulmulCosts()` updated to treat Vendor like Bunai wherever the two share behavior)
- DB/API impact: no schema change — reuses `mulmul_costs.brand` (already a free-text column) with a new value `'vendor'`. `/api/mulmul-costs*` routes now recognize `brand=vendor` the same way they already recognized `brand=bunai`. Vendor products are **not** linked into Sample Style MIS's internal costing (that link stays Bunai-only, per the existing code's own note that "Mulmul has no such link" — Vendor wasn't asked for one either).
- Risks: low-medium — this touches a brand-dispatch helper (`priceUp`) shared by the products list, the single-product fetch and the Sample Style MIS link, but the Bunai code path through it is unchanged (same default branch, same result for existing Bunai/Mulmul products) and Vendor is purely additive.
- How to test: Verified locally end-to-end. API: created a product with ₹1,000 of lines, profit 10% + overhead ₹200 flat under `brand=vendor` → selling price ₹1,300 (1000 → +10% profit = 1100 → +200 overhead = 1300); the identical numbers under `brand=bunai` gave ₹1,320 (1000 → +200 overhead = 1200 → +10% profit = 1320), confirming the order is genuinely reversed, not just relabeled. UI: Playwright confirmed the nav item, page/modal titles, SKU placeholder, and the "Total before overhead" label all read correctly for Vendor, and the live form matched the API numbers exactly (₹1,000 → ₹1,100 → ₹1,300). Both test records were deleted after (no Google Sheet involved — `mulmul_costs` is DB-only).
- Status: done

### 2026-12-15 — Bunai Product Cost: Overhead now defaults to rupees, not percent
- Type: fix
- What: The Add-product form for Bunai Product Cost (the Overhead field only exists for the Bunai brand — Mulmul's summary box has no overhead/profit at all) was defaulting a brand-new product's "Overhead" type dropdown to `pct` (%). The database column it's saved to, `mulmul_costs.overhead_type`, already defaults to `'amt'` (rupees) — the frontend's own default for a new, unsaved form just didn't match it. Changed the one line (`frontend/assets/app.js`, inside `mcOpen()`) so a new product now starts with Overhead in ₹; an already-saved product still opens in whichever type it was saved in, and the %/₹ dropdown itself is unchanged — switching to % is still possible, just not the default anymore.
- Why: User said Overhead was showing in % by default and they want it in rupees.
- Files: `frontend/assets/app.js` (`mcOpen()`)
- DB/API impact: none — purely a default value in an unsaved form; the column's own DB default was already `amt`.
- Risks: none. One default value changed; the dropdown and saved-data behavior are untouched.
- How to test: Verified with Playwright against the local server — opened "+ Add product" on Bunai Product Cost and confirmed the Overhead type dropdown now reads `amt` (₹) instead of `pct` (%).
- Status: done

### 2026-12-15 — Sample Style MIS: new "Repeat" column, right of Final
- Type: feature
- What: Added a "Repeat" column to the Sample Style MIS table, positioned right after "Final" (costing) and before "Website" (pricing), as asked. It's a dropdown — Yes / No / Other — matching the existing "Lining?" field's pattern: picking "Other" enables a free-text "Repeat note" box (e.g. which earlier style this repeats, or any other context); picking Yes/No clears and disables it. New DB columns `sample_styles.repeat_status` and `sample_styles.repeat_note` (both app-only, like the existing `price_wholesale`/`vendor_id` columns — NOT part of the client's own 16-column Google Sheet layout, so the sheet export is untouched). The table's edit history log picks it up automatically (it already logs every `COLS` entry).
- Why: User asked directly to add it; confirmed via a quick question that it should be a Yes/No dropdown with an "Other" option for free text, not a fixed Yes/No or a plain text/number field.
- Files: `backend/src/db/schema.js` (new widened columns), `backend/src/routes/samples.routes.js` (`body()`, `COLS`, `LABELS`), `frontend/app.html` (new group header cell, new form fields in the Add/Edit modal), `frontend/assets/app.js` (`SAMPLE_COLS`, `sampleRender()` row + colspan, `sampleRepeatChanged()`, `sampleOpen()`, `saveSample()`)
- DB/API impact: two new nullable-by-default `VARCHAR` columns on `sample_styles`, additive only (migration log confirmed "2 columns ... applied" with nothing else touched). `/api/samples` POST/PUT/GET now read/write/return `repeat_status` and `repeat_note`; existing rows just come back with both blank.
- Risks: low — purely additive columns and one more table column; the money-column colspan literals (`"16"` → `"17"`) had to be bumped in three spots, all now consistent with the new column count.
- How to test: Verified locally end-to-end — created a test sample style via the API with `repeat_status: 'Other'`, confirmed it round-tripped correctly (including the real client Google Sheet it syncs to — then deleted it immediately via the app's own DELETE route, which also clears that sheet row, so nothing test-only was left in the live sheet). Also checked the UI with Playwright: the table header now reads `... Final ▾ Repeat ▾ Website ▾ ...` with the group-header blank cell correctly between "Costing (₹)" and "Pricing (₹)"; the Add/Edit modal's "Repeat?" dropdown has Yes/No/Other, and the "Repeat note" field is disabled except under "Other".
- Status: done

### 2026-12-14 — IMS page (inside the app) showed "Not authenticated" while everything else worked
- Type: fix
- What: The main app authenticates its own fetch calls with an `Authorization: Bearer <token>` header (token kept in `localStorage.authToken`), never relying on the `token` cookie that `/login` also sets. The IMS screen is embedded as a same-origin `<iframe src="/ims">`, and that one page genuinely had no other way to prove who was asking — a plain navigation cannot carry a custom header, so it depended on the cookie alone. When that cookie is missing or blocked (confirmed in the user's browser: Application → Cookies → `https://mis.bunai.in` had no `token` row, i.e. empty, even though they were logged in and every other page worked), the iframe's navigation and its own API calls both came back `{"error":"Not authenticated"}`, while the rest of the app was unaffected because it never needed that cookie to begin with. Fixed by having the IMS iframe authenticate the same way as the rest of the app: the parent now appends the Bearer token to the iframe's `src` as `?t=...` (`frontend/assets/app.js`, `loadIMS()`), the backend page route accepts that query token as a stand-in for the cookie on the one request that cannot carry a header (`backend/src/routes/ims.routes.js`, new `fromQueryToken` middleware), and the page's own injected shim script now also sends `Authorization: Bearer <token>` (read from `localStorage`, which the iframe shares with the parent since they're the same origin) on every one of its `/api/ims/*` calls, so it keeps working even if the cookie never arrives.
- Why: User reported the IMS page stuck on `{"error":"Not authenticated"}` in their browser while every other page in the app (Dashboard, Tasks, etc.) worked fine logged in as the same user. Walked them through DevTools (Console → `document.cookie`, which is blind to this cookie since it's `httpOnly` — then Application → Cookies) to confirm the `token` cookie was genuinely absent for `mis.bunai.in`, not just a stale tab or wrong domain.
- Files: `frontend/assets/app.js` (`loadIMS()`), `backend/src/routes/ims.routes.js` (`fromQueryToken` middleware, SHIM script)
- DB/API impact: none. `/api/ims/:fn` and the `/ims` page route now accept the existing Bearer token as an alternative to the cookie; cookie-based auth is untouched and still works when present.
- Risks: low. The JWT is already sitting in `localStorage`, readable by any script in the page (including this iframe, same origin) — passing it once more on the iframe's own URL doesn't expose anything that wasn't already client-side readable. The `fromQueryToken` fallback is scoped to the single `/ims` page route only, not the general `requireAuth` middleware, so it doesn't change the token-via-query-string exposure for any other route or show up in general request logging.
- How to test: Reproduced with Playwright locally — cleared all cookies after setting only `localStorage.authToken` (mirroring a browser where the `token` cookie never lands), opened the IMS tab, and confirmed the iframe now loads `/ims?t=...`, renders the full Net Sales screen, and shows real figures (e.g. "Pieces sold 122 · Net sold 121") instead of the auth error. Also verified directly: `curl` against `/ims?t=<jwt>` with no cookie returns the HTML page (previously only worked with a cookie), and `/api/ims/getNetSalesData` with only an `Authorization` header (no cookie) returns real data; a request with neither still correctly gets rejected.
- Status: done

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
| Ageing / Receiving (challan, GRN) | `backend/src/routes/ageing.routes.js` | Last-sale lookup — bounded single pass, see memory `db-clock-not-js-clock`. GRN/challan edits logged to `grn_log` — see Edit History row |
| Returns / RTO | `backend/src/routes/returns.routes.js`, `backend/uni-returns-sync.js` | Unicommerce returns module — DONE & live (Vinculum extra-modules project) |
| Orders sync (Vinculum / Unicommerce) | `backend/vinculum-sync.js`, `backend/vinculum.js`, `backend/unicommerce-sync.js`, `backend/unicommerce.js`, `backend/uni-orders-sync.js`, `backend/orders-sync.js` | Vinculum → Unicommerce migration in progress, see memory `vinculum-to-unicommerce-migration`; order date timezone differs by source (IST vs UTC) |
| Shopify sync | `backend/shopify-sync.js`, `backend/shopify.js`, `backend/shopify-prospects.js` | |
| Challan / GRN / QC | `backend/src/services/challanPdf.js`, `backend/src/services/grnPdf.js`, `backend/src/routes/*` (check `ims.routes.js` / `stock.routes.js` for wiring) | Challan form hides QC columns until QC; GRN PDF added |
| Vendor PO | `backend/src/routes/vendorPo.routes.js`, `backend/src/services/vendorPoPdf.js` | Baazar-format PO. Edits logged to `vendor_po_log` — see Edit History row |
| HR / HRM / attendance / leaves | `backend/src/routes/hr.routes.js`, `hrm.routes.js`, `hrsheet.routes.js`, `attendance.routes.js`, `leaves.routes.js`, `holidays.routes.js`; services `hrmBulk.js`, `hrmEmail.js`, `holidays.js` | Phase-1 scope for new HR employee-data section is locked but build is paused — see memory `hr-section-scope` |
| Joining / offer letters | `backend/src/routes/joining.routes.js`, `backend/src/services/offerLetter.js`, `backend/src/services/letterheadPdf.js`, `uploads/joining/` | |
| PMS / tasks / task chains / reminders | `backend/src/routes/pms.routes.js`, `tasks.routes.js`, `taskChains.routes.js`, `dailyTasks.routes.js`, `reminders.routes.js`; services `taskChain.js`, `taskReminder.js`, `checklistReminder.js`, `doerMatch.js` | Notification chain (WhatsApp + email + overdue reminders) — see memory `bunai-notification-chain` |
| WhatsApp / email notifications | `backend/src/services/whatsapp.js`, `backend/src/services/email.js` | |
| Content calendar / brand calendar | `backend/src/routes/contentCalendar.routes.js`, `backend/scripts/import-content-calendar.js`, `import-brand-calendar.js` | |
| Influencers | `backend/src/routes/influencers.routes.js`, `backend/scripts/migrate-influencer-sheet*.js` | |
| Compliance / approvals | `backend/src/routes/compliance.routes.js`, `approvals.routes.js` | |
| Samples / Sample Style MIS | `backend/src/routes/samples.routes.js`, `backend/scripts/sync-sample-internal.js`, table UI in `frontend/app.html` (`#page-samples`) + `frontend/assets/app.js` (`SAMPLE_COLS`, `sampleRender`, `sampleOpen`, `saveSample`) | Syncs to the client's real Google Sheet (`SAMPLES_SHEET_ID`) even when testing against `bunai_local` — see Known Issues |
| B2B / clients / vendors | `backend/src/routes/b2b.routes.js`, `clients.routes.js`, `vendors.routes.js`, `backend/src/services/b2bPartyBulk.js` | Vendor Name edits logged to `vendor_book_log` — see Edit History row |
| Catalog | `backend/src/routes/catalog.routes.js` | |
| Transfers | `backend/src/routes/transfers.routes.js` | |
| Shipments | `backend/src/routes/shipments.routes.js` | Paging added |
| MIS / dashboard / SCOT sheet | `backend/src/routes/mis.routes.js`, `dashboard.routes.js`, `scot.routes.js`, `backend/scot-sheet.js`, `backend/scripts/migrate-scot-sheet.js` | |
| Product Cost (Mulmul / Bunai / Vendor) | `backend/src/routes/mulmulCost.routes.js`, UI in `frontend/app.html` (`#page-mulmulcost`, shared by all three brands) + `frontend/assets/app.js` (`MC_BRAND`, `MC_FIXED_BRAND`, `mcOpen`, `mcRecalc`, `mcSheetHtml`) | One table (`mulmul_costs`), one shared page per brand via `brand` column. Bunai and Vendor share the same layout; Vendor adds profit before overhead (Bunai: overhead before profit) — see `priceUp()`. Edits logged to `mulmul_cost_log` — see Edit History row |
| Edit history ("See history" / "History" button) | `backend/src/services/editHistory.js` (shared `changesOf`/`logChange`/`historyRows`), `frontend/assets/app.js` (`showHistory()`, generic renderer; `#genHistModal` in `frontend/app.html`) | Sample Style MIS has its own older, un-shared copy of this logic in `samples.routes.js` (`sample_style_log`) — not worth disturbing. Every other list (Product Cost, Vendor PO, Vendor Name, GRN/Challan, more to follow) uses the shared version with its own `<entity>_log` table |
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
