//! Keeps the webview of Oleafly's own windows the size of its window on
//! Windows (issue #608).
//!
//! The `unstable` Tauri feature makes every window's webview a child view,
//! and Tauri sizes that view itself on each tao `Resized` event. Minimizing a
//! window raises one too, with the size of the stub Windows parks off screen:
//! 144x19 pixels. The page was laid out again at that size, so the sidebar
//! lost its width and came back at a wrong one before the page corrected it.
//!
//! wry sizes a webview that is not a child from the window's own `WM_SIZE`
//! and skips a minimize. This module does the same for the child webviews and
//! turns Tauri's sizing off. It talks to WebView2 directly because a
//! `WM_SIZE` can arrive while Tauri holds the lock its own setters take.

use tauri::{Runtime, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetClientRect, IsIconic, SetWindowPos, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOZORDER,
    WM_NCDESTROY, WM_SIZE,
};

const SUBCLASS_ID: usize = 0x4f4c_535a;

type Fit = Box<dyn Fn(i32, i32)>;

pub(crate) fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("oleafly-webview-size")
        .on_webview_ready(|webview| fill_window_with(&webview))
        .build()
}

/// Runs on the main thread (Tauri calls `on_webview_ready` there), so
/// `with_webview` runs its closure before it returns.
fn fill_window_with<R: Runtime>(webview: &Webview<R>) {
    let window = webview.window();
    let label = webview.label();
    if label != window.label() {
        return;
    }
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let hwnd = hwnd.0 as usize;
    let (sender, receiver) = std::sync::mpsc::channel();
    let _ = webview.with_webview(move |platform| {
        let controller = platform.controller();
        let fit = Box::new(move |width, height| {
            let _ = resize(&controller, width, height);
        });
        let _ = sender.send(follow(hwnd as HWND, fit));
    });
    // Not inside the closure: Tauri holds the webview's window-id lock while
    // it runs, and `set_auto_resize` takes that lock again.
    if receiver.try_recv() != Ok(true) {
        log(format!(
            "Could not follow the size of the {label} window; Tauri keeps sizing its webview"
        ));
        return;
    }
    if let Err(error) = webview.set_auto_resize(false) {
        log(format!(
            "Could not stop Tauri resizing the {label} webview: {error}"
        ));
    }
}

fn log(line: String) {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = crate::project::append_app_log(line);
    });
}

fn resize(
    controller: &ICoreWebView2Controller,
    width: i32,
    height: i32,
) -> windows_core::Result<()> {
    let mut bounds = Default::default();
    let mut container = Default::default();
    // SAFETY: the controller belongs to this window's webview, and `WM_SIZE`
    // and `with_webview` both arrive on the thread that created it.
    unsafe {
        controller.Bounds(&mut bounds)?;
        bounds.left = 0;
        bounds.top = 0;
        bounds.right = width;
        bounds.bottom = height;
        controller.SetBounds(bounds)?;
        controller.ParentWindow(&mut container)?;
        SetWindowPos(
            container.0 as HWND,
            std::ptr::null_mut(),
            0,
            0,
            width,
            height,
            SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE | SWP_NOZORDER,
        );
    }
    Ok(())
}

/// The size the webview needs, or `None` while the window is minimized.
fn page_size(hwnd: HWND) -> Option<(i32, i32)> {
    let mut client = RECT::default();
    // SAFETY: both calls only read a window, and fail for one that is gone.
    let usable = unsafe { IsIconic(hwnd) == 0 && GetClientRect(hwnd, &mut client) != 0 };
    usable.then_some((client.right - client.left, client.bottom - client.top))
}

/// Calls `fit` with the size of the window now and after every change, until
/// the window is destroyed.
fn follow(hwnd: HWND, fit: Fit) -> bool {
    let fit = Box::into_raw(Box::new(fit));
    // SAFETY: this runs on the window's thread. The window owns `fit` from
    // here on and frees it in `WM_NCDESTROY`.
    let installed =
        unsafe { SetWindowSubclass(hwnd, Some(on_message), SUBCLASS_ID, fit as usize) } != 0;
    if !installed {
        // SAFETY: nothing else has the pointer.
        drop(unsafe { Box::from_raw(fit) });
        return false;
    }
    if let Some((width, height)) = page_size(hwnd) {
        // SAFETY: the window is alive, so `fit` is too.
        unsafe { (*fit)(width, height) };
    }
    true
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _subclass_id: usize,
    data: usize,
) -> LRESULT {
    let fit = data as *mut Fit;
    match message {
        WM_SIZE => {
            if let Some((width, height)) = page_size(hwnd) {
                unsafe { (*fit)(width, height) };
            }
        }
        WM_NCDESTROY => unsafe {
            RemoveWindowSubclass(hwnd, Some(on_message), SUBCLASS_ID);
            drop(Box::from_raw(fit));
        },
        _ => {}
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, ShowWindow, SW_RESTORE, SW_SHOWMAXIMIZED,
        SW_SHOWMINNOACTIVE, SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_OVERLAPPEDWINDOW,
    };

    type Sizes = Rc<RefCell<Vec<(i32, i32)>>>;

    fn window() -> HWND {
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class.as_ptr(),
                std::ptr::null(),
                WS_OVERLAPPEDWINDOW,
                40,
                40,
                900,
                600,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            )
        };
        assert!(!hwnd.is_null());
        hwnd
    }

    fn followed(hwnd: HWND) -> Sizes {
        let sizes = Sizes::default();
        let seen = Rc::clone(&sizes);
        assert!(follow(
            hwnd,
            Box::new(move |width, height| seen.borrow_mut().push((width, height))),
        ));
        sizes
    }

    fn client(hwnd: HWND) -> (i32, i32) {
        let mut rect = RECT::default();
        assert_ne!(unsafe { GetClientRect(hwnd, &mut rect) }, 0);
        (rect.right, rect.bottom)
    }

    #[test]
    fn the_page_gets_the_size_of_the_window_at_once_and_after_a_resize() {
        let hwnd = window();
        let sizes = followed(hwnd);
        assert_eq!(*sizes.borrow(), [client(hwnd)]);
        unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                40,
                40,
                1100,
                700,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
        };
        assert_eq!(sizes.borrow().last(), Some(&client(hwnd)));
        assert_ne!(sizes.borrow().first(), sizes.borrow().last());
        unsafe { DestroyWindow(hwnd) };
    }

    #[test]
    fn minimizing_and_restoring_never_changes_the_size_of_the_page() {
        for shown in [SW_SHOWNOACTIVATE, SW_SHOWMAXIMIZED] {
            let hwnd = window();
            unsafe { ShowWindow(hwnd, shown) };
            let sizes = followed(hwnd);
            let before = client(hwnd);
            unsafe { ShowWindow(hwnd, SW_SHOWMINNOACTIVE) };
            assert_ne!(client(hwnd), before);
            assert_eq!(*sizes.borrow(), [before]);
            unsafe { ShowWindow(hwnd, SW_RESTORE) };
            assert_eq!(client(hwnd), before);
            assert!(sizes.borrow().iter().all(|size| *size == before));
            unsafe { DestroyWindow(hwnd) };
        }
    }

    #[test]
    fn a_window_that_is_minimized_already_is_sized_when_it_comes_back() {
        let hwnd = window();
        unsafe { ShowWindow(hwnd, SW_SHOWMINNOACTIVE) };
        let sizes = followed(hwnd);
        assert!(sizes.borrow().is_empty());
        unsafe { ShowWindow(hwnd, SW_RESTORE) };
        assert_eq!(sizes.borrow().last(), Some(&client(hwnd)));
        unsafe { DestroyWindow(hwnd) };
    }

    #[test]
    fn a_destroyed_window_lets_go_of_its_page() {
        let hwnd = window();
        let sizes = followed(hwnd);
        assert_eq!(Rc::strong_count(&sizes), 2);
        unsafe { DestroyWindow(hwnd) };
        assert_eq!(Rc::strong_count(&sizes), 1);
    }
}
