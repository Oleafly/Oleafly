#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, Webview, Window, WindowEvent};

use crate::open_request::PendingOpen;
use crate::window_placement::Placement;

pub(crate) const MAIN_WINDOW: &str = "main";
const EXTRA_PREFIX: &str = "project-";
const FIRST_EXTRA: u64 = 2;
const SESSION_FILE: &str = "windows.json";
const SESSION_VERSION: u32 = 1;
const SAVE_DELAY: Duration = Duration::from_millis(750);
pub(crate) const LEAD_EVENT: &str = "window:lead";
pub(crate) const OPEN_FILE_EVENT: &str = "window:open-file";
pub(crate) const CLOSED_EVENT: &str = "window:closed";

pub(crate) fn is_project_window(label: &str) -> bool {
    label == MAIN_WINDOW
        || label
            .strip_prefix(EXTRA_PREFIX)
            .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|byte| byte.is_ascii_digit()))
}

pub(crate) fn project_window_label<R: Runtime>(webview: &Webview<R>) -> Option<String> {
    crate::caller::own_window_label(webview).filter(|label| is_project_window(label))
}

pub(crate) fn is_project_webview<R: Runtime>(webview: &Webview<R>) -> bool {
    project_window_label(webview).is_some()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Launch {
    #[serde(rename_all = "camelCase")]
    Project {
        project_id: String,
    },
    Request {
        request: PendingOpen,
    },
}

impl Launch {
    fn project(&self) -> Option<&str> {
        match self {
            Self::Project { project_id } => Some(project_id),
            Self::Request { .. } => None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Entry {
    project: Option<String>,
    pending: Option<String>,
    launch: Option<Launch>,
    focused_at: u64,
    placement: Option<Placement>,
}

impl Entry {
    fn holds(&self, project_id: &str) -> bool {
        self.project.as_deref() == Some(project_id)
            || self.pending.as_deref() == Some(project_id)
            || self.launch.as_ref().and_then(Launch::project) == Some(project_id)
    }

    fn idle(&self) -> bool {
        self.project.is_none() && self.pending.is_none() && self.launch.is_none()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Claim {
    Granted,
    OpenIn(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Route {
    Focus(String),
    Here(String),
    NewWindow,
}

#[derive(Debug, Default)]
pub(crate) struct Registry {
    windows: BTreeMap<String, Entry>,
    clock: u64,
    next_extra: u64,
    lead: Option<String>,
    frozen: bool,
}

impl Registry {
    fn tick(&mut self) -> u64 {
        self.clock += 1;
        self.clock
    }

    pub(crate) fn open(&mut self, label: &str, launch: Option<Launch>) {
        let focused_at = self.tick();
        let entry = self.windows.entry(label.to_owned()).or_default();
        entry.launch = launch;
        entry.focused_at = focused_at;
    }

    pub(crate) fn forget(&mut self, label: &str) -> bool {
        self.windows.remove(label).is_some()
    }

    pub(crate) fn contains(&self, label: &str) -> bool {
        self.windows.contains_key(label)
    }

    pub(crate) fn focus(&mut self, label: &str) {
        let focused_at = self.tick();
        if let Some(entry) = self.windows.get_mut(label) {
            entry.focused_at = focused_at;
        }
    }

    pub(crate) fn owner(&self, project_id: &str) -> Option<&str> {
        self.by_recency()
            .into_iter()
            .find(|(_, entry)| entry.holds(project_id))
            .map(|(label, _)| label)
    }

    pub(crate) fn project_of(&self, label: &str) -> Option<&str> {
        self.windows.get(label)?.project.as_deref()
    }

    pub(crate) fn claim(&mut self, label: &str, project_id: &str) -> Claim {
        if let Some(owner) = self.owner(project_id).filter(|owner| *owner != label) {
            return Claim::OpenIn(owner.to_owned());
        }
        if !self.windows.contains_key(label) {
            self.open(label, None);
        }
        if let Some(entry) = self.windows.get_mut(label) {
            if entry.project.as_deref() != Some(project_id) {
                entry.pending = Some(project_id.to_owned());
            }
        }
        Claim::Granted
    }

    pub(crate) fn settle(&mut self, label: &str, project_id: Option<String>) -> bool {
        let Some(entry) = self.windows.get_mut(label) else {
            return false;
        };
        let changed = entry.project != project_id || entry.pending.is_some();
        entry.project = project_id;
        entry.pending = None;
        changed
    }

    pub(crate) fn take_launch(&mut self, label: &str) -> Option<Launch> {
        self.windows.get_mut(label)?.launch.take()
    }

    fn by_recency(&self) -> Vec<(&str, &Entry)> {
        let mut windows: Vec<_> = self
            .windows
            .iter()
            .map(|(label, entry)| (label.as_str(), entry))
            .collect();
        windows.sort_by(|left, right| {
            right
                .1
                .focused_at
                .cmp(&left.1.focused_at)
                .then_with(|| (left.0 != MAIN_WINDOW).cmp(&(right.0 != MAIN_WINDOW)))
        });
        windows
    }

    pub(crate) fn labels(&self) -> Vec<String> {
        self.by_recency()
            .into_iter()
            .map(|(label, _)| label.to_owned())
            .collect()
    }

    pub(crate) fn current(&self) -> Option<&str> {
        self.by_recency().first().map(|(label, _)| *label)
    }

    pub(crate) fn idle_window(&self, busy: &[String]) -> Option<&str> {
        self.by_recency()
            .into_iter()
            .find(|(label, entry)| entry.idle() && !busy.iter().any(|taken| taken == label))
            .map(|(label, _)| label)
    }

    pub(crate) fn next_label(&mut self) -> String {
        if !self.windows.contains_key(MAIN_WINDOW) {
            return MAIN_WINDOW.to_owned();
        }
        self.next_extra = self.next_extra.max(FIRST_EXTRA);
        loop {
            let label = format!("{EXTRA_PREFIX}{}", self.next_extra);
            self.next_extra += 1;
            if !self.windows.contains_key(&label) {
                return label;
            }
        }
    }

    pub(crate) fn route(&self, project_id: Option<&str>, busy: &[String]) -> Route {
        if let Some(owner) = project_id.and_then(|project_id| self.owner(project_id)) {
            return Route::Focus(owner.to_owned());
        }
        match self.idle_window(busy) {
            Some(label) => Route::Here(label.to_owned()),
            None if self.windows.is_empty() => Route::Here(MAIN_WINDOW.to_owned()),
            None => Route::NewWindow,
        }
    }

    pub(crate) fn lead(&self) -> Option<&str> {
        self.lead.as_deref()
    }

    pub(crate) fn elect_lead(&mut self) -> bool {
        let host_shows_project = self
            .lead
            .as_deref()
            .and_then(|host| self.windows.get(host))
            .map(|entry| entry.project.is_some());
        let keep = match host_shows_project {
            Some(true) => true,
            Some(false) => self.windows.values().all(|entry| entry.project.is_none()),
            None => false,
        };
        if keep {
            return false;
        }
        let recency = self.by_recency();
        let elected = recency
            .iter()
            .find(|(_, entry)| entry.project.is_some())
            .or_else(|| recency.first())
            .map(|(label, _)| (*label).to_owned());
        let changed = elected != self.lead;
        self.lead = elected;
        changed
    }

    pub(crate) fn remember_placement(&mut self, label: &str, placement: Placement) -> bool {
        match self.windows.get_mut(label) {
            Some(entry) if entry.placement != Some(placement) => {
                entry.placement = Some(placement);
                true
            }
            _ => false,
        }
    }

    pub(crate) fn placement_of(&self, label: &str) -> Option<Placement> {
        self.windows.get(label)?.placement
    }

    pub(crate) fn session(&self) -> Session {
        Session {
            version: SESSION_VERSION,
            windows: self
                .by_recency()
                .into_iter()
                .map(|(label, entry)| SessionWindow {
                    main: label == MAIN_WINDOW,
                    project: entry
                        .project
                        .clone()
                        .or_else(|| entry.pending.clone())
                        .or_else(|| {
                            entry
                                .launch
                                .as_ref()
                                .and_then(Launch::project)
                                .map(str::to_owned)
                        }),
                    placement: entry.placement,
                })
                .collect(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionWindow {
    #[serde(default)]
    pub(crate) main: bool,
    #[serde(default)]
    pub(crate) project: Option<String>,
    #[serde(default)]
    pub(crate) placement: Option<Placement>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Session {
    pub(crate) version: u32,
    #[serde(default)]
    pub(crate) windows: Vec<SessionWindow>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct RestorePlan {
    pub(crate) main: Option<String>,
    pub(crate) extra: Vec<SessionWindow>,
    pub(crate) focus_main: bool,
}

pub(crate) fn plan_restore(session: &Session) -> RestorePlan {
    let windows: Vec<SessionWindow> = session
        .windows
        .iter()
        .filter(|window| {
            window
                .project
                .as_deref()
                .is_none_or(|project_id| crate::paths::validate_project_id(project_id).is_ok())
        })
        .cloned()
        .collect();
    if session.version != SESSION_VERSION || windows.len() < 2 {
        return RestorePlan::default();
    }
    let main_index = windows.iter().position(|window| window.main).unwrap_or(0);
    let mut seen: Vec<String> = Vec::new();
    let mut keep = |project: &Option<String>| match project {
        Some(project_id) if seen.contains(project_id) => false,
        Some(project_id) => {
            seen.push(project_id.clone());
            true
        }
        None => true,
    };
    let main = windows[main_index].project.clone();
    keep(&main);
    let extra = windows
        .iter()
        .enumerate()
        .filter(|(index, _)| *index != main_index)
        .filter(|(_, window)| keep(&window.project))
        .map(|(_, window)| window.clone())
        .collect();
    RestorePlan {
        main,
        extra,
        focus_main: main_index == 0,
    }
}

static REGISTRY: LazyLock<Mutex<Registry>> = LazyLock::new(|| Mutex::new(Registry::default()));
static SAVE_GENERATION: Mutex<u64> = Mutex::new(0);

pub(crate) fn registry() -> MutexGuard<'static, Registry> {
    REGISTRY.lock().unwrap_or_else(PoisonError::into_inner)
}

fn log(message: String) {
    let _ = crate::project::append_app_log(message);
}

fn session_file() -> Result<PathBuf, String> {
    Ok(crate::paths::oleafly_root()?.join(SESSION_FILE))
}

pub(crate) fn read_session(path: &Path) -> Option<Session> {
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write_session(path: &Path, session: &Session) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(session).map_err(|error| error.to_string())?;
    oleafly_core::atomic::write_atomic(path, &bytes).map_err(|error| error.to_string())
}

fn saves_session() -> bool {
    !cfg!(feature = "e2e-testing") || std::env::var_os("OLEAFLY_E2E_WINDOW_SESSION").is_some()
}

pub(crate) fn save_now() {
    if !saves_session() {
        return;
    }
    let session = {
        let registry = registry();
        if registry.frozen {
            return;
        }
        registry.session()
    };
    if let Err(error) = session_file().and_then(|path| write_session(&path, &session)) {
        log(format!("Could not save the open windows: {error}"));
    }
}

fn save_soon() {
    let generation = {
        let mut generation = SAVE_GENERATION
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        *generation += 1;
        *generation
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SAVE_DELAY).await;
        if *SAVE_GENERATION
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            != generation
        {
            return;
        }
        let _ = tauri::async_runtime::spawn_blocking(save_now).await;
    });
}

pub(crate) fn freeze() {
    let changed = {
        let mut registry = registry();
        let changed = !registry.frozen;
        registry.frozen = true;
        changed
    };
    if changed {
        let session = registry().session();
        if saves_session() {
            if let Err(error) = session_file().and_then(|path| write_session(&path, &session)) {
                log(format!("Could not save the open windows: {error}"));
            }
        }
    }
}

pub(crate) fn thaw() {
    registry().frozen = false;
}

pub(crate) fn run_id() -> &'static str {
    static RUN: LazyLock<String> = LazyLock::new(|| format!("{:016x}", rand::random::<u64>()));
    RUN.as_str()
}

pub(crate) fn owner_of(project_id: &str) -> Option<String> {
    registry().owner(project_id).map(str::to_owned)
}

pub(crate) fn refuse_if_open_elsewhere<R: Runtime>(
    webview: &Webview<R>,
    project_id: &str,
) -> Result<(), String> {
    let caller = project_window_label(webview);
    match owner_of(project_id) {
        Some(owner) if caller.as_deref() != Some(owner.as_str()) => {
            Err(crate::app_error::AppError::new("project.open_in_another_window").into())
        }
        _ => Ok(()),
    }
}

pub(crate) fn project_of(label: &str) -> Option<String> {
    registry().project_of(label).map(str::to_owned)
}

pub(crate) fn labels() -> Vec<String> {
    registry().labels()
}

pub(crate) fn lead() -> Option<String> {
    registry().lead().map(str::to_owned)
}

pub(crate) fn current_label<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let known = labels();
    known
        .into_iter()
        .find(|label| app.get_window(label).is_some())
        .or_else(|| {
            let mut open: Vec<String> = app
                .windows()
                .into_keys()
                .filter(|label| is_project_window(label))
                .collect();
            open.sort_by_key(|label| label != MAIN_WINDOW);
            open.into_iter().next()
        })
}

pub(crate) fn current_window<R: Runtime>(app: &AppHandle<R>) -> Option<Window<R>> {
    current_label(app).and_then(|label| app.get_window(&label))
}

pub(crate) fn open_labels<R: Runtime>(app: &AppHandle<R>) -> Vec<String> {
    let mut open: Vec<String> = labels()
        .into_iter()
        .filter(|label| app.get_window(label).is_some())
        .collect();
    for label in app.windows().into_keys() {
        if is_project_window(&label) && !open.contains(&label) {
            open.push(label);
        }
    }
    open
}

pub(crate) fn reveal<R: Runtime>(window: &Window<R>) {
    #[cfg(target_os = "macos")]
    let _ = window.app_handle().set_dock_visibility(true);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

pub(crate) fn reveal_label<R: Runtime>(app: &AppHandle<R>, label: &str) -> bool {
    match app.get_window(label) {
        Some(window) => {
            reveal(&window);
            true
        }
        None => false,
    }
}

pub(crate) fn reveal_current<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let window = current_window(app)?;
    if crate::quick_capture::take_hidden_launch()
        && std::env::var("OLEAFLY_E2E_WINDOW").is_err()
        && window.label() == MAIN_WINDOW
    {
        crate::window_placement::apply(&window);
    }
    reveal(&window);
    Some(window.label().to_owned())
}

pub(crate) fn emit_to_current<R: Runtime, S: Serialize + Clone>(
    app: &AppHandle<R>,
    event: &str,
    payload: S,
) -> Option<String> {
    let label = current_label(app)?;
    let _ = app.emit_to(label.as_str(), event, payload);
    Some(label)
}

pub(crate) fn emit_to_all<R: Runtime, S: Serialize + Clone>(
    app: &AppHandle<R>,
    event: &str,
    payload: S,
) -> Vec<String> {
    let labels = open_labels(app);
    for label in &labels {
        let _ = app.emit_to(label.as_str(), event, payload.clone());
    }
    labels
}

fn announce_lead<R: Runtime>(app: &AppHandle<R>) {
    let host = lead();
    let _ = app.emit(LEAD_EVENT, host);
}

fn reelect<R: Runtime>(app: &AppHandle<R>) {
    if registry().elect_lead() {
        announce_lead(app);
    }
}

pub(crate) fn register_existing<R: Runtime>(app: &AppHandle<R>, label: &str) {
    thaw();
    {
        let mut registry = registry();
        if !registry.contains(label) {
            registry.open(label, None);
        }
    }
    reelect(app);
}

fn window_config<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
) -> tauri::utils::config::WindowConfig {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .cloned()
        .unwrap_or_default();
    config.label = label.to_owned();
    config.visible = false;
    config.center = false;
    config.focus = true;
    config
}

fn place_new<R: Runtime>(window: &Window<R>, saved: Option<Placement>, from: Option<Window<R>>) {
    if std::env::var("OLEAFLY_E2E_WINDOW").is_ok() {
        return;
    }
    let placed = match saved {
        Some(saved) => Some(crate::window_placement::restore(window, saved)),
        None => from.and_then(|from| crate::window_placement::cascade(window, &from)),
    };
    if placed.is_none() {
        let _ = window.center();
    }
    if let Some(placement) = placed {
        registry().remember_placement(window.label(), placement);
    }
}

pub(crate) fn reserve(launch: Option<Launch>) -> String {
    let mut registry = registry();
    let label = registry.next_label();
    registry.open(&label, launch);
    label
}

pub(crate) fn build_reserved<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    saved: Option<Placement>,
) -> Result<(), String> {
    let from = current_window(app).filter(|window| window.label() != label);
    let built = tauri::webview::WebviewWindowBuilder::from_config(app, &window_config(app, label))
        .and_then(tauri::webview::WebviewWindowBuilder::build);
    let window = match built {
        Ok(window) => window,
        Err(error) => {
            registry().forget(label);
            log(format!("Could not open a new window: {error}"));
            return Err(crate::i18n::t("errors.windowOpenFailed"));
        }
    };
    thaw();
    #[cfg(target_os = "windows")]
    let _ = window.set_decorations(false);
    let frame = window.as_ref().window();
    place_new(&frame, saved, from);
    crate::window_frost::frost_window(&window);
    reveal(&frame);
    reelect(app);
    save_soon();
    Ok(())
}

pub(crate) fn open_window<R: Runtime>(
    app: &AppHandle<R>,
    launch: Option<Launch>,
    saved: Option<Placement>,
) -> Result<String, String> {
    let label = reserve(launch);
    build_reserved(app, &label, saved)?;
    Ok(label)
}

pub(crate) async fn open_window_async<R: Runtime>(
    app: AppHandle<R>,
    launch: Option<Launch>,
    saved: Option<Placement>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || open_window(&app, launch, saved))
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn spawn_open_window<R: Runtime>(app: &AppHandle<R>, launch: Option<Launch>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = open_window_async(app, launch, None).await {
            log(format!("Could not open a new window: {error}"));
        }
    });
}

pub(crate) fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let label = window.label();
    if !is_project_window(label) {
        return;
    }
    match event {
        WindowEvent::Focused(true) => {
            registry().focus(label);
            save_soon();
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) if label != MAIN_WINDOW => {
            let current = registry().placement_of(label);
            if let Some(placement) = crate::window_placement::sample(window, current) {
                if registry().remember_placement(label, placement) {
                    save_soon();
                }
            }
        }
        WindowEvent::Destroyed => {
            let others = open_labels(window.app_handle())
                .iter()
                .any(|other| other != label);
            if !others {
                freeze();
            }
            if registry().forget(label) && others {
                save_soon();
            }
            let _ = window.app_handle().emit(CLOSED_EVENT, label);
            reelect(window.app_handle());
        }
        _ => {}
    }
}

pub(crate) fn on_page_load<R: Runtime>(
    webview: &Webview<R>,
    payload: &tauri::webview::PageLoadPayload<'_>,
) {
    if payload.event() != tauri::webview::PageLoadEvent::Started {
        return;
    }
    let Some(label) = project_window_label(webview) else {
        return;
    };
    crate::quit_gate::forget_listening(&label);
    crate::collab::live::release_window(&label);
    let changed = registry().settle(&label, None);
    if changed {
        save_soon();
        reelect(webview.app_handle());
    }
}

fn caller_label<R: Runtime>(webview: &Webview<R>) -> Result<String, String> {
    project_window_label(webview).ok_or_else(|| crate::i18n::t("errors.notProjectWindow"))
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimReply {
    granted: bool,
    window: Option<String>,
}

#[tauri::command]
pub fn window_claim_project<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    project_id: String,
) -> Result<ClaimReply, String> {
    crate::paths::validate_project_id(&project_id)?;
    let label = caller_label(&webview)?;
    let claim = registry().claim(&label, &project_id);
    match claim {
        Claim::Granted => Ok(ClaimReply {
            granted: true,
            window: Some(label),
        }),
        Claim::OpenIn(owner) => {
            if !reveal_label(&app, &owner) {
                registry().forget(&owner);
                let retried = registry().claim(&label, &project_id);
                if retried == Claim::Granted {
                    return Ok(ClaimReply {
                        granted: true,
                        window: Some(label),
                    });
                }
            }
            Ok(ClaimReply {
                granted: false,
                window: Some(owner),
            })
        }
    }
}

#[tauri::command]
pub fn window_settle_project<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    project_id: Option<String>,
) -> Result<(), String> {
    if let Some(project_id) = project_id.as_deref() {
        crate::paths::validate_project_id(project_id)?;
    }
    let label = caller_label(&webview)?;
    let changed = {
        let mut registry = registry();
        if !registry.contains(&label) {
            registry.open(&label, None);
        }
        registry.settle(&label, project_id)
    };
    if changed {
        save_soon();
        reelect(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn window_take_launch<R: Runtime>(webview: Webview<R>) -> Result<Option<Launch>, String> {
    let label = caller_label(&webview)?;
    Ok(registry().take_launch(&label))
}

#[tauri::command]
pub fn window_lead() -> Option<String> {
    lead()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileRequest {
    project_id: String,
    path: String,
    line: u32,
}

#[tauri::command]
pub fn window_open_file<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
    path: String,
    line: Option<u32>,
) -> Result<bool, String> {
    crate::paths::validate_project_id(&project_id)?;
    let Some(owner) = owner_of(&project_id) else {
        return Ok(false);
    };
    if !reveal_label(&app, &owner) {
        return Ok(false);
    }
    let request = OpenFileRequest {
        project_id,
        path,
        line: line.unwrap_or(0),
    };
    let _ = app.emit_to(owner.as_str(), OPEN_FILE_EVENT, request);
    Ok(true)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedWindow {
    window: String,
    focused: bool,
}

#[tauri::command]
pub async fn window_open_new<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    project_id: Option<String>,
    request: Option<String>,
    session: Option<u64>,
) -> Result<OpenedWindow, String> {
    let caller = caller_label(&webview)?;
    if let Some(project_id) = project_id.as_deref() {
        crate::paths::validate_project_id(project_id)?;
    }
    let launch = match (project_id, request) {
        (Some(project_id), _) => {
            if let Some(owner) = owner_of(&project_id) {
                if reveal_label(&app, &owner) {
                    return Ok(OpenedWindow {
                        window: owner,
                        focused: true,
                    });
                }
                registry().forget(&owner);
            }
            Some(Launch::Project { project_id })
        }
        (None, Some(token)) => {
            let opened =
                crate::open_request::request_for_new_window(&app, &caller, &token, session).await?;
            match opened {
                crate::open_request::NewWindowRequest::OpenIn(owner) => {
                    reveal_label(&app, &owner);
                    return Ok(OpenedWindow {
                        window: owner,
                        focused: true,
                    });
                }
                crate::open_request::NewWindowRequest::Open(request) => {
                    Some(Launch::Request { request })
                }
            }
        }
        (None, None) => None,
    };
    let retarget = match &launch {
        Some(Launch::Request { request }) => Some(request.token.clone()),
        _ => None,
    };
    let window = reserve(launch);
    if let Some(token) = &retarget {
        crate::open_request::retarget(&app, token, &window);
    }
    let built = {
        let app = app.clone();
        let window = window.clone();
        tauri::async_runtime::spawn_blocking(move || build_reserved(&app, &window, None))
            .await
            .map_err(|error| error.to_string())
            .and_then(|built| built)
    };
    if let Err(error) = built {
        if let Some(token) = &retarget {
            crate::open_request::retarget(&app, token, &caller);
        }
        return Err(error);
    }
    Ok(OpenedWindow {
        window,
        focused: false,
    })
}

pub(crate) fn restore_session<R: Runtime>(app: &AppHandle<R>) {
    if !saves_session() {
        return;
    }
    let Some(session) = session_file().ok().and_then(|path| read_session(&path)) else {
        return;
    };
    let plan = plan_restore(&session);
    if plan.extra.is_empty() {
        return;
    }
    if let Some(project_id) = plan.main.clone() {
        registry().open(MAIN_WINDOW, Some(Launch::Project { project_id }));
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for window in plan.extra.into_iter().rev() {
            let launch = window
                .project
                .map(|project_id| Launch::Project { project_id });
            if let Err(error) = open_window_async(app.clone(), launch, window.placement).await {
                log(format!("Could not reopen a window: {error}"));
            }
        }
        if plan.focus_main {
            reveal_label(&app, MAIN_WINDOW);
        }
    });
}
