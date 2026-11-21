# AutoExcel (codename)

Free, private, voice-first AI overlay for Microsoft Excel on Windows. Full spec: [docs/AutoExcel-Implementation-Plan.md](docs/AutoExcel-Implementation-Plan.md). Key decisions: [docs/adr](docs/adr).

## Status

**Phase 1 — Excel Bridge + text agent MVP.** Type a request into the pill; AutoExcel reads the workbook's structure, asks your model for a plan, previews every step (before/after grids for data changes), applies it to the live workbook, checks for new error cells, and keeps a one-click undo for the whole run. Voice arrives in Phase 2; the full provider list in Phase 3.

## Layout

```
apps/desktop      Tauri v2 app (React UI in src/, Rust in src-tauri/: bridge client, model HTTP, keys, Excel tracking)
apps/website      Next.js marketing/docs site
packages/ui       Design tokens (tokens.css), Tailwind v4 preset (theme.css), shared components
packages/agent    Op catalogue, plan parsing, prompts, plan → preview → apply → verify loop, providers
bridge/           ExcelBridge (.NET 10): live Excel over COM, ~25 ops, undo journal; live smoke tests
evals/            End-to-end acceptance driver + scripted mock model server
docs/             Plan + ADRs
```

## Prerequisites

- Windows 10/11 with desktop Excel 2016 or later
- Node 22+, pnpm 10, Rust stable (MSVC), WebView2
- .NET 10 SDK (pinned by `global.json`)
- A model: [Ollama](https://ollama.com) with `ollama pull qwen3:8b` (free, local), or an OpenRouter API key

## Commands

```powershell
pnpm install
dotnet build bridge/ExcelBridge      # builds bridge/out/ExcelBridge.exe (the app finds it there in dev)
pnpm dev:desktop                     # Tauri app with hot reload
pnpm dev:web                         # website on http://localhost:3000
pnpm lint; pnpm typecheck; pnpm test; pnpm build
```

Live tests (need Excel; they only touch the workbook you name, which must be disposable):

```powershell
node bridge/tests/live-smoke.mjs Scratch.xlsx          # bridge ops + undo against live Excel
node evals/mock-llm.mjs                                # scripted model on :18080, then start the app with
                                                       # $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333"
node evals/e2e-acceptance.mjs Scratch.xlsx             # Phase 1 acceptance through the real UI
```

## Using the overlay

- The pill docks to Excel's top-right and hides when another app is in front. Drag it anywhere; it remembers the spot relative to Excel.
- `Ctrl+Shift+Space` focuses/hides it (also: tray icon). `Esc` closes the panel, then hides the pill.
- Type a request → review the plan → **Apply**. **Undo** (or `Ctrl+Alt+Z` anywhere) reverts the last AI action; History lists every run.
- Settings (sliders icon): pick Ollama / LM Studio / OpenRouter / any OpenAI-compatible URL, test the connection, save an API key (stored in Windows Credential Manager), switch theme.
- If Excel is mid-edit you'll be asked to press Esc in Excel first.
