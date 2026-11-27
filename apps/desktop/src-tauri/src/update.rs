//! In-app updates (Phase 6) through `tauri-plugin-updater`: the release workflow publishes a
//! signed `latest.json` next to the NSIS installer on GitHub Releases. Builds without an updater
//! public key (dev builds, forks) report that updates aren't set up instead of failing.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

use crate::bridge::Bridge;

/// Set by the release workflow (`AUTOEXCEL_UPDATER_PUBKEY`); overrides the config's empty key.
pub const PUBKEY: Option<&str> = option_env!("AUTOEXCEL_UPDATER_PUBKEY");

pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R, tauri_plugin_updater::Config> {
    let mut b = tauri_plugin_updater::Builder::new();
    if let Some(key) = PUBKEY.filter(|k| !k.is_empty()) {
        b = b.pubkey(key);
    }
    b.build()
}

fn configured(app: &AppHandle) -> bool {
    PUBKEY.is_some_and(|k| !k.is_empty())
        || app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|u| u.get("pubkey"))
            .and_then(|k| k.as_str())
            .is_some_and(|k| !k.is_empty())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    configured: bool,
    current: String,
    available: Option<String>,
    notes: Option<String>,
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    if !configured(&app) {
        return Ok(UpdateInfo {
            configured: false,
            current,
            available: None,
            notes: None,
        });
    }
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| format!("Couldn't check for updates: {e}"))?;
    Ok(UpdateInfo {
        configured: true,
        current,
        available: update.as_ref().map(|u| u.version.clone()),
        notes: update.and_then(|u| u.body),
    })
}

/// Download, verify the signature and run the installer. The bridge is stopped first so the
/// installer can replace ExcelBridge.exe; the installer restarts the app.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    if !configured(&app) {
        return Err("Updates aren't set up in this build.".into());
    }
    let Some(update) = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
    else {
        return Err("You already have the latest version.".into());
    };
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| format!("Download failed: {e}"))?;
    if let Some(bridge) = app.try_state::<Arc<Bridge>>() {
        bridge.restart().await;
    }
    update
        .install(bytes)
        .map_err(|e| format!("Install failed: {e}"))?;
    app.restart();
}
