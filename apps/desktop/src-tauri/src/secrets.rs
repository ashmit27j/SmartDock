//! API keys live in Windows Credential Manager (service "Smart Dock"), never in JS state,
//! localStorage or JSON settings. The webview can set/check/delete a key but never read it;
//! `llm::llm_fetch` injects it into outgoing requests on the Rust side.

use keyring::Entry;

const SERVICE: &str = "Smart Dock";

fn valid_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(())
    } else {
        Err("Secret names may only use letters, digits, '-' and '_'.".into())
    }
}

/// Names the app manages itself (e.g. the Google refresh token). The webview can't set, check,
/// delete or send them: only Rust code uses `write_reserved` / `delete_reserved`.
pub fn is_reserved(name: &str) -> bool {
    name.starts_with("google-")
}

fn guard(name: &str) -> Result<(), String> {
    if is_reserved(name) {
        Err("That secret is managed by Smart Dock.".into())
    } else {
        Ok(())
    }
}

pub fn write_reserved(name: &str, value: &str) -> Result<(), String> {
    entry(name)?.set_password(value).map_err(|e| e.to_string())
}

pub fn delete_reserved(name: &str) -> Result<(), String> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn entry(name: &str) -> Result<Entry, String> {
    valid_name(name)?;
    Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

pub fn read(name: &str) -> Result<Option<String>, String> {
    match entry(name)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    guard(&name)?;
    let value = value.trim();
    if value.is_empty() {
        return Err("The key is empty.".into());
    }
    entry(&name)?.set_password(value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secret_has(name: String) -> Result<bool, String> {
    guard(&name)?;
    Ok(read(&name)?.is_some())
}

#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    guard(&name)?;
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
