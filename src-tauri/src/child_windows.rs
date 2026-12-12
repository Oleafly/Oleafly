use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime, Url};

use crate::project_windows::{is_project_window, MAIN_WINDOW};

pub(crate) mod keep_above;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChildWindow {
    Preview,
    Presentation,
    Presenter,
}

impl ChildWindow {
    const ALL: [Self; 3] = [Self::Preview, Self::Presentation, Self::Presenter];

    fn base(self) -> &'static str {
        match self {
            Self::Preview => "preview",
            Self::Presentation => "presentation",
            Self::Presenter => "presenter",
        }
    }

    pub(crate) fn label(self, owner: &str) -> String {
        if owner == MAIN_WINDOW {
            self.base().to_owned()
        } else {
            format!("{}-{owner}", self.base())
        }
    }

    pub(crate) fn of(label: &str) -> Option<(Self, &str)> {
        Self::ALL.into_iter().find_map(|kind| {
            let rest = label.strip_prefix(kind.base())?;
            if rest.is_empty() {
                return Some((kind, MAIN_WINDOW));
            }
            let owner = rest.strip_prefix('-')?;
            (owner != MAIN_WINDOW && is_project_window(owner)).then_some((kind, owner))
        })
    }
}

pub(crate) const CLOSE_SETTLE: Duration = Duration::from_millis(300);
pub(crate) const CLOSING_EVENT: &str = "child-window:closing";
const GONE_WAIT: Duration = Duration::from_secs(2);
const GONE_POLL: Duration = Duration::from_millis(10);
const DESTROY_TRIES: usize = 3;
const SETTLE_WAIT: Duration = Duration::from_secs(5);
const BLANK_PAGE: &str = "about:blank";
const REOPEN_QUERY_LIMIT: usize = 40_000;
const REOPEN_KEYS: [&str; 4] = ["view", "project", "owner", "state"];

static CLOSING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
static PARKED: Mutex<BTreeMap<String, Url>> = Mutex::new(BTreeMap::new());
static SETTLED: Condvar = Condvar::new();

fn closing() -> MutexGuard<'static, BTreeSet<String>> {
    CLOSING.lock().unwrap_or_else(PoisonError::into_inner)
}

fn parked() -> MutexGuard<'static, BTreeMap<String, Url>> {
    PARKED.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn is_closing(label: &str) -> bool {
    closing().contains(label)
}

pub(crate) fn is_parked(label: &str) -> bool {
    parked().contains_key(label)
}

/// Every NSWindow tao 0.37 creates outlives the Tauri window it belongs to: it
/// stays in the window list, closed and off screen, with or without a webview.
/// So a preview its user closes is kept hidden with an empty page and shown
/// again on the next detach instead of leaving one such window per detach.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Ending {
    Park,
    Destroy,
}

pub(crate) fn ending(kind: ChildWindow, owner_open: bool) -> Ending {
    if kind == ChildWindow::Preview && owner_open {
        Ending::Park
    } else {
        Ending::Destroy
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ChildState {
    Open,
    Parked,
    Closed,
}

pub(crate) fn state_of(exists: bool, parked: bool) -> ChildState {
    match (exists, parked) {
        (false, _) => ChildState::Closed,
        (true, true) => ChildState::Parked,
        (true, false) => ChildState::Open,
    }
}

pub(crate) fn reopen_url(shown: &Url, query: &str, owner: &str) -> Result<Url, String> {
    if query.is_empty() || query.len() > REOPEN_QUERY_LIMIT {
        return Err("the preview address is empty or too long".into());
    }
    let mut url = shown.clone();
    url.set_path("/index.html");
    url.set_query(Some(query));
    url.set_fragment(None);
    let mut seen = BTreeSet::new();
    let mut project = false;
    for (key, value) in url.query_pairs() {
        if !REOPEN_KEYS.contains(&key.as_ref()) || !seen.insert(key.to_string()) {
            return Err(format!("the preview address has an unexpected {key} part"));
        }
        match key.as_ref() {
            "view" if value != "preview" => return Err("the address is not a preview".into()),
            "owner" if value != owner => return Err("the preview belongs to another window".into()),
            "project" => project = !value.trim().is_empty(),
            _ => {}
        }
    }
    if !project || !seen.contains("view") || !seen.contains("owner") {
        return Err("the preview address names no project".into());
    }
    Ok(url)
}

fn log(line: String) {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = crate::project::append_app_log(line);
    });
}

pub(crate) trait Closable: Send + 'static {
    fn name(&self) -> String;
    fn hide(&self) -> tauri::Result<()>;
    fn destroy(&self) -> tauri::Result<()>;
    fn gone(&self) -> bool;
}

impl<R: Runtime> Closable for tauri::Window<R> {
    fn name(&self) -> String {
        self.label().to_owned()
    }

    fn hide(&self) -> tauri::Result<()> {
        tauri::Window::hide(self)
    }

    fn destroy(&self) -> tauri::Result<()> {
        tauri::Window::destroy(self)
    }

    fn gone(&self) -> bool {
        self.app_handle().get_window(self.label()).is_none()
    }
}

pub(crate) trait Parkable: Closable {
    fn blank(&self) -> tauri::Result<Url>;
}

impl<R: Runtime> Parkable for tauri::Window<R> {
    fn blank(&self) -> tauri::Result<Url> {
        let webview = self
            .app_handle()
            .get_webview(self.label())
            .ok_or(tauri::Error::WebviewNotFound)?;
        let shown = webview.url()?;
        webview.navigate(Url::parse(BLANK_PAGE).map_err(tauri::Error::InvalidUrl)?)?;
        Ok(shown)
    }
}

fn gone_within(window: &impl Closable, wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    loop {
        if window.gone() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(GONE_POLL);
    }
}

fn destroy_until_gone(window: &impl Closable, label: &str, wait: Duration) -> bool {
    for attempt in 1..=DESTROY_TRIES {
        if let Err(error) = window.destroy() {
            log(format!("Could not close the {label} window: {error}"));
        }
        if gone_within(window, wait) {
            return true;
        }
        log(format!(
            "The {label} window was still open after closing it (try {attempt} of {DESTROY_TRIES})"
        ));
    }
    false
}

/// WebKit on macOS can crash in a display link refresh that reaches a
/// WKWebView torn down while its scrolling tree still holds scroll updates.
/// Hidden first, the view stops refreshing before it goes away.
pub(crate) fn close_after_settling(window: impl Closable, settle: Duration) -> bool {
    close_with(window, settle, GONE_WAIT)
}

fn close_with(window: impl Closable, settle: Duration, wait: Duration) -> bool {
    let label = window.name();
    if !closing().insert(label.clone()) {
        return false;
    }
    if let Err(error) = window.hide() {
        log(format!(
            "Could not hide the {label} window before closing it: {error}"
        ));
    }
    std::thread::spawn(move || {
        std::thread::sleep(settle);
        destroy_until_gone(&window, &label, wait);
        parked().remove(&label);
        closing().remove(&label);
        SETTLED.notify_all();
    });
    true
}

pub(crate) fn park_after_settling(window: impl Parkable, settle: Duration) -> bool {
    let label = window.name();
    if is_parked(&label) || !closing().insert(label.clone()) {
        return false;
    }
    if let Err(error) = window.hide() {
        log(format!(
            "Could not hide the {label} window before keeping it for later: {error}"
        ));
    }
    std::thread::spawn(move || {
        std::thread::sleep(settle);
        match window.blank() {
            Ok(shown) => {
                parked().insert(label.clone(), shown);
            }
            Err(error) => {
                log(format!(
                    "Could not empty the {label} window to keep it for later, so it closes: {error}"
                ));
                destroy_until_gone(&window, &label, GONE_WAIT);
            }
        }
        closing().remove(&label);
        SETTLED.notify_all();
    });
    true
}

pub(crate) fn wait_settled(label: &str, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    let mut set = closing();
    while set.contains(label) {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return false;
        }
        set = SETTLED
            .wait_timeout(set, left)
            .unwrap_or_else(PoisonError::into_inner)
            .0;
    }
    true
}

pub(crate) fn close_requested<R: Runtime>(window: &tauri::Window<R>) {
    let label = window.label().to_owned();
    let Some((kind, owner)) = ChildWindow::of(&label) else {
        return;
    };
    let owner_open = window.app_handle().get_window(owner).is_some();
    let started = match ending(kind, owner_open) {
        Ending::Park => park_after_settling(window.clone(), CLOSE_SETTLE),
        Ending::Destroy => close_after_settling(window.clone(), CLOSE_SETTLE),
    };
    if !started {
        return;
    }
    if let Err(error) = window.emit_to(owner, CLOSING_EVENT, &label) {
        log(format!(
            "Could not tell the {owner} window that its {label} window closes: {error}"
        ));
    }
}

#[tauri::command]
pub(crate) async fn child_window_settle<R: Runtime>(
    app: AppHandle<R>,
    label: String,
) -> Result<ChildState, String> {
    if ChildWindow::of(&label).is_none() {
        return Err(format!("{label} is not a child window"));
    }
    let waited = label.clone();
    let settled = tauri::async_runtime::spawn_blocking(move || wait_settled(&waited, SETTLE_WAIT))
        .await
        .map_err(|error| error.to_string())?;
    if !settled {
        return Err(format!("the {label} window is still closing"));
    }
    Ok(state_of(
        app.get_window(&label).is_some(),
        is_parked(&label),
    ))
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
pub(crate) struct Placement {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

pub(crate) fn usable_placement(placement: Placement) -> bool {
    let Placement {
        x,
        y,
        width,
        height,
    } = placement;
    [x, y, width, height].iter().all(|value| value.is_finite())
        && (320.0..=8192.0).contains(&width)
        && (240.0..=8192.0).contains(&height)
        && x.abs() <= 65_536.0
        && y.abs() <= 65_536.0
}

#[tauri::command]
pub(crate) fn preview_window_reopen<R: Runtime>(
    window: tauri::Window<R>,
    query: String,
    title: String,
    placement: Option<Placement>,
) -> Result<bool, String> {
    let owner = window.label();
    if !is_project_window(owner) {
        return Err(format!("{owner} is not a project window"));
    }
    let label = ChildWindow::Preview.label(owner);
    if is_closing(&label) {
        return Ok(false);
    }
    let Some(shown) = parked().remove(&label) else {
        return Ok(false);
    };
    let app = window.app_handle();
    let (Some(preview), Some(webview)) = (app.get_window(&label), app.get_webview(&label)) else {
        return Ok(false);
    };
    let url = match reopen_url(&shown, &query, owner) {
        Ok(url) => url,
        Err(error) => {
            parked().insert(label, shown);
            return Err(error);
        }
    };
    if let Err(error) = webview.navigate(url) {
        parked().insert(label, shown);
        return Err(error.to_string());
    }
    let _ = preview.set_title(&title);
    if let Some(placement) = placement.filter(|placement| usable_placement(*placement)) {
        let _ = preview.set_size(tauri::LogicalSize::new(placement.width, placement.height));
        let _ = preview.set_position(tauri::LogicalPosition::new(placement.x, placement.y));
    }
    preview.show().map_err(|error| error.to_string())?;
    preview.set_focus().map_err(|error| error.to_string())?;
    Ok(true)
}

pub(crate) fn closes_after_settling(label: &str) -> bool {
    ChildWindow::of(label).is_some()
}

pub(crate) fn close_children<R: Runtime>(app: &AppHandle<R>, owner: &str) {
    for kind in ChildWindow::ALL {
        if let Some(window) = app.get_window(&kind.label(owner)) {
            close_after_settling(window, CLOSE_SETTLE);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_main_window_keeps_the_plain_labels() {
        assert_eq!(ChildWindow::Preview.label("main"), "preview");
        assert_eq!(ChildWindow::Presentation.label("main"), "presentation");
        assert_eq!(ChildWindow::Presenter.label("main"), "presenter");
    }

    #[test]
    fn another_project_window_gets_labels_with_its_own_name() {
        assert_eq!(ChildWindow::Preview.label("project-2"), "preview-project-2");
        assert_eq!(
            ChildWindow::Presentation.label("project-12"),
            "presentation-project-12"
        );
        assert_eq!(
            ChildWindow::Presenter.label("project-3"),
            "presenter-project-3"
        );
    }

    #[test]
    fn a_child_label_names_its_kind_and_owner() {
        for owner in ["main", "project-2", "project-40"] {
            for kind in ChildWindow::ALL {
                assert_eq!(
                    ChildWindow::of(&kind.label(owner)),
                    Some((kind, owner)),
                    "{kind:?} of {owner}"
                );
            }
        }
    }

    #[test]
    fn labels_that_are_not_a_project_windows_child_have_no_owner() {
        for label in [
            "main",
            "project-2",
            "update",
            "quick-capture",
            "preview-main",
            "preview-",
            "preview-project-",
            "preview-project-x",
            "preview-project-2b",
            "previewproject-2",
            "presentation-preview",
            "presenter-update",
            "Preview",
            "admin-console-1",
            "",
        ] {
            assert_eq!(ChildWindow::of(label), None, "{label}");
        }
    }

    type Steps = std::sync::Arc<Mutex<Vec<(&'static str, Instant)>>>;

    struct Recorded {
        label: &'static str,
        steps: Steps,
        lingers: usize,
        blank_fails: bool,
    }

    impl Recorded {
        fn new(label: &'static str, steps: &Steps, lingers: usize) -> Self {
            Self {
                label,
                steps: steps.clone(),
                lingers,
                blank_fails: false,
            }
        }

        fn count(&self, step: &str) -> usize {
            self.steps
                .lock()
                .unwrap()
                .iter()
                .filter(|(name, _)| *name == step)
                .count()
        }

        fn push(&self, step: &'static str) {
            self.steps.lock().unwrap().push((step, Instant::now()));
        }
    }

    impl Closable for Recorded {
        fn name(&self) -> String {
            self.label.to_owned()
        }

        fn hide(&self) -> tauri::Result<()> {
            self.push("hide");
            Ok(())
        }

        fn destroy(&self) -> tauri::Result<()> {
            self.push("destroy");
            Ok(())
        }

        fn gone(&self) -> bool {
            self.count("destroy") > self.lingers
        }
    }

    impl Parkable for Recorded {
        fn blank(&self) -> tauri::Result<Url> {
            self.push("blank");
            if self.blank_fails {
                return Err(tauri::Error::WebviewNotFound);
            }
            Ok(
                Url::parse("http://localhost:1420/index.html?view=preview&project=p&owner=main")
                    .unwrap(),
            )
        }
    }

    fn names(steps: &Steps) -> Vec<&'static str> {
        steps
            .lock()
            .unwrap()
            .iter()
            .map(|(name, _)| *name)
            .collect()
    }

    #[test]
    fn a_child_window_hides_at_once_and_is_destroyed_only_after_it_settles() {
        let steps = Steps::default();
        let settle = Duration::from_millis(150);
        let asked = Instant::now();
        assert!(close_after_settling(
            Recorded::new("preview-project-9", &steps, 0),
            settle
        ));
        assert!(
            !close_after_settling(Recorded::new("preview-project-9", &steps, 0), settle),
            "a second close while the first settles does nothing"
        );
        assert_eq!(names(&steps), ["hide"]);
        assert!(is_closing("preview-project-9"));
        assert!(wait_settled("preview-project-9", Duration::from_secs(5)));
        assert_eq!(names(&steps), ["hide", "destroy"]);
        assert!(steps.lock().unwrap()[1].1.duration_since(asked) >= settle);
        assert!(!is_closing("preview-project-9"));
        assert!(close_after_settling(
            Recorded::new("preview-project-9", &Steps::default(), 0),
            Duration::ZERO
        ));
        assert!(wait_settled("preview-project-9", Duration::from_secs(5)));
    }

    #[test]
    fn the_label_stays_taken_until_the_window_is_really_gone() {
        let steps = Steps::default();
        assert!(close_with(
            Recorded::new("preview-project-11", &steps, 1),
            Duration::from_millis(20),
            Duration::from_millis(60),
        ));
        assert!(
            !wait_settled("preview-project-11", Duration::from_millis(40)),
            "nothing may reopen the label while the first destroy has not taken"
        );
        assert!(wait_settled("preview-project-11", Duration::from_secs(5)));
        assert_eq!(names(&steps), ["hide", "destroy", "destroy"]);
    }

    #[test]
    fn a_window_that_never_goes_is_tried_a_few_times_and_then_released() {
        let steps = Steps::default();
        assert!(close_with(
            Recorded::new("preview-project-12", &steps, usize::MAX),
            Duration::ZERO,
            Duration::from_millis(20),
        ));
        assert!(wait_settled("preview-project-12", Duration::from_secs(5)));
        assert_eq!(names(&steps).len(), 1 + DESTROY_TRIES);
    }

    #[test]
    fn a_reopen_waits_for_the_close_that_started_first() {
        let steps = Steps::default();
        assert!(close_after_settling(
            Recorded::new("preview-project-13", &steps, 0),
            Duration::from_millis(120),
        ));
        let opened = std::sync::Arc::new(Mutex::new(None::<Instant>));
        let reopen = {
            let opened = opened.clone();
            std::thread::spawn(move || {
                assert!(wait_settled("preview-project-13", Duration::from_secs(5)));
                *opened.lock().unwrap() = Some(Instant::now());
            })
        };
        reopen.join().unwrap();
        let destroyed = steps.lock().unwrap()[1].1;
        let opened = opened.lock().unwrap().expect("the reopen ran");
        assert!(
            opened >= destroyed,
            "the new window opens only after the old one is gone"
        );
    }

    #[test]
    fn waiting_on_a_label_that_is_not_closing_returns_at_once() {
        let asked = Instant::now();
        assert!(wait_settled("preview-project-14", Duration::from_secs(5)));
        assert!(asked.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn every_child_window_closes_this_way_and_project_windows_do_not() {
        for label in [
            "preview",
            "preview-project-2",
            "presentation",
            "presenter-project-3",
        ] {
            assert!(closes_after_settling(label), "{label}");
        }
        for label in ["main", "project-2", "update", "quick-capture"] {
            assert!(!closes_after_settling(label), "{label}");
        }
    }

    #[test]
    fn a_preview_closed_by_its_user_is_kept_and_everything_else_is_destroyed() {
        assert_eq!(ending(ChildWindow::Preview, true), Ending::Park);
        assert_eq!(ending(ChildWindow::Preview, false), Ending::Destroy);
        for kind in [ChildWindow::Presentation, ChildWindow::Presenter] {
            assert_eq!(ending(kind, true), Ending::Destroy, "{kind:?}");
            assert_eq!(ending(kind, false), Ending::Destroy, "{kind:?}");
        }
    }

    #[test]
    fn the_settled_state_tells_a_kept_window_from_an_open_one() {
        assert_eq!(state_of(false, false), ChildState::Closed);
        assert_eq!(state_of(false, true), ChildState::Closed);
        assert_eq!(state_of(true, true), ChildState::Parked);
        assert_eq!(state_of(true, false), ChildState::Open);
        assert_eq!(serde_json::to_value(ChildState::Parked).unwrap(), "parked");
    }

    #[test]
    fn a_closed_preview_hides_at_once_and_empties_its_page_once_it_settles() {
        let steps = Steps::default();
        let label = "preview-project-21";
        assert!(park_after_settling(
            Recorded::new(label, &steps, 0),
            Duration::from_millis(80)
        ));
        assert_eq!(names(&steps), ["hide"]);
        assert!(is_closing(label), "a reopen waits until the page is empty");
        assert!(!is_parked(label));
        assert!(wait_settled(label, Duration::from_secs(5)));
        assert_eq!(names(&steps), ["hide", "blank"]);
        assert!(is_parked(label));
        assert!(
            !park_after_settling(Recorded::new(label, &steps, 0), Duration::ZERO),
            "closing a kept window again does nothing"
        );
        assert_eq!(names(&steps), ["hide", "blank"]);
        assert!(close_after_settling(
            Recorded::new(label, &steps, 0),
            Duration::ZERO
        ));
        assert!(wait_settled(label, Duration::from_secs(5)));
        assert!(
            !is_parked(label),
            "a kept window its owner closes is gone for good"
        );
    }

    #[test]
    fn a_preview_whose_page_cannot_be_emptied_is_destroyed_instead() {
        let steps = Steps::default();
        let label = "preview-project-22";
        let mut window = Recorded::new(label, &steps, 0);
        window.blank_fails = true;
        assert!(park_after_settling(window, Duration::ZERO));
        assert!(wait_settled(label, Duration::from_secs(5)));
        assert_eq!(names(&steps), ["hide", "blank", "destroy"]);
        assert!(!is_parked(label));
    }

    #[test]
    fn five_detach_cycles_leave_one_kept_window() {
        let steps = Steps::default();
        let label = "preview-project-23";
        for _ in 0..5 {
            assert!(park_after_settling(
                Recorded::new(label, &steps, 0),
                Duration::ZERO
            ));
            assert!(wait_settled(label, Duration::from_secs(5)));
            assert!(
                parked().remove(label).is_some(),
                "the next detach takes the kept window"
            );
        }
        assert_eq!(
            steps
                .lock()
                .unwrap()
                .iter()
                .filter(|(name, _)| *name == "destroy")
                .count(),
            0
        );
        assert_eq!(names(&steps).len(), 10);
    }

    #[test]
    fn a_kept_preview_reopens_on_its_own_origin_with_the_new_preview_address() {
        let dev =
            Url::parse("http://localhost:1420/index.html?view=preview&project=old&owner=main#x")
                .unwrap();
        let reopened = reopen_url(
            &dev,
            "view=preview&project=p2&owner=main&state=%7B%7D",
            "main",
        )
        .unwrap();
        assert_eq!(
            reopened.as_str(),
            "http://localhost:1420/index.html?view=preview&project=p2&owner=main&state=%7B%7D"
        );
        let packaged =
            Url::parse("tauri://localhost/index.html?view=preview&project=old&owner=project-2")
                .unwrap();
        assert_eq!(
            reopen_url(
                &packaged,
                "view=preview&project=p&owner=project-2",
                "project-2"
            )
            .unwrap()
            .as_str(),
            "tauri://localhost/index.html?view=preview&project=p&owner=project-2"
        );
    }

    #[test]
    fn a_reopen_address_must_be_this_windows_preview_and_nothing_else() {
        let shown =
            Url::parse("http://localhost:1420/index.html?view=preview&project=p&owner=main")
                .unwrap();
        for query in [
            "",
            "view=editor&project=p&owner=main",
            "view=preview&project=p&owner=project-2",
            "view=preview&project=&owner=main",
            "view=preview&owner=main",
            "project=p&owner=main",
            "view=preview&project=p",
            "view=preview&project=p&owner=main&script=x",
            "view=preview&view=preview&project=p&owner=main",
        ] {
            assert!(reopen_url(&shown, query, "main").is_err(), "{query}");
        }
        let long = format!(
            "view=preview&project=p&owner=main&state={}",
            "a".repeat(REOPEN_QUERY_LIMIT)
        );
        assert!(reopen_url(&shown, &long, "main").is_err());
    }

    #[test]
    fn a_kept_preview_moves_only_to_a_placement_that_fits_a_screen() {
        let placed = |x: f64, y: f64, width: f64, height: f64| Placement {
            x,
            y,
            width,
            height,
        };
        assert!(usable_placement(placed(120.0, 80.0, 720.0, 960.0)));
        assert!(usable_placement(placed(-1400.0, 0.0, 320.0, 240.0)));
        for wrong in [
            placed(0.0, 0.0, 200.0, 960.0),
            placed(0.0, 0.0, 720.0, 100.0),
            placed(0.0, 0.0, 9000.0, 960.0),
            placed(70_000.0, 0.0, 720.0, 960.0),
            placed(f64::NAN, 0.0, 720.0, 960.0),
            placed(0.0, f64::INFINITY, 720.0, 960.0),
        ] {
            assert!(!usable_placement(wrong), "{wrong:?}");
        }
    }
}
