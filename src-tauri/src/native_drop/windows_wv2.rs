use tauri::{Manager, Runtime, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs,
    ICoreWebView2WebMessageReceivedEventArgs2,
};
use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
use windows_core::{Interface, PWSTR};

use super::{log, NativeDropState};

pub(crate) fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("oleafly-native-drop")
        .on_webview_ready(|webview| watch(&webview))
        .build()
}

fn watch<R: Runtime>(webview: &Webview<R>) {
    if webview.label() != webview.window().label() {
        return;
    }
    let app = webview.app_handle().clone();
    let label = webview.label().to_string();
    let watched = webview.with_webview(move |platform| {
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            if let Some(paths) = args.as_ref().and_then(file_paths) {
                app.state::<NativeDropState>().hand_over(paths);
            }
            Ok(())
        }));
        let mut token = 0;
        // SAFETY: the controller belongs to this webview and is used on the thread `with_webview` runs on.
        let added = unsafe {
            platform
                .controller()
                .CoreWebView2()
                .and_then(|core| core.add_WebMessageReceived(&handler, &mut token))
        };
        if let Err(error) = added {
            log(format!(
                "Dropped files have no paths in the {label} webview: {error}"
            ));
        }
    });
    if let Err(error) = watched {
        log(format!(
            "Dropped files have no paths in the {} webview: {error}",
            webview.label()
        ));
    }
}

fn file_paths(args: &ICoreWebView2WebMessageReceivedEventArgs) -> Option<Vec<String>> {
    let args = args
        .cast::<ICoreWebView2WebMessageReceivedEventArgs2>()
        .ok()?;
    let mut count = 0;
    // SAFETY: `args` is the live event argument WebView2 passed to the handler, and `count` is an out pointer.
    let objects = unsafe {
        let objects = args.AdditionalObjects().ok()?;
        objects.Count(&mut count).ok()?;
        objects
    };
    if count == 0 {
        return None;
    }
    let paths = (0..count).filter_map(|index| {
        let mut path = PWSTR::null();
        // SAFETY: `index` is below the collection's count, and `path` is an out pointer that `take_pwstr` frees.
        unsafe {
            let file = objects.GetValueAtIndex(index).ok()?;
            file.cast::<ICoreWebView2File>()
                .ok()?
                .Path(&mut path)
                .ok()?;
        }
        Some(take_pwstr(path)).filter(|path| !path.is_empty())
    });
    Some(paths.collect())
}
