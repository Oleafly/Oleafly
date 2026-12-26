#[cfg(test)]
mod tests;

use crate::app_error::AppError;
use crate::fs_identity::FsIdentity;
use crate::open_folder::{OpenFolderError, Opening};
use crate::project_windows::Route;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::ffi::{OsStr, OsString};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub(crate) const OPEN_FOLDER_FLAG: &str = "--open-folder";
pub(crate) const GOTO_FLAG: &str = "--goto";
pub(crate) const OPEN_REQUEST_EVENT: &str = "open-request";
pub(crate) const CLAIM_TIMEOUT: Duration = Duration::from_secs(10);
const QUEUE_LIMIT: usize = 16;
const SCOPE_LIMIT: usize = 8;
const REPLAY_GUARD: &str = "OLEAFLY_OPENED_ARGV";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ParseRules {
    pub(crate) file_urls: bool,
    pub(crate) windows_paths: bool,
}

impl ParseRules {
    pub(crate) const fn native() -> Self {
        Self {
            file_urls: cfg!(target_os = "macos"),
            windows_paths: cfg!(windows),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct SourcePlace {
    pub(crate) line: u32,
    pub(crate) column: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum LaunchTarget {
    Folder(PathBuf),
    Place(PathBuf, SourcePlace),
    Refused {
        name: String,
        error: OpenFolderError,
    },
}

pub(crate) fn parse_argv(
    argv: &[OsString],
    cwd: Option<&Path>,
    rules: ParseRules,
) -> Vec<LaunchTarget> {
    if carries_link(argv) {
        return Vec::new();
    }
    let mut targets = Vec::new();
    let mut options = true;
    let mut args = argv.iter().skip(1);
    while let Some(arg) = args.next() {
        let Some(text) = arg.to_str() else {
            targets.push(not_unicode(arg));
            continue;
        };
        if options && text == "--" {
            options = false;
        } else if options && text == OPEN_FOLDER_FLAG {
            if let Some(value) = args.next() {
                targets.extend(os_target(value, cwd, rules));
            }
        } else if options && text == GOTO_FLAG {
            if let Some(value) = args.next() {
                targets.extend(place_target(value, cwd, rules));
            }
        } else if let Some(value) = text
            .strip_prefix(GOTO_FLAG)
            .and_then(|rest| rest.strip_prefix('='))
            .filter(|_| options)
        {
            targets.extend(place_target(OsStr::new(value), cwd, rules));
        } else if let Some(value) = text
            .strip_prefix(OPEN_FOLDER_FLAG)
            .and_then(|rest| rest.strip_prefix('='))
            .filter(|_| options)
        {
            targets.extend(text_target(value, cwd, rules));
        } else if !(options && text.starts_with('-')) {
            targets.extend(text_target(text, cwd, rules));
        }
    }
    targets
}

fn carries_link(argv: &[OsString]) -> bool {
    argv.iter()
        .skip(1)
        .any(|arg| arg.to_str().is_some_and(crate::deep_link::is_deep_link_arg))
}

pub(crate) fn parse_targets(
    entries: &[OsString],
    cwd: Option<&Path>,
    rules: ParseRules,
) -> Vec<LaunchTarget> {
    entries
        .iter()
        .filter_map(|entry| os_target(entry, cwd, rules))
        .collect()
}

fn not_unicode(arg: &OsStr) -> LaunchTarget {
    LaunchTarget::Refused {
        name: display_name(Path::new(&arg.to_string_lossy().into_owned())),
        error: OpenFolderError::NotUnicode,
    }
}

fn os_target(arg: &OsStr, cwd: Option<&Path>, rules: ParseRules) -> Option<LaunchTarget> {
    match arg.to_str() {
        Some(text) => text_target(text, cwd, rules),
        None => Some(not_unicode(arg)),
    }
}

fn text_target(raw: &str, cwd: Option<&Path>, rules: ParseRules) -> Option<LaunchTarget> {
    if raw.is_empty() || crate::collab::links::is_link(raw) {
        return None;
    }
    let text = if rules.windows_paths {
        repair_drive_quote(raw)
    } else {
        raw.to_string()
    };
    let path = PathBuf::from(&text);
    let refused = |error| LaunchTarget::Refused {
        name: display_name(&path),
        error,
    };
    if let Some(scheme) = url_scheme(&text) {
        let local = rules.file_urls && scheme.eq_ignore_ascii_case("file");
        let folder = if local { file_url_path(&text) } else { None };
        return Some(folder.map_or_else(
            || refused(OpenFolderError::NotAbsolute),
            LaunchTarget::Folder,
        ));
    }
    if path.is_absolute() {
        return Some(LaunchTarget::Folder(path));
    }
    Some(match cwd.filter(|cwd| cwd.is_absolute()) {
        Some(cwd) => LaunchTarget::Folder(cwd.join(&path)),
        None => refused(OpenFolderError::NotAbsolute),
    })
}

fn place_target(arg: &OsStr, cwd: Option<&Path>, rules: ParseRules) -> Option<LaunchTarget> {
    let Some(text) = arg.to_str() else {
        return Some(not_unicode(arg));
    };
    let (path, place) = split_place(text);
    match (text_target(path, cwd, rules)?, place) {
        (LaunchTarget::Folder(path), Some(place)) => Some(LaunchTarget::Place(path, place)),
        (target, _) => Some(target),
    }
}

pub(crate) fn split_place(text: &str) -> (&str, Option<SourcePlace>) {
    let number = |text: &str| text.parse::<u32>().ok().filter(|_| !text.starts_with('+'));
    let Some((rest, last)) = text
        .rsplit_once(':')
        .and_then(|(rest, last)| Some((rest, number(last)?)))
        .filter(|(rest, _)| !rest.is_empty())
    else {
        return (text, None);
    };
    match rest
        .rsplit_once(':')
        .and_then(|(path, line)| Some((path, number(line)?)))
        .filter(|(path, _)| !path.is_empty())
    {
        Some((path, line)) => (
            path,
            Some(SourcePlace {
                line: line.max(1),
                column: Some(last.max(1)),
            }),
        ),
        None => (
            rest,
            Some(SourcePlace {
                line: last.max(1),
                column: None,
            }),
        ),
    }
}

fn url_scheme(text: &str) -> Option<&str> {
    let (scheme, _) = text.split_once("://")?;
    let mut chars = scheme.chars();
    let valid = scheme.len() > 1
        && chars
            .next()
            .is_some_and(|first| first.is_ascii_alphabetic())
        && chars.all(|next| next.is_ascii_alphanumeric() || matches!(next, '+' | '-' | '.'));
    valid.then_some(scheme)
}

fn file_url_path(text: &str) -> Option<PathBuf> {
    let url = tauri::Url::parse(text).ok()?;
    if url.query().is_some() || url.fragment().is_some() {
        return None;
    }
    url.to_file_path().ok().filter(|path| path.is_absolute())
}

pub(crate) fn repair_drive_quote(text: &str) -> String {
    let Some(stripped) = text.strip_suffix('"').filter(|rest| !rest.is_empty()) else {
        return text.to_string();
    };
    let bytes = stripped.as_bytes();
    if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return format!("{stripped}\\");
    }
    stripped.to_string()
}

pub(crate) fn display_name(path: &Path) -> String {
    let path = lexically_normal(path);
    match path.file_name() {
        Some(name) => name.to_string_lossy().into_owned(),
        None => crate::project_availability::without_verbatim_prefix(&path)
            .to_string_lossy()
            .into_owned(),
    }
}

fn lexically_normal(path: &Path) -> PathBuf {
    let mut parts: Vec<Component<'_>> = Vec::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => match parts.last() {
                Some(Component::Normal(_)) => {
                    parts.pop();
                }
                Some(Component::RootDir | Component::Prefix(_)) => {}
                _ => parts.push(component),
            },
            other => parts.push(other),
        }
    }
    parts.iter().collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum OpenSource {
    Launch,
    Forwarded,
    #[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
    Os,
    Picker,
    Test,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct PendingOpen {
    pub(crate) token: String,
    pub(crate) display_name: String,
    pub(crate) source: OpenSource,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ValidatedFolder {
    pub(crate) canonical: PathBuf,
    pub(crate) identity: Option<FsIdentity>,
    pub(crate) file: Option<String>,
}

impl ValidatedFolder {
    fn opening(&self) -> Opening {
        if self.file.is_some() {
            Opening::File
        } else {
            Opening::Folder
        }
    }

    fn display_name(&self) -> String {
        self.file
            .as_deref()
            .map(|file| file.rsplit('/').next().unwrap_or(file).to_owned())
            .unwrap_or_else(|| display_name(&self.canonical))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Refusal {
    pub(crate) error: OpenFolderError,
    pub(crate) browse: Option<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Stage {
    Validating(PathBuf),
    Checking,
    Ready(ValidatedFolder),
    Refused(Refusal),
}

#[derive(Clone, Debug)]
struct OpenRequest {
    token: String,
    display_name: String,
    source: OpenSource,
    requested: Option<PathBuf>,
    place: Option<SourcePlace>,
    stage: Stage,
    window: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Caller {
    pub(crate) window: String,
    pub(crate) session: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Take {
    Claim,
    Inspect,
}

#[derive(Default)]
struct Queue {
    waiting: VecDeque<OpenRequest>,
    claimed: Vec<(OpenRequest, Caller)>,
    sessions: HashMap<String, u64>,
    last_session: u64,
}

impl Queue {
    fn stale(&self, caller: &Caller) -> bool {
        caller.session.is_some_and(|session| {
            self.sessions
                .get(&caller.window)
                .is_some_and(|current| session < *current)
        })
    }

    fn position(&self, token: &str) -> Option<usize> {
        self.waiting
            .iter()
            .position(|request| request.token == token)
    }

    fn arrivals<'a>(&'a self, window: &'a str) -> impl Iterator<Item = &'a OpenRequest> {
        self.waiting.iter().filter(move |request| {
            request.source != OpenSource::Picker && request.window.as_deref() == Some(window)
        })
    }

    fn waiting_on_validation(&self, window: &str) -> bool {
        let Some(newest) = self.arrivals(window).last() else {
            return false;
        };
        if newest.unsettled() {
            return true;
        }
        let Some(folder) = newest.folder() else {
            return false;
        };
        self.waiting.iter().any(|request| {
            request.source != OpenSource::Picker
                && request
                    .window
                    .as_deref()
                    .is_none_or(|target| target == window)
                && request.unsettled()
                && request
                    .requested
                    .as_deref()
                    .is_some_and(|path| path == folder || path.parent() == Some(folder))
        })
    }

    fn batch(&self, window: &str) -> Vec<PendingOpen> {
        let Some(newest) = self.arrivals(window).last() else {
            return Vec::new();
        };
        let folder = newest.folder();
        self.arrivals(window)
            .filter(|request| {
                request.token == newest.token || (folder.is_some() && request.folder() == folder)
            })
            .map(OpenRequest::pending)
            .collect()
    }

    fn forget_unsettled(&mut self, window: &str) {
        let newest = self.arrivals(window).last();
        let newest_token = newest.map(|request| request.token.clone());
        let folder = newest.and_then(OpenRequest::folder).map(Path::to_path_buf);
        self.waiting.retain(|request| {
            if request.source == OpenSource::Picker
                || Some(&request.token) == newest_token.as_ref()
                || !request.unsettled()
            {
                return true;
            }
            match request.window.as_deref() {
                Some(target) => target != window,
                None => !folder.as_deref().is_some_and(|folder| {
                    request
                        .requested
                        .as_deref()
                        .is_some_and(|path| path == folder || path.parent() == Some(folder))
                }),
            }
        });
    }

    fn take(&mut self, index: usize) -> Option<OpenRequest> {
        let request = self.waiting.remove(index)?;
        if request.source != OpenSource::Picker {
            let mut position = 0;
            self.waiting.retain(|older| {
                position += 1;
                position > index
                    || older.source == OpenSource::Picker
                    || older.window != request.window
            });
        }
        Some(request)
    }

    fn busy_windows(&self) -> Vec<String> {
        let mut busy: Vec<String> = Vec::new();
        for request in &self.waiting {
            if let Some(window) = &request.window {
                if !busy.contains(window) {
                    busy.push(window.clone());
                }
            }
        }
        busy
    }

    fn window_for_folder(&self, folder: &Path, token: &str) -> Option<String> {
        self.waiting
            .iter()
            .filter(|request| request.token != token && request.source != OpenSource::Picker)
            .find(|request| request.folder() == Some(folder))
            .and_then(|request| request.window.clone())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Claim {
    Ready(ValidatedFolder),
    Refused(Refusal),
    Expired,
    TimedOut,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Placement {
    Focus,
    SwitchInPlace,
}

pub(crate) trait WindowRouter: Send + Sync {
    fn current(&self) -> String;
    fn route(&self, project_id: Option<&str>, busy: &[String]) -> Route;
    fn reserve(&self) -> String;
    fn placement(&self, project_id: &str, shown: Option<&str>) -> Placement;
}

pub(crate) struct MultiWindowRouter;

impl WindowRouter for MultiWindowRouter {
    fn current(&self) -> String {
        crate::project_windows::registry()
            .current()
            .unwrap_or(crate::project_windows::MAIN_WINDOW)
            .to_owned()
    }

    fn route(&self, project_id: Option<&str>, busy: &[String]) -> Route {
        crate::project_windows::registry().route(project_id, busy)
    }

    fn reserve(&self) -> String {
        let mut registry = crate::project_windows::registry();
        let label = registry.next_label();
        registry.open(&label, None);
        label
    }

    fn placement(&self, project_id: &str, shown: Option<&str>) -> Placement {
        if shown == Some(project_id) || crate::project_windows::owner_of(project_id).is_some() {
            Placement::Focus
        } else {
            Placement::SwitchInPlace
        }
    }
}

#[cfg(test)]
pub(crate) struct SingleWindowRouter;

#[cfg(test)]
impl WindowRouter for SingleWindowRouter {
    fn current(&self) -> String {
        crate::project_windows::MAIN_WINDOW.to_owned()
    }

    fn route(&self, _project_id: Option<&str>, _busy: &[String]) -> Route {
        Route::Here(crate::project_windows::MAIN_WINDOW.to_owned())
    }

    fn reserve(&self) -> String {
        crate::project_windows::MAIN_WINDOW.to_owned()
    }

    fn placement(&self, project_id: &str, shown: Option<&str>) -> Placement {
        if shown == Some(project_id) {
            Placement::Focus
        } else {
            Placement::SwitchInPlace
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum NewWindowRequest {
    Open(PendingOpen),
    OpenIn(String),
}

pub(crate) struct OpenIntake {
    queue: Mutex<Queue>,
    scopes: Mutex<VecDeque<(String, PathBuf)>>,
    settled: tokio::sync::Notify,
    router: Arc<dyn WindowRouter>,
}

impl Default for OpenIntake {
    fn default() -> Self {
        Self {
            queue: Mutex::default(),
            scopes: Mutex::default(),
            settled: tokio::sync::Notify::new(),
            router: Arc::new(MultiWindowRouter),
        }
    }
}

impl OpenIntake {
    #[cfg(test)]
    pub(crate) fn with_router(router: Arc<dyn WindowRouter>) -> Self {
        Self {
            router,
            ..Self::default()
        }
    }

    fn queue(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn enqueue(
        &self,
        targets: Vec<LaunchTarget>,
        source: OpenSource,
    ) -> Vec<PendingOpen> {
        let window =
            (source == OpenSource::Launch).then(|| crate::project_windows::MAIN_WINDOW.to_owned());
        self.enqueue_for(targets, source, window)
    }

    pub(crate) fn enqueue_for(
        &self,
        targets: Vec<LaunchTarget>,
        source: OpenSource,
        window: Option<String>,
    ) -> Vec<PendingOpen> {
        let refused_window = window.clone().unwrap_or_else(|| self.router.current());
        let mut queue = self.queue();
        let requests = &mut queue.waiting;
        let mut announced: Vec<PendingOpen> = Vec::new();
        for target in targets {
            let (target, place) = match target {
                LaunchTarget::Place(path, place) => (LaunchTarget::Folder(path), Some(place)),
                other => (other, None),
            };
            let (display_name, requested, stage, target_window) = match target {
                LaunchTarget::Folder(path) | LaunchTarget::Place(path, _) => (
                    display_name(&path),
                    Some(path.clone()),
                    Stage::Validating(path),
                    window.clone(),
                ),
                LaunchTarget::Refused { name, error } => (
                    name,
                    None,
                    Stage::Refused(Refusal {
                        error,
                        browse: None,
                    }),
                    Some(refused_window.clone()),
                ),
            };
            let existing = requested.as_ref().and_then(|path| {
                requests.iter_mut().find(|request| {
                    request.source != OpenSource::Picker
                        && source != OpenSource::Picker
                        && request.requested.as_ref() == Some(path)
                })
            });
            let request = match existing {
                Some(request) => {
                    request.place = place.or(request.place);
                    request.clone()
                }
                None => {
                    if requests.len() == QUEUE_LIMIT {
                        requests.pop_front();
                    }
                    let request = OpenRequest {
                        token: random_token(),
                        display_name,
                        source,
                        requested,
                        place,
                        stage,
                        window: target_window,
                    };
                    requests.push_back(request.clone());
                    request
                }
            };
            if announced.iter().all(|seen| seen.token != request.token) {
                announced.push(request.pending());
            }
        }
        announced
    }

    #[cfg(test)]
    pub(crate) fn pending(&self) -> Vec<PendingOpen> {
        self.queue()
            .waiting
            .iter()
            .filter(|request| request.source != OpenSource::Picker)
            .map(OpenRequest::pending)
            .collect()
    }

    pub(crate) fn pending_for(&self, window: &str) -> Vec<PendingOpen> {
        self.queue()
            .arrivals(window)
            .map(OpenRequest::pending)
            .collect()
    }

    pub(crate) async fn batch(&self, window: &str, timeout: Duration) -> Vec<PendingOpen> {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            let settled = self.settled.notified();
            tokio::pin!(settled);
            settled.as_mut().enable();
            {
                let mut queue = self.queue();
                if !queue.waiting_on_validation(window) {
                    return queue.batch(window);
                }
                if tokio::time::Instant::now() >= deadline {
                    queue.forget_unsettled(window);
                    return queue.batch(window);
                }
            }
            let _ = tokio::time::timeout_at(deadline, settled).await;
        }
    }

    pub(crate) fn begin_validation(&self) -> Vec<(String, PathBuf)> {
        self.queue()
            .waiting
            .iter_mut()
            .filter(|request| matches!(request.stage, Stage::Validating(_)))
            .filter_map(
                |request| match std::mem::replace(&mut request.stage, Stage::Checking) {
                    Stage::Validating(path) => Some((request.token.clone(), path)),
                    _ => None,
                },
            )
            .collect()
    }

    #[cfg(test)]
    pub(crate) fn settle(
        &self,
        token: &str,
        outcome: Result<ValidatedFolder, Refusal>,
    ) -> Option<String> {
        self.settle_routed(token, outcome, None)
    }

    pub(crate) fn settle_routed(
        &self,
        token: &str,
        outcome: Result<ValidatedFolder, Refusal>,
        project_id: Option<&str>,
    ) -> Option<String> {
        let mut fresh = None;
        {
            let mut queue = self.queue();
            let busy = queue.busy_windows();
            let same_folder = outcome
                .as_ref()
                .ok()
                .and_then(|folder| queue.window_for_folder(&folder.canonical, token));
            if let Some(request) = queue
                .waiting
                .iter_mut()
                .find(|request| request.token == token)
            {
                let ready = outcome.is_ok();
                request.stage = match outcome {
                    Ok(folder) => {
                        request.display_name = folder.display_name();
                        Stage::Ready(folder)
                    }
                    Err(refusal) => Stage::Refused(refusal),
                };
                if request.window.is_none() && request.source != OpenSource::Picker {
                    let route = match same_folder {
                        Some(window) => Route::Here(window),
                        None if ready => self.router.route(project_id, &busy),
                        None => Route::Here(self.router.current()),
                    };
                    request.window = Some(match route {
                        Route::Focus(window) | Route::Here(window) => window,
                        Route::NewWindow => {
                            let window = self.router.reserve();
                            fresh = Some(window.clone());
                            window
                        }
                    });
                }
            }
        }
        self.settled.notify_waiters();
        fresh
    }

    pub(crate) fn retarget(&self, token: &str, window: &str) -> Option<PendingOpen> {
        let mut queue = self.queue();
        let request = queue
            .waiting
            .iter_mut()
            .find(|request| request.token == token)?;
        request.window = Some(window.to_owned());
        Some(request.pending())
    }

    fn target(&self, token: &str) -> Option<String> {
        self.queue()
            .waiting
            .iter()
            .find(|request| request.token == token)
            .and_then(|request| request.window.clone())
    }

    pub(crate) fn begin_session(&self, window: &str) -> u64 {
        let mut queue = self.queue();
        queue.last_session += 1;
        let session = queue.last_session;
        queue.sessions.insert(window.to_string(), session);
        let (orphaned, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut queue.claimed)
            .into_iter()
            .partition(|(_, caller)| {
                caller.window == window && caller.session.is_some_and(|older| older < session)
            });
        queue.claimed = kept;
        for (request, _) in orphaned.into_iter().rev() {
            if request.source != OpenSource::Picker {
                queue.waiting.push_front(request);
            }
        }
        session
    }

    pub(crate) async fn claim(&self, token: &str, caller: &Caller, timeout: Duration) -> Claim {
        self.wait(token, caller, timeout, Take::Claim).await
    }

    pub(crate) async fn inspect(&self, token: &str, caller: &Caller, timeout: Duration) -> Claim {
        self.wait(token, caller, timeout, Take::Inspect).await
    }

    async fn wait(&self, token: &str, caller: &Caller, timeout: Duration, take: Take) -> Claim {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            let settled = self.settled.notified();
            tokio::pin!(settled);
            settled.as_mut().enable();
            if let Some(claim) = self.try_take(token, caller, take) {
                return claim;
            }
            if tokio::time::timeout_at(deadline, settled).await.is_err() {
                let mut queue = self.queue();
                if !queue.stale(caller) {
                    queue.waiting.retain(|request| request.token != token);
                }
                return Claim::TimedOut;
            }
        }
    }

    fn try_take(&self, token: &str, caller: &Caller, take: Take) -> Option<Claim> {
        let mut queue = self.queue();
        if queue.stale(caller) {
            return Some(Claim::Expired);
        }
        let Some(index) = queue.position(token) else {
            return Some(Claim::Expired);
        };
        if queue.waiting[index]
            .window
            .as_deref()
            .is_some_and(|window| window != caller.window)
        {
            return Some(Claim::Expired);
        }
        match &queue.waiting[index].stage {
            Stage::Validating(_) | Stage::Checking => return None,
            Stage::Ready(folder) if take == Take::Inspect => {
                return Some(Claim::Ready(folder.clone()));
            }
            Stage::Ready(_) | Stage::Refused(_) => {}
        }
        let request = queue.take(index)?;
        Some(match request.stage.clone() {
            Stage::Ready(folder) => {
                queue.claimed.push((request, caller.clone()));
                Claim::Ready(folder)
            }
            Stage::Refused(refusal) => Claim::Refused(refusal),
            Stage::Validating(_) | Stage::Checking => Claim::Expired,
        })
    }

    pub(crate) fn place(&self, token: &str) -> Option<SourcePlace> {
        self.queue()
            .claimed
            .iter()
            .find(|(request, _)| request.token == token)
            .and_then(|(request, _)| request.place)
    }

    pub(crate) fn finish(&self, token: &str) {
        self.queue()
            .claimed
            .retain(|(request, _)| request.token != token);
    }

    pub(crate) fn discard(&self, token: &str, caller: &Caller) {
        let mut queue = self.queue();
        if queue.stale(caller) {
            return;
        }
        if let Some(index) = queue.position(token) {
            queue.take(index);
        }
    }

    fn settled_arrivals(&self, arrivals: &[PendingOpen]) -> Vec<PendingOpen> {
        self.queue()
            .waiting
            .iter()
            .filter(|request| {
                request.source != OpenSource::Picker
                    && matches!(request.stage, Stage::Ready(_) | Stage::Refused(_))
                    && arrivals
                        .iter()
                        .any(|arrival| arrival.token == request.token)
            })
            .map(OpenRequest::pending)
            .collect()
    }

    pub(crate) fn remember_scope(&self, path: PathBuf) -> String {
        let ticket = random_token();
        let mut scopes = self.scopes.lock().unwrap_or_else(PoisonError::into_inner);
        if scopes.len() == SCOPE_LIMIT {
            scopes.pop_front();
        }
        scopes.push_back((ticket.clone(), path));
        ticket
    }

    pub(crate) fn scope(&self, ticket: &str) -> Option<PathBuf> {
        self.scopes
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .find(|(known, _)| known == ticket)
            .map(|(_, path)| path.clone())
    }

    pub(crate) fn router(&self) -> Arc<dyn WindowRouter> {
        Arc::clone(&self.router)
    }

    fn arrival(&self, token: &str) -> Option<PendingOpen> {
        self.queue()
            .waiting
            .iter()
            .find(|request| request.token == token && request.source != OpenSource::Picker)
            .map(OpenRequest::pending)
    }
}

impl OpenRequest {
    fn unsettled(&self) -> bool {
        matches!(self.stage, Stage::Validating(_) | Stage::Checking)
    }

    fn folder(&self) -> Option<&Path> {
        match &self.stage {
            Stage::Ready(folder) => Some(folder.canonical.as_path()),
            _ => None,
        }
    }

    fn pending(&self) -> PendingOpen {
        PendingOpen {
            token: self.token.clone(),
            display_name: self.display_name.clone(),
            source: self.source,
        }
    }
}

fn random_token() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(crate) fn argv_fingerprint(argv: &[OsString]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for arg in argv.iter().skip(1) {
        for byte in arg
            .as_encoded_bytes()
            .iter()
            .copied()
            .chain(std::iter::once(0))
        {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    }
    format!("{hash:016x}")
}

pub(crate) fn launch_targets_from(
    argv: &[OsString],
    cwd: Option<&Path>,
    seen: Option<&OsStr>,
    rules: ParseRules,
) -> (Vec<LaunchTarget>, Option<String>) {
    let fingerprint = argv_fingerprint(argv);
    if seen.is_some_and(|seen| seen == OsStr::new(&fingerprint)) {
        return (Vec::new(), Some(fingerprint));
    }
    let targets = parse_argv(argv, cwd, rules);
    let guard = (!targets.is_empty()).then_some(fingerprint);
    (targets, guard)
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct OpenedFolderReply {
    pub(crate) project_id: String,
    pub(crate) detection: oleafly_core::Detection,
    pub(crate) file: Option<String>,
    #[serde(flatten)]
    pub(crate) place: Option<SourcePlace>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct OpenPreview {
    pub(crate) project_id: Option<String>,
    pub(crate) display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum OpenFailure {
    Refused(Refusal),
    Failed(String),
}

pub(crate) fn validate(path: &Path) -> Result<ValidatedFolder, Refusal> {
    use crate::open_folder::Inspection;
    let (path, file) = folder_of(path).map_err(|error| refusal(error, path))?;
    let opening = if file.is_some() {
        Opening::File
    } else {
        Opening::Folder
    };
    match crate::open_folder::inspect_folder(&path, opening) {
        Ok(Inspection::Folder(folder)) => Ok(ValidatedFolder {
            canonical: folder.canonical,
            identity: Some(folder.identity),
            file,
        }),
        Ok(Inspection::Library { .. }) => path
            .canonicalize()
            .map(|canonical| ValidatedFolder {
                canonical,
                identity: None,
                file,
            })
            .map_err(|error| refusal(OpenFolderError::Failed(error.to_string()), &path)),
        Err(error) => Err(refusal(error, &path)),
    }
}

const PROJECT_MARKERS: [&str; 3] = ["latexmkrc", ".latexmkrc", "main.tex"];
const ROOT_SEARCH_DEPTH: usize = 8;

fn marks_a_project(folder: &Path) -> bool {
    oleafly_core::QUARTO_PROJECT_FILES
        .iter()
        .chain(&PROJECT_MARKERS)
        .any(|name| folder.join(name).is_file())
        || std::fs::read_dir(folder)
            .into_iter()
            .flatten()
            .flatten()
            .any(|entry| {
                entry
                    .file_name()
                    .to_str()
                    .is_some_and(|name| name.ends_with(".Rproj"))
            })
}

fn project_root_for(folder: &Path) -> &Path {
    folder
        .ancestors()
        .take(ROOT_SEARCH_DEPTH)
        .take_while(|ancestor| !crate::known_folders::is_broad_folder(ancestor))
        .find(|ancestor| marks_a_project(ancestor))
        .unwrap_or(folder)
}

fn folder_of(path: &Path) -> Result<(PathBuf, Option<String>), OpenFolderError> {
    if !std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file()) {
        return Ok((path.to_path_buf(), None));
    }
    let file = path
        .canonicalize()
        .map_err(|error| OpenFolderError::Failed(error.to_string()))?;
    let folder = file.parent().ok_or(OpenFolderError::NotAFolder)?;
    let root = project_root_for(folder);
    let relative = file
        .strip_prefix(root)
        .map_err(|error| OpenFolderError::Failed(error.to_string()))?
        .components()
        .map(|part| part.as_os_str().to_str().ok_or(OpenFolderError::NotUnicode))
        .collect::<Result<Vec<_>, _>>()?
        .join("/");
    Ok((root.to_path_buf(), Some(relative)))
}

fn refusal(error: OpenFolderError, path: &Path) -> Refusal {
    let browse = matches!(error, OpenFolderError::TooBroad { .. })
        .then(|| path.canonicalize().ok())
        .flatten();
    Refusal { error, browse }
}

pub(crate) fn preview(folder: &ValidatedFolder) -> Result<OpenPreview, Refusal> {
    let path = &folder.canonical;
    crate::open_folder::resolve_folder(path, folder.opening())
        .map(|project_id| OpenPreview {
            project_id,
            display_name: folder.display_name(),
        })
        .map_err(|error| refusal(error, path))
}

pub(crate) fn open_validated(
    folder: &ValidatedFolder,
    shown: Option<&str>,
    router: &dyn WindowRouter,
) -> Result<OpenedFolderReply, OpenFailure> {
    use crate::open_folder::OpenedKind;
    let path = &folder.canonical;
    let opened = crate::open_folder::register_or_resolve_folder(path, folder.opening())
        .map_err(|error| OpenFailure::Refused(refusal(error, path)))?;
    if opened.kind == OpenedKind::Linked {
        let marked = !crate::known_folders::is_broad_folder(path) && marks_a_project(path);
        note_loose_file(&opened, folder.opening(), marked);
    }
    let project_id = opened.project_id;
    let file = folder.file.as_ref().map(|name| match &opened.reveal {
        Some(inside) => format!("{inside}/{name}"),
        None => name.clone(),
    });
    let mut detection =
        crate::project::detect_main_on_open(&project_id).map_err(OpenFailure::Failed)?;
    let switches = router.placement(&project_id, shown) == Placement::SwitchInPlace;
    if opened.kind == OpenedKind::Linked && switches {
        mark_opened(&project_id);
        if let Some(file) = &file {
            prefer_opened_file(&mut detection, file);
        }
        if let (oleafly_core::Decision::Auto, Some(main)) = (detection.decision, &detection.main) {
            crate::project::remember_detected_main(&project_id, main)
                .map_err(OpenFailure::Failed)?;
        }
        crate::linked_registry::note_modified_on_disk(&project_id);
    }
    Ok(OpenedFolderReply {
        project_id,
        detection,
        file,
        place: None,
    })
}

fn note_loose_file(opened: &crate::open_folder::OpenedFolder, opening: Opening, marked: bool) {
    let loose = match opening {
        Opening::File if opened.outcome == crate::open_folder::FolderOutcome::New && !marked => {
            true
        }
        Opening::Folder => false,
        Opening::File => return,
    };
    match crate::linked_registry::get(&opened.project_id) {
        Ok(Some(record)) if record.loose_file != loose => {}
        _ => return,
    }
    let changed = crate::linked_registry::update(&opened.project_id, |record| {
        record.loose_file = loose;
        Ok(())
    });
    if let Err(error) = changed {
        let _ = crate::project::append_app_log(format!(
            "Could not record how {} was opened: {error}",
            opened.project_id
        ));
    }
}

fn prefer_opened_file(detection: &mut oleafly_core::Detection, file: &str) {
    if detection.decision != oleafly_core::Decision::Auto
        && detection
            .candidates
            .iter()
            .any(|candidate| candidate.path == file)
    {
        detection.decision = oleafly_core::Decision::Auto;
        detection.main = Some(file.to_string());
    }
}

fn mark_opened(project_id: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0);
    if let Err(error) = crate::linked_registry::update(project_id, |record| {
        record.last_opened_at = record.last_opened_at.max(now);
        Ok(())
    }) {
        let _ = crate::project::append_app_log(format!(
            "Could not record when {project_id} was opened: {error}"
        ));
    }
}

pub(crate) fn claimed_folder(intake: &OpenIntake, claim: Claim) -> Result<ValidatedFolder, String> {
    match claim {
        Claim::Ready(folder) => Ok(folder),
        Claim::Refused(refusal) => Err(refusal_error(intake, refusal)),
        Claim::Expired => Err(AppError::new("open_folder.request_expired").into()),
        Claim::TimedOut => Err(AppError::new("open_folder.timed_out").into()),
    }
}

fn refusal_error(intake: &OpenIntake, refusal: Refusal) -> String {
    let error = refusal.error.app_error();
    match refusal.browse {
        Some(path) => error.param("browse", intake.remember_scope(path)),
        None => error,
    }
    .into()
}

pub(crate) fn launch_targets() -> Vec<LaunchTarget> {
    let argv: Vec<OsString> = std::env::args_os().collect();
    let cwd = std::env::current_dir().ok();
    let seen = std::env::var_os(REPLAY_GUARD);
    let (targets, guard) =
        launch_targets_from(&argv, cwd.as_deref(), seen.as_deref(), ParseRules::native());
    if let Some(guard) = guard {
        std::env::set_var(REPLAY_GUARD, guard);
    }
    targets
}

pub(crate) fn start<R: Runtime>(app: &AppHandle<R>) {
    spawn_validation(app.clone());
}

pub(crate) fn arrive<R: Runtime>(
    app: &AppHandle<R>,
    argv: Vec<OsString>,
    cwd: Option<PathBuf>,
    source: OpenSource,
) -> Vec<PendingOpen> {
    let targets = parse_argv(&argv, cwd.as_deref(), ParseRules::native());
    admit(app, targets, source)
}

pub(crate) fn arrive_targets<R: Runtime>(
    app: &AppHandle<R>,
    entries: Vec<OsString>,
    cwd: Option<PathBuf>,
    source: OpenSource,
) -> Vec<PendingOpen> {
    let targets = parse_targets(&entries, cwd.as_deref(), ParseRules::native());
    admit(app, targets, source)
}

fn admit<R: Runtime>(
    app: &AppHandle<R>,
    targets: Vec<LaunchTarget>,
    source: OpenSource,
) -> Vec<PendingOpen> {
    admit_for(app, targets, source, None)
}

fn admit_for<R: Runtime>(
    app: &AppHandle<R>,
    targets: Vec<LaunchTarget>,
    source: OpenSource,
    window: Option<String>,
) -> Vec<PendingOpen> {
    let Some(intake) = app.try_state::<OpenIntake>() else {
        return Vec::new();
    };
    let arrivals = match window {
        Some(window) => intake.enqueue_for(targets, source, Some(window)),
        None => intake.enqueue(targets, source),
    };
    for arrival in intake.settled_arrivals(&arrivals) {
        if let Some(window) = intake.target(&arrival.token) {
            deliver(app, &window, &arrival);
        }
    }
    if !arrivals.is_empty() {
        spawn_validation(app.clone());
    }
    arrivals
}

fn project_of_folder(outcome: &Result<ValidatedFolder, Refusal>) -> Option<String> {
    let folder = outcome.as_ref().ok()?;
    preview(folder).ok()?.project_id
}

fn spawn_validation<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(intake) = app.try_state::<OpenIntake>() else {
            return;
        };
        for (token, path) in intake.begin_validation() {
            let outcome = validate(&path);
            let project_id = project_of_folder(&outcome);
            let fresh = intake.settle_routed(&token, outcome, project_id.as_deref());
            if let Some(window) = fresh {
                open_routed_window(&app, &intake, &token, &window);
            }
            if let (Some(arrival), Some(window)) = (intake.arrival(&token), intake.target(&token)) {
                deliver(&app, &window, &arrival);
            }
        }
    });
}

fn open_routed_window<R: Runtime>(
    app: &AppHandle<R>,
    intake: &OpenIntake,
    token: &str,
    window: &str,
) {
    if app.get_window(window).is_some() {
        return;
    }
    if let Err(error) = crate::project_windows::build_reserved(app, window, None) {
        let _ = crate::project::append_app_log(format!(
            "Opening a folder in the current window because a new one failed: {error}"
        ));
        let fallback = intake.router.current();
        intake.retarget(token, &fallback);
    }
}

fn deliver<R: Runtime>(app: &AppHandle<R>, window: &str, arrival: &PendingOpen) {
    if arrival.source != OpenSource::Launch {
        crate::project_windows::reveal_label(app, window);
    }
    let _ = app.emit_to(window, OPEN_REQUEST_EVENT, arrival);
}

pub(crate) fn retarget<R: Runtime>(app: &AppHandle<R>, token: &str, window: &str) {
    if let Some(intake) = app.try_state::<OpenIntake>() {
        intake.retarget(token, window);
    }
}

pub(crate) async fn request_for_new_window<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    token: &str,
    session: Option<u64>,
) -> Result<NewWindowRequest, String> {
    let intake = app.state::<OpenIntake>();
    let caller = Caller {
        window: window.to_owned(),
        session,
    };
    let folder = claimed_folder(&intake, intake.inspect(token, &caller, CLAIM_TIMEOUT).await)?;
    let previewed = tauri::async_runtime::spawn_blocking(move || preview(&folder))
        .await
        .map_err(|error| OpenFolderError::Failed(error.to_string()).app_error())?;
    let opened = match previewed {
        Ok(opened) => opened,
        Err(refused) => {
            intake.discard(token, &caller);
            return Err(refusal_error(&intake, refused));
        }
    };
    if let Some(owner) = opened
        .project_id
        .as_deref()
        .and_then(crate::project_windows::owner_of)
    {
        intake.discard(token, &caller);
        return Ok(NewWindowRequest::OpenIn(owner));
    }
    let queue = intake.queue();
    let request = queue
        .waiting
        .iter()
        .find(|request| request.token == token)
        .map(|request| NewWindowRequest::Open(request.pending()));
    drop(queue);
    request.ok_or_else(|| AppError::new("open_folder.request_expired").into())
}

fn caller_window<R: Runtime>(webview: &tauri::Webview<R>) -> String {
    crate::caller::own_window_label(webview).unwrap_or_default()
}

#[tauri::command]
pub async fn pending_open_requests(
    webview: tauri::Webview,
    intake: tauri::State<'_, OpenIntake>,
) -> Result<Vec<PendingOpen>, String> {
    Ok(intake.batch(&caller_window(&webview), CLAIM_TIMEOUT).await)
}

fn caller<R: Runtime>(webview: &tauri::Webview<R>, session: Option<u64>) -> Caller {
    Caller {
        window: caller_window(webview),
        session,
    }
}

#[tauri::command]
pub async fn begin_open_session(
    webview: tauri::Webview,
    intake: tauri::State<'_, OpenIntake>,
) -> Result<u64, String> {
    Ok(intake.begin_session(&caller_window(&webview)))
}

#[tauri::command]
pub async fn prepare_open_request(
    app: AppHandle,
    webview: tauri::Webview,
    token: String,
    session: Option<u64>,
) -> Result<OpenPreview, String> {
    let intake = app.state::<OpenIntake>();
    let caller = caller(&webview, session);
    let folder = claimed_folder(
        &intake,
        intake.inspect(&token, &caller, CLAIM_TIMEOUT).await,
    )?;
    let outcome = tauri::async_runtime::spawn_blocking(move || preview(&folder))
        .await
        .map_err(|error| OpenFolderError::Failed(error.to_string()).app_error())?;
    outcome.map_err(|refused| {
        intake.discard(&token, &caller);
        refusal_error(&intake, refused)
    })
}

#[tauri::command]
pub async fn discard_open_request(
    webview: tauri::Webview,
    intake: tauri::State<'_, OpenIntake>,
    token: String,
    session: Option<u64>,
) -> Result<(), String> {
    intake.discard(&token, &caller(&webview, session));
    Ok(())
}

#[tauri::command]
pub async fn open_folder_request(
    app: AppHandle,
    webview: tauri::Webview,
    token: String,
    session: Option<u64>,
) -> Result<OpenedFolderReply, String> {
    let intake = app.state::<OpenIntake>();
    let caller = caller(&webview, session);
    let folder = claimed_folder(&intake, intake.claim(&token, &caller, CLAIM_TIMEOUT).await)?;
    let shown = crate::project_windows::project_of(&caller.window);
    let router = intake.router();
    #[cfg(target_os = "macos")]
    let canonical = folder.canonical.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        open_validated(&folder, shown.as_deref(), router.as_ref())
    })
    .await;
    let place = intake.place(&token);
    intake.finish(&token);
    let outcome =
        outcome.map_err(|error| OpenFolderError::Failed(error.to_string()).app_error())?;
    let mut reply = outcome.map_err(|failure| match failure {
        OpenFailure::Refused(refusal) => refusal_error(&intake, refusal),
        OpenFailure::Failed(detail) => OpenFolderError::Failed(detail).into(),
    })?;
    reply.place = place;
    #[cfg(target_os = "macos")]
    if crate::linked_registry::is_linked_id(&reply.project_id) {
        crate::system_integration::note_recent_folder(&app, &canonical);
    }
    Ok(reply)
}

#[tauri::command]
pub async fn pick_open_folder(
    app: AppHandle,
    webview: tauri::Webview,
    browse: Option<String>,
) -> Result<Option<PendingOpen>, String> {
    use tauri_plugin_dialog::DialogExt;
    let intake = app.state::<OpenIntake>();
    let scope = browse.as_deref().and_then(|ticket| intake.scope(ticket));
    let title = match &scope {
        Some(folder) => crate::i18n::t_with(
            "dialog.openFolder.inside",
            &[("name", display_name(folder).as_str())],
        ),
        None => crate::i18n::t("dialog.openFolder.title"),
    };
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file().set_title(title);
    if let Some(folder) = &scope {
        dialog = dialog.set_directory(folder);
    }
    dialog.pick_folder(move |selection| {
        let _ = sender.send(selection);
    });
    let Some(selection) = receiver
        .await
        .map_err(|_| crate::project_rebind::folder_picker_failed())?
    else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| String::from(OpenFolderError::NotAFolder))?;
    let picked = intake
        .enqueue_for(
            vec![LaunchTarget::Folder(path)],
            OpenSource::Picker,
            Some(caller_window(&webview)),
        )
        .into_iter()
        .next();
    spawn_validation(app.clone());
    Ok(picked)
}

#[tauri::command]
pub async fn debug_inject_open_request(
    app: AppHandle,
    webview: tauri::Webview,
    path: String,
    outside: Option<bool>,
) -> Result<PendingOpen, String> {
    if !cfg!(feature = "e2e-testing") {
        return Err("Open requests can be injected only in e2e builds.".into());
    }
    if let (place, Some(_)) = split_place(&path) {
        if Path::new(place).is_absolute() {
            let argv = vec![OsString::new(), GOTO_FLAG.into(), OsString::from(&path)];
            return arrive(&app, argv, None, OpenSource::Test)
                .into_iter()
                .next()
                .ok_or_else(|| OpenFolderError::NotAbsolute.into());
        }
    }
    let entries = vec![OsString::from(path)];
    let arrived = if outside.unwrap_or(false) {
        arrive_targets(&app, entries, None, OpenSource::Test)
    } else {
        let targets = parse_targets(&entries, None, ParseRules::native());
        admit_for(
            &app,
            targets,
            OpenSource::Test,
            Some(caller_window(&webview)),
        )
    };
    arrived
        .into_iter()
        .next()
        .ok_or_else(|| OpenFolderError::NotAbsolute.into())
}
