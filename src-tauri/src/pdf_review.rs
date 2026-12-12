mod decisions;
mod stored;

#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use oleafly_doctools::synctex::{forward_hit_exact, parse, Doc, SynctexForwardHit};
use serde::{Deserialize, Serialize};
use tauri::ipc::Response;

pub use decisions::{DecisionChange, ReviewDecision, ReviewDecisions};
pub(crate) use stored::Override;

const STORED_PDF: &str = "review.pdf";
const STORED_SYNCTEX: &str = "review.synctex.gz";
const STORED_STATE: &str = "review.json";
const KEPT_BEFORE: &str = "before.pdf";
const PROJECT_HEADER: &str = "x-oleafly-project";
const REVIEW_HEADER: &str = "x-oleafly-review";
const MAX_KEPT_PDF_BYTES: usize = 512 * 1024 * 1024;
const MAX_JSON_KEPT_PDF_BYTES: usize = 16 * 1024 * 1024;
pub(crate) const MAX_FORWARD_LINES: usize = 4_000;
const MAX_PINNED_PDF_BYTES: u64 = 512 * 1024 * 1024;

static ENABLED: AtomicBool = AtomicBool::new(false);
static OUTPUTS: Mutex<BTreeMap<String, Output>> = Mutex::new(BTreeMap::new());

#[derive(Clone, Debug, PartialEq, Eq)]
struct Output {
    started_ns: i64,
    main_document: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ReviewRef {
    #[serde(rename_all = "camelCase")]
    Turn { snapshot_id: String },
    #[serde(rename_all = "camelCase")]
    Task { task_id: String, generation: u64 },
}

impl ReviewRef {
    fn stored_side(&self) -> Side {
        match self {
            Self::Turn { .. } => Side::Before,
            Self::Task { .. } => Side::After,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Before,
    After,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StoredOrigin {
    Pinned,
    Built,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredPdf {
    pub side: Side,
    pub origin: StoredOrigin,
    pub main_document: String,
    #[serde(default)]
    pub roots: Vec<String>,
    #[serde(default)]
    pub synctex: bool,
    #[serde(default)]
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredBuild {
    pub ok: bool,
    pub stored: Option<StoredPdf>,
    pub log: String,
}

pub(crate) fn now_ns() -> i64 {
    file_clock_ns().unwrap_or_else(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| i64::try_from(elapsed.as_nanos()).unwrap_or(i64::MAX))
            .unwrap_or(0)
    })
}

#[cfg(windows)]
fn file_clock_ns() -> Option<i64> {
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
    const UNIX_EPOCH_TICKS: u64 = 116_444_736_000_000_000;
    let mut now = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    // SAFETY: GetSystemTimeAsFileTime only writes the FILETIME it is given.
    unsafe { GetSystemTimeAsFileTime(&mut now) };
    let ticks = (u64::from(now.dwHighDateTime) << 32) | u64::from(now.dwLowDateTime);
    let nanos = ticks.checked_sub(UNIX_EPOCH_TICKS)?.checked_mul(100)?;
    i64::try_from(nanos).ok()
}

#[cfg(target_os = "linux")]
fn file_clock_ns() -> Option<i64> {
    let mut now = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: clock_gettime only writes the timespec it is given.
    if unsafe { libc::clock_gettime(libc::CLOCK_REALTIME_COARSE, &mut now) } != 0 {
        return None;
    }
    let since = std::time::Duration::new(
        u64::try_from(now.tv_sec).ok()?,
        u32::try_from(now.tv_nsec).ok()?,
    );
    i64::try_from(since.as_nanos()).ok()
}

#[cfg(not(any(windows, target_os = "linux")))]
fn file_clock_ns() -> Option<i64> {
    None
}

fn log(message: String) {
    let _ = crate::project::append_app_log(message);
}

pub(crate) fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub(crate) fn note_compile(project_id: &str, main_document: &str, started_ns: i64, produced: bool) {
    let mut outputs = OUTPUTS.lock().unwrap_or_else(PoisonError::into_inner);
    if produced {
        outputs.insert(
            project_id.to_owned(),
            Output {
                started_ns,
                main_document: main_document.to_owned(),
            },
        );
    } else {
        outputs.remove(project_id);
    }
}

fn last_output(project_id: &str) -> Option<Output> {
    OUTPUTS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(project_id)
        .cloned()
}

pub(crate) fn pin_turn(project_id: &str, review: &Path, newest_source_ns: Option<i64>) {
    if !enabled() {
        return;
    }
    let (Some(newest), Some(output)) = (newest_source_ns, last_output(project_id)) else {
        return;
    };
    if newest >= output.started_ns {
        return;
    }
    if let Err(error) = pin_output(project_id, review, &output) {
        log(format!(
            "Could not keep the PDF from before a turn: {error}"
        ));
    }
}

fn modified_ns(path: &Path) -> Option<i64> {
    let modified = std::fs::symlink_metadata(path).ok()?.modified().ok()?;
    let elapsed = modified.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(elapsed.as_nanos()).ok()
}

fn written_since(path: &Path, started_ns: i64) -> bool {
    modified_ns(path).is_some_and(|modified| modified >= started_ns)
}

fn pin_output(project_id: &str, review: &Path, output: &Output) -> Result<(), String> {
    let meta = crate::project::read_meta(project_id)?;
    let Some(pdf) = crate::document_engine::existing_compiled_pdf_path(
        project_id,
        &meta.engine,
        &output.main_document,
    )?
    else {
        return Ok(());
    };
    let Ok(metadata) = std::fs::symlink_metadata(&pdf) else {
        return Ok(());
    };
    if !metadata.is_file()
        || metadata.len() > MAX_PINNED_PDF_BYTES
        || !written_since(&pdf, output.started_ns)
        || !crate::document_engine::complete_pdf_file(&pdf)
    {
        return Ok(());
    }
    copy_file(&pdf, &review.join(STORED_PDF))?;
    let synctex = pdf.with_file_name(format!(
        "{}.synctex.gz",
        oleafly_core::engine_spec::ENTRY_STEM
    ));
    let has_synctex = synctex.is_file()
        && written_since(&synctex, output.started_ns)
        && copy_file(&synctex, &review.join(STORED_SYNCTEX)).is_ok();
    let root = crate::paths::project_dir(project_id)?;
    write_state(
        review,
        &StoredPdf {
            side: Side::Before,
            origin: StoredOrigin::Pinned,
            main_document: output.main_document.clone(),
            roots: oleafly_doctools::synctex::project_roots(&root),
            synctex: has_synctex,
            size: metadata.len(),
            fingerprint: None,
        },
    )
}

pub(crate) fn copy_file(from: &Path, to: &Path) -> Result<(), String> {
    let folder = to.parent().ok_or("the review folder has no parent")?;
    std::fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    let temporary = folder.join(format!(
        ".tmp-{}-{:016x}",
        std::process::id(),
        rand::random::<u64>()
    ));
    std::fs::copy(from, &temporary).map_err(|error| error.to_string())?;
    std::fs::rename(&temporary, to).map_err(|error| {
        let _ = std::fs::remove_file(&temporary);
        error.to_string()
    })
}

fn write_state(review: &Path, state: &StoredPdf) -> Result<(), String> {
    let bytes = serde_json::to_vec(state).map_err(|error| error.to_string())?;
    crate::sandbox::atomic_write(&review.join(STORED_STATE), &bytes)
}

fn read_state(review: &Path) -> Option<StoredPdf> {
    let bytes = std::fs::read(review.join(STORED_STATE)).ok()?;
    let state: StoredPdf = serde_json::from_slice(&bytes).ok()?;
    review.join(STORED_PDF).is_file().then_some(state)
}

pub(crate) fn review_dir(project_id: &str, review: &ReviewRef) -> Result<PathBuf, String> {
    match review {
        ReviewRef::Turn { snapshot_id } => crate::agent_turns::review_dir(project_id, snapshot_id),
        ReviewRef::Task {
            task_id,
            generation,
        } => crate::research_tasks::review::review_dir(task_id, *generation),
    }
}

fn live_review_dir(project_id: &str, review: &ReviewRef) -> Result<PathBuf, String> {
    match review {
        ReviewRef::Turn { snapshot_id } => {
            crate::agent_turns::live_review_dir(project_id, snapshot_id)
        }
        ReviewRef::Task { .. } => review_dir(project_id, review),
    }
}

struct ParsedStored {
    path: PathBuf,
    stamp: (SystemTime, u64),
    doc: Arc<Doc>,
}

static PARSED: Mutex<Option<ParsedStored>> = Mutex::new(None);

fn parsed_stored(review: &Path) -> Result<Arc<Doc>, String> {
    let path = review.join(STORED_SYNCTEX);
    let metadata = std::fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("the review has no SyncTeX file".into());
    }
    let stamp = (
        metadata.modified().map_err(|error| error.to_string())?,
        metadata.len(),
    );
    if let Some(parsed) = PARSED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_ref()
        .filter(|parsed| parsed.path == path && parsed.stamp == stamp)
    {
        return Ok(Arc::clone(&parsed.doc));
    }
    if metadata.len() > oleafly_doctools::synctex::MAX_SYNCTEX_FILE_BYTES {
        return Err("the review's SyncTeX file is too large".into());
    }
    let bytes = std::fs::read(&path).map_err(|error| error.to_string())?;
    let text = oleafly_doctools::synctex::gunzip(
        &bytes,
        oleafly_doctools::synctex::MAX_SYNCTEX_FILE_BYTES,
        oleafly_doctools::synctex::MAX_SYNCTEX_TEXT_BYTES,
    )
    .map_err(|error| error.to_string())?;
    let doc = Arc::new(parse(&text));
    *PARSED.lock().unwrap_or_else(PoisonError::into_inner) = Some(ParsedStored {
        path,
        stamp,
        doc: Arc::clone(&doc),
    });
    Ok(doc)
}

pub(crate) fn forward_lines(
    doc: &Doc,
    file: &str,
    lines: &[i32],
    roots: &[String],
) -> Vec<Option<SynctexForwardHit>> {
    lines
        .iter()
        .take(MAX_FORWARD_LINES)
        .map(|line| forward_hit_exact(doc, file, *line, roots))
        .collect()
}

fn stored_forward(
    project_id: &str,
    review: &ReviewRef,
    file: &str,
    lines: &[i32],
) -> Result<Vec<Option<SynctexForwardHit>>, String> {
    let dir = review_dir(project_id, review)?;
    let state = read_state(&dir).ok_or("the review has no second PDF")?;
    if !state.synctex {
        return Ok(std::iter::repeat_with(|| None)
            .take(lines.len().min(MAX_FORWARD_LINES))
            .collect());
    }
    let doc = parsed_stored(&dir)?;
    Ok(forward_lines(&doc, file, lines, &state.roots))
}

pub(crate) fn remove_review(dir: &Path) {
    match std::fs::remove_dir_all(dir) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => log(format!("Could not remove a review folder: {error}")),
    }
}

pub(crate) fn drop_kept_pdfs(review: &Path) {
    for file in [STORED_STATE, STORED_PDF, STORED_SYNCTEX, KEPT_BEFORE] {
        let _ = std::fs::remove_file(review.join(file));
    }
    for folder in [stored::SOURCE_DIR, stored::BUILD_DIR] {
        let _ = std::fs::remove_dir_all(review.join(folder));
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("review task failed: {error}"))
}

#[tauri::command]
pub fn pdf_review_enable(enabled: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
pub async fn pdf_review_stored(
    tasks: tauri::State<'_, crate::research_tasks::ResearchTaskState>,
    project_id: String,
    review: ReviewRef,
) -> Result<Option<StoredPdf>, String> {
    let tasks = tasks.inner().clone();
    blocking(move || stored::current(&tasks, &project_id, &review)).await?
}

fn read_stored(project_id: &str, review: &ReviewRef) -> Result<Vec<u8>, String> {
    let dir = review_dir(project_id, review)?;
    read_state(&dir).ok_or("the review has no second PDF")?;
    std::fs::read(dir.join(STORED_PDF)).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn pdf_review_read_stored(
    project_id: String,
    review: ReviewRef,
) -> Result<Response, String> {
    let bytes = blocking(move || read_stored(&project_id, &review)).await??;
    Ok(Response::new(bytes))
}

pub(crate) fn keep_before(review: &Path, bytes: &[u8]) -> Result<(), String> {
    if !bytes.starts_with(b"%PDF-") {
        return Err("the earlier version isn't a PDF".into());
    }
    std::fs::create_dir_all(review).map_err(|error| error.to_string())?;
    crate::sandbox::atomic_write(&review.join(KEPT_BEFORE), bytes)
}

fn read_before(review: &Path) -> Result<Vec<u8>, String> {
    std::fs::read(review.join(KEPT_BEFORE)).map_err(|error| error.to_string())
}

fn header<'a>(headers: &'a tauri::http::HeaderMap, name: &str) -> Result<&'a str, String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("the {name} header is missing"))
}

fn kept_request(
    headers: &tauri::http::HeaderMap,
    body: &tauri::ipc::InvokeBody,
) -> Result<(String, ReviewRef, Vec<u8>), String> {
    let project_id = header(headers, PROJECT_HEADER)?.to_owned();
    let review = serde_json::from_str(header(headers, REVIEW_HEADER)?)
        .map_err(|error| format!("the review header is invalid: {error}"))?;
    let bytes = crate::ipc_body::body_bytes(body, MAX_KEPT_PDF_BYTES, MAX_JSON_KEPT_PDF_BYTES)
        .map_err(|error| format!("the earlier PDF can't be kept: {error:?}"))?;
    Ok((project_id, review, bytes.into_owned()))
}

#[tauri::command]
pub async fn pdf_review_keep_before(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let (project_id, review, bytes) = kept_request(request.headers(), request.body())?;
    blocking(move || keep_before(&live_review_dir(&project_id, &review)?, &bytes)).await?
}

#[tauri::command]
pub async fn pdf_review_read_before(
    project_id: String,
    review: ReviewRef,
) -> Result<Response, String> {
    let bytes = blocking(move || read_before(&review_dir(&project_id, &review)?)).await??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn pdf_review_forward(
    project_id: String,
    review: ReviewRef,
    file: String,
    lines: Vec<i32>,
) -> Result<Vec<Option<SynctexForwardHit>>, String> {
    blocking(move || stored_forward(&project_id, &review, &file, &lines)).await?
}

#[tauri::command]
pub async fn pdf_review_build(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    review: ReviewRef,
    main_document: String,
) -> Result<StoredBuild, String> {
    let window = crate::caller::own_window_label(&webview);
    stored::build(&app, window, &state, &project_id, &review, &main_document).await
}

#[tauri::command]
pub async fn pdf_review_decisions(
    project_id: String,
    review: ReviewRef,
) -> Result<ReviewDecisions, String> {
    blocking(move || decisions::load(&review_dir(&project_id, &review)?)).await?
}

#[tauri::command]
pub async fn pdf_review_decide(
    project_id: String,
    review: ReviewRef,
    changes: Vec<DecisionChange>,
) -> Result<ReviewDecisions, String> {
    blocking(move || decisions::apply(&live_review_dir(&project_id, &review)?, &changes)).await?
}
