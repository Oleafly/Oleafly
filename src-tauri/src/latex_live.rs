//! Live pages for LaTeX documents: one resident engine per project, fed the
//! editor's unsaved text, that answers with the pages an edit changed.

pub(crate) mod toolchain;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use oleafly_core::engine_spec::{ENTRY_STEM, ENTRY_TEX};
use oleafly_latex_live::{
    built_bibliographies, live_entry, Diagnostic, EngineCommand, Frame, Link, LiveError,
    LiveSession, Outcome, RasterPage, SessionSpec, Severity, SourceEdit, Sources, Timeouts, View,
    REST_TEX,
};
use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri::{RunEvent, Runtime};

use crate::app_error::AppError;
use crate::document_engine::{DocumentEngineId, EngineInput};

const MAX_SESSIONS: usize = 3;
const IDLE_LIMIT: Duration = Duration::from_secs(10 * 60);
const IDLE_CHECK: Duration = Duration::from_secs(30);
const MAX_PROBLEMS: usize = 200;
const MIN_SCALE: f32 = 0.1;
const MAX_SCALE: f32 = 8.0;
const MAX_RASTER_PAGES: usize = 8;
const LIVE_REPORT_INTERVAL: Duration = Duration::from_secs(30);

struct Open {
    serial: u64,
    session: LiveSession,
    /// The document's folder inside the project, with a trailing slash.
    prefix: String,
    build_dir: PathBuf,
    problems: Mutex<Option<Vec<Problem>>>,
    touched: Mutex<Instant>,
    reported_compile: Mutex<Option<Instant>>,
}

static SESSIONS: LazyLock<Mutex<HashMap<String, Arc<Open>>>> = LazyLock::new(Mutex::default);
static SERIAL: AtomicU64 = AtomicU64::new(1);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A project path as the engine names it, from the document's folder.
fn inside(prefix: &str, path: &str) -> Option<String> {
    let relative = path.strip_prefix(prefix)?;
    let plain = !relative.is_empty()
        && relative != ENTRY_TEX
        && !relative.contains(['\\', ':'])
        && relative
            .split('/')
            .all(|part| !matches!(part, "" | "." | ".."));
    plain.then(|| relative.to_owned())
}

/// The engine's name for a file as a project path, for a file in the project.
fn project_path(prefix: &str, path: &str) -> Option<String> {
    let path = path.strip_prefix("./").unwrap_or(path);
    let named = path != ENTRY_TEX
        && !Path::new(path).is_absolute()
        && !path.split('/').any(|part| part == "..");
    named.then(|| format!("{prefix}{path}"))
}

fn stopped() -> String {
    AppError::new("live_pages.stopped").into()
}

fn explain(error: LiveError) -> String {
    match error {
        LiveError::Stopped => stopped(),
        LiveError::TimedOut => AppError::new("live_pages.timed_out").into(),
        LiveError::Start(detail) => AppError::new("live_pages.not_started")
            .detail(detail)
            .into(),
        error => AppError::new("live_pages.failed").detail(error).into(),
    }
}

impl Open {
    fn touch(&self) {
        *lock(&self.touched) = Instant::now();
    }

    /// Hands over the bibliographies the last PDF build made. Returns whether
    /// there are any.
    async fn refresh_bibliographies(&self) -> bool {
        let build_dir = self.build_dir.clone();
        let built = tokio::task::spawn_blocking(move || built_bibliographies(&build_dir))
            .await
            .unwrap_or_default();
        let any = !built.is_empty();
        for (name, text) in built {
            self.session.supply(&name, text).await;
        }
        any
    }

    async fn reply(&self, frame: Frame, rerun: Option<bool>) -> Result<Response, String> {
        let problems = problems_of(&self.prefix, self.session.diagnostics().await);
        let fresh = {
            let mut shown = lock(&self.problems);
            let fresh = shown.as_ref() != Some(&problems);
            *shown = Some(problems.clone());
            fresh
        };
        self.touch();
        encode_frame(&frame, rerun, fresh.then_some(problems)).map(Response::new)
    }
}

fn open_session(project_id: &str, serial: u64) -> Result<Arc<Open>, String> {
    lock(&SESSIONS)
        .get(project_id)
        .filter(|open| open.serial == serial)
        .cloned()
        .ok_or_else(stopped)
}

/// Runs one request, and forgets a session that can't answer another.
async fn on_session<T>(
    project_id: &str,
    open: &Arc<Open>,
    work: impl std::future::Future<Output = Result<T, LiveError>>,
) -> Result<T, String> {
    open.touch();
    let answered = work.await;
    if answered.as_ref().is_err_and(|error| !error.recoverable()) {
        forget(project_id, open.serial);
    }
    answered.map_err(explain)
}

fn forget(project_id: &str, serial: u64) {
    let mut sessions = lock(&SESSIONS);
    if sessions
        .get(project_id)
        .is_some_and(|open| open.serial == serial)
    {
        sessions.remove(project_id);
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Problem {
    severity: Severity,
    path: Option<String>,
    line: Option<usize>,
    message: String,
}

fn problems_of(prefix: &str, diagnostics: Vec<Diagnostic>) -> Vec<Problem> {
    let first_run = format!("No file {ENTRY_STEM}.");
    let mut problems: Vec<Problem> = diagnostics
        .into_iter()
        .filter(|diagnostic| {
            diagnostic.severity != Severity::Info
                && !diagnostic.message.starts_with(&first_run)
                && diagnostic.path.as_deref() != Some(REST_TEX)
        })
        .map(|diagnostic| Problem {
            severity: diagnostic.severity,
            path: diagnostic.path.and_then(|path| project_path(prefix, &path)),
            line: diagnostic.line,
            message: diagnostic.message,
        })
        .collect();
    problems.sort_by_key(|problem| problem.severity != Severity::Error);
    problems.truncate(MAX_PROBLEMS);
    problems
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PageHead<'a> {
    index: usize,
    width: f32,
    height: f32,
    links: &'a [Link],
    destinations: Vec<DestinationHead<'a>>,
}

#[derive(Serialize)]
struct DestinationHead<'a> {
    name: &'a str,
    y: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RasterHead {
    index: usize,
    /// Where the pixels go on the page as last drawn, or nothing for a whole page.
    at: Option<[u32; 2]>,
    width: u32,
    height: u32,
    bytes: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FrameHead<'a> {
    published: bool,
    page_count: usize,
    changed: &'a [usize],
    pages: Vec<PageHead<'a>>,
    rasters: Vec<RasterHead>,
    outcome: Outcome,
    aborted: Option<&'a str>,
    tail_pending: bool,
    rerun: Option<bool>,
    problems: Option<Vec<Problem>>,
    tex_ms: f64,
}

/// A little-endian `u32` length, that many bytes of JSON, then each raster's
/// RGBA rows in order.
fn encode(head: &impl Serialize, rasters: &[RasterPage]) -> Result<Vec<u8>, String> {
    let head = serde_json::to_vec(head).map_err(|error| error.to_string())?;
    let length = u32::try_from(head.len()).map_err(|error| error.to_string())?;
    let pixels: usize = rasters.iter().map(|raster| raster.data.len()).sum();
    let mut body = Vec::with_capacity(4 + head.len() + pixels);
    body.extend(length.to_le_bytes());
    body.extend(head);
    for raster in rasters {
        body.extend(raster.pixels().map_err(explain)?.2);
    }
    Ok(body)
}

fn raster_heads(rasters: &[RasterPage]) -> Result<Vec<RasterHead>, String> {
    rasters
        .iter()
        .map(|raster| {
            let (width, height, pixels) = raster.pixels().map_err(explain)?;
            Ok(RasterHead {
                index: raster.index,
                at: raster.region.map(|region| [region.x, region.y]),
                width,
                height,
                bytes: pixels.len(),
            })
        })
        .collect()
}

fn encode_frame(
    frame: &Frame,
    rerun: Option<bool>,
    problems: Option<Vec<Problem>>,
) -> Result<Vec<u8>, String> {
    let head = FrameHead {
        published: frame.published,
        page_count: frame.page_count,
        changed: &frame.changed,
        pages: frame
            .page_info
            .iter()
            .map(|page| PageHead {
                index: page.index,
                width: page.size[0],
                height: page.size[1],
                links: &page.overlay.links,
                destinations: page
                    .overlay
                    .destinations
                    .iter()
                    .map(|destination| DestinationHead {
                        name: &destination.name,
                        y: destination.y_bp,
                    })
                    .collect(),
            })
            .collect(),
        rasters: raster_heads(&frame.rasters)?,
        outcome: frame.outcome,
        aborted: frame.aborted.as_deref(),
        tail_pending: frame.tail_pending,
        rerun,
        problems,
        tex_ms: frame.tex_ms,
    };
    encode(&head, &frame.rasters)
}

#[derive(Clone, Copy, Deserialize)]
pub struct LiveView {
    first: usize,
    last: usize,
    scale: f32,
}

impl From<LiveView> for View {
    fn from(view: LiveView) -> Self {
        View {
            first: view.first,
            last: view.last,
            scale: usable_scale(view.scale),
        }
    }
}

fn usable_scale(scale: f32) -> f32 {
    if scale.is_finite() {
        scale.clamp(MIN_SCALE, MAX_SCALE)
    } else {
        1.0
    }
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct LiveSources {
    revisions: BTreeMap<String, u64>,
    edits: BTreeMap<String, SourceEdit>,
    texts: BTreeMap<String, String>,
}

impl LiveSources {
    fn inside(self, open: &Open) -> Sources {
        fn kept<T>(open: &Open, files: BTreeMap<String, T>) -> BTreeMap<String, T> {
            files
                .into_iter()
                .filter_map(|(path, value)| Some((inside(&open.prefix, &path)?, value)))
                .collect()
        }
        Sources {
            revisions: kept(open, self.revisions),
            edits: kept(open, self.edits),
            texts: kept(open, self.texts),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatexLiveStarted {
    session: u64,
    /// The last PDF build left a bibliography for the live pages.
    bibliography: bool,
}

fn folder_prefix(project_dir: &Path, compile_dir: Option<&Path>) -> String {
    compile_dir
        .and_then(|directory| directory.strip_prefix(project_dir).ok())
        .map(|relative| relative.to_string_lossy().replace('\\', "/"))
        .filter(|relative| !relative.is_empty())
        .map(|relative| format!("{relative}/"))
        .unwrap_or_default()
}

async fn open_document(
    project_id: &str,
    main_doc: &str,
    offline: Option<bool>,
    clock: u64,
) -> Result<Open, String> {
    let installed = toolchain::installed()
        .ok_or_else(|| String::from(AppError::new("live_pages.not_installed")))?;
    let (main, spec) = {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
        let options = crate::commands::requested_compile_options(offline, None, None);
        let main =
            crate::commands::MainCompile::prepare(project_id, main_doc, None, options).await?;
        if main.engine.id() != DocumentEngineId::Latex {
            return Err(AppError::new("live_pages.engine").into());
        }
        let spec = main
            .spec(main_doc, &main.build_dir, main.options.clone())
            .await?;
        (main, spec)
    };
    let EngineInput::Generated { content, .. } = &spec.input else {
        return Err(AppError::new("live_pages.engine").into());
    };
    let compile_dir = main.location.compile_search_dir(main_doc);
    let prefix = folder_prefix(&main.project_dir, compile_dir.as_deref());
    let root = if prefix.is_empty() {
        main.project_dir.clone()
    } else {
        compile_dir.unwrap_or_else(|| main.project_dir.clone())
    };
    let offline = main.options.offline;
    let mut supplied: BTreeMap<String, String> = if offline {
        BTreeMap::new()
    } else {
        oleafly_core::engine_spec::tex_default_files()
            .into_iter()
            .collect()
    };
    supplied.insert(ENTRY_TEX.to_owned(), live_entry(content, &prefix));
    let cache = toolchain::cache_dir()?;
    tokio::fs::create_dir_all(&cache)
        .await
        .map_err(|error| String::from(AppError::new("live_pages.not_started").detail(error)))?;
    let mut environment: Vec<(String, Option<std::ffi::OsString>)> =
        crate::proc::appimage_env_changes(installed.program.as_os_str(), |name| {
            std::env::var_os(name)
        })
        .into_iter()
        .map(|(name, value)| (name.to_owned(), value))
        .collect();
    environment.push((
        "TEXYON_CACHE_DIR".into(),
        Some(cache.clone().into_os_string()),
    ));
    let session = LiveSession::open(SessionSpec {
        command: EngineCommand {
            program: installed.program,
            pack: Some(installed.pack),
            working_dir: cache,
            offline,
            environment,
        },
        root: oleafly_core::plain_path(&root),
        entry: ENTRY_TEX.to_owned(),
        supplied,
        build_date: clock,
        timeouts: Timeouts::default(),
    })
    .await
    .map_err(explain)?;
    Ok(Open {
        serial: SERIAL.fetch_add(1, Ordering::SeqCst),
        session,
        prefix,
        build_dir: main.build_dir,
        problems: Mutex::default(),
        touched: Mutex::new(Instant::now()),
        reported_compile: Mutex::new(None),
    })
}

fn keep_the_newest(sessions: &mut HashMap<String, Arc<Open>>) {
    while sessions.len() > MAX_SESSIONS {
        let Some(oldest) = sessions
            .iter()
            .min_by_key(|(_, open)| *lock(&open.touched))
            .map(|(id, _)| id.clone())
        else {
            return;
        };
        if let Some(open) = sessions.remove(&oldest) {
            open.session.stop();
        }
    }
}

fn stop_when_idle(project_id: String, serial: u64) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(IDLE_CHECK).await;
            let Ok(open) = open_session(&project_id, serial) else {
                return;
            };
            if lock(&open.touched).elapsed() >= IDLE_LIMIT {
                forget(&project_id, serial);
                open.session.stop();
                return;
            }
        }
    });
}

/// Starts the live pages of a document. `clock` is the local time as
/// wall-clock seconds, for `\today`.
#[tauri::command]
pub async fn latex_live_start(
    project_id: String,
    main_doc: String,
    offline: Option<bool>,
    clock: u64,
) -> Result<LatexLiveStarted, String> {
    let open = Arc::new(open_document(&project_id, &main_doc, offline, clock).await?);
    let bibliography = open.refresh_bibliographies().await;
    let started = LatexLiveStarted {
        session: open.serial,
        bibliography,
    };
    let replaced = {
        let mut sessions = lock(&SESSIONS);
        let replaced = sessions.insert(project_id.clone(), open);
        keep_the_newest(&mut sessions);
        replaced
    };
    if let Some(old) = replaced {
        old.session.stop();
    }
    stop_when_idle(project_id, started.session);
    crate::app_usage::feature_event(
        "compile.live.texyon",
        "compile.live_start",
        "compile",
        Some(true),
        None,
        &[
            ("engine", oleafly_usage::Prop::Str("latex".into())),
            ("compiler", oleafly_usage::Prop::Str("texyon".into())),
            ("distro", oleafly_usage::Prop::Str("texyon".into())),
            ("mode", oleafly_usage::Prop::Str("live".into())),
        ],
    );
    Ok(started)
}

/// Typesets the pages in view with the editor's text.
#[tauri::command]
pub async fn latex_live_compile(
    project_id: String,
    session: u64,
    sources: LiveSources,
    view: LiveView,
) -> Result<Response, String> {
    let open = open_session(&project_id, session)?;
    let sources = sources.inside(&open);
    let started = Instant::now();
    let answered = on_session(
        &project_id,
        &open,
        open.session.compile(&sources, view.into()),
    )
    .await;
    let duration_ms = started.elapsed().as_millis() as u64;
    let ok = answered.is_ok();
    let should_report = {
        let mut last = lock(&open.reported_compile);
        let due = !ok
            || last
                .as_ref()
                .is_none_or(|t| t.elapsed() >= LIVE_REPORT_INTERVAL);
        if due {
            *last = Some(Instant::now());
        }
        due
    };
    if should_report {
        crate::app_usage::compile_finished(crate::app_usage::CompileReport {
            engine: DocumentEngineId::Latex,
            compiler: "texyon",
            distro: Some("texyon"),
            version: None,
            flavor: Some("xetex"),
            recipe: None,
            mode: "live",
            offline: false,
            shell_escape: false,
            ok,
            duration_ms,
            error_count: usize::from(!ok),
            warning_count: 0,
        });
    }
    let frame = answered?;
    open.reply(frame, None).await
}

/// Typesets the pages past the ones in view. The answer is empty when none are left.
#[tauri::command]
pub async fn latex_live_finish(project_id: String, session: u64) -> Result<Response, String> {
    let open = open_session(&project_id, session)?;
    match on_session(&project_id, &open, open.session.finish()).await? {
        Some(frame) => open.reply(frame, None).await,
        None => Ok(Response::new(Vec::new())),
    }
}

/// Typesets from the top, so section numbers, references and citations settle.
#[tauri::command]
pub async fn latex_live_pass(project_id: String, session: u64) -> Result<Response, String> {
    let open = open_session(&project_id, session)?;
    open.refresh_bibliographies().await;
    let pass = on_session(&project_id, &open, open.session.pass()).await?;
    open.reply(pass.frame, Some(pass.rerun)).await
}

#[derive(Serialize)]
struct RastersHead {
    rasters: Vec<RasterHead>,
}

#[tauri::command]
pub async fn latex_live_draw(
    project_id: String,
    session: u64,
    pages: Vec<usize>,
    scale: f32,
) -> Result<Response, String> {
    let open = open_session(&project_id, session)?;
    let pages = &pages[..pages.len().min(MAX_RASTER_PAGES)];
    let scale = usable_scale(scale);
    let rasters = on_session(&project_id, &open, open.session.raster(pages, scale)).await?;
    let head = RastersHead {
        rasters: raster_heads(&rasters)?,
    };
    encode(&head, &rasters).map(Response::new)
}

/// The pages as a PDF, for their text and outline.
#[tauri::command]
pub async fn latex_live_text(project_id: String, session: u64) -> Result<Response, String> {
    let open = open_session(&project_id, session)?;
    let pdf = on_session(&project_id, &open, open.session.snapshot(0)).await?;
    Ok(Response::new(pdf))
}

#[tauri::command]
pub async fn latex_live_cancel(project_id: String, session: u64) -> Result<(), String> {
    match open_session(&project_id, session) {
        Ok(open) => open.session.cancel().await.map_err(explain),
        Err(_) => Ok(()),
    }
}

/// Stops the project's live pages, or only that session of them.
#[tauri::command]
pub async fn latex_live_stop(project_id: String, session: Option<u64>) -> Result<(), String> {
    let open = {
        let mut sessions = lock(&SESSIONS);
        let meant = sessions
            .get(&project_id)
            .is_some_and(|open| session.is_none_or(|session| session == open.serial));
        meant.then(|| sessions.remove(&project_id)).flatten()
    };
    if let Some(open) = open {
        open.session.stop();
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePlace {
    page: usize,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Where a source line landed, from the top left of its page in points.
#[tauri::command]
pub async fn latex_live_page_of(
    project_id: String,
    session: u64,
    path: String,
    line: usize,
) -> Result<Option<LivePlace>, String> {
    let open = open_session(&project_id, session)?;
    let Some(path) = inside(&open.prefix, &path) else {
        return Ok(None);
    };
    let rect = on_session(&project_id, &open, open.session.page_of(&path, line)).await?;
    Ok(rect.map(|rect| LivePlace {
        page: rect.page_index,
        x: rect.h_bp,
        y: rect.v_bp - rect.height_bp,
        width: rect.width_bp,
        height: rect.height_bp + rect.depth_bp,
    }))
}

#[derive(Serialize)]
pub struct LiveSource {
    path: String,
    line: usize,
}

#[tauri::command]
pub async fn latex_live_source_of(
    project_id: String,
    session: u64,
    page: usize,
    x: f64,
    y: f64,
) -> Result<Option<LiveSource>, String> {
    if !x.is_finite() || !y.is_finite() {
        return Ok(None);
    }
    let open = open_session(&project_id, session)?;
    let spot = on_session(&project_id, &open, open.session.source_of(page, x, y)).await?;
    Ok(spot.and_then(|spot| {
        Some(LiveSource {
            path: project_path(&open.prefix, &spot.path)?,
            line: spot.line,
        })
    }))
}

async fn stop_all() {
    let sessions: Vec<Arc<Open>> = lock(&SESSIONS).drain().map(|(_, open)| open).collect();
    for open in &sessions {
        open.session.stop();
    }
    for open in sessions {
        for _ in 0..20 {
            if !open.session.running() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

pub fn lifecycle_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("latex-live-lifecycle")
        .on_event(|_app, event| {
            if let RunEvent::Exit = event {
                for (_, open) in lock(&SESSIONS).drain() {
                    open.session.stop();
                }
            }
        })
        .build()
}

#[cfg(test)]
mod tests;
