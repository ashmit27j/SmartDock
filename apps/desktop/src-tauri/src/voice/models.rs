//! Speech model registry and download manager (§6, Phase 2). Files are fetched from pinned
//! revisions, streamed to `*.part`, checked against SHA-256 and only then renamed into place,
//! so a half-finished or tampered download is never loaded.

use std::path::{Path, PathBuf};

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

pub struct ModelFile {
    /// Path relative to the models directory.
    pub path: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub size: u64,
}

pub struct ModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub license: &'static str,
    /// Directory (relative to the models dir) passed to the engine.
    pub dir: &'static str,
    pub files: &'static [ModelFile],
}

/// Files from a pinned Hugging Face revision: bumping it is one reviewable change.
macro_rules! hf {
    ($file:literal) => {
        concat!(
            "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/",
            "8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce/",
            $file
        )
    };
}

/// Silero VAD v4 (MIT), shared by every speech model.
pub const VAD_FILE: ModelFile = ModelFile {
    path: "silero_vad_v4.onnx",
    url: "https://github.com/snakers4/silero-vad/raw/v4.0/files/silero_vad.onnx",
    sha256: "a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28",
    size: 1_807_522,
};

pub const MODELS: &[ModelSpec] = &[ModelSpec {
    id: "parakeet-tdt-0.6b-v3-int8",
    name: "Parakeet TDT 0.6B v3 (int8)",
    description: "Fast on CPU, 25 European languages, punctuation included.",
    license: "CC-BY-4.0 (NVIDIA; ONNX export by istupakov)",
    dir: "parakeet-tdt-0.6b-v3-int8",
    files: &[
        ModelFile {
            path: "parakeet-tdt-0.6b-v3-int8/encoder-model.int8.onnx",
            url: hf!("encoder-model.int8.onnx"),
            sha256: "6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09",
            size: 652_183_999,
        },
        ModelFile {
            path: "parakeet-tdt-0.6b-v3-int8/decoder_joint-model.int8.onnx",
            url: hf!("decoder_joint-model.int8.onnx"),
            sha256: "eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70",
            size: 18_202_004,
        },
        ModelFile {
            path: "parakeet-tdt-0.6b-v3-int8/nemo128.onnx",
            url: hf!("nemo128.onnx"),
            sha256: "a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f",
            size: 139_764,
        },
        ModelFile {
            path: "parakeet-tdt-0.6b-v3-int8/vocab.txt",
            url: hf!("vocab.txt"),
            sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
            size: 93_939,
        },
        VAD_FILE,
    ],
}];

pub const DEFAULT_MODEL: &str = "parakeet-tdt-0.6b-v3-int8";

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    MODELS.iter().find(|m| m.id == id)
}

impl ModelSpec {
    pub fn total_size(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum()
    }

    /// Installed = every file present with the expected size (hashes are checked at download).
    pub fn installed(&self, models_dir: &Path) -> bool {
        self.files.iter().all(|f| {
            std::fs::metadata(models_dir.join(f.path))
                .map(|m| m.len() == f.size)
                .unwrap_or(false)
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub model: String,
    pub received: u64,
    pub total: u64,
    /// "downloading" | "verifying" | "done" | "error"
    pub stage: &'static str,
    pub file: String,
    pub error: Option<String>,
}

/// Download every missing file of `spec`, reporting progress (throttled by the caller).
pub async fn download(
    spec: &ModelSpec,
    models_dir: &Path,
    mut progress: impl FnMut(DownloadProgress),
    cancelled: impl Fn() -> bool,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("AutoExcel-model-downloader")
        .build()
        .map_err(|e| e.to_string())?;
    let total = spec.total_size();
    let mut done_bytes: u64 = 0;
    let report = |received: u64, stage: &'static str, file: &str| DownloadProgress {
        model: spec.id.into(),
        received,
        total,
        stage,
        file: file.into(),
        error: None,
    };

    for f in spec.files {
        let dest = models_dir.join(f.path);
        if std::fs::metadata(&dest)
            .map(|m| m.len() == f.size)
            .unwrap_or(false)
        {
            done_bytes += f.size;
            progress(report(done_bytes, "downloading", f.path));
            continue;
        }
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("Can't create {}: {e}", parent.display()))?;
        }
        let part = part_path(&dest);
        let res = client
            .get(f.url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("Download failed for {}: {e}", f.path))?;
        let mut out = tokio::fs::File::create(&part)
            .await
            .map_err(|e| format!("Can't write {}: {e}", part.display()))?;
        let mut hasher = Sha256::new();
        let mut got: u64 = 0;
        let mut stream = res.bytes_stream();
        while let Some(chunk) = stream.next().await {
            if cancelled() {
                drop(out);
                let _ = tokio::fs::remove_file(&part).await;
                return Err("cancelled".into());
            }
            let chunk = chunk.map_err(|e| format!("Download interrupted ({}): {e}", f.path))?;
            hasher.update(&chunk);
            out.write_all(&chunk)
                .await
                .map_err(|e| format!("Disk write failed: {e}"))?;
            got += chunk.len() as u64;
            progress(report(done_bytes + got, "downloading", f.path));
        }
        out.flush().await.map_err(|e| e.to_string())?;
        drop(out);

        progress(report(done_bytes + got, "verifying", f.path));
        let digest = hex(&hasher.finalize());
        if digest != f.sha256 || got != f.size {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(format!(
                "Checksum mismatch for {} (got {got} bytes, sha256 {digest}). The download was discarded.",
                f.path
            ));
        }
        tokio::fs::rename(&part, &dest)
            .await
            .map_err(|e| format!("Can't finalise {}: {e}", dest.display()))?;
        done_bytes += f.size;
    }
    progress(report(total, "done", ""));
    Ok(())
}

/// Re-hash every installed file and delete any that no longer match its pinned SHA-256, so
/// `installed()` turns false and the UI offers a fresh download. Sizes alone can't catch a file
/// damaged after download (e.g. zeroed blocks after a crash). Returns the removed paths.
pub fn remove_damaged(spec: &ModelSpec, models_dir: &Path) -> Vec<&'static str> {
    spec.files
        .iter()
        .filter(|f| {
            let p = models_dir.join(f.path);
            match sha256_file(&p) {
                Ok(digest) if digest != f.sha256 => {
                    log::warn!("{} is damaged (sha256 {digest}); removing it", f.path);
                    std::fs::remove_file(&p).is_ok()
                }
                _ => false,
            }
        })
        .map(|f| f.path)
        .collect()
}

fn sha256_file(path: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

/// Remove a model's own files (the shared VAD stays).
pub fn delete(spec: &ModelSpec, models_dir: &Path) -> std::io::Result<()> {
    let dir = models_dir.join(spec.dir);
    if dir.exists() {
        std::fs::remove_dir_all(dir)?;
    }
    Ok(())
}

fn part_path(dest: &Path) -> PathBuf {
    let mut s = dest.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_is_consistent() {
        for m in MODELS {
            assert!(m.files.iter().any(|f| f.path == VAD_FILE.path));
            for f in m.files {
                assert_eq!(f.sha256.len(), 64, "{}", f.path);
                assert!(f.url.starts_with("https://"));
                assert!(f.path == VAD_FILE.path || f.path.starts_with(m.dir));
            }
        }
        assert!(spec(DEFAULT_MODEL).is_some());
    }

    #[test]
    fn hex_encodes() {
        assert_eq!(
            hex(&Sha256::digest(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
