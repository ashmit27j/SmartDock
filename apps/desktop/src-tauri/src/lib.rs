//! AutoExcel desktop shell (Phase 0): a transparent, always-on-top pill overlay
//! toggled by a global hotkey, with a tray icon for show/hide/quit.
//! Later phases add: Excel window tracking, voice, bridge client, secrets, journal.

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition, WebviewWindow,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub const PILL_LABEL: &str = "pill";

/// Default toggle hotkey from §7.1: Ctrl+Shift+Space.
fn toggle_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)
}

fn pill(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(PILL_LABEL)
}

fn show_pill(app: &AppHandle) {
    if let Some(w) = pill(app) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
    }
}

/// Toggle the overlay. Returns the new visibility.
pub fn toggle_pill(app: &AppHandle) -> bool {
    let Some(w) = pill(app) else { return false };
    if w.is_visible().unwrap_or(false) {
        let _ = w.hide();
        false
    } else {
        show_pill(app);
        true
    }
}

/// Place the pill top-centre of the primary monitor's work area.
/// Phase 1 replaces this with docking to the Excel window (SetWinEventHook).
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

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(
        app,
        "toggle",
        "Show / hide   Ctrl+Shift+Space",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit AutoExcel", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &PredefinedMenuItem::separator(app)?, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("AutoExcel")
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
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_pill(app)
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if *shortcut == toggle_shortcut() && event.state() == ShortcutState::Pressed {
                        toggle_pill(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let handle = app.handle();
            if let Err(err) = handle.global_shortcut().register(toggle_shortcut()) {
                // Another app may own the hotkey; the tray still works.
                log::warn!("could not register Ctrl+Shift+Space: {err}");
                eprintln!("AutoExcel: could not register Ctrl+Shift+Space: {err}");
            }
            build_tray(handle)?;
            if let Some(w) = pill(handle) {
                place_pill(&w)?;
                show_pill(handle);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running AutoExcel");
}
