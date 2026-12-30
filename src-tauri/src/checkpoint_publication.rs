use oleafly_history::{Candidate, ContentHash};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::Emitter as _;

const OPERATION_LOCK_RETRY: std::time::Duration = std::time::Duration::from_millis(50);
const PUBLICATION_DRAIN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);
const PUBLICATION_DRAIN_POLL: std::time::Duration = std::time::Duration::from_millis(50);
const PUBLICATION_START_DELAY: std::time::Duration = std::time::Duration::from_millis(1500);

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckpointSkipReason {
    StorageUnavailable,
    IncompleteCapture,
    HistoryFull,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CheckpointPublicationOutcome {
    Unchanged,
    Published {
        snapshot_root: String,
        created: bool,
    },
    PublishedDurabilityUncertain {
        snapshot_root: String,
        created: bool,
    },
    Failed,
    Paused {
        files: u64,
        bytes: u64,
    },
    Skipped {
        reason: CheckpointSkipReason,
        message: String,
        suggestion: String,
    },
}

impl CheckpointPublicationOutcome {
    fn skipped(
        reason: CheckpointSkipReason,
        message: impl Into<String>,
        suggestion: impl Into<String>,
    ) -> Self {
        Self::Skipped {
            reason,
            message: message.into(),
            suggestion: suggestion.into(),
        }
    }
}

#[derive(Debug, Eq, PartialEq)]
struct AdapterFailure {
    reason: Option<CheckpointSkipReason>,
    detail: String,
}

impl AdapterFailure {
    fn incomplete(detail: impl Into<String>) -> Self {
        Self {
            reason: Some(CheckpointSkipReason::IncompleteCapture),
            detail: detail.into(),
        }
    }

    fn silent(detail: impl Into<String>) -> Self {
        Self {
            reason: None,
            detail: detail.into(),
        }
    }
}

fn ensure_checkpoint_not_cancelled(
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<(), AdapterFailure> {
    if cancel.is_some_and(crate::state::CompileCancel::is_requested) {
        return Err(AdapterFailure::silent(
            "checkpoint publication was cancelled",
        ));
    }
    Ok(())
}

struct CheckpointCancelScope<'a> {
    cancel: Option<&'a crate::state::CompileCancel>,
}

impl<'a> CheckpointCancelScope<'a> {
    fn new(cancel: Option<&'a crate::state::CompileCancel>) -> Self {
        if let Some(cancel) = cancel {
            cancel.begin();
        }
        Self { cancel }
    }
}

impl Drop for CheckpointCancelScope<'_> {
    fn drop(&mut self) {
        if let Some(cancel) = self.cancel {
            let _ = cancel.detach();
        }
    }
}

fn outcome_from_failure(failure: AdapterFailure) -> CheckpointPublicationOutcome {
    match failure.reason {
        None => CheckpointPublicationOutcome::Failed,
        Some(CheckpointSkipReason::IncompleteCapture) => CheckpointPublicationOutcome::skipped(
            CheckpointSkipReason::IncompleteCapture,
            format!("Checkpoint not saved. {}", failure.detail),
            "Check the affected files and folder permissions, then compile again.",
        ),
        Some(CheckpointSkipReason::HistoryFull) => CheckpointPublicationOutcome::skipped(
            CheckpointSkipReason::HistoryFull,
            "Checkpoint not saved. This project's version history is full.",
            "Delete older checkpoints, then compile again.",
        ),
        Some(reason @ CheckpointSkipReason::StorageUnavailable) => {
            CheckpointPublicationOutcome::skipped(
                reason,
                "Checkpoint not saved. Checkpoint storage is full or not writable.",
                "Free some disk space or check folder permissions, then compile again.",
            )
        }
    }
}

fn current_checkpoint_matches(
    project_id: &str,
    walk: &crate::checkpoint_capture::ProjectWalk,
) -> bool {
    let Ok(Some(store_path)) = crate::paths::existing_checkpoint_store_dir(project_id) else {
        return false;
    };
    let Ok(Some(store)) = oleafly_history::Store::open_existing(store_path) else {
        return false;
    };
    let Ok(Some(checkpoint)) = store.current_checkpoint() else {
        return false;
    };
    let Ok(Some(files)) = store.checkpoint_files(&checkpoint.snapshot_root) else {
        return false;
    };
    walk.matches_checkpoint(&files)
        || crate::pdf_sync::rebuilt_since_restore(project_id, &checkpoint.snapshot_root)
            .is_some_and(|pdf| walk.matches_checkpoint_except(&files, Some(&pdf)))
}

fn history_failure(context: &str, error: oleafly_history::HistoryError) -> AdapterFailure {
    AdapterFailure {
        reason: skip_reason(&error),
        detail: format!("{context}: {error}"),
    }
}

fn capture_failure(error: oleafly_history::HistoryError) -> AdapterFailure {
    let cancelled = matches!(error, oleafly_history::HistoryError::PublicationCancelled);
    let mut failure = history_failure("inputs could not be sealed", error);
    if failure.reason.is_none() && !cancelled {
        failure.reason = Some(CheckpointSkipReason::IncompleteCapture);
    }
    failure
}

fn skip_reason(error: &oleafly_history::HistoryError) -> Option<CheckpointSkipReason> {
    if matches!(error, oleafly_history::HistoryError::HistoryFull) {
        return Some(CheckpointSkipReason::HistoryFull);
    }
    if let oleafly_history::HistoryError::Io(io) = error {
        if matches!(
            io.kind(),
            std::io::ErrorKind::PermissionDenied
                | std::io::ErrorKind::StorageFull
                | std::io::ErrorKind::QuotaExceeded
                | std::io::ErrorKind::ReadOnlyFilesystem
        ) {
            return Some(CheckpointSkipReason::StorageUnavailable);
        }
    }
    let text = error.to_string().to_ascii_lowercase();
    let full_or_locked = text.contains("no space left")
        || text.contains("disk is full")
        || text.contains("not enough space")
        || text.contains("read-only file system")
        || text.contains("permission denied");
    full_or_locked.then_some(CheckpointSkipReason::StorageUnavailable)
}

#[derive(Clone)]
pub(crate) struct PublicationRequest {
    pub project_id: String,
    pub project_root: PathBuf,
    pub engine_name: String,
    pub main_document: String,
    pub toolchain_identity: String,
    pub compiled_pdf: Option<crate::pdf_sync::CompiledPdf>,
}

pub(crate) const PUBLICATION_EVENT: &str = "checkpoint:publication";

#[derive(Clone, Serialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
enum PublicationPhase<'a> {
    Started,
    Finished {
        outcome: &'a CheckpointPublicationOutcome,
    },
}

#[derive(Clone, Serialize)]
struct PublicationEvent<'a> {
    project_id: &'a str,
    main_document: &'a str,
    #[serde(flatten)]
    phase: PublicationPhase<'a>,
}

#[derive(Default)]
struct PublicationLane {
    in_flight: Option<crate::state::CompileCancel>,
    successor: Option<PublicationRequest>,
}

struct PublicationRegistry {
    lanes: Mutex<HashMap<String, PublicationLane>>,
    idle: std::sync::Condvar,
}

fn publication_registry() -> &'static PublicationRegistry {
    static REGISTRY: OnceLock<PublicationRegistry> = OnceLock::new();
    REGISTRY.get_or_init(|| PublicationRegistry {
        lanes: Mutex::new(HashMap::new()),
        idle: std::sync::Condvar::new(),
    })
}

fn lock_publication_lanes() -> std::sync::MutexGuard<'static, HashMap<String, PublicationLane>> {
    publication_registry()
        .lanes
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn stop_in_flight_publication(lane: &mut PublicationLane) {
    if let Some(pid) = lane
        .in_flight
        .as_ref()
        .and_then(crate::state::CompileCancel::request)
    {
        tauri::async_runtime::spawn(crate::proc::terminate_process_tree(pid));
    }
}

fn admit_publication(
    request: PublicationRequest,
) -> Option<(PublicationRequest, crate::state::CompileCancel)> {
    let mut lanes = lock_publication_lanes();
    let lane = lanes.entry(request.project_id.clone()).or_default();
    if lane.in_flight.is_some() {
        stop_in_flight_publication(lane);
        lane.successor = Some(request);
        return None;
    }
    let cancel = crate::state::CompileCancel::default();
    cancel.begin();
    lane.in_flight = Some(cancel.clone());
    Some((request, cancel))
}

fn finish_publication(
    project_id: &str,
    finished: &crate::state::CompileCancel,
) -> Option<(PublicationRequest, crate::state::CompileCancel)> {
    let registry = publication_registry();
    let mut lanes = registry
        .lanes
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let _ = finished.detach();
    let next = lanes.get_mut(project_id).and_then(|lane| {
        lane.successor.take().map(|request| {
            let cancel = crate::state::CompileCancel::default();
            cancel.begin();
            lane.in_flight = Some(cancel.clone());
            (request, cancel)
        })
    });
    if next.is_none() {
        lanes.remove(project_id);
        registry.idle.notify_all();
    }
    next
}

#[cfg(test)]
fn lane_successor_document(project_id: &str) -> Option<String> {
    lock_publication_lanes()
        .get(project_id)
        .and_then(|lane| lane.successor.as_ref())
        .map(|request| request.main_document.clone())
}

fn request_publication_cancel(
    lanes: &mut HashMap<String, PublicationLane>,
    project_id: &str,
) -> bool {
    let Some(lane) = lanes.get_mut(project_id) else {
        return false;
    };
    lane.successor = None;
    stop_in_flight_publication(lane);
    true
}

pub(crate) fn cancel_project_publications(project_id: &str) {
    let mut lanes = lock_publication_lanes();
    request_publication_cancel(&mut lanes, project_id);
}

pub(crate) fn cancel_project_publications_and_wait(project_id: &str) {
    let registry = publication_registry();
    let deadline = std::time::Instant::now() + PUBLICATION_DRAIN_TIMEOUT;
    let mut lanes = registry
        .lanes
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    while request_publication_cancel(&mut lanes, project_id) {
        let now = std::time::Instant::now();
        if now >= deadline {
            return;
        }
        lanes = registry
            .idle
            .wait_timeout(lanes, (deadline - now).min(PUBLICATION_DRAIN_POLL))
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .0;
    }
}

fn emit_publication_phase<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    request: &PublicationRequest,
    phase: PublicationPhase<'_>,
) {
    let _ = app.emit(
        PUBLICATION_EVENT,
        PublicationEvent {
            project_id: &request.project_id,
            main_document: &request.main_document,
            phase,
        },
    );
}

#[cfg(debug_assertions)]
fn trace_lane(project_id: &str, phase: &str) {
    eprintln!("checkpoint: {project_id} {phase}");
}

#[cfg(not(debug_assertions))]
fn trace_lane(_project_id: &str, _phase: &str) {}

async fn run_publication_lane<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    mut request: PublicationRequest,
    mut cancel: crate::state::CompileCancel,
) {
    loop {
        if checkpoints_are_enabled().await {
            publish_once(&app, &request, &cancel).await;
        } else if wait_for_lane_start(&cancel, PUBLICATION_START_DELAY).await {
            sync_compiled_pdf(&app, &request).await;
        }
        match finish_publication(&request.project_id, &cancel) {
            Some((next_request, next_cancel)) => {
                request = next_request;
                cancel = next_cancel;
            }
            None => return,
        }
    }
}

/// Returns whether a newer compile has already replaced this one's PDF.
async fn sync_compiled_pdf<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    request: &PublicationRequest,
) -> bool {
    let Some(compiled) = request.compiled_pdf.clone() else {
        return false;
    };
    crate::pdf_sync::sync_in_background(app, &request.project_id, &request.main_document, compiled)
        .await
}

/// Returns whether this version is still the one to save. A newer compile that
/// succeeds cancels it and saves its own, with the PDF that belongs to it. When
/// the newer compile fails, this one goes ahead.
async fn outlasts_newer_compile<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cancel: &crate::state::CompileCancel,
) -> bool {
    use tauri::Manager as _;
    if let Some(state) = app.try_state::<crate::state::AppState>() {
        while !cancel.is_requested() && state.compile_lock.try_lock().is_err() {
            tokio::time::sleep(PUBLICATION_DRAIN_POLL).await;
        }
    }
    !cancel.is_requested()
}

async fn publish_once<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    request: &PublicationRequest,
    cancel: &crate::state::CompileCancel,
) {
    emit_publication_phase(app, request, PublicationPhase::Started);
    trace_lane(&request.project_id, "lane started");
    let mut started = std::time::Instant::now();
    let lane_started = wait_for_lane_start(cancel, PUBLICATION_START_DELAY).await
        && (!sync_compiled_pdf(app, request).await || outlasts_newer_compile(app, cancel).await);
    let result = if lane_started {
        started = std::time::Instant::now();
        attempt_publication(request, Some(cancel)).await
    } else {
        Err(AdapterFailure::silent(
            "checkpoint publication was cancelled",
        ))
    };
    let elapsed_ms = started.elapsed().as_millis();
    let gone = lane_started && result.is_err() && main_document_is_gone(request).await;
    let summary = match &result {
        Err(_) if !lane_started => "was cancelled before it started".to_owned(),
        Err(_) if gone => format!(
            "stopped after {elapsed_ms} ms: {} is no longer in the folder",
            request.main_document
        ),
        Err(failure) => format!("failed after {elapsed_ms} ms: {}", failure.detail),
        Ok(CheckpointPublicationOutcome::Published {
            snapshot_root,
            created: false,
        }) => {
            format!("matched the existing {snapshot_root} after {elapsed_ms} ms")
        }
        Ok(CheckpointPublicationOutcome::Published { snapshot_root, .. }) => {
            format!("published {snapshot_root} after {elapsed_ms} ms")
        }
        Ok(CheckpointPublicationOutcome::PublishedDurabilityUncertain {
            snapshot_root, ..
        }) => {
            format!("published {snapshot_root} after {elapsed_ms} ms with uncertain durability")
        }
        Ok(CheckpointPublicationOutcome::Paused { files, bytes }) => {
            format!("paused at {files} files and {bytes} bytes after {elapsed_ms} ms")
        }
        Ok(_) => format!("unchanged after {elapsed_ms} ms"),
    };
    let outcome = match result {
        Err(_) if gone => CheckpointPublicationOutcome::Unchanged,
        result => result.unwrap_or_else(outcome_from_failure),
    };
    let _ = crate::project::append_app_log(format!(
        "Checkpoint publication for project {} {summary}",
        request.project_id
    ));

    emit_publication_phase(
        app,
        request,
        PublicationPhase::Finished { outcome: &outcome },
    );
}

async fn main_document_is_gone(request: &PublicationRequest) -> bool {
    let main_document = request.project_root.join(&request.main_document);
    tokio::fs::symlink_metadata(main_document)
        .await
        .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
}

async fn wait_for_lane_start(
    cancel: &crate::state::CompileCancel,
    delay: std::time::Duration,
) -> bool {
    let deadline = tokio::time::Instant::now() + delay;
    while tokio::time::Instant::now() < deadline {
        if cancel.is_requested() {
            return false;
        }
        tokio::time::sleep(PUBLICATION_DRAIN_POLL).await;
    }
    !cancel.is_requested()
}

fn read_checkpoints_enabled() -> bool {
    crate::config::read_config()
        .map(|config| config.checkpoints_enabled)
        .unwrap_or(true)
}

async fn checkpoints_are_enabled() -> bool {
    tokio::task::spawn_blocking(read_checkpoints_enabled)
        .await
        .unwrap_or(true)
}

fn publication_request(
    project_id: &str,
    project_root: &Path,
    engine_name: &str,
    main_document: &str,
) -> PublicationRequest {
    PublicationRequest {
        project_id: project_id.to_owned(),
        project_root: project_root.to_path_buf(),
        engine_name: engine_name.to_owned(),
        main_document: main_document.to_owned(),
        toolchain_identity: engine_name.to_owned(),
        compiled_pdf: None,
    }
}

fn version_folder(
    project_id: &str,
    project_root: &Path,
    main_document: &str,
    text: &str,
) -> Result<tempfile::TempDir, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let folder =
        tempfile::tempdir().map_err(|error| format!("Could not prepare the version: {error}"))?;
    let walk = crate::checkpoint_capture::walk_project(project_root)?;
    for input in walk.capture_inputs()? {
        let relative = input.relative_path();
        let target = folder.path().join(relative);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("Could not prepare the version: {error}"))?;
        }
        if relative != main_document {
            let source = project_root.join(relative);
            if std::fs::hard_link(&source, &target).is_err() {
                std::fs::copy(&source, &target)
                    .map_err(|error| format!("Could not read {relative}: {error}"))?;
            }
        }
    }
    std::fs::write(folder.path().join(main_document), text)
        .map_err(|error| format!("Could not prepare the version: {error}"))?;
    Ok(folder)
}

pub(crate) async fn save_version(
    project_id: &str,
    text: Option<String>,
) -> Result<CheckpointPublicationOutcome, String> {
    let meta = crate::project::read_meta(project_id)?;
    oleafly_history::CaptureInput::explicit(meta.main_doc.clone())
        .map_err(|error| error.to_string())?;
    let project_root = crate::paths::project_dir(project_id)?;
    let folder = match text {
        None => None,
        Some(text) => {
            let (id, root, main) = (
                project_id.to_owned(),
                project_root.clone(),
                meta.main_doc.clone(),
            );
            Some(
                tokio::task::spawn_blocking(move || version_folder(&id, &root, &main, &text))
                    .await
                    .map_err(|error| format!("Could not prepare the version: {error}"))??,
            )
        }
    };
    let root = folder
        .as_ref()
        .map_or(project_root.as_path(), tempfile::TempDir::path);
    let request = publication_request(project_id, root, &meta.engine, &meta.main_doc);
    let outcome = attempt_publication(&request, None)
        .await
        .map_err(|failure| failure.detail);
    if let Some(folder) = folder {
        let _ = tokio::task::spawn_blocking(move || drop(folder)).await;
    }
    outcome
}

pub(crate) fn schedule_after_successful_compile<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    project_id: &str,
    project_root: &Path,
    engine_name: &str,
    main_document: &str,
    toolchain_identity: &str,
    compiled_pdf: Option<crate::pdf_sync::CompiledPdf>,
) {
    let request = PublicationRequest {
        toolchain_identity: toolchain_identity.to_owned(),
        compiled_pdf,
        ..publication_request(project_id, project_root, engine_name, main_document)
    };
    if let Some((request, cancel)) = admit_publication(request) {
        tauri::async_runtime::spawn(run_publication_lane(app.clone(), request, cancel));
    }
}

async fn acquire_operation_lock_cancellable(
    operation: std::sync::Arc<tokio::sync::Mutex<()>>,
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<tokio::sync::OwnedMutexGuard<()>, AdapterFailure> {
    loop {
        ensure_checkpoint_not_cancelled(cancel)?;
        match std::sync::Arc::clone(&operation).try_lock_owned() {
            Ok(guard) => return Ok(guard),
            Err(_) => tokio::time::sleep(OPERATION_LOCK_RETRY).await,
        }
    }
}

fn stage_inputs(
    store: &oleafly_history::Store,
    project_root: &Path,
    inputs: &[oleafly_history::CaptureInput],
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<Candidate, oleafly_history::HistoryError> {
    match cancel {
        Some(cancel) => store.stage_candidate_controlled(project_root, inputs, cancel),
        None => store.stage_candidate(project_root, inputs),
    }
}

fn is_missing_file(error: &oleafly_history::HistoryError) -> bool {
    matches!(error, oleafly_history::HistoryError::Io(io) if io.kind() == std::io::ErrorKind::NotFound)
}

fn stage_with_one_rewalk(
    store: &oleafly_history::Store,
    project_root: &Path,
    inputs: &[oleafly_history::CaptureInput],
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<Candidate, AdapterFailure> {
    match stage_inputs(store, project_root, inputs, cancel) {
        Ok(candidate) => Ok(candidate),
        Err(error) if is_missing_file(&error) => {
            ensure_checkpoint_not_cancelled(cancel)?;
            let remaining = crate::checkpoint_capture::walk_project(project_root)
                .map_err(AdapterFailure::incomplete)?
                .capture_inputs()
                .map_err(AdapterFailure::incomplete)?;
            stage_inputs(store, project_root, &remaining, cancel).map_err(capture_failure)
        }
        Err(error) => Err(capture_failure(error)),
    }
}

fn snapshot_evidence(
    request: &PublicationRequest,
    completed_at_unix_ms: i64,
) -> Result<oleafly_history::CompileEvidence, AdapterFailure> {
    oleafly_history::CompileEvidence::new(
        request.engine_name.as_str(),
        request.toolchain_identity.as_str(),
        request.main_document.as_str(),
        ContentHash::digest(&[]),
        completed_at_unix_ms,
    )
    .map_err(|error| AdapterFailure::silent(format!("compile evidence is invalid: {error}")))
}

async fn walk_if_changed(
    project_id: &str,
    project_root: &Path,
) -> Result<Option<crate::checkpoint_capture::ProjectWalk>, AdapterFailure> {
    let walk_project_id = project_id.to_owned();
    let walk_project_root = project_root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&walk_project_id)
            .map_err(AdapterFailure::silent)?;
        let walk = crate::checkpoint_capture::walk_project(&walk_project_root)
            .map_err(AdapterFailure::incomplete)?;
        if current_checkpoint_matches(&walk_project_id, &walk) {
            return Ok(None);
        }
        Ok(Some(walk))
    })
    .await
    .unwrap_or_else(|error| {
        Err(AdapterFailure::silent(format!(
            "the project files could not be inspected: {error}"
        )))
    })
}

async fn open_publication_store(
    project_id: &str,
) -> Result<oleafly_history::PublicationStore, AdapterFailure> {
    let store_path =
        crate::paths::checkpoint_store_dir(project_id).map_err(AdapterFailure::silent)?;
    match tokio::task::spawn_blocking(move || {
        oleafly_history::Store::try_open_for_publication(store_path)
    })
    .await
    {
        Ok(Ok(Some(publication))) => Ok(publication),
        Ok(Ok(None)) => Err(AdapterFailure::silent(
            "another process is already publishing this project's checkpoint",
        )),
        Ok(Err(error)) => Err(history_failure(
            "checkpoint storage could not be opened",
            error,
        )),
        Err(error) => Err(AdapterFailure::silent(format!(
            "checkpoint storage task failed: {error}"
        ))),
    }
}

fn publish_outcome(
    published: oleafly_history::PublishOutcome,
    committed: oleafly_history::PublicationCommitOutcome,
    snapshot_root: String,
) -> CheckpointPublicationOutcome {
    let created = matches!(published, oleafly_history::PublishOutcome::Created(_));
    match committed {
        oleafly_history::PublicationCommitOutcome::Durable(_store) => {
            CheckpointPublicationOutcome::Published {
                snapshot_root,
                created,
            }
        }
        oleafly_history::PublicationCommitOutcome::InstalledDurabilityUncertain(_store) => {
            CheckpointPublicationOutcome::PublishedDurabilityUncertain {
                snapshot_root,
                created,
            }
        }
    }
}

async fn attempt_publication(
    request: &PublicationRequest,
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<CheckpointPublicationOutcome, AdapterFailure> {
    let _cancel_scope = CheckpointCancelScope::new(cancel);
    if publication_is_linked(&request.project_id).await? {
        return attempt_linked_publication(request, cancel).await;
    }
    let project_id = request.project_id.as_str();
    let project_root = request.project_root.as_path();
    let operation = crate::checkpoints::checkpoint_operation_lock(project_id)
        .map_err(AdapterFailure::silent)?;
    let _operation = acquire_operation_lock_cancellable(operation, cancel).await?;
    trace_lane(project_id, "operation lock acquired");
    let Some(walk) = walk_if_changed(project_id, project_root).await? else {
        return Ok(CheckpointPublicationOutcome::Unchanged);
    };
    trace_lane(project_id, "sources differ from the current checkpoint");
    let inputs = walk.capture_inputs().map_err(AdapterFailure::incomplete)?;
    let completed_at_unix_ms = completed_at_now();
    ensure_checkpoint_not_cancelled(cancel)?;
    let publication = open_publication_store(project_id).await?;
    trace_lane(project_id, "store opened");
    let seal_project_root = project_root.to_path_buf();
    seal_and_publish(
        request,
        publication,
        completed_at_unix_ms,
        cancel,
        move |store, cancel| stage_with_one_rewalk(store, &seal_project_root, &inputs, cancel),
    )
    .await
}

fn completed_at_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

async fn seal_and_publish<F>(
    request: &PublicationRequest,
    publication: oleafly_history::PublicationStore,
    completed_at_unix_ms: i64,
    cancel: Option<&crate::state::CompileCancel>,
    stage: F,
) -> Result<CheckpointPublicationOutcome, AdapterFailure>
where
    F: FnOnce(
            &oleafly_history::Store,
            Option<&crate::state::CompileCancel>,
        ) -> Result<Candidate, AdapterFailure>
        + Send
        + 'static,
{
    let project_id = request.project_id.as_str();
    let seal_store = publication.store().clone();
    let seal_project_id = project_id.to_owned();
    let seal_cancel = cancel.cloned();
    let candidate = match tokio::task::spawn_blocking(move || {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&seal_project_id)
            .map_err(AdapterFailure::silent)?;
        ensure_checkpoint_not_cancelled(seal_cancel.as_ref())?;
        let candidate = stage(&seal_store, seal_cancel.as_ref())?;
        if let Err(error) = ensure_checkpoint_not_cancelled(seal_cancel.as_ref()) {
            drop(candidate);
            return Err(error);
        }
        Ok(candidate)
    })
    .await
    {
        Ok(Ok(candidate)) => candidate,
        Ok(Err(error)) => {
            let _ = tokio::task::spawn_blocking(move || drop(publication)).await;
            return Err(error);
        }
        Err(error) => {
            let _ = tokio::task::spawn_blocking(move || drop(publication)).await;
            return Err(AdapterFailure::silent(format!(
                "checkpoint input sealing task failed: {error}"
            )));
        }
    };
    trace_lane(project_id, "publishing");
    let snapshot_root = candidate.snapshot_root().to_string();
    let evidence = match snapshot_evidence(request, completed_at_unix_ms) {
        Ok(evidence) => evidence,
        Err(error) => {
            let _ = tokio::task::spawn_blocking(move || {
                drop(candidate);
                drop(publication);
            })
            .await;
            return Err(error);
        }
    };
    let publish_cancel = cancel.cloned();
    match tokio::task::spawn_blocking(move || {
        ensure_checkpoint_not_cancelled(publish_cancel.as_ref())?;
        let result = if let Some(cancel) = publish_cancel.as_ref() {
            publication.publish_controlled(candidate, evidence, cancel)
        } else {
            publication.publish(candidate, evidence)
        };
        result.map_err(|error| history_failure("the checkpoint could not be published", error))
    })
    .await
    {
        Ok(Ok((published, committed))) => Ok(publish_outcome(published, committed, snapshot_root)),
        Ok(Err(error)) => Err(error),
        Err(error) => Err(AdapterFailure::silent(format!(
            "checkpoint storage task failed: {error}"
        ))),
    }
}

async fn publication_is_linked(project_id: &str) -> Result<bool, AdapterFailure> {
    let project_id = project_id.to_owned();
    tokio::task::spawn_blocking(move || crate::project_location::kind_of(&project_id))
        .await
        .map_err(|error| {
            AdapterFailure::silent(format!("checkpoint storage task failed: {error}"))
        })?
        .map(|kind| kind == crate::project_location::ProjectKind::Linked)
        .map_err(AdapterFailure::silent)
}

enum LinkedPreparation {
    Unchanged,
    Paused(crate::checkpoint_capture::CapturePause),
    Changed {
        location: crate::project_location::ProjectLocation,
        policy: crate::checkpoint_capture::LinkedCapturePolicy,
        inputs: Vec<oleafly_history::CaptureInput>,
    },
}

fn linked_capture_policy(
    request: &PublicationRequest,
    root: &Path,
) -> crate::checkpoint_capture::LinkedCapturePolicy {
    let mut forced = std::collections::BTreeSet::from([request.main_document.clone()]);
    if let Ok(meta) = crate::project::read_meta(&request.project_id) {
        forced.extend(
            meta.pdf_sync
                .as_ref()
                .and_then(oleafly_core::pdf_sync::PdfSync::active_target)
                .map(str::to_owned),
        );
    }
    if request.engine_name == "latexmk" {
        if let Ok(Some(build)) = crate::paths::existing_build_dir(&request.project_id) {
            let recorder = build.join(format!("{}.fls", crate::paths::ENTRY_STEM));
            forced.extend(crate::checkpoint_capture::recorded_inputs_in(
                &recorder, root,
            ));
        }
    }
    if oleafly_core::Engine::named(&request.engine_name) == Some(oleafly_core::Engine::Typst) {
        if let Ok(Some(build)) = crate::paths::existing_build_dir(&request.project_id) {
            forced.extend(crate::typst_options::recorded_dependencies(&build, root));
        }
    }
    crate::checkpoint_capture::LinkedCapturePolicy::new(forced)
}

fn capture_linked_folder(
    location: &crate::project_location::ProjectLocation,
    policy: &crate::checkpoint_capture::LinkedCapturePolicy,
) -> Result<crate::checkpoint_capture::LinkedCapture, AdapterFailure> {
    crate::checkpoint_capture::walk_linked_folder(
        &location.root,
        location.sidecar_manifest_path().as_deref(),
        policy,
    )
    .map_err(AdapterFailure::silent)
}

fn prepare_linked_publication(
    request: &PublicationRequest,
) -> Result<LinkedPreparation, AdapterFailure> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&request.project_id)
        .map_err(AdapterFailure::silent)?;
    let location = crate::project_location::locate(&request.project_id)
        .map_err(|error| AdapterFailure::silent(String::from(error)))?;
    if location.kind != crate::project_location::ProjectKind::Linked {
        return Err(AdapterFailure::silent(
            "the project is no longer a folder opened in place",
        ));
    }
    let policy = linked_capture_policy(request, &location.root);
    let capture = capture_linked_folder(&location, &policy)?;
    crate::checkpoint_capture::record_capture_notice(&location, &capture.notice);
    if let Some(pause) = capture.notice.paused.clone() {
        return Ok(LinkedPreparation::Paused(pause));
    }
    if current_checkpoint_matches(&request.project_id, &capture.walk) {
        return Ok(LinkedPreparation::Unchanged);
    }
    let inputs = capture.capture_inputs().map_err(AdapterFailure::silent)?;
    Ok(LinkedPreparation::Changed {
        location,
        policy,
        inputs,
    })
}

fn stage_linked_inputs(
    store: &oleafly_history::Store,
    root: &Path,
    inputs: &[oleafly_history::CaptureInput],
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<Candidate, oleafly_history::HistoryError> {
    match cancel {
        Some(cancel) => store.stage_detached_candidate_controlled(root, inputs, cancel),
        None => store.stage_detached_candidate(root, inputs),
    }
}

fn stage_linked_with_one_rewalk(
    store: &oleafly_history::Store,
    location: &crate::project_location::ProjectLocation,
    policy: &crate::checkpoint_capture::LinkedCapturePolicy,
    inputs: &[oleafly_history::CaptureInput],
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<Candidate, AdapterFailure> {
    match stage_linked_inputs(store, &location.root, inputs, cancel) {
        Ok(candidate) => Ok(candidate),
        Err(error) if is_missing_file(&error) => {
            ensure_checkpoint_not_cancelled(cancel)?;
            let capture = capture_linked_folder(location, policy)?;
            if capture.notice.paused.is_some() {
                return Err(AdapterFailure::silent(
                    "the folder grew past the history limit while it was saved",
                ));
            }
            let remaining = capture.capture_inputs().map_err(AdapterFailure::silent)?;
            stage_linked_inputs(store, &location.root, &remaining, cancel)
                .map_err(|error| history_failure("inputs could not be sealed", error))
        }
        Err(error) => Err(history_failure("inputs could not be sealed", error)),
    }
}

async fn attempt_linked_publication(
    request: &PublicationRequest,
    cancel: Option<&crate::state::CompileCancel>,
) -> Result<CheckpointPublicationOutcome, AdapterFailure> {
    let project_id = request.project_id.as_str();
    let operation = crate::checkpoints::checkpoint_operation_lock(project_id)
        .map_err(AdapterFailure::silent)?;
    let _operation = acquire_operation_lock_cancellable(operation, cancel).await?;
    trace_lane(project_id, "operation lock acquired");
    let prepare_request = request.clone();
    let preparation =
        tokio::task::spawn_blocking(move || prepare_linked_publication(&prepare_request))
            .await
            .unwrap_or_else(|error| {
                Err(AdapterFailure::silent(format!(
                    "the project files could not be inspected: {error}"
                )))
            })?;
    let (location, policy, inputs) = match preparation {
        LinkedPreparation::Unchanged => return Ok(CheckpointPublicationOutcome::Unchanged),
        LinkedPreparation::Paused(pause) => {
            return Ok(CheckpointPublicationOutcome::Paused {
                files: pause.files,
                bytes: pause.bytes,
            })
        }
        LinkedPreparation::Changed {
            location,
            policy,
            inputs,
        } => (location, policy, inputs),
    };
    trace_lane(
        project_id,
        "folder files differ from the current checkpoint",
    );
    let completed_at_unix_ms = completed_at_now();
    ensure_checkpoint_not_cancelled(cancel)?;
    let publication = open_publication_store(project_id).await?;
    trace_lane(project_id, "store opened");
    seal_and_publish(
        request,
        publication,
        completed_at_unix_ms,
        cancel,
        move |store, cancel| {
            stage_linked_with_one_rewalk(store, &location, &policy, &inputs, cancel)
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::{Arc, Barrier};

    use oleafly_history::{
        Candidate, CaptureInput, CompileEvidence, ContentHash, HistoryError, Store,
    };
    use tempfile::tempdir;

    use super::{
        admit_publication, cancel_project_publications_and_wait, current_checkpoint_matches,
        finish_publication, lane_successor_document, outcome_from_failure, publication_request,
        read_checkpoints_enabled, schedule_after_successful_compile, AdapterFailure,
        CheckpointPublicationOutcome, CheckpointSkipReason, PublicationRequest,
    };

    fn publication_candidate(
        store: &Store,
        project: &std::path::Path,
        source: &[u8],
    ) -> (Candidate, CompileEvidence) {
        fs::write(project.join("main.typ"), source).unwrap();
        let inputs = vec![
            CaptureInput::explicit("project.json").unwrap(),
            CaptureInput::explicit("main.typ").unwrap(),
        ];
        let candidate = store.stage_candidate(project, &inputs).unwrap();
        let evidence = CompileEvidence::new(
            "typst",
            "typst-test@1",
            "main.typ",
            ContentHash::digest(b"validated-pdf"),
            1,
        )
        .unwrap();
        (candidate, evidence)
    }

    #[test]
    fn cancellation_stays_silent_but_incomplete_capture_is_actionable() {
        let cancelled = super::capture_failure(oleafly_history::HistoryError::PublicationCancelled);
        assert_eq!(cancelled.reason, None);
        let incomplete = super::capture_failure(oleafly_history::HistoryError::InvalidInput(
            "name collision".into(),
        ));
        assert_eq!(
            incomplete.reason,
            Some(CheckpointSkipReason::IncompleteCapture)
        );
        assert!(matches!(
            outcome_from_failure(incomplete),
            CheckpointPublicationOutcome::Skipped {
                reason: CheckpointSkipReason::IncompleteCapture,
                ..
            }
        ));
    }

    #[test]
    fn cancellation_and_root_publication_share_one_linearizable_cutoff() {
        for iteration in 0..24_u8 {
            let temp = tempdir().unwrap();
            let project = temp.path().join("project");
            fs::create_dir(&project).unwrap();
            fs::write(project.join("project.json"), br#"{"main":"main.typ"}"#).unwrap();
            let store = Store::open(temp.path().join("history")).unwrap();
            let (candidate, evidence) = publication_candidate(&store, &project, &[iteration]);
            let cancel = crate::state::CompileCancel::default();
            cancel.begin();
            let barrier = Arc::new(Barrier::new(2));

            let (publication, request_result) = std::thread::scope(|scope| {
                let publish_barrier = barrier.clone();
                let publish_cancel = cancel.clone();
                let publish_store = store.clone();
                let publication = scope.spawn(move || {
                    publish_barrier.wait();
                    publish_store.publish_controlled(candidate, evidence, &publish_cancel)
                });
                let cancel_barrier = barrier.clone();
                let request_cancel = cancel.clone();
                let request = scope.spawn(move || {
                    cancel_barrier.wait();
                    request_cancel.request()
                });
                (publication.join().unwrap(), request.join().unwrap())
            });
            let stopped = cancel.detach();

            match publication {
                Ok(_) => {
                    assert_eq!(request_result, None);
                    assert!(!stopped, "a stop after the cutoff must not be reported");
                    assert_eq!(store.list().unwrap().len(), 1);
                }
                Err(HistoryError::PublicationCancelled) => {
                    assert_eq!(request_result, None);
                    assert!(stopped, "the stop that won the cutoff must be reported");
                    assert!(store.list().unwrap().is_empty());
                }
                Err(error) => panic!("unexpected publication failure: {error}"),
            }
        }
    }

    #[test]
    fn first_store_install_and_stop_share_one_linearizable_cutoff() {
        for iteration in 0..24_u8 {
            let temp = tempdir().unwrap();
            let project = temp.path().join("project");
            fs::create_dir(&project).unwrap();
            fs::write(project.join("project.json"), br#"{"main":"main.typ"}"#).unwrap();
            let history = temp.path().join("history");
            let publication = Store::open_for_publication(&history).unwrap();
            let (candidate, evidence) =
                publication_candidate(publication.store(), &project, &[iteration]);
            let cancel = crate::state::CompileCancel::default();
            cancel.begin();
            let barrier = Arc::new(Barrier::new(2));

            let (published, request_result) = std::thread::scope(|scope| {
                let publish_barrier = barrier.clone();
                let publish_cancel = cancel.clone();
                let published = scope.spawn(move || {
                    publish_barrier.wait();
                    publication.publish_controlled(candidate, evidence, &publish_cancel)
                });
                let cancel_barrier = barrier.clone();
                let request_cancel = cancel.clone();
                let request = scope.spawn(move || {
                    cancel_barrier.wait();
                    request_cancel.request()
                });
                (published.join().unwrap(), request.join().unwrap())
            });
            let stopped = cancel.detach();

            match published {
                Ok(_) => {
                    assert_eq!(request_result, None);
                    assert!(!stopped, "a stop after install must not be reported");
                    assert_eq!(
                        Store::open_existing(&history)
                            .unwrap()
                            .unwrap()
                            .list()
                            .unwrap()
                            .len(),
                        1
                    );
                }
                Err(HistoryError::PublicationCancelled) => {
                    assert_eq!(request_result, None);
                    assert!(stopped, "the stop that won install must be reported");
                    assert!(!history.exists());
                    assert!(Store::open_existing(&history).unwrap().is_none());
                }
                Err(error) => panic!("unexpected first-store publication failure: {error}"),
            }
        }
    }

    #[test]
    fn the_checkpoints_switch_gates_publication_and_defaults_to_on() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());

        assert!(read_checkpoints_enabled());

        let mut config = crate::config::AppConfig {
            checkpoints_enabled: false,
            ..Default::default()
        };
        crate::config::write_config(&config).unwrap();
        assert!(!read_checkpoints_enabled());

        config.checkpoints_enabled = true;
        crate::config::write_config(&config).unwrap();
        assert!(read_checkpoints_enabled());

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn publication_outcomes_serialize_their_documented_status_shapes() {
        assert_eq!(
            serde_json::to_value(CheckpointPublicationOutcome::Unchanged).unwrap(),
            serde_json::json!({"status": "unchanged"})
        );
        assert_eq!(
            serde_json::to_value(CheckpointPublicationOutcome::Failed).unwrap(),
            serde_json::json!({"status": "failed"})
        );
        assert_eq!(
            serde_json::to_value(CheckpointPublicationOutcome::skipped(
                CheckpointSkipReason::StorageUnavailable,
                "message",
                "suggestion",
            ))
            .unwrap(),
            serde_json::json!({
                "status": "skipped",
                "reason": "storage_unavailable",
                "message": "message",
                "suggestion": "suggestion"
            })
        );
        assert_eq!(
            serde_json::to_value(CheckpointPublicationOutcome::Published {
                snapshot_root: "abc".into(),
                created: true,
            })
            .unwrap(),
            serde_json::json!({"status": "published", "snapshot_root": "abc", "created": true})
        );
    }

    #[test]
    fn a_full_or_read_only_disk_is_recognized_whatever_language_the_system_reports_in() {
        for kind in [
            std::io::ErrorKind::StorageFull,
            std::io::ErrorKind::QuotaExceeded,
            std::io::ErrorKind::ReadOnlyFilesystem,
        ] {
            let failure = super::history_failure(
                "the checkpoint could not be published",
                HistoryError::Io(std::io::Error::new(
                    kind,
                    "Auf dem Gerät ist kein Speicherplatz mehr verfügbar",
                )),
            );
            assert_eq!(
                failure.reason,
                Some(CheckpointSkipReason::StorageUnavailable),
                "{kind:?}"
            );
        }
    }

    #[test]
    fn a_full_disk_and_a_full_history_tell_the_writer_what_to_do() {
        let full = super::history_failure(
            "the checkpoint could not be published",
            HistoryError::Io(std::io::Error::other("No space left on device")),
        );
        assert_eq!(
            full.reason,
            Some(CheckpointSkipReason::StorageUnavailable),
            "{}",
            full.detail
        );
        let CheckpointPublicationOutcome::Skipped {
            reason,
            message,
            suggestion,
        } = outcome_from_failure(full)
        else {
            panic!("a full disk must tell the writer what to do");
        };
        assert_eq!(reason, CheckpointSkipReason::StorageUnavailable);
        assert_eq!(
            message,
            "Checkpoint not saved. Checkpoint storage is full or not writable."
        );
        assert_eq!(
            suggestion,
            "Free some disk space or check folder permissions, then compile again."
        );

        let unwritable = super::history_failure(
            "checkpoint storage could not be opened",
            HistoryError::Io(std::io::Error::from(std::io::ErrorKind::PermissionDenied)),
        );
        assert_eq!(
            unwritable.reason,
            Some(CheckpointSkipReason::StorageUnavailable)
        );

        let history_full = super::history_failure(
            "the checkpoint could not be published",
            HistoryError::HistoryFull,
        );
        assert_eq!(
            serde_json::to_value(outcome_from_failure(history_full)).unwrap(),
            serde_json::json!({
                "status": "skipped",
                "reason": "history_full",
                "message": "Checkpoint not saved. This project's version history is full.",
                "suggestion": "Delete older checkpoints, then compile again."
            })
        );

        let corrupt = super::history_failure(
            "inputs could not be sealed",
            HistoryError::Corrupt("the manifest row is missing".into()),
        );
        assert_eq!(corrupt.reason, None);
        assert_eq!(
            outcome_from_failure(corrupt),
            CheckpointPublicationOutcome::Failed
        );
        assert_eq!(
            outcome_from_failure(AdapterFailure::silent("the project files moved")),
            CheckpointPublicationOutcome::Failed
        );
    }

    #[test]
    fn a_cancel_scope_reports_one_stop_and_detaches_on_the_way_out() {
        super::ensure_checkpoint_not_cancelled(None).unwrap();
        let cancel = crate::state::CompileCancel::default();
        {
            let _scope = super::CheckpointCancelScope::new(Some(&cancel));
            assert_eq!(cancel.request(), None);
            let error = super::ensure_checkpoint_not_cancelled(Some(&cancel)).unwrap_err();
            assert!(error.detail.contains("cancelled"));
        }
        assert!(!cancel.is_requested());
        let _scope = super::CheckpointCancelScope::new(None);
    }

    fn lane_request(project_id: &str, generation: u64) -> PublicationRequest {
        PublicationRequest {
            project_id: project_id.to_owned(),
            project_root: std::path::PathBuf::from("/project"),
            engine_name: "typst".into(),
            main_document: format!("main-{generation}.typ"),
            toolchain_identity: "typst 0.15.1".into(),
            compiled_pdf: None,
        }
    }

    #[test]
    fn an_opened_folder_always_captures_the_synced_pdf_however_large() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);

        let request = publication_request(&record.id, &folder, "latexmk", "main.tex");
        assert!(!super::linked_capture_policy(&request, &folder)
            .forced
            .contains("Thesis.pdf"));

        crate::project::update_pdf_sync(&record.id, |sync| {
            sync.enabled = true;
            sync.stem = "Thesis".into();
            sync.path = "Thesis.pdf".into();
        })
        .unwrap();
        assert!(super::linked_capture_policy(&request, &folder)
            .forced
            .contains("Thesis.pdf"));
    }

    #[test]
    fn a_publication_request_reads_nothing_and_records_only_where_to_look() {
        let temp = tempdir().unwrap();
        let project = temp.path().join("project");
        fs::create_dir(&project).unwrap();
        let build = temp.path().join("build");
        fs::create_dir(&build).unwrap();

        let request = publication_request("lane-request", &project, "latex", "main.tex");

        assert!(fs::read_dir(&build).unwrap().next().is_none());
        assert!(fs::read_dir(&project).unwrap().next().is_none());
        assert_eq!(request.project_id, "lane-request");
        assert_eq!(request.project_root, project);
        assert_eq!(request.engine_name, "latex");
        assert_eq!(request.main_document, "main.tex");
        assert_eq!(request.toolchain_identity, "latex");
    }

    #[test]
    fn the_compile_evidence_names_the_typst_version_that_produced_it() {
        let temp = tempdir().unwrap();
        let request = PublicationRequest {
            toolchain_identity: "typst 0.13.1".into(),
            ..publication_request("identity", temp.path(), "typst", "main.typ")
        };
        let evidence = super::snapshot_evidence(&request, 1).unwrap();
        assert_eq!(evidence.engine, "typst");
        assert_eq!(evidence.toolchain_identity, "typst 0.13.1");
    }

    #[test]
    fn scheduling_a_publication_reaches_no_file_before_the_lane_is_spawned() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let temp = tempdir().unwrap();
        let data = temp.path().join("data");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project = temp.path().join("project");
        let build = project.join(".oleafly").join("build");
        fs::create_dir_all(&build).unwrap();
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let handle = app.handle().clone();
        let project_id = "lane-compile-path";
        let (_running, holder) = admit_publication(lane_request(project_id, 1)).unwrap();

        schedule_after_successful_compile(
            &handle, project_id, &project, "latex", "main.tex", "latex", None,
        );

        assert_eq!(
            lane_successor_document(project_id).as_deref(),
            Some("main.tex"),
            "the request must reach the lane"
        );
        assert!(
            !data.exists(),
            "reading the checkpoints switch on the compile path creates the data directory"
        );
        assert!(
            fs::read_dir(&build).unwrap().next().is_none(),
            "the compile path must not read or write the build directory"
        );
        assert!(
            fs::read_dir(&project)
                .unwrap()
                .filter_map(Result::ok)
                .all(|entry| entry.file_name() == ".oleafly"),
            "the compile path must not touch the project tree"
        );

        super::cancel_project_publications(project_id);
        assert!(finish_publication(project_id, &holder).is_none());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_newer_request_cancels_the_running_publication_and_becomes_its_successor() {
        let project = "lane-successor";
        let (first, cancel) = admit_publication(lane_request(project, 1)).unwrap();
        assert_eq!(first.main_document, "main-1.typ");
        assert!(!cancel.is_requested());

        assert!(admit_publication(lane_request(project, 2)).is_none());

        assert!(cancel.is_requested());
        let (next, next_cancel) = finish_publication(project, &cancel).unwrap();
        assert_eq!(next.main_document, "main-2.typ");
        assert!(!next_cancel.is_requested());
        assert!(finish_publication(project, &next_cancel).is_none());
        let (_, reopened) = admit_publication(lane_request(project, 3)).unwrap();
        assert!(finish_publication(project, &reopened).is_none());
    }

    #[test]
    fn a_third_request_replaces_the_successor_and_leaves_the_first_cancelled() {
        let project = "lane-replace-successor";
        let (_, cancel) = admit_publication(lane_request(project, 1)).unwrap();
        assert!(admit_publication(lane_request(project, 2)).is_none());
        assert!(admit_publication(lane_request(project, 3)).is_none());

        assert!(cancel.is_requested());
        let (next, next_cancel) = finish_publication(project, &cancel).unwrap();
        assert_eq!(next.main_document, "main-3.typ");
        assert!(!next_cancel.is_requested());
        assert!(finish_publication(project, &next_cancel).is_none());
    }

    #[test]
    fn cancel_and_wait_drains_the_running_publication_and_its_successor() {
        let project = "lane-drain";
        cancel_project_publications_and_wait(project);
        let (_, cancel) = admit_publication(lane_request(project, 1)).unwrap();
        assert!(admit_publication(lane_request(project, 2)).is_none());
        assert_eq!(
            lane_successor_document(project).as_deref(),
            Some("main-2.typ")
        );
        let finisher_cancel = cancel.clone();
        let finisher = std::thread::spawn(move || {
            while lane_successor_document("lane-drain").is_some() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            std::thread::sleep(std::time::Duration::from_millis(40));
            assert!(finish_publication("lane-drain", &finisher_cancel).is_none());
        });

        let started = std::time::Instant::now();
        cancel_project_publications_and_wait(project);

        assert!(started.elapsed() < std::time::Duration::from_secs(5));
        finisher.join().unwrap();
        assert_eq!(lane_successor_document(project), None);
        let (_, reopened) = admit_publication(lane_request(project, 3)).unwrap();
        assert!(finish_publication(project, &reopened).is_none());
    }

    #[test]
    fn only_an_identical_project_tree_matches_the_current_checkpoint() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());

        let project = directory.path().join("worktree");
        fs::create_dir_all(project.join("chapters")).unwrap();
        fs::write(project.join("project.json"), b"{}").unwrap();
        fs::write(project.join("main.typ"), b"main").unwrap();
        fs::write(project.join("chapters/one.typ"), b"chapter").unwrap();
        let walk_now = || crate::checkpoint_capture::walk_project(&project).unwrap();

        assert!(
            !current_checkpoint_matches("snapshot", &walk_now()),
            "a project with no store yet has nothing to match"
        );

        let store = Store::open(crate::paths::checkpoint_store_dir("snapshot").unwrap()).unwrap();
        let candidate = store
            .stage_candidate(&project, &walk_now().capture_inputs().unwrap())
            .unwrap();
        let request = publication_request("snapshot", &project, "typst", "main.typ");
        let evidence = super::snapshot_evidence(&request, 1).unwrap();
        store.publish(candidate, evidence).unwrap();
        drop(store);

        assert!(current_checkpoint_matches("snapshot", &walk_now()));

        fs::write(project.join("chapters/one.typ"), b"edited").unwrap();
        assert!(
            !current_checkpoint_matches("snapshot", &walk_now()),
            "an edited file must not read as unchanged"
        );
        fs::write(project.join("chapters/one.typ"), b"chapter").unwrap();

        fs::write(project.join("notes.md"), b"added later").unwrap();
        assert!(
            !current_checkpoint_matches("snapshot", &walk_now()),
            "a new file alone must not read as unchanged"
        );
        fs::remove_file(project.join("notes.md")).unwrap();

        fs::remove_file(project.join("chapters/one.typ")).unwrap();
        assert!(
            !current_checkpoint_matches("snapshot", &walk_now()),
            "a removed file must not read as unchanged"
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    fn seed_project(data_dir: &std::path::Path, project_id: &str) -> std::path::PathBuf {
        let project = data_dir.join("projects").join(project_id);
        let build = project.join(".oleafly").join("build");
        fs::create_dir_all(&build).unwrap();
        fs::write(project.join("project.json"), br#"{"main":"main.tex"}"#).unwrap();
        fs::write(
            build.join(format!("{}.pdf", crate::paths::ENTRY_STEM)),
            b"%PDF-1.7",
        )
        .unwrap();
        project
    }

    fn publication_runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
    }

    fn publish_checkpoint(
        runtime: &tokio::runtime::Runtime,
        project_id: &str,
        project: &std::path::Path,
        engine_name: &str,
        main_document: &str,
    ) -> CheckpointPublicationOutcome {
        runtime
            .block_on(super::attempt_publication(
                &publication_request(project_id, project, engine_name, main_document),
                None,
            ))
            .unwrap_or_else(|failure| panic!("publication failed: {}", failure.detail))
    }

    fn open_checkpoint_store(project_id: &str) -> Store {
        let store_path = crate::paths::existing_checkpoint_store_dir(project_id)
            .unwrap()
            .expect("a published project must have a checkpoint store");
        Store::open_existing(store_path)
            .unwrap()
            .expect("the checkpoint store must open")
    }

    fn newest_checkpoint_paths(project_id: &str) -> Vec<String> {
        let store = open_checkpoint_store(project_id);
        let checkpoint = store
            .latest_checkpoint()
            .unwrap()
            .expect("a checkpoint must exist");
        let mut paths = store
            .checkpoint_files(&checkpoint.snapshot_root)
            .unwrap()
            .expect("the checkpoint must list its files")
            .into_iter()
            .map(|file| file.relative_path)
            .collect::<Vec<_>>();
        paths.sort();
        paths
    }

    fn checkpoint_count(project_id: &str) -> usize {
        open_checkpoint_store(project_id).list().unwrap().len()
    }

    fn current_checkpoint_root(project_id: &str) -> String {
        open_checkpoint_store(project_id)
            .current_checkpoint()
            .unwrap()
            .expect("a current checkpoint must exist")
            .snapshot_root
            .to_string()
    }

    #[test]
    fn a_successful_compile_captures_files_the_compiler_never_read() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let runtime = publication_runtime();

        let project = seed_project(directory.path(), "capture-unread");
        fs::write(project.join("main.tex"), b"\\documentclass{article}").unwrap();
        fs::write(project.join("refs.bib"), b"@book{a,title={A}}").unwrap();
        fs::write(project.join("README.md"), b"no compiler ever reads this").unwrap();
        fs::create_dir_all(project.join("figures")).unwrap();
        fs::write(project.join("figures/unused.svg"), b"<svg/>").unwrap();

        let outcome = publish_checkpoint(&runtime, "capture-unread", &project, "latex", "main.tex");

        let CheckpointPublicationOutcome::Published { created, .. } = outcome else {
            panic!("a successful compile must publish a checkpoint: {outcome:?}");
        };
        assert!(created);
        assert_eq!(
            newest_checkpoint_paths("capture-unread"),
            vec![
                "README.md",
                "figures/unused.svg",
                "main.tex",
                "project.json",
                "refs.bib"
            ]
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    fn sync_and_publish(
        runtime: &tokio::runtime::Runtime,
        project_id: &str,
        root: &std::path::Path,
        pdf: &[u8],
        sources: &str,
    ) -> CheckpointPublicationOutcome {
        let build = crate::paths::build_dir(project_id).unwrap();
        fs::write(build.join(format!("{}.pdf", crate::paths::ENTRY_STEM)), pdf).unwrap();
        let compiled = crate::pdf_sync::CompiledPdf {
            output_id: crate::document_engine::fingerprint_compile_output(pdf),
            sources: Some(sources.to_owned()),
            kind: crate::pdf_sync::SyncedOutput::Pdf,
        };
        crate::pdf_sync::sync_compiled(project_id, "main.tex", &compiled).unwrap();
        publish_checkpoint(runtime, project_id, root, "latexmk", "main.tex")
    }

    fn a_restored_version_is_not_saved_again(project_id: &str, root: &std::path::Path) {
        let runtime = publication_runtime();
        let compile =
            |pdf: &[u8], sources: &str| sync_and_publish(&runtime, project_id, root, pdf, sources);
        let pdf_now = || fs::read(root.join("Thesis.pdf")).unwrap();
        let created = |outcome: CheckpointPublicationOutcome| {
            matches!(
                outcome,
                CheckpointPublicationOutcome::Published { created: true, .. }
            )
        };

        fs::write(root.join("main.tex"), "first").unwrap();
        assert!(created(compile(b"%PDF first, 10:00", "s1")));
        let first = current_checkpoint_root(project_id);
        fs::write(root.join("main.tex"), "second").unwrap();
        assert!(created(compile(b"%PDF second, 10:05", "s2")));
        assert!(
            created(compile(b"%PDF second, 10:06", "s2 again")),
            "without a restore, a different PDF is a change like any other"
        );
        assert_eq!(checkpoint_count(project_id), 3);

        crate::checkpoints::restore_project_checkpoint(
            project_id,
            &oleafly_history::SnapshotRoot::parse(&first).unwrap(),
            root,
        )
        .unwrap();
        assert_eq!(fs::read_to_string(root.join("main.tex")).unwrap(), "first");
        assert_eq!(pdf_now(), b"%PDF first, 10:00");

        for (pdf, sources) in [
            (&b"%PDF first, 11:00"[..], "s1 restored"),
            (&b"%PDF first, 11:05"[..], "s1 touched"),
        ] {
            assert_eq!(
                compile(pdf, sources),
                CheckpointPublicationOutcome::Unchanged
            );
            assert_eq!(pdf_now(), pdf, "the folder still gets the newest PDF");
            assert_eq!(checkpoint_count(project_id), 3);
            assert_eq!(current_checkpoint_root(project_id), first);
        }

        fs::write(root.join("main.tex"), "third").unwrap();
        assert!(created(compile(b"%PDF third, 11:10", "s3")));
        assert!(created(compile(b"%PDF third, 11:11", "s3 again")));
        assert_eq!(checkpoint_count(project_id), 5);
    }

    const SYNCED_THESIS: &str =
        r#"{"name":"Thesis","main_doc":"main.tex","engine":"latexmk","pdf_sync":{"enabled":true}}"#;

    #[test]
    fn compiling_a_restored_version_again_saves_no_duplicate() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let root = crate::paths::create_project_dir("restored-again").unwrap();
        fs::write(root.join("project.json"), SYNCED_THESIS).unwrap();

        a_restored_version_is_not_saved_again("restored-again", &root);

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn compiling_a_restored_version_of_an_opened_folder_again_saves_no_duplicate() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        // An opened folder has no title of its own, so its PDF is named after it.
        let folder = folders.path().join("Thesis");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();
        crate::project::write_meta_at(
            &location.manifest_path(),
            &serde_json::from_str(SYNCED_THESIS).unwrap(),
        )
        .unwrap();

        a_restored_version_is_not_saved_again(&record.id, &location.root);

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn an_edit_next_to_a_rebuilt_pdf_is_still_a_new_version() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let runtime = publication_runtime();
        let id = "restored-edit";
        let root = crate::paths::create_project_dir(id).unwrap();
        fs::write(root.join("project.json"), SYNCED_THESIS).unwrap();
        fs::write(root.join("main.tex"), "first").unwrap();
        sync_and_publish(&runtime, id, &root, b"%PDF 10:00", "s1");
        let first = current_checkpoint_root(id);
        crate::checkpoints::restore_project_checkpoint(
            id,
            &oleafly_history::SnapshotRoot::parse(&first).unwrap(),
            &root,
        )
        .unwrap();

        fs::write(root.join("refs.bib"), "@book{a}").unwrap();
        sync_and_publish(&runtime, id, &root, b"%PDF 10:05", "s1 restored");
        assert_eq!(checkpoint_count(id), 2);

        crate::checkpoints::restore_project_checkpoint(
            id,
            &oleafly_history::SnapshotRoot::parse(&first).unwrap(),
            &root,
        )
        .unwrap();
        fs::remove_file(root.join("refs.bib")).ok();
        fs::remove_file(root.join("Thesis.pdf")).unwrap();
        publish_checkpoint(&runtime, id, &root, "latexmk", "main.tex");
        assert_eq!(checkpoint_count(id), 3, "a deleted PDF is a change");

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_version_whose_pdf_is_being_replaced_gives_way_unless_the_newer_compile_fails() {
        use tauri::Manager as _;
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let id = "newer-compile";
        let root = crate::paths::create_project_dir(id).unwrap();
        fs::write(root.join("project.json"), SYNCED_THESIS).unwrap();
        fs::write(root.join("main.tex"), "text").unwrap();
        let build = crate::paths::build_dir(id).unwrap();
        fs::write(
            build.join(format!("{}.pdf", crate::paths::ENTRY_STEM)),
            b"%PDF half of the newer one",
        )
        .unwrap();
        let app = tauri::test::mock_builder()
            .manage(crate::state::AppState::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let request = PublicationRequest {
            compiled_pdf: Some(crate::pdf_sync::CompiledPdf {
                output_id: crate::document_engine::fingerprint_compile_output(b"%PDF older"),
                sources: Some("s1".to_owned()),
                kind: crate::pdf_sync::SyncedOutput::Pdf,
            }),
            ..publication_request(id, &root, "latexmk", "main.tex")
        };
        let saved = || {
            crate::paths::existing_checkpoint_store_dir(id)
                .unwrap()
                .map_or(0, |_| checkpoint_count(id))
        };

        for (newer_succeeds, versions) in [(true, 0), (false, 1)] {
            let cancel = crate::state::CompileCancel::default();
            cancel.begin();
            publication_runtime().block_on(async {
                let state = app.state::<crate::state::AppState>();
                let newer_compile = state.compile_lock.lock().await;
                let publishing = super::publish_once(app.handle(), &request, &cancel);
                let compiling = async {
                    tokio::time::sleep(super::PUBLICATION_START_DELAY * 2).await;
                    assert_eq!(saved(), 0, "nothing is saved while it compiles");
                    if newer_succeeds {
                        cancel.request();
                    }
                    drop(newer_compile);
                };
                tokio::join!(publishing, compiling);
            });
            assert_eq!(
                saved(),
                versions,
                "newer compile succeeds: {newer_succeeds}"
            );
        }

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_second_identical_compile_publishes_nothing() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let runtime = publication_runtime();

        let project = seed_project(directory.path(), "unchanged-second");
        fs::write(project.join("main.tex"), b"\\documentclass{article}").unwrap();

        let first = publish_checkpoint(&runtime, "unchanged-second", &project, "latex", "main.tex");
        assert!(
            matches!(first, CheckpointPublicationOutcome::Published { .. }),
            "the first compile must publish: {first:?}"
        );

        let second =
            publish_checkpoint(&runtime, "unchanged-second", &project, "latex", "main.tex");

        assert_eq!(second, CheckpointPublicationOutcome::Unchanged);
        assert_eq!(checkpoint_count("unchanged-second"), 1);

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn editing_a_file_the_compiler_never_reads_makes_a_new_checkpoint() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let runtime = publication_runtime();

        let project = seed_project(directory.path(), "unread-edit");
        fs::write(project.join("main.tex"), b"\\documentclass{article}").unwrap();
        fs::write(project.join("notes.md"), b"first draft of the notes").unwrap();

        let first = publish_checkpoint(&runtime, "unread-edit", &project, "latex", "main.tex");
        let CheckpointPublicationOutcome::Published {
            snapshot_root: first_root,
            ..
        } = first
        else {
            panic!("the first compile must publish: {first:?}");
        };

        fs::write(project.join("notes.md"), b"second draft of the notes").unwrap();
        let second = publish_checkpoint(&runtime, "unread-edit", &project, "latex", "main.tex");

        let CheckpointPublicationOutcome::Published {
            snapshot_root: second_root,
            created,
        } = second
        else {
            panic!("editing an unread file must publish a checkpoint: {second:?}");
        };
        assert!(created);
        assert_ne!(first_root, second_root);
        assert_eq!(checkpoint_count("unread-edit"), 2);

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn no_engine_or_compile_flag_prevents_a_checkpoint() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let runtime = publication_runtime();

        for (project_id, engine_name, main_document) in [
            ("gate-latex", "latex", "main.tex"),
            ("gate-latexmk", "latexmk", "main.tex"),
            ("gate-typst", "typst", "main.typ"),
            ("gate-markdown", "markdown", "main.md"),
        ] {
            let project = seed_project(directory.path(), project_id);
            fs::write(
                project.join(main_document),
                b"\\documentclass[draft]{article}\\usepackage{minted}\\write18{echo hi}\
                  \\addbibresource{refs.bib}",
            )
            .unwrap();
            fs::write(project.join("refs.bib"), b"@book{a,title={A}}").unwrap();
            fs::write(
                project
                    .join(".oleafly")
                    .join("build")
                    .join(format!("{}.bcf", crate::paths::ENTRY_STEM)),
                b"<bcf/>",
            )
            .unwrap();
            fs::create_dir_all(project.join("_minted-main")).unwrap();
            fs::write(project.join("_minted-main/one.pygtex"), b"generated").unwrap();

            let outcome =
                publish_checkpoint(&runtime, project_id, &project, engine_name, main_document);

            assert!(
                matches!(
                    outcome,
                    CheckpointPublicationOutcome::Published { created: true, .. }
                ),
                "{engine_name} must still publish a checkpoint: {outcome:?}"
            );
            assert_eq!(
                newest_checkpoint_paths(project_id),
                vec![main_document, "project.json", "refs.bib"],
                "{engine_name} must capture the sources and skip the shell-escape cache"
            );
        }

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_file_deleted_between_the_walk_and_the_seal_still_publishes_a_checkpoint() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());

        let project = seed_project(directory.path(), "vanishing-input");
        fs::write(project.join("main.tex"), b"\\documentclass{article}").unwrap();
        fs::write(
            project.join("notes.md"),
            b"deleted while the checkpoint is sealed",
        )
        .unwrap();
        let inputs = crate::checkpoint_capture::walk_project(&project)
            .unwrap()
            .capture_inputs()
            .unwrap();
        assert_eq!(inputs.len(), 3, "the walk must see the file it will lose");

        fs::remove_file(project.join("notes.md")).unwrap();
        let store =
            Store::open(crate::paths::checkpoint_store_dir("vanishing-input").unwrap()).unwrap();
        let candidate = super::stage_with_one_rewalk(&store, &project, &inputs, None)
            .unwrap_or_else(|failure| {
                panic!(
                    "a vanished file must not cost the checkpoint: {}",
                    failure.detail
                )
            });
        let request = publication_request("vanishing-input", &project, "latex", "main.tex");
        let evidence = super::snapshot_evidence(&request, 1).unwrap();
        store.publish(candidate, evidence).unwrap();
        drop(store);

        assert_eq!(
            newest_checkpoint_paths("vanishing-input"),
            vec!["main.tex", "project.json"]
        );
        assert_eq!(checkpoint_count("vanishing-input"), 1);

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_file_that_is_present_still_has_to_pass_the_stores_validation() {
        if !crate::paths::symlink_creation_is_permitted() {
            return;
        }
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());

        let project = seed_project(directory.path(), "symlinked-input");
        fs::write(project.join("main.tex"), b"\\documentclass{article}").unwrap();
        let inputs = vec![
            CaptureInput::explicit("project.json").unwrap(),
            CaptureInput::explicit("linked.tex").unwrap(),
        ];
        #[cfg(unix)]
        std::os::unix::fs::symlink(project.join("main.tex"), project.join("linked.tex")).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_file(project.join("main.tex"), project.join("linked.tex"))
            .unwrap();
        let store =
            Store::open(crate::paths::checkpoint_store_dir("symlinked-input").unwrap()).unwrap();

        let failure = super::stage_with_one_rewalk(&store, &project, &inputs, None).unwrap_err();

        assert!(
            failure.detail.contains("symbolic link"),
            "a present file must not be excused by the re-walk: {}",
            failure.detail
        );

        drop(store);
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    fn linked_folder(folders: &std::path::Path) -> (String, std::path::PathBuf) {
        let folder = folders.join("thesis");
        fs::create_dir(&folder).unwrap();
        (
            crate::linked_registry::register_folder_for_test(&folder).id,
            folder,
        )
    }

    #[test]
    fn a_linked_folder_publishes_its_sidecar_and_keeps_a_foreign_project_json_as_content() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let runtime = publication_runtime();
        let (id, folder) = linked_folder(folders.path());
        fs::write(
            folder.join("project.json"),
            br#"{"name":"nx-app","targets":{"build":{}}}"#,
        )
        .unwrap();
        fs::write(folder.join("main.tex"), b"\\documentclass{article}").unwrap();
        fs::create_dir(folder.join("node_modules")).unwrap();
        fs::write(folder.join("node_modules/pkg.js"), b"module").unwrap();
        let mut meta = crate::project::read_meta(&id).unwrap();
        meta.main_doc = "main.tex".into();
        crate::project::write_meta(&id, &meta).unwrap();
        let before = crate::linked_registry::folder_snapshot_for_test(&folder);

        let outcome = publish_checkpoint(&runtime, &id, &folder, "latex", "main.tex");

        assert!(
            matches!(
                outcome,
                CheckpointPublicationOutcome::Published { created: true, .. }
            ),
            "{outcome:?}"
        );
        assert_eq!(
            newest_checkpoint_paths(&id),
            vec![
                oleafly_history::DETACHED_MANIFEST_PATH,
                "main.tex",
                "project.json"
            ]
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            before
        );
        assert_eq!(
            publish_checkpoint(&runtime, &id, &folder, "latex", "main.tex"),
            CheckpointPublicationOutcome::Unchanged
        );
        assert!(crate::checkpoint_capture::read_capture_notice(&id).is_none());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_main_document_renamed_after_its_compile_is_no_failure() {
        use tauri::Listener as _;
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_folder(folders.path());
        fs::write(folder.join("chapter.tex"), b"\\documentclass{article}").unwrap();
        let app = tauri::test::mock_app();
        let outcomes = Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen = Arc::clone(&outcomes);
        app.listen(super::PUBLICATION_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            if payload["phase"] == "finished" {
                let status = payload["outcome"]["status"].clone();
                seen.lock().unwrap().push(status);
            }
        });

        let publish = |main_document: &str| {
            publication_runtime().block_on(super::publish_once(
                app.handle(),
                &publication_request(&id, &folder, "latex", main_document),
                &crate::state::CompileCancel::default(),
            ));
        };
        publish("main.tex");
        fs::create_dir(folder.join("main.tex")).unwrap();
        publish("main.tex");

        assert_eq!(*outcomes.lock().unwrap(), ["unchanged", "failed"]);
        let log = crate::project::read_app_log(64 * 1024).unwrap();
        assert!(
            log.contains("ms: main.tex is no longer in the folder"),
            "{log}"
        );
        assert_eq!(log.matches("failed after").count(), 1, "{log}");
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_linked_publication_reads_the_folder_locate_resolves_not_the_request_path() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let runtime = publication_runtime();
        let (id, folder) = linked_folder(folders.path());
        fs::write(folder.join("main.typ"), b"= Title").unwrap();

        let outcome = publish_checkpoint(
            &runtime,
            &id,
            &folders.path().join("not-the-folder"),
            "typst",
            "main.typ",
        );

        assert!(
            matches!(outcome, CheckpointPublicationOutcome::Published { .. }),
            "{outcome:?}"
        );
        assert_eq!(newest_checkpoint_paths(&id), vec!["main.typ"]);
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_latexmk_recorder_and_the_main_document_override_the_folder_skip_list() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let runtime = publication_runtime();
        let (id, folder) = linked_folder(folders.path());
        let root = folder.canonicalize().unwrap();
        fs::create_dir_all(folder.join("out")).unwrap();
        fs::write(folder.join("out/main.tex"), b"\\documentclass{article}").unwrap();
        fs::create_dir_all(folder.join("build")).unwrap();
        fs::write(folder.join("build/figure.pdf"), b"%PDF").unwrap();
        fs::write(folder.join("build/unused.pdf"), b"%PDF").unwrap();
        let recorder = crate::paths::build_dir(&id)
            .unwrap()
            .join(format!("{}.fls", crate::paths::ENTRY_STEM));
        fs::write(
            &recorder,
            format!(
                "PWD {}\nINPUT out/main.tex\nINPUT build/figure.pdf\n",
                root.display()
            ),
        )
        .unwrap();

        let outcome = publish_checkpoint(&runtime, &id, &folder, "latex", "out/main.tex");
        assert!(
            matches!(outcome, CheckpointPublicationOutcome::Published { .. }),
            "{outcome:?}"
        );
        assert_eq!(newest_checkpoint_paths(&id), vec!["out/main.tex"]);

        let outcome = publish_checkpoint(&runtime, &id, &folder, "latexmk", "out/main.tex");
        assert!(
            matches!(outcome, CheckpointPublicationOutcome::Published { .. }),
            "{outcome:?}"
        );
        assert_eq!(
            newest_checkpoint_paths(&id),
            vec!["build/figure.pdf", "out/main.tex"]
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_typst_dependency_list_brings_in_files_the_folder_skip_list_would_miss() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let runtime = publication_runtime();
        let (id, folder) = linked_folder(folders.path());
        fs::write(folder.join("main.typ"), b"#image(\"build/plot.svg\")").unwrap();
        fs::create_dir_all(folder.join("build")).unwrap();
        fs::write(folder.join("build/plot.svg"), b"<svg/>").unwrap();
        fs::write(folder.join("build/unused.svg"), b"<svg/>").unwrap();
        let build = crate::paths::build_dir(&id).unwrap();
        fs::write(
            crate::typst_options::dependency_file(&build),
            r#"{"inputs":["build/plot.svg","main.typ"],"outputs":[]}"#,
        )
        .unwrap();

        let outcome = publish_checkpoint(&runtime, &id, &folder, "typst", "main.typ");
        assert!(
            matches!(outcome, CheckpointPublicationOutcome::Published { .. }),
            "{outcome:?}"
        );
        let paths = newest_checkpoint_paths(&id);
        assert!(paths.contains(&"build/plot.svg".to_string()), "{paths:?}");
        assert!(
            !paths.contains(&"build/unused.svg".to_string()),
            "{paths:?}"
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_linked_folder_past_the_budget_pauses_quietly_and_records_one_notice() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let runtime = publication_runtime();
        let (id, folder) = linked_folder(folders.path());
        fs::write(folder.join("main.tex"), b"source").unwrap();
        for index in 0..21 {
            fs::File::create(folder.join(format!("scan-{index:02}.pdf")))
                .unwrap()
                .set_len(crate::checkpoint_capture::LINKED_LARGE_FILE_BYTES)
                .unwrap();
        }
        let before = crate::linked_registry::folder_snapshot_for_test(&folder);

        let outcome = publish_checkpoint(&runtime, &id, &folder, "latex", "main.tex");

        let CheckpointPublicationOutcome::Paused { files, bytes } = outcome else {
            panic!("{outcome:?}")
        };
        assert_eq!(files, 22);
        assert!(bytes > crate::checkpoint_capture::LINKED_BYTE_LIMIT);
        assert!(crate::paths::existing_checkpoint_store_dir(&id)
            .unwrap()
            .is_none());
        assert_eq!(
            crate::checkpoint_capture::read_capture_notice(&id)
                .unwrap()
                .paused
                .unwrap()
                .files,
            22
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            before
        );
        for index in 0..21 {
            fs::remove_file(folder.join(format!("scan-{index:02}.pdf"))).unwrap();
        }
        assert!(matches!(
            publish_checkpoint(&runtime, &id, &folder, "latex", "main.tex"),
            CheckpointPublicationOutcome::Published { .. }
        ));
        assert!(crate::checkpoint_capture::read_capture_notice(&id).is_none());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_paused_outcome_serializes_its_counts() {
        assert_eq!(
            serde_json::to_value(CheckpointPublicationOutcome::Paused { files: 6, bytes: 7 })
                .unwrap(),
            serde_json::json!({"status": "paused", "files": 6, "bytes": 7})
        );
    }

    #[test]
    fn a_linked_capture_failure_stays_silent() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempdir().unwrap();
        let folders = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let runtime = publication_runtime();
        let (id, folder) = linked_folder(folders.path());
        fs::write(folder.join("main.tex"), b"source").unwrap();
        let sidecar = crate::project_location::locate(&id)
            .unwrap()
            .sidecar_manifest_path()
            .unwrap();
        fs::create_dir(&sidecar).unwrap();

        let failure = runtime
            .block_on(super::attempt_publication(
                &publication_request(&id, &folder, "latex", "main.tex"),
                None,
            ))
            .unwrap_err();

        assert_eq!(failure.reason, None, "{}", failure.detail);
        assert_eq!(
            outcome_from_failure(failure),
            CheckpointPublicationOutcome::Failed
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn reverting_an_edit_reuses_the_checkpoint_it_matches() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let runtime = publication_runtime();

        let project = seed_project(directory.path(), "revert-dedupe");
        fs::write(project.join("main.tex"), b"first").unwrap();
        let first = publish_checkpoint(&runtime, "revert-dedupe", &project, "latex", "main.tex");
        let CheckpointPublicationOutcome::Published {
            snapshot_root: first_root,
            ..
        } = first
        else {
            panic!("the first compile must publish: {first:?}");
        };

        fs::write(project.join("main.tex"), b"second").unwrap();
        let second = publish_checkpoint(&runtime, "revert-dedupe", &project, "latex", "main.tex");
        let CheckpointPublicationOutcome::Published {
            snapshot_root: second_root,
            ..
        } = second
        else {
            panic!("an edit must publish: {second:?}");
        };
        assert_ne!(first_root, second_root);

        fs::write(project.join("main.tex"), b"first").unwrap();
        let reverted = publish_checkpoint(&runtime, "revert-dedupe", &project, "latex", "main.tex");

        assert_eq!(
            reverted,
            CheckpointPublicationOutcome::Published {
                snapshot_root: first_root.clone(),
                created: false,
            },
            "content already stored must not become a third checkpoint"
        );
        assert_eq!(checkpoint_count("revert-dedupe"), 2);
        assert_eq!(
            current_checkpoint_root("revert-dedupe"),
            first_root,
            "the matched checkpoint must become the current one"
        );

        let again = publish_checkpoint(&runtime, "revert-dedupe", &project, "latex", "main.tex");
        assert_eq!(
            again,
            CheckpointPublicationOutcome::Unchanged,
            "a compile that matches the current checkpoint must not seal the project again"
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }
}
