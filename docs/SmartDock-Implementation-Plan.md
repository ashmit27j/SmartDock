# Smart Dock — Product Research & Implementation Plan

*Codename: Smart Dock · Windows desktop overlay + marketing/docs website · Plan date: 21 Nov 2026*

> **For Claude Code:** this document is the build spec. Work phase by phase (Section 12). Each phase ends with acceptance criteria — do not start the next phase until they pass. Where this plan says "borrow from X", check the licence notes in Section 4 and keep attribution files.

---

## 1. Vision in one paragraph

Smart Dock is a free, always-available overlay that sits on top of Microsoft Excel on Windows. The user **types or speaks** what they want ("remove duplicates in this table by email, then highlight overdue invoices in red"). Smart Dock turns that raw input into a precise, structured prompt, hands it to an **Excel-expert AI agent**, shows a **preview of the planned changes**, applies them to the live workbook, and keeps a **one-click AI undo** for everything it did. Users pick the brain: **local models** (Ollama / LM Studio / llama.cpp — fully offline and free), **free cloud tiers**, or **their own API keys**. Around the input box sits a **customisable toolbar** of one-click tools, saved AI recipes and macros, each also callable with a single word or a voice command.

### Product principles
1. **Excel stays the source of truth.** We edit the real workbook using Excel's own features (formulas, tables, pivots), never a hidden copy.
2. **Preview → Apply → Undo.** Nothing irreversible happens silently.
3. **Free by default, private by default.** Local speech-to-text, local LLM option, keys stored in Windows Credential Manager, no telemetry unless opted in.
4. **Fast for the 80% case.** One-word commands and toolbar buttons for common jobs; the AI handles the long tail.
5. **Looks like it belongs next to Excel.** Clean, minimal, dark-gray or white, Excel green accent, sans-serif.

> **Naming note:** "Excel" is a Microsoft trademark. Keep *Smart Dock* as an internal codename, but pick a public name without "Excel" in it before launch (e.g. *Cellcast*, *Gridspeak*, *Sheetpilot* — check domain + trademark availability).

---

## 2. Market scan — does this already exist?

**Short answer: the pieces exist separately; nobody ships the combination.** AI agents inside Excel exist (mostly as paid task-pane add-ins), voice data-entry tools for Excel exist (no AI), and free BYOK add-ins exist (no voice, no overlay, no macro toolbar). A free desktop overlay that combines voice + local/free/BYOK models + a macro/command toolbar + safe undo is an open gap.

| Product | What it is | Models / cost | Gaps we exploit |
|---|---|---|---|
| **Microsoft Copilot in Excel (Agent Mode / "Edit with Copilot")** | Built-in agent; GA on web, Windows, Mac since Jan 2026. Model switcher includes OpenAI and Anthropic models. | Requires M365 Copilot licence or M365 Personal/Family/Premium | Paid; no local models; no BYOK; no voice-first workflow; no custom macro toolbar |
| **Claude for Excel** (Anthropic add-in) | Side-panel agent; GA May 2026; explains formulas, traces errors, builds models | Claude Pro/Max/Team/Enterprise | Paid plan; **macros/VBA and data tables unsupported**; not on Excel 2016/2019 |
| **Shortcut (Fundamental Research Labs)** | "Superhuman Excel agent" — web app, Excel add-in, ShortcutXL desktop agent; multi-agent Claude architecture | Account-based, no separate keys | Closed, paid, cloud-only |
| **GPT for Excel (GPT for Work)** | Add-in with agent + bulk functions | Own models, BYOK, OpenRouter and **Ollama** support | Task-pane only, no voice, no overlay, no macro toolbar |
| **Excelente** (CRE Edge) | Free add-in, BYOK via OpenRouter, approve-writes, skills, sub-agents | OpenRouter key (free models possible) | Real-estate niche, OpenRouter only, no voice |
| **ABDK Confy AI** | Chat to analyse/edit/chart; **private columns never sent to AI** | Free Gemini key onboarding or BYOK | No voice/toolbar; good privacy idea to copy |
| **Open-source add-ins** — open-excel, Bebo, AgentXL, ExcelLLMAddin, Agent Office | Office.js task panes with tool-calling loops; multi-provider BYOK incl. Ollama | Free | Developer-grade UX, no voice, no overlay, no macro system — **useful reference code** |
| **Speech4Excel** (MS Store) | Voice data entry into the active cell | Paid pro version | No AI, dictation only |
| **Dragon / Windows Voice Access** | Generic voice commands for navigation | Paid / built-in | No understanding of intent; Windows voice typing needs internet |

**Positioning:** *"The free, private, voice-first Excel copilot that works with any model — including ones on your own PC."*

---

## 3. Excel's biggest pain points → what we ship for each

Research sources: r/excel frustration threads, Microsoft Q&A/feedback portal, Datarails finance survey, Chandoo struggle survey, G2 reviews, spreadsheet-error research (see Sources).

| # | Pain point (evidence) | Our answer (tool / feature) |
|---|---|---|
| 1 | **CSV opens destroy data** — leading zeros stripped, 15+ digit IDs turned into scientific notation, values turned into dates. Microsoft added an opt-out setting only recently and it doesn't cover every path. | **Safe Import** tool: imports CSV/TSV through Power Query with per-column types the AI infers (IDs/ZIPs/phones forced to text). **Fix IDs** tool to repair already-damaged columns where possible and warn where precision is lost. |
| 2 | **Data consolidation & entry** — top finance frustrations: consolidation (28%), data entry/updates (23%), version control (22%). | **Combine Files** (folder → one table via Power Query, refreshable), **Append/Merge sheets**, voice data entry mode, AI **Change History** timeline per workbook. |
| 3 | **Formula errors are everywhere** — ~90% of spreadsheets contain errors; one wrong comma breaks a long formula. | **Explain Formula**, **Fix #Errors** (#N/A, #REF!, #VALUE!, #SPILL!), **Formula Builder** from plain language, **Workbook Health Check** (inconsistent formulas in a column, hard-coded numbers inside formulas, broken links, error cells). |
| 4 | **VBA/macros are the #1 struggle area** for users who want automation (20%+ in Chandoo survey). | **Macro Writer** (describe → VBA generated → code review card → save to toolbar), **Record-my-steps → recipe**, run existing macros from toolbar/voice. Gated with explicit confirmation. |
| 5 | **Running macros wipes Excel's undo history** — a decades-old complaint. | **AI Undo journal**: before every AI/macro action we snapshot affected ranges or save a checkpoint copy; *Undo AI action* restores it even though Excel's own undo is gone. |
| 6 | **Messy data cleaning** — spaces, non-printing characters, text-numbers, merged cells, inconsistent casing/dates. | One-click **Clean Column**, **Trim & Clean**, **Text→Number**, **Normalise Dates**, **Unmerge & Fill Down**, **Split/Join Columns**, **Standardise Case**, **Remove Duplicates (by key)**. |
| 7 | **Pivot tables, lookups and Power Query have a learning curve.** | **Pivot from a sentence**, **Lookup Builder** ("bring price from Products by SKU"), **Chart from a sentence**, AI explains what it built so users learn. |
| 8 | **Large files get slow.** | **Performance Doctor**: finds volatile functions (OFFSET/INDIRECT/NOW), whole-column references, excess formatting, unused ranges; suggests or applies fixes. |
| 9 | **Repetitive formatting / reporting.** | **Format as Report** preset, freeze headers + filters, number-format presets, saved **Style recipes**. |
| 10 | **Excel has no dictation of its own** and Windows voice typing needs internet. | Offline voice input with local Parakeet/Whisper via the Handy engine. |

---

## 4. Open-source building blocks we can reuse

| Area | Project | Licence | How we use it |
|---|---|---|---|
| App shell & STT reference app | **Handy** (cjpais/Handy) — Tauri (Rust + React/TS/Tailwind), offline Whisper/Parakeet, Silero VAD, push-to-talk, recording overlay | MIT | Same stack as ours. Lift its audio capture, VAD gating, push-to-talk/global shortcut handling, model download manager and recording-overlay patterns. Keep its LICENSE notice in `THIRD_PARTY_NOTICES.md`. |
| STT engine library | **transcribe-rs** (extracted from Handy) — Parakeet, Canary, Moonshine, SenseVoice, Whisper (whisper.cpp), Whisperfile, OpenAI; DirectML acceleration on Windows | MIT | Core speech-to-text crate. Default model: Parakeet TDT 0.6B v3 int8 (fast on CPU); offer Whisper models for multilingual. |
| STT models | NVIDIA Parakeet ONNX, Whisper GGML | CC-BY-4.0 (Parakeet), MIT (Whisper) | Download on demand; show attribution in About screen. |
| Alternative STT app reference | **OpenWhispr** (Electron, local Whisper/Parakeet + BYOK cloud, clipboard save/restore on paste) | MIT | Reference only (BYOK cloud STT, clipboard handling). |
| VAD | Silero VAD (via Handy / `vad-rs`) | MIT | Silence trimming, auto-stop. |
| Excel automation (live COM) | **sbroenne/mcp-server-excel** — .NET, drives real Excel via COM; 31 tools / 326 ops incl. Power Query, DAX, tables, pivots, charts, slicers, conditional formatting, VBA, Goal Seek; MCP server + `excelcli` | MIT | **Primary reference for our Excel Bridge.** Port/adapt its operation implementations into our bridge (it needs exclusive workbook access, so we write our own attach-to-running-instance layer). |
| Excel automation (Python, live) | xlwings; mcp-server-xlwings (talks to the running Excel process, works with DRM-protected files, reads selection) | BSD / MIT | Reference for attach-to-active-instance behaviour and selection reading. Not shipped (avoid bundling Python). |
| File-mode fallback | **ClosedXML** (.NET) / haris-musa excel-mcp-server (openpyxl, no Excel needed) | MIT | When Excel is closed: edit .xlsx files directly from the bridge. |
| Agent / model abstraction | **Vercel AI SDK** (`ai`) — first-party OpenAI, Anthropic, Google, Groq, Mistral, xAI, etc.; community Ollama & OpenRouter providers; `openai-compatible` for LM Studio and any self-hosted endpoint | Apache-2.0 | One agent loop with tool calling across every provider. |
| Office add-in references | open-excel (React/Vite/Office.js tool loop), Bebo, AgentXL, ExcelLLMAddin | Various OSS | Reference prompts/tool schemas; optional Phase-9 companion add-in. |
| UI | Tailwind CSS, Radix UI primitives, Lucide icons, `dnd-kit` (toolbar drag-and-drop), `cmdk` (command palette), Zustand (state) | MIT | Desktop + website UI. |
| Tauri plugins | global-shortcut, http (Rust-side fetch, avoids CORS), store, updater, autostart, single-instance, window-state, log | MIT/Apache | Core desktop plumbing. |
| Secrets | `keyring` crate → Windows Credential Manager | MIT/Apache | API keys never stored in plain JSON/localStorage. |

---

## 5. Architecture

```
┌──────────────────────────── Smart Dock Desktop (Tauri v2) ────────────────────────────┐
│  React + TS + Tailwind UI (overlay windows)                                            │
│   ├─ Command Bar / Voice Pill      ├─ Toolbar (customisable)   ├─ Panel: Chat·Plan·History │
│   └─ Settings: Models · Voice · Toolbar · Privacy · Shortcuts                          │
│                                                                                        │
│  packages/agent (TypeScript, runs in webview)                                          │
│   ├─ Prompt Composer  (raw text/voice → structured task)                               │
│   ├─ Router           (intent → tool group, model choice)                              │
│   ├─ Agent Loop       (Vercel AI SDK; plan → preview → apply → verify)                  │
│   └─ Provider Registry (Ollama, LM Studio, llama.cpp, OpenRouter, Gemini, Groq,         │
│                         OpenAI, Anthropic, Mistral, DeepSeek, Azure, custom OpenAI-compat) │
│                                                                                        │
│  Rust core (src-tauri)                                                                 │
│   ├─ voice: cpal capture → Silero VAD → transcribe-rs (Parakeet/Whisper)                │
│   ├─ hotkeys, tray, autostart, updater, window tracking (SetWinEventHook on Excel HWND) │
│   ├─ secrets (keyring), settings (tauri-plugin-store), journal DB (SQLite via rusqlite) │
│   └─ bridge client: spawns & talks to ExcelBridge over named pipe (JSON-RPC 2.0)        │
└──────────────────────────────────────┬─────────────────────────────────────────────────┘
                                       │ \\.\pipe\smartdock-bridge
┌──────────────────────────────────────▼─────────────────────────────────────────────────┐
│  ExcelBridge.exe (.NET 8, self-contained sidecar)                                        │
│   ├─ Live mode: attach to running Excel via COM (ROT lookup), STA thread, IMessageFilter │
│   │   retry for RPC_E_CALL_REJECTED / "Excel is busy / in edit mode"                     │
│   ├─ File mode: ClosedXML when Excel is not running                                      │
│   ├─ Operations (~60, grouped): read · write · format · structure · data · analysis ·    │
│   │   pivot/chart · power query · vba (gated)                                            │
│   ├─ Snapshot/Journal: capture before-state per op; SaveCopyAs checkpoints               │
│   └─ Optional: same ops exposed as an MCP server (`ExcelBridge.exe --mcp`)               │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

### Key decisions (and why)
- **Tauri v2 over Electron** — same stack as Handy (direct code reuse), much smaller installer and memory footprint (uses the system WebView2), Rust for audio/STT performance. Tauri supports transparent, undecorated, always-on-top windows and global shortcuts.
- **.NET sidecar for Excel** — Excel's COM object model is easiest and most complete from .NET; the best open-source reference (sbroenne) is .NET + MIT. Rust COM via `windows` crate is possible but slow to build out.
- **Agent in TypeScript (webview)** — Vercel AI SDK gives one tool-calling interface across every provider. All network calls go through `tauri-plugin-http`'s Rust-side fetch (passed as custom `fetch` to providers) to avoid CORS and keep keys out of the browser context where possible: the Rust side injects the auth header from the keyring at request time.
- **Live COM first, Office.js add-in later** — COM gives VBA, Power Query, pivots, window tracking and works on Excel 2016+. A companion Office.js add-in (Phase 9) can add Excel-for-web/Mac later.

### Agent loop
1. **Context snapshot** (cheap): active workbook/sheet names, used ranges, table names + headers, current selection address + first 20 rows sample, data types per column, named ranges. Never the whole sheet by default.
2. **Compose**: Prompt Composer produces a `TaskSpec` (see §6).
3. **Plan**: model returns an ordered list of tool calls with a one-line human explanation each.
4. **Preview**: UI shows the plan as cards ("Insert column F 'Status'", "Apply conditional format to D2:D500"); for value changes, show a before/after mini-grid of the first rows. User clicks **Apply** (or auto-apply for operations marked safe in settings).
5. **Apply**: bridge executes ops, journals before-state.
6. **Verify**: re-read affected ranges, check for new error cells, report summary. If a check fails, the agent gets one repair attempt.
7. **History**: every run saved (prompt, plan, ops, model, tokens/cost, duration) with **Undo** and **Save as recipe**.

### Small-model strategy (so local/free models work well)
- **Router first**: a tiny classification step picks one tool group (e.g. *cleaning*, *formatting*, *formulas*, *pivot/chart*), so the model only sees 6–12 tool schemas instead of 60.
- **Two tool-calling modes**: native function-calling, and a **prompt-based JSON fallback** (tools described in the prompt, JSON parsed and validated with Zod). Auto-switch per model after failures — tests show small models sometimes do better with prompt-based calls.
- **Deterministic tools do the heavy lifting**: e.g. `remove_duplicates(range, keys)` instead of asking the model to compute values. The LLM decides *what*, the bridge does *how*.
- **Recommended local defaults**: Qwen3-family 8B-class model for 8 GB GPUs/16 GB RAM; larger Qwen/Mistral Small class when hardware allows. Show a hardware check + one-click `ollama pull` guidance.

### Security & safety
- Cell contents are **data, never instructions** (prompt-injection guard in system prompt + no tool can send data off-machine except the model call itself).
- **Privacy controls**: "Schema-only mode" (send headers + types + 5 sample rows), **Private columns** (masked before sending — idea from ABDK Confy), local-only mode toggle that disables all cloud providers.
- **VBA execution** always requires a confirm dialog showing the code; macros from untrusted workbooks never auto-run.
- Free cloud tiers may use prompts for training — show this warning in the provider picker.

---

## 6. Prompt Composer (input → agent-ready prompt)

Pipeline: **Capture → Transcribe → Clean → Ground → Structure → (Confirm) → Send**

1. **Capture**: text box, or voice (push-to-talk hold key, toggle key, or click mic). Live waveform in the pill.
2. **Transcribe** locally (Parakeet default). Custom vocabulary auto-seeded from the workbook: sheet names, table names, column headers, named ranges — so "Q3 revenue" maps to the header *Q3_Revenue*.
3. **Clean**: drop filler words, fix self-corrections ("column C — no, D").
4. **Ground** references using live context: "this", "selected", "these rows" → `Sheet1!B2:B480`; "the email column" → header match; "last month" → actual dates.
5. **Structure** into a `TaskSpec`:
```json
{
  "goal": "Remove duplicate customers and flag overdue invoices",
  "targets": [{"sheet": "Invoices", "table": "tblInvoices"}],
  "steps_hint": ["dedupe by Email keeping latest InvoiceDate", "highlight DueDate < TODAY() and Status != 'Paid' in red"],
  "constraints": ["do not delete other columns", "keep formulas live"],
  "ambiguities": [],
  "risk": "modifies data (row deletion)"
}
```
6. **Confirm**: if `ambiguities` is non-empty or `risk` is destructive, show the spec as an editable card with quick-pick chips; otherwise go straight to Plan.
7. Users can toggle "Show me the prompt" to see/edit the final prompt text (useful for learning and for pasting into other AIs).

---

## 7. Feature specification — desktop app

### 7.1 Overlay modes
| Mode | Description |
|---|---|
| **Pill** (default) | 44 px tall floating capsule docked to Excel's window (top-right by default); mic button, text field, 4–8 toolbar slots, status dot. Follows the Excel window, hides when Excel is minimised or not foreground (configurable). |
| **Command Bar** | Global hotkey (default `Ctrl+Shift+Space`) opens a centred palette: type a request, a `/command`, or fuzzy-search tools/recipes. |
| **Panel** | Expandable side panel (360–480 px) with tabs: **Chat**, **Plan/Preview**, **History**, **Recipes**. Can snap to the left/right edge of the Excel window. |
| **Voice HUD** | While recording: small waveform + live partial transcript near the pill; release key to send. |

Window tracking: use `SetWinEventHook` (EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND) on the Excel HWND so the overlay moves with Excel, works with multiple monitors and DPI scaling.

### 7.2 Customisable toolbar
- Users **add / remove / reorder** buttons by drag-and-drop (`dnd-kit`), from a **Tool Library** drawer.
- Multiple toolbars ("Cleaning", "Finance", "My macros"), switchable via tabs or per-workbook auto-selection (rule: filename pattern → toolbar).
- Button = icon + label + optional hotkey + optional **voice alias** + optional **slash alias** (e.g. `/dedupe`, say "dedupe").
- **Button types**:
  1. **Built-in tool** (deterministic bridge op, no AI — instant & free).
  2. **AI recipe** — saved prompt with variables, e.g. `Highlight values in {column} above {threshold}`; variables filled from selection or asked inline.
  3. **Macro** — runs a VBA macro from Personal.xlsb / open workbook, or a stored macro from the app's macro library.
  4. **Key sequence** — sends Excel keyboard shortcuts / ribbon accelerators (e.g. `Alt,H,O,I` autofit).
  5. **Chain** — sequence of any of the above (a mini workflow), with "stop on error".
- **Import / export** toolbar packs as JSON (`.sdtoolbar`), share via the website gallery; deep link `smartdock://install?pack=…`.
- **Usage-based suggestions**: if the same prompt is run 3+ times, offer "Save as one-click button?".

### 7.3 One-word & voice commands
- Every tool and recipe has a **command name**. Typing `dedupe` + Enter or saying "dedupe" runs it on the current selection — no LLM call if it maps to a built-in tool.
- Command grammar: `<command> [target] [args]` e.g. `format currency`, `freeze headers`, `sort by date desc`. A lightweight local parser handles these; anything it can't parse falls through to the AI.
- Voice "wake-free": commands only run from push-to-talk (no always-listening mic).

### 7.4 Built-in Tool Library (v1 set)
**Clean** — Trim & Clean · Text→Number · Normalise Dates · Fix Leading Zeros · Remove Duplicates (by key) · Unmerge & Fill Down · Split Column · Join Columns · Standardise Case · Remove Blank Rows · Find & Replace (regex)
**Structure** — Convert to Table · Freeze Headers · Add Filters · Insert Column with Formula · Transpose · Unpivot (via Power Query) · Combine Files from Folder · Append Sheets · Compare Two Sheets
**Formulas** — Explain Formula · Fix #Errors · Formula Builder · Lookup Builder (XLOOKUP) · Convert to Values · Rewrite with LET · Trace Precedents (visual list)
**Analyse** — Pivot from Sentence · Chart from Sentence · Quick Summary (stats per column) · Top/Bottom N · Group & Subtotal
**Format** — Format as Report · Currency/Percent/Date presets · Conditional Highlight · Data Bars · Data Validation Dropdown · Autofit · Banded Rows
**Workbook** — Health Check · Performance Doctor · List External Links · Unhide All · Protect/Unprotect Sheet · Save Checkpoint · Export Sheet to PDF/CSV
**Automation** — Macro Writer · Run Macro · Record Steps → Recipe · Scheduled Refresh (Power Query refresh on open)

### 7.5 Model settings
- **Providers screen** with three sections: **On this PC** (Ollama, LM Studio, llama.cpp server, any OpenAI-compatible local URL — auto-detected on default ports), **Free cloud** (Google Gemini free tier, Groq, OpenRouter `:free` models, Cerebras, Mistral — each with "Get a free key" link and data-use warning), **Your API keys** (OpenAI, Anthropic, Google, OpenRouter, Mistral, DeepSeek, xAI, Azure OpenAI, custom).
- **Test connection** button, model list fetched live, capability badges (tools ✓, vision ✓, context size).
- **Role-based routing**: `composer` (fast/cheap), `planner` (strongest), `explainer`. Defaults chosen automatically; power users override.
- **Fallback chain**: e.g. Local → Gemini free → OpenRouter free; auto-hop on rate-limit (HTTP 429).
- **Usage meter**: tokens and estimated cost per run, daily totals, optional monthly budget cap for paid keys.
- **STT settings**: model picker (Parakeet v3 / Whisper small/medium/turbo), language, push-to-talk vs toggle, mic picker, optional cloud STT with own key.

### 7.6 History, undo & checkpoints
- **Journal** (SQLite): per run → ops with before-state payloads (values, formulas, number formats, fill/font for ≤ 50k cells; larger ops trigger a full-file checkpoint via `SaveCopyAs` into `%LOCALAPPDATA%\Smart Dock\checkpoints\<workbook-hash>\`).
- **Undo AI action** (button + `Ctrl+Alt+Z`) restores the last run; History tab allows restoring any run in reverse order or opening a checkpoint.
- Structural ops store inverse ops (inserted sheet → delete; renamed → rename back).
- Retention setting (default: last 50 runs / 2 GB).

### 7.7 Onboarding (first run, < 2 min)
1. Pick theme (Dark gray / White).
2. Pick brain: "Free & private (local)" → detects Ollama or guides install + recommended model pull; "Free cloud" → get a Gemini/Groq/OpenRouter key; "I have an API key".
3. Pick voice: download Parakeet (~ size shown) or skip.
4. Choose a starter toolbar pack (General · Finance · Data Cleaning · Sales Ops).
5. Interactive demo on a sample workbook.

---

## 8. Design system (shared by app + website)

**Personality:** calm, precise, spreadsheet-native. Thin grid lines as a subtle motif; no gradients except a very soft green glow on the active mic.

### Colour tokens
| Token | Dark gray theme | White theme |
|---|---|---|
| `bg` | `#1A1B1C` | `#FFFFFF` |
| `surface` | `#222325` | `#F7F8F7` |
| `surface-2` (elevated) | `#2A2B2E` | `#FFFFFF` + shadow |
| `border` | `#36383B` | `#E3E6E4` |
| `grid-line` (decorative) | `#2C2E30` | `#EEF1EF` |
| `text` | `#ECEDEE` | `#1B1D1C` |
| `text-muted` | `#A1A5A9` | `#5F6661` |
| `accent` (Excel green) | `#21A366` | `#107C41` |
| `accent-hover` | `#33C481` | `#0E6B38` |
| `accent-strong` | `#107C41` | `#185C37` |
| `accent-subtle` (bg tint) | `rgba(33,163,102,0.14)` | `#E7F4EC` |
| `danger` | `#F2665C` | `#C42B1C` |
| `warning` | `#F2C14E` | `#9D5D00` |
| `info` | `#6CB8F6` | `#0F6CBD` |

Excel greens for reference: `#107C41` (modern Fluent), `#185C37` (deep), `#21A366`, `#33C481` (light). Use green **only** for primary actions, focus rings, active states, success — never for large backgrounds. Contrast (checked): white on `#107C41` = 5.3:1 ✓ (white-theme primary button). On the dark theme, `#21A366` text on `bg` = 5.3:1 ✓ and `#33C481` = 7.7:1 ✓; a `#21A366` button fill must use **dark** label text (`#1A1B1C`, 5.3:1) — white on it is only ~3:1 ✗. Muted text passes on both themes (7.0:1 dark, 5.9:1 light).

### Typography
- **UI:** `Inter` (bundled), fallback `Segoe UI Variable`, `Segoe UI`, system-ui. Sizes: 12 / 13 (default UI) / 14 / 16 / 20 / 28 / 40 (website hero 56).
- **Formulas, cell refs, code:** `JetBrains Mono` (fallback `Cascadia Mono`, Consolas) 12–13 px.
- Weights 400/500/600 only.

### Shape, spacing, motion
- Spacing scale 4 px (4, 8, 12, 16, 24, 32, 48). Radius: 6 (inputs, buttons), 10 (cards, pill), 14 (panels). Pill uses full radius.
- Shadows only in white theme; dark theme uses 1 px borders + elevation by surface colour.
- Motion 120–180 ms ease-out; respect `prefers-reduced-motion`.
- Icons: Lucide, 16 px in toolbar (20 px hit target ≥ 32 px).
- Overlay background: `surface` at 92% opacity with Windows Mica/Acrylic via `window-vibrancy` where available.

### Core components
Pill, MicButton (idle/listening/processing states), CommandBar, ToolbarSlot, ToolLibraryDrawer, PlanCard (op + explanation + risk badge), DiffGrid (before/after mini sheet), HistoryItem, ProviderCard, ModelBadge, KeyInput (masked, test button), Toast, ConfirmDialog (VBA/code view), EmptyState.

Put all tokens in `packages/ui/tokens.css` as CSS variables + a Tailwind preset so both app and website consume one source.

---

## 9. Website plan

**Stack:** Next.js (App Router) + Tailwind (shared preset) + MDX for docs + Vercel hosting. Static wherever possible.

| Page | Content |
|---|---|
| **Home** | Hero: "Talk to Excel." looping demo video of voice → preview → apply; three pillars (Voice · Any model, even local · One-click tools); pain-point section ("CSV ate your zeros? One click."); comparison table vs paid add-ins; download CTA. |
| **Features** | Overlay modes, toolbar customisation, recipes, undo journal, privacy controls. |
| **Models** | Guides: Ollama setup, LM Studio, free cloud keys (Gemini, Groq, OpenRouter, Cerebras), BYOK; hardware → model recommendation widget. |
| **Recipes & Toolbars Gallery** | Browsable community packs (JSON in a GitHub repo, rendered statically); "Install in app" deep link; submit via PR. |
| **Docs** | Getting started, commands reference, recipe variables, macro safety, troubleshooting (Excel busy, COM errors), privacy. |
| **Download** | Signed installer (MSI/NSIS), winget ID, system requirements (Windows 10/11, Excel 2016+ desktop), checksums, release notes. |
| **Changelog / Blog** | MDX posts. |
| **Privacy / Terms / Open-source notices** | Clear statement of what leaves the machine. |

Website design = same tokens; white theme default with dark toggle; a faint spreadsheet grid background on the hero; green used for CTAs only. Lighthouse ≥ 95.

---

## 10. Repository layout (monorepo, pnpm + Turborepo)

```
smartdock/
├─ apps/
│  ├─ desktop/                 # Tauri v2 app
│  │  ├─ src/                  # React UI (overlay windows, settings)
│  │  └─ src-tauri/            # Rust: voice, hotkeys, window tracking, secrets, journal, bridge client
│  └─ website/                 # Next.js site + MDX docs
├─ packages/
│  ├─ ui/                      # tokens.css, Tailwind preset, shared React components
│  ├─ agent/                   # Prompt Composer, Router, Agent Loop, provider registry, Zod tool schemas, prompts
│  ├─ commands/                # one-word command grammar + parser (shared with website docs generator)
│  └─ recipes/                 # built-in recipes & starter toolbar packs (JSON + schema)
├─ bridge/
│  └─ ExcelBridge/             # .NET 8 sidecar: COM live mode, ClosedXML file mode, journal snapshots, JSON-RPC, MCP mode
├─ evals/                      # task suite: input workbook + instruction + expected checks
├─ docs/                       # ADRs, this plan
└─ THIRD_PARTY_NOTICES.md
```

---

## 11. Data contracts (summary)

**Bridge JSON-RPC methods** (grouped; each returns `{ok, result, journalId}`):
- `context.snapshot`, `context.selection`, `read.range`, `read.formulas`, `read.tables`, `find`
- `write.values`, `write.formula`, `write.fillDown`, `structure.insertColumns/Rows`, `structure.deleteRows`, `structure.addSheet/rename/move`, `table.create`, `sort`, `filter`
- `clean.trim`, `clean.textToNumber`, `clean.normaliseDates`, `clean.dedupe`, `clean.unmergeFill`, `clean.split`, `clean.join`
- `format.numberFormat`, `format.style`, `format.conditional`, `format.validation`, `format.autofit`
- `analysis.pivot.create`, `analysis.chart.create`, `analysis.summary`, `audit.health`, `audit.performance`
- `pq.importCsv`, `pq.combineFolder`, `pq.refreshAll`
- `vba.list`, `vba.run` (requires `confirmToken` issued by UI), `vba.insertModule`
- `journal.undo(runId)`, `journal.checkpoint`, `journal.list`

**Tool schemas** in `packages/agent/tools/*.ts` (Zod) map 1:1 to bridge methods and generate both native tool definitions and the prompt-based fallback text.

**Recipe schema**: `{id, name, icon, aliases[], voiceAliases[], type: builtin|ai|macro|keys|chain, params[], body, version}`.

---

## 12. Phased build plan (for Claude Code)

> Estimates assume one focused developer with Claude Code. Each phase ends in a runnable build.

### Phase 0 — Foundations (week 1)
- Scaffold monorepo, Tauri v2 app, Next.js site, `packages/ui` tokens + Tailwind preset, CI (lint, typecheck, unit tests on Windows runner).
- ADRs for the key decisions in §5.
- **Accept:** app launches a transparent always-on-top pill; global hotkey toggles it; both themes render from shared tokens.

### Phase 1 — Excel Bridge + text agent MVP (weeks 2–4)
- ExcelBridge: attach to running Excel (ROT), STA thread, message-filter retries, JSON-RPC over named pipe, ~20 core ops (read/write/format/structure/table/sort/dedupe), journal before-state + `journal.undo`.
- Rust bridge client (spawn, health-check, restart on crash).
- `packages/agent`: one provider (Ollama) + one BYOK (OpenRouter), context snapshot, plan → preview → apply → verify loop, PlanCard + DiffGrid UI.
- Window tracking so the pill follows Excel.
- **Accept:** typed "make row 1 bold, freeze it and convert A1:F200 to a table" works on a live workbook with preview and full undo; Excel-busy/edit-mode handled gracefully.

### Phase 2 — Voice (weeks 5–6)
- Port Handy's capture/VAD/push-to-talk; integrate transcribe-rs (Parakeet default, Whisper optional), model download manager with progress + checksum.
- Prompt Composer: cleaning, workbook-vocabulary seeding, reference grounding, TaskSpec + confirm card.
- **Accept:** hold key, speak a request mentioning a column header, release → correct TaskSpec in < 1.5 s on a mid-range CPU for a 5-second utterance; fully offline.

### Phase 3 — Models & settings (weeks 7–8)
- Provider registry for all providers in §7.5, keyring storage, Rust-side auth injection, test-connection, capability detection, role routing, fallback chain, usage meter/budget.
- Router + prompt-based tool-calling fallback for small models.
- **Accept:** the same 20-task eval passes ≥ 85% with a strong BYOK model and ≥ 65% with an 8B-class local model; switching providers needs no restart.

### Phase 4 — Toolbar, recipes, macros, one-word commands (weeks 9–10)
- Tool Library, drag-and-drop toolbars, multiple toolbars + per-workbook rules, the five button types, command grammar/parser, voice aliases, import/export packs, deep links, "save as button" suggestions.
- Macro runner + Macro Writer with code-review confirm.
- **Accept:** user builds a 3-step chain from the UI, triggers it by button, by `/name`, and by voice; export → import on a clean profile reproduces it.

### Phase 5 — Pain-point tool pack (weeks 11–12)
- Implement full §7.4 library incl. Safe Import (Power Query typed import), Combine Files, Compare Sheets, Health Check, Performance Doctor, Explain/Fix formulas, Pivot/Chart from sentence.
- **Accept:** each tool has a sample-workbook test in `evals/`; CSV with 16-digit IDs + leading zeros imports losslessly.

### Phase 6 — Polish, safety, packaging (weeks 13–14)
- Onboarding flow, privacy modes (schema-only, private columns, local-only), error states, accessibility (keyboard nav, screen-reader labels, contrast), DPI/multi-monitor.
- Installer (NSIS/MSI) bundling ExcelBridge, code signing, tauri updater, winget manifest, opt-in crash reporting.
- **Accept:** clean install on Windows 10 and 11 VMs with Excel 2016/2021/365; no SmartScreen block when signed; uninstall leaves no orphan processes.

### Phase 7 — Website (weeks 13–15, parallel)
- All pages in §9, docs generated partly from `packages/commands` and `packages/recipes`, gallery from a `recipes` GitHub repo, download page wired to GitHub Releases.
- **Accept:** Lighthouse ≥ 95, both themes, deep-link install works from gallery.

### Phase 8 — Beta & launch (weeks 16–18)
- Private beta (50–100 users: finance, ops, students), feedback loop in-app, fix top issues, launch on Product Hunt / r/excel (follow sub rules) / Hacker News.

### Phase 9 — Later
- Office.js companion add-in (Excel for web/Mac), team recipe sharing/sync, optional Pro tier (cloud sync, team packs) while keeping the core free, multi-language UI, Google Sheets support.

---

## 13. Quality: evals & testing
- **Eval suite** (`evals/`): 100 tasks inspired by SpreadsheetBench-style problems — each = input .xlsx + instruction (text and recorded audio) + programmatic checks (cell values, formulas present, formats). Run nightly per model profile; track pass rate, latency, tokens.
- **Bridge tests**: file-mode tests with ClosedXML run in CI; live-COM tests run on a self-hosted Windows runner with Excel installed (GitHub-hosted runners have no Excel).
- **Agent unit tests**: mocked bridge, snapshot tests for TaskSpec generation.
- **Manual checklist** per release: Excel in edit mode, protected sheets, very large sheets (1M rows), multiple Excel instances, non-English locale (comma decimal separators, localized formula names!).

---

## 14. Risks & mitigations
| Risk | Mitigation |
|---|---|
| COM fragility (Excel busy, cell-edit mode, modal dialogs) | IMessageFilter retries, detect edit mode and show "Press Esc in Excel", per-op timeouts, bridge auto-restart. |
| Locale differences (`;` vs `,` in formulas, localized function names) | Always write formulas via `Range.Formula2` (English invariant) not `FormulaLocal`. |
| Small local models make bad plans | Router + narrow tool sets, deterministic tools, preview step, prompt-based fallback, model recommendations by hardware. |
| Free tiers change or train on data | Fallback chain, clear warnings, local option always available. |
| Destructive edits | Preview, journal/checkpoints, confirm on deletes and VBA. |
| Prompt injection via cell text | Treat workbook data as data; no outbound tools; confirmations for destructive ops. |
| Competition from Copilot/Claude add-ins | Win on free + local + voice + toolbar/macros + works on Excel 2016/2019. |
| Trademark | Public name without "Excel"; "for Microsoft Excel" descriptive use only. |
| Licences | THIRD_PARTY_NOTICES, Parakeet CC-BY attribution, keep MIT notices from Handy/transcribe-rs/sbroenne-derived code. |

---

## 15. Success metrics (first 90 days after launch)
- Time-to-first-successful-action < 3 min from install.
- ≥ 80% of runs applied without manual correction (strong models), ≥ 60% (local 8B).
- ≥ 40% of weekly active users have customised their toolbar.
- Undo used in < 10% of runs (signal of plan quality).
- Weekly retention W4 ≥ 30%.

---

## 16. Open questions for the founder (answered 2026-11-27)
1. Public product name & domain: **Smart Dock** ("for Microsoft Excel" used descriptively only). Domain still open.
2. Licence: **MIT**.
3. Minimum Excel: **2016 desktop**; extra functions light up on 2019, 2021 and 365 (the bridge probes which functions exist).
4. Hosted model proxy: **no**. Local models, free tiers and the user's own keys only; the app talks to no service of ours.
5. Beta personas: **finance first** (analysts, modelling, quants), then ops/admin.

---

## Sources
- Handy — https://github.com/cjpais/Handy · transcribe-rs — https://docs.rs/transcribe-rs
- OpenWhispr — https://github.com/openwhispr/openwhispr
- sbroenne/mcp-server-excel — https://github.com/sbroenne/mcp-server-excel
- haris-musa/excel-mcp-server — https://github.com/haris-musa/excel-mcp-server
- mcp-server-xlwings — https://geniuskey.github.io/mcp-server-xlwings/ · xlwings — https://www.xlwings.org/
- Claude for Excel docs — https://claude.com/docs/office-agents/excel
- Agent Mode in Excel GA on desktop — https://techcommunity.microsoft.com/blog/excelblog/agent-mode-in-excel-is-now-generally-available-on-desktop/4457408
- Shortcut — https://shortcut.ai/blog/posts/intro · Claude customer story — https://claude.com/es/customers/shortcut
- GPT for Excel + Ollama — https://gptforwork.com/help/ai-models/connect-ollama
- Excelente (Microsoft Marketplace) — https://marketplace.microsoft.com/en-us/product/WA200012017
- ABDK Confy AI — https://marketplace.microsoft.com/en-ph/product/wa200011671
- open-excel — https://github.com/BuWH/open-excel · ExcelLLMAddin — https://github.com/CrispStrobe/ExcelLLMAddin · AgentXL — https://github.com/satish860/agentxl
- Speech4Excel — https://apps.microsoft.com/detail/9pjfhnwdtvcb
- Microsoft: automatic data conversions — https://support.microsoft.com/en-us/excel/set-automatic-data-conversions
- r/excel frustrations thread — https://www.reddit.com/r/excel/comments/17cv5xq/
- Microsoft Q&A: scientific notation complaint — https://learn.microsoft.com/en-us/answers/questions/5432239/permanently-disable-scientific-notation-in-excel
- Macro clears undo — https://learn.microsoft.com/en-us/answers/questions/4800783/undo-buffer-clears
- Datarails finance survey (via ITPro) — https://www.itpro.com/software/microsoft-excel-is-still-alive-and-kicking-at-40-and-its-surging-in-popularity-as-82-percent-of-finance-professionals-report-emotional-attachment-to-the-spreadsheet-software
- Chandoo top Excel struggles — https://chandoo.org/wp/top-10-excel-struggles-and-solutions/
- Spreadsheet error rates (Planergy summary) — https://planergy.com/blog/excel-problems-finance-accounting/
- Docker local tool-calling evaluation — https://www.docker.com/blog/local-llm-tool-calling-a-practical-evaluation/
- Free LLM API comparison — https://openrouter.ai/blog/tutorials/free-llm-apis-compared/ · https://www.requesty.ai/blog/free-llm-apis
- Vercel AI SDK providers — https://ai-sdk.dev/docs/foundations/providers-and-models
- Tauri v2 overlay notes — https://dev.to/manasightgg/why-i-chose-tauri-v2-for-a-desktop-overlay-in-2026-597h
