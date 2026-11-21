//! Microphone capture with cpal. The stream lives on its own thread (cpal streams are not
//! `Send` on every backend); samples are downmixed to mono and buffered until stop.

use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat};
use serde::Serialize;

use super::dsp;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

pub fn list_devices() -> Vec<InputDevice> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .and_then(|d| d.id().ok())
        .map(|id| id.to_string());
    let Ok(devices) = host.input_devices() else {
        return Vec::new();
    };
    devices
        .filter_map(|d| {
            let id = d.id().ok()?.to_string();
            let name = d
                .description()
                .map(|desc| desc.name().to_string())
                .unwrap_or_else(|_| id.clone());
            Some(InputDevice {
                is_default: default_id.as_deref() == Some(id.as_str()),
                id,
                name,
            })
        })
        .collect()
}

pub struct Recording {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
    pub duration: Duration,
}

pub struct Recorder {
    stop_tx: mpsc::Sender<()>,
    thread: JoinHandle<Result<(), String>>,
    buffer: Arc<Mutex<Vec<f32>>>,
    sample_rate: u32,
    started: Instant,
}

impl Recorder {
    /// Open `device_id` (or the default mic) and start buffering. `on_level` receives an RMS
    /// level roughly every 50 ms for the live waveform.
    pub fn start(
        device_id: Option<&str>,
        on_level: impl Fn(f32) + Send + 'static,
    ) -> Result<Self, String> {
        let device_id = device_id.map(str::to_owned);
        let buffer = Arc::new(Mutex::new(Vec::with_capacity(48_000 * 10)));
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<u32, String>>();
        let buf = buffer.clone();

        let thread = std::thread::Builder::new()
            .name("autoexcel-mic".into())
            .spawn(move || -> Result<(), String> {
                let opened = open_stream(device_id.as_deref(), buf, on_level);
                let stream = match opened {
                    Ok((stream, rate)) => {
                        let _ = ready_tx.send(Ok(rate));
                        stream
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(e.clone()));
                        return Err(e);
                    }
                };
                // Park until stop (or the recorder is dropped).
                let _ = stop_rx.recv();
                drop(stream);
                Ok(())
            })
            .map_err(|e| e.to_string())?;

        let sample_rate = ready_rx
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| "The microphone didn't respond.".to_string())??;
        Ok(Self {
            stop_tx,
            thread,
            buffer,
            sample_rate,
            started: Instant::now(),
        })
    }

    pub fn stop(self) -> Recording {
        let _ = self.stop_tx.send(());
        let _ = self.thread.join();
        let samples = std::mem::take(&mut *self.buffer.lock().unwrap_or_else(|e| e.into_inner()));
        Recording {
            samples,
            sample_rate: self.sample_rate,
            duration: self.started.elapsed(),
        }
    }
}

fn open_stream(
    device_id: Option<&str>,
    buffer: Arc<Mutex<Vec<f32>>>,
    on_level: impl Fn(f32) + Send + 'static,
) -> Result<(cpal::Stream, u32), String> {
    let host = cpal::default_host();
    let device = match device_id {
        Some(id) => id
            .parse()
            .ok()
            .and_then(|id| host.device_by_id(&id))
            .or_else(|| host.default_input_device()),
        None => host.default_input_device(),
    }
    .ok_or("No microphone found. Plug one in or pick another in Settings → Voice.")?;

    let config = device
        .default_input_config()
        .map_err(|e| format!("Can't use this microphone: {e}"))?;
    let channels = config.channels() as usize;
    let rate = config.sample_rate();
    let format = config.sample_format();

    let sink = Sink {
        buffer,
        channels,
        on_level: Box::new(on_level),
        pending: Vec::new(),
        level_every: (rate as usize / 20).max(1),
    };
    let err_fn = |e: cpal::Error| log::warn!("microphone stream error: {e}");
    let cfg: cpal::StreamConfig = config.into();

    macro_rules! build {
        ($t:ty) => {{
            let mut sink = sink;
            device.build_input_stream(
                cfg,
                move |data: &[$t], _: &_| sink.push(data),
                err_fn,
                None,
            )
        }};
    }
    let stream = match format {
        SampleFormat::F32 => build!(f32),
        SampleFormat::I16 => build!(i16),
        SampleFormat::I32 => build!(i32),
        SampleFormat::U16 => build!(u16),
        SampleFormat::I8 => build!(i8),
        other => return Err(format!("Unsupported microphone sample format: {other}")),
    }
    .map_err(|e| format!("Can't open the microphone: {e}"))?;
    stream
        .play()
        .map_err(|e| format!("Can't start the microphone: {e}"))?;
    Ok((stream, rate))
}

struct Sink {
    buffer: Arc<Mutex<Vec<f32>>>,
    channels: usize,
    on_level: Box<dyn Fn(f32) + Send>,
    pending: Vec<f32>,
    level_every: usize,
}

impl Sink {
    fn push<T: Sample>(&mut self, data: &[T])
    where
        f32: FromSample<T>,
    {
        let floats: Vec<f32> = data.iter().map(|s| f32::from_sample(*s)).collect();
        let mono = dsp::downmix(&floats, self.channels);
        self.pending.extend_from_slice(&mono);
        if self.pending.len() >= self.level_every {
            (self.on_level)(dsp::rms(&self.pending));
            self.pending.clear();
        }
        if let Ok(mut b) = self.buffer.lock() {
            b.extend_from_slice(&mono);
        }
    }
}
