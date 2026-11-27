//! OS integration for Phase 4: the `smartdock://` deep link (install a toolbar pack from the
//! website gallery), saving exported packs, and revealing files in Explorer.

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};

pub const SCHEME: &str = "smartdock";

/// A link that arrived before the webview was listening (first launch from a link).
static PENDING: Mutex<Option<String>> = Mutex::new(None);

pub fn find_link<I: IntoIterator<Item = String>>(args: I) -> Option<String> {
    args.into_iter()
        .find(|a| a.to_ascii_lowercase().starts_with(&format!("{SCHEME}://")))
}

/// Launch args (first instance) or a second instance's argv: hand the link to the UI.
pub fn deliver(app: &AppHandle, link: String) {
    *PENDING.lock().unwrap() = Some(link.clone());
    let _ = app.emit_to(crate::PILL_LABEL, "deep-link", link);
}

/// The UI asks on start-up for a link that may have arrived before it was ready.
#[tauri::command]
pub fn deep_link_take() -> Option<String> {
    PENDING.lock().unwrap().take()
}

/// Register `smartdock://` for the current user (no admin). The installer does the same; doing
/// it at start-up keeps dev builds and moved installs working.
#[cfg(windows)]
pub fn register_scheme() {
    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};

    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let command = format!("\"{}\" \"%1\"", exe.display());
    let set = |key: &str, name: Option<&str>, value: &str| unsafe {
        let wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
        let key = HSTRING::from(key);
        let name = name.map(HSTRING::from);
        let _ = RegSetKeyValueW(
            HKEY_CURRENT_USER,
            &key,
            name.as_ref()
                .map(|n| windows::core::PCWSTR(n.as_ptr()))
                .unwrap_or(windows::core::PCWSTR::null()),
            REG_SZ.0,
            Some(wide.as_ptr() as *const _),
            (wide.len() * 2) as u32,
        );
    };
    let root = format!("Software\\Classes\\{SCHEME}");
    set(&root, None, "URL:Smart Dock toolbar pack");
    set(&root, Some("URL Protocol"), "");
    set(&format!("{root}\\shell\\open\\command"), None, &command);
}

#[cfg(not(windows))]
pub fn register_scheme() {}

fn exports_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
    let dir = docs.join("Smart Dock").join("Exports");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if "<>:\"/\\|?*".contains(c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "export".into()
    } else {
        trimmed.chars().take(80).collect()
    }
}

/// Save text (an exported .sdtoolbar pack) to Documents\Smart Dock\Exports; returns the path.
#[tauri::command]
pub fn save_export(app: AppHandle, name: String, contents: String) -> Result<String, String> {
    if contents.len() > 5_000_000 {
        return Err("That export is too large.".into());
    }
    let path = exports_dir(&app)?.join(safe_name(&name));
    std::fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

/// Show a file (export, checkpoint) selected in Explorer.
#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err(format!("{path} doesn't exist."));
    }
    std::process::Command::new("explorer")
        .arg(format!("/select,{}", p.display()))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Hosts the app may open in the user's browser (feedback form, docs, releases).
const OPEN_HOSTS: [&str; 2] = ["github.com", "smartdock.vercel.app"];

/// Open an https link from a fixed allowlist in the default browser (Send feedback, Docs).
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| "Only https links can be opened.".to_string())?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if !OPEN_HOSTS.iter().any(|h| host == *h || host.ends_with(&format!(".{h}"))) {
        return Err(format!("Smart Dock doesn't open links to {host}."));
    }
    if url.chars().any(|c| c.is_control() || c == '"') {
        return Err("That link has characters that can't be opened.".into());
    }
    // url.dll's handler opens the default browser without going through a shell.
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
