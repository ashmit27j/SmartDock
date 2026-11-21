//! API keys live in Windows Credential Manager (service "AutoExcel"), never in JS state,
//! localStorage or JSON settings. The webview can set/check/delete a key but never read it;
//! `llm::llm_fetch` injects it into outgoing requests on the Rust side.

use keyring::Entry;

const SERVICE: &str = "AutoExcel";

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
    let value = value.trim();
    if value.is_empty() {
        return Err("The key is empty.".into());
    }
    entry(&name)?.set_password(value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secret_has(name: String) -> Result<bool, String> {
    Ok(read(&name)?.is_some())
}

#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
