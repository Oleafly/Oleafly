use std::sync::OnceLock;

use objc2::runtime::{AnyObject, Bool, Imp, ProtocolObject, Sel};
use objc2::{sel, ClassType};
use objc2_app_kit::{NSDraggingInfo, NSPasteboard};
use objc2_foundation::{NSArray, NSURL};
use tauri::{Manager, Runtime, Webview};

use super::{log, NativeDropState};

type PerformDrag =
    unsafe extern "C-unwind" fn(&AnyObject, Sel, &ProtocolObject<dyn NSDraggingInfo>) -> Bool;

struct Hook {
    perform: PerformDrag,
    hand_over: Box<dyn Fn(Vec<String>) + Send + Sync>,
}

static HOOK: OnceLock<Hook> = OnceLock::new();

pub(crate) fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("oleafly-native-drop")
        .on_webview_ready(|webview| watch(&webview))
        .build()
}

fn watch<R: Runtime>(webview: &Webview<R>) {
    if HOOK.get().is_some() || webview.label() != webview.window().label() {
        return;
    }
    let app = webview.app_handle().clone();
    let watched = webview.with_webview(move |platform| {
        let view = platform.inner().cast::<AnyObject>();
        if view.is_null() {
            return;
        }
        // SAFETY: `inner` is this webview's live WKWebView, and `with_webview` runs on the main thread.
        let class = unsafe { &*view }.class();
        let Some(method) = class.instance_method(sel!(performDragOperation:)) else {
            log("Dropped files have no paths: the webview takes no drops".into());
            return;
        };
        // SAFETY: AppKit declares performDragOperation: with exactly this signature.
        let perform = unsafe { std::mem::transmute::<Imp, PerformDrag>(method.implementation()) };
        let hook = Hook {
            perform,
            hand_over: Box::new(move |paths| app.state::<NativeDropState>().hand_over(paths)),
        };
        if HOOK.set(hook).is_ok() {
            // SAFETY: the new implementation has the method's signature and calls the one it replaces.
            unsafe {
                method.set_implementation(std::mem::transmute::<PerformDrag, Imp>(perform_drag));
            }
        }
    });
    if let Err(error) = watched {
        log(format!(
            "Dropped files have no paths in the {} webview: {error}",
            webview.label()
        ));
    }
}

unsafe extern "C-unwind" fn perform_drag(
    view: &AnyObject,
    selector: Sel,
    drag: &ProtocolObject<dyn NSDraggingInfo>,
) -> Bool {
    let Some(hook) = HOOK.get() else {
        return Bool::NO;
    };
    (hook.hand_over)(file_paths(&drag.draggingPasteboard()));
    // SAFETY: these are the arguments AppKit passed for the implementation this one replaced.
    unsafe { (hook.perform)(view, selector, drag) }
}

fn file_paths(pasteboard: &NSPasteboard) -> Vec<String> {
    let classes = NSArray::from_slice(&[NSURL::class()]);
    // SAFETY: the array holds one class that can be read from a pasteboard, and there are no options.
    let urls = unsafe { pasteboard.readObjectsForClasses_options(&classes, None) };
    urls.iter()
        .flat_map(|urls| urls.iter())
        .filter_map(|url| url.downcast::<NSURL>().ok())
        .filter(|url| url.isFileURL())
        .filter_map(|url| url.path().map(|path| path.to_string()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_app_kit::NSPasteboardWriting;
    use objc2_foundation::NSString;

    #[test]
    fn reads_the_files_and_folders_of_a_drag_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("Zoë's plot 1.png");
        let folder = dir.path().join("Docs");
        std::fs::write(&file, b"x").unwrap();
        std::fs::create_dir(&folder).unwrap();
        let pasteboard = NSPasteboard::pasteboardWithUniqueName();
        let write = |urls: &[objc2::rc::Retained<NSURL>]| {
            let objects: Vec<_> = urls
                .iter()
                .map(|url| ProtocolObject::<dyn NSPasteboardWriting>::from_ref(&**url))
                .collect();
            pasteboard.clearContents();
            assert!(pasteboard.writeObjects(&NSArray::from_slice(&objects)));
        };
        let url = |path: &std::path::Path| {
            NSURL::fileURLWithPath(&NSString::from_str(path.to_str().unwrap()))
        };

        write(&[url(&file), url(&folder)]);
        let dropped: Vec<_> = file_paths(&pasteboard)
            .iter()
            .map(|path| std::fs::canonicalize(path).unwrap())
            .collect();
        assert_eq!(
            dropped,
            [&file, &folder].map(|path| std::fs::canonicalize(path).unwrap())
        );

        let link = NSURL::URLWithString(&NSString::from_str("https://oleafly.com/a.png")).unwrap();
        write(&[link]);
        assert!(file_paths(&pasteboard).is_empty());
        // SAFETY: the pasteboard was made for this test and isn't used again.
        let _: () = unsafe { objc2::msg_send![&*pasteboard, releaseGlobally] };
    }
}
