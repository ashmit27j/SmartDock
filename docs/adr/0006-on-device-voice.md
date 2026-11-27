# 0006 — On-device voice: Parakeet via transcribe-rs, ONNX Runtime loaded dynamically

- Status: Accepted (Phase 2, 2026-11-25)

## Context

Phase 2 adds push-to-talk. The plan (§6, §12) asks for offline speech-to-text with < 1.5 s from key release to a TaskSpec for a 5-second utterance on a mid-range CPU, Parakeet by default and Whisper optional.

## Decision

- **Engine:** `transcribe-rs` (MIT) with the `onnx` and `vad-silero` features; default model **Parakeet TDT 0.6B v3 int8**. It is fast on CPU and already covers 25 European languages with punctuation, so the main reason to add Whisper (multilingual) is weaker. **Whisper is deferred**: `whisper-cpp` needs a CMake/C++ toolchain in every build for little gain now. The model registry (`voice/models.rs`) is built so another engine is one entry plus a loader.
- **Pipeline:** cpal capture on its own thread → downmix → windowed-sinc resample to 16 kHz → Silero VAD v4 trim (smoothed: 2-frame onset, 450 ms prefill/hangover) → Parakeet. All offline, once per utterance, after the key is released.
- **Push-to-talk:** `Ctrl+Alt+Space`, hold to talk, through `tauri-plugin-global-shortcut` press/release events. Mic button and hotkey share one Rust code path; the UI only listens to `voice-*` events. No always-listening mic.
- **Models:** downloaded on demand from pinned revisions (Hugging Face commit for Parakeet, `v4.0` tag for Silero), streamed to `*.part`, SHA-256 checked, then renamed. A model that fails to load is re-hashed and damaged files are removed so the UI offers a fresh download.
- **ONNX Runtime:** `ort` 2.0.0-rc.12 (pinned exactly; rc.15 broke transcribe-rs) with **`load-dynamic`**. The prebuilt static ORT needs the VS 2022 STL and fails to link with older MSVC toolsets. We load a pinned `onnxruntime.dll` 1.24.4 (Microsoft NuGet package, checksummed by `apps/desktop/scripts/fetch-onnxruntime.mjs`) **by absolute path**, so the older copy Windows ships in System32 is never used. It is bundled as a Tauri resource.
- **CPU scheduling:** the overlay is rarely the foreground window, so Windows may throttle it (EcoQoS); one measurement on an i7-12700F saw ~8 s for a 5-second utterance. The Rust process opts out of execution-speed throttling before the model loads (`SMARTDOCK_ALLOW_THROTTLING=1` keeps the default). Re-measured 2026-11-26 with a game in the foreground: ~8.5–10.2 s per clip without the opt-out, ~1.9–2.5 s with it. On an idle machine the two are within noise (~1.6–1.8 s). Limiting the process to performance cores was tried and **removed**: re-measured on the same CPU (3 rounds × 3 clips) it was the slowest setup, ~2.5 s per clip against ~1.6–1.8 s without it.
- **Prompt Composer** runs in TypeScript with no model call (deterministic, < 10 ms): it cleans fillers and self-corrections, snaps words to workbook vocabulary (sheets, tables, headers, names) since Parakeet has no hot-word biasing, grounds references and builds the TaskSpec.

## Consequences

- Installer grows by ~14 MB (onnxruntime.dll); the 670 MB model is a one-time, user-started download.
- Dev checkouts and CI must run `fetch-onnxruntime.mjs` before `cargo build` (tauri-build validates bundled resources).
- Bumping `ort` requires a matching ONNX Runtime API version and a new DLL checksum.
