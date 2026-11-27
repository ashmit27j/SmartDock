//! Smart Dock desktop shell: a transparent, always-on-top overlay docked to Excel,
//! toggled by a global hotkey, with a tray icon. Rust owns the ExcelBridge sidecar,
//! model HTTP (with keys from Windows Credential Manager) and Excel window tracking.

mod bridge;
mod crash;
mod google;
mod keys;
mod llm;
mod secrets;
mod shell;
mod store;
mod tracker;
mod update;
pub mod voice;

use std::sync::Arc;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, RunEvent, WebviewWindow,
    WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use voice::Voice;

pub const PILL_LABEL: &str = "pill";

/// Default toggle hotkey from §7.1: Ctrl+Shift+Space.
fn toggle_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)
}

/// Undo the last AI action (§7.6): Ctrl+Alt+Z.
fn undo_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyZ)
}

/// Push-to-talk (§6): hold to speak, release to transcribe. Ctrl+Alt+Space.
fn push_to_talk_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space)
}

fn pill(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(PILL_LABEL)
}

fn show_pill(app: &AppHandle) {
    tracker::set_user_hidden(false);
    if let Some(w) = pill(app) {
        tracker::redock();
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
    }
}

fn hide_pill(app: &AppHandle) {
    tracker::set_user_hidden(true);
    if let Some(w) = pill(app) {
        let _ = w.hide();
    }
}

/// Toggle the overlay. Returns the new visibility.
pub fn toggle_pill(app: &AppHandle) -> bool {
    let Some(w) = pill(app) else { return false };
    if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) {
        hide_pill(app);
        false
    } else {
        // Visible-but-unfocused (docked next to Excel) → focus it for typing.
        show_pill(app);
        true
    }
}

/// Without Excel to dock to, sit top-centre of the primary monitor's work area.
fn place_pill(w: &WebviewWindow) -> tauri::Result<()> {
    let Some(monitor) = w.primary_monitor()? else {
        return Ok(());
    };
    let area = monitor.work_area();
    let size = w.outer_size()?;
    let margin = (24.0 * monitor.scale_factor()) as i32;
    let x = area.position.x + (area.size.width as i32 - size.width as i32) / 2;
    let y = area.position.y + margin;
    w.set_position(PhysicalPosition::new(x, y))
}

#[tauri::command]
fn overlay_hide(app: AppHandle) {
    hide_pill(&app);
}

/// Resize the overlay (pill ↔ panel). Keeps it docked to Excel.
#[tauri::command]
fn overlay_set_size(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let w = pill(&app).ok_or("overlay window missing")?;
    w.set_size(LogicalSize::new(
        width.clamp(320.0, 900.0),
        height.clamp(56.0, 900.0),
    ))
    .map_err(|e| e.to_string())?;
    tracker::redock();
    Ok(())
}

#[tauri::command]
fn overlay_docked() -> bool {
    tracker::is_docked()
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(
        app,
        "toggle",
        "Show / hide   Ctrl+Shift+Space",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit Smart Dock", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &PredefinedMenuItem::separator(app)?, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Smart Dock")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle" => {
                toggle_pill(app);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_pill(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Second launch just brings the existing overlay forward.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            show_pill(app);
            // `smartdock://install?...` clicked while we're running: hand it to the UI.
            if let Some(link) = shell::find_link(argv) {
                shell::deliver(app, link);
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if *shortcut == push_to_talk_shortcut() {
                        let voice = app.state::<Arc<Voice>>();
                        if event.state() == ShortcutState::Pressed {
                            if !voice.is_recording() {
                                // Show the pill (without stealing focus from Excel) for the waveform.
                                tracker::set_user_hidden(false);
                                if let Some(w) = pill(app) {
                                    tracker::redock();
                                    let _ = w.show();
                                }
                                voice.start("hotkey");
                            }
                        } else {
                            voice.stop();
                        }
                        return;
                    }
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if *shortcut == toggle_shortcut() {
                        toggle_pill(app);
                    } else if *shortcut == undo_shortcut() {
                        let _ = app.emit_to(PILL_LABEL, "undo-last", ());
                    }
                })
                .build(),
        )
        .plugin(update::plugin())
        .invoke_handler(tauri::generate_handler![
            bridge::bridge_call,
            llm::llm_fetch,
            google::google_status,
            google::google_connect,
            google::google_disconnect,
            google::google_sheets_fetch,
            secrets::secret_set,
            secrets::secret_has,
            secrets::secret_delete,
            overlay_hide,
            overlay_set_size,
            overlay_docked,
            voice::voice_status,
            voice::voice_download,
            voice::voice_cancel_download,
            voice::voice_delete_model,
            voice::voice_set_device,
            voice::voice_start,
            voice::voice_stop,
            voice::voice_cancel,
            keys::send_keys,
            shell::deep_link_take,
            shell::save_export,
            shell::reveal_path,
            shell::open_url,
            store::store_load,
            store::store_set,
            crash::crash_record,
            crash::crash_status,
            crash::crash_send,
            crash::crash_clear,
            update::update_check,
            update::update_install,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::Moved(pos) = event {
                if window.label() == PILL_LABEL {
                    tracker::on_moved(pos.x, pos.y);
                }
            }
        })
        .setup(|app| {
            let handle = app.handle();
            crash::install_panic_hook(handle);
            let bridge = Arc::new(bridge::Bridge::new(handle.clone()));
            bridge.start_health_check();
            app.manage(bridge);
            let voice = Arc::new(Voice::new(handle.clone()));
            voice.warm_up();
            app.manage(voice);

            for (shortcut, name) in [
                (toggle_shortcut(), "Ctrl+Shift+Space"),
                (undo_shortcut(), "Ctrl+Alt+Z"),
                (push_to_talk_shortcut(), voice::PTT_HOTKEY_LABEL),
            ] {
                if let Err(err) = handle.global_shortcut().register(shortcut) {
                    // Another app may own the hotkey; tray and buttons still work.
                    log::warn!("could not register {name}: {err}");
                    eprintln!("Smart Dock: could not register {name}: {err}");
                }
            }
            build_tray(handle)?;
            shell::register_scheme();
            if let Some(link) = shell::find_link(std::env::args().skip(1)) {
                shell::deliver(handle, link);
            }
            if let Some(w) = pill(handle) {
                place_pill(&w)?;
                let _ = w.show();
                tracker::start(w.hwnd()?.0 as isize);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Smart Dock")
        .run(|app, event| {
            // `app.exit` ends the process without dropping state: stop ExcelBridge explicitly so
            // quitting (or the uninstaller closing us) never leaves an orphan bridge behind.
            if let RunEvent::Exit = event {
                if let Some(bridge) = app.try_state::<Arc<bridge::Bridge>>() {
                    tauri::async_runtime::block_on(bridge.restart());
                }
            }
        });
}
