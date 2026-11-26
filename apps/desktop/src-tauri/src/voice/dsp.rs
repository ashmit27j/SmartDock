//! Audio helpers for push-to-talk: downmix, resample to 16 kHz, and VAD silence trimming.
//! Everything here runs once per utterance (offline), so clarity beats streaming tricks.

use transcribe_rs::vad::{SileroVad, SmoothedVad, Vad};

pub const TARGET_RATE: u32 = 16_000;

/// Average interleaved channels into mono.
pub fn downmix(interleaved: &[f32], channels: usize) -> Vec<f32> {
    if channels <= 1 {
        return interleaved.to_vec();
    }
    interleaved
        .chunks_exact(channels)
        .map(|f| f.iter().sum::<f32>() / channels as f32)
        .collect()
}

/// Band-limited resampling with a Hann-windowed sinc kernel. The cutoff sits a little
/// below the lower Nyquist frequency so downsampling (48/44.1 kHz → 16 kHz) doesn't alias.
pub fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || input.is_empty() {
        return input.to_vec();
    }
    const HALF_TAPS: i64 = 24;
    let ratio = from as f64 / to as f64; // input samples per output sample
                                         // 95% of the lower Nyquist frequency, in cycles per input sample (≤ 0.475).
    let cutoff = 0.95 * 0.5 * (to.min(from) as f64) / from as f64;
    let out_len = ((input.len() as f64) / ratio).floor() as usize;
    let scale = if ratio > 1.0 { ratio } else { 1.0 };
    let half_width = HALF_TAPS as f64 * scale;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let center = i as f64 * ratio;
        let lo = (center - half_width).ceil().max(0.0) as i64;
        let hi = ((center + half_width).floor() as i64).min(input.len() as i64 - 1);
        let (mut acc, mut norm) = (0.0f64, 0.0f64);
        for n in lo..=hi {
            let x = n as f64 - center;
            let sinc = if x == 0.0 {
                2.0 * cutoff
            } else {
                (2.0 * std::f64::consts::PI * cutoff * x).sin() / (std::f64::consts::PI * x)
            };
            let w = 0.5 + 0.5 * (std::f64::consts::PI * x / half_width).cos();
            let k = sinc * w;
            acc += input[n as usize] as f64 * k;
            norm += k;
        }
        out.push(if norm.abs() > 1e-9 {
            (acc / norm) as f32
        } else {
            0.0
        });
    }
    out
}

/// Root-mean-square level, for the pill's live waveform.
pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

/// Keep only the speech regions (with ~450 ms of context either side) using Silero VAD.
/// Returns `None` when the model can't be loaded — callers then transcribe the raw audio.
pub fn trim_with_silero(samples_16k: &[f32], vad_model: &std::path::Path) -> Option<Vec<f32>> {
    let silero = SileroVad::new(vad_model, 0.3).ok()?;
    Some(trim(samples_16k, Box::new(silero)))
}

/// Trim with any frame VAD (Silero in the app, an energy VAD in tests).
pub fn trim(samples_16k: &[f32], inner: Box<dyn Vad>) -> Vec<f32> {
    let mut vad = SmoothedVad::new(inner, 15, 15, 2);
    let frame = vad.frame_size();
    let mut out = Vec::with_capacity(samples_16k.len());
    for chunk in samples_16k.chunks_exact(frame) {
        match vad.is_speech(chunk) {
            Ok(true) => {
                out.extend(vad.drain_prefill());
                out.extend_from_slice(chunk);
            }
            Ok(false) => {}
            // A single bad frame shouldn't lose the utterance.
            Err(_) => out.extend_from_slice(chunk),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use transcribe_rs::vad::EnergyVad;

    fn tone(rate: u32, hz: f32, secs: f32) -> Vec<f32> {
        (0..(rate as f32 * secs) as usize)
            .map(|i| (2.0 * std::f32::consts::PI * hz * i as f32 / rate as f32).sin() * 0.5)
            .collect()
    }

    #[test]
    fn downmix_averages_channels() {
        assert_eq!(downmix(&[1.0, 0.0, 0.5, 0.5], 2), vec![0.5, 0.5]);
    }

    #[test]
    fn resample_keeps_duration_and_tone() {
        let input = tone(48_000, 440.0, 1.0);
        let out = resample(&input, 48_000, TARGET_RATE);
        assert_eq!(out.len(), 16_000);
        // A 440 Hz tone survives with roughly the same level.
        assert!((rms(&out[1000..15000]) - rms(&input[3000..45000])).abs() < 0.02);
    }

    #[test]
    fn resample_removes_content_above_nyquist() {
        // 12 kHz is above the 8 kHz Nyquist of 16 kHz output and must not alias through.
        let out = resample(&tone(48_000, 12_000.0, 0.5), 48_000, TARGET_RATE);
        assert!(rms(&out[500..7500]) < 0.02);
    }

    #[test]
    fn resample_handles_44100() {
        let out = resample(&tone(44_100, 300.0, 2.0), 44_100, TARGET_RATE);
        assert_eq!(out.len(), 32_000);
    }

    #[test]
    fn trim_drops_leading_and_trailing_silence() {
        let mut audio = vec![0.0; 16_000];
        audio.extend(tone(16_000, 300.0, 1.0));
        audio.extend(vec![0.0; 32_000]);
        let out = trim(&audio, Box::new(EnergyVad::new(480, 0.05)));
        // 1 s of speech plus at most ~450 ms of prefill and ~450 ms of hangover.
        assert!(
            out.len() >= 16_000 && out.len() < 16_000 + 16_000,
            "{}",
            out.len()
        );
    }
}
