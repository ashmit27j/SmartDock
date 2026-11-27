//! Offline voice pipeline check, used by `evals/voice-acceptance.mjs`.
//!
//!   cargo run --release --example voice_bench -- [--download] a.wav [b.wav …]
//!
//! Loads the default speech model from the app's model folder (or `$SMARTDOCK_MODELS`), optionally
//! downloading it first through the app's checksummed downloader, then prints one JSON line per
//! WAV: the transcript and how long processing took after "key release".

use std::path::PathBuf;
use std::time::Instant;

use smartdock_lib::voice::{self, models};

fn models_dir() -> PathBuf {
    std::env::var("SMARTDOCK_MODELS")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            PathBuf::from(std::env::var("LOCALAPPDATA").expect("LOCALAPPDATA"))
                .join("dev.smartdock.desktop")
                .join("models")
        })
}

fn read_wav(path: &str) -> (Vec<f32>, u32) {
    let mut r = hound::WavReader::open(path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let spec = r.spec();
    let raw: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => r.samples::<f32>().map(Result::unwrap).collect(),
        hound::SampleFormat::Int => {
            let max = (1i64 << (spec.bits_per_sample - 1)) as f32;
            r.samples::<i32>()
                .map(|s| s.unwrap() as f32 / max)
                .collect()
        }
    };
    (
        voice::dsp::downmix(&raw, spec.channels as usize),
        spec.sample_rate,
    )
}

async fn fetch(spec: &'static models::ModelSpec, dir: &std::path::Path) {
    if spec.installed(dir) {
        return;
    }
    let mut last = 0u64;
    models::download(
        spec,
        dir,
        |p| {
            let pct = p.received * 100 / p.total.max(1);
            if pct != last || p.stage != "downloading" {
                last = pct;
                eprintln!("{} {pct}% {}", p.stage, p.file);
            }
        },
        || false,
    )
    .await
    .expect("download");
}

#[tokio::main]
async fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let download = args.iter().any(|a| a == "--download");
    args.retain(|a| a != "--download");
    // Same as the app (see the function's docs); `--throttled` measures without it.
    if !args.iter().any(|a| a == "--throttled") {
        voice::disable_power_throttling();
    }
    args.retain(|a| a != "--throttled");
    let dir = models_dir();
    let spec = models::spec(models::DEFAULT_MODEL).unwrap();

    if download {
        fetch(spec, &dir).await;
    }
    assert!(
        spec.installed(&dir),
        "model not installed in {}",
        dir.display()
    );

    let t = Instant::now();
    let mut engine = match voice::Engine::load(&dir, spec) {
        Ok(e) => e,
        // Same recovery as the app: drop files that fail their checksum, then fetch them again.
        Err(e) if download && !models::remove_damaged(spec, &dir).is_empty() => {
            eprintln!(
                "{e}
removed damaged files; downloading them again"
            );
            fetch(spec, &dir).await;
            voice::Engine::load(&dir, spec).expect("load")
        }
        Err(e) => panic!("load: {e}"),
    };
    eprintln!("model loaded in {} ms", t.elapsed().as_millis());
    let vad = dir.join(models::VAD_FILE.path);

    // Warm-up run (the app keeps the engine warm, so the first-inference cost isn't what users wait on).
    let _ = voice::transcribe(&mut engine, &vec![0.01f32; 16_000], 16_000, None);

    for path in &args {
        let (samples, rate) = read_wav(path);
        let t = voice::transcribe(&mut engine, &samples, rate, Some(&vad)).expect("transcribe");
        println!(
            "{}",
            serde_json::json!({
                "file": path, "text": t.text, "audioMs": t.audio_ms,
                "speechMs": t.speech_ms, "processMs": t.process_ms,
                "vadMs": t.vad_ms, "modelMs": t.model_ms
            })
        );
    }
}
