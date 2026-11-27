# AutoExcel (codename)

Free, private, voice-first AI overlay for Microsoft Excel on Windows. Full spec: [docs/AutoExcel-Implementation-Plan.md](docs/AutoExcel-Implementation-Plan.md). Key decisions: [docs/adr](docs/adr).

## Status

**Phases 6–7 — Polish, safety, packaging and the website.** First-run setup (theme, model, voice, starter toolbar, privacy, a sample workbook to try). Privacy modes in Settings → Privacy: **local-only** (cloud models skipped, other hosts refused), **schema-only** (structure + 5 sample rows) and **private columns** (values masked before they go to a cloud model). Settings live in `%APPDATA%\dev.autoexcel.desktop\settings.json`. Crash reports are saved locally and sent only on opt-in. The NSIS installer bundles ExcelBridge, signs when a certificate is configured, updates itself from GitHub Releases, and its uninstaller closes AutoExcel and the bridge first. The website has Features, Models (with a hardware → model picker), a Gallery with install links, Docs (the commands reference is generated from `packages/commands`), Download (latest GitHub release + checksums), Changelog, Privacy, Terms and Open-source notices. See [ADR 0009](docs/adr/0009-privacy-packaging-website.md).

**Phase 5 — Toolbars, recipes and the pain-point tool pack.** One-click buttons and one-word commands (`dedupe by email`, `sort by date desc`, `/top 10 amount`) run built-in tools with no model call. Toolbars are yours to arrange: several toolbars, picked automatically by workbook name, with five button types (built-in tool, AI prompt with `{variables}`, macro, key sequence, chain). Packs export to `.aetoolbar` files or `autoexcel://install` links. See [ADR 0008](docs/adr/0008-toolbars-recipes-tool-pack.md).

The tool pack (§7.4): Trim & Clean, Text → Number, Normalise Dates, Fix Leading Zeros, Remove Duplicates, Unmerge & Fill, Split / Join, change case, Remove Blank Rows, Find & Replace (regex), Convert to Table, Freeze, Filters, Sort, Transpose, Append Sheets, Combine CSV files from a folder, Safe Import (CSV with long IDs and leading zeros, lossless), Compare Two Sheets, Explain Formula, Fix #Errors, Formula/Lookup builders, Convert to Values, Quick Summary, Pivot / Chart from a sentence, Top/Bottom N, Format as Report, number-format presets, data bars, dropdowns, banded rows, Health Check, Performance Doctor, External Links, Unhide All, Protect, Save Checkpoint, Export to CSV/PDF, Macro Writer and Run Macro (code is always shown before it runs).

**Phase 3 — Models & settings.** Type or speak a request; AutoExcel reads the workbook's structure, composes a grounded task from your words, asks your model for a plan, previews every step (before/after grids for data changes), applies it to the live workbook, checks for new error cells, and keeps a one-click undo for the whole run. Speech is transcribed on your PC (Parakeet TDT 0.6B v3, about 670 MB, one-time download).

Models: Ollama, LM Studio and llama.cpp (found automatically on their default ports) or any local OpenAI-compatible server; free cloud tiers (Google Gemini, Groq, OpenRouter, Cerebras, Mistral); and your own keys for OpenAI, Anthropic, DeepSeek, xAI, Azure OpenAI or any OpenAI-compatible endpoint. Pick a planner and an optional fast model, set a fallback chain that is tried on rate limits and outages, and watch tokens and estimated cost against an optional monthly budget. Each model uses native tool calling; models that can't do it reliably are switched to JSON-in-prompt automatically. See [ADR 0007](docs/adr/0007-provider-registry-and-routing.md).

The **Prompt Composer** (`packages/agent/src/composer.ts`) runs locally with no model call: it drops fillers and resolves self-corrections ("column C, no, D"), snaps mangled header names to the real ones ("Q three revenue" becomes `Q3_Revenue`), and pins "this", "the email column", "this sheet" and "last month" to addresses and dates. Spoken requests that would remove data, and anything ambiguous, stop at an editable confirm card with quick-pick answers and a "Show me the prompt" view.

## Layout

```
apps/desktop      Tauri v2 app (React UI in src/, Rust in src-tauri/: bridge client, model HTTP, keys, Excel tracking)
apps/website      Next.js marketing/docs site
packages/ui       Design tokens (tokens.css), Tailwind v4 preset (theme.css), shared components
packages/agent    Op catalogue, plan parsing, prompts, plan → preview → apply → verify loop, provider
                  registry, router, fallback chain, usage meter, macro writer; eval/ holds the 20-task model eval
packages/commands Tool Library (built-in tools → deterministic plans) and the one-word command parser
packages/recipes  Recipe/toolbar/pack schema, invocation, chains, packs, deep links, starter packs
bridge/           ExcelBridge (.NET 10): live Excel over COM, ~50 ops, undo journal; live smoke tests
evals/            End-to-end acceptance driver, Phase 5 tool-pack test, scripted mock model server
packaging/        winget manifest generator
docs/             Plan + ADRs
```

## Prerequisites

- Windows 10/11 with desktop Excel 2016 or later
- Node 22+, pnpm 10, Rust stable (MSVC), WebView2
- .NET 10 SDK (pinned by `global.json`)
- A model: [Ollama](https://ollama.com) with `ollama pull qwen3:8b` (free, local), a free cloud key (Gemini, Groq, OpenRouter, Cerebras, Mistral), or your own API key

## Commands

```powershell
pnpm install
dotnet build bridge/ExcelBridge      # builds bridge/out/ExcelBridge.exe (the app finds it there in dev)
pnpm dev:desktop                     # Tauri app with hot reload
pnpm dev:web                         # website on http://localhost:3000
pnpm lint; pnpm typecheck; pnpm test; pnpm build
```

Release build (NSIS installer in `apps/desktop/src-tauri/target/release/bundle/nsis`; signs when `AUTOEXCEL_SIGN_PFX` or `AUTOEXCEL_SIGN_THUMBPRINT` is set, see `apps/desktop/scripts/sign.ps1`). Tagging `v<version>` runs the same build in `.github/workflows/release.yml` and adds the updater manifest, checksums and winget manifests:

```powershell
pnpm --filter @autoexcel/desktop release
```

Live tests (need Excel; they only touch the workbook you name, which must be disposable):

```powershell
node bridge/tests/live-smoke.mjs Scratch.xlsx          # bridge ops + undo against live Excel
node evals/mock-llm.mjs                                # scripted model on :18080, then start the app with
                                                       # $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333"
node evals/e2e-acceptance.mjs Scratch.xlsx             # Phase 1 acceptance through the real UI
node evals/tool-pack.mjs Scratch.xlsx                  # Phase 5: every tool + undo, lossless CSV import
```

Model eval (Phase 3 acceptance: ≥ 85% with a strong BYOK model, ≥ 65% with an 8B-class local model). With no settings it plans with golden answers, which checks the harness only:

```powershell
pnpm --filter @autoexcel/agent eval
$env:EVAL_PROVIDER="ollama"; $env:EVAL_MODEL="qwen3:8b"; $env:EVAL_MIN="0.65"; pnpm --filter @autoexcel/agent eval
$env:EVAL_PROVIDER="anthropic"; $env:EVAL_MODEL="claude-opus-5-5"; $env:EVAL_API_KEY="<key>"; $env:EVAL_MIN="0.85"; pnpm --filter @autoexcel/agent eval
```

`EVAL_MODE=json|tools` forces one tool-calling mode, `EVAL_ROUTER=0` shows every op, `EVAL_OUT=report.json` saves the results.

Voice (offline; needs the speech model, downloaded from Settings → Voice or with `--download` below):

```powershell
node apps/desktop/scripts/fetch-onnxruntime.mjs                                   # pinned onnxruntime.dll (dev checkout)
cargo run --release --example voice_bench --manifest-path apps/desktop/src-tauri/Cargo.toml -- --download clip.wav
node --experimental-strip-types evals/voice-acceptance.mjs                       # Phase 2 acceptance: speech → TaskSpec < 1.5 s
```

## Using the overlay

- First launch opens a short setup (Settings → About → "Run first-time setup again" brings it back).
- The pill docks to Excel's top-right and hides when another app is in front. Drag it anywhere; it remembers the spot relative to Excel.
- `Ctrl+Shift+Space` focuses/hides it (also: tray icon). `Esc` closes the panel, then hides the pill.
- Hold `Ctrl+Alt+Space` anywhere (or hold the mic button) and speak, then let go. A quick tap on the mic starts recording and a second tap stops it; `Esc` cancels. A level meter shows while it listens.
- Click a toolbar button, or type a command (`trim`, `dedupe by email`, `format currency amount`, `/` lists them all). Safe tools apply at once; anything that changes data shows a preview first.
- The blocks icon opens **Toolbars & tools**: arrange buttons (drag or arrows), make more toolbars and give each workbook-name patterns (`*budget*`), browse the Tool Library, write recipes (AI prompt, built-in command, macro, key sequence, chain) with typed and spoken names, and import/export packs or install a starter pack.
- Run the same AI request three times and AutoExcel offers to save it as a button.
- Macros: **Run Macro** lists the macros in open workbooks and Personal.xlsb; **Macro Writer** writes one from a description. You always see the code (with warnings for risky calls) before it runs, and a safety copy of the workbook is saved first. Listing or inserting code needs Excel's "Trust access to the VBA project object model" setting.
- Type a request → review the plan → **Apply**. **Undo** (or `Ctrl+Alt+Z` anywhere) reverts the last AI action; History lists every run.
- Settings (sliders icon) → **Models**: choose the planner, an optional fast model and a fallback chain. Open a provider to save its API key (stored in Windows Credential Manager), test the connection and see its models with tool, vision, context-size and price badges. You can also pick a tool-calling mode, set a monthly budget and see today's and this month's usage. → **Voice**: download or delete the speech model, pick a microphone. The sun/moon icon switches theme.
- If Excel is mid-edit you'll be asked to press Esc in Excel first.
