# AutoExcel (codename)

Free, private, voice-first AI overlay for Microsoft Excel on Windows. Full spec: [docs/AutoExcel-Implementation-Plan.md](docs/AutoExcel-Implementation-Plan.md). Key decisions: [docs/adr](docs/adr).

## Status

**Phase 0 — Foundations.** The desktop app is a transparent, always-on-top pill toggled by `Ctrl+Shift+Space`, with a tray icon. Typing a request does nothing yet: the Excel bridge and the agent arrive in Phase 1, voice in Phase 2.

## Layout

```
apps/desktop      Tauri v2 app (React UI in src/, Rust in src-tauri/)
apps/website      Next.js marketing/docs site
packages/ui       Design tokens (tokens.css), Tailwind v4 preset (theme.css), shared components
docs/             Plan + ADRs
```

Later phases add `packages/agent`, `packages/commands`, `packages/recipes`, `bridge/ExcelBridge` and `evals/`.

## Prerequisites

- Windows 10/11, Node 22+, pnpm 10, Rust stable (MSVC), WebView2
- .NET 8+ SDK (from Phase 1)

## Commands

```powershell
pnpm install
pnpm dev:desktop     # Tauri app with hot reload
pnpm dev:web         # website on http://localhost:3000
pnpm lint            # Biome
pnpm typecheck
pnpm test
pnpm build
```

Build the desktop executable without an installer:

```powershell
pnpm --filter @autoexcel/desktop tauri build --no-bundle
```

## Using the overlay

- `Ctrl+Shift+Space` shows/hides the pill (also: left-click the tray icon).
- Drag the pill by its grip or empty space. `Esc` hides it.
- The sun/moon button switches between the dark gray and white themes.
- Quit from the tray menu.
