# AutoExcel (codename)

Free, private, voice-first AI overlay for Microsoft Excel on Windows. Full spec: [docs/AutoExcel-Implementation-Plan.md](docs/AutoExcel-Implementation-Plan.md). Key decisions: [docs/adr](docs/adr).

## Status

**Phase 3 — Models & settings.** Type or speak a request; AutoExcel reads the workbook's structure, composes a grounded task from your words, asks your model for a plan, previews every step (before/after grids for data changes), applies it to the live workbook, checks for new error cells, and keeps a one-click undo for the whole run. Speech is transcribed on your PC (Parakeet TDT 0.6B v3, about 670 MB, one-time download).

Models: Ollama, LM Studio and llama.cpp (found automatically on their default ports) or any local OpenAI-compatible server; free cloud tiers (Google Gemini, Groq, OpenRouter, Cerebras, Mistral); and your own keys for OpenAI, Anthropic, DeepSeek, xAI, Azure OpenAI or any OpenAI-compatible endpoint. Pick a planner and an optional fast model, set a fallback chain that is tried on rate limits and outages, and watch tokens and estimated cost against an optional monthly budget. Each model uses native tool calling; models that can't do it reliably are switched to JSON-in-prompt automatically. See [ADR 0007](docs/adr/0007-provider-registry-and-routing.md).

The **Prompt Composer** (`packages/agent/src/composer.ts`) runs locally with no model call: it drops fillers and resolves self-corrections ("column C, no, D"), snaps mangled header names to the real ones ("Q three revenue" becomes `Q3_Revenue`), and pins "this", "the email column", "this sheet" and "last month" to addresses and dates. Spoken requests that would remove data, and anything ambiguous, stop at an editable confirm card with quick-pick answers and a "Show me the prompt" view.

## Layout

```
apps/desktop      Tauri v2 app (React UI in src/, Rust in src-tauri/: bridge client, model HTTP, keys, Excel tracking)
apps/website      Next.js marketing/docs site
packages/ui       Design tokens (tokens.css), Tailwind v4 preset (theme.css), shared components
packages/agent    Op catalogue, plan parsing, prompts, plan → preview → apply → verify loop, provider
                  registry, router, fallback chain, usage meter; eval/ holds the 20-task model eval
bridge/           ExcelBridge (.NET 10): live Excel over COM, ~25 ops, undo journal; live smoke tests
evals/            End-to-end acceptance driver + scripted mock model server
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

Live tests (need Excel; they only touch the workbook you name, which must be disposable):

```powershell
node bridge/tests/live-smoke.mjs Scratch.xlsx          # bridge ops + undo against live Excel
node evals/mock-llm.mjs                                # scripted model on :18080, then start the app with
                                                       # $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9333"
node evals/e2e-acceptance.mjs Scratch.xlsx             # Phase 1 acceptance through the real UI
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

- The pill docks to Excel's top-right and hides when another app is in front. Drag it anywhere; it remembers the spot relative to Excel.
- `Ctrl+Shift+Space` focuses/hides it (also: tray icon). `Esc` closes the panel, then hides the pill.
- Hold `Ctrl+Alt+Space` anywhere (or hold the mic button) and speak, then let go. A quick tap on the mic starts recording and a second tap stops it; `Esc` cancels. A level meter shows while it listens.
- Type a request → review the plan → **Apply**. **Undo** (or `Ctrl+Alt+Z` anywhere) reverts the last AI action; History lists every run.
- Settings (sliders icon) → **Models**: choose the planner, an optional fast model and a fallback chain. Open a provider to save its API key (stored in Windows Credential Manager), test the connection and see its models with tool, vision, context-size and price badges. You can also pick a tool-calling mode, set a monthly budget and see today's and this month's usage. → **Voice**: download or delete the speech model, pick a microphone. The sun/moon icon switches theme.
- If Excel is mid-edit you'll be asked to press Esc in Excel first.
