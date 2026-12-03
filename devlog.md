# Flow — Development Log

Living document. Append **newest day at the top** under [Log](#log).  
Hours are **focused development time** for that calendar day (design + build + debug + verify), estimated from session work unless logged more precisely.

| Metric | Value |
|--------|------:|
| **Total hours (all days)** | **~40+** (estimate across multi-session desktop product work) |
| **Days logged** | 2+ |
| **Last updated** | 2026-12-01 · phone Work Flow on `develop-mobile`, not committed, not a release |

---

## How to maintain this file

1. At the **start** of a work day, add a new `### YYYY-MM-DD` section at the **top** of the Log.  
2. Bullet what landed (features, fixes, docs, parsers). Prefer plain language.  
3. At **end of day**, set `Hours: X.X` for that stamp and update the **Total hours** table above.  
4. Optional: note who worked (`Solo` / pair) and environment notes.  

---

## Log

### 2026-12-01

**Hours:** not clocked  
**Who:** Solo  
**Shipped:** no. Branch `develop-mobile`. Nothing committed. The working tree still holds the earlier uncommitted Flow work as well, so do not commit the whole tree as the phone slice. App version stays **v2.1.8** in the dev server. The installed Flow app does not include `/m`.

Resume here after the reboot. The owner stopped to restart the PC.

- Phone Work Flow is a web page at `/m`, not an App Store app and not something installed inside Supabase. On a wide browser it sits in a phone frame. On a real phone the frame goes away and the screens fill the display
- Sign-in on `/m` is the short phone form. The desktop welcome stays on the other routes
- The phone signs in with the Flow username and password, names itself, and waits. The PC app asks to approve or decline that device. The database password stays in `cloud-link.json` on the computer. An approved phone is remembered and opens on the next visit
- The computer must already have linked Supabase. A phone that is not on this PC still needs the site hosted, because the phone and the PC app have to reach the same API
- Screens: projects and a paper-trail note, quotes, invoices, reports. Share is on the PDF preview
- Files: `backend/app/mobile_link.py`, `backend/app/mobile_session.py`, `backend/app/api/mobile.py`, `frontend/app/m/`, `frontend/modules/mobile/`, `frontend/components/phone-link-prompt.tsx`
- Tests: `backend/tests/test_mobile_link.py` passed (7). Signed-in screens were not clicked through in the browser
- To open it again: close the installed Flow app if it is holding ports 3470 and 8470, start the dev API and UI the usual way, then open http://localhost:3470/m. Do not use the installed app for this slice

### 2026-11-23

**Hours:** not clocked  
**Who:** Solo  
**Shipped:** no version bump. App remains **v2.1.6**. Dev server only. The installed setup and portable exe do not include this until the next desktop build.

The working books stay in the local SQLite file. Supabase gets changed rows in the background, about every 10 minutes, when the cloud link is live. Requests do not use Postgres. Resume from this section and from [docs/TODO.md](docs/TODO.md).

- Sign-in and app start on a live cloud link run the full cloud check before the books open. The screen shows a spinner: "Checking the cloud for the latest invoice numbers." If the cloud cannot be reached, the app still opens
- Log out on a live link runs that same check, shows "Syncing updates", and signs out only after the server says the copy is up to date. Stay, Try again, and Log out anyway are the choices when it does not finish. A local-only file logs out immediately
- A new quote, invoice, or RFQ made while the cloud sequence is not confirmed is saved as `s-QTE-001`, `s-INV-001`, or `s-RFQ-001`. That tag does not use the real sequence. The editor says it is temporary
- The next successful sync replaces those tags, oldest first, with the next real number (so `s-INV-001` can become `INV-042`) and rewrites paper-trail lines that contain the old number
- Everyday sync uploads a row that exists only on this PC. It removes a local row only when the cloud recorded a newer delete. The first sync on a device copies cloud rows down before any upload
- Photos, logos, and PDFs stay on the PC that saved them
- Tests: `backend/tests/test_cloud_sync.py` and `backend/tests/test_provisional_numbers.py` passed. Frontend typecheck passed. API health on 127.0.0.1:8470 returned 200 and the UI on port 3470 returned 200 after the API restart. Sign-in was not clicked in the browser
- Do not rebuild the installer unless asked. Do not bump 2.1.6. Do not point requests back at Supabase. The fast logout that skips the full table walk was discussed and not built
- On project 31 (Gary - Silverlakes), wage 216 is gone and must be entered again. Wage 217 remains: commission R5,357.67 on 2026-11-23 for Ruan Farquhar, paper-trail entry 827. The supplier created the same day was removed by an earlier sync and must be created again. The Build It ledger remained

### 2026-11-19

**Hours:** not clocked  
**Who:** Solo  
**Shipped:** no version bump. App remains **v2.1.6**. Dev only.

Cabinet Flow and Stone Flow share the jobcard cutting report. Notes are in [docs/CABINET_FLOW.md](docs/CABINET_FLOW.md) under Hand placement, 2026-11-19.

- Optimization opens the cutting report as a popup. The in-page list, View Optimization, and Batch Optimize are gone
- Left-click on a part face drags. Right-click close to an edge marks that edge. The coloured letter is drawn on the edge and repeated on the Edge instructions list
- A turn that overlaps moves into open space on the same sheet. If no space is found, the part lifts in orange and a click sets it down. Escape puts it back. A part is not moved onto another sheet
- Keep offcuts stay as they were during the drag and are measured again only when the part is set down
- Right-click a face to add up to three rectangle, square, or circle cut-outs. One typed edge spacing calculates the opposite edge. Gaps between two or three blocks are typed. A circle asks for its center and radius. Cut-outs print on the report and save on `nest_plan`
- Pricing is unchanged. Signed-in clicking in the browser was not done

### 2026-11-17

**Hours:** release cut  
**Who:** Solo  
**Branch:** `develop`  
**Shipped:** **v2.1.6** `Flow-2.1.6-Portable.exe`

- Budget vs Actual income section: headings and description-and-value lines for variance orders

---

### 2026-11-13

**Hours:** release cut  
**Who:** Solo  
**Branch:** `develop`  
**Shipped:** **v2.1.5** `Flow-2.1.5-Portable.exe`

- Project groups and merge
- Budget headings and sublines
- Split expense as one trail line
- Project costing profit as a rand amount
- Staff loan export file name

---

### 2026-10-08

**Hours:** release cut  
**Who:** Solo  
**Branch:** `main`  
**Shipped:** **v2.1.4** `Flow-2.1.4-Portable.exe`

- Paper trail Add keeps the last date for the browser tab
- Refunds on expenses, wages, and traveling, including paid dates
- Invoice part payments, expense quantity, and Work Flow month profit and loss

---

### 2026-09-30

**Hours:** docs only  
**Who:** Solo  
**Branch:** `main`  
**Shipped:** nothing. App remains **v2.1.3**

- Agreed Cabinet Flow is a fresh cabinetry module inside Flow. iDev-ERP (`mycuttinglist-app` 4.4.29, local repo under `Documents\GitHub\iDev-ERP`) is the reference product, not code to merge
- Living brief written: `docs/CABINET_FLOW.md`
- Pointers updated: `docs/README.md`, `MODULES.md`, `TODO.md` §5, `DECISIONS.md`, `WHAT_IS_THIS_APP.md`, `FILE_TREE.md`
- No `cabinet_*` tables, no backend module, coming-soon hub unchanged
- Still open: whether cabinet quotes reuse Work Flow documents, and whether old Supabase jobs are ever imported

---

### 2026-09-23

**Hours:** release cut  
**Who:** Solo  
**Branch:** `main`  
**Shipped:** **v2.1.3** `Flow-2.1.3-Portable.exe`

- First portable EXE since 2.1.1 (2.1.2 was source-only)
- Project costing sheet, traveling, absences, print preview
- Quote / invoice / RFQ Back returns to the page that opened the document

---

### 2026-09-02

**Hours:** in progress  
**Who:** Solo  
**Branch:** `feature/practice-module`  
**Shipped:** **v2.1.0** `Flow-2.1.0-Portable.exe`

#### Products library
- Work Flow catalogue named **Products** (not Stock) so goods, labour, and other repeating lines fit
- Fields: name, description, category, supplier stock code, cost, markup %, retail
- Type-to-pick on quote/invoice item lines fills description + retail; cost stays on the card
- Markup % bidirectional; categories typed/grouped with typeahead

#### Quotes / print
- Duplicate quote; client-file Duplicate / Print preview / Process to invoice
- In-app preview (288 DPI); Save PDF + Print; preview closes after print
- Quote number: rounded 50% yellow chip

#### Ledger Flow
- Ledger list grouped Income → Expense → Transfer
- Bank Zero Check Account sample island

#### Desktop
- v2.1.0 portable EXE; crash logs from 2.0.1 still apply

---

### 2026-08-24

**Hours:** in progress  
**Who:** Solo  
**Branch:** `feature/practice-module`

#### Local ports
- Reserved **UI :3470** and **API :8470** so Flow does not sit on Next `:3000` or uvicorn `:8000`

---

### 2026-08-17

**Hours:** setup session  
**Who:** Solo  
**Branch:** `feature/practice-module` (do not treat as a shipping EXE)

#### Module architecture
- Modular monolith: core stays statement digest; bolt-ons live in `backend/app/modules` + `frontend/modules`
- Registry mounts Practice without dumping tables into `app.models` or routes into `app.api`
- One EXE / one SQLite / one login — updates still ship core + modules together

#### Practice scaffold
- Clients + suppliers libraries
- Projects library + project file (info sheet + paper trail + Add note)
- Quotes / invoices placeholders
- Docs: `docs/MODULES.md` is the map

---

### 2026-08-04

**Hours:** multi-session (desktop product track through v1.3.0)  
**Who:** Solo  
**Release:** **Flow v1.3.0** portable EXE  

#### Desktop shell
- Frameless window, custom titlebar, splash (logo + quotes, ≥6s)  
- API proxy `/api`, free port, process-tree kill on quit  
- Portable build pipeline + version sync from `VERSION`  

#### First-run & auth
- FirstTimeSetup multi-step; 10-card How to use guide  
- Returning user: Welcome back + simple themed login  
- Force first-time flags off for production builds  

#### Trial & license
- 30-day silent trial; Option C read-only after expiry  
- Offline key activation  

#### Multi-client workspaces
- Primary profile = app login; extra profiles = workspace username + password at create  
- Full-app switch gate; cascade profile delete  
- Removed mistaken “set workspace password on any profile” form  

#### Product UX
- Settings → five hubs + Preferences page  
- Upload 3-step + unallocated pulse  
- Dashboard shares Reporting monthly chart component  

#### Docs
- `docs/RELEASE_NOTES.md`, TODO / UPDATES / README refreshed for 1.3.0  

### 2026-07-31

**Hours: 12.0** (end-of-day estimate for a long single session)  
**Who:** Solo  

#### Auth & shell
- Free passwords + classic strength meter (advisory only)  
- Guest login (ephemeral; nothing saved)  
- Post-login → Dashboard  
- Footer: powered by IdevConsulting (Pty) Ltd  
- Global currency dropdown; Individual/Business profiles; logo + reg/VAT letterhead  

#### Upload & transactions UX
- Multi-file upload queue; disclaimer gate  
- Queue scroll: top → mid-track → bottom (no jump thrash)  
- Transactions: Unallocated/Allocated; month groups; collapse prefs **cleared on wipe**  
- Capitec: `Bank Fee` under amount (meta row with Ref); never Fee+Amount net  
- Wipe year/month + clear expand/collapse memory for wiped period  

#### Parsers (four locked islands)
| Bank | Module | Status |
|------|--------|--------|
| Discovery Personal | `discovery_pdf.py` | ✅ Locked — **226 txs · 100%** human |
| FNB Gold Business | `fnb_pdf.py` | ✅ Locked — **1000+ txs · 100%** human |
| Capitec Business | `capitec_pdf.py` | ✅ Locked — sample edition-1; **bulk TBD** |
| Nedbank Personal | `nedbank_pdf.py` | ✅ Locked — sample edition-1; **bulk TBD** |

- Capitec: Amount only; fee-only R0 + fee; Bank Charges fee siblings; Monthly Service Fee kept  
- Nedbank: dual-column fee vs `*` debit; R0.00 description lines kept  
- Isolation docs: `docs/PARSER_STABILITY.md`  
- Backend: single process default (`LEDGERFLOW_RELOAD=1` for watch) — fixed dual-server 0-tx imports  
- Regression: 7 tests green  

#### Reporting (skeleton)
- Hub + detail routes; monthly FY chart; graph type memory  
- Chart Y-axis: Amount label left of currency ticks  
- **Not calibrated yet** — waiting on Discovery data capture  

#### Ops
- Full docs pass EOD: TODO, DECISIONS, FILE_TREE, PARSING, PARSER_STABILITY, README, this log  

---

### Next phase (do in order)

1. **Capture Discovery Personal data** — multi-statement import; confirm against PDFs  
2. **Reporting calibration** — only after data is in (charts, P&L, SA reports, budgets, PDF)  
3. **Later:** bulk Capitec Business + Nedbank Personal multi-statement accuracy  

---

## Running total by month

| Month | Hours |
|-------|------:|
| 2026-07 | 12.0 |
| **All time** | **12.0** |
