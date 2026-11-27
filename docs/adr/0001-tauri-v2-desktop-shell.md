# ADR 0001 — Tauri v2 for the desktop shell

- Status: Accepted
- Date: 2026-11-21

## Context
Smart Dock is an always-on-top overlay next to Excel. It needs transparent, undecorated windows, global hotkeys, a tray icon, low memory use, and fast native audio capture plus speech-to-text (Phase 2).

## Decision
Use **Tauri v2** (Rust core + React/TypeScript/Tailwind webview on the system WebView2) rather than Electron.

## Consequences
- Small installer and memory footprint; no bundled Chromium.
- Same stack as Handy (MIT), so its audio capture, VAD, push-to-talk and model-download code can be reused directly.
- Rust handles audio/STT, hotkeys, window tracking, secrets and the journal DB.
- Requires WebView2 (preinstalled on Windows 11; bootstrapped by the installer on Windows 10).
- Windows-only target for now; the web UI stays portable for the Phase 9 Office.js add-in.
