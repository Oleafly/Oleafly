//! Live pages for Typst documents: one preview server per project, fed the
//! editor's unsaved text. What it sends about the pages goes to the window as
//! it arrives, and the window draws them.

use std::collections::{BTreeMap, HashMap};
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::AppHandle;

use super::protocol::{self, CompileStatus, DocumentPoint};
use super::session::{
    self, Connection, KillSwitch, Plane, ServerProcess, ServerSpec, Tap, Timeouts,
};
use super::{lock, memory_files, tinymist_resolver, Target, REGISTRY};
use crate::app_error::AppError;

const MAX_SESSIONS: usize = 3;
const IDLE_LIMIT: Duration = Duration::from_secs(10 * 60);
const IDLE_CHECK: Duration = Duration::from_secs(30);
/// Tinymist says it compiles right after it gets a text that matters. No word
/// by then means the document doesn't read that file.
const RECOMPILE_START: Duration = Duration::from_millis(250);
const RECOMPILE_LIMIT: Duration = Duration::from_secs(120);
/// Flags that take a value and that the preview server knows too.
const SHARED_FLAGS: [&str; 4] = [
    "--font-path",
    "--input",
    "--package-path",
    "--package-cache-path",
];
const SHARED_SWITCHES: [&str; 1] = ["--ignore-system-fonts"];

struct Open {
    serial: u64,
    target: Target,
    connection: Connection,
    process: tokio::sync::Mutex<Option<ServerProcess>>,
    kill: Arc<KillSwitch>,
    messages: Channel<InvokeResponseBody>,
    touched: Mutex<Instant>,
}

static SESSIONS: LazyLock<Mutex<HashMap<String, Arc<Open>>>> = LazyLock::new(Mutex::default);
static SERIAL: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Notice {
    /// Tinymist is being downloaded or started.
    Starting,
    /// The server rested after a while without edits.
    Idle,
}

fn tell(messages: &Channel<InvokeResponseBody>, notice: &Notice) {
    if let Ok(text) = serde_json::to_string(notice) {
        let _ = messages.send(InvokeResponseBody::Json(text));
    }
}

/// The page data and the notices the window draws from. The rest of the
/// server's messages answer this side's own questions.
fn for_the_window(plane: Plane, bytes: &[u8]) -> Option<InvokeResponseBody> {
    match plane {
        Plane::Data => (bytes.starts_with(b"diff-v1,") || bytes.starts_with(b"new,"))
            .then(|| InvokeResponseBody::Raw(bytes.to_vec())),
        Plane::Control => {
            let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
            let kind = value.get("event")?.as_str()?;
            if kind != "outline" && kind != "compileStatus" {
                return None;
            }
            let mut value = value.clone();
            let fields = value.as_object_mut()?;
            let event = fields.remove("event")?;
            if let Some(status) = fields.remove("kind") {
                fields.insert("status".into(), status);
            }
            fields.insert("kind".into(), event);
            Some(InvokeResponseBody::Json(value.to_string()))
        }
    }
}

/// The document's own fonts, inputs and packages, as the PDF build has them.
fn shared_flags(compile: &[String]) -> Vec<String> {
    let mut flags = Vec::new();
    let mut arguments = compile.iter();
    while let Some(argument) = arguments.next() {
        if SHARED_SWITCHES.contains(&argument.as_str()) {
            flags.push(argument.clone());
        } else if SHARED_FLAGS.contains(&argument.as_str()) {
            if let Some(value) = arguments.next() {
                flags.extend([argument.clone(), value.clone()]);
            }
        }
    }
    flags
}

fn stopped() -> String {
    AppError::new("live_pages.stopped").into()
}

fn not_started(detail: impl std::fmt::Display) -> String {
    AppError::new("live_pages.not_started")
        .detail(detail)
        .into()
}

fn open_session(project_id: &str, serial: u64) -> Result<Arc<Open>, String> {
    lock(&SESSIONS)
        .get(project_id)
        .filter(|open| open.serial == serial)
        .cloned()
        .ok_or_else(stopped)
}

fn forget(project_id: &str, serial: u64) -> Option<Arc<Open>> {
    let mut sessions = lock(&SESSIONS);
    let current = sessions
        .get(project_id)
        .is_some_and(|open| open.serial == serial);
    current.then(|| sessions.remove(project_id)).flatten()
}

impl Open {
    fn touch(&self) {
        *lock(&self.touched) = Instant::now();
    }

    fn stop(&self) {
        self.kill.kill_now();
    }

    async fn stop_and_wait(&self) {
        let process = self.process.lock().await.take();
        if let Some(process) = process {
            process.stop(Timeouts::default().stop).await;
        }
    }

    /// Hands over texts, and waits until the document is typeset with them.
    async fn edit(
        &self,
        files: &BTreeMap<String, String>,
        removed: &[String],
    ) -> Result<Option<CompileStatus>, String> {
        self.touch();
        let receiver = self.connection.subscribe();
        if !removed.is_empty() {
            self.connection
                .send(Plane::Control, &protocol::remove_memory_files(removed))
                .await?;
        }
        if !files.is_empty() {
            self.connection
                .send(Plane::Control, &protocol::update_memory_files(files))
                .await?;
        }
        let status =
            session::wait_for_compile(receiver, Some(RECOMPILE_START), RECOMPILE_LIMIT).await?;
        self.touch();
        Ok(status)
    }
}

async fn stop_in_background(open: Arc<Open>) {
    open.stop_and_wait().await;
}

fn keep_the_newest(sessions: &mut HashMap<String, Arc<Open>>) -> Vec<Arc<Open>> {
    let mut dropped = Vec::new();
    while sessions.len() > MAX_SESSIONS {
        let oldest = sessions
            .iter()
            .min_by_key(|(_, open)| *lock(&open.touched))
            .map(|(id, _)| id.clone());
        let Some(open) = oldest.and_then(|id| sessions.remove(&id)) else {
            break;
        };
        tell(&open.messages, &Notice::Idle);
        dropped.push(open);
    }
    dropped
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
                tell(&open.messages, &Notice::Idle);
                open.stop_and_wait().await;
                return;
            }
        }
    });
}

async fn document(
    project_id: &str,
    main_doc: &str,
    offline: Option<bool>,
    variant: Option<String>,
) -> Result<(Target, Vec<String>, Vec<(String, String)>), String> {
    let unsaved = BTreeMap::new();
    let target = super::target_off_thread(project_id.to_owned(), main_doc.to_owned(), unsaved)
        .await?
        .ok_or_else(|| String::from(AppError::new("live_pages.typst_version")))?;
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let options = crate::commands::requested_compile_options(offline, None, None);
    let main =
        crate::commands::MainCompile::prepare(project_id, main_doc, variant, options).await?;
    if let Some(packages) = crate::typst_packages::installer_for(&main.options) {
        packages
            .fetch_missing(&main.project_dir.join(main_doc), &main.project_dir, &|_| {})
            .await;
    }
    let spec = main
        .spec(main_doc, &main.build_dir, main.options.clone())
        .await?;
    Ok((
        target,
        shared_flags(&spec.args),
        spec.environment.variables().to_vec(),
    ))
}

/// The build's variables, then the target's, which keep this Tinymist from
/// downloading packages.
fn environment(target: &Target, variables: Vec<(String, String)>) -> Vec<(String, OsString)> {
    variables
        .into_iter()
        .map(|(name, value)| (name, value.into()))
        .chain(target.environment.iter().cloned())
        .collect()
}

async fn start(
    program: PathBuf,
    target: Target,
    flags: Vec<String>,
    variables: Vec<(String, String)>,
    messages: Channel<InvokeResponseBody>,
) -> Result<Open, String> {
    let spec = ServerSpec {
        program,
        root: target.root.clone(),
        main: target.main.clone(),
        flags,
        environment: environment(&target, variables),
        external: crate::language_service::external::is_configured(
            crate::language_service::LanguageServiceKind::Tinymist,
        ),
    };
    let window = messages.clone();
    let tap: Tap = Arc::new(move |plane, bytes| {
        if let Some(body) = for_the_window(plane, bytes) {
            let _ = window.send(body);
        }
    });
    let record = REGISTRY.config.leftovers.clone();
    let (process, connection, _) = session::start_server(
        &spec,
        &session::reserve_ports,
        &Timeouts::default(),
        &move |switch| {
            if let Some(path) = record.clone() {
                let pid = switch.pid();
                tokio::task::spawn_blocking(move || {
                    crate::leftover_processes::remember(&path, pid)
                });
            }
        },
        Some(tap),
    )
    .await?;
    connection.send(Plane::Data, "current").await?;
    Ok(Open {
        serial: SERIAL.fetch_add(1, Ordering::SeqCst),
        target,
        connection,
        kill: process.kill_switch(),
        process: tokio::sync::Mutex::new(Some(process)),
        messages,
        touched: Mutex::new(Instant::now()),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypstLiveStarted {
    session: u64,
    /// The Tinymist version, which decides how the page data reads.
    tinymist: String,
}

/// Starts the live pages of a document. Page data and notices arrive on
/// `messages`.
#[tauri::command]
pub async fn typst_live_start(
    app: AppHandle,
    project_id: String,
    main_doc: String,
    offline: Option<bool>,
    typst_variant: Option<String>,
    messages: Channel<InvokeResponseBody>,
) -> Result<TypstLiveStarted, String> {
    let (target, flags, variables) =
        document(&project_id, &main_doc, offline, typst_variant).await?;
    let program = tinymist_resolver(app, project_id.clone())()
        .await
        .map_err(not_started)?;
    tell(&messages, &Notice::Starting);
    let tinymist = target.tinymist.clone();
    let open = start(program, target, flags, variables, messages)
        .await
        .map_err(not_started)?;
    let started = TypstLiveStarted {
        session: open.serial,
        tinymist,
    };
    let dropped = {
        let mut sessions = lock(&SESSIONS);
        let mut dropped: Vec<Arc<Open>> = sessions
            .insert(project_id.clone(), Arc::new(open))
            .into_iter()
            .collect();
        dropped.extend(keep_the_newest(&mut sessions));
        dropped
    };
    for open in dropped {
        tauri::async_runtime::spawn(stop_in_background(open));
    }
    stop_when_idle(project_id, started.session);
    Ok(started)
}

fn absolute(open: &Open, paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .filter_map(|path| {
            let relative = protocol::validate_relative(path)?;
            open.target.root.join(relative).to_str().map(str::to_owned)
        })
        .collect()
}

/// Hands over unsaved texts, and answers when the document is typeset with
/// them: `ok`, `error`, or nothing when it doesn't read those files.
#[tauri::command]
pub async fn typst_live_edit(
    project_id: String,
    session: u64,
    files: BTreeMap<String, String>,
    removed: Vec<String>,
) -> Result<Option<&'static str>, String> {
    let open = open_session(&project_id, session)?;
    let files = memory_files(&open.target.root, &files)?;
    let removed = absolute(&open, &removed);
    match open.edit(&files, &removed).await {
        Ok(status) => Ok(status.map(|status| match status {
            CompileStatus::Error => "error",
            _ => "ok",
        })),
        Err(error) => {
            if let Some(open) = forget(&project_id, session) {
                open.stop_and_wait().await;
            }
            Err(not_started(error))
        }
    }
}

/// Stops the project's live pages, or only that session of them.
#[tauri::command]
pub async fn typst_live_stop(project_id: String, session: Option<u64>) -> Result<(), String> {
    let open = match session {
        Some(session) => forget(&project_id, session),
        None => lock(&SESSIONS).remove(&project_id),
    };
    if let Some(open) = open {
        open.stop_and_wait().await;
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct LineRequest {
    path: String,
    /// The editor's text of that file.
    text: String,
    /// Counted from 1.
    line: usize,
    column: Option<usize>,
}

#[derive(Serialize)]
pub struct TypstLivePlace {
    page: usize,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Where a source line landed, from the top left of its page in points.
#[tauri::command]
pub async fn typst_live_page_of(
    project_id: String,
    session: u64,
    place: LineRequest,
) -> Result<Option<TypstLivePlace>, String> {
    let open = open_session(&project_id, session)?;
    open.touch();
    let Some(line) = place.line.checked_sub(1) else {
        return Ok(None);
    };
    let Some(path) = absolute(&open, &[place.path]).pop() else {
        return Ok(None);
    };
    let candidates = protocol::forward_candidates(&place.text, line, place.column);
    let timeouts = Timeouts::default();
    let point = open
        .connection
        .forward(&path, &candidates, timeouts.probe, timeouts.forward_budget)
        .await
        .map_err(|_| stopped())?;
    Ok(point.map(|point| {
        let rect = protocol::rect_for_jump(point);
        TypstLivePlace {
            page: usize::try_from(rect.page).unwrap_or(1).saturating_sub(1),
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
        }
    }))
}

#[derive(Serialize)]
pub struct TypstLiveSource {
    path: String,
    line: u32,
    /// In characters, the way Tinymist counts.
    character: u32,
}

#[tauri::command]
pub async fn typst_live_source_of(
    project_id: String,
    session: u64,
    page: u32,
    x: f64,
    y: f64,
) -> Result<Option<TypstLiveSource>, String> {
    if !x.is_finite() || !y.is_finite() {
        return Ok(None);
    }
    let open = open_session(&project_id, session)?;
    open.touch();
    let probes = protocol::inverse_probes(DocumentPoint {
        page: page.saturating_add(1),
        x,
        y,
    });
    let timeouts = Timeouts::default();
    let source = open
        .connection
        .inverse(&probes, timeouts.probe, timeouts.inverse_budget)
        .await
        .map_err(|_| stopped())?;
    Ok(source.and_then(|source| {
        let path =
            protocol::relative_source(std::path::Path::new(&source.filepath), &open.target.roots)?;
        Some(TypstLiveSource {
            path,
            line: source.line.saturating_add(1),
            character: source.character,
        })
    }))
}

pub(super) fn kill_all_now() {
    for (_, open) in lock(&SESSIONS).drain() {
        open.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_proxy_in_the_build_does_not_let_the_live_engine_fetch_packages() {
        let target = Target {
            project_id: "paper".into(),
            root: PathBuf::new(),
            roots: Vec::new(),
            main: PathBuf::new(),
            tinymist: "0.15.8".into(),
            environment: vec![("HTTPS_PROXY".into(), "nowhere".into())],
            missing: Default::default(),
        };
        let build = vec![("HTTPS_PROXY".into(), "http://proxy.example".into())];
        let last = environment(&target, build).pop();
        assert_eq!(last, Some(("HTTPS_PROXY".into(), "nowhere".into())));
    }

    fn text(body: Option<InvokeResponseBody>) -> Option<serde_json::Value> {
        match body? {
            InvokeResponseBody::Json(text) => serde_json::from_str(&text).ok(),
            InvokeResponseBody::Raw(_) => None,
        }
    }

    #[test]
    fn page_data_goes_to_the_window_as_it_came() {
        for message in [&b"diff-v1,\x00\x01"[..], b"new,\x02"] {
            let Some(InvokeResponseBody::Raw(bytes)) = for_the_window(Plane::Data, message) else {
                panic!("not page data");
            };
            assert_eq!(bytes, message);
        }
        assert!(for_the_window(Plane::Data, b"jump,1 2 3").is_none());
        assert!(for_the_window(Plane::Data, b"partial-rendering,true").is_none());
    }

    #[test]
    fn the_window_hears_of_the_outline_and_the_compile_status() {
        assert_eq!(
            text(for_the_window(
                Plane::Control,
                br#"{"event":"compileStatus","kind":"CompileError"}"#
            )),
            Some(serde_json::json!({"kind": "compileStatus", "status": "CompileError"}))
        );
        assert_eq!(
            text(for_the_window(
                Plane::Control,
                br#"{"event":"outline","items":[]}"#
            )),
            Some(serde_json::json!({"kind": "outline", "items": []}))
        );
        assert!(for_the_window(Plane::Control, br#"{"event":"syncEditorChanges"}"#).is_none());
        assert!(for_the_window(Plane::Control, b"not json").is_none());
    }

    #[test]
    fn the_live_pages_get_the_fonts_inputs_and_packages_of_the_pdf_build() {
        let compile: Vec<String> = [
            "--color=never",
            "compile",
            "--root",
            "/project",
            "--font-path",
            "/project/fonts",
            "--ignore-system-fonts",
            "--input",
            "draft=true",
            "--package-cache-path",
            "/cache",
            "--creation-timestamp",
            "0",
            "/project/main.typ",
            "/build/main.pdf",
        ]
        .map(str::to_owned)
        .to_vec();
        assert_eq!(
            shared_flags(&compile),
            [
                "--font-path",
                "/project/fonts",
                "--ignore-system-fonts",
                "--input",
                "draft=true",
                "--package-cache-path",
                "/cache"
            ]
        );
    }
}
