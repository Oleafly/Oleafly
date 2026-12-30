//! Optional LuaLaTeX engine for tagged, accessible (PDF/UA) export.
//!
//! Tectonic (the bundled default) is XeTeX-based and cannot produce tagged
//! PDFs. Tagged output needs LuaLaTeX + TeX Live 2025 or newer. Rather than
//! bundle a heavy toolchain by default, we mirror the Pandoc model: detect an
//! engine the user already has, and otherwise offer an on-demand TinyTeX
//! install (a ~250MB TeX Live that installs to the user's home dir with no
//! admin rights and manages packages with `tlmgr`). Everything here is opt-in
//! and deletable from Settings.

pub(crate) mod packages;

use crate::paths;
use crate::proc::NoConsole;
use crate::state::AppState;
use crate::tinytex_archive::{ArchiveFormat, ArchiveMemberPolicy};
use std::path::{Path, PathBuf};

/// Pinned rstudio/tinytex-releases tag. A fixed monthly release, never the
const TINYTEX_TAG: &str = "v2026.08";
const TINYTEX_MIRROR_BASE: &str = "https://mirrors.oleafly.com/binaries/tinytex";

#[derive(Clone, serde::Serialize)]
pub struct EngineInfo {
    pub kind: String,
    pub lualatex: Option<String>,
    pub tlmgr: Option<String>,
    pub version: Option<String>,
    /// A usable `latexmk` from any detected distribution. Present even when
    /// `kind` is "none" (a distro can lack lualatex yet still drive latexmk).
    pub latexmk: Option<String>,
    pub system_package_manager: Option<String>,
    pub tex_complete: bool,
    pub tinytex_outdated: bool,
    pub latexmk_blocker: Option<crate::tex_distro::TexBlocker>,
    pub phitex_enabled: bool,
    pub phitex: Option<String>,
}

impl EngineInfo {
    fn none() -> Self {
        EngineInfo {
            kind: "none".into(),
            lualatex: None,
            tlmgr: None,
            version: None,
            latexmk: find_latexmk(),
            system_package_manager: None,
            tex_complete: false,
            tinytex_outdated: false,
            latexmk_blocker: crate::tex_distro::latexmk_blocker(),
            phitex_enabled: false,
            phitex: None,
        }
    }
}

fn find_latexmk() -> Option<String> {
    crate::tex_distro::find_tex_tool("latexmk").map(|p| p.to_string_lossy().into_owned())
}

const TEX_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);
const TINYTEX_START_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);
const TINYTEX_STALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
const TLMGR_INFO_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(90);
const TLMGR_REPOSITORY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10 * 60);
const TLMGR_MUTATION_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15 * 60);
const TLMGR_FLOW_BUDGET: std::time::Duration = std::time::Duration::from_secs(15 * 60);
const UTILITY_PIPE_DRAIN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);
const UTILITY_CLEANUP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);
const MAX_UTILITY_OUTPUT_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug)]
struct TexUtilityOutput {
    success: bool,
    stdout: String,
    stderr: String,
}

async fn read_utility_pipe<R>(reader: R) -> Result<(Vec<u8>, bool), String>
where
    R: tokio::io::AsyncRead + Unpin,
{
    use tokio::io::AsyncReadExt as _;
    let mut bytes = Vec::new();
    reader
        .take((MAX_UTILITY_OUTPUT_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| format!("failed reading TeX utility output: {e}"))?;
    let truncated = bytes.len() > MAX_UTILITY_OUTPUT_BYTES;
    bytes.truncate(MAX_UTILITY_OUTPUT_BYTES);
    Ok((bytes, truncated))
}

async fn run_tex_utility(
    program: &Path,
    args: &[String],
    timeout: std::time::Duration,
) -> Result<TexUtilityOutput, String> {
    run_tex_utility_with_pipe_timeout(program, args, timeout, UTILITY_PIPE_DRAIN_TIMEOUT).await
}

async fn run_tex_utility_with_pipe_timeout(
    program: &Path,
    args: &[String],
    timeout: std::time::Duration,
    pipe_drain_timeout: std::time::Duration,
) -> Result<TexUtilityOutput, String> {
    let mut utility = spawn_tex_utility(program, args).await?;
    let status = wait_for_utility(&mut utility.child, utility.process_id, program, timeout).await;
    let status = match status {
        Ok(status) => status,
        Err(error) => {
            abort_pipe_tasks(utility.stdout, utility.stderr).await;
            return Err(error);
        }
    };
    let (stdout_result, stderr_result) = drain_utility_pipes(
        utility.stdout,
        utility.stderr,
        utility.process_id,
        program,
        pipe_drain_timeout,
    )
    .await?;
    let (stdout, stdout_truncated) =
        stdout_result.map_err(|e| format!("failed joining TeX utility output task: {e}"))??;
    let (stderr, stderr_truncated) =
        stderr_result.map_err(|e| format!("failed joining TeX utility error task: {e}"))??;
    if stdout_truncated || stderr_truncated {
        return Err(format!(
            "{} produced more than {} MiB of output and was rejected",
            program.display(),
            MAX_UTILITY_OUTPUT_BYTES / (1024 * 1024)
        ));
    }
    Ok(TexUtilityOutput {
        success: status.success(),
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr: String::from_utf8_lossy(&stderr).into_owned(),
    })
}

type UtilityPipeTask = tokio::task::JoinHandle<Result<(Vec<u8>, bool), String>>;

struct SpawnedUtility {
    child: tokio::process::Child,
    process_id: u32,
    _containment: crate::proc::ProcessTreeGuard,
    stdout: UtilityPipeTask,
    stderr: UtilityPipeTask,
}

async fn spawn_tex_utility(program: &Path, args: &[String]) -> Result<SpawnedUtility, String> {
    let mut command = tex_utility_command(program, args)?;
    let mut child = command
        .spawn()
        .map_err(|e| format!("failed to run {}: {e}", program.display()))?;
    let process_id = match child.id() {
        Some(pid) => pid,
        None => {
            let _ = child.start_kill();
            return Err(format!(
                "spawned TeX utility {} did not expose a process id",
                program.display()
            ));
        }
    };
    let containment = match crate::proc::contain_process_tree(process_id) {
        Ok(containment) => containment,
        Err(error) => {
            let _ = tokio::time::timeout(
                UTILITY_CLEANUP_TIMEOUT,
                crate::proc::terminate_process_tree(process_id),
            )
            .await;
            let _ = child.start_kill();
            let _ = tokio::time::timeout(UTILITY_CLEANUP_TIMEOUT, child.wait()).await;
            return Err(format!(
                "failed to contain TeX utility process tree for {}: {error}",
                program.display()
            ));
        }
    };
    let stdout = child.stdout.take().ok_or("stdout was not captured")?;
    let stderr = child.stderr.take().ok_or("stderr was not captured")?;
    Ok(SpawnedUtility {
        child,
        process_id,
        _containment: containment,
        stdout: tokio::spawn(read_utility_pipe(stdout)),
        stderr: tokio::spawn(read_utility_pipe(stderr)),
    })
}

#[cfg(any(windows, test))]
fn script_command_line(program: &Path, args: &[String]) -> Result<String, String> {
    let words: Vec<String> = std::iter::once(program.to_string_lossy().into_owned())
        .chain(args.iter().cloned())
        .collect();
    oleafly_sandbox::cmdline::quoted_cmd_words(&words)
        .map_err(|value| format!("refusing to pass {value} to a Windows command script"))
}

fn tex_utility_command(program: &Path, args: &[String]) -> Result<tokio::process::Command, String> {
    use std::process::Stdio;

    #[cfg(windows)]
    let mut command = if oleafly_sandbox::cmdline::is_windows_batch_script(program) {
        let line = script_command_line(program, args)?;
        let mut command = tokio::process::Command::new("cmd.exe");
        command
            .raw_arg("/D")
            .raw_arg("/V:OFF")
            .raw_arg("/C")
            .raw_arg(line);
        command
    } else {
        let mut command = tokio::process::Command::new(program);
        command.args(args);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = tokio::process::Command::new(program);
        command.args(args);
        command
    };
    command
        .no_console()
        .env("PATH", crate::biber_toolchain::tool_path_env(program))
        .env("NoDefaultCurrentDirectoryInExePath", "1")
        .envs(crate::proc::ENGLISH_MESSAGES)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    crate::proc::clear_appimage_env(command.as_std_mut());
    crate::proc::isolate_process_tree(&mut command);
    Ok(command)
}

async fn stop_utility(child: &mut tokio::process::Child, process_id: u32) {
    let _ = tokio::time::timeout(
        UTILITY_CLEANUP_TIMEOUT,
        crate::proc::terminate_process_tree(process_id),
    )
    .await;
    let _ = child.start_kill();
    let _ = tokio::time::timeout(UTILITY_CLEANUP_TIMEOUT, child.wait()).await;
}

async fn wait_for_utility(
    child: &mut tokio::process::Child,
    process_id: u32,
    program: &Path,
    timeout: std::time::Duration,
) -> Result<std::process::ExitStatus, String> {
    match tokio::time::timeout(timeout, child.wait()).await {
        Ok(Ok(status)) => Ok(status),
        Ok(Err(error)) => {
            stop_utility(child, process_id).await;
            Err(format!("failed waiting for {}: {error}", program.display()))
        }
        Err(_) => {
            stop_utility(child, process_id).await;
            Err(format!(
                "{} timed out after {} seconds and was stopped",
                program.display(),
                timeout.as_secs()
            ))
        }
    }
}

async fn abort_pipe_tasks(stdout: UtilityPipeTask, stderr: UtilityPipeTask) {
    stdout.abort();
    stderr.abort();
    let _ = stdout.await;
    let _ = stderr.await;
}

async fn drain_utility_pipes(
    mut stdout: UtilityPipeTask,
    mut stderr: UtilityPipeTask,
    process_id: u32,
    program: &Path,
    timeout: std::time::Duration,
) -> Result<
    (
        Result<Result<(Vec<u8>, bool), String>, tokio::task::JoinError>,
        Result<Result<(Vec<u8>, bool), String>, tokio::task::JoinError>,
    ),
    String,
> {
    match tokio::time::timeout(timeout, async { tokio::join!(&mut stdout, &mut stderr) }).await {
        Ok(results) => Ok(results),
        Err(_) => {
            let _ = tokio::time::timeout(
                UTILITY_CLEANUP_TIMEOUT,
                crate::proc::terminate_process_tree(process_id),
            )
            .await;
            abort_pipe_tasks(stdout, stderr).await;
            Err(format!(
                "{} exited but its output pipes did not close within {} seconds. Its process tree was stopped.",
                program.display(),
                timeout.as_secs_f64()
            ))
        }
    }
}

fn utility_error(output: &TexUtilityOutput) -> String {
    let stderr = output.stderr.trim();
    if !stderr.is_empty() {
        stderr.to_string()
    } else {
        output.stdout.trim().to_string()
    }
}

fn tlmgr_wants_self_update(output: &TexUtilityOutput) -> bool {
    format!("{}\n{}", output.stdout, output.stderr)
        .to_ascii_lowercase()
        .contains("tlmgr itself needs to be updated")
}

fn check_tlmgr_self_update(tlmgr: &str, output: &TexUtilityOutput) -> Result<(), String> {
    if tlmgr_wants_self_update(output) {
        let detail = format!("{}\n{}", output.stdout.trim(), output.stderr.trim());
        return Err(format!(
            "{}\nRun `tlmgr update --self` using this TeX distribution's package manager ({tlmgr}), then retry the package operation.",
            detail.trim()
        ));
    }
    Ok(())
}

/// Oleafly pins its TinyTeX to a monthly release, so its tlmgr falls behind the
/// live repository within weeks and then refuses every install. That install
/// is Oleafly's to maintain. A system TeX Live or the user's own TinyTeX is not.
fn tlmgr_is_managed(tlmgr: &str) -> bool {
    crate::tex_distro::distribution_kind_for_tool(Path::new(tlmgr)) == "oleafly-tinytex"
}

async fn update_managed_tlmgr(tlmgr: &str, repository: Option<&str>) -> Result<(), String> {
    let args = packages::with_repository(
        &["update", "--self", "texlive-scripts"].map(String::from),
        repository,
    );
    let output = run_tex_utility(Path::new(tlmgr), &args, TLMGR_MUTATION_TIMEOUT).await?;
    if output.success {
        return Ok(());
    }
    Err(packages::package_command_error(
        &output,
        "Oleafly could not update TinyTeX's package manager.",
    ))
}

async fn run_tlmgr_mutation(
    tlmgr: &str,
    args: &[String],
    repository: Option<&str>,
    may_update_itself: bool,
) -> Result<TexUtilityOutput, String> {
    let command = packages::with_repository(args, repository);
    let output = run_tex_utility(Path::new(tlmgr), &command, TLMGR_MUTATION_TIMEOUT).await?;
    if !may_update_itself {
        return Ok(output);
    }
    if fmtutil_is_older_than_tlmgr(&output) {
        return finish_format_rebuild(tlmgr, repository, output).await;
    }
    if !tlmgr_wants_self_update(&output) {
        return Ok(output);
    }
    update_managed_tlmgr(tlmgr, repository).await?;
    run_tex_utility(Path::new(tlmgr), &command, TLMGR_MUTATION_TIMEOUT).await
}

fn fmtutil_is_older_than_tlmgr(output: &TexUtilityOutput) -> bool {
    format!("{}\n{}", output.stdout, output.stderr)
        .contains("fmtutil [ERROR]: multiple commands found")
}

async fn finish_format_rebuild(
    tlmgr: &str,
    repository: Option<&str>,
    installed: TexUtilityOutput,
) -> Result<TexUtilityOutput, String> {
    update_managed_tlmgr(tlmgr, repository).await?;
    if let Some(fmtutil) = sibling_tool(Path::new(tlmgr), "fmtutil-sys") {
        let rebuilt =
            run_tex_utility(&fmtutil, &["--missing".to_string()], TLMGR_MUTATION_TIMEOUT).await?;
        if !rebuilt.success {
            return Ok(rebuilt);
        }
    }
    Ok(TexUtilityOutput {
        success: true,
        ..installed
    })
}

/// Search `root` for `bin/<platform>/<name>` (TeX distributions nest binaries
/// under a per-platform directory). Bounded, non-recursive beyond that shape.
fn find_in_texdir(root: &Path, name: &str) -> Option<PathBuf> {
    crate::tex_distro::texdir_bin_dirs(root)
        .into_iter()
        .find_map(|bin| crate::tex_distro::find_tool_in_dir(&bin, name))
}

pub(crate) fn tinytex_parent() -> Result<PathBuf, String> {
    let data_root = paths::oleafly_root()?;
    crate::tex_distro::managed_tex_search(Some(data_root.clone()))
        .managed_tinytex_parent()
        .ok_or_else(|| tinytex_path_error(&data_root))
}

fn tinytex_path_error(path: &Path) -> String {
    crate::app_error::AppError::new("tex.tinytex_path_not_ascii")
        .param("path", path.display())
        .into()
}

fn tinytex_root() -> Result<PathBuf, String> {
    Ok(tinytex_parent()?.join("tinytex"))
}

fn tinytex_staging_root() -> Result<PathBuf, String> {
    Ok(tinytex_parent()?.join("tinytex.installing"))
}

fn tinytex_backup_root() -> Result<PathBuf, String> {
    Ok(tinytex_parent()?.join("tinytex.previous"))
}

fn tinytex_download_path() -> Result<PathBuf, String> {
    Ok(tinytex_parent()?.join(DOWNLOAD_TMP))
}

fn legacy_tinytex_download_path() -> Result<PathBuf, String> {
    Ok(tinytex_root()?.join(DOWNLOAD_TMP))
}

fn tinytex_paths_in(parent: &Path) -> [PathBuf; 4] {
    [
        parent.join("tinytex"),
        parent.join("tinytex.installing"),
        parent.join("tinytex.previous"),
        parent.join(DOWNLOAD_TMP),
    ]
}

fn profile_tinytex_paths() -> Vec<PathBuf> {
    let Ok(data_root) = paths::oleafly_root() else {
        return Vec::new();
    };
    if tinytex_parent().is_ok_and(|parent| parent == data_root) {
        return Vec::new();
    }
    tinytex_paths_in(&data_root).to_vec()
}

fn sibling_tool(tool: &Path, name: &str) -> Option<PathBuf> {
    crate::tex_distro::find_tool_in_dir(tool.parent()?, name)
}

fn engine_kind_for_path(lualatex: &Path, managed_root: Option<&Path>) -> &'static str {
    if managed_root.is_some_and(|root| lualatex.starts_with(root)) {
        "tinytex"
    } else {
        "system"
    }
}

fn probe_timeout_for_kind(kind: &str) -> std::time::Duration {
    if kind == "tinytex" {
        TINYTEX_START_TIMEOUT
    } else {
        TEX_PROBE_TIMEOUT
    }
}

async fn engine_info_for_lualatex_unlocked(lualatex: PathBuf, kind: &str) -> Option<EngineInfo> {
    let path = lualatex.to_string_lossy().into_owned();
    let output = run_tex_utility(
        &lualatex,
        &["--version".to_string()],
        probe_timeout_for_kind(kind),
    )
    .await
    .ok()?;
    if !output.success {
        return None;
    }
    Some(EngineInfo {
        kind: kind.to_string(),
        version: output
            .stdout
            .lines()
            .next()
            .map(|line| line.trim().to_string()),
        tlmgr: sibling_tool(&lualatex, "tlmgr").map(|p| p.to_string_lossy().into_owned()),
        latexmk: sibling_tool(&lualatex, "latexmk")
            .map(|p| p.to_string_lossy().into_owned())
            .or_else(find_latexmk),
        lualatex: Some(path),
        system_package_manager: None,
        tex_complete: false,
        tinytex_outdated: false,
        latexmk_blocker: crate::tex_distro::latexmk_blocker(),
        phitex_enabled: false,
        phitex: None,
    })
}

async fn engine_info_for_lualatex(lualatex: PathBuf, kind: &str) -> Option<EngineInfo> {
    let _runtime = acquire_tex_runtime_read().ok()?;
    engine_info_for_lualatex_unlocked(lualatex, kind).await
}

async fn find_engine() -> EngineInfo {
    if let Ok(_recovery) = TinytexMutationGuard::acquire_maintenance() {
        if let Ok(_runtime) = acquire_tex_runtime_write() {
            let _ = tauri::async_runtime::spawn_blocking(|| {
                let recovered = recover_interrupted_publish();
                if cfg!(windows) {
                    if let Ok(root) = tinytex_root() {
                        let _ = relative_fonts_conf(&root);
                    }
                }
                recovered
            })
            .await;
        }
    }
    let managed_root = tinytex_root().ok();
    for lualatex in crate::tex_distro::tex_tool_candidates("lualatex") {
        let kind = engine_kind_for_path(&lualatex, managed_root.as_deref());
        if let Some(info) = engine_info_for_lualatex(lualatex, kind).await {
            return info;
        }
    }
    EngineInfo::none()
}

// These commands run external processes (lualatex/tlmgr) which can take a second
// or more. They are `async` and use `spawn_blocking` so they run OFF the main
// thread; a synchronous Tauri command would block the whole webview UI.

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineRescan {
    LoginProbe,
    Full,
}

fn settle_program_search(rescan: EngineRescan, refresh: impl FnOnce(), wait: impl FnOnce()) {
    if rescan == EngineRescan::Full {
        refresh();
    }
    wait();
}

#[tauri::command]
pub async fn latex_engine_info(rescan: Option<EngineRescan>) -> EngineInfo {
    if let Some(rescan) = rescan {
        let _ = tauri::async_runtime::spawn_blocking(move || {
            settle_program_search(
                rescan,
                crate::program_locator::refresh,
                crate::program_locator::wait_for_login_probe,
            );
        })
        .await;
    }
    let mut info = find_engine().await;
    let active = crate::tex_distro::active_latexmk_distribution();
    info.tex_complete = active
        .as_ref()
        .is_some_and(|distribution| distribution.complete);
    info.system_package_manager = active
        .as_ref()
        .and_then(|distribution| distribution.system_package_manager.clone());
    info.tlmgr = active.and_then(|distribution| distribution.tlmgr);
    info.tinytex_outdated = match (tinytex_root(), tinytex_asset()) {
        (Ok(root), Ok(asset)) => tinytex_is_outdated(&root, &asset),
        _ => false,
    };
    info.phitex_enabled = crate::config::phitex_enabled();
    info.phitex = crate::document_engine::phitex_program()
        .map(|program| program.to_string_lossy().into_owned());
    info
}

#[tauri::command]
pub async fn set_phitex_enabled(enabled: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::config::set_phitex_enabled(enabled))
        .await
        .map_err(|error| format!("configuration worker failed: {error}"))??;
    crate::app_usage::setting_toggle("exp.phitex", Some("exp.phitex"), enabled);
    Ok(())
}

fn tinytex_is_outdated(root: &Path, asset: &TinytexAsset) -> bool {
    !crate::tex_distro::texdir_bin_dirs(root).is_empty()
        && validate_install_marker(root, asset).is_err()
}

#[tauri::command]
pub async fn has_tagging_engine() -> bool {
    find_engine().await.lualatex.is_some()
}

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

static TINYTEX_MUTATION_ACTIVE: AtomicBool = AtomicBool::new(false);
static INSTALL_ACTIVE: AtomicBool = AtomicBool::new(false);
static PACKAGE_MUTATIONS: AtomicUsize = AtomicUsize::new(0);
static QUIT_CONFIRMED: AtomicBool = AtomicBool::new(false);

pub fn install_in_progress() -> bool {
    INSTALL_ACTIVE.load(Ordering::SeqCst)
        || PACKAGE_MUTATIONS.load(Ordering::SeqCst) > 0
        || crate::toolchain_download::install_in_progress()
}

struct PackageMutation;

impl PackageMutation {
    fn start() -> Self {
        PACKAGE_MUTATIONS.fetch_add(1, Ordering::SeqCst);
        PackageMutation
    }
}

impl Drop for PackageMutation {
    fn drop(&mut self) {
        PACKAGE_MUTATIONS.fetch_sub(1, Ordering::SeqCst);
    }
}

pub fn quit_confirmed() -> bool {
    QUIT_CONFIRMED.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn confirm_quit_during_install(app: tauri::AppHandle) {
    QUIT_CONFIRMED.store(true, Ordering::SeqCst);
    if crate::quit_gate::restart_pending() {
        app.request_restart();
    } else {
        app.exit(0);
    }
}

struct TinytexMutationGuard {
    installing: bool,
    process_lock: Option<TinytexProcessLock>,
}

#[derive(Debug)]
struct TinytexProcessLock {
    file: std::fs::File,
}

#[derive(Debug)]
pub(crate) struct TexRuntimeLock {
    file: std::fs::File,
}

fn lock_file(file: &std::fs::File, exclusive: bool, conflict: &str) -> Result<(), String> {
    let result = if exclusive {
        fs4::FileExt::try_lock(file)
    } else {
        fs4::FileExt::try_lock_shared(file)
    };
    result.map_err(|error| format!("{conflict}: {error}"))
}

impl Drop for TinytexProcessLock {
    fn drop(&mut self) {
        let _ = oleafly_core::locking::unlock_file(&self.file);
    }
}

impl Drop for TexRuntimeLock {
    fn drop(&mut self) {
        let _ = oleafly_core::locking::unlock_file(&self.file);
    }
}

fn acquire_tex_runtime_lock(exclusive: bool) -> Result<TexRuntimeLock, String> {
    let root = paths::oleafly_root()?;
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("failed to create Oleafly data directory: {error}"))?;
    let path = root.join(".tex-runtime.lock");
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.mode(0o600);
    }
    let file = options
        .open(&path)
        .map_err(|error| format!("failed to open the TeX runtime lock: {error}"))?;
    crate::fsperm::harden_file(&path);
    lock_file(
        &file,
        exclusive,
        "a TeX compile or package operation is active in another Oleafly process",
    )?;
    Ok(TexRuntimeLock { file })
}

pub(crate) fn acquire_tex_runtime_read() -> Result<TexRuntimeLock, String> {
    acquire_tex_runtime_lock(false)
}

fn acquire_tex_runtime_write() -> Result<TexRuntimeLock, String> {
    acquire_tex_runtime_lock(true)
}

fn acquire_tinytex_process_lock() -> Result<TinytexProcessLock, String> {
    let root = paths::oleafly_root()?;
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("failed to create Oleafly data directory: {error}"))?;
    let path = root.join(".tinytex.lock");
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.mode(0o600);
    }
    let file = options
        .open(&path)
        .map_err(|error| format!("failed to open the TinyTeX transaction lock: {error}"))?;
    crate::fsperm::harden_file(&path);
    lock_file(
        &file,
        true,
        "another Oleafly process is already changing TinyTeX",
    )?;
    Ok(TinytexProcessLock { file })
}

impl TinytexMutationGuard {
    fn acquire(installing: bool) -> Result<Self, String> {
        TINYTEX_MUTATION_ACTIVE
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| "A TinyTeX install or removal is already in progress.".to_string())?;
        let lock_file = match acquire_tinytex_process_lock() {
            Ok(file) => file,
            Err(error) => {
                TINYTEX_MUTATION_ACTIVE.store(false, Ordering::SeqCst);
                return Err(error);
            }
        };
        if installing {
            INSTALL_ACTIVE.store(true, Ordering::SeqCst);
        }
        Ok(TinytexMutationGuard {
            installing,
            process_lock: Some(lock_file),
        })
    }

    fn acquire_install() -> Result<Self, String> {
        Self::acquire(true)
    }

    fn acquire_maintenance() -> Result<Self, String> {
        Self::acquire(false)
    }
}

impl Drop for TinytexMutationGuard {
    fn drop(&mut self) {
        drop(self.process_lock.take());
        if self.installing {
            INSTALL_ACTIVE.store(false, Ordering::SeqCst);
        }
        TINYTEX_MUTATION_ACTIVE.store(false, Ordering::SeqCst);
    }
}

#[derive(Clone, serde::Serialize)]
struct EngineProgress {
    phase: &'static str,
    received: u64,
    total: Option<u64>,
}

fn free_disk_space(path: &Path) -> Option<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) } != 0 {
            return None;
        }
        Some(stat.f_bavail as u64 * stat.f_frsize as u64)
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide.push(0);
        let mut available: u64 = 0;
        let ok = unsafe {
            windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        (ok != 0).then_some(available)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = path;
        None
    }
}

/// Core download is 200-270 MB depending on platform and unpacks to well under
/// 1 GB; journal templates pull more via tlmgr afterwards. Refuse to start
/// below this floor so an install never strands the user with a full disk.
const MIN_FREE_BYTES: u64 = 2_000_000_000;

fn gigabytes(bytes: u64) -> f64 {
    bytes as f64 / 1_000_000_000.0
}

#[derive(Clone, serde::Serialize)]
pub struct TinytexInstallState {
    pub installing: bool,
    pub partial_download_bytes: u64,
}

#[tauri::command]
pub async fn tinytex_install_state() -> TinytexInstallState {
    let partial = tauri::async_runtime::spawn_blocking(|| {
        [tinytex_download_path(), legacy_tinytex_download_path()]
            .into_iter()
            .filter_map(Result::ok)
            .chain(profile_tinytex_paths().pop())
            .filter_map(|path| std::fs::metadata(path).ok().map(|meta| meta.len()))
            .max()
            .unwrap_or(0)
    })
    .await
    .unwrap_or(0);
    TinytexInstallState {
        installing: INSTALL_ACTIVE.load(Ordering::SeqCst),
        partial_download_bytes: partial,
    }
}

const DOWNLOAD_TMP: &str = "tinytex-download.tmp";

#[derive(Clone, Debug)]
struct TinytexAsset {
    url: String,
    format: ArchiveFormat,
    expected_bytes: u64,
    expected_sha256: &'static str,
    expected_members: u64,
    expected_expanded_bytes: u64,
    expected_manifest_sha256: &'static str,
}

const INSTALL_MARKER: &str = ".oleafly-tinytex.json";

impl TinytexAsset {
    fn member_policy(&self) -> ArchiveMemberPolicy<'_> {
        ArchiveMemberPolicy {
            members: self.expected_members,
            expanded_bytes: self.expected_expanded_bytes,
            manifest_sha256: self.expected_manifest_sha256,
        }
    }

    fn download_urls(&self) -> [String; 2] {
        let file = self.url.rsplit('/').next().unwrap_or_default();
        [
            format!("{TINYTEX_MIRROR_BASE}/{TINYTEX_TAG}/{file}"),
            self.url.clone(),
        ]
    }
}

#[derive(PartialEq, serde::Serialize, serde::Deserialize)]
struct TinytexInstallMarker {
    schema_version: u32,
    release: String,
    os: String,
    arch: String,
    archive_bytes: u64,
    archive_sha256: String,
    archive_members: u64,
    expanded_bytes: u64,
    manifest_sha256: String,
}

fn install_marker(asset: &TinytexAsset) -> TinytexInstallMarker {
    TinytexInstallMarker {
        schema_version: 2,
        release: TINYTEX_TAG.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        archive_bytes: asset.expected_bytes,
        archive_sha256: asset.expected_sha256.to_string(),
        archive_members: asset.expected_members,
        expanded_bytes: asset.expected_expanded_bytes,
        manifest_sha256: asset.expected_manifest_sha256.to_string(),
    }
}

fn remove_install_path(path: &Path) -> Result<(), String> {
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => {
            return Err(format!("failed to inspect {}: {error}", path.display()));
        }
    };
    if metadata.file_type().is_symlink() || metadata.is_file() {
        std::fs::remove_file(path).map_err(|e| format!("failed to remove {}: {e}", path.display()))
    } else {
        oleafly_core::atomic::retry_tree_operation(|| std::fs::remove_dir_all(path))
            .map_err(|e| format!("failed to remove {}: {e}", path.display()))
    }
}

fn write_install_marker(root: &Path, asset: &TinytexAsset) -> Result<(), String> {
    use std::io::Write as _;

    let marker = install_marker(asset);
    let body = serde_json::to_vec_pretty(&marker)
        .map_err(|e| format!("failed to encode TinyTeX install marker: {e}"))?;
    let path = root.join(INSTALL_MARKER);
    let staging = root.join(format!("{INSTALL_MARKER}.tmp"));
    let mut file = std::fs::File::create(&staging)
        .map_err(|e| format!("failed to create TinyTeX install marker: {e}"))?;
    file.write_all(&body)
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("failed to write TinyTeX install marker: {e}"))?;
    drop(file);
    oleafly_core::atomic::persist_with_retry(|| std::fs::rename(&staging, &path))
        .map_err(|e| format!("failed to publish TinyTeX install marker: {e}"))
}

fn validate_install_marker(root: &Path, asset: &TinytexAsset) -> Result<(), String> {
    let path = root.join(INSTALL_MARKER);
    let metadata = std::fs::symlink_metadata(&path)
        .map_err(|e| format!("TinyTeX install marker is missing or unreadable: {e}"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("TinyTeX install marker is not a regular file.".into());
    }
    let marker: TinytexInstallMarker = serde_json::from_slice(
        &std::fs::read(&path).map_err(|e| format!("failed to read TinyTeX install marker: {e}"))?,
    )
    .map_err(|e| format!("TinyTeX install marker is invalid: {e}"))?;
    if marker != install_marker(asset) {
        return Err(format!(
            "TinyTeX install marker does not match {TINYTEX_TAG} for {}/{}.",
            std::env::consts::OS,
            std::env::consts::ARCH
        ));
    }
    Ok(())
}

async fn validate_tinytex_executables(root: &Path) -> Result<EngineInfo, String> {
    let lualatex = find_in_texdir(root, "lualatex").ok_or_else(|| {
        crate::app_error::AppError::new("tex.no_host_binary")
            .param("name", "lualatex")
            .to_string()
    })?;
    let mut info = engine_info_for_lualatex_unlocked(lualatex.clone(), "tinytex")
        .await
        .ok_or_else(|| "TinyTeX lualatex did not pass its version probe.".to_string())?;
    info.tlmgr = Some(validate_tinytex_tool(&lualatex, "tlmgr").await?);
    info.latexmk = Some(validate_tinytex_tool(&lualatex, "latexmk").await?);
    validate_tinytex_kpathsea(&lualatex).await?;
    Ok(info)
}

async fn validate_tinytex_tool(lualatex: &Path, name: &str) -> Result<String, String> {
    let tool = sibling_tool(lualatex, name).ok_or_else(|| {
        crate::app_error::AppError::new("tex.no_host_binary")
            .param("name", name)
            .to_string()
    })?;
    let output = run_tex_utility(&tool, &["--version".into()], TINYTEX_START_TIMEOUT).await?;
    if !output.success {
        let failure = utility_error(&output);
        if let Some(error) = perl_gap_for(std::env::consts::OS, &failure) {
            return Err(error.into());
        }
        return Err(format!("TinyTeX {name} validation failed: {failure}"));
    }
    Ok(tool.to_string_lossy().into_owned())
}

async fn validate_tinytex_kpathsea(lualatex: &Path) -> Result<(), String> {
    let Some(kpsewhich) = sibling_tool(lualatex, "kpsewhich") else {
        return Ok(());
    };
    for args in [
        vec!["--var-value=TEXMFROOT".to_string()],
        vec!["--engine=luahbtex".to_string(), "lualatex.fmt".to_string()],
    ] {
        let output = run_tex_utility(&kpsewhich, &args, TINYTEX_START_TIMEOUT).await?;
        if !output.success || output.stdout.trim().is_empty() {
            return Err(format!(
                "TinyTeX kpsewhich {} found nothing: {}",
                args.join(" "),
                utility_error(&output)
            ));
        }
    }
    Ok(())
}

fn perl_gap_error(failure: &str) -> Option<crate::app_error::AppError> {
    if let Some((_, rest)) = failure.split_once("Can't locate ") {
        if failure.contains(" in @INC") {
            let module = rest.split(".pm").next().unwrap_or(rest).replace('/', "::");
            return Some(
                crate::app_error::AppError::new("tex.perl_module_missing").param("module", module),
            );
        }
    }
    let interpreter_gap = failure.contains("perl")
        && (failure.contains("No such file or directory") || failure.contains("bad interpreter"));
    interpreter_gap.then(|| crate::app_error::AppError::new("tex.perl_missing"))
}

fn perl_gap_for(os: &str, failure: &str) -> Option<crate::app_error::AppError> {
    (os == "linux").then(|| perl_gap_error(failure)).flatten()
}

#[cfg(any(target_os = "linux", test))]
const TINYTEX_PERL_MODULES: [&str; 19] = [
    "Config",
    "Cwd",
    "Data::Dumper",
    "Digest::MD5",
    "Digest::SHA",
    "Encode",
    "File::Basename",
    "File::Copy",
    "File::Find",
    "File::Glob",
    "File::Path",
    "File::Spec",
    "File::Temp",
    "FileHandle",
    "Getopt::Long",
    "List::Util",
    "Pod::Usage",
    "Time::HiRes",
    "Unicode::Normalize",
];

#[cfg(any(target_os = "linux", test))]
async fn check_tinytex_perl(perl: Option<&Path>) -> Result<(), String> {
    let Some(perl) = perl else {
        return Err(crate::app_error::AppError::new("tex.perl_missing").into());
    };
    let script = TINYTEX_PERL_MODULES
        .iter()
        .map(|module| format!("use {module};"))
        .collect::<Vec<_>>()
        .join(" ");
    let Ok(output) =
        run_tex_utility(perl, &["-e".to_string(), script], TINYTEX_START_TIMEOUT).await
    else {
        return Ok(());
    };
    if output.success {
        return Ok(());
    }
    match perl_gap_error(&utility_error(&output)) {
        Some(error) => Err(error.into()),
        None => Ok(()),
    }
}

async fn ensure_tinytex_perl() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let perl = oleafly_core::tex_distro::find_perl(&crate::tex_distro::search());
        check_tinytex_perl(perl.as_deref()).await
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(())
    }
}

fn line_position(line: &[u8], needle: &[u8]) -> Option<usize> {
    line.windows(needle.len())
        .position(|window| window == needle)
}

fn relative_font_dir_line(line: &[u8]) -> Option<Vec<u8>> {
    let open = line_position(line, b"<dir>")?;
    let close = line_position(line, b"</dir>")?;
    let folder = line.get(open + b"<dir>".len()..close)?;
    let folder = folder
        .iter()
        .map(|byte| if *byte == b'\\' { b'/' } else { *byte })
        .collect::<Vec<_>>();
    let leaf = ["opentype", "truetype"]
        .into_iter()
        .find(|leaf| folder.ends_with(format!("/texmf-dist/fonts/{leaf}").as_bytes()))?;
    let mut rewritten = line[..open].to_vec();
    rewritten.extend_from_slice(
        format!("<dir prefix=\"relative\">../../../texmf-dist/fonts/{leaf}").as_bytes(),
    );
    rewritten.extend_from_slice(&line[close..]);
    Some(rewritten)
}

fn relative_tinytex_font_dirs(text: &[u8]) -> Option<Vec<u8>> {
    let mut changed = false;
    let mut rewritten = Vec::with_capacity(text.len());
    for line in text.split_inclusive(|byte| *byte == b'\n') {
        match relative_font_dir_line(line) {
            Some(line) => {
                changed = true;
                rewritten.extend_from_slice(&line);
            }
            None => rewritten.extend_from_slice(line),
        }
    }
    changed.then_some(rewritten)
}

fn relative_fonts_conf(root: &Path) -> Result<(), String> {
    let Some(tree) = crate::tex_distro::texdir_bin_dirs(root)
        .into_iter()
        .find_map(|bin| bin.ancestors().nth(2).map(Path::to_path_buf))
    else {
        return Ok(());
    };
    let path = tree.join("texmf-var/fonts/conf/fonts.conf");
    let Ok(text) = std::fs::read(&path) else {
        return Ok(());
    };
    let Some(rewritten) = relative_tinytex_font_dirs(&text) else {
        return Ok(());
    };
    oleafly_core::atomic::write_atomic(&path, &rewritten)
        .map_err(|error| format!("failed to update TinyTeX's font configuration: {error}"))
}

async fn validate_tinytex_root(root: &Path, asset: &TinytexAsset) -> Result<EngineInfo, String> {
    let _runtime = acquire_tex_runtime_read()?;
    validate_tinytex_root_unlocked(root, asset).await
}

async fn validate_tinytex_root_unlocked(
    root: &Path,
    asset: &TinytexAsset,
) -> Result<EngineInfo, String> {
    validate_install_marker(root, asset)?;
    validate_tinytex_executables(root).await
}

async fn prepare_staged_tinytex(root: &Path) -> Result<EngineInfo, String> {
    let lualatex = find_in_texdir(root, "lualatex").ok_or_else(|| {
        crate::app_error::AppError::new("tex.no_host_binary")
            .param("name", "lualatex")
            .to_string()
    })?;
    if sibling_tool(&lualatex, "latexmk").is_none() {
        let tlmgr = sibling_tool(&lualatex, "tlmgr")
            .ok_or_else(|| "Downloaded TinyTeX has no tlmgr binary.".to_string())?;
        tlmgr_run_at(&tlmgr.to_string_lossy(), "install", vec!["latexmk".into()]).await?;
    }
    if cfg!(windows) {
        let staged = root.to_path_buf();
        tauri::async_runtime::spawn_blocking(move || relative_fonts_conf(&staged))
            .await
            .map_err(|error| error.to_string())??;
    }
    validate_tinytex_executables(root).await
}

fn publish_error(error: &std::io::Error) -> crate::app_error::AppError {
    let locked = error.kind() == std::io::ErrorKind::PermissionDenied
        || matches!(error.raw_os_error(), Some(5 | 32 | 33));
    if locked {
        crate::app_error::AppError::new("tex.tinytex_publish_locked")
    } else {
        crate::app_error::AppError::new("tex.tinytex_publish_failed").detail(error)
    }
}

fn publish_staged_tinytex(staging: &Path, destination: &Path) -> Result<(), String> {
    use oleafly_core::atomic::rename_tree_with_retry;
    validate_publish_paths(staging, destination)?;
    let backup = tinytex_previous_sibling(destination)?;
    remove_install_path(&backup)?;
    let had_destination = std::fs::symlink_metadata(destination).is_ok();
    if had_destination {
        rename_tree_with_retry(destination, &backup).map_err(|error| publish_error(&error))?;
    }
    publish_or_restore(staging, destination, &backup, had_destination)?;
    if let Some(parent) = destination.parent() {
        if let Ok(directory) = std::fs::File::open(parent) {
            let _ = directory.sync_all();
        }
    }
    Ok(())
}

fn validate_publish_paths(staging: &Path, destination: &Path) -> Result<(), String> {
    if !staging.is_dir() {
        return Err("TinyTeX staging directory disappeared before publication.".into());
    }
    let staging_parent = staging
        .parent()
        .ok_or_else(|| "TinyTeX staging path has no parent directory.".to_string())?;
    let destination_parent = destination
        .parent()
        .ok_or_else(|| "TinyTeX destination path has no parent directory.".to_string())?;
    if staging_parent != destination_parent {
        return Err("TinyTeX staging and destination must be sibling directories.".into());
    }
    Ok(())
}

fn tinytex_previous_sibling(destination: &Path) -> Result<PathBuf, String> {
    let destination_name = destination
        .file_name()
        .ok_or_else(|| "TinyTeX destination path has no file name.".to_string())?;
    let mut backup_name = destination_name.to_os_string();
    backup_name.push(".previous");
    Ok(destination.with_file_name(backup_name))
}

fn publish_or_restore(
    staging: &Path,
    destination: &Path,
    backup: &Path,
    had_destination: bool,
) -> Result<(), String> {
    use oleafly_core::atomic::rename_tree_with_retry;
    if let Err(error) = rename_tree_with_retry(staging, destination) {
        if had_destination {
            if let Err(rollback_error) = rename_tree_with_retry(backup, destination) {
                return Err(
                    crate::app_error::AppError::new("tex.tinytex_rollback_failed")
                        .detail(format!("{error}; {rollback_error}"))
                        .into(),
                );
            }
        }
        return Err(publish_error(&error).into());
    }
    Ok(())
}

fn finalize_published_tinytex(destination: &Path) -> Result<(), String> {
    let destination_name = destination
        .file_name()
        .ok_or_else(|| "TinyTeX destination path has no file name.".to_string())?;
    let mut backup_name = destination_name.to_os_string();
    backup_name.push(".previous");
    remove_install_path(&destination.with_file_name(backup_name))
}

fn rollback_published_tinytex(destination: &Path) -> Result<(), String> {
    let destination_name = destination
        .file_name()
        .ok_or_else(|| "TinyTeX destination path has no file name.".to_string())?;
    let mut backup_name = destination_name.to_os_string();
    backup_name.push(".previous");
    let backup = destination.with_file_name(backup_name);
    let had_backup = std::fs::symlink_metadata(&backup).is_ok();
    remove_install_path(destination)?;
    if had_backup {
        oleafly_core::atomic::rename_tree_with_retry(&backup, destination)
            .map_err(|e| format!("failed to restore the previous TinyTeX install: {e}"))?;
    }
    Ok(())
}

fn recover_interrupted_publish() -> Result<(), String> {
    let destination = tinytex_root()?;
    let backup = tinytex_backup_root()?;
    let destination_exists = std::fs::symlink_metadata(&destination).is_ok();
    let backup_exists = std::fs::symlink_metadata(&backup).is_ok();
    match (destination_exists, backup_exists) {
        (false, true) => oleafly_core::atomic::rename_tree_with_retry(&backup, &destination)
            .map_err(|e| format!("failed to recover the previous TinyTeX install: {e}")),
        (true, true) => {
            match tinytex_asset().and_then(|asset| validate_install_marker(&destination, &asset)) {
                Ok(()) => finalize_published_tinytex(&destination),
                Err(_) => rollback_published_tinytex(&destination),
            }
        }
        _ => Ok(()),
    }
}

fn tinytex_platform_error(os: &str, arch: &str) -> String {
    crate::app_error::AppError::new("tex.tinytex_unsupported_platform")
        .param("os", os)
        .param("arch", arch)
        .into()
}

fn tinytex_asset_for(os: &str, arch: &str) -> Result<TinytexAsset, String> {
    let base =
        format!("https://github.com/rstudio/tinytex-releases/releases/download/{TINYTEX_TAG}");
    match (os, arch) {
        ("windows", "x86_64") => Ok(tinytex_asset_metadata(
            &base,
            (
                "TinyTeX",
                "zip",
                ArchiveFormat::Zip,
                246_862_169,
                "313314cdf15ad94e78931f6eff9bfc978f233ece7e5877f26467afe0b40f377b",
                22_948,
                535_736_875,
                "cdc4ee187e1445c7157ca5387414d3e9539511df654ac353ccf67592ab652f37",
            ),
        )),
        ("macos", "x86_64" | "aarch64") => Ok(tinytex_asset_metadata(
            &base,
            (
                "TinyTeX",
                "tgz",
                ArchiveFormat::TarGz,
                265_813_745,
                "c1e6ee0474300c72395647aa93aca0ea4bb600192e9a22bf539d57a583acb5c5",
                19_994,
                517_999_787,
                "5018a2635526cc1d3a27b4eaa2bff8239c181afc6da01a063d1ff33809a3abd1",
            ),
        )),
        ("linux", "x86_64") => Ok(tinytex_asset_metadata(
            &base,
            (
                "TinyTeX",
                "tar.gz",
                ArchiveFormat::TarGz,
                200_145_836,
                "6f39005ce5c60863698793481352df75c051980b68a47726d49be9a00a377767",
                19_994,
                415_152_635,
                "a69e2c1225af6911235e2a2ca40bf4a7968df6a64dc70ac5a43448683b53c938",
            ),
        )),
        ("linux", "aarch64") => Ok(tinytex_asset_metadata(
            &base,
            (
                "TinyTeX-linux-arm64",
                "tar.xz",
                ArchiveFormat::TarXz,
                155_871_496,
                "c6713bf6c44048a4902040a08763c611deac3644b844f03d7244ae49a54a2a08",
                19_992,
                422_289_956,
                "87da0e4715f7d96e6aeb8a62532b036e1a47267be5f86aa4de962b2539868ce4",
            ),
        )),
        (unsupported_os, unsupported_arch) => {
            Err(tinytex_platform_error(unsupported_os, unsupported_arch))
        }
    }
}

type TinytexAssetMetadata = (
    &'static str,
    &'static str,
    ArchiveFormat,
    u64,
    &'static str,
    u64,
    u64,
    &'static str,
);

fn tinytex_asset_metadata(base: &str, metadata: TinytexAssetMetadata) -> TinytexAsset {
    let (
        name,
        extension,
        format,
        expected_bytes,
        expected_sha256,
        expected_members,
        expected_expanded_bytes,
        expected_manifest_sha256,
    ) = metadata;
    TinytexAsset {
        url: format!("{base}/{name}-{TINYTEX_TAG}.{extension}"),
        format,
        expected_bytes,
        expected_sha256,
        expected_members,
        expected_expanded_bytes,
        expected_manifest_sha256,
    }
}

fn tinytex_asset() -> Result<TinytexAsset, String> {
    tinytex_asset_for(std::env::consts::OS, std::env::consts::ARCH)
}

fn verify_tinytex_archive(path: &Path, asset: &TinytexAsset) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    use std::io::Read as _;

    let actual_bytes = std::fs::metadata(path)
        .map_err(|e| format!("could not inspect TinyTeX download: {e}"))?
        .len();
    if actual_bytes != asset.expected_bytes {
        return Err(format!(
            "TinyTeX download has an unexpected size: expected {} bytes, received {actual_bytes}.",
            asset.expected_bytes
        ));
    }

    let mut file =
        std::fs::File::open(path).map_err(|e| format!("could not verify TinyTeX download: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 128 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("could not verify TinyTeX download: {e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let actual_sha256 = format!("{:x}", hasher.finalize());
    if actual_sha256 != asset.expected_sha256 {
        return Err("TinyTeX download failed SHA-256 verification.".to_string());
    }
    Ok(())
}

struct TinytexInstallPaths {
    root: PathBuf,
    staging: PathBuf,
    download: PathBuf,
}

fn prepare_install_parent(parent: &Path) -> Result<(), String> {
    let data_root = paths::oleafly_root()?;
    if parent == data_root {
        return std::fs::create_dir_all(parent).map_err(|error| error.to_string());
    }
    crate::fsperm::create_private_dir(parent).map_err(|_| tinytex_path_error(&data_root))
}

fn prepare_install_paths() -> Result<TinytexInstallPaths, String> {
    let parent = tinytex_parent()?;
    prepare_install_parent(&parent)?;
    let paths = TinytexInstallPaths {
        root: tinytex_root()?,
        staging: tinytex_staging_root()?,
        download: tinytex_download_path()?,
    };
    migrate_legacy_download(&paths.download)?;
    ensure_install_space(&parent)?;
    Ok(paths)
}

fn migrate_legacy_download(download: &Path) -> Result<(), String> {
    let legacy = legacy_tinytex_download_path()?;
    if let Some(profile_download) = profile_tinytex_paths().pop() {
        if !download.exists() && profile_download.is_file() {
            let _ = std::fs::rename(&profile_download, download);
        }
    }
    if download.exists() || !legacy.is_file() {
        return Ok(());
    }
    std::fs::rename(&legacy, download)
        .map_err(|error| format!("failed to migrate the partial TinyTeX download: {error}"))
}

fn ensure_install_space(app_root: &Path) -> Result<(), String> {
    let Some(free) = free_disk_space(app_root) else {
        return Ok(());
    };
    if free >= MIN_FREE_BYTES {
        return Ok(());
    }
    Err(crate::app_error::AppError::new("tex.tinytex_disk_space")
        .param("needed", format!("{:.1}", gigabytes(MIN_FREE_BYTES)))
        .param("free", format!("{:.1}", gigabytes(free)))
        .into())
}

async fn clean_redundant_install_files() -> Result<(), String> {
    let paths = [
        tinytex_staging_root()?,
        tinytex_backup_root()?,
        tinytex_download_path()?,
        legacy_tinytex_download_path()?,
    ];
    tauri::async_runtime::spawn_blocking(move || {
        for path in paths {
            let _ = remove_install_path(&path);
        }
    })
    .await
    .map_err(|error| error.to_string())
}

enum DownloadStop {
    NextSource(String),
    Oversized,
    Fatal(String),
}

fn install_cancelled_error() -> String {
    crate::app_error::AppError::new("tex.tinytex_install_cancelled").into()
}

fn verification_failed_error() -> String {
    crate::app_error::AppError::new("tex.tinytex_verification_failed").into()
}

fn download_network_error(error: &reqwest::Error) -> DownloadStop {
    let _ = crate::project::append_app_log(format!("TinyTeX download failed: {error}"));
    DownloadStop::NextSource(match error.status() {
        Some(status) => crate::app_error::AppError::new("tex.tinytex_download_refused")
            .param("status", status.as_u16())
            .into(),
        None => crate::app_error::AppError::new("tex.tinytex_download_failed").into(),
    })
}

fn download_stalled_error(stall: std::time::Duration) -> DownloadStop {
    DownloadStop::NextSource(
        crate::app_error::AppError::new("tex.tinytex_download_stalled")
            .param("seconds", stall.as_secs())
            .into(),
    )
}

fn download_interrupted_error(received: u64, total: u64) -> DownloadStop {
    DownloadStop::NextSource(
        crate::app_error::AppError::new("tex.tinytex_download_interrupted")
            .param("received", received / 1_000_000)
            .param("total", total / 1_000_000)
            .into(),
    )
}

fn local_download_error(error: impl ToString) -> DownloadStop {
    DownloadStop::Fatal(
        crate::app_error::AppError::new("tex.tinytex_download_write_failed")
            .detail(error.to_string())
            .into(),
    )
}

struct TinytexDownload<'a, P> {
    path: &'a Path,
    asset: &'a TinytexAsset,
    stall: std::time::Duration,
    cancel: &'a crate::toolchain_download::CancelToken,
    progress: P,
}

impl<P: Fn(u64)> TinytexDownload<'_, P> {
    async fn run(&self, urls: &[&str]) -> Result<(), String> {
        let mut first_failure = None;
        for url in urls {
            let outcome = self.fetch(url).await;
            remember_tinytex_source(url, &outcome);
            match outcome {
                Ok(()) => return Ok(()),
                Err(DownloadStop::Fatal(error)) => return Err(error),
                Err(DownloadStop::NextSource(error)) => {
                    first_failure.get_or_insert(error);
                }
                Err(DownloadStop::Oversized) => {
                    first_failure.get_or_insert_with(verification_failed_error);
                }
            }
        }
        Err(first_failure.unwrap_or_else(|| {
            crate::app_error::AppError::new("tex.tinytex_download_failed").into()
        }))
    }

    async fn fetch(&self, url: &str) -> Result<(), DownloadStop> {
        let mut already = tokio::fs::metadata(self.path)
            .await
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        if already > self.asset.expected_bytes {
            let _ = tokio::fs::remove_file(self.path).await;
            already = 0;
        }
        if already == self.asset.expected_bytes {
            return Ok(());
        }
        let (response, resuming) = tokio::select! {
            biased;
            () = self.cancel.cancelled() => {
                return Err(DownloadStop::Fatal(install_cancelled_error()));
            }
            opened = self.open(url, already) => opened?,
        };
        let mut file = open_download_file(self.path, resuming)
            .await
            .map_err(local_download_error)?;
        let received = if resuming { already } else { 0 };
        let copied = self.copy(&mut file, response, received).await;
        let flushed = tokio::io::AsyncWriteExt::flush(&mut file).await;
        drop(file);
        match copied {
            Err(DownloadStop::Oversized) => {
                let _ = tokio::fs::remove_file(self.path).await;
                Err(DownloadStop::Oversized)
            }
            Err(stop) => Err(stop),
            Ok(()) => flushed.map_err(local_download_error),
        }
    }

    async fn open(
        &self,
        url: &str,
        already: u64,
    ) -> Result<(reqwest::Response, bool), DownloadStop> {
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(30))
            .timeout(std::time::Duration::from_secs(2 * 60 * 60))
            .build()
            .map_err(|error| {
                DownloadStop::Fatal(format!("could not initialize TinyTeX downloader: {error}"))
            })?;
        let mut request = client.get(url);
        if already > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={already}-"));
        }
        let response = tokio::time::timeout(self.stall, request.send())
            .await
            .map_err(|_| download_stalled_error(self.stall))?
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| download_network_error(&error))?;
        let resuming = response.status() == reqwest::StatusCode::PARTIAL_CONTENT && already > 0;
        if let Some(response_bytes) = response.content_length() {
            let claimed_total = if resuming {
                already.checked_add(response_bytes)
            } else {
                Some(response_bytes)
            };
            if claimed_total != Some(self.asset.expected_bytes) {
                return Err(DownloadStop::NextSource(verification_failed_error()));
            }
        }
        Ok((response, resuming))
    }

    async fn copy(
        &self,
        file: &mut tokio::fs::File,
        response: reqwest::Response,
        mut received: u64,
    ) -> Result<(), DownloadStop> {
        use futures_util::StreamExt as _;
        use tokio::io::AsyncWriteExt as _;

        let total = self.asset.expected_bytes;
        let mut stream = response.bytes_stream();
        loop {
            let next = tokio::select! {
                biased;
                () = self.cancel.cancelled() => {
                    return Err(DownloadStop::Fatal(install_cancelled_error()));
                }
                next = tokio::time::timeout(self.stall, stream.next()) => next,
            };
            let Some(chunk) = next.map_err(|_| download_stalled_error(self.stall))? else {
                break;
            };
            let chunk = chunk.map_err(|error| {
                let _ = crate::project::append_app_log(format!(
                    "TinyTeX download interrupted: {error}"
                ));
                download_interrupted_error(received, total)
            })?;
            received =
                checked_received_bytes(received, chunk.len()).map_err(DownloadStop::Fatal)?;
            if received > total {
                return Err(DownloadStop::Oversized);
            }
            file.write_all(&chunk).await.map_err(local_download_error)?;
            (self.progress)(received);
        }
        if received == total {
            Ok(())
        } else {
            Err(download_interrupted_error(received, total))
        }
    }
}

fn remember_tinytex_source(url: &str, outcome: &Result<(), DownloadStop>) {
    if cfg!(test) {
        return;
    }
    match outcome {
        Ok(()) => oleafly_core::download_sources::note_success(url),
        Err(DownloadStop::NextSource(_) | DownloadStop::Oversized) => {
            oleafly_core::download_sources::note_failure(url)
        }
        Err(DownloadStop::Fatal(_)) => {}
    }
}

async fn open_download_file(path: &Path, resuming: bool) -> Result<tokio::fs::File, String> {
    if resuming {
        tokio::fs::OpenOptions::new()
            .append(true)
            .open(path)
            .await
            .map_err(|error| error.to_string())
    } else {
        tokio::fs::File::create(path)
            .await
            .map_err(|error| error.to_string())
    }
}

fn checked_received_bytes(received: u64, chunk_bytes: usize) -> Result<u64, String> {
    received
        .checked_add(chunk_bytes as u64)
        .ok_or_else(|| "TinyTeX download size overflowed.".to_string())
}

async fn download_tinytex(
    app: &tauri::AppHandle,
    path: &Path,
    asset: &TinytexAsset,
    cancel: &crate::toolchain_download::CancelToken,
) -> Result<(), String> {
    use tauri::Emitter as _;

    let total = asset.expected_bytes;
    let urls = oleafly_core::download_sources::arrange(&asset.download_urls());
    TinytexDownload {
        path,
        asset,
        stall: TINYTEX_STALL_TIMEOUT,
        cancel,
        progress: |received| {
            let _ = app.emit(
                "tinytex-install-progress",
                EngineProgress {
                    phase: "download",
                    received,
                    total: Some(total),
                },
            );
        },
    }
    .run(&urls.iter().map(String::as_str).collect::<Vec<_>>())
    .await
}

async fn verify_download(path: &Path, asset: &TinytexAsset) -> Result<(), String> {
    let verify_path = path.to_path_buf();
    let verify_asset = asset.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        verify_tinytex_archive(&verify_path, &verify_asset)
    })
    .await
    .map_err(|error| error.to_string())?;
    if let Err(error) = result {
        let _ = crate::project::append_app_log(format!("TinyTeX verification failed: {error}"));
        let _ = tokio::fs::remove_file(path).await;
        return Err(verification_failed_error());
    }
    Ok(())
}

fn unpack_error(error: String) -> String {
    if error.starts_with(crate::app_error::PREFIX) {
        return error;
    }
    let code = if error.contains("TinyTeX archive") || error.contains("TinyTeX ZIP") {
        "tex.tinytex_integrity_failed"
    } else {
        "tex.tinytex_unpack_failed"
    };
    crate::app_error::AppError::new(code).detail(error).into()
}

async fn extract_tinytex(
    app: &tauri::AppHandle,
    paths: &TinytexInstallPaths,
    asset: &TinytexAsset,
    cancel: &crate::toolchain_download::CancelToken,
) -> Result<(), String> {
    use tauri::Emitter as _;

    let _ = app.emit(
        "tinytex-install-progress",
        EngineProgress {
            phase: "extract",
            received: 0,
            total: None,
        },
    );
    let download = paths.download.clone();
    let staging = paths.staging.clone();
    let extract_staging = staging.clone();
    let extract_asset = asset.clone();
    let stop = cancel.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        remove_install_path(&extract_staging)?;
        std::fs::create_dir_all(&extract_staging)
            .map_err(|error| format!("failed to create TinyTeX staging directory: {error}"))?;
        crate::tinytex_archive::extract_all_until(
            &download,
            extract_asset.format,
            extract_asset.member_policy(),
            &extract_staging,
            &|| stop.is_cancelled(),
        )
        .map_err(|error| {
            if stop.is_cancelled() {
                install_cancelled_error()
            } else {
                error
            }
        })
    })
    .await
    .map_err(|error| error.to_string())?;
    if result.is_err() {
        let _ = tauri::async_runtime::spawn_blocking(move || remove_install_path(&staging)).await;
    }
    result.map_err(unpack_error)
}

fn staged_validation_error(error: String) -> String {
    let code = crate::app_error::code(&error);
    if code.is_some_and(|code| code.starts_with("tex.perl_")) {
        return error;
    }
    crate::app_error::AppError::new("tex.tinytex_validation_failed")
        .detail(crate::app_error::english_error(&error))
        .into()
}

async fn validate_staged_tinytex(
    app: &tauri::AppHandle,
    staging: &Path,
    asset: &TinytexAsset,
) -> Result<(), String> {
    use tauri::Emitter as _;

    let needs_latexmk = find_in_texdir(staging, "lualatex")
        .and_then(|lualatex| sibling_tool(&lualatex, "latexmk"))
        .is_none();
    if needs_latexmk {
        let _ = app.emit(
            "tinytex-install-progress",
            EngineProgress {
                phase: "packages",
                received: 0,
                total: None,
            },
        );
    }
    if let Err(error) = prepare_staged_tinytex(staging).await {
        let failed_staging = staging.to_path_buf();
        let _ = tauri::async_runtime::spawn_blocking(move || remove_install_path(&failed_staging))
            .await;
        return Err(staged_validation_error(error));
    }
    write_install_marker(staging, asset)
}

async fn publish_tinytex(
    state: &AppState,
    paths: &TinytexInstallPaths,
    asset: &TinytexAsset,
) -> Result<EngineInfo, String> {
    let _compile = state.compile_lock.lock().await;
    let _figure_compile = state.figure_compile_lock.lock().await;
    let _runtime = acquire_tex_runtime_write()?;
    let staging = paths.staging.clone();
    let root = paths.root.clone();
    tauri::async_runtime::spawn_blocking(move || publish_staged_tinytex(&staging, &root))
        .await
        .map_err(|error| error.to_string())??;
    match validate_tinytex_root_unlocked(&paths.root, asset).await {
        Ok(info) => {
            let root = paths.root.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || finalize_published_tinytex(&root))
                .await;
            Ok(info)
        }
        Err(error) => rollback_failed_publish(&paths.root, error).await,
    }
}

async fn rollback_failed_publish(
    root: &Path,
    validation_error: String,
) -> Result<EngineInfo, String> {
    let rollback_root = root.to_path_buf();
    let rollback =
        tauri::async_runtime::spawn_blocking(move || rollback_published_tinytex(&rollback_root))
            .await
            .map_err(|error| error.to_string())?;
    match rollback {
        Ok(()) => Err(staged_validation_error(validation_error)),
        Err(rollback_error) => Err(
            crate::app_error::AppError::new("tex.tinytex_rollback_failed")
                .detail(format!(
                    "{}; {rollback_error}",
                    crate::app_error::english_error(&validation_error)
                ))
                .into(),
        ),
    }
}

async fn reuse_existing_tinytex(asset: &TinytexAsset) -> Result<Option<EngineInfo>, String> {
    let root = tinytex_root()?;
    let Ok(existing) = validate_tinytex_root(&root, asset).await else {
        return Ok(None);
    };
    let _ = clean_redundant_install_files().await;
    Ok(Some(existing))
}

fn stop_if_cancelled(cancel: &crate::toolchain_download::CancelToken) -> Result<(), String> {
    if cancel.is_cancelled() {
        return Err(install_cancelled_error());
    }
    Ok(())
}

async fn install_prepared_tinytex(
    app: &tauri::AppHandle,
    state: &AppState,
    asset: &TinytexAsset,
    cancel: &crate::toolchain_download::CancelToken,
) -> Result<EngineInfo, String> {
    ensure_tinytex_perl().await?;
    let paths = prepare_install_paths()?;
    download_tinytex(app, &paths.download, asset, cancel).await?;
    verify_download(&paths.download, asset).await?;
    stop_if_cancelled(cancel)?;
    extract_tinytex(app, &paths, asset, cancel).await?;
    stop_if_cancelled(cancel)?;
    validate_staged_tinytex(app, &paths.staging, asset).await?;
    if let Err(error) = stop_if_cancelled(cancel) {
        let staged = paths.staging.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || remove_install_path(&staged)).await;
        return Err(error);
    }
    let installed = publish_tinytex(state, &paths, asset).await;
    if installed.is_ok() {
        let _ = tokio::fs::remove_file(&paths.download).await;
    }
    installed
}

fn coded_install_error(error: String) -> String {
    if error.starts_with(crate::app_error::PREFIX) {
        return error;
    }
    crate::app_error::AppError::new("tex.tinytex_install_failed")
        .detail(error)
        .into()
}

static INSTALL_CANCEL: std::sync::Mutex<Option<crate::toolchain_download::CancelToken>> =
    std::sync::Mutex::new(None);

struct InstallCancelSlot(crate::toolchain_download::CancelToken);

impl InstallCancelSlot {
    fn open() -> Self {
        let token = crate::toolchain_download::CancelToken::new();
        *INSTALL_CANCEL
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(token.clone());
        Self(token)
    }
}

impl Drop for InstallCancelSlot {
    fn drop(&mut self) {
        *INSTALL_CANCEL
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
    }
}

#[tauri::command]
pub fn cancel_tinytex_install() {
    if let Some(token) = INSTALL_CANCEL
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .as_ref()
    {
        token.cancel();
    }
}

async fn run_tinytex_install(
    app: &tauri::AppHandle,
    state: &AppState,
) -> Result<EngineInfo, String> {
    let _install = TinytexMutationGuard::acquire_install()
        .map_err(|_| String::from(crate::app_error::AppError::new("tex.tinytex_install_busy")))?;
    {
        let _runtime = acquire_tex_runtime_write()?;
        tauri::async_runtime::spawn_blocking(recover_interrupted_publish)
            .await
            .map_err(|error| error.to_string())??;
    }
    let asset = tinytex_asset()?;
    if let Some(existing) = reuse_existing_tinytex(&asset).await? {
        return Ok(existing);
    }
    let cancel = InstallCancelSlot::open();
    install_prepared_tinytex(app, state, &asset, &cancel.0).await
}

#[tauri::command]
pub async fn install_tinytex(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<EngineInfo, String> {
    run_tinytex_install(&app, state.inner())
        .await
        .map_err(coded_install_error)
}

#[tauri::command]
pub async fn delete_tinytex(state: tauri::State<'_, AppState>) -> Result<(), String> {
    delete_tinytex_synchronized(&state).await
}

async fn delete_tinytex_synchronized(state: &AppState) -> Result<(), String> {
    let _delete = TinytexMutationGuard::acquire_maintenance()?;
    let _compile = state.compile_lock.lock().await;
    let _figure_compile = state.figure_compile_lock.lock().await;
    let _runtime = acquire_tex_runtime_write()?;
    tauri::async_runtime::spawn_blocking(delete_tinytex_paths)
        .await
        .map_err(|e| e.to_string())?
}

fn tinytex_paths_to_delete(
    parent: Result<PathBuf, String>,
    profile: Vec<PathBuf>,
) -> Result<Vec<PathBuf>, String> {
    let managed = match parent {
        Ok(parent) => tinytex_paths_in(&parent).to_vec(),
        Err(_) if !profile.is_empty() => Vec::new(),
        Err(error) => return Err(error),
    };
    Ok(managed.into_iter().chain(profile).collect())
}

fn delete_tinytex_paths() -> Result<(), String> {
    let parent = tinytex_parent();
    for path in tinytex_paths_to_delete(parent.clone(), profile_tinytex_paths())? {
        remove_install_path(&path)?;
    }
    if let (Ok(parent), Ok(data_root)) = (parent, paths::oleafly_root()) {
        if parent != data_root {
            let _ = std::fs::remove_dir(parent);
        }
    }
    Ok(())
}

fn tlmgr_path() -> Result<String, String> {
    let active = crate::tex_distro::active_latexmk_distribution();
    let manager = active
        .as_ref()
        .and_then(|distribution| distribution.system_package_manager.clone());
    active
        .and_then(|distribution| distribution.tlmgr)
        .ok_or_else(|| match manager {
            Some(manager) => packages::system_manager_error(&manager),
            None => crate::app_error::AppError::new("tex.no_package_manager").into(),
        })
}

pub(crate) fn tlmgr_can_add_binaries(tlmgr: &str) -> bool {
    if tlmgr_is_managed(tlmgr) {
        return true;
    }
    let Ok(resolved) = std::fs::canonicalize(tlmgr) else {
        return false;
    };
    resolved
        .ancestors()
        .map(|dir| dir.join("tlpkg"))
        .find(|dir| dir.is_dir())
        .is_some_and(|tlpkg| tempfile::tempfile_in(tlpkg).is_ok())
}

#[tauri::command]
pub async fn tlmgr_installed(user_tree: Option<bool>) -> Result<Vec<String>, String> {
    let tlmgr = tlmgr_path()?;
    if user_tree == Some(true) {
        return tlmgr_user_installed_at(&tlmgr).await;
    }
    tlmgr_installed_at(&tlmgr).await
}

async fn tlmgr_user_installed_at(tlmgr: &str) -> Result<Vec<String>, String> {
    let Some(tree) = tlmgr_user_tree(tlmgr).await else {
        return Ok(Vec::new());
    };
    tlmgr_user_installed_in(tlmgr, &tree).await
}

async fn tlmgr_user_installed_in(tlmgr: &str, tree: &Path) -> Result<Vec<String>, String> {
    if !user_tree_is_initialised(tree) {
        return Ok(Vec::new());
    }
    let _runtime = acquire_tex_runtime_read()?;
    let output = run_tex_utility(
        Path::new(tlmgr),
        &[
            "--usermode".into(),
            "list".into(),
            "--only-installed".into(),
        ],
        TLMGR_INFO_TIMEOUT,
    )
    .await?;
    if !output.success {
        return Err(utility_error(&output));
    }
    Ok(parse_tlmgr_list(&output.stdout))
}

fn parse_tlmgr_list(stdout: &str) -> Vec<String> {
    let mut names: Vec<String> = stdout
        .lines()
        .map(|line| {
            let line = line.trim();
            let line = line.strip_prefix("i ").unwrap_or(line);
            line.split(':')
                .next()
                .unwrap_or_default()
                .trim()
                .to_string()
        })
        .filter(|name| validate_package_names(std::slice::from_ref(name)).is_ok())
        .collect();
    names.sort();
    names.dedup();
    names
}

async fn tlmgr_installed_at(tlmgr: &str) -> Result<Vec<String>, String> {
    let _runtime = acquire_tex_runtime_read()?;
    let output = run_tex_utility(
        Path::new(tlmgr),
        &[
            "info".into(),
            "--only-installed".into(),
            "--data".into(),
            "name".into(),
        ],
        TLMGR_INFO_TIMEOUT,
    )
    .await?;
    if let Some(error) = packages::system_manager_refusal(&output) {
        return Err(error);
    }
    if !output.success {
        return Err(utility_error(&output));
    }
    Ok(output
        .stdout
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect())
}

pub async fn tlmgr_installed_versions_at(
    tlmgr: &str,
) -> Result<std::collections::BTreeMap<String, String>, String> {
    let _runtime = acquire_tex_runtime_read()?;
    let output = run_tex_utility(
        Path::new(tlmgr),
        &[
            "info".into(),
            "--only-installed".into(),
            "--data".into(),
            "name,cat-version".into(),
        ],
        TLMGR_INFO_TIMEOUT,
    )
    .await?;
    if !output.success {
        return Err(utility_error(&output));
    }
    Ok(parse_tlmgr_versions(&output.stdout))
}

/// Parse `tlmgr info --only-installed --data name,cat-version` output: one
/// `name,version` pair per line, version possibly empty (packages the CTAN
/// catalogue has no version for).
fn parse_tlmgr_versions(stdout: &str) -> std::collections::BTreeMap<String, String> {
    let mut versions = std::collections::BTreeMap::new();
    for line in stdout.lines() {
        let Some((name, version)) = line.trim().split_once(',') else {
            continue;
        };
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        let version = version.trim();
        versions.insert(
            name.to_string(),
            if version.is_empty() {
                "installed".to_string()
            } else {
                version.to_string()
            },
        );
    }
    versions
}

#[tauri::command]
pub async fn tlmgr_install(
    state: tauri::State<'_, AppState>,
    packages: Vec<String>,
) -> Result<String, String> {
    tlmgr_mutate_synchronized(&state, "install", packages, false).await
}

#[tauri::command]
pub async fn tlmgr_remove(
    state: tauri::State<'_, AppState>,
    packages: Vec<String>,
    user_tree: Option<bool>,
) -> Result<String, String> {
    tlmgr_mutate_synchronized(&state, "remove", packages, user_tree == Some(true)).await
}

pub(crate) fn flow_budget_message(budget: std::time::Duration) -> String {
    let minutes = budget.as_secs() / 60;
    let span = if minutes >= 1 {
        format!("{minutes} minutes")
    } else {
        format!("{} seconds", budget.as_secs().max(1))
    };
    crate::app_error::AppError::new("tex.package_operation_timeout")
        .param("span", span)
        .into()
}

pub(crate) async fn within_flow_budget<F>(
    budget: std::time::Duration,
    work: F,
) -> Result<String, String>
where
    F: std::future::Future<Output = Result<String, String>>,
{
    match tokio::time::timeout(budget, work).await {
        Ok(result) => result,
        Err(_) => Err(flow_budget_message(budget)),
    }
}

/// Names are validated to a safe charset so they cannot be flags/paths. Real
/// TeX Live package names start with a letter or digit; a leading `-` or `.`
/// would read as a flag or a relative path.
fn validate_package_names(packages: &[String]) -> Result<(), String> {
    for p in packages {
        let starts_safe = p.chars().next().is_some_and(|c| c.is_ascii_alphanumeric());
        if !starts_safe
            || !p
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        {
            return Err(format!("invalid package name: {p}"));
        }
    }
    Ok(())
}

async fn tlmgr_mutate_synchronized(
    state: &AppState,
    action: &str,
    packages: Vec<String>,
    user_mode: bool,
) -> Result<String, String> {
    if packages.is_empty() {
        return Ok(String::new());
    }
    validate_package_names(&packages)?;
    let _mutation = TinytexMutationGuard::acquire_maintenance()?;
    let _quit_gate = PackageMutation::start();
    let _compile = state.compile_lock.lock().await;
    let _figure_compile = state.figure_compile_lock.lock().await;
    let _runtime = acquire_tex_runtime_write()?;
    let tlmgr = tlmgr_path()?;
    within_flow_budget(TLMGR_FLOW_BUDGET, async {
        if user_mode {
            tlmgr_usermode_run_at(&tlmgr, action, packages).await
        } else {
            tlmgr_run_at(&tlmgr, action, packages).await
        }
    })
    .await
}

fn expand_tex_tree_path(value: &str) -> Option<PathBuf> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    if let Some(rest) = value.strip_prefix('~') {
        let rest = rest.trim_start_matches(['/', '\\']);
        let home = paths::home_dir().ok()?;
        return Some(if rest.is_empty() {
            home
        } else {
            home.join(rest)
        });
    }
    let path = PathBuf::from(value);
    path.is_absolute().then_some(path)
}

async fn kpsewhich_var_value(kpsewhich: &Path, variable: &str) -> Option<PathBuf> {
    let output = run_tex_utility(
        kpsewhich,
        &[format!("--var-value={variable}")],
        TLMGR_INFO_TIMEOUT,
    )
    .await
    .ok()?;
    if !output.success {
        return None;
    }
    expand_tex_tree_path(output.stdout.lines().next().unwrap_or_default())
}

async fn tlmgr_user_tree(tlmgr: &str) -> Option<PathBuf> {
    if let Some(configured) = std::env::var_os("TEXMFHOME")
        .and_then(|value| expand_tex_tree_path(&value.to_string_lossy()))
    {
        return Some(configured);
    }
    if let Some(kpsewhich) = Path::new(tlmgr)
        .parent()
        .and_then(|dir| crate::tex_distro::find_tool_in_dir(dir, "kpsewhich"))
    {
        if let Some(tree) = kpsewhich_var_value(&kpsewhich, "TEXMFHOME").await {
            return Some(tree);
        }
    }
    paths::home_dir().ok().map(|home| home.join("texmf"))
}

fn user_tree_is_initialised(tree: &Path) -> bool {
    tree.join("tlpkg/texlive.tlpdb").is_file()
}

fn is_permission_failure(output: &TexUtilityOutput) -> bool {
    let text = format!("{}\n{}", output.stdout, output.stderr).to_ascii_lowercase();
    ["permission denied", "cannot write", "not writable"]
        .iter()
        .any(|marker| text.contains(marker))
}

async fn tlmgr_attempt(
    tlmgr: &str,
    args: &[String],
    repository: Option<&str>,
    managed: bool,
) -> Result<TexUtilityOutput, String> {
    let output = run_tlmgr_mutation(tlmgr, args, repository, managed).await?;
    match packages::system_manager_refusal(&output) {
        Some(error) => Err(error),
        None => Ok(output),
    }
}

async fn tlmgr_run_with_archive(
    tlmgr: &str,
    args: &[String],
    managed: bool,
) -> Result<TexUtilityOutput, String> {
    let configured = packages::configured_repository(tlmgr);
    let output = tlmgr_attempt(tlmgr, args, configured.as_deref(), managed).await?;
    let Some(refusal) = packages::cross_release_refusal(&output, managed) else {
        check_tlmgr_self_update(tlmgr, &output)?;
        return Ok(output);
    };
    if let Some(repository) = packages::archived_repository(&output) {
        let archived = tlmgr_attempt(tlmgr, args, Some(&repository), managed).await?;
        if packages::cross_release_refusal(&archived, managed).is_none()
            && !tlmgr_wants_self_update(&archived)
            && (archived.success || is_permission_failure(&archived))
        {
            return Ok(archived);
        }
    }
    Err(refusal)
}

async fn tlmgr_run_at(tlmgr: &str, action: &str, packages: Vec<String>) -> Result<String, String> {
    let user_tree = if action == "install" {
        tlmgr_user_tree(tlmgr).await
    } else {
        None
    };
    tlmgr_run_with_user_tree(tlmgr, action, packages, user_tree).await
}

async fn tlmgr_usermode_run_at(
    tlmgr: &str,
    action: &str,
    packages: Vec<String>,
) -> Result<String, String> {
    if packages.is_empty() {
        return Ok(String::new());
    }
    validate_package_names(&packages)?;
    let mut args = vec!["--usermode".to_string(), action.to_string(), "--".into()];
    args.extend(packages);
    let output = tlmgr_run_with_archive(tlmgr, &args, tlmgr_is_managed(tlmgr)).await?;
    if !output.success {
        return Err(packages::package_command_error(
            &output,
            "TeX Live could not complete the package operation.",
        ));
    }
    Ok(format!("{}{}", output.stdout, output.stderr))
}

async fn tlmgr_run_with_user_tree(
    tlmgr: &str,
    action: &str,
    packages: Vec<String>,
    user_tree: Option<PathBuf>,
) -> Result<String, String> {
    tlmgr_run_recovering(tlmgr, action, packages, user_tree, tlmgr_is_managed(tlmgr)).await
}

async fn tlmgr_run_recovering(
    tlmgr: &str,
    action: &str,
    packages: Vec<String>,
    user_tree: Option<PathBuf>,
    managed: bool,
) -> Result<String, String> {
    if packages.is_empty() {
        return Ok(String::new());
    }
    validate_package_names(&packages)?;
    let mut args = vec![action.to_string(), "--".into()];
    args.extend(packages.clone());
    let output = tlmgr_run_with_archive(tlmgr, &args, managed).await?;
    if output.success {
        return Ok(format!("{}{}", output.stdout, output.stderr));
    }
    if action == "install" && is_permission_failure(&output) {
        if let Some(tree) = user_tree {
            return tlmgr_install_into_user_tree(tlmgr, &tree, packages).await;
        }
    }
    Err(packages::package_command_error(
        &output,
        "TeX Live could not complete the package operation.",
    ))
}

async fn tlmgr_install_into_user_tree(
    tlmgr: &str,
    tree: &Path,
    packages: Vec<String>,
) -> Result<String, String> {
    if !user_tree_is_initialised(tree) {
        let init = run_tex_utility(
            Path::new(tlmgr),
            &["init-usertree".to_string()],
            TLMGR_MUTATION_TIMEOUT,
        )
        .await?;
        if !init.success && !user_tree_is_initialised(tree) {
            let detail = packages::package_command_error(&init, "tlmgr gave no reason.");
            return Err(format!(
                "Oleafly could not set up your personal TeX tree at {}. {detail}",
                tree.display()
            ));
        }
    }
    let output = tlmgr_usermode_run_at(tlmgr, "install", packages).await?;
    Ok(format!(
        "[Oleafly] The system TeX tree is not writable, so the packages went into your personal tree at {}.\n{output}",
        tree.display()
    ))
}

#[derive(Clone, serde::Serialize)]
pub struct TaggedCompileResult {
    pub success: bool,
    pub has_pdf: bool,
    pub output_id: Option<String>,
    pub output_revision: Option<u64>,
    pub log: String,
}

fn tagged_lualatex_args(out_dir: &str, main_doc: &str) -> Vec<String> {
    vec![
        "-no-shell-escape".into(),
        "--nosocket".into(),
        "-interaction=nonstopmode".into(),
        "-file-line-error".into(),
        format!("-output-directory={out_dir}"),
        format!("-jobname={}", paths::ENTRY_STEM),
        "--".into(),
        main_doc.into(),
    ]
}

/// The build folder as LuaTeX should see it. On Windows the canonical build
/// path starts with `\\?\`: LuaTeX writes the .aux through it but can't read
/// it back at `\end{document}`, so every tagged compile stopped there.
fn tagged_output_dir(build_dir: &Path) -> String {
    crate::project_availability::without_verbatim_prefix(build_dir)
        .to_string_lossy()
        .into_owned()
}

struct TaggedCompilePlan {
    project_id: String,
    main_doc: String,
    meta: crate::project::ProjectMeta,
    lualatex: PathBuf,
    working_dir: PathBuf,
    search: Vec<(&'static str, String)>,
    pdf: PathBuf,
    args: Vec<String>,
}

fn tagged_entry(
    location: &crate::project_location::ProjectLocation,
    main_doc: &str,
) -> (PathBuf, String) {
    location
        .compile_search_dir(main_doc)
        .and_then(|directory| {
            let relative = directory.strip_prefix(&location.root).ok()?;
            let entry = Path::new(main_doc).strip_prefix(relative).ok()?;
            let entry = entry.to_string_lossy().replace('\\', "/");
            Some((directory, entry))
        })
        .unwrap_or_else(|| (location.root.clone(), main_doc.to_owned()))
}

struct TaggedCompileExecution {
    success: bool,
    output_id: Option<String>,
    log: String,
}

async fn prepare_tagged_compile(
    project_id: String,
    main_doc: String,
) -> Result<TaggedCompilePlan, String> {
    crate::trust::require_trusted(&project_id, crate::trust::Capability::SystemTex)?;
    if oleafly_core::SourceFamily::of(&main_doc) != Some(oleafly_core::SourceFamily::Latex) {
        return Err(format!("{main_doc} is not a LaTeX document"));
    }
    let meta = crate::project::read_compile_meta(&project_id, &main_doc)?;
    let lualatex = find_engine().await.lualatex.ok_or_else(|| {
        String::from(crate::app_error::AppError::new(
            "tex.tagging_engine_missing",
        ))
    })?;
    let location = crate::project_location::locate(&project_id)?;
    let build_dir = paths::build_dir(&project_id)?;
    let tex_path = crate::project::resolve_in_project(&project_id, &main_doc)?;
    if !tex_path.exists() {
        return Err(format!("main document not found: {main_doc}"));
    }
    tokio::fs::create_dir_all(&build_dir)
        .await
        .map_err(|error| error.to_string())?;
    let pdf = build_dir.join(format!("{}.pdf", paths::ENTRY_STEM));
    remove_stale_tagged_pdf(&pdf)?;
    let (working_dir, entry) = tagged_entry(&location, &main_doc);
    let args = tagged_lualatex_args(&tagged_output_dir(&build_dir), &entry);
    let search = oleafly_core::search_from_compile_dir(&location.root, &working_dir);
    Ok(TaggedCompilePlan {
        project_id,
        main_doc,
        meta,
        lualatex: PathBuf::from(lualatex),
        working_dir,
        search,
        pdf,
        args,
    })
}

fn remove_stale_tagged_pdf(pdf: &Path) -> Result<(), String> {
    match std::fs::remove_file(pdf) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!(
            "failed to clear stale tagged PDF {}: {error}",
            pdf.display()
        )),
    }
}

fn lualatex_run_failure(error: String) -> String {
    if crate::app_error::code(&error).is_some() {
        return error;
    }
    format!("failed to run lualatex: {error}")
}

async fn run_tagged_compile(
    plan: &TaggedCompilePlan,
    cancel: &crate::state::CompileCancel,
    cancel_guard: crate::document_engine::CompileCancelScope<'_>,
) -> Result<TaggedCompileExecution, String> {
    let mut log = String::new();
    let mut success = false;
    for pass in 0..2 {
        let (pass_log, exit_code) = crate::document_engine::run_supervised_external_cancellable(
            &plan.lualatex,
            &plan.args,
            &plan.working_dir,
            &plan.search,
            cancel,
        )
        .await
        .map_err(lualatex_run_failure)?;
        log = pass_log;
        success = exit_code == Some(0);
        if !success && pass == 0 {
            break;
        }
    }
    if cancel_guard.finish() {
        success = false;
        log.push_str("\nOleafly stopped the tagged compile on request.\n");
    }
    let pdf = plan.pdf.clone();
    let output_id = tauri::async_runtime::spawn_blocking(move || {
        std::fs::read(&pdf)
            .ok()
            .map(|bytes| crate::compiled_output::fingerprint(&pdf, &bytes))
    })
    .await
    .map_err(|error| format!("failed to verify tagged compiler output: {error}"))?;
    Ok(TaggedCompileExecution {
        success,
        output_id,
        log,
    })
}

fn publish_tagged_compile(
    state: &AppState,
    plan: &TaggedCompilePlan,
    execution: TaggedCompileExecution,
) -> TaggedCompileResult {
    let has_pdf = execution.output_id.is_some();
    let mut result = TaggedCompileResult {
        success: execution.success && has_pdf,
        has_pdf,
        output_id: execution.output_id,
        output_revision: None,
        log: execution.log,
    };
    if let Err(error) =
        crate::project::ensure_compile_meta_unchanged(&plan.project_id, &plan.main_doc, &plan.meta)
    {
        result.success = false;
        result.has_pdf = false;
        result.output_id = None;
        result
            .log
            .push_str(&format!("\nOleafly rejected the tagged output: {error}"));
        return result;
    }
    if result.success {
        result.output_revision = Some(
            state
                .compile_output_revision
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
                + 1,
        );
    }
    result
}

#[tauri::command]
pub async fn compile_tagged(
    state: tauri::State<'_, AppState>,
    project_id: String,
    main_doc: String,
) -> Result<TaggedCompileResult, String> {
    let _guard = state.compile_lock.lock().await;
    let _build = crate::build_hygiene::BuildInUse::claim(&project_id);
    let worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
    let _owner = state.compile_cancel.claim(&project_id);
    let cancel_guard = crate::document_engine::CompileCancelScope::new(Some(&state.compile_cancel));
    let plan = prepare_tagged_compile(project_id, main_doc).await?;
    drop(worktree);
    let _runtime = acquire_tex_runtime_read()?;

    let execution = run_tagged_compile(&plan, &state.compile_cancel, cancel_guard).await?;
    Ok(publish_tagged_compile(&state, &plan, execution))
}

#[cfg(test)]
#[path = "latex_engine/tests/release_archives.rs"]
mod release_archive_tests;

#[cfg(test)]
#[path = "latex_engine/tests/installer.rs"]
mod installer_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_package_change_holds_the_quit_gate_until_it_ends() {
        let first = PackageMutation::start();
        let second = PackageMutation::start();
        assert!(install_in_progress());
        drop(first);
        assert!(install_in_progress());
        drop(second);
        assert!(PACKAGE_MUTATIONS.load(Ordering::SeqCst) < 2);
    }

    #[test]
    fn only_a_full_rescan_starts_a_new_program_search() {
        let calls = std::cell::RefCell::new(Vec::new());
        let settle = |rescan| {
            settle_program_search(
                rescan,
                || calls.borrow_mut().push("refresh"),
                || calls.borrow_mut().push("wait"),
            );
        };

        settle(EngineRescan::LoginProbe);
        assert_eq!(calls.borrow().as_slice(), ["wait"]);

        calls.borrow_mut().clear();
        settle(EngineRescan::Full);
        assert_eq!(calls.borrow().as_slice(), ["refresh", "wait"]);
    }

    #[test]
    fn engine_rescan_reads_the_names_the_frontend_sends() {
        let parse = |name: &str| serde_json::from_value::<EngineRescan>(name.into()).unwrap();
        assert_eq!(parse("login_probe"), EngineRescan::LoginProbe);
        assert_eq!(parse("full"), EngineRescan::Full);
    }

    #[test]
    fn tagged_pdf_builds_need_a_trusted_folder() {
        let _restricted = crate::trust::testing::restrict("restricted-tagged");
        let error = tauri::async_runtime::block_on(prepare_tagged_compile(
            "restricted-tagged".into(),
            "main.tex".into(),
        ))
        .err()
        .unwrap();
        assert!(error.contains("\"code\":\"trust.system_tex\""), "{error}");
    }

    fn test_manifest_digest(entries: &[(&str, &str, u64, Option<&str>)]) -> &'static str {
        use sha2::Digest as _;

        let mut hasher = sha2::Sha256::new();
        for (kind, path, size, link_target) in entries {
            hasher.update(kind.as_bytes());
            hasher.update([0]);
            hasher.update(path.as_bytes());
            hasher.update([0]);
            hasher.update(size.to_le_bytes());
            if let Some(target) = link_target {
                hasher.update(target.as_bytes());
            }
            hasher.update([0]);
        }
        Box::leak(format!("{:x}", hasher.finalize()).into_boxed_str())
    }

    fn test_extraction_asset(
        format: ArchiveFormat,
        members: u64,
        expanded_bytes: u64,
        manifest_sha256: &'static str,
    ) -> TinytexAsset {
        TinytexAsset {
            url: "https://example.invalid/TinyTeX".into(),
            format,
            expected_bytes: 0,
            expected_sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            expected_members: members,
            expected_expanded_bytes: expanded_bytes,
            expected_manifest_sha256: manifest_sha256,
        }
    }

    fn test_dir(label: &str) -> PathBuf {
        tempfile::Builder::new()
            .prefix(&format!("oleafly-tinytex-{label}-"))
            .tempdir()
            .unwrap()
            .keep()
    }

    #[test]
    fn tinytex_asset_uses_the_pinned_release() {
        let asset = tinytex_asset();
        if let Ok(asset) = asset {
            assert!(asset.url.contains(&format!("/download/{TINYTEX_TAG}/")));
            assert!(asset.url.contains("TinyTeX"));
            assert!(asset.url.contains(TINYTEX_TAG));
            assert!(!asset.url.contains("daily"));
            assert!(asset.expected_bytes > 0);
            assert_eq!(asset.expected_sha256.len(), 64);
            assert!(asset
                .expected_sha256
                .chars()
                .all(|character| character.is_ascii_hexdigit()));
            match asset.format {
                ArchiveFormat::Zip => assert!(asset.url.ends_with(".zip")),
                ArchiveFormat::TarGz => {
                    assert!(asset.url.ends_with(".tgz") || asset.url.ends_with(".tar.gz"));
                }
                ArchiveFormat::TarXz => assert!(asset.url.ends_with(".tar.xz")),
            }
        }
    }

    type AssetCase = (
        &'static str,
        &'static str,
        &'static str,
        ArchiveFormat,
        u64,
        &'static str,
        u64,
        u64,
        &'static str,
    );

    const ASSET_CASES: &[AssetCase] = &[
        (
            "windows",
            "x86_64",
            ".zip",
            ArchiveFormat::Zip,
            246_862_169,
            "313314cdf15ad94e78931f6eff9bfc978f233ece7e5877f26467afe0b40f377b",
            22_948,
            535_736_875,
            "cdc4ee187e1445c7157ca5387414d3e9539511df654ac353ccf67592ab652f37",
        ),
        (
            "macos",
            "aarch64",
            ".tgz",
            ArchiveFormat::TarGz,
            265_813_745,
            "c1e6ee0474300c72395647aa93aca0ea4bb600192e9a22bf539d57a583acb5c5",
            19_994,
            517_999_787,
            "5018a2635526cc1d3a27b4eaa2bff8239c181afc6da01a063d1ff33809a3abd1",
        ),
        (
            "linux",
            "x86_64",
            ".tar.gz",
            ArchiveFormat::TarGz,
            200_145_836,
            "6f39005ce5c60863698793481352df75c051980b68a47726d49be9a00a377767",
            19_994,
            415_152_635,
            "a69e2c1225af6911235e2a2ca40bf4a7968df6a64dc70ac5a43448683b53c938",
        ),
        (
            "linux",
            "aarch64",
            ".tar.xz",
            ArchiveFormat::TarXz,
            155_871_496,
            "c6713bf6c44048a4902040a08763c611deac3644b844f03d7244ae49a54a2a08",
            19_992,
            422_289_956,
            "87da0e4715f7d96e6aeb8a62532b036e1a47267be5f86aa4de962b2539868ce4",
        ),
    ];

    #[test]
    fn tinytex_assets_pin_reviewed_archive_and_member_manifests() {
        for (
            os,
            arch,
            suffix,
            format,
            expected_bytes,
            expected_sha256,
            expected_members,
            expected_expanded_bytes,
            expected_manifest_sha256,
        ) in ASSET_CASES.iter().copied()
        {
            let asset = tinytex_asset_for(os, arch).unwrap();
            assert!(asset.url.ends_with(suffix));
            assert_eq!(asset.format, format);
            assert_eq!(asset.expected_bytes, expected_bytes);
            assert_eq!(asset.expected_sha256, expected_sha256);
            assert_eq!(asset.expected_members, expected_members);
            assert_eq!(asset.expected_expanded_bytes, expected_expanded_bytes);
            assert_eq!(asset.expected_manifest_sha256, expected_manifest_sha256);
        }
        assert_eq!(
            tinytex_asset_for("macos", "x86_64").unwrap().format,
            ArchiveFormat::TarGz
        );
        for (os, arch) in [
            ("windows", "aarch64"),
            ("macos", "arm"),
            ("linux", "x86"),
            ("freebsd", "x86_64"),
        ] {
            assert!(
                tinytex_asset_for(os, arch).is_err(),
                "unexpectedly supported {os}/{arch}"
            );
        }
    }

    #[test]
    fn archive_verification_rejects_wrong_size_and_digest() {
        let root = test_dir("verify");
        std::fs::create_dir_all(&root).unwrap();
        let archive = root.join("archive");
        std::fs::write(&archive, b"abc").unwrap();
        let mut asset = TinytexAsset {
            url: "https://example.invalid/archive".into(),
            format: ArchiveFormat::TarGz,
            expected_bytes: 3,
            expected_sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            expected_members: 0,
            expected_expanded_bytes: 0,
            expected_manifest_sha256:
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        };
        assert!(verify_tinytex_archive(&archive, &asset).is_ok());

        asset.expected_bytes = 4;
        assert!(verify_tinytex_archive(&archive, &asset).is_err());
        asset.expected_bytes = 3;
        asset.expected_sha256 = "0000000000000000000000000000000000000000000000000000000000000000";
        assert!(verify_tinytex_archive(&archive, &asset).is_err());

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn extraction_rejects_an_unreviewed_member_before_creating_staging() {
        use std::io::Write as _;

        let root = test_dir("unexpected-member");
        std::fs::create_dir_all(&root).unwrap();
        let archive_path = root.join("tinytex.tar.gz");
        let destination = root.join("out");
        let mut tar = tar::Builder::new(Vec::new());
        for (path, payload) in [
            ("TinyTeX/reviewed.txt", b"reviewed".as_slice()),
            ("TinyTeX/unexpected.exe", b"unexpected".as_slice()),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_size(payload.len() as u64);
            header.set_mode(0o644);
            header.set_entry_type(tar::EntryType::Regular);
            header.set_cksum();
            tar.append_data(&mut header, path, payload).unwrap();
        }
        let tar_bytes = tar.into_inner().unwrap();
        let archive = std::fs::File::create(&archive_path).unwrap();
        let mut encoder = flate2::write::GzEncoder::new(archive, flate2::Compression::default());
        encoder.write_all(&tar_bytes).unwrap();
        encoder.finish().unwrap();

        let digest = test_manifest_digest(&[(
            "file",
            "TinyTeX/reviewed.txt",
            b"reviewed".len() as u64,
            None,
        )]);
        let asset =
            test_extraction_asset(ArchiveFormat::TarGz, 1, b"reviewed".len() as u64, digest);
        assert!(crate::tinytex_archive::extract_all(
            &archive_path,
            asset.format,
            asset.member_policy(),
            &destination,
        )
        .is_err());
        assert!(!destination.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reviewed_manifests_match_downloaded_release_archives_when_available() {
        let Ok(root) = std::env::var("OLEAFLY_TINYTEX_ARCHIVE_TEST_DIR") else {
            return;
        };
        let root = Path::new(&root);
        for (file, os, arch) in [
            ("windows.zip", "windows", "x86_64"),
            ("macos.tgz", "macos", "aarch64"),
            ("linux-x64.tar.gz", "linux", "x86_64"),
        ] {
            let asset = tinytex_asset_for(os, arch).unwrap();
            crate::tinytex_archive::inspect_archive(
                &root.join(file),
                asset.format,
                asset.member_policy(),
            )
            .unwrap_or_else(|error| panic!("{file}: {error}"));
        }
        #[cfg(target_os = "linux")]
        {
            let asset = tinytex_asset_for("linux", "aarch64").unwrap();
            crate::tinytex_archive::inspect_archive(
                &root.join("linux-arm64.tar.xz"),
                asset.format,
                asset.member_policy(),
            )
            .unwrap();
        }
        #[cfg(not(target_os = "linux"))]
        if let Ok(file) = std::fs::File::open(root.join("linux-arm64.tar")) {
            let asset = tinytex_asset_for("linux", "aarch64").unwrap();
            crate::tinytex_archive::inspect_tar(file, asset.member_policy()).unwrap();
        }
    }

    #[test]
    fn install_marker_records_the_exact_reviewed_asset() {
        let root = test_dir("marker");
        std::fs::create_dir_all(&root).unwrap();
        let asset = tinytex_asset_for("linux", "aarch64").unwrap();

        write_install_marker(&root, &asset).unwrap();

        let marker: TinytexInstallMarker =
            serde_json::from_slice(&std::fs::read(root.join(INSTALL_MARKER)).unwrap()).unwrap();
        assert_eq!(marker.schema_version, 2);
        assert_eq!(marker.release, TINYTEX_TAG);
        assert_eq!(marker.os, std::env::consts::OS);
        assert_eq!(marker.arch, std::env::consts::ARCH);
        assert_eq!(marker.archive_bytes, asset.expected_bytes);
        assert_eq!(marker.archive_sha256, asset.expected_sha256);
        assert_eq!(marker.archive_members, asset.expected_members);
        assert_eq!(marker.expanded_bytes, asset.expected_expanded_bytes);
        assert_eq!(marker.manifest_sha256, asset.expected_manifest_sha256);
        validate_install_marker(&root, &asset).unwrap();
        assert!(!root.join(format!("{INSTALL_MARKER}.tmp")).exists());

        let mut invalid_marker = marker;
        invalid_marker.release = "v0.0".into();
        std::fs::write(
            root.join(INSTALL_MARKER),
            serde_json::to_vec(&invalid_marker).unwrap(),
        )
        .unwrap();
        assert!(validate_install_marker(&root, &asset).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn tagged_builds_of_a_nested_main_run_from_its_folder() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("paper/sections")).unwrap();
        std::fs::write(
            root.join("paper/main.tex"),
            "\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(root.join("paper/sections/intro.tex"), "Intro.").unwrap();
        std::fs::write(root.join("top.tex"), "\\documentclass{article}\n").unwrap();
        let linked = crate::project_location::ProjectLocation {
            id: format!("{}{:032x}", crate::linked_registry::LINKED_ID_PREFIX, 9),
            kind: crate::project_location::ProjectKind::Linked,
            root: root.clone(),
            state_dir: root.join("unused-state"),
            manifest: crate::project_location::ManifestSource::Sidecar,
        };
        assert_eq!(
            tagged_entry(&linked, "paper/main.tex"),
            (root.join("paper"), "main.tex".to_string())
        );
        assert_eq!(
            tagged_entry(&linked, "top.tex"),
            (root.clone(), "top.tex".to_string())
        );
        let library = crate::project_location::ProjectLocation::library_at("paper", root.clone());
        assert_eq!(
            tagged_entry(&library, "paper/main.tex"),
            (root.join("paper"), "main.tex".to_string())
        );
    }

    #[cfg(unix)]
    #[ignore = "runs the installed TeX distribution"]
    #[tokio::test]
    async fn real_tagged_lualatex_builds_a_nested_main_from_its_folder() {
        let Some(lualatex) = crate::tex_distro::find_tex_tool("lualatex") else {
            return;
        };
        let scratch = tempfile::tempdir().unwrap();
        let base = scratch.path().canonicalize().unwrap();
        let root = base.join("repo");
        let out = base.join("state").join("build");
        std::fs::create_dir_all(root.join("paper/sections")).unwrap();
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(
            root.join("paper/main.tex"),
            "\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(root.join("paper/sections/intro.tex"), "Intro.").unwrap();
        let linked = crate::project_location::ProjectLocation {
            id: format!("{}{:032x}", crate::linked_registry::LINKED_ID_PREFIX, 9),
            kind: crate::project_location::ProjectKind::Linked,
            root: root.clone(),
            state_dir: base.join("state"),
            manifest: crate::project_location::ManifestSource::Sidecar,
        };
        let (working_dir, entry) = tagged_entry(&linked, "paper/main.tex");
        let args = tagged_lualatex_args(&out.to_string_lossy(), &entry);
        let (log, code) =
            crate::document_engine::run_supervised_external(&lualatex, &args, &working_dir)
                .await
                .unwrap();
        assert_eq!(code, Some(0), "{log}");
        assert!(out.join(format!("{}.pdf", paths::ENTRY_STEM)).is_file());
    }

    #[test]
    fn a_lualatex_that_cannot_start_keeps_its_coded_error() {
        let coded = String::from(
            crate::app_error::AppError::new("compile.tool_blocked")
                .param("tool", "lualatex")
                .detail("Access is denied. (os error 5)"),
        );
        assert_eq!(lualatex_run_failure(coded.clone()), coded);
        assert_eq!(
            lualatex_run_failure("timed out".to_string()),
            "failed to run lualatex: timed out"
        );
    }

    #[test]
    fn tagged_builds_name_the_output_folder_without_the_verbatim_prefix() {
        assert_eq!(
            tagged_output_dir(Path::new(r"\\?\C:\Users\me\data\linked\p\build")),
            r"C:\Users\me\data\linked\p\build"
        );
        assert_eq!(
            tagged_output_dir(Path::new(r"\\?\UNC\server\share\p\build")),
            r"\\server\share\p\build"
        );
        assert_eq!(
            tagged_output_dir(Path::new("/data/p/build")),
            "/data/p/build"
        );
    }

    #[test]
    fn tagged_lualatex_arguments_disable_shell_escape_and_terminate_options() {
        let args = tagged_lualatex_args("build", "-draft.tex");
        assert!(args.contains(&"-no-shell-escape".to_string()));
        assert!(!args.contains(&"-shell-escape".to_string()));
        assert!(args.contains(&"--nosocket".to_string()));
        let separator = args.iter().position(|arg| arg == "--").unwrap();
        assert_eq!(&args[separator + 1..], &["-draft.tex".to_string()]);
    }

    #[test]
    fn staged_install_replaces_the_destination_as_one_sibling_transaction() {
        let root = test_dir("publish");
        let staging = root.join("tinytex.installing");
        let destination = root.join("tinytex");
        std::fs::create_dir_all(&staging).unwrap();
        std::fs::create_dir_all(&destination).unwrap();
        std::fs::write(staging.join("release"), "new").unwrap();
        std::fs::write(destination.join("release"), "old").unwrap();

        publish_staged_tinytex(&staging, &destination).unwrap();

        assert_eq!(
            std::fs::read_to_string(destination.join("release")).unwrap(),
            "new"
        );
        assert!(!staging.exists());
        assert_eq!(
            std::fs::read_to_string(root.join("tinytex.previous/release")).unwrap(),
            "old"
        );
        finalize_published_tinytex(&destination).unwrap();
        assert!(!root.join("tinytex.previous").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_final_validation_can_restore_the_previous_install() {
        let root = test_dir("publish-rollback");
        let staging = root.join("tinytex.installing");
        let destination = root.join("tinytex");
        std::fs::create_dir_all(&staging).unwrap();
        std::fs::create_dir_all(&destination).unwrap();
        std::fs::write(staging.join("release"), "invalid-new").unwrap();
        std::fs::write(destination.join("release"), "known-old").unwrap();

        publish_staged_tinytex(&staging, &destination).unwrap();
        rollback_published_tinytex(&destination).unwrap();

        assert_eq!(
            std::fs::read_to_string(destination.join("release")).unwrap(),
            "known-old"
        );
        assert!(!root.join("tinytex.previous").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn staged_install_rejects_a_non_sibling_destination() {
        let root = test_dir("publish-parent");
        let staging = root.join("one/tinytex.installing");
        let destination = root.join("two/tinytex");
        std::fs::create_dir_all(&staging).unwrap();
        std::fs::create_dir_all(destination.parent().unwrap()).unwrap();

        let error = publish_staged_tinytex(&staging, &destination).unwrap_err();

        assert!(error.contains("sibling"));
        assert!(staging.exists());
        assert!(!destination.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn tex_utility_probe_times_out_and_stops_a_hung_process() {
        let error = run_tex_utility(
            Path::new("/bin/sh"),
            &["-c".into(), "sleep 30".into()],
            std::time::Duration::from_millis(50),
        )
        .await
        .unwrap_err();
        assert!(error.contains("timed out"), "{error}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn tex_utility_rejects_a_descendant_that_keeps_output_pipes_open() {
        let root = test_dir("inherited-pipes");
        std::fs::create_dir_all(&root).unwrap();
        let leaked = root.join("descendant-survived");
        let release = root.join("release-descendant");
        let args = vec![
            "-c".into(),
            "(n=0; while [ ! -e \"$2\" ] && [ \"$n\" -lt 600 ]; do sleep 0.05; n=$((n + 1)); done; printf leaked > \"$1\") & exit 0".into(),
            "oleafly-pipe-test".into(),
            leaked.to_string_lossy().into_owned(),
            release.to_string_lossy().into_owned(),
        ];
        let started = std::time::Instant::now();

        let error = run_tex_utility_with_pipe_timeout(
            Path::new("/bin/sh"),
            &args,
            crate::test_wait::CHILD_PATIENCE,
            std::time::Duration::from_millis(75),
        )
        .await
        .unwrap_err();

        assert!(error.contains("output pipes did not close"), "{error}");
        assert!(error.contains("within 0.075 seconds"), "{error}");
        assert!(started.elapsed() < crate::test_wait::CHILD_PATIENCE);
        std::fs::write(&release, b"").unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        assert!(!leaked.exists(), "the inherited-pipe descendant survived");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn tinytex_filesystem_lock_excludes_another_process_handle() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let previous_data_dir = std::env::var_os("OLEAFLY_DATA_DIR");
        let data = test_dir("filesystem-lock");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);

        let first = acquire_tinytex_process_lock().unwrap();
        let error = acquire_tinytex_process_lock().unwrap_err();
        assert!(error.contains("another Oleafly process"), "{error}");
        drop(first);
        acquire_tinytex_process_lock().unwrap();

        if let Some(previous) = previous_data_dir {
            std::env::set_var("OLEAFLY_DATA_DIR", previous);
        } else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
        }
        std::fs::remove_dir_all(data).unwrap();
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn tex_runtime_lock_allows_readers_and_excludes_tree_mutation() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let previous_data_dir = std::env::var_os("OLEAFLY_DATA_DIR");
        let data = test_dir("runtime-lock");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);

        let first_reader = acquire_tex_runtime_lock(false).unwrap();
        let second_reader = acquire_tex_runtime_lock(false).unwrap();
        assert!(acquire_tex_runtime_lock(true).is_err());
        drop(second_reader);
        drop(first_reader);

        let writer = acquire_tex_runtime_lock(true).unwrap();
        assert!(acquire_tex_runtime_lock(false).is_err());
        drop(writer);
        acquire_tex_runtime_lock(false).unwrap();

        if let Some(previous) = previous_data_dir {
            std::env::set_var("OLEAFLY_DATA_DIR", previous);
        } else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
        }
        std::fs::remove_dir_all(data).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn tinytex_delete_cannot_race_an_active_install() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let previous_data_dir = std::env::var_os("OLEAFLY_DATA_DIR");
        let data = test_dir("delete-install-guard");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let root = tinytex_root().unwrap();
        let staging = tinytex_staging_root().unwrap();
        let backup = tinytex_backup_root().unwrap();
        let download = tinytex_download_path().unwrap();
        for directory in [&root, &staging, &backup] {
            std::fs::create_dir_all(directory).unwrap();
        }
        std::fs::write(&download, b"partial").unwrap();

        let state = AppState::default();
        let install = TinytexMutationGuard::acquire_install().unwrap();
        let error = delete_tinytex_synchronized(&state).await.unwrap_err();
        assert!(error.contains("install or removal is already in progress"));
        for path in [&root, &staging, &backup, &download] {
            assert!(path.exists(), "delete raced the active install: {path:?}");
        }
        drop(install);

        delete_tinytex_synchronized(&state).await.unwrap();
        for path in [&root, &staging, &backup, &download] {
            assert!(!path.exists(), "managed install path survived: {path:?}");
        }

        if let Some(previous) = previous_data_dir {
            std::env::set_var("OLEAFLY_DATA_DIR", previous);
        } else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
        }
        std::fs::remove_dir_all(data).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn tinytex_delete_waits_for_active_compile_lanes() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let previous_data_dir = std::env::var_os("OLEAFLY_DATA_DIR");
        let data = test_dir("delete-compile-lock");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let root = tinytex_root().unwrap();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("in-use"), b"toolchain").unwrap();

        let state = std::sync::Arc::new(AppState::default());
        let compile = state.compile_lock.lock().await;
        let delete_state = std::sync::Arc::clone(&state);
        let deletion =
            tokio::spawn(async move { delete_tinytex_synchronized(delete_state.as_ref()).await });
        tokio::task::yield_now().await;
        assert!(!deletion.is_finished());
        assert!(root.exists());

        drop(compile);
        deletion.await.unwrap().unwrap();
        assert!(!root.exists());

        if let Some(previous) = previous_data_dir {
            std::env::set_var("OLEAFLY_DATA_DIR", previous);
        } else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
        }
        std::fs::remove_dir_all(data).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn tar_xz_extraction_streams_the_linux_arm_archive_shape() {
        use std::io::Write as _;

        let root = test_dir("xz");
        std::fs::create_dir_all(&root).unwrap();
        let archive_path = root.join("tinytex.tar.xz");
        let destination = root.join("out");
        let payload = b"test lualatex";
        let mut tar = tar::Builder::new(Vec::new());
        let mut header = tar::Header::new_gnu();
        header.set_size(payload.len() as u64);
        header.set_mode(0o755);
        header.set_entry_type(tar::EntryType::Regular);
        header.set_cksum();
        tar.append_data(
            &mut header,
            ".TinyTeX/bin/aarch64-linux/lualatex",
            &payload[..],
        )
        .unwrap();
        let tar_bytes = tar.into_inner().unwrap();
        let archive = std::fs::File::create(&archive_path).unwrap();
        let mut encoder = liblzma::write::XzEncoder::new(archive, 6);
        encoder.write_all(&tar_bytes).unwrap();
        encoder.finish().unwrap();

        let member_path = ".TinyTeX/bin/aarch64-linux/lualatex";
        let digest = test_manifest_digest(&[("file", member_path, payload.len() as u64, None)]);
        let asset = test_extraction_asset(ArchiveFormat::TarXz, 1, payload.len() as u64, digest);
        crate::tinytex_archive::extract_all(
            &archive_path,
            asset.format,
            asset.member_policy(),
            &destination,
        )
        .unwrap();

        let extracted = destination.join(".TinyTeX/bin/aarch64-linux/lualatex");
        assert_eq!(std::fs::read(&extracted).unwrap(), payload);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            assert_ne!(
                std::fs::metadata(extracted).unwrap().permissions().mode() & 0o111,
                0
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn engine_kind_only_marks_tools_inside_managed_root_as_tinytex() {
        let managed = Path::new("managed/tinytex");
        assert_eq!(
            engine_kind_for_path(
                Path::new("managed/tinytex/bin/platform/lualatex"),
                Some(managed)
            ),
            "tinytex"
        );
        assert_eq!(
            engine_kind_for_path(
                Path::new("system/texlive/bin/platform/lualatex"),
                Some(managed)
            ),
            "system"
        );
    }

    #[test]
    fn tinytex_tag_is_a_fixed_release() {
        assert_ne!(TINYTEX_TAG, "daily");
        assert!(TINYTEX_TAG.starts_with('v'));
    }

    #[test]
    fn parse_tlmgr_versions_reads_name_and_cat_version() {
        let out = "amsmath,2.17o\nbiblatex,3.20\nlatexmk,4.86a\n";
        let map = parse_tlmgr_versions(out);
        assert_eq!(map.len(), 3);
        assert_eq!(map["amsmath"], "2.17o");
        assert_eq!(map["biblatex"], "3.20");
        assert_eq!(map["latexmk"], "4.86a");
    }

    #[test]
    fn parse_tlmgr_versions_defaults_missing_versions_to_installed() {
        let out = "scheme-infraonly,\nhyphen-base,\n";
        let map = parse_tlmgr_versions(out);
        assert_eq!(map["scheme-infraonly"], "installed");
        assert_eq!(map["hyphen-base"], "installed");
    }

    #[test]
    fn parse_tlmgr_versions_skips_malformed_lines() {
        let out = "tlmgr: package repository ...\n\namsmath,2.17o\n,orphan\n";
        let map = parse_tlmgr_versions(out);
        assert_eq!(map.len(), 1);
        assert!(map.contains_key("amsmath"));
    }

    #[test]
    fn parse_tlmgr_versions_trims_whitespace() {
        let out = "  amsmath , 2.17o \n";
        let map = parse_tlmgr_versions(out);
        assert_eq!(map["amsmath"], "2.17o");
    }

    #[test]
    fn validate_package_names_accepts_safe_charset() {
        let ok = vec!["amsmath".into(), "l3kernel".into(), "pdf-tools.x".into()];
        assert!(validate_package_names(&ok).is_ok());
    }

    #[test]
    fn validate_package_names_rejects_flags_and_paths() {
        for bad in ["--gui", "../etc", "a b", "pkg;rm", ""] {
            let list = vec![bad.to_string()];
            assert!(validate_package_names(&list).is_err(), "accepted {bad:?}");
        }
    }

    #[test]
    fn gigabytes_converts_decimal_gb() {
        assert!((gigabytes(2_000_000_000) - 2.0).abs() < f64::EPSILON);
        assert!((gigabytes(0) - 0.0).abs() < f64::EPSILON);
    }

    #[test]
    fn a_windows_tlmgr_script_runs_through_the_command_interpreter() {
        let line = script_command_line(
            Path::new("C:\\Program Files\\texlive\\2025\\bin\\windows\\tlmgr.bat"),
            &[
                "search".into(),
                "--json".into(),
                "--file".into(),
                "--".into(),
                r"(^|/)(tikz\.sty)$".into(),
            ],
        )
        .unwrap();
        assert_eq!(
            line,
            r##"""C:\Program Files\texlive\2025\bin\windows\tlmgr.bat" "search" "--json" "--file" "--" "(^|/)(tikz\.sty)$"""##
        );
        assert!(line.starts_with("\"\""));
        assert!(line.ends_with("\"\""));

        for hostile in [r#"a"b"#, "%PATH%", r"C:\texmf\", "two\nlines"] {
            assert!(
                script_command_line(Path::new("C:\\tex\\tlmgr.bat"), &[hostile.into()]).is_err(),
                "accepted {hostile}"
            );
        }
        assert!(script_command_line(Path::new("C:\\te%x\\tlmgr.bat"), &[]).is_err());
    }

    #[test]
    fn self_update_refusals_are_detected_in_either_stream_regardless_of_exit_status() {
        for success in [true, false] {
            for stdout in [true, false] {
                for diagnostic in [
                    "tlmgr: tlmgr itself needs to be updated.",
                    "Installed pgf",
                    "tlmgr: package pgf not present in repository",
                    "Run tlmgr update --self to check for updates",
                ] {
                    let output = TexUtilityOutput {
                        success,
                        stdout: if stdout { diagnostic } else { "other output" }.into(),
                        stderr: if stdout { "other output" } else { diagnostic }.into(),
                    };
                    let result = check_tlmgr_self_update("/tex/bin/tlmgr", &output);
                    if diagnostic.contains("itself needs to be updated") {
                        let error = result.unwrap_err();
                        assert!(error.contains(diagnostic), "{error}");
                        assert!(error.contains("other output"), "{error}");
                        assert!(error.contains("tlmgr update --self"), "{error}");
                        assert!(error.contains("/tex/bin/tlmgr"), "{error}");
                    } else {
                        result.unwrap();
                    }
                }
            }
        }
    }

    #[test]
    fn only_a_write_refusal_sends_packages_to_the_personal_tree() {
        let refused = |stderr: &str| TexUtilityOutput {
            success: false,
            stdout: String::new(),
            stderr: stderr.into(),
        };
        for stderr in [
            "mkdir: /usr/local/texlive/2025/texmf-dist: Permission denied",
            "tlmgr: cannot write to /usr/local/texlive/2025",
            "TEXMFROOT is Not Writable",
        ] {
            assert!(is_permission_failure(&refused(stderr)), "{stderr}");
        }
        assert!(!is_permission_failure(&refused(
            "tlmgr: package amsmath not present in repository"
        )));
    }

    #[cfg(unix)]
    pub(super) fn write_test_script(script: &std::path::Path, contents: &str) {
        use std::io::Write as _;
        // A child shell writes the script. On Linux, exec fails with ETXTBSY
        // while any process holds a write fd to the file, and a parallel
        // test's fork inherits this process's fds until that child execs.
        let mut writer = std::process::Command::new("sh")
            .args(["-c", "cat > \"$1\" && chmod 700 \"$1\"", "sh"])
            .arg(script)
            .stdin(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        writer
            .stdin
            .take()
            .unwrap()
            .write_all(contents.as_bytes())
            .unwrap();
        assert!(writer.wait().unwrap().success());
    }

    #[cfg(unix)]
    fn recording_manager(body: &str) -> (tempfile::TempDir, String, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let script = root.path().join("tlmgr");
        let calls = root.path().join("calls");
        write_test_script(
            &script,
            &format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" >> '{}'\n{body}\n",
                calls.display()
            ),
        );
        let path = script.to_string_lossy().into_owned();
        (root, path, calls)
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn self_update_refusals_stop_package_mutations_without_retrying() {
        for stream in ["", ">&2"] {
            for status in [0, 1] {
                for usermode in [false, true] {
                    let (root, manager, calls) = recording_manager(&format!(
                        "echo 'tlmgr itself needs to be updated' {stream}\necho 'cannot write until updated' >&2\nexit {status}"
                    ));
                    let error = if usermode {
                        tlmgr_usermode_run_at(&manager, "install", vec!["pgf".into()]).await
                    } else {
                        tlmgr_run_with_user_tree(
                            &manager,
                            "install",
                            vec!["pgf".into()],
                            Some(root.path().join("texmf")),
                        )
                        .await
                    }
                    .unwrap_err();
                    assert!(
                        error.contains("tlmgr itself needs to be updated"),
                        "{error}"
                    );
                    assert!(error.contains("tlmgr update --self"), "{error}");
                    assert!(error.contains(&manager), "{error}");
                    let expected = if usermode {
                        "--usermode\ninstall\n--\npgf\n"
                    } else {
                        "install\n--\npgf\n"
                    };
                    assert_eq!(std::fs::read_to_string(calls).unwrap(), expected);
                }
            }
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_managed_tlmgr_updates_itself_once_and_repeats_the_command() {
        for status in [0, 1] {
            let (root, manager, calls) = recording_manager(&format!(
                "if [ \"$1\" = update ]; then touch \"$(dirname \"$0\")/updated\"; exit 0; fi\n\
                 if [ -e \"$(dirname \"$0\")/updated\" ]; then echo installed; exit 0; fi\n\
                 echo 'tlmgr itself needs to be updated.' >&2\nexit {status}"
            ));
            let args = ["install".to_string(), "--".into(), "cjk".into()];
            let output = run_tlmgr_mutation(&manager, &args, None, true)
                .await
                .unwrap();
            assert!(output.success);
            assert_eq!(output.stdout.trim(), "installed");
            assert_eq!(
                std::fs::read_to_string(calls).unwrap(),
                "install\n--\ncjk\nupdate\n--self\ntexlive-scripts\ninstall\n--\ncjk\n"
            );
            drop(root);
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_install_whose_format_step_met_an_older_fmtutil_is_finished() {
        const OLDER_FMTUTIL: &str = "if [ \"$1\" = update ]; then exit 0; fi\n\
             echo 'tlmgr: package repository https://example.test (verified)'\n\
             echo 'fmtutil [ERROR]: multiple commands found: byengine byfmt' >&2\nexit 2";
        let args = ["install".to_string(), "--".into(), "ctex".into()];
        for rebuild in [0, 1] {
            let (root, manager, calls) = recording_manager(OLDER_FMTUTIL);
            write_test_script(
                &root.path().join("fmtutil-sys"),
                &format!(
                    "#!/bin/sh\nprintf 'fmtutil %s\\n' \"$@\" >> '{}'\necho 'failed to build uplatex' >&2\nexit {rebuild}\n",
                    calls.display()
                ),
            );
            let output = run_tlmgr_mutation(&manager, &args, None, true)
                .await
                .unwrap();
            assert_eq!(output.success, rebuild == 0);
            assert_eq!(
                output.stderr.contains("failed to build uplatex"),
                rebuild != 0
            );
            assert_eq!(
                std::fs::read_to_string(calls).unwrap(),
                "install\n--\nctex\nupdate\n--self\ntexlive-scripts\nfmtutil --missing\n"
            );
        }
        let (_root, manager, calls) = recording_manager(OLDER_FMTUTIL);
        let output = run_tlmgr_mutation(&manager, &args, None, false)
            .await
            .unwrap();
        assert!(!output.success);
        assert_eq!(
            std::fs::read_to_string(calls).unwrap(),
            "install\n--\nctex\n"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_managed_tlmgr_still_refusing_after_its_update_stops_at_one_retry() {
        let (_root, manager, calls) = recording_manager(
            "if [ \"$1\" = update ]; then exit 0; fi\n\
             echo 'tlmgr itself needs to be updated.' >&2\nexit 0",
        );
        let args = ["install".to_string(), "--".into(), "cjk".into()];
        let output = run_tlmgr_mutation(&manager, &args, None, true)
            .await
            .unwrap();
        let error = check_tlmgr_self_update(&manager, &output).unwrap_err();
        assert!(error.contains("tlmgr update --self"), "{error}");
        assert_eq!(
            std::fs::read_to_string(calls).unwrap(),
            "install\n--\ncjk\nupdate\n--self\ntexlive-scripts\ninstall\n--\ncjk\n"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failed_self_update_reports_why_and_skips_the_retry() {
        let (_root, manager, calls) = recording_manager(
            "if [ \"$1\" = update ]; then echo 'cannot reach the repository' >&2; exit 1; fi\n\
             echo 'tlmgr itself needs to be updated.' >&2\nexit 1",
        );
        let args = ["install".to_string(), "--".into(), "cjk".into()];
        let error = run_tlmgr_mutation(&manager, &args, None, true)
            .await
            .err()
            .unwrap();
        assert!(error.contains("cannot reach the repository"), "{error}");
        assert_eq!(
            std::fs::read_to_string(calls).unwrap(),
            "install\n--\ncjk\nupdate\n--self\ntexlive-scripts\n"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_tlmgr_oleafly_does_not_own_is_never_updated() {
        let (_root, manager, calls) =
            recording_manager("echo 'tlmgr itself needs to be updated.' >&2\nexit 1");
        assert!(!tlmgr_is_managed(&manager));
        let error = tlmgr_run_with_user_tree(&manager, "install", vec!["cjk".into()], None)
            .await
            .unwrap_err();
        assert!(error.contains("tlmgr update --self"), "{error}");
        assert_eq!(
            std::fs::read_to_string(calls).unwrap(),
            "install\n--\ncjk\n"
        );
    }

    #[test]
    fn only_the_tinytex_oleafly_installed_counts_as_managed() {
        let root = paths::oleafly_root().unwrap();
        let managed = root.join("tinytex/TinyTeX/bin/universal-darwin/tlmgr");
        assert!(tlmgr_is_managed(&managed.to_string_lossy()));
        for other in [
            "/usr/local/texlive/2026/bin/universal-darwin/tlmgr",
            "/Library/TeX/texbin/tlmgr",
        ] {
            assert!(!tlmgr_is_managed(other), "{other}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_read_only_tex_tree_falls_back_to_a_prepared_user_tree() {
        let (root, manager, calls) = recording_manager(
            "if [ \"$1\" = install ]; then\necho 'tlmgr: Permission denied at /usr/local/texlive' >&2\nexit 1\nfi\nprintf 'Installed\\n'",
        );
        let tree = root.path().join("texmf");
        let message =
            tlmgr_run_with_user_tree(&manager, "install", vec!["pgf".into()], Some(tree.clone()))
                .await
                .unwrap();
        assert!(message.starts_with("[Oleafly] "), "{message}");
        assert!(message.contains(&tree.display().to_string()), "{message}");
        assert!(message.contains("personal tree"), "{message}");
        let recorded = std::fs::read_to_string(&calls).unwrap();
        assert_eq!(
            recorded,
            "install\n--\npgf\ninit-usertree\n--usermode\ninstall\n--\npgf\n"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_existing_user_tree_is_not_initialised_again() {
        let (root, manager, calls) = recording_manager(
            "if [ \"$1\" = install ]; then\necho 'tlmgr: cannot write to /usr/local/texlive' >&2\nexit 1\nfi\nprintf 'Installed\\n'",
        );
        let tree = root.path().join("texmf");
        std::fs::create_dir_all(tree.join("tlpkg")).unwrap();
        std::fs::write(
            tree.join("tlpkg/texlive.tlpdb"),
            b"name 00texlive.installation",
        )
        .unwrap();
        tlmgr_run_with_user_tree(&manager, "install", vec!["pgf".into()], Some(tree))
            .await
            .unwrap();
        let recorded = std::fs::read_to_string(&calls).unwrap();
        assert!(!recorded.contains("init-usertree"), "{recorded}");
        assert!(
            recorded.ends_with("--usermode\ninstall\n--\npgf\n"),
            "{recorded}"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_user_tree_comes_from_the_active_distribution_not_from_a_guess() {
        let root = tempfile::tempdir().unwrap();
        let answer = root.path().join("Library/texmf");
        let kpsewhich = root.path().join("kpsewhich");
        write_test_script(
            &kpsewhich,
            &format!("#!/bin/sh\nprintf '%s\\n' '{}'\n", answer.display()),
        );
        let tlmgr = root.path().join("tlmgr");
        write_test_script(&tlmgr, "#!/bin/sh\nexit 0\n");
        let resolved = tlmgr_user_tree(&tlmgr.to_string_lossy()).await.unwrap();
        assert_eq!(resolved, answer);
        assert_ne!(
            resolved,
            paths::home_dir().unwrap().join("texmf"),
            "the guessed tree must not win over kpsewhich"
        );
    }

    #[test]
    fn a_tex_tree_path_is_expanded_from_home_and_never_relative() {
        let home = paths::home_dir().unwrap();
        assert_eq!(
            expand_tex_tree_path("~/Library/texmf"),
            Some(home.join("Library/texmf"))
        );
        assert_eq!(expand_tex_tree_path("~"), Some(home));
        #[cfg(not(windows))]
        assert_eq!(
            expand_tex_tree_path("  /opt/texmf \n"),
            Some(PathBuf::from("/opt/texmf"))
        );
        #[cfg(windows)]
        assert_eq!(
            expand_tex_tree_path("  C:\\texmf \n"),
            Some(PathBuf::from("C:\\texmf"))
        );
        #[cfg(windows)]
        assert_eq!(expand_tex_tree_path("\\texmf"), None);
        #[cfg(windows)]
        assert_eq!(expand_tex_tree_path("C:texmf"), None);
        assert_eq!(expand_tex_tree_path("texmf"), None);
        assert_eq!(expand_tex_tree_path("   "), None);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failed_user_tree_setup_is_reported_as_its_own_error() {
        let (root, manager, _calls) = recording_manager(
            "if [ \"$1\" = init-usertree ]; then\necho 'tlmgr: cannot create /nope' >&2\nexit 1\nfi\necho 'tlmgr: Permission denied at /usr/local/texlive' >&2\nexit 1",
        );
        let tree = root.path().join("Library/texmf");
        let error =
            tlmgr_run_with_user_tree(&manager, "install", vec!["pgf".into()], Some(tree.clone()))
                .await
                .unwrap_err();
        assert!(error.contains("personal TeX tree"), "{error}");
        assert!(error.contains(&tree.display().to_string()), "{error}");
        assert!(error.contains("cannot create /nope"), "{error}");
        assert!(
            !error.contains("Permission denied at /usr/local"),
            "{error}"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_personal_tree_is_listed_and_removed_in_user_mode() {
        let (root, manager, calls) = recording_manager(
            "if [ \"$2\" = list ]; then\nprintf '%s\\n' 'i pgf: TikZ and PGF' 'i caption: Customising captions' '' 'i --bad: nope'\nfi",
        );
        let tree = root.path().join("texmf");
        std::fs::create_dir_all(tree.join("tlpkg")).unwrap();
        std::fs::write(tree.join("tlpkg/texlive.tlpdb"), b"name 00texlive").unwrap();
        let listed = tlmgr_user_installed_in(&manager, &tree).await.unwrap();
        assert_eq!(listed, vec!["caption".to_string(), "pgf".into()]);
        assert!(
            tlmgr_user_installed_in(&manager, root.path().join("absent").as_path())
                .await
                .unwrap()
                .is_empty()
        );
        assert!(std::fs::read_to_string(&calls)
            .unwrap()
            .contains("--usermode\nlist\n--only-installed\n"));

        tlmgr_usermode_run_at(&manager, "remove", vec!["pgf".into()])
            .await
            .unwrap();
        assert!(std::fs::read_to_string(&calls)
            .unwrap()
            .ends_with("--usermode\nremove\n--\npgf\n"));
    }

    #[test]
    fn an_uninitialised_personal_tree_lists_nothing() {
        assert_eq!(
            parse_tlmgr_list("i pgf: TikZ\nbare-name\n  \ni bad name: x\n"),
            vec!["bare-name".to_string(), "pgf".into()]
        );
        assert!(!user_tree_is_initialised(Path::new("/nonexistent/texmf")));
    }

    #[cfg(windows)]
    #[test]
    fn windows_command_scripts_run_through_a_clean_cmd_shell() {
        let script = tex_utility_command(
            Path::new("C:\\texlive\\2025\\bin\\windows\\tlmgr.bat"),
            &["info".to_string(), "--only-installed".to_string()],
        )
        .unwrap();
        let script = script.as_std();
        assert_eq!(script.get_program(), std::ffi::OsStr::new("cmd.exe"));
        let args: Vec<String> = script
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            args,
            vec![
                "/D".to_string(),
                "/V:OFF".into(),
                "/C".into(),
                "\"\"C:\\texlive\\2025\\bin\\windows\\tlmgr.bat\" \"info\" \"--only-installed\"\""
                    .into(),
            ]
        );

        let direct = tex_utility_command(
            Path::new("C:\\texlive\\2025\\bin\\windows\\kpsewhich.exe"),
            &["--var-value=TEXMFHOME".to_string()],
        )
        .unwrap();
        let direct = direct.as_std();
        assert_eq!(
            direct.get_program(),
            std::ffi::OsStr::new("C:\\texlive\\2025\\bin\\windows\\kpsewhich.exe")
        );
        assert_eq!(
            direct
                .get_args()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect::<Vec<String>>(),
            vec!["--var-value=TEXMFHOME".to_string()]
        );
        assert!(
            tex_utility_command(Path::new("C:\\tex\\tlmgr.bat"), &["a\"b".to_string()]).is_err()
        );
    }

    fn error_envelope(error: &str) -> serde_json::Value {
        assert!(
            error.starts_with(crate::app_error::PREFIX),
            "not an error envelope: {error}"
        );
        serde_json::from_str(&error[crate::app_error::PREFIX.len()..]).unwrap()
    }

    #[tokio::test]
    async fn a_tinytex_tree_without_binaries_names_the_one_it_wanted() {
        let root = tempfile::tempdir().unwrap();

        let installed = validate_tinytex_executables(root.path())
            .await
            .err()
            .unwrap();
        let json = error_envelope(&installed);
        assert_eq!(json["code"], "tex.no_host_binary");
        assert_eq!(json["params"]["name"], "lualatex");

        let staged = prepare_staged_tinytex(root.path()).await.err().unwrap();
        assert_eq!(error_envelope(&staged)["params"]["name"], "lualatex");

        let tool = validate_tinytex_tool(&root.path().join("bin").join("lualatex"), "latexmk")
            .await
            .unwrap_err();
        let json = error_envelope(&tool);
        assert_eq!(json["code"], "tex.no_host_binary");
        assert_eq!(json["params"]["name"], "latexmk");
    }

    #[test]
    fn a_stopped_package_operation_reports_the_budget_it_passed() {
        let minutes = flow_budget_message(std::time::Duration::from_secs(180));
        let json = error_envelope(&minutes);
        assert_eq!(json["code"], "tex.package_operation_timeout");
        assert_eq!(json["params"]["span"], "3 minutes");

        assert_eq!(
            error_envelope(&flow_budget_message(std::time::Duration::from_secs(45)))["params"]
                ["span"],
            "45 seconds"
        );
        assert_eq!(
            error_envelope(&flow_budget_message(std::time::Duration::from_millis(10)))["params"]
                ["span"],
            "1 seconds"
        );
    }

    #[cfg(unix)]
    const SELF_UPDATE_REFUSAL: &str = "===\ntlmgr itself needs to be updated.\nPlease do this via either\n  tlmgr update --self\n===\ntlmgr: Terminating; please see warning above!";

    #[cfg(unix)]
    #[tokio::test]
    async fn managed_tinytex_updates_tlmgr_and_retries_the_install_once() {
        let marker = tempfile::tempdir().unwrap();
        let flag = marker.path().join("updated");
        let (_root, manager, calls) = recording_manager(&format!(
            "if [ \"$1\" = update ]; then\ntouch '{flag}'\nprintf 'update: texlive.infra\\n'\nexit 0\nfi\nif [ -e '{flag}' ]; then\nprintf 'Installed\\n'\nexit 0\nfi\necho '{SELF_UPDATE_REFUSAL}' >&2\nexit 255",
            flag = flag.display()
        ));
        let message = tlmgr_run_recovering(&manager, "install", vec!["cjk".into()], None, true)
            .await
            .unwrap();
        assert!(message.contains("Installed"), "{message}");
        assert_eq!(
            std::fs::read_to_string(&calls).unwrap(),
            "install\n--\ncjk\nupdate\n--self\ntexlive-scripts\ninstall\n--\ncjk\n"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_refusal_is_recognised_on_stdout_and_with_a_clean_exit() {
        let marker = tempfile::tempdir().unwrap();
        let flag = marker.path().join("updated");
        let (_root, manager, calls) = recording_manager(&format!(
            "if [ \"$1\" = update ]; then\ntouch '{flag}'\nexit 0\nfi\nif [ -e '{flag}' ]; then\nprintf 'Installed\\n'\nexit 0\nfi\necho '{SELF_UPDATE_REFUSAL}'\nexit 0",
            flag = flag.display()
        ));
        tlmgr_run_recovering(&manager, "install", vec!["cjk".into()], None, true)
            .await
            .unwrap();
        assert!(std::fs::read_to_string(&calls)
            .unwrap()
            .contains("update\n--self\ntexlive-scripts\n"));
    }

    #[cfg(unix)]
    const CROSS_RELEASE_REFUSAL: &str =
        "tlmgr: Local TeX Live (2026) is older than remote repository (2027).";
    #[cfg(unix)]
    const ARCHIVE_2026: &str =
        "https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2026/tlnet-final";

    #[cfg(unix)]
    #[tokio::test]
    async fn a_frozen_release_installs_and_updates_tlmgr_from_its_archive() {
        let marker = tempfile::tempdir().unwrap();
        let flag = marker.path().join("updated");
        let (_root, manager, calls) = recording_manager(&format!(
            "case \"$*\" in\n*--repository*) ;;\n*) echo '{CROSS_RELEASE_REFUSAL}' >&2\nexit 1 ;;\nesac\nif [ \"$1\" = update ]; then\ntouch '{flag}'\nexit 0\nfi\nif [ -e '{flag}' ]; then\nprintf 'Installed\\n'\nexit 0\nfi\necho '{SELF_UPDATE_REFUSAL}' >&2\nexit 255",
            flag = flag.display()
        ));
        let message = tlmgr_run_recovering(&manager, "install", vec!["cjk".into()], None, true)
            .await
            .unwrap();
        assert!(message.contains("Installed"), "{message}");
        let archived = format!("--repository\n{ARCHIVE_2026}\n");
        assert_eq!(
            std::fs::read_to_string(&calls).unwrap(),
            format!(
                "install\n--\ncjk\ninstall\n{archived}--\ncjk\nupdate\n--self\ntexlive-scripts\n{archived}install\n{archived}--\ncjk\n"
            )
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_personal_tree_also_falls_back_to_the_archive() {
        let (root, manager, calls) = recording_manager(&format!(
            "if [ \"$1\" = install ]; then\necho 'tlmgr: Permission denied at /Library/TeX' >&2\nexit 1\nfi\ncase \"$*\" in\n*--repository*) printf 'Installed\\n' ;;\n*init-usertree*) ;;\n*) echo '{CROSS_RELEASE_REFUSAL}' >&2\nexit 1 ;;\nesac"
        ));
        let tree = root.path().join("texmf");
        tlmgr_run_with_user_tree(&manager, "install", vec!["cjk".into()], Some(tree))
            .await
            .unwrap();
        assert!(std::fs::read_to_string(&calls).unwrap().ends_with(&format!(
            "--usermode\ninstall\n--repository\n{ARCHIVE_2026}\n--\ncjk\n"
        )));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_unreachable_archive_names_the_release_gap_in_a_coded_error() {
        let (_root, manager, _calls) =
            recording_manager(&format!("echo '{CROSS_RELEASE_REFUSAL}' >&2\nexit 1"));
        let managed = tlmgr_run_recovering(&manager, "install", vec!["cjk".into()], None, true)
            .await
            .unwrap_err();
        let json = error_envelope(&managed);
        assert_eq!(json["code"], "tex.managed_tinytex_outdated");
        assert_eq!(json["params"]["local"], "2026");
        assert_eq!(json["params"]["remote"], "2027");

        let system = tlmgr_run_recovering(&manager, "install", vec!["cjk".into()], None, false)
            .await
            .unwrap_err();
        let json = error_envelope(&system);
        assert_eq!(json["code"], "tex.texlive_older_than_repository");
        assert_eq!(json["params"]["remote"], "2027");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_tree_oleafly_does_not_own_gets_the_release_gap_when_the_archive_refuses_too() {
        for exit in [255, 0] {
            let (_root, manager, calls) = recording_manager(&format!(
                "case \"$*\" in\n*--repository*) echo '{SELF_UPDATE_REFUSAL}' >&2\nexit {exit} ;;\nesac\necho '{CROSS_RELEASE_REFUSAL}' >&2\nexit 1"
            ));
            let error = tlmgr_run_recovering(&manager, "install", vec!["cjk".into()], None, false)
                .await
                .unwrap_err();
            assert_eq!(
                error_envelope(&error)["code"],
                "tex.texlive_older_than_repository"
            );
            assert!(!std::fs::read_to_string(&calls)
                .unwrap()
                .contains("update\n--self\n"));
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_archive_without_the_package_is_not_reported_as_a_success() {
        let (_root, manager, _calls) = recording_manager(&format!(
            "case \"$*\" in\n*--repository*) echo 'tlmgr: package cjk not present' >&2\nexit 1 ;;\nesac\necho '{CROSS_RELEASE_REFUSAL}' >&2\nexit 1"
        ));
        let error = tlmgr_run_recovering(&manager, "install", vec!["cjk".into()], None, false)
            .await
            .unwrap_err();
        assert_eq!(
            error_envelope(&error)["code"],
            "tex.texlive_older_than_repository"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn distro_tlmgr_refusals_become_a_system_package_manager_error() {
        let (_root, debian, _calls) = recording_manager(
            "echo '(running on Debian, switching to user mode!)'\necho 'tlmgr: user mode not initialized, please read the documentation!' >&2\nexit 2",
        );
        let error = tlmgr_run_with_user_tree(&debian, "install", vec!["cjk".into()], None)
            .await
            .unwrap_err();
        let json = error_envelope(&error);
        assert_eq!(json["code"], "tex.packages_use_system_manager");
        assert_eq!(json["params"]["manager"], "apt");

        let (_root, fedora, _calls) = recording_manager(
            "echo '*** WARNING ***: Performing this action will likely destroy the Fedora TeXLive install on your system.'\nexit 0",
        );
        let error = tlmgr_run_with_user_tree(&fedora, "install", vec!["cjk".into()], None)
            .await
            .unwrap_err();
        assert_eq!(error_envelope(&error)["params"]["manager"], "dnf");
        assert_eq!(
            tlmgr_installed_at(&debian).await.unwrap_err(),
            String::from(
                crate::app_error::AppError::new("tex.packages_use_system_manager")
                    .param("manager", "apt")
            )
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_initialised_debian_user_tree_is_not_treated_as_a_refusal() {
        let (_root, manager, _calls) = recording_manager(
            "echo '(running on Debian, switching to user mode!)'\nprintf 'Installed\\n'",
        );
        let message = tlmgr_run_with_user_tree(&manager, "install", vec!["cjk".into()], None)
            .await
            .unwrap();
        assert!(message.contains("Installed"), "{message}");
    }

    #[test]
    fn a_tinytex_from_another_release_is_reported_as_outdated() {
        let root = tempfile::tempdir().unwrap();
        let asset = tinytex_asset().unwrap();
        assert!(!tinytex_is_outdated(root.path(), &asset));

        let bin = root
            .path()
            .join("bin")
            .join(oleafly_core::tex_distro::host_platform_dirs()[0]);
        std::fs::create_dir_all(&bin).unwrap();
        assert!(tinytex_is_outdated(root.path(), &asset));

        write_install_marker(root.path(), &asset).unwrap();
        assert!(!tinytex_is_outdated(root.path(), &asset));

        let mut older: TinytexInstallMarker = install_marker(&asset);
        older.release = "v2025.01".into();
        std::fs::write(
            root.path().join(INSTALL_MARKER),
            serde_json::to_vec(&older).unwrap(),
        )
        .unwrap();
        assert!(tinytex_is_outdated(root.path(), &asset));
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_tlmgr_is_judged_by_the_tree_it_points_into() {
        let root = tempfile::tempdir().unwrap();
        let tree = root.path().join("texlive").join("2026");
        let scripts = tree.join("texmf-dist").join("scripts");
        std::fs::create_dir_all(tree.join("tlpkg")).unwrap();
        std::fs::create_dir_all(&scripts).unwrap();
        let script = scripts.join("tlmgr.pl");
        std::fs::write(&script, b"perl").unwrap();
        let links = root.path().join("texbin");
        std::fs::create_dir(&links).unwrap();
        let linked = links.join("tlmgr");
        std::os::unix::fs::symlink(&script, &linked).unwrap();

        assert!(tlmgr_can_add_binaries(&linked.to_string_lossy()));
        std::fs::remove_dir(tree.join("tlpkg")).unwrap();
        assert!(!tlmgr_can_add_binaries(&linked.to_string_lossy()));
        assert!(!tlmgr_can_add_binaries(
            &links.join("absent").to_string_lossy()
        ));
    }

    #[test]
    fn package_errors_have_english_messages() {
        for error in [
            crate::app_error::AppError::new("tex.managed_tinytex_outdated")
                .param("local", "2026")
                .param("remote", "2027"),
            crate::app_error::AppError::new("tex.texlive_older_than_repository")
                .param("local", "2025")
                .param("remote", "2026"),
            crate::app_error::AppError::new("tex.texlive_release_mismatch"),
            crate::app_error::AppError::new("tex.packages_use_system_manager")
                .param("manager", "apt"),
            crate::app_error::AppError::new("tex.no_package_manager"),
            crate::app_error::AppError::new("tex.missing_files_count"),
            crate::app_error::AppError::new("tex.invalid_package_file").param("file", "a.tex"),
            crate::app_error::AppError::new("tex.package_no_provider").param("file", "a.sty"),
            crate::app_error::AppError::new("tex.package_several_providers")
                .param("file", "a.sty")
                .param("packages", "b, c"),
            crate::app_error::AppError::new("tex.package_install_had_no_effect")
                .param("files", "a.sty"),
            crate::app_error::AppError::new("tex.japanese_compiler_installable")
                .param("compiler", "upLaTeX"),
        ] {
            let text = String::from(error);
            let english = crate::app_error::english(&text).unwrap_or_default();
            assert!(!english.is_empty(), "{text}");
            assert!(!english.contains("{{"), "{english}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_removal_and_an_unrelated_install_failure_keep_the_system_tree() {
        let (root, manager, calls) =
            recording_manager("echo 'tlmgr: Permission denied at /usr/local/texlive' >&2\nexit 1");
        let tree = root.path().join("texmf");
        let error =
            tlmgr_run_with_user_tree(&manager, "remove", vec!["pgf".into()], Some(tree.clone()))
                .await
                .unwrap_err();
        assert!(error.contains("Permission denied"), "{error}");
        assert!(!std::fs::read_to_string(&calls)
            .unwrap()
            .contains("--usermode"));

        let (_other_root, other_manager, other_calls) =
            recording_manager("echo 'tlmgr: package pgf not present' >&2\nexit 1");
        let error =
            tlmgr_run_with_user_tree(&other_manager, "install", vec!["pgf".into()], Some(tree))
                .await
                .unwrap_err();
        assert!(error.contains("not present"), "{error}");
        assert!(!std::fs::read_to_string(&other_calls)
            .unwrap()
            .contains("--usermode"));
    }
}
