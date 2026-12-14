# TODO — living backlog

**Last updated:** 2026-12-14 · **App version: 2.1.19** · phone site https://flow-phone.ruan-7a3.workers.dev on the iDev Consulting Cloudflare account (ruan@idevconsulting.dev). Setup `desktop/dist/Flow-Setup-2.1.19.exe`. Ledger-id collision is still an open fix below. The safety net that skips a taken id is in this setup. The lasting counter fix is not.
**How to use:** Move items between sections as work finishes. Add new items from product conversations. After any session, update **Status snapshot**.  
**Release notes:** [RELEASE_NOTES.md](./RELEASE_NOTES.md)

---

## Status snapshot

| Area | Status |
|------|--------|
| Local app run (FE + BE) | Working on **UI :3470 / API :8470** (`run.py` default **no auto-reload** — set `LEDGERFLOW_RELOAD=1` for watch mode) |
| Setup installer | **v2.1.19** `desktop/dist/Flow-Setup-2.1.19.exe` built 2026-12-14 10:52 (unsigned, about 117.9 MB). Close Flow before running it. Books stay in `Documents\LedgerFlow\Data`. Connect a new device after install so the QR uses the iDev phone address |
| Work Flow · costing / print | **Shipped in v2.1.3** — Project Flow + Costing Sheet, wages/expense highlights, print preview (white paper), traveling, absences |
| Soft grey + neon hub UI | Done |
| Auth (login / guest / first-time setup) | Done v1.3 |
| Returning-user greet + simple login | Done v1.3 |
| First-run 10-card guide | Done v1.3 |
| 30-day trial → Option C read-only | Done v1.3 |
| Dashboard hubs + shared monthly chart | Done v1.3 |
| Settings five hubs + Preferences page | Done v1.3 |
| Bank profile guided picker (calibrated) | Done v1.3 |
| Multi user-profile workspaces | Done v1.3 (extra clients: workspace username + password on create + switch gate) |
| Upload 3-step + success modal + pulse | Done v1.3 |
| Transactions dual tabs + Assign to Ledger | Done v1.3 |
| Parsers (5 islands) | **Discovery 226 · FNB 1000+ · Capitec sample · Nedbank sample · Bank Zero sample** |
| Reporting hub + monthly chart | Done — **calibrate after Discovery data** |
| P&L / PDF letterhead | Partial — polish after real data |
| Product docs in `docs/` | Living — refreshed 2026-09-16 |
| **Cabinet Flow** (new module) | Production desk open 2026-10-02. Jobcard still coming soon — [CABINET_FLOW.md](./CABINET_FLOW.md) |
| **Phone Work Flow** | Live at https://flow-phone.ruan-7a3.workers.dev. Source is `phone-cloud/`. Worker version `8bbdb320-a032-4daa-8bb8-ffc7d1b48781`. Account ruan@idevconsulting.dev, id `7a38da1af0a8fe0163f585798d31c76a`. KV binding `LINKS` id `14775c2ab0f745bdb7568e1397c24234`. The computer default `phone_site` is that address. After Flow sign-in the phone chooses a profile. A new quote or invoice is a one-line draft for that profile. PDFs, costing, wages, travel, RFQ, and meetings are not on this phone yet. Fly at https://flow-phone-books.fly.dev/m/ is no longer the computer’s link. The Constructive Image worker was left online. The one-device lock and usage meters below are still unbuilt |
| **Cloud sync (dev source, 2026-11-23)** | Working file stays local SQLite. Changed rows sync in the background. Login and logout wait on a full check. Offline quote, invoice, and RFQ numbers use an `s-` tag. **Not in the v2.1.6 exe** |

---

## Fix to do — a new ledger must always save

Opened 2026-12-09. Not done. The books on this PC were unblocked the same morning. The installed setup does not contain the lasting fix.

Saving a new Work Flow ledger from a project paper trail must not fail because the next id is already in the table. The same rule applies to every other synced table. A failed save must not keep offering that same id.

What happened: Icon Pools was created on 7 December with its Ledger Flow accounts. On 9 December at 06:50, startup copied those income and expense accounts into Work Flow (`_import_workflow_ledgers` in `backend/app/modules/practice/migrate.py`). That copy does not take a number from `flow_id_counter`. SQLite stored them as practice ledger ids 145–164, starting with Salary / Wages. The sync counter was still on 145, the next number after Ross Electrical (28 November). Panel Edit on the Els Street paper trail then asked for 145, the save was rejected, and the rejection put the counter back on 145. The live counter was moved to 165 so the open app could save. Panel Edit then stored as id 165.

- [ ] The Work Flow copy of Ledger Flow accounts must take the next id from that table’s block, or move the counter past every id it just stored.
- [ ] On startup, if a counter’s next id is already in the table, move it past the highest id still inside the block before anyone saves.
- [ ] A save that hits a taken id must step past it. It must not roll back onto that same id.
- [ ] Same check for any other insert that writes a synced table without going through the id block.
- [ ] `cloud_sync._free_assigned_id` is only a source safety net. It is included in Flow-Setup-2.1.19. Do not treat it as this fix.

---

## Next big move — Go Mobile/Online

Locked with the owner on 2026-10-07. The one-device lock and the usage meters in this section are still unbuilt. The hosted phone is the Cloudflare app in v2.1.19. See [RELEASE_NOTES.md](./RELEASE_NOTES.md).

**2026-11-23, in the dev server only.** The working file on this PC is still local SQLite (`Documents\LedgerFlow\Data\ledgerflow.db`). When the Supabase link is live, changed rows copy in the background about every 10 minutes. A newer stamp wins. Do not upload the whole file on each sync, and do not send ordinary requests to Postgres. The installed v2.1.6 exe still reads Supabase directly and stays slow until the next desktop build. Details and the resume point are in the root [devlog](../devlog.md) for 2026-11-23.

Each PC keeps its own SQLite file. Several people do not edit the same books at once. Same-number inserts from two offline devices are held, not overwritten. Quote, invoice, and RFQ display numbers are separate from those row ids: if the cloud check has not confirmed the sequence, a new one is saved as `s-INV-001` (or `s-QTE-` / `s-RFQ-`) and replaced with the next real number after a successful sync.

### 1 — Settings → Database switch
Page: `/settings/data`.
- [ ] Switch with two positions: **A Local** and **B Cloud**. Local is the default.
- [ ] **Local** keeps today's file at `Documents/LedgerFlow/Data`, plus backup and restore.
- [ ] **Cloud** uses one Supabase project owned by Flow (Postgres). The user registers and signs in inside the app with email and a Flow password. The Supabase dashboard password is never typed into the phone or the PC.
- [ ] The first cloud sign-in builds that account's tables. The PC can upload the local books once. The other device signs in with the same email and password and sees the same projects, expenses, wages, and statements.
- [ ] Workspaces (profiles) stay separate inside the account, as they do on this PC.

### 2 — One device, then 10 minutes of quiet logs it out
- [ ] The cloud session listens to the signed-in device.
- [ ] If no device is active, either the PC or the phone may sign in.
- [ ] While one device is signed in, the other is told to wait.
- [ ] A **Log off** control releases the lock immediately.
- [ ] If the signed-in device has not been active for **10 minutes**, the app logs that user out on that device and releases the lock. Activity means the open app checking in. Closing it, or leaving it idle, starts the 10 minutes.
- [ ] A phone that has gone flat is signed off by that same 10-minute rule, so the PC can enter without waiting on a dead device.

### 3 — Free-tier usage on the Database page
Shown when Cloud is selected, so the owner can budget the higher tier.
- [ ] Show what is still free: database used against **500 MB**, files (statement PDFs and photos) used against **1 GB**, and transfer used against **5 GB** for the month.
- [ ] When any allowance is nearly used, prompt to upgrade. Supabase Pro is about **$25 per month** per project and removes the free-plan pause.
- [ ] Say on the page that a quiet free project can pause after about a week, and that Pro keeps it awake.
- [ ] Figures are the Supabase free plan as published in October 2026. Re-check them on the Supabase pricing page before the slice ships.

### Phone, after the switch works
- [ ] The phone runs this same app, signed into the account. Android first, then iOS.
- [ ] Local mode still keeps statements on the device. Cloud is the opt-in for that person's own account.

---

## Next phase (do in this order)

### 1 — Capture Discovery Personal data ⬅️ **NEXT**
- [ ] Multi-statement import under bank profile **Discovery** (parser locked, human-verified 226 txs · 100%)
- [ ] Spot-check months vs PDFs after import
- [ ] Allocate / rules as needed so Reporting has real figures

### 2 — Reporting calibration (only after step 1)
- [ ] Monthly overview chart against real Discovery (and other) data
- [ ] P&L / SA report hubs polish with real numbers
- [ ] Budget lines, FY compare, PDF letterhead with business logo
- [ ] Graph axis / layout tweaks as needed

### 3 — Later (not blocking Discovery → reporting)
- [ ] **Bulk Capitec Business** multi-statement import accuracy pass
- [ ] **Bulk Nedbank Personal** multi-statement import accuracy pass
- [ ] Optional: freeze redacted samples under `samples/` for CI

### 4 — Practice module (separate branch — does not block EXE)
Work only on **`feature/practice-module`**. See [MODULES.md](./MODULES.md).
- [x] Module registry + git branch
- [x] Settings → Modules On/Off (quotes, invoices, projects)
- [x] Clients / suppliers libraries
- [x] Projects library + project file + Add note / quote / invoice / expense
- [x] Quotes + invoices (first draft) + invoice from quote
- [x] Project statement (notes, quotes, invoices, running costs)
- [x] Theme packs + Settings → Appearance
- [x] Quote/invoice editor + line items + company/client details
- [x] Quote/invoice PDF print
- [x] Staff library + photo (biometrics later) + wages on project trail + staff statement
- [x] Products library (name, description, supplier stock code, cost, markup %, retail, category) + pick onto quote/invoice lines
- [x] Quote print preview: Save PDF + Print, 288 DPI preview, close after print
- [x] Ledger Account Management grouped Income → Expense → Transfer
- [x] Bank Zero Check Account sample island
- [x] Per-day wages on the project trail (days with decimals × daily rate, extras + deductions with description + amount, HR notes)
- [x] Wage payments snapshot the rate at save time — later staff-card increases do not rewrite past project wages
- [x] Remove paper-trail lines (wages, expenses, notes, meetings, payments) so a wrong wage can be dropped and loaded again
- [x] Invoice payment received (project paper trail or client file) marks the invoice Paid + red “Paid — Thank you” PDF stamp
- [x] Received payment on a project file can allocate one lump sum to multiple invoices
- [x] Project wages: override daily rate with commission (amount + reason) — lands on the staff wages statement
- [x] Work Flow own ledgers (copied from Ledger Flow) under Configuration; wages pick/create a ledger
- [x] App Settings on the side nav (bottom) with database location, backup, and restore
- [x] Select multiple invoices (library + client file) and print them as one batch
- [x] Projects library as small Windows-style **yellow folders**, A–Z left to right — number on the folder, name underneath
- [x] Invoice print preview no longer sticks on Printing… after the first print
- [x] Work Flow ledgers isolated from Ledger Flow; Configuration split Company / Quote-Invoice / Ledgers; create + edit (name, income/expense)
- [x] Default wages ledger on staff profiles; Add vendor from expense list (type filters only, no keystroke-create)
- [x] Ctrl+Enter saves trail forms, opens Add, then focuses date so Tab continues
- [x] Received payment can allocate to an income ledger or credit an expense ledger
- [x] Absence on the wages trail (R0, days from the selected date) — also on the staff wages list
- [x] Project statement tabs: **Project Flow** and **Project Costing Sheet**
- [x] Costing sheet: Monday–Sunday costs include wages; Total expenses / Total wages / Total project expenses; week totals and footer colours
- [x] Wages breakdown by role (directors first) — paid amount, worked days, absent days (explicit Absent lines + days short of the rest of the crew that week)
- [x] Expense lines on costing highlighted like wages (blue badge/row vs amber wages)
- [x] Traveling on the paper trail (ledger, km, R/L, amount) and a Traveling block on costing
- [x] Costing/Flow **Print** uses the quote/invoice preview (Print + Save PDF); print pages are **white paper** with themed wage/expense colours
- [x] Opening a project folder no longer dies with **Not Found** when `practice_travels` was missing — table is migrated; travel list failure does not block the file
- [ ] **Payslips** from staff wages (PDF, weekly/monthly, bank details on the staff card) — include days, rate, extras, and deductions
- [ ] **HR file / report from wage notes** — each wage payment stores a performance note (good / poor work, unique events). Pull these onto a staff HR file later
- [ ] **HR wage-increase report** — pull dated rate history (start / increase / decrease) to PDF
- [ ] Staff statement PDF (same preview window as supplier statements)
- [ ] Attach files to a project
- [x] Cut portable EXE **v2.1.3** (`Flow-2.1.3-Portable.exe`) — v2.1.2 plus this Work Flow slice
- [x] Quote, invoice, and RFQ Back returns to the list, file, project, or report that opened the document
- [ ] Merge to `Develop---EXE-Build` only when a slice is shippable

### 5 — Cabinet Flow (production desk)
Full write-up: [CABINET_FLOW.md](./CABINET_FLOW.md). Hand placement on the shared cutting report: [Hand placement, 2026-11-19](./CABINET_FLOW.md#hand-placement-2026-11-19). Plug-in rules: [MODULES.md](./MODULES.md).
- [x] Sidebar module tile + production desk (clients, projects, products) — 2026-10-02
- [x] Products families on the shared catalogue (timber, square meter, linear meter, quantitative, labour)
- [x] CF client file is a job library. Jobcards are open. Stone Flow uses the same jobcard screen
- [x] CF project file shows assigned jobs only
- [x] Cutting report popup, drag, edge marks with the letter on the instruction list, turn into open space, keep offcuts measured on drop, and rectangle, square, and circle cut-outs — 2026-11-19
- [ ] Cabinet constructor, saw-file export, and moving a part onto a different sheet
- [ ] Settings → Modules On/Off for Cabinet Flow — confirm the live switch still matches this list

---

## Now / next (detail backlog)

### P0 — Documentation & alignment
- [x] Create `docs/` (vision, flow, tree, todo, decisions, parsing)
- [x] End-of-day 2026-07-31 doc pass (parser locks, next phase, FILE_TREE, README)

### P1 — Bank profile first-run wizard
- [x] Gate Upload when zero profiles
- [x] Dissect + friendly preview + privacy options
- [x] Discovery / FNB / Capitec / Nedbank routing
- [x] Bank profile **Update** + Updated timestamp

### P2 — Upload queue
- [x] Multi-file, one-by-one, background + toast
- [x] Scroll progression: start top → mid-track → clamp bottom (no jump thrash)
- [ ] Server-side job queue + heartbeat (optional if tab fully closed)

### P3 — Transactions hub
- [x] Tabs Unallocated | Allocated
- [x] Group by month; collapse memory (cleared on wipe)
- [x] Capitec Bank Fee under amount (meta row with Ref)
- [x] Wipe year/month + clear collapse prefs
- [x] Dashboard hub label: **Transactions** (was “Unallocated Transactions”)
- [ ] Shadow fields: original type/details for rules when user edits
- [ ] Rule modal: similar txs multi-select apply (polish)
- [ ] Auto-hide rule-matched rows on future imports

### P4 — Reporting
- [x] Hub + detail routes; monthly FY chart + graph type memory
- [x] Chart Y-axis: Amount label outside currency ticks
- [ ] **Calibrate after Discovery data capture** (see Next phase §2)
- [ ] Click sum → transaction list drill-down
- [ ] Edit / re-assign / unallocate from drill-down
- [ ] PDF print + export, portrait | landscape polish

### P5 — Settings & polish
- [x] Profiles Individual/Business; logo; reg/VAT
- [x] Global currency dropdown
- [x] Password strength meter (advisory)
- [ ] Theme polish pass after feature work

### Parser stability lock
- [x] `docs/PARSER_STABILITY.md` — four islands locked
- [x] Discovery Personal — **226 txs · 100%** human-verified
- [x] FNB Gold Business — **1000+ txs · 100%** human-verified
- [x] Capitec Business — edition-1 locked (bulk import TBD)
- [x] Nedbank Personal — edition-1 locked (bulk import TBD)
- [x] `backend/tests/test_parser_regression.py` green (7 tests)
- [x] Standing rule: do not taint locked modules for other-bank work

### Multi-profile workspaces
- [x] Profiles + isolation + sidebar switcher
- [x] Primary profile = app login only; extra profiles = workspace username + password at create
- [x] Full-app switch gate (credentials or Cancel → reload workspace data)
- [x] Cascade delete of profile-owned data

### Desktop product (v1.3.0)
- [x] Frameless chrome + splash + first-time setup + app guide
- [x] Trial Option C + license middleware
- [x] Settings five hubs; Preferences route
- [x] Dashboard uses shared `MonthlyComparisonChart`
- [x] Portable **v1.3.0** package

### Distribution — installable apps (product targets)

**A — PC application (install on machine)** — primary packaging goal  
- [x] Choose shell: **Electron** (no Rust required; Tauri optional later)  
- [x] Bundle local API (PyInstaller) + static Next export + Electron window  
- [x] Data path remains on-device (`Documents/LedgerFlow/Data`)  
- [x] Build script: `scripts/build-desktop.ps1` → portable `.exe`  
- [x] Footer version (`VERSION` file → right side of footer)  
- [x] Portable builds through **v1.3.0**  
- [ ] Smoke test on a clean PC (no prior Node/Python)  
- [ ] Windows code signing (SmartScreen) before wider sharing  
- [x] NSIS setup installer (`Flow-Setup-<version>.exe`). macOS and Linux are still later  
- [ ] **Air / OTA updates** — re-enable Settings → App updates (`AppUpdatesCard`), host `latest.json` + channel URL, document publish flow (`docs/UPDATES.md`). UI is implemented but **hidden** until ready.  

**B — Mobile application** — the computer’s phone link is the Cloudflare app in v2.1.19 (`phone-cloud/`). An installable store app is still open. The older Fly site at `/m` is not the link.  
- [x] Hosted phone: sign-in, profile switch, clients, quotes, invoices, and projects. A new quote or invoice is a one-line draft. PDFs and the full project trail are still to come  
- [ ] **Android APK** first (sideload / internal testing); not “any phone” until iOS too  
- [ ] iOS = separate build (App Store / TestFlight) — **cannot** ship as `.apk`  
- [ ] Mobile UX pass: big taps, upload from files/camera  
- [ ] Local mode keeps statements on the device. Cloud is that person's own account.  

### Later / optional
- [ ] **Cabinet Flow** module — brief in [CABINET_FLOW.md](./CABINET_FLOW.md) (2026-09-30); build only when a slice is named (see Next phase §5)
- [ ] Standard Bank / Absa parsers (new modules only)
- [ ] Several people editing one set of books at the same time (Go Mobile/Online is still one login, one device)
- [ ] Local LLM assist for categorisation hints
- [ ] Match uploaded file to existing bank profile automatically
- [ ] **Image upload → PDF** — upload images and convert them to PDF for storage and documentation
- [ ] **Financial Analyzer** (Reporting / Dashboard) — explore later
  - Country packs: necessity vs luxury + themes (banking, groceries, fuel, …)
  - Rollup spend: “R X on luxuries” broken down by theme
  - Optional geolocation / profile country to pick pack; flag native merchants
  - Soft advice + disclaimers; local curated taxonomy (not cloud AI per request)
  - v1 idea: start ZA pack over existing allocated ledgers/rules

---

## Done (recent — 2026-08-04 · v1.3.0)

- [x] Desktop frameless + splash + first-time setup + 10-card guide
- [x] Returning greet + simple themed login; force flags off for production
- [x] 30-day trial → read-only Option C + key activation
- [x] Extra client workspace username/password + full-app switch gate
- [x] Profile delete FK cascade fix
- [x] Settings five hubs; Preferences page; hide rules maintenance card
- [x] Upload 3-step + pulse; Transactions Assign UX
- [x] Dashboard monthly chart = Reporting chart (shared component)
- [x] Release notes + version bump **1.3.0**

## Done (earlier — 2026-07-31)

- [x] Auth: free password + strength meter; guest login; Dashboard landing
- [x] Capitec Business parser + fee UI + Bank Charges auto-fee siblings
- [x] Nedbank Personal parser (fee column vs `*` debit; R0.00 lines kept)
- [x] Four bank islands locked + isolation docs
- [x] Upload queue scroll fix; wipe clears month collapse memory
- [x] Monthly chart axis spacing; reporting graph type memory

---

## Blocked / needs decision

See [DECISIONS.md](./DECISIONS.md). Items marked *open* block some P3–P4 details.
