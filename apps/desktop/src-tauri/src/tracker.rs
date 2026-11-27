//! Keeps the overlay docked to the Excel window (§7.1).
//!
//! A dedicated thread installs WinEvent hooks: a global one for foreground/minimize changes,
//! and one scoped to the Excel process for move/resize/destroy. The pill is positioned at
//! Excel's top-right (or wherever the user last dragged it, relative to Excel), shown without
//! stealing focus while Excel is in front, and hidden when another app takes the foreground.

use std::sync::{Mutex, OnceLock};

use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, GetClassNameW, GetForegroundWindow, GetMessageW, GetWindowRect,
    GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, SetWindowPos, ShowWindow,
    TranslateMessage, EVENT_OBJECT_DESTROY, EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND,
    EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART, HWND_TOPMOST, MSG, OBJID_WINDOW,
    SWP_NOACTIVATE, SWP_NOSIZE, SW_HIDE, SW_SHOWNOACTIVATE, WINEVENT_OUTOFCONTEXT,
    WINEVENT_SKIPOWNPROCESS,
};

/// Width Excel reserves for the minimise/maximise/close buttons, in 96-dpi pixels.
const CAPTION_BUTTONS: i32 = 150;

#[derive(Default)]
struct State {
    pill: isize,
    excel: Option<isize>,
    excel_pid: u32,
    /// User asked for the overlay to be hidden (hotkey / Esc / tray).
    user_hidden: bool,
    /// Offset of the pill's top-left from Excel's visible top-right corner, after a user drag.
    offset: Option<(i32, i32)>,
    /// Last position we set ourselves, to tell our moves apart from user drags.
    last_set: Option<(i32, i32)>,
    location_hook: isize,
}

static STATE: OnceLock<Mutex<State>> = OnceLock::new();

fn state() -> std::sync::MutexGuard<'static, State> {
    STATE
        .get_or_init(|| Mutex::new(State::default()))
        .lock()
        .unwrap()
}

fn hwnd(v: isize) -> HWND {
    HWND(v as *mut _)
}

fn class_of(h: HWND) -> String {
    let mut buf = [0u16; 64];
    let n = unsafe { GetClassNameW(h, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

fn pid_of(h: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    pid
}

/// Visible bounds (excludes the invisible resize border that GetWindowRect includes).
fn visible_rect(h: HWND) -> Option<RECT> {
    let mut r = RECT::default();
    let ok = unsafe {
        DwmGetWindowAttribute(
            h,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut r as *mut _ as *mut _,
            std::mem::size_of::<RECT>() as u32,
        )
    };
    if ok.is_ok() {
        return Some(r);
    }
    unsafe { GetWindowRect(h, &mut r) }.ok().map(|_| r)
}

/// What to do to the pill. Computed under the state lock, applied after releasing it:
/// SetWindowPos/ShowWindow wait for the UI thread, which may itself need the lock (on_moved).
enum Action {
    None,
    Hide(isize),
    Place {
        pill: isize,
        x: i32,
        y: i32,
        show: bool,
    },
}

impl Action {
    fn apply(self) {
        unsafe {
            match self {
                Action::None => {}
                Action::Hide(p) => {
                    let _ = ShowWindow(hwnd(p), SW_HIDE);
                }
                Action::Place { pill, x, y, show } => {
                    let _ = SetWindowPos(
                        hwnd(pill),
                        Some(HWND_TOPMOST),
                        x,
                        y,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                    if show {
                        let _ = ShowWindow(hwnd(pill), SW_SHOWNOACTIVATE);
                    }
                }
            }
        }
    }
}

fn dock(s: &mut State) -> Action {
    let Some(excel) = s.excel.map(hwnd) else {
        return Action::None;
    };
    let pill = hwnd(s.pill);
    if !unsafe { IsWindow(Some(excel)) }.as_bool() {
        s.excel = None;
        return Action::None;
    }
    if unsafe { IsIconic(excel) }.as_bool() {
        return Action::Hide(s.pill);
    }
    let (Some(xl), Some(me)) = (visible_rect(excel), visible_rect(pill)) else {
        return Action::None;
    };
    let scale = unsafe { GetDpiForWindow(excel) } as f64 / 96.0;
    let width = me.right - me.left;
    let (dx, dy) = s
        .offset
        .unwrap_or((-(width + (CAPTION_BUTTONS as f64 * scale) as i32), 0));
    // Keep at least part of the pill inside Excel's bounds.
    let x = (xl.right + dx).clamp(xl.left, (xl.right - width / 2).max(xl.left));
    let y = (xl.top + dy).clamp(xl.top, (xl.bottom - 40).max(xl.top));
    s.last_set = Some((x, y));
    let show = !s.user_hidden && !unsafe { IsWindowVisible(pill) }.as_bool();
    Action::Place {
        pill: s.pill,
        x,
        y,
        show,
    }
}

unsafe extern "system" fn on_event(
    _hook: HWINEVENTHOOK,
    event: u32,
    h: HWND,
    id_object: i32,
    id_child: i32,
    _thread: u32,
    _time: u32,
) {
    if h.0.is_null() {
        return;
    }
    let action = {
        let mut s = state();
        if s.pill == 0 {
            return;
        }
        event_action(&mut s, event, h, id_object, id_child)
    };
    action.apply();
}

fn event_action(s: &mut State, event: u32, h: HWND, id_object: i32, id_child: i32) -> Action {
    match event {
        EVENT_SYSTEM_FOREGROUND => {
            let pid = pid_of(h);
            if class_of(h) == "XLMAIN" {
                s.excel = Some(h.0 as isize);
                if pid != s.excel_pid {
                    s.excel_pid = pid;
                    hook_excel_process(s, pid);
                }
                dock(s)
            } else if pid == std::process::id() || s.excel.is_none() || pid == s.excel_pid {
                // Our own overlay, no Excel to follow, or one of Excel's dialogs: leave the pill be.
                Action::None
            } else {
                // Another app is in front: get out of the way.
                Action::Hide(s.pill)
            }
        }
        EVENT_SYSTEM_MINIMIZESTART if Some(h.0 as isize) == s.excel => Action::Hide(s.pill),
        EVENT_SYSTEM_MINIMIZEEND if Some(h.0 as isize) == s.excel => dock(s),
        EVENT_OBJECT_LOCATIONCHANGE
            if id_object == OBJID_WINDOW.0 && id_child == 0 && Some(h.0 as isize) == s.excel =>
        {
            dock(s)
        }
        EVENT_OBJECT_DESTROY
            if id_object == OBJID_WINDOW.0 && id_child == 0 && Some(h.0 as isize) == s.excel =>
        {
            s.excel = None;
            Action::None
        }
        _ => Action::None,
    }
}

fn hook_excel_process(s: &mut State, pid: u32) {
    unsafe {
        if s.location_hook != 0 {
            let _ = UnhookWinEvent(HWINEVENTHOOK(s.location_hook as *mut _));
        }
        let hook = SetWinEventHook(
            EVENT_OBJECT_DESTROY,
            EVENT_OBJECT_LOCATIONCHANGE,
            None,
            Some(on_event),
            pid,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        s.location_hook = hook.0 as isize;
    }
}

/// Start tracking. `pill` is the overlay's HWND.
pub fn start(pill: isize) {
    state().pill = pill;
    std::thread::Builder::new()
        .name("excel-tracker".into())
        .spawn(|| unsafe {
            let _hook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_MINIMIZEEND,
                None,
                Some(on_event),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );
            // If Excel is already in front, dock immediately.
            let fg = GetForegroundWindow();
            if !fg.0.is_null() {
                on_event(
                    HWINEVENTHOOK::default(),
                    EVENT_SYSTEM_FOREGROUND,
                    fg,
                    0,
                    0,
                    0,
                    0,
                );
            }
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        })
        .expect("spawn tracker thread");
}

/// The Excel main window the overlay last docked to.
pub fn excel_hwnd() -> Option<isize> {
    state().excel
}

/// True while the overlay is docked to an Excel window.
pub fn is_docked() -> bool {
    state().excel.is_some()
}

pub fn set_user_hidden(hidden: bool) {
    state().user_hidden = hidden;
}

/// Re-dock (after the overlay changes size, or when shown by the hotkey).
pub fn redock() {
    let action = dock(&mut state());
    action.apply();
}

/// Called on WindowEvent::Moved: if the user dragged the pill, remember the offset from Excel.
pub fn on_moved(x: i32, y: i32) {
    let mut s = state();
    if s.last_set == Some((x, y)) {
        return;
    }
    let Some(excel) = s.excel.map(hwnd) else {
        return;
    };
    if let Some(xl) = visible_rect(excel) {
        s.offset = Some((x - xl.right, y - xl.top));
        s.last_set = Some((x, y));
    }
}
