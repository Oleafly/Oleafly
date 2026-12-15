use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;

use tauri::Manager;
use webkit2gtk::{WebProcessTerminationReason, WebViewExt};

use super::{ended_line, report, ReloadBudget, RestoreAfterReload};

pub(crate) fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("oleafly-web-process")
        .on_webview_ready(|webview| watch(&webview))
        .build()
}

fn watch<R: tauri::Runtime>(webview: &tauri::Webview<R>) {
    if webview.label() != webview.window().label() {
        return;
    }
    let label = webview.label().to_owned();
    let app = webview.app_handle().clone();
    let _ = webview.with_webview(move |platform| {
        let budget = Rc::new(RefCell::new(ReloadBudget::default()));
        platform
            .inner()
            .connect_web_process_terminated(move |view, reason| {
                let cause = match reason {
                    WebProcessTerminationReason::Crashed => "crashed",
                    WebProcessTerminationReason::ExceededMemoryLimit => "ran out of memory",
                    _ => return,
                };
                let now = Instant::now();
                let reload = budget.borrow_mut().spend(now);
                let plan = if reload {
                    app.try_state::<RestoreAfterReload>()
                        .and_then(|restore| restore.arm_after_crash(&label, now))
                } else {
                    None
                };
                report(
                    crate::logsafe::warning,
                    ended_line(&label, cause, reload, plan),
                );
                if reload {
                    view.reload();
                }
            });
    });
}
