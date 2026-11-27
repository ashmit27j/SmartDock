# Third-party notices

Smart Dock includes or is derived from the following open-source software. Full licence texts are kept with each dependency (`node_modules/*/LICENSE`, `~/.cargo/registry/*/LICENSE*`) and will be bundled with installers.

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

## Added in Phase 2

| Component | Licence | Use |
|---|---|---|
| transcribe-rs (cjpais, extracted from Handy) | MIT | Parakeet inference, Silero VAD wrapper |
| ort (pyke) | MIT / Apache-2.0 | ONNX Runtime bindings |
| ONNX Runtime 1.24.4 (`onnxruntime.dll`, Microsoft NuGet package, redistributed) | MIT | Speech model runtime |
| cpal | Apache-2.0 | Microphone capture |
| sha2, futures-util | MIT / Apache-2.0 | Model download checksums and streaming |
| NVIDIA Parakeet TDT 0.6B v3 (ONNX export by istupakov; downloaded on demand, not bundled) | CC-BY-4.0 | Speech-to-text model. Attribution: NVIDIA, "parakeet-tdt-0.6b-v3" |
| Silero VAD v4 (snakers4/silero-vad; downloaded on demand) | MIT | Silence trimming |

Handy (cjpais/Handy, MIT) was the reference for the push-to-talk, VAD gating and model-download design; no Handy source was copied.

## Planned (add the notice when code is copied or adapted)

| Component | Licence | Phase |
|---|---|---|
| Whisper / whisper.cpp (models + engine) — optional multilingual engine | MIT | later |
| sbroenne/mcp-server-excel — Excel COM operation implementations | MIT | 1 |
| ClosedXML (file mode) | MIT | later |
| Radix UI, dnd-kit, cmdk, Zustand | MIT | 3–4 |
