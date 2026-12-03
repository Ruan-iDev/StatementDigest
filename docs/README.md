# Flow — Project documentation (source of truth)

**Keep these files up to date whenever product decisions or major code change.**  
If a chat/session drops, start here and continue from `TODO.md` + root `devlog.md`.

| Document | Purpose | Update when… |
|----------|---------|----------------|
| [WHAT_IS_THIS_APP.md](./WHAT_IS_THIS_APP.md) | What the product is, who it’s for, non-goals | Vision or audience changes |
| [USER_FLOW.md](./USER_FLOW.md) | Step-by-step florist-friendly user journey | UX or workflow changes |
| [PARSING_AND_PROFILES.md](./PARSING_AND_PROFILES.md) | How the app “reads” a statement (no terminal script) | Parser / bank profile design changes |
| [PARSER_STABILITY.md](./PARSER_STABILITY.md) | **Locked bank islands** + human verification + bulk TBD | Any parser lock or accuracy claim |
| [FILE_TREE.md](./FILE_TREE.md) | What each folder/file does | Structure or ownership changes |
| [TODO.md](./TODO.md) | Living backlog + **next phase** | Every development session |
| [RELEASE_NOTES.md](./RELEASE_NOTES.md) | What shipped per version + future roadmap | Every release / portable build |
| [UPDATES.md](./UPDATES.md) | Version file + OTA channel (when enabled) | Versioning / update hosting |
| [DESKTOP_BUILD.md](./DESKTOP_BUILD.md) | How to package the Windows portable EXE | Build pipeline changes |
| [MODULES.md](./MODULES.md) | How bolt-on modules (Practice) sit on the core | Module architecture or a new module |
| [CABINET_FLOW.md](./CABINET_FLOW.md) | Living brief for Cabinet Flow and the shared Stone Flow cutting report | Cabinet Flow shape, or a change to the jobcard or optimizer |
| [THEME.md](./THEME.md) | Theme packs + how to add another | Appearance or a new look |
| [DECISIONS.md](./DECISIONS.md) | Short log of agreed decisions | After planning agreements |
| [AIBrainSelfTrain.md](./AIBrainSelfTrain.md) | Dev train / ghost feedback loop | Training feature changes |
| [DISCLAIMER_AND_LIABILITY.md](./DISCLAIMER_AND_LIABILITY.md) | Upload Accept gate + acceptance audit | Disclaimer / legal UX |
| [../devlog.md](../devlog.md) | Daily hours + session narrative | End of each work day |

**Last documentation pass:** 2026-11-23 · local-file sync, login check, and `s-` invoice numbers in the root [devlog](../devlog.md). Shipped app remains **v2.1.6**. That work is on the dev server only.

## Quick resume (next session)

1. Read **[RELEASE_NOTES.md](./RELEASE_NOTES.md)** (v2.1.6 portable EXE)  
2. Read **Next phase** in [TODO.md](./TODO.md)  
3. **(1)** Capture Discovery Personal multi-statement data  
4. **(2)** Calibrate Reporting against real numbers  
5. **(3)** Later: bulk Capitec + Nedbank accuracy; OTA channel; code signing  
6. Do **not** edit locked parsers for another bank — [PARSER_STABILITY.md](./PARSER_STABILITY.md)  
7. Work Flow lives on **`feature/practice-module`** — [MODULES.md](./MODULES.md)  
8. Cabinet Flow brief is [CABINET_FLOW.md](./CABINET_FLOW.md). Resume at [Hand placement, 2026-11-19](./CABINET_FLOW.md#hand-placement-2026-11-19). Stone Flow jobcards use that same cutting report. Pricing was not changed.
9. **2026-11-23 sync work** is in the root [devlog](../devlog.md) and the Cloud sync row in [TODO.md](./TODO.md). The dev server keeps the books local and syncs changed rows. Sign-in waits for that check. Offline invoices use an `s-` number until the next successful sync. Do not bump 2.1.6 and do not rebuild the installer unless asked. Start the dev server from `.grok/rules/dev-server.md` if ports 3470 and 8470 are down. Sign-in was not clicked.  

## Parser lock snapshot

| Bank | Status | Verified |
|------|--------|----------|
| Discovery Personal | ✅ Locked | 226 · 100% |
| FNB Gold Business | ✅ Locked | 1000+ · 100% |
| Capitec Business | ✅ Locked | Sample; bulk TBD |
| Nedbank Personal | ✅ Locked | Sample; bulk TBD |
| Bank Zero Check | ✅ Sample island | June + July 2026 samples |
