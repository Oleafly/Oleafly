use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Runtime};

static FLUSH_CONFIRMED: AtomicBool = AtomicBool::new(false);
static RESTART_PENDING: AtomicBool = AtomicBool::new(false);
static UNANSWERED_SINCE: Mutex<Option<Instant>> = Mutex::new(None);
static WAITING: Mutex<Option<BTreeSet<String>>> = Mutex::new(None);
static CLOSING: Mutex<BTreeMap<String, Instant>> = Mutex::new(BTreeMap::new());
static CLOSE_CONFIRMED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
static LISTENING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

pub const ANSWER_GRACE: Duration = Duration::from_secs(8);
pub const REQUEST_EXPIRY: Duration = Duration::from_secs(60);
pub const QUIT_FLUSH_EVENT: &str = "quit-flush-requested";
pub const INSTALL_GATE_EVENT: &str = "tinytex-quit-blocked";
pub const WINDOW_CLOSE_EVENT: &str = "window-close-requested";

fn unanswered_since() -> MutexGuard<'static, Option<Instant>> {
    UNANSWERED_SINCE
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

fn waiting() -> MutexGuard<'static, Option<BTreeSet<String>>> {
    WAITING.lock().unwrap_or_else(PoisonError::into_inner)
}

fn closing() -> MutexGuard<'static, BTreeMap<String, Instant>> {
    CLOSING.lock().unwrap_or_else(PoisonError::into_inner)
}

fn close_confirmed() -> MutexGuard<'static, BTreeSet<String>> {
    CLOSE_CONFIRMED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

fn listening() -> MutexGuard<'static, BTreeSet<String>> {
    LISTENING.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn mark_listening(window: &str) {
    listening().insert(window.to_owned());
}

pub fn forget_listening(window: &str) {
    listening().remove(window);
}

pub fn listens(window: &str) -> bool {
    listening().contains(window)
}

pub fn listening_among(windows: &[String]) -> Vec<String> {
    let listening = listening();
    windows
        .iter()
        .filter(|window| listening.contains(window.as_str()))
        .cloned()
        .collect()
}

pub fn restart_pending() -> bool {
    RESTART_PENDING.load(Ordering::SeqCst)
}

pub fn mark_restart_pending() {
    RESTART_PENDING.store(true, Ordering::SeqCst);
}

pub fn flush_confirmed() -> bool {
    FLUSH_CONFIRMED.load(Ordering::SeqCst)
}

pub fn mark_flush_confirmed() {
    *unanswered_since() = None;
    *waiting() = None;
    FLUSH_CONFIRMED.store(true, Ordering::SeqCst);
}

pub fn clear_flush_confirmed() {
    *unanswered_since() = None;
    *waiting() = None;
    FLUSH_CONFIRMED.store(false, Ordering::SeqCst);
    RESTART_PENDING.store(false, Ordering::SeqCst);
}

pub fn expect_answers(windows: &[String]) {
    let mut waiting = waiting();
    if waiting.is_none() {
        *waiting = Some(windows.iter().cloned().collect());
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Answer {
    Done,
    Waiting,
    AskOthers(Vec<String>),
}

pub fn record_answer(window: &str, open: &[String], now: Instant) -> Answer {
    let mut waiting = waiting();
    match waiting.as_mut() {
        Some(left) => {
            left.remove(window);
            left.retain(|label| open.contains(label));
            if left.is_empty() {
                Answer::Done
            } else {
                Answer::Waiting
            }
        }
        None => {
            let others: BTreeSet<String> = open
                .iter()
                .filter(|label| label.as_str() != window)
                .cloned()
                .collect();
            if others.is_empty() {
                return Answer::Done;
            }
            *waiting = Some(others.clone());
            drop(waiting);
            unanswered_since().get_or_insert(now);
            Answer::AskOthers(others.into_iter().collect())
        }
    }
}

pub fn window_gone(window: &str) -> bool {
    forget_listening(window);
    close_confirmed().remove(window);
    closing().remove(window);
    let mut waiting = waiting();
    match waiting.as_mut() {
        Some(left) => left.remove(window) && left.is_empty(),
        None => false,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum WindowClose {
    Allow,
    AskPageToFlush,
    CloseUnanswered,
}

pub fn decide_window_close(window: &str, now: Instant) -> WindowClose {
    if close_confirmed().remove(window) || !listens(window) {
        closing().remove(window);
        return WindowClose::Allow;
    }
    let mut closing = closing();
    let waited = closing
        .get(window)
        .map(|asked| now.saturating_duration_since(*asked));
    match waited {
        Some(waited) if waited >= ANSWER_GRACE && waited < REQUEST_EXPIRY => {
            closing.remove(window);
            WindowClose::CloseUnanswered
        }
        Some(waited) if waited < ANSWER_GRACE => WindowClose::AskPageToFlush,
        _ => {
            closing.insert(window.to_owned(), now);
            WindowClose::AskPageToFlush
        }
    }
}

pub fn mark_window_close_confirmed(window: &str) {
    closing().remove(window);
    close_confirmed().insert(window.to_owned());
}

pub fn clear_window_close(window: &str) {
    closing().remove(window);
    close_confirmed().remove(window);
}

#[derive(Debug, PartialEq, Eq)]
pub enum QuitAction {
    Exit,
    Restart,
    DeferToInstallGate,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CloseDecision {
    Allow,
    AskPageToFlush,
    AskInstallGate,
    QuitUnanswered,
}

pub fn decide_main_window_close(now: Instant, install_gate_pending: bool) -> CloseDecision {
    if flush_confirmed() {
        return if install_gate_pending {
            CloseDecision::AskInstallGate
        } else {
            CloseDecision::Allow
        };
    }
    let mut since = unanswered_since();
    let waited = since.map(|asked| now.saturating_duration_since(asked));
    match waited {
        Some(waited) if waited >= ANSWER_GRACE && waited < REQUEST_EXPIRY => {
            drop(since);
            mark_flush_confirmed();
            CloseDecision::QuitUnanswered
        }
        Some(waited) if waited < ANSWER_GRACE => CloseDecision::AskPageToFlush,
        _ => {
            *since = Some(now);
            CloseDecision::AskPageToFlush
        }
    }
}

pub fn resolve_quit_action(install_gate_pending: bool) -> QuitAction {
    if install_gate_pending {
        QuitAction::DeferToInstallGate
    } else if restart_pending() {
        QuitAction::Restart
    } else {
        QuitAction::Exit
    }
}

fn install_gate_pending() -> bool {
    crate::latex_engine::install_in_progress() && !crate::latex_engine::quit_confirmed()
}

fn update_installing<R: Runtime>(app: &AppHandle<R>) -> bool {
    use tauri::Manager;
    app.try_state::<crate::updater::UpdateState>()
        .is_some_and(|state| state.installing())
}

pub(crate) fn ask_windows<R: Runtime>(app: &AppHandle<R>, windows: &[String], restart: bool) {
    expect_answers(windows);
    for window in windows {
        let _ = app.emit_to(window.as_str(), QUIT_FLUSH_EVENT, restart);
    }
}

pub(crate) fn ask_install_gate<R: Runtime>(app: &AppHandle<R>) {
    if crate::project_windows::emit_to_current(app, INSTALL_GATE_EVENT, ()).is_none() {
        let _ = app.emit(INSTALL_GATE_EVENT, ());
    }
}

pub(crate) fn finish_quit<R: Runtime>(app: &AppHandle<R>) {
    match resolve_quit_action(install_gate_pending()) {
        QuitAction::DeferToInstallGate => ask_install_gate(app),
        QuitAction::Restart => app.request_restart(),
        QuitAction::Exit => app.exit(0),
    }
}

pub(crate) fn request_quit<R: Runtime>(app: &AppHandle<R>, restart: bool) {
    if update_installing(app) {
        return;
    }
    if restart {
        mark_restart_pending();
    }
    match decide_main_window_close(Instant::now(), install_gate_pending()) {
        CloseDecision::Allow => finish_quit(app),
        CloseDecision::AskPageToFlush => {
            let windows = listening_among(&crate::project_windows::open_labels(app));
            if windows.is_empty() {
                mark_flush_confirmed();
                finish_quit(app);
            } else {
                ask_windows(app, &windows, restart_pending());
            }
        }
        CloseDecision::AskInstallGate => ask_install_gate(app),
        CloseDecision::QuitUnanswered => {
            let _ = crate::project::append_app_log(
                "Quitting without a save flush: a window did not answer the quit request"
                    .to_string(),
            );
            finish_quit(app);
        }
    }
}

pub(crate) fn on_window_gone<R: Runtime>(app: &AppHandle<R>, window: &str) {
    if window_gone(window) && !flush_confirmed() {
        mark_flush_confirmed();
        finish_quit(app);
    }
}

#[tauri::command]
pub fn confirm_quit_flush<R: Runtime>(
    app: AppHandle<R>,
    webview: tauri::Webview<R>,
    restart: Option<bool>,
) {
    if update_installing(&app) {
        return;
    }
    if restart.unwrap_or(false) {
        mark_restart_pending();
    }
    let window = crate::caller::own_window_label(&webview).unwrap_or_default();
    let open = listening_among(&crate::project_windows::open_labels(&app));
    match record_answer(&window, &open, Instant::now()) {
        Answer::Waiting => return,
        Answer::AskOthers(others) => {
            for other in others {
                let _ = app.emit_to(other.as_str(), QUIT_FLUSH_EVENT, restart_pending());
            }
            return;
        }
        Answer::Done => {}
    }
    mark_flush_confirmed();
    finish_quit(&app);
}

#[tauri::command]
pub fn cancel_quit_flush() {
    clear_flush_confirmed();
}

#[tauri::command]
pub fn request_app_quit<R: Runtime>(app: AppHandle<R>, restart: Option<bool>) {
    request_quit(&app, restart.unwrap_or(false));
}

#[tauri::command]
pub async fn confirm_window_close<R: Runtime>(
    app: AppHandle<R>,
    webview: tauri::Webview<R>,
) -> Result<(), String> {
    use tauri::Manager;
    let Some(window) = crate::project_windows::project_window_label(&webview) else {
        return Ok(());
    };
    mark_window_close_confirmed(&window);
    if let Some(handle) = app.get_window(&window) {
        handle.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn window_answers_close<R: Runtime>(webview: tauri::Webview<R>) {
    if let Some(window) = crate::project_windows::project_window_label(&webview) {
        mark_listening(&window);
    }
}

#[tauri::command]
pub fn cancel_window_close<R: Runtime>(webview: tauri::Webview<R>) {
    if let Some(window) = crate::project_windows::project_window_label(&webview) {
        clear_window_close(&window);
    }
}

pub const BACKGROUND_DOWNLOAD_GRACE: Duration = Duration::from_secs(2);

pub fn on_app_exit() {
    crate::toolchain_download::abandon_background_installs(BACKGROUND_DOWNLOAD_GRACE);
}

#[cfg(test)]
pub(crate) fn test_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    &LOCK
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh_gate() -> Instant {
        clear_flush_confirmed();
        listening().clear();
        Instant::now()
    }

    #[test]
    fn the_first_close_asks_the_page_to_flush() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();

        assert_eq!(
            decide_main_window_close(start, false),
            CloseDecision::AskPageToFlush
        );
        assert!(!flush_confirmed());
    }

    #[test]
    fn a_healthy_confirm_lets_the_close_through() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        assert_eq!(
            decide_main_window_close(start, false),
            CloseDecision::AskPageToFlush
        );

        mark_flush_confirmed();

        assert_eq!(
            decide_main_window_close(start + Duration::from_millis(300), false),
            CloseDecision::Allow
        );
        clear_flush_confirmed();
    }

    #[test]
    fn a_second_close_before_the_grace_still_waits_for_the_page() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        decide_main_window_close(start, false);

        assert_eq!(
            decide_main_window_close(start + ANSWER_GRACE - Duration::from_millis(1), false),
            CloseDecision::AskPageToFlush
        );
        assert!(!flush_confirmed());
        clear_flush_confirmed();
    }

    #[test]
    fn a_second_close_after_the_grace_quits_when_the_page_never_answered() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        decide_main_window_close(start, false);

        assert_eq!(
            decide_main_window_close(start + ANSWER_GRACE, false),
            CloseDecision::QuitUnanswered
        );
        assert!(
            flush_confirmed(),
            "the forced quit must run the same shutdown as a confirmed one"
        );
        clear_flush_confirmed();
    }

    #[test]
    fn repeated_closes_do_not_push_the_grace_back() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        decide_main_window_close(start, false);
        decide_main_window_close(start + Duration::from_secs(3), false);
        decide_main_window_close(start + Duration::from_secs(6), false);

        assert_eq!(
            decide_main_window_close(start + ANSWER_GRACE, false),
            CloseDecision::QuitUnanswered
        );
        clear_flush_confirmed();
    }

    #[test]
    fn a_page_that_answered_is_asked_again_instead_of_forced() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        decide_main_window_close(start, false);

        cancel_quit_flush();

        assert_eq!(
            decide_main_window_close(start + ANSWER_GRACE * 2, false),
            CloseDecision::AskPageToFlush
        );
        assert_eq!(
            decide_main_window_close(start + ANSWER_GRACE * 2 + Duration::from_secs(1), false),
            CloseDecision::AskPageToFlush
        );
        clear_flush_confirmed();
    }

    #[test]
    fn a_stale_request_is_asked_again_instead_of_forced() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        decide_main_window_close(start, false);
        let later = start + REQUEST_EXPIRY;

        assert_eq!(
            decide_main_window_close(later, false),
            CloseDecision::AskPageToFlush
        );
        assert_eq!(
            decide_main_window_close(later + ANSWER_GRACE, false),
            CloseDecision::QuitUnanswered
        );
        clear_flush_confirmed();
    }

    #[test]
    fn the_install_gate_is_unchanged_once_the_flush_is_confirmed() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        assert_eq!(
            decide_main_window_close(start, true),
            CloseDecision::AskPageToFlush,
            "the flush still runs before the install gate"
        );

        mark_flush_confirmed();

        assert_eq!(
            decide_main_window_close(start + Duration::from_secs(1), true),
            CloseDecision::AskInstallGate
        );
        assert_eq!(
            decide_main_window_close(start + REQUEST_EXPIRY * 5, true),
            CloseDecision::AskInstallGate,
            "waiting on the install dialog never turns into a forced quit"
        );
        clear_flush_confirmed();
    }

    #[test]
    fn an_unanswered_page_cannot_hold_the_window_behind_the_install_gate() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        decide_main_window_close(start, true);

        assert_eq!(
            decide_main_window_close(start + ANSWER_GRACE, true),
            CloseDecision::QuitUnanswered
        );
        clear_flush_confirmed();
    }

    #[test]
    fn the_cancel_command_re_arms_both_flags() {
        let _lock = test_lock().blocking_lock();
        mark_flush_confirmed();
        mark_restart_pending();

        cancel_quit_flush();

        assert!(!flush_confirmed());
        assert!(!restart_pending());
    }

    #[test]
    fn confirmed_quits_resolve_to_defer_restart_or_exit() {
        let _lock = test_lock().blocking_lock();
        clear_flush_confirmed();
        assert_eq!(
            resolve_quit_action(true),
            QuitAction::DeferToInstallGate,
            "a pending install gate always defers, whatever the intent"
        );
        assert_eq!(resolve_quit_action(false), QuitAction::Exit);

        mark_restart_pending();
        assert_eq!(resolve_quit_action(false), QuitAction::Restart);
        assert_eq!(resolve_quit_action(true), QuitAction::DeferToInstallGate);
        clear_flush_confirmed();
    }

    #[test]
    fn restart_intent_survives_a_deferred_confirm_and_cancel_clears_it() {
        let _lock = test_lock().blocking_lock();
        clear_flush_confirmed();
        assert!(!restart_pending(), "no restart intent by default");

        mark_flush_confirmed();
        mark_restart_pending();
        assert!(
            restart_pending(),
            "a restart-flavored quit must keep its intent while another gate defers it"
        );

        clear_flush_confirmed();
        assert!(
            !restart_pending(),
            "staying in the app must clear the restart intent with the flush confirmation"
        );
    }

    fn labels(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| (*name).to_owned()).collect()
    }

    #[test]
    fn a_quit_waits_for_every_window_to_answer() {
        let _lock = test_lock().blocking_lock();
        let now = fresh_gate();
        let open = labels(&["main", "project-2", "project-3"]);
        expect_answers(&open);

        assert_eq!(record_answer("project-2", &open, now), Answer::Waiting);
        assert_eq!(record_answer("main", &open, now), Answer::Waiting);
        assert_eq!(record_answer("project-3", &open, now), Answer::Done);
        clear_flush_confirmed();
    }

    #[test]
    fn a_window_that_closes_while_the_quit_waits_no_longer_holds_it_up() {
        let _lock = test_lock().blocking_lock();
        let now = fresh_gate();
        expect_answers(&labels(&["main", "project-2"]));

        assert_eq!(
            record_answer("main", &labels(&["main", "project-2"]), now),
            Answer::Waiting
        );
        assert!(window_gone("project-2"));
        clear_flush_confirmed();

        expect_answers(&labels(&["main", "project-2"]));
        assert_eq!(record_answer("main", &labels(&["main"]), now), Answer::Done);
        clear_flush_confirmed();
    }

    #[test]
    fn an_answer_with_no_quit_asked_asks_the_other_windows() {
        let _lock = test_lock().blocking_lock();
        let now = fresh_gate();
        let open = labels(&["main", "project-2"]);

        assert_eq!(
            record_answer("main", &open, now),
            Answer::AskOthers(labels(&["project-2"]))
        );
        assert_eq!(record_answer("project-2", &open, now), Answer::Done);
        clear_flush_confirmed();

        assert_eq!(record_answer("main", &labels(&["main"]), now), Answer::Done);
        clear_flush_confirmed();
    }

    #[test]
    fn staying_in_one_window_cancels_the_whole_quit() {
        let _lock = test_lock().blocking_lock();
        let now = fresh_gate();
        let open = labels(&["main", "project-2"]);
        expect_answers(&open);
        record_answer("main", &open, now);

        cancel_quit_flush();

        assert_eq!(
            record_answer("project-2", &open, now),
            Answer::AskOthers(labels(&["main"])),
            "a later answer starts a fresh round instead of finishing the cancelled one"
        );
        clear_flush_confirmed();
    }

    #[test]
    fn closing_one_window_asks_that_page_once_then_closes_it_after_it_answers() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        clear_window_close("project-2");
        mark_listening("project-2");

        assert_eq!(
            decide_window_close("project-2", start),
            WindowClose::AskPageToFlush
        );
        assert_eq!(
            decide_window_close("project-2", start + Duration::from_secs(1)),
            WindowClose::AskPageToFlush
        );
        mark_window_close_confirmed("project-2");
        assert_eq!(
            decide_window_close("project-2", start + Duration::from_secs(2)),
            WindowClose::Allow
        );
        assert_eq!(
            decide_window_close("project-2", start + Duration::from_secs(3)),
            WindowClose::AskPageToFlush,
            "a confirmation is used up by the close it was for"
        );
        clear_window_close("project-2");
        assert!(
            !flush_confirmed(),
            "closing one window never confirms a quit"
        );
    }

    #[test]
    fn a_window_whose_page_never_answers_closes_on_a_later_try() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        clear_window_close("project-3");
        mark_listening("project-3");
        decide_window_close("project-3", start);

        assert_eq!(
            decide_window_close("project-3", start + ANSWER_GRACE),
            WindowClose::CloseUnanswered
        );
        assert_eq!(
            decide_window_close("project-3", start + ANSWER_GRACE + REQUEST_EXPIRY),
            WindowClose::AskPageToFlush
        );
        clear_window_close("project-3");
    }

    #[test]
    fn a_window_whose_page_is_not_listening_yet_closes_at_once() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        clear_window_close("project-5");

        assert_eq!(decide_window_close("project-5", start), WindowClose::Allow);
        assert!(!closing().contains_key("project-5"));

        mark_listening("project-5");
        assert_eq!(
            decide_window_close("project-5", start),
            WindowClose::AskPageToFlush
        );
        window_gone("project-5");
        assert!(!listens("project-5"), "a closed window is forgotten");
        assert_eq!(
            decide_window_close("project-5", start + Duration::from_secs(1)),
            WindowClose::Allow
        );
        forget_listening("project-5");
        clear_window_close("project-5");
    }

    #[test]
    fn a_quit_waits_only_for_the_windows_that_listen() {
        let _lock = test_lock().blocking_lock();
        fresh_gate();
        mark_listening("main");
        mark_listening("project-3");
        assert_eq!(
            listening_among(&labels(&["main", "project-2", "project-3"])),
            labels(&["main", "project-3"])
        );
        forget_listening("main");
        assert_eq!(
            listening_among(&labels(&["main", "project-2", "project-3"])),
            labels(&["project-3"])
        );
        assert!(listening_among(&labels(&["project-2"])).is_empty());
        listening().clear();
    }

    #[test]
    fn a_cancelled_close_asks_again_next_time() {
        let _lock = test_lock().blocking_lock();
        let start = fresh_gate();
        clear_window_close("project-4");
        mark_listening("project-4");
        decide_window_close("project-4", start);
        clear_window_close("project-4");

        assert_eq!(
            decide_window_close("project-4", start + ANSWER_GRACE * 2),
            WindowClose::AskPageToFlush
        );
        clear_window_close("project-4");
    }

    #[test]
    fn flush_gate_starts_closed_then_follows_confirm_and_cancel() {
        let _lock = test_lock().blocking_lock();
        clear_flush_confirmed();
        assert!(!flush_confirmed(), "gate must start closed");

        mark_flush_confirmed();
        assert!(flush_confirmed(), "confirm must open the gate");

        clear_flush_confirmed();
        assert!(
            !flush_confirmed(),
            "cancel must close the gate so the next quit flushes again"
        );
    }
    mod running_app {
        use super::*;
        use std::sync::mpsc;
        use tauri::test::{mock_app, MockRuntime};
        use tauri::{App, Listener, WebviewWindow, WebviewWindowBuilder};

        fn window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
            WebviewWindowBuilder::new(app, label, Default::default())
                .build()
                .unwrap()
        }

        fn heard(app: &App<MockRuntime>, event: &str) -> mpsc::Receiver<String> {
            let (sender, receiver) = mpsc::channel();
            app.listen_any(event, move |event| {
                let _ = sender.send(event.payload().to_owned());
            });
            receiver
        }

        fn next(receiver: &mpsc::Receiver<String>) -> String {
            receiver.recv_timeout(Duration::from_secs(5)).unwrap()
        }

        #[test]
        fn a_quit_asks_every_open_window_to_save_and_waits_for_all_of_them() {
            let _lock = test_lock().blocking_lock();
            clear_flush_confirmed();
            let app = mock_app();
            let main = window(&app, "main");
            let other = window(&app, "project-2");
            window_answers_close(main.as_ref().clone());
            window_answers_close(other.as_ref().clone());
            let asked = heard(&app, QUIT_FLUSH_EVENT);
            request_app_quit(app.handle().clone(), Some(true));
            assert!(restart_pending());
            assert_eq!([next(&asked), next(&asked)], ["true", "true"]);
            confirm_quit_flush(app.handle().clone(), main.as_ref().clone(), None);
            assert!(!flush_confirmed());
            assert_eq!(
                waiting().clone(),
                Some(BTreeSet::from(["project-2".to_owned()]))
            );
            cancel_quit_flush();
            assert!(waiting().is_none());
            assert!(!restart_pending());
            listening().clear();
        }

        #[test]
        fn an_answer_nobody_asked_for_asks_the_other_windows_to_save_too() {
            let _lock = test_lock().blocking_lock();
            clear_flush_confirmed();
            let app = mock_app();
            let main = window(&app, "main");
            let other = window(&app, "project-2");
            window_answers_close(main.as_ref().clone());
            window_answers_close(other.as_ref().clone());
            let asked = heard(&app, QUIT_FLUSH_EVENT);
            confirm_quit_flush(app.handle().clone(), main.as_ref().clone(), Some(true));
            assert_eq!(next(&asked), "true");
            assert!(!flush_confirmed());
            assert_eq!(
                waiting().clone(),
                Some(BTreeSet::from(["project-2".to_owned()]))
            );
            on_window_gone(app.handle(), "preview");
            assert!(!flush_confirmed());
            clear_flush_confirmed();
            listening().clear();
        }

        #[test]
        fn a_window_that_goes_after_the_save_was_confirmed_does_not_quit_again() {
            let _lock = test_lock().blocking_lock();
            clear_flush_confirmed();
            let app = mock_app();
            mark_flush_confirmed();
            expect_answers(&["project-2".to_owned()]);
            on_window_gone(app.handle(), "project-2");
            assert!(flush_confirmed());
            assert!(waiting().as_ref().is_some_and(BTreeSet::is_empty));
            clear_flush_confirmed();
        }

        #[test]
        fn the_install_question_goes_to_the_current_window_or_to_every_window() {
            let _lock = test_lock().blocking_lock();
            let app = mock_app();
            let gate = heard(&app, INSTALL_GATE_EVENT);
            ask_install_gate(app.handle());
            assert_eq!(next(&gate), "null");
            let _main = window(&app, "main");
            ask_install_gate(app.handle());
            assert_eq!(next(&gate), "null");
        }

        #[test]
        fn confirming_a_window_close_lets_only_that_project_window_through() {
            let _lock = test_lock().blocking_lock();
            let app = mock_app();
            let other = window(&app, "project-2");
            let preview = window(&app, "preview");
            tauri::async_runtime::block_on(confirm_window_close(
                app.handle().clone(),
                preview.as_ref().clone(),
            ))
            .unwrap();
            assert!(!close_confirmed().contains("preview"));
            tauri::async_runtime::block_on(confirm_window_close(
                app.handle().clone(),
                other.as_ref().clone(),
            ))
            .unwrap();
            assert!(close_confirmed().contains("project-2"));
            cancel_window_close(other.as_ref().clone());
            assert!(!close_confirmed().contains("project-2"));
            assert_eq!(
                decide_window_close("project-2", Instant::now()),
                WindowClose::Allow,
                "a page that does not listen yet has nothing to save"
            );
            window_answers_close(preview.as_ref().clone());
            window_answers_close(other.as_ref().clone());
            assert!(!listens("preview"));
            assert!(listens("project-2"));
            assert_eq!(
                decide_window_close("project-2", Instant::now()),
                WindowClose::AskPageToFlush
            );
            forget_listening("project-2");
            cancel_window_close(preview.as_ref().clone());
            clear_window_close("project-2");
        }
    }
}
