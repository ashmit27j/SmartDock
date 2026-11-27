//! Crash reports (Phase 6), opt-in.
//!
//! Rust panics and UI crashes are written to `%LOCALAPPDATA%\dev.smartdock.desktop\logs\crashes`
//! as small text files: app version, Windows version, the error and its stack. No workbook
//! contents, prompts or keys. They are only sent when the user turned on "Send crash reports"
//! *and* this build has a report endpoint (`SMARTDOCK_CRASH_URL` at compile time); otherwise they
//! stay on disk, where the user can read them.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const ENDPOINT: Option<&str> = option_env!("SMARTDOCK_CRASH_URL");
const MAX_REPORT: usize = 64 * 1024;
const KEEP: usize = 20;

pub fn dir(app: &AppHandle) -> Option<PathBuf> {
    let d = app.path().app_log_dir().ok()?.join("crashes");
    std::fs::create_dir_all(&d).ok()?;
    Some(d)
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn header(source: &str, version: &str) -> String {
    format!(
        "Smart Dock {version}\nsource: {source}\nos: {} {}\ntime_ms: {}\n\n",
        std::env::consts::OS,
        os_version(),
        now_ms()
    )
}

#[cfg(windows)]
fn os_version() -> String {
    // "Microsoft Windows [Version 10.0.26100.1]" without spawning cmd: read the registry.
    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    let mut buf = [0u16; 64];
    let mut len = (buf.len() * 2) as u32;
    let ok = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            &HSTRING::from("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"),
            &HSTRING::from("CurrentBuild"),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr() as *mut _),
            Some(&mut len),
        )
    };
    if ok.is_ok() {
        let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        format!("build {}", String::from_utf16_lossy(&buf[..n]))
    } else {
        String::new()
    }
}

#[cfg(not(windows))]
fn os_version() -> String {
    String::new()
}

fn save(dir: &Path, body: String) -> Option<PathBuf> {
    let mut text = body;
    if text.len() > MAX_REPORT {
        let mut cut = MAX_REPORT;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
    }
    let path = dir.join(format!("crash-{}.txt", now_ms()));
    std::fs::write(&path, text).ok()?;
    prune(dir);
    Some(path)
}

/// Keep the newest reports only.
fn prune(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "txt"))
        .collect();
    files.sort();
    if files.len() > KEEP {
        for old in &files[..files.len() - KEEP] {
            let _ = std::fs::remove_file(old);
        }
    }
}

/// Record Rust panics as crash reports (then the default hook runs as usual).
pub fn install_panic_hook(app: &AppHandle) {
    let Some(dir) = dir(app) else { return };
    let version = app.package_info().version.to_string();
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_default();
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "panic".into());
        let backtrace = std::backtrace::Backtrace::force_capture();
        let _ = save(
            &dir,
            format!(
                "{}panic: {message}\nat: {location}\n\n{backtrace}",
                header("rust", &version)
            ),
        );
        previous(info);
    }));
}

#[derive(Deserialize)]
pub struct UiCrash {
    message: String,
    stack: Option<String>,
    /// "render" (error boundary), "error" (window.onerror), "rejection".
    kind: String,
}

/// A UI crash from the error boundary or a global error handler.
#[tauri::command]
pub fn crash_record(app: AppHandle, report: UiCrash) -> Result<String, String> {
    let dir = dir(&app).ok_or("No log folder.")?;
    let version = app.package_info().version.to_string();
    let body = format!(
        "{}{}: {}\n\n{}",
        header("ui", &version),
        report.kind,
        report.message,
        report.stack.unwrap_or_default()
    );
    save(&dir, body)
        .map(|p| p.display().to_string())
        .ok_or_else(|| "Could not save the crash report.".into())
}

#[derive(Serialize)]
pub struct CrashInfo {
    path: String,
    summary: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashStatus {
    /// This build can send reports (an endpoint was configured when it was built).
    can_send: bool,
    dir: String,
    pending: Vec<CrashInfo>,
}

fn pending(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|x| x == "txt"))
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

#[tauri::command]
pub fn crash_status(app: AppHandle) -> Result<CrashStatus, String> {
    let dir = dir(&app).ok_or("No log folder.")?;
    let pending = pending(&dir)
        .into_iter()
        .map(|p| {
            let text = std::fs::read_to_string(&p).unwrap_or_default();
            let summary = text
                .split("\n\n")
                .nth(1)
                .and_then(|s| s.lines().next())
                .unwrap_or("")
                .chars()
                .take(160)
                .collect();
            CrashInfo {
                path: p.display().to_string(),
                summary,
            }
        })
        .collect();
    Ok(CrashStatus {
        can_send: ENDPOINT.is_some(),
        dir: dir.display().to_string(),
        pending,
    })
}

/// Send every saved report (only called when the user opted in), deleting each one sent.
#[tauri::command]
pub async fn crash_send(app: AppHandle) -> Result<usize, String> {
    let endpoint = ENDPOINT.ok_or("This build has no crash report endpoint.")?;
    let dir = dir(&app).ok_or("No log folder.")?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let mut sent = 0;
    for p in pending(&dir) {
        let Ok(body) = std::fs::read_to_string(&p) else {
            continue;
        };
        let res = client
            .post(endpoint)
            .header("content-type", "text/plain; charset=utf-8")
            .body(body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("The report server answered {}.", res.status()));
        }
        let _ = std::fs::remove_file(&p);
        sent += 1;
    }
    Ok(sent)
}

/// Delete saved reports without sending them.
#[tauri::command]
pub fn crash_clear(app: AppHandle) -> Result<(), String> {
    let dir = dir(&app).ok_or("No log folder.")?;
    for p in pending(&dir) {
        let _ = std::fs::remove_file(p);
    }
    Ok(())
}
