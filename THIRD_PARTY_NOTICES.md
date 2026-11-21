# Third-party notices

AutoExcel includes or is derived from the following open-source software. Full licence texts are kept with each dependency (`node_modules/*/LICENSE`, `~/.cargo/registry/*/LICENSE*`) and will be bundled with installers.

## Shipped in Phase 0

| Component | Licence | Use |
|---|---|---|
| Tauri, tauri-plugin-global-shortcut, tauri-plugin-single-instance | MIT / Apache-2.0 | Desktop shell |
| React, React DOM | MIT | UI |
| Next.js | MIT | Website |
| Tailwind CSS | MIT | Styling |
| Lucide icons (`lucide-react`) | ISC | Icons |
| Inter (`@fontsource-variable/inter`) | SIL OFL 1.1 | UI font |
| JetBrains Mono (`@fontsource-variable/jetbrains-mono`) | SIL OFL 1.1 | Formula/code font |
| Vite | MIT | Desktop frontend build |

## Added in Phase 1

| Component | Licence | Use |
|---|---|---|
| Vercel AI SDK (`ai`, `@ai-sdk/openai-compatible`) | Apache-2.0 | Model calls |
| Zod | MIT | Plan/tool schema validation |
| tokio, reqwest | MIT | Bridge process I/O, model HTTP |
| keyring (`keyring` crate) | MIT / Apache-2.0 | API keys in Windows Credential Manager |
| windows-rs (`windows` crate) | MIT / Apache-2.0 | Excel window tracking (WinEvent hooks) |
| Microsoft.Office.Interop.Excel (types embedded, not redistributed as a DLL) | Microsoft license | Excel COM type definitions |
| .NET runtime (self-contained in ExcelBridge) | MIT | Bridge runtime |

## Planned (add the notice when code is copied or adapted)

| Component | Licence | Phase |
|---|---|---|
| Handy (cjpais/Handy) — audio capture, VAD gating, push-to-talk, model downloads | MIT | 2 |
| transcribe-rs | MIT | 2 |
| Silero VAD / vad-rs | MIT | 2 |
| NVIDIA Parakeet TDT 0.6B v3 (model weights) | CC-BY-4.0 — attribution shown in About | 2 |
| Whisper / whisper.cpp (models + engine) | MIT | 2 |
| sbroenne/mcp-server-excel — Excel COM operation implementations | MIT | 1 |
| ClosedXML (file mode) | MIT | later |
| Radix UI, dnd-kit, cmdk, Zustand | MIT | 3–4 |
