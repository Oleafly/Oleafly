#[cfg(target_os = "linux")]
mod linux_gtk;
#[cfg(target_os = "macos")]
pub(crate) mod macos_wk;
#[cfg(any(target_os = "macos", test))]
mod watchdog;

#[cfg(target_os = "linux")]
pub(crate) use linux_gtk::plugin;
#[cfg(target_os = "macos")]
pub(crate) use macos_wk::{on_web_content_process_terminate, plugin};

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use std::time::{Duration, Instant};

#[cfg(any(target_os = "linux", target_os = "macos", test))]
const RELOAD_WINDOW: Duration = Duration::from_secs(60);

#[cfg(any(target_os = "linux", target_os = "macos", test))]
const MAX_RELOADS: usize = 3;

#[cfg(any(target_os = "macos", test))]
const WATCHDOG_KILL_WINDOW: Duration = Duration::from_secs(600);

#[cfg(any(target_os = "macos", test))]
pub(crate) const MAX_WATCHDOG_KILLS: usize = 2;

const CRASH_LOOP_WINDOW: Duration = Duration::from_secs(120);

#[cfg(any(target_os = "linux", target_os = "macos", test))]
#[derive(Default)]
struct ReloadBudget(Vec<Instant>);

#[cfg(any(target_os = "linux", target_os = "macos", test))]
impl ReloadBudget {
    fn spend(&mut self, now: Instant) -> bool {
        self.0
            .retain(|at| now.saturating_duration_since(*at) < RELOAD_WINDOW);
        if self.0.len() >= MAX_RELOADS {
            return false;
        }
        self.0.push(now);
        true
    }
}

#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum KillPlan {
    Restore,
    Library,
    GiveUp,
}

#[cfg(any(target_os = "macos", test))]
#[derive(Default)]
pub(crate) struct KillBudget(Vec<Instant>);

#[cfg(any(target_os = "macos", test))]
impl KillBudget {
    fn recent(&mut self, now: Instant) -> usize {
        self.0
            .retain(|at| now.saturating_duration_since(*at) < WATCHDOG_KILL_WINDOW);
        self.0.len()
    }

    pub(crate) fn has_room(&mut self, now: Instant) -> bool {
        self.recent(now) < MAX_WATCHDOG_KILLS
    }

    pub(crate) fn spend(&mut self, now: Instant) -> KillPlan {
        let recent = self.recent(now);
        if recent >= MAX_WATCHDOG_KILLS {
            return KillPlan::GiveUp;
        }
        self.0.push(now);
        if recent == 0 {
            KillPlan::Restore
        } else {
            KillPlan::Library
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CrashPlan {
    Reopen,
    Library,
}

#[derive(Default)]
struct CrashHistory(Option<Instant>);

impl CrashHistory {
    fn plan(&mut self, now: Instant) -> CrashPlan {
        let looping = self
            .0
            .is_some_and(|last| now.saturating_duration_since(last) < CRASH_LOOP_WINDOW);
        self.0 = Some(now);
        if looping {
            CrashPlan::Library
        } else {
            CrashPlan::Reopen
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowLocation {
    pub project_id: String,
    pub path: Option<String>,
    #[serde(default)]
    pub open_tabs: Vec<String>,
    #[serde(default)]
    pub line: Option<u32>,
}

#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReloadReason {
    Unresponsive,
    UnresponsiveAgain,
    Crashed,
    CrashedAgain,
    Reloaded,
    ReloadedAgain,
}

#[cfg_attr(
    not(any(target_os = "linux", target_os = "macos", test)),
    allow(dead_code)
)]
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReloadRestore {
    pub reason: ReloadReason,
    pub location: Option<WindowLocation>,
}

#[derive(Default)]
pub struct RestoreAfterReload {
    noted: Mutex<HashMap<String, WindowLocation>>,
    armed: Mutex<HashMap<String, ReloadRestore>>,
    histories: Mutex<HashMap<String, CrashHistory>>,
}

impl RestoreAfterReload {
    fn note(&self, label: &str, location: Option<WindowLocation>) {
        let mut noted = self.noted.lock().unwrap_or_else(PoisonError::into_inner);
        match location {
            Some(location) => noted.insert(label.to_owned(), location),
            None => noted.remove(label),
        };
    }

    fn noted(&self, label: &str) -> Option<WindowLocation> {
        self.noted
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(label)
            .cloned()
    }

    #[cfg(any(target_os = "macos", test))]
    fn arm(&self, label: &str, plan: KillPlan) {
        let restore = match plan {
            KillPlan::Restore => ReloadRestore {
                reason: ReloadReason::Unresponsive,
                location: self.noted(label),
            },
            KillPlan::Library => ReloadRestore {
                reason: ReloadReason::UnresponsiveAgain,
                location: None,
            },
            KillPlan::GiveUp => return,
        };
        self.armed
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(label.to_owned(), restore);
    }

    fn plan(&self, label: &str, now: Instant) -> CrashPlan {
        self.histories
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(label.to_owned())
            .or_default()
            .plan(now)
    }

    fn arm_unless_armed(
        &self,
        label: &str,
        now: Instant,
        reasons: (ReloadReason, ReloadReason),
    ) -> Option<CrashPlan> {
        let mut armed = self.armed.lock().unwrap_or_else(PoisonError::into_inner);
        if armed.contains_key(label) {
            return None;
        }
        let location = self.noted(label)?;
        let plan = self.plan(label, now);
        let reason = match plan {
            CrashPlan::Reopen => reasons.0,
            CrashPlan::Library => reasons.1,
        };
        armed.insert(
            label.to_owned(),
            ReloadRestore {
                reason,
                location: Some(location),
            },
        );
        Some(plan)
    }

    #[cfg(any(target_os = "linux", target_os = "macos", test))]
    pub(crate) fn arm_after_crash(&self, label: &str, now: Instant) -> Option<CrashPlan> {
        self.arm_unless_armed(
            label,
            now,
            (ReloadReason::Crashed, ReloadReason::CrashedAgain),
        )
    }

    fn arm_after_reload(&self, label: &str, now: Instant) -> Option<CrashPlan> {
        self.arm_unless_armed(
            label,
            now,
            (ReloadReason::Reloaded, ReloadReason::ReloadedAgain),
        )
    }

    pub(crate) fn forget(&self, label: &str) {
        self.noted
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(label);
        self.armed
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(label);
        self.histories
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(label);
    }

    fn take(&self, label: &str) -> Option<ReloadRestore> {
        self.armed
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(label)
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", test))]
fn ended_line(label: &str, cause: &str, reloaded: bool, plan: Option<CrashPlan>) -> String {
    if !reloaded {
        return format!("webview: the {label} web content process {cause} again; not reloading");
    }
    let reopen = match plan {
        Some(CrashPlan::Reopen) => " and reopening the project".to_owned(),
        Some(CrashPlan::Library) => format!(
            " into the library, since it also ended less than {} s ago",
            CRASH_LOOP_WINDOW.as_secs()
        ),
        None => String::new(),
    };
    format!("webview: the {label} web content process {cause}; reloading the page{reopen}")
}

fn reloaded_line(label: &str, plan: CrashPlan) -> String {
    match plan {
        CrashPlan::Reopen => format!("webview: the {label} window reloaded; reopening the project"),
        CrashPlan::Library => format!(
            "webview: the {label} window reloaded again within {} s; opening the library",
            CRASH_LOOP_WINDOW.as_secs()
        ),
    }
}

fn report(log: fn(&str, serde_json::Value, serde_json::Value), line: String) {
    eprintln!("{line}");
    tauri::async_runtime::spawn_blocking(move || {
        log(&line, serde_json::Value::Null, serde_json::Value::Null);
    });
}

pub(crate) fn on_page_load<R: tauri::Runtime>(
    webview: &tauri::Webview<R>,
    payload: &tauri::webview::PageLoadPayload<'_>,
) {
    use tauri::Manager;
    if payload.event() != tauri::webview::PageLoadEvent::Started {
        return;
    }
    let Some(restore) = webview.try_state::<RestoreAfterReload>() else {
        return;
    };
    let label = webview.label();
    if let Some(plan) = restore.arm_after_reload(label, Instant::now()) {
        report(crate::logsafe::info, reloaded_line(label, plan));
    }
}

#[tauri::command]
pub fn web_process_note_location(
    webview: tauri::Webview,
    state: tauri::State<'_, RestoreAfterReload>,
    location: Option<WindowLocation>,
) {
    state.note(webview.label(), location);
}

#[tauri::command]
pub fn web_process_take_restore(
    webview: tauri::Webview,
    state: tauri::State<'_, RestoreAfterReload>,
) -> Option<ReloadRestore> {
    state.take(webview.label())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reloads_a_few_times_a_minute_and_then_stops() {
        let start = Instant::now();
        let mut budget = ReloadBudget::default();
        assert!(budget.spend(start));
        assert!(budget.spend(start + Duration::from_secs(5)));
        assert!(budget.spend(start + Duration::from_secs(10)));
        assert!(!budget.spend(start + Duration::from_secs(20)));
        assert!(!budget.spend(start + Duration::from_secs(59)));
    }

    #[test]
    fn the_budget_refills_as_old_reloads_age_out() {
        let start = Instant::now();
        let mut budget = ReloadBudget::default();
        for second in [0, 1, 2] {
            assert!(budget.spend(start + Duration::from_secs(second)));
        }
        assert!(!budget.spend(start + Duration::from_secs(30)));
        for second in [61, 62, 63] {
            assert!(budget.spend(start + Duration::from_secs(second)));
        }
        assert!(!budget.spend(start + Duration::from_secs(64)));
    }

    #[test]
    fn watchdog_kills_give_up_on_a_page_that_hangs_after_every_reload() {
        let start = Instant::now();
        let mut kills = KillBudget::default();
        assert_eq!(kills.spend(start), KillPlan::Restore);
        assert_eq!(
            kills.spend(start + Duration::from_secs(42)),
            KillPlan::Library
        );
        assert!(!kills.has_room(start + Duration::from_secs(84)));
        assert_eq!(
            kills.spend(start + Duration::from_secs(84)),
            KillPlan::GiveUp
        );
    }

    #[test]
    fn the_kill_budget_refills_after_ten_minutes() {
        let start = Instant::now();
        let mut kills = KillBudget::default();
        assert!(kills.has_room(start));
        assert!(kills.has_room(start));
        assert_eq!(kills.spend(start), KillPlan::Restore);
        assert_eq!(
            kills.spend(start + Duration::from_secs(300)),
            KillPlan::Library
        );
        assert!(!kills.has_room(start + Duration::from_secs(599)));
        assert_eq!(
            kills.spend(start + Duration::from_secs(601)),
            KillPlan::Library
        );
        assert_eq!(
            kills.spend(start + Duration::from_secs(1_202)),
            KillPlan::Restore
        );
    }

    fn location(project: &str, path: Option<&str>) -> WindowLocation {
        WindowLocation {
            project_id: project.to_owned(),
            path: path.map(str::to_owned),
            open_tabs: Vec::new(),
            line: None,
        }
    }

    fn reopen(location: WindowLocation) -> ReloadRestore {
        ReloadRestore {
            reason: ReloadReason::Unresponsive,
            location: Some(location),
        }
    }

    #[test]
    fn restores_only_after_the_watchdog_arms_it_and_only_once() {
        let restore = RestoreAfterReload::default();
        restore.note("main", Some(location("p1", Some("main.tex"))));
        assert_eq!(restore.take("main"), None);
        restore.arm("main", KillPlan::Restore);
        assert_eq!(
            restore.take("main"),
            Some(reopen(location("p1", Some("main.tex"))))
        );
        assert_eq!(restore.take("main"), None);
    }

    #[test]
    fn restores_the_latest_location_of_the_window_that_was_reloaded() {
        let restore = RestoreAfterReload::default();
        restore.note("main", Some(location("p1", None)));
        let tabs = WindowLocation {
            open_tabs: vec!["main.tex".into(), "chapters/intro.tex".into()],
            ..location("p2", Some("chapters/intro.tex"))
        };
        restore.note("main", Some(tabs.clone()));
        restore.note("preview", Some(location("p3", None)));
        restore.arm("main", KillPlan::Restore);
        assert_eq!(restore.take("preview"), None);
        assert_eq!(restore.take("main"), Some(reopen(tabs)));
    }

    #[test]
    fn a_closed_project_still_explains_the_reload() {
        let restore = RestoreAfterReload::default();
        restore.note("main", Some(location("p1", Some("main.tex"))));
        restore.note("main", None);
        restore.arm("main", KillPlan::Restore);
        assert_eq!(
            restore.take("main"),
            Some(ReloadRestore {
                reason: ReloadReason::Unresponsive,
                location: None,
            })
        );
    }

    #[test]
    fn a_second_kill_reloads_into_the_library_without_reopening_the_work() {
        let restore = RestoreAfterReload::default();
        restore.note("main", Some(location("p1", Some("figure.pdf"))));
        restore.arm("main", KillPlan::Library);
        assert_eq!(
            restore.take("main"),
            Some(ReloadRestore {
                reason: ReloadReason::UnresponsiveAgain,
                location: None,
            })
        );
        restore.arm("main", KillPlan::GiveUp);
        assert_eq!(restore.take("main"), None);
    }

    #[test]
    fn locations_noted_before_open_tabs_existed_still_parse() {
        let parsed: WindowLocation =
            serde_json::from_str(r#"{"projectId":"p1","path":null}"#).unwrap();
        assert_eq!(parsed, location("p1", None));
        let reason = serde_json::to_value(reopen(location("p1", None))).unwrap();
        assert_eq!(reason["reason"], "unresponsive");
        assert_eq!(reason["location"]["openTabs"], serde_json::json!([]));
    }

    #[test]
    fn a_crash_reopens_the_project_and_only_a_crash_loop_opens_the_library() {
        let start = Instant::now();
        let restore = RestoreAfterReload::default();
        restore.note("main", Some(location("p1", Some("main.typ"))));
        let crash = |restore: &RestoreAfterReload, seconds: u64| {
            let plan = restore.arm_after_crash("main", start + Duration::from_secs(seconds));
            (plan, restore.take("main"))
        };
        let reason = |reason| {
            Some(ReloadRestore {
                reason,
                location: Some(location("p1", Some("main.typ"))),
            })
        };
        assert_eq!(
            crash(&restore, 0),
            (Some(CrashPlan::Reopen), reason(ReloadReason::Crashed))
        );
        assert_eq!(
            crash(&restore, 600),
            (Some(CrashPlan::Reopen), reason(ReloadReason::Crashed))
        );
        assert_eq!(
            crash(&restore, 650),
            (Some(CrashPlan::Library), reason(ReloadReason::CrashedAgain))
        );
        assert_eq!(
            crash(&restore, 900),
            (Some(CrashPlan::Reopen), reason(ReloadReason::Crashed))
        );
    }

    #[test]
    fn a_reload_reopens_the_project_and_counts_toward_the_loop() {
        let start = Instant::now();
        let restore = RestoreAfterReload::default();
        assert_eq!(restore.arm_after_reload("main", start), None);
        assert_eq!(restore.take("main"), None);

        restore.note("main", Some(location("p1", None)));
        assert_eq!(
            restore.arm_after_reload("main", start),
            Some(CrashPlan::Reopen)
        );
        assert_eq!(
            restore.take("main").map(|restore| restore.reason),
            Some(ReloadReason::Reloaded)
        );
        assert_eq!(
            restore.arm_after_crash("main", start + Duration::from_secs(30)),
            Some(CrashPlan::Library)
        );
        assert_eq!(
            restore.take("main").map(|restore| restore.reason),
            Some(ReloadReason::CrashedAgain)
        );
        assert_eq!(
            restore.arm_after_reload("main", start + Duration::from_secs(60)),
            Some(CrashPlan::Library)
        );
        assert_eq!(
            restore.take("main").map(|restore| restore.reason),
            Some(ReloadReason::ReloadedAgain)
        );
    }

    #[test]
    fn a_crash_or_kill_already_explains_the_reload_that_follows_it() {
        let now = Instant::now();
        let restore = RestoreAfterReload::default();
        restore.note("main", Some(location("p1", None)));
        restore.arm("main", KillPlan::Restore);
        assert_eq!(restore.arm_after_crash("main", now), None);
        assert_eq!(restore.arm_after_reload("main", now), None);
        assert_eq!(restore.take("main"), Some(reopen(location("p1", None))));

        assert_eq!(
            restore.arm_after_crash("main", now),
            Some(CrashPlan::Reopen)
        );
        assert_eq!(restore.arm_after_reload("main", now), None);
        assert_eq!(
            restore.take("main").map(|restore| restore.reason),
            Some(ReloadReason::Crashed)
        );
    }

    #[test]
    fn a_window_without_a_project_or_one_that_closed_restores_nothing() {
        let now = Instant::now();
        let restore = RestoreAfterReload::default();
        assert_eq!(restore.arm_after_crash("main", now), None);
        assert_eq!(restore.take("main"), None);

        restore.note("main", Some(location("p1", None)));
        assert_eq!(
            restore.arm_after_crash("main", now),
            Some(CrashPlan::Reopen)
        );
        restore.forget("main");
        assert_eq!(restore.take("main"), None);
        assert_eq!(restore.arm_after_reload("main", now), None);
        restore.note("main", Some(location("p2", None)));
        assert_eq!(
            restore.arm_after_reload("main", now),
            Some(CrashPlan::Reopen)
        );
    }

    #[test]
    fn the_crash_line_says_what_the_window_does_next() {
        assert_eq!(
            ended_line("main", "ended", true, Some(CrashPlan::Reopen)),
            "webview: the main web content process ended; reloading the page and reopening the project"
        );
        assert_eq!(
            ended_line("main", "crashed", true, Some(CrashPlan::Library)),
            "webview: the main web content process crashed; reloading the page into the library, since it also ended less than 120 s ago"
        );
        assert_eq!(
            ended_line("main", "ended", true, None),
            "webview: the main web content process ended; reloading the page"
        );
        assert_eq!(
            ended_line("main", "ended", false, None),
            "webview: the main web content process ended again; not reloading"
        );
        assert_eq!(
            reloaded_line("main", CrashPlan::Reopen),
            "webview: the main window reloaded; reopening the project"
        );
        assert_eq!(
            reloaded_line("main", CrashPlan::Library),
            "webview: the main window reloaded again within 120 s; opening the library"
        );
        let reason = serde_json::to_value(ReloadReason::CrashedAgain).unwrap();
        assert_eq!(reason, "crashed_again");
        let reason = serde_json::to_value(ReloadReason::ReloadedAgain).unwrap();
        assert_eq!(reason, "reloaded_again");
    }
}
