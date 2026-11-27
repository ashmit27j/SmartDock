//! Voice input (Phase 2): push-to-talk capture → 16 kHz → Silero VAD trim → Parakeet,
//! fully on-device. The UI drives it through commands and listens to `voice-*` events, so
//! the mic button and the global push-to-talk key share one code path.

pub mod capture;
pub mod dsp;
pub mod models;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use transcribe_rs::onnx::parakeet::ParakeetModel;
use transcribe_rs::onnx::Quantization;
use transcribe_rs::{SpeechModel, TranscribeOptions};

use crate::PILL_LABEL;
use capture::{InputDevice, Recorder};
use models::{ModelSpec, DEFAULT_MODEL, MODELS, VAD_FILE};

pub const PTT_HOTKEY_LABEL: &str = "Ctrl+Alt+Space";

/// Utterances shorter than this are treated as accidental taps.
const MIN_SPEECH: Duration = Duration::from_millis(250);

// ---------- ONNX Runtime ----------

static RUNTIME: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();

/// Load our pinned `onnxruntime.dll` (ort `load-dynamic`) exactly once, by absolute path, so
/// the older copy Windows ships in System32 is never picked up. Search order: `$SMARTDOCK_ORT_DYLIB`,
/// the given directories (app resources), next to the exe, then the dev checkout.
pub fn init_runtime(extra_dirs: &[PathBuf]) -> Result<(), String> {
    RUNTIME
        .get_or_init(|| {
            let mut candidates: Vec<PathBuf> = Vec::new();
            if let Ok(p) = std::env::var("SMARTDOCK_ORT_DYLIB") {
                candidates.push(PathBuf::from(p));
            }
            candidates.extend(extra_dirs.iter().map(|d| d.join("onnxruntime.dll")));
            if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
                candidates.push(dir.join("resources").join("onnxruntime.dll"));
                candidates.push(dir.join("onnxruntime.dll"));
            }
            candidates.push(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("resources")
                    .join("onnxruntime.dll"),
            );
            let path = candidates.into_iter().find(|p| p.is_file()).ok_or(
                "The speech runtime (onnxruntime.dll) is missing. Reinstall Smart Dock, or in a dev                  checkout run: node apps/desktop/scripts/fetch-onnxruntime.mjs",
            )?;
            ort::init_from(&path)
                .map_err(|e| format!("Couldn't load the speech runtime: {e}"))?
                .with_name("smartdock-voice")
                .with_telemetry(false)
                .commit();
            log::info!("ONNX Runtime loaded from {}", path.display());
            Ok(())
        })
        .clone()
}

// ---------- CPU scheduling ----------

/// Stop Windows from throttling speech recognition. The overlay is almost never the foreground
/// window (Excel keeps focus while you speak), so Windows may treat it as background work and
/// throttle it (EcoQoS); on an i7-12700F that once turned a 5-second utterance into ~8 s.
/// Opting out of execution-speed throttling removes that case (re-measured with a game in the
/// foreground: ~9.5 s per clip without it, ~2.1 s with it). Call before the model loads.
///
/// Limiting the process to performance cores was also tried and removed: re-measured on the
/// same CPU it was the slowest setup (~2.5 s vs ~1.6–1.8 s per clip), most likely because
/// ONNX Runtime then sizes and pins its thread pool to hyper-threads that share cores.
///
/// This is the Rust core only (the UI runs in WebView2's own processes), and it idles between
/// utterances. Set `SMARTDOCK_ALLOW_THROTTLING=1` to leave the Windows default in place.
pub fn disable_power_throttling() {
    #[cfg(windows)]
    {
        use windows::Win32::System::Threading::{
            GetCurrentProcess, ProcessPowerThrottling, SetProcessInformation,
            PROCESS_POWER_THROTTLING_CURRENT_VERSION, PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            PROCESS_POWER_THROTTLING_STATE,
        };

        if std::env::var_os("SMARTDOCK_ALLOW_THROTTLING").is_some() {
            return;
        }
        let state = PROCESS_POWER_THROTTLING_STATE {
            Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            StateMask: 0, // take control of the policy, and turn throttling off
        };
        // SAFETY: pseudo-handle for this process and a correctly sized, initialised struct.
        if let Err(e) = unsafe {
            SetProcessInformation(
                GetCurrentProcess(),
                ProcessPowerThrottling,
                std::ptr::from_ref(&state).cast(),
                std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
            )
        } {
            log::warn!("couldn't opt out of power throttling: {e}");
        }
    }
}

// ---------- engine (shared by the app and the bench example) ----------

pub struct Engine {
    model: ParakeetModel,
}

impl Engine {
    /// Call [`init_runtime`] first.
    pub fn load(models_dir: &Path, spec: &ModelSpec) -> Result<Self, String> {
        init_runtime(&[])?;
        let model = ParakeetModel::load(&models_dir.join(spec.dir), &Quantization::Int8)
            .map_err(|e| format!("Couldn't load the speech model: {e}"))?;
        Ok(Self { model })
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub text: String,
    /// Length of the recording.
    pub audio_ms: u64,
    /// Speech kept after VAD trimming.
    pub speech_ms: u64,
    /// Resample + VAD + model, i.e. the wait after the key is released.
    pub process_ms: u64,
    /// Breakdown of `process_ms`: silence trimming, then the speech model.
    pub vad_ms: u64,
    pub model_ms: u64,
    pub source: String,
}

/// Turn raw mono samples at `rate` into text. `vad_model` trims silence when available.
pub fn transcribe(
    engine: &mut Engine,
    samples: &[f32],
    rate: u32,
    vad_model: Option<&Path>,
) -> Result<Transcript, String> {
    let t0 = Instant::now();
    let audio_ms = samples.len() as u64 * 1000 / rate.max(1) as u64;
    let pcm = dsp::resample(samples, rate, dsp::TARGET_RATE);
    let speech = match vad_model.filter(|p| p.exists()) {
        Some(p) => dsp::trim_with_silero(&pcm, p).unwrap_or(pcm),
        None => pcm,
    };
    let vad_ms = t0.elapsed().as_millis() as u64;
    let speech_ms = speech.len() as u64 * 1000 / dsp::TARGET_RATE as u64;
    if speech_ms < MIN_SPEECH.as_millis() as u64 {
        return Ok(Transcript {
            text: String::new(),
            audio_ms,
            speech_ms,
            process_ms: t0.elapsed().as_millis() as u64,
            vad_ms,
            model_ms: 0,
            source: String::new(),
        });
    }
    let t1 = Instant::now();
    let result = engine
        .model
        .transcribe(&speech, &TranscribeOptions::default())
        .map_err(|e| format!("Transcription failed: {e}"))?;
    Ok(Transcript {
        text: result.text.trim().to_string(),
        audio_ms,
        speech_ms,
        process_ms: t0.elapsed().as_millis() as u64,
        vad_ms,
        model_ms: t1.elapsed().as_millis() as u64,
        source: String::new(),
    })
}

/// After a failed load, check the files on disk: a damaged model is removed so the user is
/// offered a fresh download instead of the same parse error on every attempt.
fn explain_load_failure(models_dir: &Path, spec: &ModelSpec, err: String) -> String {
    let removed = models::remove_damaged(spec, models_dir);
    if removed.is_empty() {
        err
    } else {
        format!(
            "The speech model on disk was damaged ({}), so it was removed. Download it again in Settings → Voice.",
            removed.join(", ")
        )
    }
}

// ---------- app state ----------

const ENGINE_NONE: u8 = 0;
const ENGINE_LOADING: u8 = 1;
const ENGINE_READY: u8 = 2;
const ENGINE_ERROR: u8 = 3;

pub struct Voice {
    app: AppHandle,
    models_dir: PathBuf,
    recorder: Mutex<Option<(Recorder, String)>>,
    engine: Arc<Mutex<Option<Engine>>>,
    engine_state: Arc<AtomicU8>,
    processing: AtomicBool,
    downloading: Mutex<Option<String>>,
    cancel_download: Arc<AtomicBool>,
    device: Mutex<Option<String>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VoiceError {
    kind: &'static str,
    message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VoiceStateEvent {
    state: &'static str,
    source: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    license: &'static str,
    size_bytes: u64,
    installed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    models: Vec<ModelInfo>,
    active_model: &'static str,
    /// "none" | "loading" | "ready" | "error"
    engine: &'static str,
    recording: bool,
    downloading: Option<String>,
    devices: Vec<InputDevice>,
    device: Option<String>,
    hotkey: &'static str,
    models_dir: String,
}

impl Voice {
    pub fn new(app: AppHandle) -> Self {
        disable_power_throttling();
        let models_dir = std::env::var("SMARTDOCK_MODELS")
            .map(PathBuf::from)
            .or_else(|_| app.path().app_local_data_dir().map(|d| d.join("models")))
            .unwrap_or_else(|_| PathBuf::from("models"));
        if let Ok(res) = app.path().resource_dir() {
            if let Err(e) = init_runtime(&[res.clone(), res.join("resources")]) {
                log::warn!("{e}");
            }
        }
        Self {
            app,
            models_dir,
            recorder: Mutex::new(None),
            engine: Arc::new(Mutex::new(None)),
            engine_state: Arc::new(AtomicU8::new(ENGINE_NONE)),
            processing: AtomicBool::new(false),
            downloading: Mutex::new(None),
            cancel_download: Arc::new(AtomicBool::new(false)),
            device: Mutex::new(None),
        }
    }

    fn spec() -> &'static ModelSpec {
        models::spec(DEFAULT_MODEL).expect("default model in registry")
    }

    fn emit<S: Serialize + Clone>(&self, event: &str, payload: S) {
        let _ = self.app.emit_to(PILL_LABEL, event, payload);
    }

    fn error(&self, kind: &'static str, message: impl Into<String>) {
        self.emit(
            "voice-error",
            VoiceError {
                kind,
                message: message.into(),
            },
        );
    }

    fn set_state(&self, state: &'static str, source: &str) {
        self.emit(
            "voice-state",
            VoiceStateEvent {
                state,
                source: source.into(),
            },
        );
    }

    /// Load the model in the background so the first utterance doesn't pay for it.
    pub fn warm_up(&self) {
        let spec = Self::spec();
        if !spec.installed(&self.models_dir) {
            return;
        }
        let current = self.engine_state.load(Ordering::SeqCst);
        if matches!(current, ENGINE_LOADING | ENGINE_READY)
            || self
                .engine_state
                .compare_exchange(current, ENGINE_LOADING, Ordering::SeqCst, Ordering::SeqCst)
                .is_err()
        {
            return;
        }
        self.emit("voice-engine", "loading");
        let (engine, state, dir, app) = (
            self.engine.clone(),
            self.engine_state.clone(),
            self.models_dir.clone(),
            self.app.clone(),
        );
        std::thread::spawn(move || {
            // Hold the slot while loading so a transcription waits instead of loading twice.
            let mut slot = engine.lock().unwrap_or_else(|p| p.into_inner());
            let t = Instant::now();
            match Engine::load(&dir, spec) {
                Ok(e) => {
                    *slot = Some(e);
                    state.store(ENGINE_READY, Ordering::SeqCst);
                    log::info!("speech model loaded in {:?}", t.elapsed());
                    let _ = app.emit_to(PILL_LABEL, "voice-engine", "ready");
                }
                Err(err) => {
                    state.store(ENGINE_ERROR, Ordering::SeqCst);
                    log::warn!("{}", explain_load_failure(&dir, spec, err));
                    let _ = app.emit_to(PILL_LABEL, "voice-engine", "error");
                }
            }
        });
    }

    pub fn is_recording(&self) -> bool {
        self.recorder.lock().map(|r| r.is_some()).unwrap_or(false)
    }

    pub fn start(&self, source: &str) {
        if self.processing.load(Ordering::SeqCst) {
            return;
        }
        let mut slot = self.recorder.lock().unwrap_or_else(|p| p.into_inner());
        if slot.is_some() {
            return;
        }
        if !Self::spec().installed(&self.models_dir) {
            self.error(
                "no_model",
                "Download the speech model first (Settings → Voice, about 670 MB, one time).",
            );
            return;
        }
        self.warm_up();
        let app = self.app.clone();
        let device = self.device.lock().ok().and_then(|d| d.clone());
        match Recorder::start(device.as_deref(), move |level| {
            let _ = app.emit_to(PILL_LABEL, "voice-level", level);
        }) {
            Ok(rec) => {
                *slot = Some((rec, source.to_string()));
                self.set_state("listening", source);
            }
            Err(e) => {
                self.set_state("idle", source);
                self.error("mic", e);
            }
        }
    }

    /// Stop recording and transcribe on a worker thread; the result arrives as `voice-transcript`.
    pub fn stop(self: &Arc<Self>) {
        let Some((rec, source)) = self
            .recorder
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take()
        else {
            return;
        };
        self.processing.store(true, Ordering::SeqCst);
        self.set_state("processing", &source);
        let this = self.clone();
        std::thread::spawn(move || {
            let recording = rec.stop();
            let outcome = this.transcribe_recording(&recording.samples, recording.sample_rate);
            this.processing.store(false, Ordering::SeqCst);
            this.set_state("idle", &source);
            match outcome {
                Ok(mut t) if !t.text.is_empty() => {
                    t.source = source;
                    this.emit("voice-transcript", t);
                }
                Ok(_) => this.error(
                    "no_speech",
                    "Didn't catch that — hold the key while you speak.",
                ),
                Err(e) => this.error("engine", e),
            }
        });
    }

    pub fn cancel(&self) {
        if let Some((rec, source)) = self
            .recorder
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take()
        {
            drop(rec.stop());
            self.set_state("idle", &source);
        }
    }

    fn transcribe_recording(&self, samples: &[f32], rate: u32) -> Result<Transcript, String> {
        let mut guard = self.engine.lock().unwrap_or_else(|p| p.into_inner());
        if guard.is_none() {
            // Warm-up hasn't finished (or failed): load now, holding the lock.
            let e = Engine::load(&self.models_dir, Self::spec())
                .map_err(|err| explain_load_failure(&self.models_dir, Self::spec(), err))?;
            self.engine_state.store(ENGINE_READY, Ordering::SeqCst);
            *guard = Some(e);
        }
        let engine = guard.as_mut().expect("engine loaded");
        let vad = self.models_dir.join(VAD_FILE.path);
        transcribe(engine, samples, rate, Some(&vad))
    }
}

// ---------- commands ----------

type VoiceState<'a> = tauri::State<'a, Arc<Voice>>;

#[tauri::command]
pub fn voice_status(voice: VoiceState<'_>) -> VoiceStatus {
    VoiceStatus {
        models: MODELS
            .iter()
            .map(|m| ModelInfo {
                id: m.id,
                name: m.name,
                description: m.description,
                license: m.license,
                size_bytes: m.total_size(),
                installed: m.installed(&voice.models_dir),
            })
            .collect(),
        active_model: DEFAULT_MODEL,
        engine: match voice.engine_state.load(Ordering::SeqCst) {
            ENGINE_LOADING => "loading",
            ENGINE_READY => "ready",
            ENGINE_ERROR => "error",
            _ => "none",
        },
        recording: voice.is_recording(),
        downloading: voice.downloading.lock().ok().and_then(|d| d.clone()),
        devices: capture::list_devices(),
        device: voice.device.lock().ok().and_then(|d| d.clone()),
        hotkey: PTT_HOTKEY_LABEL,
        models_dir: voice.models_dir.display().to_string(),
    }
}

#[tauri::command]
pub async fn voice_download(voice: VoiceState<'_>, id: String) -> Result<(), String> {
    let spec = models::spec(&id).ok_or("Unknown model")?;
    {
        let mut d = voice.downloading.lock().map_err(|e| e.to_string())?;
        if d.is_some() {
            return Err("A download is already running.".into());
        }
        *d = Some(id.clone());
    }
    voice.cancel_download.store(false, Ordering::SeqCst);
    let cancel = voice.cancel_download.clone();
    let app = voice.app.clone();
    let mut last = Instant::now() - Duration::from_secs(1);
    let result = models::download(
        spec,
        &voice.models_dir,
        |p| {
            // ~10 updates a second is plenty for a progress bar.
            if p.stage != "downloading" || last.elapsed() >= Duration::from_millis(100) {
                last = Instant::now();
                let _ = app.emit_to(PILL_LABEL, "voice-download", p);
            }
        },
        || cancel.load(Ordering::SeqCst),
    )
    .await;
    if let Ok(mut d) = voice.downloading.lock() {
        *d = None;
    }
    match result {
        Ok(()) => {
            voice.warm_up();
            Ok(())
        }
        Err(e) => {
            let _ = app.emit_to(
                PILL_LABEL,
                "voice-download",
                models::DownloadProgress {
                    model: id,
                    received: 0,
                    total: spec.total_size(),
                    stage: "error",
                    file: String::new(),
                    error: Some(e.clone()),
                },
            );
            Err(e)
        }
    }
}

#[tauri::command]
pub fn voice_cancel_download(voice: VoiceState<'_>) {
    voice.cancel_download.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn voice_delete_model(voice: VoiceState<'_>, id: String) -> Result<(), String> {
    let spec = models::spec(&id).ok_or("Unknown model")?;
    if voice.is_recording() || voice.processing.load(Ordering::SeqCst) {
        return Err("Voice input is busy.".into());
    }
    *voice.engine.lock().map_err(|e| e.to_string())? = None;
    voice.engine_state.store(ENGINE_NONE, Ordering::SeqCst);
    models::delete(spec, &voice.models_dir).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn voice_set_device(voice: VoiceState<'_>, id: Option<String>) {
    if let Ok(mut d) = voice.device.lock() {
        *d = id.filter(|s| !s.is_empty());
    }
}

#[tauri::command]
pub fn voice_start(voice: VoiceState<'_>) {
    voice.start("button");
}

#[tauri::command]
pub fn voice_stop(voice: VoiceState<'_>) {
    voice.stop();
}

#[tauri::command]
pub fn voice_cancel(voice: VoiceState<'_>) {
    voice.cancel();
}
