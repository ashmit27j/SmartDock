//! Key-sequence toolbar buttons (§7.2 type 4): bring Excel to the front and replay keyboard
//! shortcuts or ribbon accelerators ("Alt,H,O,I") with SendInput. Sequences are parsed and
//! validated in the webview (packages/recipes/keys.ts); this side maps names to virtual keys.

use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct Chord {
    #[serde(default)]
    ctrl: bool,
    #[serde(default)]
    shift: bool,
    #[serde(default)]
    alt: bool,
    #[serde(default)]
    win: bool,
    key: Option<String>,
}

#[cfg(windows)]
mod imp {
    use super::Chord;
    use std::time::Duration;
    use windows::core::w;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        VIRTUAL_KEY, VK_APPS, VK_BACK, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE, VK_F1,
        VK_HOME, VK_INSERT, VK_LEFT, VK_LWIN, VK_MENU, VK_NEXT, VK_OEM_1, VK_OEM_2, VK_OEM_3,
        VK_OEM_4, VK_OEM_5, VK_OEM_6, VK_OEM_7, VK_OEM_MINUS, VK_OEM_PERIOD, VK_OEM_PLUS, VK_PRIOR,
        VK_RETURN, VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetForegroundWindow, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    fn vk(name: &str) -> Result<VIRTUAL_KEY, String> {
        let k = match name {
            "Enter" => VK_RETURN,
            "Tab" => VK_TAB,
            "Esc" => VK_ESCAPE,
            "Space" => VK_SPACE,
            "Backspace" => VK_BACK,
            "Delete" => VK_DELETE,
            "Insert" => VK_INSERT,
            "Home" => VK_HOME,
            "End" => VK_END,
            "PageUp" => VK_PRIOR,
            "PageDown" => VK_NEXT,
            "Up" => VK_UP,
            "Down" => VK_DOWN,
            "Left" => VK_LEFT,
            "Right" => VK_RIGHT,
            "Menu" => VK_APPS,
            ";" => VK_OEM_1,
            "/" => VK_OEM_2,
            "`" => VK_OEM_3,
            "[" => VK_OEM_4,
            "\\" => VK_OEM_5,
            "]" => VK_OEM_6,
            "'" => VK_OEM_7,
            "-" => VK_OEM_MINUS,
            "=" => VK_OEM_PLUS,
            "." => VK_OEM_PERIOD,
            s if s.len() == 1 && s.chars().all(|c| c.is_ascii_alphanumeric()) => {
                VIRTUAL_KEY(s.chars().next().unwrap().to_ascii_uppercase() as u16)
            }
            s if s.starts_with('F') && s.len() <= 3 => {
                let n: u16 = s[1..].parse().map_err(|_| format!("Unknown key {s}"))?;
                if !(1..=24).contains(&n) {
                    return Err(format!("Unknown key {s}"));
                }
                VIRTUAL_KEY(VK_F1.0 + n - 1)
            }
            other => return Err(format!("Unknown key {other}")),
        };
        Ok(k)
    }

    fn input(k: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: k,
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn excel_window() -> Option<HWND> {
        if let Some(h) = crate::tracker::excel_hwnd() {
            return Some(HWND(h as *mut _));
        }
        unsafe { FindWindowW(w!("XLMAIN"), None).ok() }
    }

    pub fn send(chords: &[Chord]) -> Result<(), String> {
        let mut plan: Vec<Vec<INPUT>> = Vec::with_capacity(chords.len());
        for c in chords {
            let mut mods = vec![];
            if c.ctrl {
                mods.push(VK_CONTROL);
            }
            if c.alt {
                mods.push(VK_MENU);
            }
            if c.shift {
                mods.push(VK_SHIFT);
            }
            if c.win {
                mods.push(VK_LWIN);
            }
            let key = c.key.as_deref().map(vk).transpose()?;
            let mut seq: Vec<INPUT> = mods.iter().map(|m| input(*m, false)).collect();
            if let Some(k) = key {
                seq.push(input(k, false));
                seq.push(input(k, true));
            }
            seq.extend(mods.iter().rev().map(|m| input(*m, true)));
            plan.push(seq);
        }

        let excel = excel_window().ok_or("Excel isn't open.")?;
        unsafe {
            if IsIconic(excel).as_bool() {
                let _ = ShowWindow(excel, SW_RESTORE);
            }
            let _ = SetForegroundWindow(excel);
        }
        std::thread::sleep(Duration::from_millis(150));
        if unsafe { GetForegroundWindow() } != excel {
            return Err("Couldn't bring Excel to the front. Click Excel and try again.".into());
        }
        for seq in plan {
            let sent = unsafe { SendInput(&seq, std::mem::size_of::<INPUT>() as i32) };
            if sent as usize != seq.len() {
                return Err(
                    "Windows blocked the keystrokes (is an admin window in front?).".into(),
                );
            }
            // Ribbon KeyTips need a moment to appear between accelerator steps.
            std::thread::sleep(Duration::from_millis(90));
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn send_keys(chords: Vec<Chord>) -> Result<(), String> {
    if chords.is_empty() || chords.len() > 30 {
        return Err("Give 1–30 key steps.".into());
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || imp::send(&chords))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = chords;
        Err("Key sequences need Windows.".into())
    }
}
