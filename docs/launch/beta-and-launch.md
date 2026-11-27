# Phase 8: beta and launch kit

Everything in this folder is a draft for the maintainer to post. Nothing here posts on its own.

## 1. Before the private beta

| Step | Where | Done when |
|---|---|---|
| Pick the public repo slug and set `SMARTDOCK_REPO`, `SITE_URL`, `WINGET_ID` | release workflow variables | Feedback links in the app open the right repo |
| Code-signing certificate (`SMARTDOCK_SIGN_PFX` + password) | repo secrets | SmartScreen shows the publisher name |
| Updater key pair (`tauri signer generate`), public key in `SMARTDOCK_UPDATER_PUBKEY` | repo variables/secrets | Settings → About finds updates |
| Tag `v0.2.0-beta.1` | git | Draft release has the installer, `latest.json`, `SHA256SUMS.txt` |
| Clean-VM pass (below) | Windows 10 + 11 VMs | Every row ticked |

### Clean-VM checklist (per release)

- [ ] Windows 10 22H2 + Excel 2016 (MSI): install, first-run setup, sample workbook, one built-in tool, one AI request, undo, uninstall leaves no `SmartDock*`/`ExcelBridge` process.
- [ ] Windows 11 + Excel 2021: same, plus `xlookup` request uses XLOOKUP (status dot says Excel 2021).
- [ ] Windows 11 + Microsoft 365: same, plus a spilling formula request.
- [ ] Excel in cell-edit mode → "Press Esc in Excel" message.
- [ ] Protected sheet → clear error, nothing half-applied.
- [ ] 1M-row sheet → large-range ops refuse and suggest a checkpoint.
- [ ] German or French locale (comma decimals): formulas written in English still calculate.
- [ ] Two Excel instances open: the pill follows the one in front.
- [ ] Close the workbook → its undo history is gone after ~10 s; reopen → nothing to undo.
- [ ] History off (default): restart → History list is empty. History on: it survives.

## 2. Private beta (50–100 people)

Who: finance analysts and associates (modelling, month-end close), quants and data people who live in Excel, ops/admin, a few students. Aim for at least a third on Excel 2016/2019, since that's where Copilot isn't.

How:
1. Invite by email with the download link and a 3-line "what to try" list:
   - "colour code", "audit", "trace" on a model you know well
   - "describe" or "correlation" on a returns sheet
   - one request in your own words, typed or spoken
2. Feedback comes in through **Settings → Send feedback**, which opens a prefilled GitHub issue (text + app/Excel version only). Label `beta`.
3. Weekly: triage `beta` issues, fix the top 3, ship `beta.N+1` (the updater delivers it).
4. Exit criteria: 2 weeks with no new crash class, ≥ 80% of AI runs applied without manual correction on strong models (≥ 60% local 8B), time to first successful action < 3 min.

## 3. Launch posts

Drafts below. Post from the maintainer's own accounts and follow each community's rules (r/excel allows tools only in specific threads or with mod approval: message the mods first).

### Product Hunt

**Name:** Smart Dock
**Tagline:** The free AI dock for Microsoft Excel: type or say it, preview it, undo it
**Description:**
Smart Dock is a small bar that docks next to Excel on Windows. Type or say what you want ("dedupe by email", "sensitivity of NPV to WACC and growth", "colour code this model") and it shows a preview, applies it to your live workbook and keeps a one-click undo. It runs with a model on your PC (Ollama, LM Studio), a free cloud tier, or your own key. Works on Excel 2016 and later. MIT-licensed, no account, nothing leaves your PC unless you choose a cloud model.

**First comment (maker):**
I built this after one too many evenings of CSV imports eating leading zeros and pasting the same IFERROR wrapper into 400 cells. It's free and open source. The finance pack (colour coding, model audit, trace precedents, sensitivity tables, XIRR, amortisation, rolling vol, correlation) needs no model at all. I'd love to hear which Excel chore you'd want next.

### Show HN

**Title:** Show HN: Smart Dock – a local-first AI overlay for Excel (Windows, MIT)

**Text:**
Smart Dock attaches to the running Excel over COM (a small .NET bridge), turns a typed or spoken request into a plan of ~70 typed operations, previews the diff, applies it, checks for new error cells, and journals inverses so one undo reverts the whole run (Excel's own undo stack is wiped by automation). Speech is transcribed on-device (Parakeet via ONNX). Models: anything OpenAI-compatible, Ollama/LM Studio locally, or your own keys; small local models get a router that narrows the tool list. ~60 deterministic tools run with no model call. The bridge probes which functions your Excel has, so 2016 users get INDEX/MATCH and 365 users get XLOOKUP/LET. Tauri + React + TypeScript; MIT.

### r/excel (only after mod approval, in the allowed thread)

**Title:** I made a free, open-source tool that does the repetitive Excel stuff from one-word commands (works on 2016)

**Body:**
Not selling anything: it's MIT and has no account. It's a bar that sits next to Excel; you type things like `trim`, `text to number Amount`, `dedupe by email`, `iferror`, `make absolute`, `show in millions`, `irr Cash flow`, `rolling vol 20 Returns` and it does it with a preview and an undo. There's an optional AI mode that can use a model running on your own PC. Happy to answer questions and take requests for the chores you do most.

## 4. After launch (first 90 days)

Track the success metrics in §15 of the plan from opt-in signals only (GitHub issues, release download counts, voluntary survey). The app sends no telemetry.
