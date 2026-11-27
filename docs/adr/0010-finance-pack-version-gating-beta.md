# ADR 0010 — Name, finance pack, Excel-version gating, data policy, beta kit

- Status: Accepted (0.2.0, 2026-11-27)

## Context
The founder answered §16: the product is **Smart Dock**, MIT-licensed, Excel 2016 is the floor with more functions on 2019+, and the launch audience is finance (analysts, modelling, quants). They also asked for: no user data tied to any service of ours (only what users map is saved), an essentials-only pill, the tools left over from Phase 5, Phase 8 (beta and launch), and a livelier website.

## Decision
- **Rename** everything from AutoExcel to Smart Dock: package scope `@smartdock/*`, C# namespace `SmartDock.Bridge`, Tauri identifier `dev.smartdock.desktop`, deep links `smartdock://`, packs `.sdtoolbar` (`format: "smartdock-toolbar"`), env vars `SMARTDOCK_*`. Nothing had shipped, so no migration. Internal `--ae-*` CSS tokens and `ae-*` storage keys stay (not user-visible).
- **Finance pack** (`packages/commands/src/finance.ts`, categories *Finance & models* and *Quant & stats*). Deterministic plans wherever the job is mechanical; AI briefs only where judgement is needed (sensitivity layout, DCF, Monte Carlo, Goal Seek in free words). Templates write **live, auditable formulas** with inputs typed in blue, and use only functions Excel 2016 has (STDEV.S, NORM.S.DIST, PERCENTILE.INC, COUNTIFS, CORREL, SLOPE, T.DIST.2T, PMT…). A unit test fails if a finance/quant template uses XLOOKUP, FILTER, LET, TEXTJOIN, IFS and so on.
- **New bridge ops** (`FinanceOps.cs`): `structure.unpivot`, `audit.trace`, `audit.model`, `workbook.refreshAll`, `format.colorCode`, `analysis.dataTable`, `analysis.goalSeek`, `formula.wrap`, `formula.anchor`, `write.scale`, `names.fromHeaders`, `workbook.contents`; plus `colorScale` conditional formats and finance number-format presets. Every mutating op journals an inverse (new undo kind `deleteNames`). `workbook.refreshAll` can't be undone (it re-reads external data); it's marked `modifies`, so it's always previewed.
- **Excel-version gating.** 2016–365 all report version 16.0, so `ExcelFeatures` evaluates one probe formula per feature (TEXTJOIN, IFS, SEQUENCE, XLOOKUP, LET, LAMBDA, TEXTSPLIT) and derives a tier: 2016, 2019, 2021 or 365. It's cached per Excel window and returned by `bridge.status` and `context.snapshot` (`excel`). The planner prompt gets one line saying which functions exist; schema-only privacy keeps the `excel` field since it holds no workbook data.
- **Data policy.** Saved: toolbars, recipes, aliases, settings and the usage totals behind the budget meter (model and token counts only, no prompts). Request history is **opt-in** (`prefs.saveHistory`, asked in setup and in Settings → About); turning it off deletes what's saved. The undo journal persists across restarts but `Journal.ForgetClosed` deletes a workbook's runs once it's missing from two status checks in a row (~10 s). The app talks to no service of ours; the only network calls are to the model the user picks, GitHub Releases (update check, opt-out) and the crash endpoint (opt-in, unset by default).
- **Missing Phase 5 tools.** Unpivot and Trace Precedents are bridge ops. **Scheduled Refresh** is an app-side timer (`refresh every 15`, `stop refreshing`) that only runs while Smart Dock is open, so there's no background service and no VBA `OnTime`. **Record Steps → Recipe** records what the user runs through Smart Dock (tools with their arguments, recipes, AI requests) and saves it as a chain button with `chainFromRecording`. It doesn't record clicks made directly in Excel (that would need a macro recorder hook or UI automation).
- **Pill.** The theme toggle left the panel header; Settings → About has Match Windows / Light / Dark. The pill shows a REC chip while recording and a refresh icon while a schedule runs, and clicking either stops it. The pill's text box already takes free-form prompts; its placeholder now says so.
- **Phase 8.** Settings → Send feedback opens a prefilled GitHub issue (`open_url`, a Tauri command limited to https links on an allowlist). It includes only the user's text and the app and Excel versions. Issue templates are in `.github/ISSUE_TEMPLATE`. `docs/launch/beta-and-launch.md` holds the beta plan, a clean-VM checklist and draft launch posts; nothing posts automatically.
- **Website.** It follows the system theme (no toggle). The hero headline is "Tired of ___? Just say it." with the pain point rotating (blur-out/rise-in). The page has a pointer spotlight over the grid, slowly drifting green blobs that show through frosted cards, card borders that light up under the pointer, scroll reveals done in CSS (`animation-timeline: view()`, progressive), a command ticker built from the real tool library, and a try-it toolbar. The try-it toolbar runs the real parser and tool library on a demo sheet, loaded on first use. All motion stops under `prefers-reduced-motion`.

## Consequences
- 94 built-in tools. Finance users get model hygiene and quant templates with no model, on any Excel from 2016 up.
- Trace arrows that `audit.trace` draws aren't journaled. They're display-only, and Excel's own Remove Arrows clears them.
- Formula-pattern checks in `audit.model` compare each cell with its immediate neighbours (R1C1). A deliberate one-off formula in the middle of a row is flagged, which matches how reviewers work.
- Not verified here: the new bridge ops against live Excel (they build and are covered by plan-level tests; `evals/tool-pack.mjs` needs extending on a machine with Excel), and Lighthouse on the new home page.

## Addendum: Google Sheets (beta)
- Free to run: users sign in with their own Google account, and the Sheets API has no charge at
  normal quotas. No server of ours is involved. One OAuth client per build (`docs/google-sheets.md`).
- **Same protocol as Excel.** `createSheetsBridge` implements `bridge.call` for 28 ops: write,
  formula fill, formats, conditional rules incl. colour scales, freeze, filters, sort, sheets and
  rows/columns, the cleaning ops, scale, IFERROR/ROUND wrapping, colour coding and unpivot. The
  desktop `bridge` forwards to it while a sheet is open, and planning is limited to `SHEETS_OPS`.
  Unsupported ops (pivots, charts, tables, VBA, CSV import, trace/audit) fail with a clear message.
- **Undo**: snapshot of `userEnteredValue` + `userEnteredFormat` for the touched rectangle (capped at
  50k cells), plus structural inverses. It lives in memory for the session; Google's version
  history covers the rest.
- **Tokens never reach the webview**: Rust holds them, `google-*` secret names are reserved, and
  `llm_fetch` refuses to send them.
- Not verified live (needs an OAuth client and an account). Covered by Rust unit tests (PKCE,
  encoding, path allowlist) and 8 bridge tests against an in-memory fake of the API.
