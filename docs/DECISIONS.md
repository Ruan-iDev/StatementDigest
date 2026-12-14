# Decisions log

**Last updated:** 2026-12-14 · the phone link is the iDev Cloudflare app, and the phone can switch profiles  

Record **agreed** product/tech decisions so we don’t re-debate after session drops.  
Format: date · decision · why · status.

---

## Agreed

| Date | Decision | Why | Status |
|------|----------|-----|--------|
| 2026-12-14 | The phone the computer links to is the Cloudflare Worker in `phone-cloud/`, on the iDev Consulting account ruan@idevconsulting.dev, at https://flow-phone.ruan-7a3.workers.dev. The database address stays in Cloudflare KV. The phone only receives a business code. Do not rename the `ruan-7a3` workers.dev subdomain, because that account already hosts `infinite-letters`. The Constructive Image worker and the Fly site are not the computer’s phone link | Fly was slow and ran out of credits. The first Cloudflare publish used the Constructive Image account by mistake | Agreed. Setup v2.1.19. The old Constructive Image worker was left online |
| 2026-12-14 | After Flow sign-in, the phone asks which profile to open. The first profile opens with that sign-in. Any other profile asks for its workspace username and password. Lists and new quotes and invoices belong only to the chosen profile. A new phone document is a draft with one line and uses that profile’s number, including a client invoice prefix when that client has the override on | A quote or invoice is sometimes needed away from the PC, on a profile that is not the first one | Agreed. On the iDev worker. PDFs, costing, wages, travel, RFQ, and meetings are not on this phone yet |
| 2026-12-14 | Financial year start and default currency live on Work Flow → Configuration → Company details. The Settings Preferences tile is gone. A client can override invoice numbers from the Edit client sheet. The label is “Override default Invoice Numbers With Custom Labels (This Client Only)”. New invoices for that client use the prefix. Quotes stay on QTE. Issued invoices keep their numbers | Those settings were hard to find, and some clients need their own invoice labels | Agreed. In the v2.1.19 setup |
| 2026-12-04 | On the phone, Clients, Quotes, Invoices, and Projects can add the same kinds of records as the computer. A project trail can add Notes, Costing, Quote, Invoice, RFQ, Expense, Wages, Traveling, Received payment, and Meeting. Staff and a sales ledger are still created on the computer. Reports, Cabinet, and Stone stay off the phone | The plus had disappeared, and a project that could only be viewed was not enough | Agreed. On the phone site image `deployment-01M90CZ9H9ETCR79BW41H7WM4W`. Committed on `main` in v2.1.17 |
| 2026-12-04 | Installation checks run only on the launch the setup file starts. Every later launch from the shortcut is the black splash, Welcome, and quote, and still waits 6 seconds | The checklist was showing on every open after install | Agreed in source. The running installed copy keeps the old splash until the new setup is run |
| 2026-12-03 | A new phone links from **Connect a new device**, which shows **Scan this QR Code with your Phone**. The phone stores the business code and signs in with the Flow username and password. The database password stays off the phone. The public site asks to be added to the home screen and then opens full screen, without the browser bar | A browser tab is not the phone experience, and the typed Phone site card on the computer was not needed | Agreed. Setup v2.1.17 and the phone site. Committed on `main` |
| 2026-11-23 | Working books stay in the local SQLite file. A live Supabase link copies changed rows in the background, about every 10 minutes. Sign-in and log out run a full check with a spinner. If that check cannot reach the cloud, a new quote, invoice, or RFQ is numbered `s-QTE-001`, `s-INV-001`, or `s-RFQ-001` until a later sync replaces the tag with the next real number | Every request on remote Postgres made the app slow, and two PCs could take the same invoice number | Agreed. In the dev server. Not in the v2.1.6 installer |
| 2026-07-31 | Dashboard hubs: Upload, Transactions, Reporting, Settings | Simpler than many nav items | Agreed |
| 2026-07-31 | Settings contains: Bank profiles, Ledgers, Rules (+ prefs) | Setup tools nested under Settings | Agreed |
| 2026-07-31 | Soft grey UI + neon section accents | Finance apps feel lifeless | Agreed (implemented v1) |
| 2026-07-31 | **Cannot upload without a bank profile**; modal gate → Create Bank Profile | Parser needs a recipe; florist-safe order | Agreed |
| 2026-07-31 | Profile creation uses **sample statement first**, then name + options | Teach from real file | Agreed |
| 2026-07-31 | Users never maintain a “script terminal”; friendly options only | Non-technical users | Agreed |
| 2026-07-31 | Upload queue: multi-file; process **one-by-one**; background toast | Large statements / UX | Agreed |
| 2026-07-31 | Rules: preview similar txs; apply selection; future auto-allocate | Power without complexity | Agreed |
| 2026-07-31 | Keep **original** bank type/details when user edits (for rules) | Rules stay stable | Agreed |
| 2026-07-31 | Reporting drill-down → edit ledger or unallocate | Fix mistakes without SQL | Agreed |
| 2026-07-31 | PDF export: portrait **and** landscape | Accountant sharing | Agreed |
| 2026-07-31 | Living docs in `docs/` + root `devlog.md` | Resume after dropped sessions | Agreed |
| 2026-07-31 | **Password**: any non-empty; strength meter advisory only | Lower friction | Agreed |
| 2026-07-31 | **Guest login**: no app account required | Try without registering | Agreed |
| 2026-08-06 | **Guest = full product** (bank profiles, import, ledgers, reports); local SQLite writes allowed; no account password | Users must prove *their* bank works before subscribe; free account still for locked private login | Agreed |
| 2026-08-06 | **No user-facing bank profiles** — Upload Step 1 is **Select your bank** (supported banks only); Settings bank-profile tile removed; backend still auto-creates internal bank profile for import routing | Banks are fixed calibrated options; extra naming step was friction | Agreed |
| 2026-08-06 | **Bank dropdown = brand only** (FNB, Capitec, Discovery, Nedbank); each brand has multiple backend calibrated **layouts** tried on import | Users pick bank; we absorb product/language variants (e.g. FNB Gold Business + Fusion AF personal) | Agreed |
| 2026-07-31 | **Parser islands**: one module per bank; routing only in `base`/`detect` | Prevent cross-bank taint | Agreed |
| 2026-07-31 | **Discovery Personal** locked — 226 txs human 100% accurate | Production trust | Agreed |
| 2026-07-31 | **FNB Gold Business** locked — 1000+ txs human 100% accurate | Production trust | Agreed |
| 2026-07-31 | **Capitec Business** locked (sample edition-1); bulk import TBD | Protect fees/Amount contract | Agreed |
| 2026-07-31 | **Nedbank Personal** locked (sample edition-1); bulk import TBD | Protect fee vs `*` debit rules | Agreed |
| 2026-07-31 | Capitec: Amount column only; Fees as UI `Bank Fee`; never Fee+Amount net | Match statement; avoid confusion | Agreed |
| 2026-07-31 | Capitec fee-only (Monthly Service Fee): amount R0 + fee; fee siblings → Bank Charges | Capture all lines; ledger fees correctly | Agreed |
| 2026-07-31 | Nedbank: dual-column Fees+Debit → Bank Fee; `*` alone → normal debit; keep R0.00 lines | Match statement | Agreed |
| 2026-07-31 | Backend default **no file-watch reload** (`LEDGERFLOW_RELOAD=1` to enable) | Dual reload parents caused 0-tx imports | Agreed |
| 2026-07-31 | Wipe transactions also clears month expand/collapse localStorage for wiped period | Consistency after re-import | Agreed |
| 2026-07-31 | **Next phase**: (1) Capture Discovery data → (2) calibrate Reporting → (3) bulk Capitec/Nedbank later | Reporting needs real numbers | Agreed |
| 2026-08-04 | **Distribution targets: (A) installable PC app + (B) installable mobile app** — not public multi-tenant SaaS first | Data stays on-device; testers install; privacy | Agreed (direction) |
| 2026-08-04 | **PC app** packages current stack (UI + local API + SQLite on disk) as a real installer | Reuse Next/FastAPI; file on user’s machine | Agreed (direction) |
| 2026-08-04 | **Trial Option C**: after 30 days, view books OK; block writes/exports until license key | Fair trial without hard wipe | Agreed · v1.3 |
| 2026-08-04 | **Primary workspace** = app login only; **extra profiles** set workspace username+password at create; switch = full-app gate | Multi-client aides; no separate “lock form” on My Profile | Agreed · v1.3 |
| 2026-08-04 | Settings hub = five tiles (Profile, Bank, Ledgers, Rules, Preferences); hide rules maintenance | Cleaner setup surface | Agreed · v1.3 |
| 2026-08-04 | Dashboard monthly chart = **same** Reporting `MonthlyComparisonChart` component | One source of truth; not a fork | Agreed · v1.3 |
| 2026-08-04 | Returning login: username+password only (no register tabs); register via first-time setup | Less confusion for existing users | Agreed · v1.3 |
| 2026-08-04 | **Mobile**: Android via **APK** first; iOS is a separate store build (not APK) | APK ≠ all phones | Agreed (direction) |
| 2026-08-04 | Core product logic stays one backend family; shells wrap it (desktop / mobile) | Avoid two unrelated codebases | Agreed (direction) |
| 2026-08-17 | **Modular monolith** — bolt-on modules in `app/modules` + `frontend/modules`; one EXE, one SQLite, one login | Grow Practice without rewriting statement digest; updates ship core + modules together | Agreed |
| 2026-08-17 | Practice work lives on **`feature/practice-module`**; `Develop---EXE-Build` stays EXE-safe until merge | Unfinished billing/CRM must not land in the shipping installer | Agreed |
| 2026-08-17 | Practice = clients, suppliers, quotes, invoices, **project files** with a dated paper trail — not a sales CRM | Matches “open a job file and add notes/invoices” | Agreed (direction) |
| 2026-08-17 | Module tables prefixed `practice_`; no Practice columns on core statement/ledger tables | Prevents core schema taint | Agreed |
| 2026-08-17 | Quotes, Invoices, Projects are **independent** Settings → Modules switches; invoice-from-quote only needs both on | Value-added features; no forced bundle | Agreed |
| 2026-08-17 | Project +Add = Notes / Quote / Invoice / Expense; expense → core expense ledger; invoice → core income ledger | Running costs and sales stay on the same books | Agreed |
| 2026-08-17 | Theme packs via `data-theme` + shared CSS tokens; Settings → Appearance; extra packs documented in THEME.md | Whole app follows one look; later themes do not fork modules | Agreed |
| 2026-08-24 | **Reserved local ports: UI `3470`, API `8470`** (dev + desktop) | Avoid Next `:3000` / uvicorn `:8000` and other default stacks | Agreed |
| 2026-09-02 | Work Flow **products library** = name, description, supplier stock code, cost, retail. Named Products (not Stock) so labour and other repeating lines fit. No qty-on-hand. Retail copies onto quote/invoice lines; cost stays on the card | People who quote a regular range should not retype every line | Agreed |
| 2026-09-02 | Product **markup %** is bidirectional (cost+%→retail, cost+retail→%) | Pricing without a calculator | Agreed |
| 2026-09-02 | Product **category** is free text, no defaults; same name groups; typeahead from existing names | Catalogue without a fixed taxonomy | Agreed |
| 2026-09-02 | Quote print preview: in-app PNG + Save PDF + Print (no pop-up); Print uses original PDF when possible; preview closes after print | Electron PDF pop-ups were blank | Agreed |
| 2026-09-02 | Ledger Account Management list grouped Income → Expense → Transfer | Scan by type | Agreed |
| 2026-09-30 | **Cabinet Flow** is a fresh cabinetry module inside Flow. Reference product is local **iDev-ERP** (`mycuttinglist-app` 4.4.29). Do not paste that Vite/Supabase app or its git history into this repo | Same login, one SQLite file, one EXE. The ERP keeps running until a slice here replaces a screen | Agreed (direction) · brief in CABINET_FLOW.md |
| 2026-09-30 | Cabinet Flow build waits until the owner **names a slice**. Coming-soon hub stays. No `cabinet_*` tables before that | Brief is written; code was explicitly deferred | Superseded 2026-10-02 |
| 2026-10-02 | CF is the production desk. It shares WF clients, projects, and the products catalogue. Dashboard syncs clients and projects only. New jobcard stays coming soon. No `cabinet_*` tables until the jobcard brief | WF keeps quotes, invoices, and the financial project file | Agreed |

---

## Open (need owner choice later)

| Topic | Options | Lean |
|-------|---------|------|
| Desktop shell | Tauri 2 (lighter) vs Electron (heavier) | **Tauri 2 + Python sidecar** lean |
| Mobile architecture | Full local Python on device vs lighter local engine vs companion-to-PC | TBD after PC shell works |
| Login multi-user cloud | Local open app vs real accounts | Local open for now; cloud not primary |
| Opening/Closing balance lines | Exclude always vs store as markers | Exclude from P&L (done for parsers) |
| PII defaults | Store account number in DB or never | Default **No** / don’t store |
| Profile per | Bank brand vs bank+account | Brand first; refine later |
| Queue storage | In-memory jobs vs DB table | In-memory OK; DB table if crash recovery needed |
| Capitec / Nedbank bulk bar | Same “1000+ verified” as FNB | Run bulk import when ready |
| Cabinet quote vs Work Flow quote | Shop engine only in Cabinet Flow, and link clients/money — vs a fully separate quote and invoice | Lean: shop engine in Cabinet Flow; link clients and posted income. Not locked |
| iDev-ERP Supabase history | Leave live jobs in iDev-ERP vs import old jobs into SQLite | Leave them until a slice replaces that screen |

When an open item is decided, move it to **Agreed** and update USER_FLOW / TODO.
