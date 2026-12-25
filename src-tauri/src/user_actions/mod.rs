//! Runs the programs and scripts in a user's actions.
//!
//! A step arrives as a list of arguments and starts without a shell, so
//! nothing in a file name, a selection or an answer can add a command. The
//! folder has to be trusted, as for a terminal. Everything a step starts runs
//! in one process tree, and Stop ends all of it.

mod import;
mod programs;
mod run;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{Runtime, Webview};

use crate::app_error::AppError;
use crate::json_folder::{JsonFileEntry, JsonFolder};
use crate::trust::Capability;
pub use import::ImportSource;
pub use programs::LocatedProgram;

const FOLDER: JsonFolder = JsonFolder {
    what: "action",
    own_files: &["_state.json", "_approvals.json"],
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScriptLanguage {
    Python,
    Shell,
    Powershell,
    Node,
    R,
}

impl ScriptLanguage {
    const fn label(self) -> &'static str {
        match self {
            Self::Python => "Python",
            Self::Shell if cfg!(windows) => "Git Bash",
            Self::Shell => "bash",
            Self::Powershell => "PowerShell",
            Self::Node => "Node.js",
            Self::R => "R",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum StepStart {
    Program {
        argv: Vec<String>,
    },
    Script {
        language: ScriptLanguage,
        code: String,
        args: Vec<String>,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum StepFolder {
    Project,
    /// The folder of a file in the project.
    File {
        path: String,
    },
    Build,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepRequest {
    project_id: String,
    run_id: String,
    start: StepStart,
    folder: StepFolder,
    #[serde(default)]
    stdin: Option<String>,
    #[serde(default)]
    env: BTreeMap<String, String>,
    /// Returns everything the program prints, for a step that uses its output.
    #[serde(default)]
    capture: bool,
    #[serde(default)]
    detached: bool,
    #[serde(default)]
    limit_seconds: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputStream {
    Stdout,
    Stderr,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "event", rename_all = "lowercase")]
pub enum StepEvent {
    Output {
        stream: OutputStream,
        text: String,
    },
    Skipped {
        bytes: u64,
    },
    /// Long output reaches the window by another road than the result, so the window waits for this.
    Ended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepOutcome {
    Finished,
    Started,
    Stopped,
    TimedOut,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepResult {
    outcome: StepOutcome,
    code: Option<i32>,
    stdout: Option<String>,
    /// `stdout` was too long to return.
    too_long: bool,
}

struct ActiveRun {
    window: String,
    stop: tokio::sync::watch::Sender<bool>,
    #[cfg_attr(windows, allow(dead_code))]
    pid: Option<u32>,
}

static RUNS: Mutex<Option<HashMap<String, ActiveRun>>> = Mutex::new(None);

fn runs() -> MutexGuard<'static, Option<HashMap<String, ActiveRun>>> {
    RUNS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keeps a step in the registry while it runs, so Stop can find it.
struct RunSlot {
    run_id: String,
    stop: tokio::sync::watch::Receiver<bool>,
}

impl RunSlot {
    fn open(run_id: &str, window: &str) -> Result<Self, AppError> {
        let mut runs = runs();
        let runs = runs.get_or_insert_with(HashMap::new);
        if runs.contains_key(run_id) {
            return Err(AppError::new("actions.already_running"));
        }
        let (stop, receiver) = tokio::sync::watch::channel(false);
        runs.insert(
            run_id.to_owned(),
            ActiveRun {
                window: window.to_owned(),
                stop,
                pid: None,
            },
        );
        Ok(Self {
            run_id: run_id.to_owned(),
            stop: receiver,
        })
    }

    fn started(&self, pid: u32) {
        if let Some(run) = runs().as_mut().and_then(|runs| runs.get_mut(&self.run_id)) {
            run.pid = Some(pid);
        }
    }

    async fn stopped(&mut self) {
        // The sender lives in the registry until this slot is dropped.
        let _ = self.stop.wait_for(|stop| *stop).await;
    }
}

impl Drop for RunSlot {
    fn drop(&mut self) {
        if let Some(runs) = runs().as_mut() {
            runs.remove(&self.run_id);
        }
    }
}

fn stop_where(matches: impl Fn(&str, &ActiveRun) -> bool) {
    if let Some(runs) = runs().as_ref() {
        for (_, run) in runs.iter().filter(|(id, run)| matches(id, run)) {
            let _ = run.stop.send(true);
        }
    }
}

pub(crate) fn release_window(window: &str) {
    stop_where(|_, run| run.window == window);
}

/// A page that loads again has forgotten its runs, so nothing could stop them.
pub(crate) fn on_page_load<R: Runtime>(
    webview: &Webview<R>,
    payload: &tauri::webview::PageLoadPayload<'_>,
) {
    if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
        release_window(webview.label());
    }
}

/// The app is about to exit, so there is no time to wait for the tasks. On
/// Windows the job objects end the programs when the app's process does.
pub(crate) fn stop_all_for_quit() {
    #[cfg(unix)]
    if let Some(runs) = runs().take() {
        for pid in runs.values().filter_map(|run| run.pid) {
            if let Ok(group) = i32::try_from(pid) {
                crate::proc::signal_process_group(group, libc::SIGKILL);
            }
        }
    }
}

fn window_of<R: Runtime>(webview: &Webview<R>) -> Result<String, AppError> {
    crate::caller::own_window_label(webview)
        .filter(|label| crate::project_windows::is_project_window(label))
        .ok_or_else(|| AppError::new("actions.window"))
}

fn actions_root() -> Result<PathBuf, String> {
    Ok(crate::paths::oleafly_root()?.join("actions"))
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn actions_list() -> Result<Vec<JsonFileEntry>, String> {
    blocking(|| FOLDER.list(&actions_root()?)).await
}

#[tauri::command]
pub async fn actions_write(name: String, text: String) -> Result<(), String> {
    blocking(move || FOLDER.write(&actions_root()?, &name, &text)).await
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionFolders {
    project: String,
    /// Relative to the project when it is inside it.
    build: String,
    build_name: &'static str,
}

fn slashed(path: &Path) -> String {
    let text = path.to_string_lossy();
    if cfg!(windows) {
        text.replace('\\', "/")
    } else {
        text.into_owned()
    }
}

fn folders(project_id: &str) -> Result<ActionFolders, String> {
    let project = crate::program_locator::child_path(&crate::paths::project_dir(project_id)?);
    let build = crate::program_locator::child_path(&crate::paths::build_dir(project_id)?);
    Ok(ActionFolders {
        build: slashed(build.strip_prefix(&project).unwrap_or(&build)),
        project: slashed(&project),
        build_name: crate::paths::ENTRY_STEM,
    })
}

#[tauri::command]
pub async fn actions_folders(project_id: String) -> Result<ActionFolders, String> {
    blocking(move || folders(&project_id)).await
}

const MAX_STAMPED_BYTES: u64 = 64 * 1024 * 1024;

/// Changes when the file's content does, and is None when there is no file.
/// Only files in the project or its build folder can be asked about.
fn file_stamp(project_id: &str, path: &str) -> Result<Option<String>, String> {
    use sha2::{Digest, Sha256};
    let project = crate::paths::project_dir(project_id)?;
    let Ok(file) = project.join(path).canonicalize() else {
        return Ok(None);
    };
    let inside = |root: &Path| root.canonicalize().is_ok_and(|root| file.starts_with(root));
    let build = crate::paths::existing_build_dir(project_id)?;
    if !inside(&project) && !build.is_some_and(|build| inside(&build)) {
        return Err("the file is outside the project".into());
    }
    let metadata = std::fs::metadata(&file).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Ok(None);
    }
    if metadata.len() > MAX_STAMPED_BYTES {
        return Ok(Some(format!(
            "{}-{:?}",
            metadata.len(),
            metadata.modified().ok()
        )));
    }
    let bytes = std::fs::read(&file).map_err(|error| error.to_string())?;
    Ok(Some(format!("{:x}", Sha256::digest(&bytes))))
}

#[tauri::command]
pub async fn actions_file_stamp(
    project_id: String,
    path: String,
) -> Result<Option<String>, String> {
    blocking(move || file_stamp(&project_id, &path)).await
}

const MAX_PDF_COPIES: u32 = 50;

/// Windows PDF viewers lock the file they show, and then no compile can write
/// it. They get a copy with the project's name. Elsewhere viewers don't lock,
/// and many follow the changes of the real file.
fn pdf_to_open(pdf: &Path, name: &str, folder: &Path) -> std::io::Result<PathBuf> {
    if !cfg!(windows) {
        return Ok(pdf.to_path_buf());
    }
    std::fs::create_dir_all(folder)?;
    let safe: String = name
        .chars()
        .filter(|letter| letter.is_alphanumeric() || " -_".contains(*letter))
        .take(60)
        .collect();
    // The words around the name keep it from being one Windows reserves, such as CON.
    let stem = format!("{} preview", safe.trim()).trim().to_owned();
    let mut last_error = None;
    for number in 1..=MAX_PDF_COPIES {
        let file = folder.join(if number == 1 {
            format!("{stem}.pdf")
        } else {
            format!("{stem} {number}.pdf")
        });
        match std::fs::copy(pdf, &file) {
            Ok(_) => return Ok(file),
            // Still open in a viewer from last time.
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound)))
}

/// Opens the compiled PDF in the program this computer uses for PDFs.
#[tauri::command]
pub async fn actions_open_pdf(project_id: String, name: String) -> Result<(), String> {
    blocking(move || {
        let pdf = crate::paths::existing_build_dir(&project_id)?
            .map(|build| build.join(format!("{}.pdf", crate::paths::ENTRY_STEM)))
            .filter(|pdf| pdf.is_file())
            .ok_or_else(|| String::from(AppError::new("actions.no_pdf")))?;
        pdf_to_open(&pdf, &name, &std::env::temp_dir().join("oleafly-pdf"))
            .and_then(|file| {
                crate::notebook_toolchain::open_with_default_app(
                    &crate::program_locator::child_path(&file),
                )
            })
            .map_err(|error| {
                AppError::new("actions.open_pdf_failed")
                    .detail(error)
                    .into()
            })
    })
    .await
}

#[tauri::command]
pub async fn actions_locate(
    project_id: String,
    names: Vec<String>,
) -> Result<Vec<LocatedProgram>, String> {
    blocking(move || {
        let project = crate::paths::project_dir(&project_id)?;
        Ok(programs::locate_all(names, &project))
    })
    .await
}

#[tauri::command]
pub async fn actions_import_sources() -> Result<Vec<ImportSource>, String> {
    blocking(|| Ok(import::sources(&import::Homes::current()))).await
}

#[tauri::command]
pub async fn actions_run_step<R: Runtime>(
    webview: Webview<R>,
    request: StepRequest,
    channel: Channel<StepEvent>,
) -> Result<StepResult, String> {
    let window = window_of(&webview)?;
    crate::trust::require_trusted(&request.project_id, Capability::Actions)?;
    let slot = RunSlot::open(&request.run_id, &window)?;
    let result = run::step(request, slot, |event| {
        let _ = channel.send(event);
    })
    .await;
    let _ = channel.send(StepEvent::Ended);
    result.map_err(String::from)
}

#[tauri::command]
pub fn actions_stop<R: Runtime>(webview: Webview<R>, run_id: String) -> Result<(), String> {
    let window = window_of(&webview)?;
    stop_where(|id, run| id == run_id && run.window == window);
    Ok(())
}
