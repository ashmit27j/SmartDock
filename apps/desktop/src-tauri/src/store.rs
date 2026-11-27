//! Settings file (Phase 6): the non-secret preferences that used to live only in webview
//! `localStorage` — model settings, toolbars, history, usage — are kept in
//! `%APPDATA%\dev.smartdock.desktop\settings.json`, so they survive a WebView2 profile reset and
//! can be backed up or removed with the app. API keys never go here (see `secrets.rs`).

use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

const FILE: &str = "settings.json";
const MAX_VALUE_BYTES: usize = 4_000_000;

static LOCK: Mutex<()> = Mutex::new(());

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(FILE))
}

fn read(path: &PathBuf) -> Map<String, Value> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| match v {
            Value::Object(m) => Some(m),
            _ => None,
        })
        .unwrap_or_default()
}

/// Write via a temp file + rename so a crash mid-write never leaves a half-written file.
fn write(path: &PathBuf, map: &Map<String, Value>) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Every stored key (the webview loads this once before it renders).
#[tauri::command]
pub fn store_load(app: AppHandle) -> Result<Map<String, Value>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    Ok(read(&path(&app)?))
}

/// Set one key; `null` removes it.
#[tauri::command]
pub fn store_set(app: AppHandle, key: String, value: Value) -> Result<(), String> {
    if key.is_empty() || key.len() > 64 {
        return Err("Bad settings key.".into());
    }
    if value.to_string().len() > MAX_VALUE_BYTES {
        return Err(format!("The value for {key} is too large to save."));
    }
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let p = path(&app)?;
    let mut map = read(&p);
    if value.is_null() {
        map.remove(&key);
    } else {
        map.insert(key, value);
    }
    write(&p, &map)
}
