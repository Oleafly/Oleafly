use tauri::ipc::Response;
use tauri::{Manager, State};

use crate::app_error::AppError;
use crate::document_engine::{CompileLog, CompileRequest, CompileResult, CompileTarget};
use crate::paths;
use crate::proc::NoConsole;
use crate::state::AppState;

const MAX_QUEUED_PROJECTS: usize = 128;
const MAX_PROJECT_BINARY_READ_BYTES: u64 = 8 * 1024 * 1024;
const NOTE_FILE_MAX_BYTES: u64 = 64 * 1024 * 1024;
const NOTE_FILE_EXTENSIONS: &[&str] = &[
    "mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac", "mp4", "m4v", "webm", "mov", "ogv",
    "pdf",
];

// Injects Webview, not WebviewWindow: the latter fails to materialize once
// a window hosts a second webview, as the browser window does. Iterating
// windows and their webviews keeps multi-webview windows covered too.
#[tauri::command]
pub fn reload_views(app: tauri::AppHandle, webview: tauri::Webview) {
    let caller = webview.label().to_string();
    let own_window = webview.window().label().to_string();
    for window in app.windows().values() {
        if window.label() != own_window && crate::project_windows::is_project_window(window.label())
        {
            continue;
        }
        for view in window.webviews() {
            if view.label() != caller {
                let _ = view.eval("window.location.reload()");
            }
        }
    }
    let _ = webview.eval("setTimeout(() => location.reload(), 0)");
}

fn register_compile_ticket(
    latest: &mut std::collections::HashMap<String, u64>,
    project_id: &str,
    ticket: u64,
) -> Result<(), String> {
    if latest.len() >= MAX_QUEUED_PROJECTS && !latest.contains_key(project_id) {
        return Err("too many projects are already queued for compilation".into());
    }
    latest.insert(project_id.to_owned(), ticket);
    Ok(())
}

fn take_latest_compile_ticket(
    latest: &mut std::collections::HashMap<String, u64>,
    project_id: &str,
    ticket: u64,
) -> bool {
    if latest.get(project_id) != Some(&ticket) {
        return false;
    }
    latest.remove(project_id);
    true
}

fn stopped_while_waiting(
    latest: &std::collections::HashMap<String, u64>,
    project_id: &str,
) -> bool {
    !latest.contains_key(project_id)
}

#[tauri::command]
pub fn library_root() -> Result<std::path::PathBuf, String> {
    paths::projects_root()
}

#[tauri::command]
pub fn display_homes() -> Vec<String> {
    crate::project_availability::display_homes()
}

#[tauri::command]
pub fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command]
pub async fn project_engine(
    project_id: String,
    root: Option<String>,
) -> Result<crate::document_engine::EngineDescriptor, String> {
    tauri::async_runtime::spawn_blocking(move || project_engine_sync(project_id, root))
        .await
        .map_err(|error| error.to_string())?
}

fn project_engine_sync(
    project_id: String,
    root: Option<String>,
) -> Result<crate::document_engine::EngineDescriptor, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
    let meta = match root {
        Some(root) => crate::project::read_compile_root(&project_id, &root)?.1,
        None => crate::trust::restrict_compile_meta(
            &project_id,
            crate::project::read_meta(&project_id)?,
        )?,
    };
    let mut descriptor = crate::document_engine::descriptor_for(&meta.engine, &meta.main_doc)?;
    crate::typst_toolchain::describe_project(&mut descriptor, &meta);
    crate::typst_options::describe(&mut descriptor, &project_id, &meta);
    crate::latex_build::describe(&mut descriptor, &meta);
    crate::document_engine::describe_notebook_output(&mut descriptor, &project_id, &meta.main_doc);
    descriptor.tex_flavor = meta.tex_flavor;
    descriptor.allow_shell_escape = meta.allow_shell_escape;
    Ok(descriptor)
}

fn assert_revealable(
    canonical: &std::path::Path,
    allowlist: &std::collections::VecDeque<std::path::PathBuf>,
) -> Result<(), String> {
    if let Ok(root) = paths::oleafly_root() {
        if let Ok(rr) = root.canonicalize() {
            if canonical.starts_with(&rr) {
                return Ok(());
            }
        } else if canonical.starts_with(&root) {
            return Ok(());
        }
    }
    if allowlist.iter().any(|p| p == canonical) {
        return Ok(());
    }
    Err(
        "refusing to reveal a path outside Oleafly's data directory \
         (export destinations must come from a successful save)"
            .into(),
    )
}

#[tauri::command]
pub fn reveal_in_dir(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let raw = std::path::Path::new(&path);
    if !raw.exists() {
        return Err(format!("path does not exist: {path}"));
    }
    let canonical = raw
        .canonicalize()
        .map_err(|e| format!("cannot resolve path: {e}"))?;
    {
        let allow = state.reveal_allowlist.blocking_lock();
        assert_revealable(&canonical, &allow)?;
    }
    reveal_canonical_path(&canonical)
}

pub(crate) fn revealable_project_path(
    project_id: &str,
    path: Option<&str>,
) -> Result<std::path::PathBuf, String> {
    let target = match path.filter(|path| !path.is_empty()) {
        Some(relative) => crate::sandbox::resolve(project_id, relative)?,
        None => paths::project_dir(project_id)?,
    };
    target
        .canonicalize()
        .map_err(|error| format!("cannot resolve path: {error}"))
}

#[tauri::command]
pub async fn reveal_project(project_id: String, path: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let target = revealable_project_path(&project_id, path.as_deref())?;
        reveal_canonical_path(&target)
    })
    .await
    .map_err(|error| format!("failed to reveal the project: {error}"))?
}

pub(crate) fn project_entry_path(
    project_id: &str,
    path: &str,
) -> Result<std::path::PathBuf, String> {
    let location = crate::project_location::locate(project_id)?;
    let mut target = location.root.clone();
    if !path.is_empty() {
        crate::sandbox::resolve_readable_at(&location, path)?;
        target.extend(
            path.split('/')
                .filter(|part| !part.is_empty() && *part != "."),
        );
    }
    Ok(crate::project_availability::without_verbatim_prefix(
        &target,
    ))
}

#[tauri::command]
pub async fn project_file_path(project_id: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        project_entry_path(&project_id, &path).map(|target| target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| format!("failed to find the file: {error}"))?
}

#[cfg(any(windows, test))]
fn explorer_select_argument(path: &str) -> String {
    let display = crate::project_availability::without_verbatim_prefix(std::path::Path::new(path));
    format!("/select,\"{}\"", display.to_string_lossy())
}

pub(crate) fn reveal_canonical_path(canonical: &std::path::Path) -> Result<(), String> {
    let path = canonical.to_string_lossy().to_string();
    #[cfg(target_os = "macos")]
    {
        let mut command = std::process::Command::new("open");
        command.no_console().args(["-R", &path]);
        crate::proc::spawn_contained(&mut command)
            .map_err(|e| format!("failed to open Finder: {e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new("explorer");
        command
            .no_console()
            .raw_arg(explorer_select_argument(&path));
        crate::proc::spawn_contained(&mut command)
            .map_err(|e| format!("failed to open Explorer: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = canonical
            .parent()
            .map(|d| d.to_string_lossy().into_owned())
            .unwrap_or(path.clone());
        let mut command = std::process::Command::new("xdg-open");
        command.no_console().arg(&dir);
        crate::proc::spawn_contained(&mut command)
            .map_err(|e| format!("failed to open file manager: {e}"))?;
    }
    Ok(())
}

async fn stop_running(cancel: &crate::state::CompileCancel, project_id: Option<&str>) -> bool {
    match cancel.request_for(project_id) {
        Some(pid) => {
            crate::proc::terminate_process_tree(pid).await;
            true
        }
        None => false,
    }
}

async fn stop_project_compile(state: &AppState, project_id: Option<&str>) -> bool {
    if stop_running(&state.compile_cancel, project_id).await {
        return true;
    }
    let mut latest = state.latest_compile.lock().await;
    match project_id {
        Some(project_id) => {
            latest.remove(project_id);
        }
        None => latest.clear(),
    }
    false
}

#[tauri::command]
pub async fn cancel_compile(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> Result<bool, String> {
    Ok(stop_project_compile(state.inner(), project_id.as_deref()).await)
}

pub(crate) async fn stop_figure_compile(state: &AppState) -> bool {
    stop_running(&state.figure_cancel, None).await
}

fn figure_owner(webview: &tauri::Webview) -> String {
    crate::caller::own_window_label(webview).unwrap_or_default()
}

#[tauri::command]
pub async fn cancel_isolated_compile(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    Ok(stop_running(&state.figure_cancel, Some(&figure_owner(&webview))).await)
}

#[tauri::command]
pub async fn clear_build_dir(project_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::exclusive(&project_id)?;
        let location = crate::project_location::locate(&project_id)?;
        if location.kind == crate::project_location::ProjectKind::Linked {
            if let Some(build) = paths::existing_state_subdirectory(&location, "build")? {
                std::fs::remove_dir_all(&build)
                    .map_err(|error| format!("failed to clear build directory: {error}"))?;
            }
            return paths::state_subdirectory(&location, "build").map(|_| ());
        }
        let project_dir = location.root;
        oleafly_core::Workspace::clean_build_directory(&project_dir)
            .map_err(|error| format!("failed to clear build directory: {error}"))?;
        oleafly_core::Workspace::ensure_build_directory(&project_dir)
            .map(|_| ())
            .map_err(|error| format!("failed to recreate build directory: {error}"))
    })
    .await
    .map_err(|error| format!("failed to clear build directory: {error}"))?
}

pub(crate) struct CompiledRecord {
    pub(crate) project_id: String,
    pub(crate) main_doc: String,
    pub(crate) engine: String,
    pub(crate) output_id: Option<String>,
    pub(crate) output_revision: Option<u64>,
    pub(crate) compile_time_ms: u64,
    pub(crate) log: String,
    pub(crate) started_ns: Option<i64>,
}

pub(crate) fn record_compile_output(record: CompiledRecord) {
    crate::pdf_viewer::compiled(&record.project_id, &record.main_doc);
    let CompiledRecord {
        project_id,
        main_doc,
        engine,
        output_id,
        output_revision,
        compile_time_ms,
        log,
        started_ns,
    } = record;
    let record_project = project_id.clone();
    let record_engine = engine.clone();
    let record_output = output_id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::project::write_build_metadata(
            &record_project,
            output_revision.unwrap_or(0),
            &record_engine,
            record_output.as_deref(),
            compile_time_ms,
        );
    });
    let (Some(output_id), Some(output_revision), Some(started_ns)) =
        (output_id, output_revision, started_ns)
    else {
        crate::compile_fingerprint::cancel_persist(&project_id);
        return;
    };
    let compiled_at_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    let ticket = crate::compile_fingerprint::claim_persist(&project_id);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(crate::compile_fingerprint::PERSIST_QUIET).await;
        if !crate::compile_fingerprint::persist_is_current(&project_id, ticket) {
            return;
        }
        let _ = tauri::async_runtime::spawn_blocking(move || {
            let current = || crate::compile_fingerprint::persist_is_current(&project_id, ticket);
            if let (Ok(_worktree), Ok(Some(root))) = (
                crate::worktree_lock::ProjectWorktreeLock::shared(&project_id),
                compile_fingerprint_root(&project_id),
            ) {
                let _ = crate::compile_fingerprint::persist_after_compile(
                    &root,
                    &crate::compile_fingerprint::CompiledOutput {
                        main_document: &main_doc,
                        engine_id: &engine,
                        output_id: &output_id,
                        output_revision,
                        compiled_at_ms,
                        started_ns,
                        log: &log,
                    },
                    &current,
                );
            }
            crate::compile_fingerprint::release_persist(&project_id, ticket);
        })
        .await;
    });
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn compile_project(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: State<'_, AppState>,
    project_id: String,
    main_doc: String,
    offline: Option<bool>,
    fast: Option<bool>,
    halt_on_error: Option<bool>,
    typst_variant: Option<String>,
    whole_project: Option<bool>,
    from_scratch: Option<bool>,
) -> Result<CompileResult, String> {
    let log = CompileLog::new(
        &app,
        "compile:log",
        crate::caller::own_window_label(&webview),
    );
    let mut options = requested_compile_options(offline, fast, halt_on_error);
    options.whole_project = whole_project.unwrap_or(false);
    options.from_scratch = from_scratch.unwrap_or(false);
    let ticket = state
        .compile_ticket
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    {
        let mut latest = state.latest_compile.lock().await;
        register_compile_ticket(&mut latest, &project_id, ticket)?;
    }

    #[cfg(debug_assertions)]
    eprintln!("compile: t{ticket} {project_id} requested");
    #[cfg(debug_assertions)]
    let req_at = std::time::Instant::now();

    let _guard = match state.compile_lock.try_lock() {
        Ok(guard) => guard,
        Err(_) => {
            log.emit("[Oleafly] Waiting for another compile to finish…\n");
            state.compile_lock.lock().await
        }
    };
    let _owner = state.compile_cancel.claim(&project_id);
    let _build = crate::build_hygiene::BuildInUse::claim(&project_id);
    let worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;

    #[cfg(debug_assertions)]
    eprintln!(
        "compile: t{ticket} {project_id} lock after {}ms",
        req_at.elapsed().as_millis()
    );

    {
        let mut latest = state.latest_compile.lock().await;
        let stopped = stopped_while_waiting(&latest, &project_id);
        if !take_latest_compile_ticket(&mut latest, &project_id, ticket) {
            #[cfg(debug_assertions)]
            eprintln!("compile: t{ticket} {project_id} superseded, skipping");
            return Ok(CompileResult {
                ok: false,
                has_pdf: false,
                output_id: None,
                output_revision: None,
                log: "superseded by a newer compile request".into(),
                errors: Vec::new(),
                diagnostics: Vec::new(),
                synctex_path: None,
                out_dir: None,
                compile_time_ms: 0,
                stopped,
                html_output: None,
            });
        }
    }
    let cancel_scope = crate::document_engine::CompileCancelScope::new(Some(&state.compile_cancel));

    let main = MainCompile::prepare(&project_id, &main_doc, typst_variant, options).await?;
    let toolchain_identity = main.toolchain_identity();
    let pdf_plan = crate::pdf_sync::plan_compile(
        &project_id,
        &main.meta,
        &main_doc,
        main.options.fast,
        &main.project_dir,
    )
    .await;
    let prepared_spec = main
        .spec(&main_doc, &main.build_dir, main.options.clone())
        .await?;
    crate::project::ensure_compile_meta_unchanged(&project_id, &main_doc, &main.meta)?;
    drop(worktree);
    let MainCompile {
        meta,
        root,
        engine,
        project_dir,
        build_dir,
        options,
        ..
    } = main;

    let packages = crate::typst_packages::installer_for(&options);
    if let Some(packages) = &packages {
        let main_path = project_dir.join(&main_doc);
        let fetching = |spec: &crate::typst_packages::PackageSpec| {
            log.emit(&format!("[Oleafly] Downloading {spec}\n"));
        };
        let fetch = packages.fetch_missing(&main_path, &project_dir, &fetching);
        state.compile_cancel.unless_requested(fetch).await;
    }

    let started_ns = crate::pdf_review::now_ns();
    let run = || {
        crate::document_engine::compile(CompileRequest {
            log: log.clone(),
            engine,
            out_dir: &build_dir,
            project_dir: &project_dir,
            target: CompileTarget::Main {
                main_document: &main_doc,
            },
            options: options.clone(),
            cancel: Some(&state.compile_cancel),
            prepared_spec: Some(prepared_spec.clone()),
        })
    };
    let mut result = run().await?;
    if let Some(packages) = packages.filter(|_| !result.ok && !result.stopped) {
        let mend = packages.mend(&result.log);
        if state.compile_cancel.unless_requested(mend).await == Some(true) {
            result = run().await?;
        }
    }
    if let Err(error) = crate::project::ensure_compile_meta_unchanged(&project_id, &main_doc, &meta)
    {
        crate::pdf_review::note_compile(&project_id, &main_doc, started_ns, false);
        result.ok = false;
        result.has_pdf = false;
        result.output_id = None;
        result.output_revision = None;
        result
            .log
            .push_str(&format!("\nOleafly rejected the compile output: {error}"));
        crate::logsafe::build_finished(&root.engine, &result, &project_id, &main_doc);
        return Ok(result);
    }
    let stopped = cancel_scope.finish();
    if stopped {
        result.ok = false;
        result.stopped = true;
        result.output_revision = None;
        if !result
            .log
            .contains("Oleafly stopped the compile on request.")
        {
            result
                .log
                .push_str("\nOleafly stopped the compile on request.\n");
        }
    } else {
        let details = describe_compile_usage(
            engine.id(),
            &prepared_spec,
            &options,
            &project_dir,
            &main_doc,
        );
        let warning_count = result
            .diagnostics
            .iter()
            .filter(|d| d.severity == oleafly_core::LogSeverity::Warning)
            .count();
        crate::app_usage::compile_finished(crate::app_usage::CompileReport {
            engine: engine.id(),
            compiler: &details.compiler,
            distro: details.distro.as_deref(),
            version: details.version.as_deref(),
            flavor: details.flavor.as_deref(),
            recipe: details.recipe.as_deref(),
            mode: if options.fast { "fast" } else { "full" },
            offline: options.offline,
            shell_escape: options.allow_shell_escape,
            ok: result.ok,
            duration_ms: result.compile_time_ms,
            error_count: result.errors.len(),
            warning_count,
        });
    }
    crate::pdf_review::note_compile(
        &project_id,
        &main_doc,
        started_ns,
        result.ok && result.has_pdf && !result.stopped,
    );
    if result.ok {
        result.output_revision = Some(
            state
                .compile_output_revision
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
                + 1,
        );
        record_compile_output(CompiledRecord {
            project_id: project_id.clone(),
            main_doc: main_doc.clone(),
            engine: root.engine.clone(),
            output_id: result.output_id.clone(),
            output_revision: result.output_revision,
            compile_time_ms: result.compile_time_ms,
            log: result.log.clone(),
            started_ns: Some(started_ns),
        });
        if root.engine == meta.engine {
            crate::checkpoint_publication::schedule_after_successful_compile(
                &app,
                &project_id,
                &project_dir,
                &meta.engine,
                &meta.main_doc,
                &toolchain_identity,
                pdf_plan.and_then(|plan| {
                    plan.compiled(
                        result.has_pdf,
                        result.output_id.as_deref(),
                        result.html_output.as_deref(),
                    )
                }),
            );
        }
        if let (true, Some(output_id)) = (result.has_pdf, result.output_id.clone()) {
            crate::collab::output::upload_after_compile(
                &app,
                crate::collab::output::CompiledOutput {
                    project_id: project_id.clone(),
                    engine: root.engine.clone(),
                    main_file: main_doc.clone(),
                    output_id,
                    synctex: result.synctex_path.clone().map(std::path::PathBuf::from),
                },
            );
        }
    }
    crate::logsafe::build_finished(&root.engine, &result, &project_id, &main_doc);
    #[cfg(debug_assertions)]
    eprintln!(
        "compile: t{ticket} {project_id} done ok={} in {}ms",
        result.ok, result.compile_time_ms
    );
    Ok(result)
}

struct CompileUsageDetails {
    compiler: String,
    distro: Option<String>,
    version: Option<String>,
    flavor: Option<String>,
    recipe: Option<String>,
}

fn describe_compile_usage(
    engine: crate::document_engine::DocumentEngineId,
    spec: &crate::document_engine::EngineCompileSpec,
    options: &crate::document_engine::CompileOptions,
    project_dir: &std::path::Path,
    main_doc: &str,
) -> CompileUsageDetails {
    use crate::document_engine::{DocumentEngineId, EngineExecutable};
    let recipe = options.latex_recipe.as_deref().map(|r| {
        if r.use_steps {
            "steps".to_string()
        } else if r.use_latexmkrc {
            "latexmkrc".to_string()
        } else {
            "custom".to_string()
        }
    });
    match engine {
        DocumentEngineId::Latex => CompileUsageDetails {
            compiler: "tectonic".to_string(),
            distro: Some("bundled".to_string()),
            version: None,
            flavor: Some("xetex".to_string()),
            recipe,
        },
        DocumentEngineId::Latexmk => {
            let flavor = options.latex_flavor.unwrap_or_else(|| {
                oleafly_core::project_tex_flavor(project_dir, &project_dir.join(main_doc))
            });
            let is_phitex = match &spec.executable {
                EngineExecutable::ExternalPath(path) => path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .is_some_and(|stem| stem.eq_ignore_ascii_case("phitex")),
                EngineExecutable::BundledSidecar(_) => false,
            };
            let (compiler, distro) = if is_phitex {
                ("phitex".to_string(), Some("phitex".to_string()))
            } else {
                let distro = match &spec.executable {
                    EngineExecutable::ExternalPath(path) => {
                        Some(crate::tex_distro::distribution_kind_for_tool(path))
                    }
                    EngineExecutable::BundledSidecar(_) => Some("bundled".to_string()),
                };
                (flavor.as_str().to_string(), distro)
            };
            CompileUsageDetails {
                compiler,
                distro,
                version: None,
                flavor: Some(flavor.as_str().to_string()),
                recipe,
            }
        }
        DocumentEngineId::Typst => {
            let (version, distro) = match options.typst.as_deref() {
                Some(resolved) => (
                    Some(resolved.version.to_string()),
                    Some(resolved.source.as_str().to_string()),
                ),
                None => (
                    Some(oleafly_core::typst_toolchain::bundled_typst_version().to_string()),
                    Some("bundled".to_string()),
                ),
            };
            CompileUsageDetails {
                compiler: "typst".to_string(),
                distro,
                version,
                flavor: None,
                recipe: None,
            }
        }
        DocumentEngineId::Markdown => CompileUsageDetails {
            compiler: "pandoc".to_string(),
            distro: Some(match &spec.executable {
                EngineExecutable::BundledSidecar(_) => "bundled".to_string(),
                EngineExecutable::ExternalPath(_) => "system".to_string(),
            }),
            version: None,
            flavor: None,
            recipe: None,
        },
        DocumentEngineId::Quarto => CompileUsageDetails {
            compiler: "quarto".to_string(),
            distro: Some("system".to_string()),
            version: None,
            flavor: None,
            recipe: None,
        },
        DocumentEngineId::Calepin => CompileUsageDetails {
            compiler: "calepin".to_string(),
            distro: Some("system".to_string()),
            version: None,
            flavor: None,
            recipe: None,
        },
    }
}

#[derive(serde::Serialize)]
pub struct ValidatedCompileFingerprint {
    pub main_document: String,
    pub engine_id: String,
    pub output_id: String,
    pub output_revision: u64,
    pub compiled_at_ms: u64,
    pub log: String,
}

impl ValidatedCompileFingerprint {
    pub(crate) fn from_record(
        log: String,
        record: crate::compile_fingerprint::CompileFingerprint,
    ) -> Self {
        ValidatedCompileFingerprint {
            main_document: record.main_document,
            engine_id: record.engine_id,
            output_id: record.output_id,
            output_revision: record.output_revision,
            compiled_at_ms: record.compiled_at_ms,
            log,
        }
    }
}

#[tauri::command]
pub async fn validate_compile_fingerprint(
    state: State<'_, AppState>,
    project_id: String,
    main_doc: String,
) -> Result<Option<ValidatedCompileFingerprint>, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
    let (_, compiled) = crate::project::read_compile_root(&project_id, &main_doc)?;
    let Some(root) = compile_fingerprint_root(&project_id)? else {
        return Ok(None);
    };
    let validated = tauri::async_runtime::spawn_blocking(move || {
        crate::compile_fingerprint::validated_with_log(&root, &main_doc, &compiled.engine)
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(validated.map(|(log, record)| {
        state
            .compile_output_revision
            .fetch_max(record.output_revision, std::sync::atomic::Ordering::SeqCst);
        ValidatedCompileFingerprint::from_record(log, record)
    }))
}

fn compile_fingerprint_root(project_id: &str) -> Result<Option<std::path::PathBuf>, String> {
    let location = crate::project_location::locate(project_id)?;
    Ok((location.kind == crate::project_location::ProjectKind::Library).then_some(location.root))
}

async fn require_main_document(
    workspace: &oleafly_core::Workspace,
    main_doc: &str,
) -> Result<(), String> {
    let path = workspace
        .resolve(main_doc)
        .map_err(|error| error.to_string())?;
    if tokio::fs::metadata(&path)
        .await
        .is_ok_and(|metadata| metadata.is_file())
    {
        return Ok(());
    }
    Err(AppError::new("compile.main_missing")
        .param("file", main_doc)
        .into())
}

fn desktop_workspace(
    location: &crate::project_location::ProjectLocation,
    meta: &crate::project::ProjectMeta,
    main_doc: &str,
) -> Result<oleafly_core::Workspace, String> {
    let manifest = oleafly_core::ProjectManifest {
        name: meta.name.clone(),
        main_doc: main_doc.to_owned(),
        engine: meta.engine.clone(),
        tex_flavor: meta.tex_flavor.clone(),
        typst: meta.typst.clone(),
        checkpoints: meta.checkpoints.clone(),
        ..oleafly_core::ProjectManifest::default()
    };
    let build = match location.kind {
        crate::project_location::ProjectKind::Library => oleafly_core::BuildLocation::InTree,
        crate::project_location::ProjectKind::Linked => {
            oleafly_core::BuildLocation::External(paths::state_subdirectory(location, "build")?)
        }
    };
    oleafly_core::Workspace::from_manifest_with_build(&location.root, manifest, build)
        .map_err(|error| error.to_string())
}

pub(crate) fn requested_compile_options(
    offline: Option<bool>,
    fast: Option<bool>,
    halt_on_error: Option<bool>,
) -> crate::document_engine::CompileOptions {
    let source_date_epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    crate::document_engine::CompileOptions {
        offline: offline.unwrap_or(false),
        fast: fast.unwrap_or(false),
        halt_on_error: halt_on_error.unwrap_or(false),
        latex_flavor: None,
        allow_shell_escape: false,
        source_date_epoch: Some(source_date_epoch),
        external_build: false,
        typst: None,
        typst_packages: None,
        typst_settings: None,
        latex_recipe: None,
        compiler_options: Default::default(),
        whole_project: false,
        from_scratch: false,
    }
}

pub(crate) struct MainCompile {
    pub(crate) location: crate::project_location::ProjectLocation,
    pub(crate) meta: crate::project::ProjectMeta,
    pub(crate) root: crate::project::ProjectMeta,
    pub(crate) engine: &'static dyn crate::document_engine::DocumentEngine,
    pub(crate) project_dir: std::path::PathBuf,
    pub(crate) build_dir: std::path::PathBuf,
    pub(crate) options: crate::document_engine::CompileOptions,
}

impl MainCompile {
    pub(crate) async fn prepare(
        project_id: &str,
        main_doc: &str,
        typst_variant: Option<String>,
        options: crate::document_engine::CompileOptions,
    ) -> Result<Self, String> {
        let location = crate::project_location::locate(project_id)?;
        let (meta, root) = crate::project::read_compile_root(project_id, main_doc)?;
        crate::document_engine::require_notebook_trust(project_id, &root.engine, main_doc)?;
        let typst = {
            let root = root.clone();
            tauri::async_runtime::spawn_blocking(move || {
                crate::typst_toolchain::resolve_for_compile(&root)
            })
            .await
            .map_err(|error| format!("failed to resolve the Typst version: {error}"))??
        };
        let workspace = desktop_workspace(&location, &root, main_doc)?;
        require_main_document(&workspace, main_doc).await?;
        let prepared = workspace
            .prepare_build()
            .map_err(|error| error.to_string())?;
        let project_dir = prepared.project_root().to_path_buf();
        let build_dir = prepared.build_directory().to_path_buf();
        let typst_settings = {
            let root = root.clone();
            let project_dir = project_dir.clone();
            tauri::async_runtime::spawn_blocking(move || {
                crate::typst_options::for_compile(&root, &project_dir, typst_variant.as_deref())
            })
            .await
            .map_err(|error| format!("failed to read the Typst options: {error}"))?
        };
        let options = crate::document_engine::CompileOptions {
            latex_flavor: root
                .tex_flavor
                .as_deref()
                .and_then(crate::document_engine::LatexmkFlavor::parse),
            allow_shell_escape: root.allow_shell_escape,
            latex_recipe: crate::latex_build::for_compile(&root)?,
            compiler_options: crate::config::compiler_options().into(),
            external_build: location.kind == crate::project_location::ProjectKind::Linked,
            typst_packages: crate::typst_packages::for_compile(&root, &project_dir)?,
            typst_settings,
            typst,
            ..options
        };
        let engine =
            crate::document_engine::engine_for(prepared.engine().manifest_name(), main_doc)?;
        Ok(Self {
            location,
            meta,
            root,
            engine,
            project_dir,
            build_dir,
            options,
        })
    }

    pub(crate) fn toolchain_identity(&self) -> String {
        crate::typst_toolchain::compile_identity(&self.root, self.options.typst.as_deref())
    }

    pub(crate) async fn spec(
        &self,
        main_doc: &str,
        out_dir: &std::path::Path,
        options: crate::document_engine::CompileOptions,
    ) -> Result<crate::document_engine::EngineCompileSpec, String> {
        let spec = crate::document_engine::prepare_compile_spec(
            self.engine.id(),
            out_dir.to_path_buf(),
            self.project_dir.clone(),
            CompileTarget::Main {
                main_document: main_doc,
            },
            options.clone(),
        )
        .await?;
        let spec = match self.location.compile_search_dir(main_doc) {
            Some(compile_dir) => crate::document_engine::place_in_compile_directory(
                self.engine.id(),
                spec,
                &self.project_dir,
                &compile_dir,
            )?,
            None => spec,
        };
        crate::document_engine::with_latex_recipe(spec, main_doc, &self.project_dir, &options)
    }
}

#[tauri::command]
pub async fn write_bytes_file(
    dest: String,
    data_base64: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    crate::path_grants::require_save(&dest)?;
    let bytes = decode_b64(&data_base64)?;
    let destination = dest.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        write_export_bytes(&destination, &bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    allow_reveal_export(&dest, &state).await;
    Ok(())
}

#[tauri::command]
pub async fn export_project_image(
    project_id: String,
    dest: String,
    data_base64: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    crate::path_grants::require_save(&dest)?;
    let bytes = decode_b64(&data_base64)?;
    let destination = dest.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let root = crate::paths::project_dir(&project_id)?;
        crate::project::require_export_destination_outside_project(&root, &destination)?;
        write_export_bytes(&destination, &bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    allow_reveal_export(&dest, &state).await;
    Ok(())
}

fn write_export_bytes(dest: &str, bytes: &[u8]) -> Result<(), String> {
    let transaction = crate::sandbox::AtomicFile::for_export(dest)?;
    std::fs::write(transaction.staging_path(), bytes)
        .map_err(|e| format!("failed to write staged artifact: {e}"))?;
    transaction.commit()
}

pub(crate) async fn allow_reveal_export(dest: &str, state: &AppState) {
    if let Ok(canon) = std::path::Path::new(dest).canonicalize() {
        let mut allow = state.reveal_allowlist.lock().await;
        if allow.len() >= 1024 {
            allow.pop_front();
        }
        allow.push_back(canon);
    } else {
        let mut allow = state.reveal_allowlist.lock().await;
        if allow.len() >= 1024 {
            allow.pop_front();
        }
        allow.push_back(std::path::PathBuf::from(dest));
    }
}

pub(crate) fn decode_b64(data_base64: &str) -> Result<Vec<u8>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("invalid base64: {e}"))
}

fn isolated_compile_setup(
    project_id: &str,
) -> Result<
    (
        crate::project_location::ProjectLocation,
        crate::project::ProjectMeta,
        &'static dyn crate::document_engine::DocumentEngine,
    ),
    String,
> {
    let location = crate::project_location::locate(project_id)?;
    let meta =
        crate::trust::restrict_compile_meta(project_id, crate::project::read_meta(project_id)?)?;
    let engine = crate::document_engine::engine_for(&meta.engine, &meta.main_doc)?;
    if !engine.capabilities().supports_isolated_compile {
        return Err(format!(
            "engine `{}` does not support isolated compilation",
            engine.id().as_str()
        ));
    }
    Ok((location, meta, engine))
}

fn figure_scratch(
    location: &crate::project_location::ProjectLocation,
    engine: &dyn crate::document_engine::DocumentEngine,
) -> Result<Option<tempfile::TempDir>, String> {
    if location.kind != crate::project_location::ProjectKind::Linked
        || engine.id() != crate::document_engine::DocumentEngineId::Latexmk
    {
        return Ok(None);
    }
    let base = std::env::temp_dir()
        .canonicalize()
        .map_err(|error| format!("failed to resolve the temporary folder: {error}"))?;
    let mut builder = tempfile::Builder::new();
    builder.prefix("oleafly-figure-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    builder
        .tempdir_in(base)
        .map(Some)
        .map_err(|error| format!("failed to prepare the figure build: {error}"))
}

fn publish_figure_outputs(
    scratch: &std::path::Path,
    figure_dir: &std::path::Path,
) -> Result<(), String> {
    for name in ["_figure.pdf", "_figure.log", "_figure.synctex.gz"] {
        let target = figure_dir.join(name);
        match std::fs::read(scratch.join(name)) {
            Ok(bytes) => crate::sandbox::atomic_write(&target, &bytes)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                match std::fs::remove_file(&target) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => {
                        return Err(format!(
                            "failed to clear the previous figure output: {error}"
                        ))
                    }
                }
            }
            Err(error) => return Err(format!("failed to read the figure output: {error}")),
        }
    }
    Ok(())
}

struct FigureBuild {
    location: crate::project_location::ProjectLocation,
    meta: crate::project::ProjectMeta,
    engine: &'static dyn crate::document_engine::DocumentEngine,
    figure_dir: std::path::PathBuf,
    scratch: Option<tempfile::TempDir>,
    fig_dir: std::path::PathBuf,
    entry_path: std::path::PathBuf,
}

async fn prepare_figure_build(project_id: &str, source: String) -> Result<FigureBuild, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let (location, meta, engine) = isolated_compile_setup(project_id)?;
    let figure_dir = paths::figure_build_dir(project_id)?;
    let scratch = figure_scratch(&location, engine)?;
    let fig_dir = scratch
        .as_ref()
        .map_or_else(|| figure_dir.clone(), |dir| dir.path().to_path_buf());
    let entry_path = fig_dir.join("_figure.tex");
    tokio::fs::write(&entry_path, source)
        .await
        .map_err(|e| format!("failed to write figure source: {e}"))?;
    Ok(FigureBuild {
        location,
        meta,
        engine,
        figure_dir,
        scratch,
        fig_dir,
        entry_path,
    })
}

/// Compile a standalone figure document in isolation, so figure iteration is
/// fast and never touches the main preview PDF. The `source` is a full
/// `\documentclass{standalone}` document; it is written to
/// `.oleafly/figbuild/_figure.tex` and compiled directly (no pdfLaTeX wrapper,
/// which would collide with the standalone document class).
#[tauri::command]
pub async fn compile_isolated(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: State<'_, AppState>,
    project_id: String,
    source: String,
    offline: Option<bool>,
) -> Result<CompileResult, String> {
    #[cfg(debug_assertions)]
    eprintln!("figure: {project_id} requested");
    #[cfg(debug_assertions)]
    let req_at = std::time::Instant::now();
    let _guard = state.figure_compile_lock.lock().await;
    let _owner = state.figure_cancel.claim(&figure_owner(&webview));
    let _build = crate::build_hygiene::BuildInUse::claim(&project_id);
    let _cancel_scope = crate::document_engine::CompileCancelScope::new(Some(&state.figure_cancel));
    #[cfg(debug_assertions)]
    eprintln!(
        "figure: {project_id} lock after {}ms",
        req_at.elapsed().as_millis()
    );
    let FigureBuild {
        location,
        meta,
        engine,
        figure_dir,
        scratch,
        fig_dir,
        entry_path,
    } = prepare_figure_build(&project_id, source).await?;
    let result = crate::document_engine::compile(CompileRequest {
        log: CompileLog::new(
            &app,
            "figure:log",
            crate::caller::own_window_label(&webview),
        ),
        engine,
        out_dir: &fig_dir,
        project_dir: &location.root,
        target: CompileTarget::Isolated {
            source_path: &entry_path,
            output_stem: "_figure",
        },
        options: crate::document_engine::CompileOptions {
            offline: offline.unwrap_or(false),
            latex_flavor: meta
                .tex_flavor
                .as_deref()
                .and_then(crate::document_engine::LatexmkFlavor::parse),
            external_build: location.kind == crate::project_location::ProjectKind::Linked,
            compiler_options: crate::config::compiler_options().into(),
            ..Default::default()
        },
        cancel: Some(&state.figure_cancel),
        prepared_spec: None,
    })
    .await;
    if let Some(scratch) = scratch {
        let published = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)
            .and_then(|_worktree| publish_figure_outputs(scratch.path(), &figure_dir));
        drop(scratch);
        published?;
    }
    #[cfg(debug_assertions)]
    if let Ok(r) = &result {
        eprintln!(
            "figure: {project_id} done ok={} in {}ms",
            r.ok, r.compile_time_ms
        );
    }
    result
}

#[tauri::command]
pub async fn read_isolated_pdf(project_id: String) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let dir = paths::existing_figure_build_dir(&project_id)?
            .ok_or_else(|| "no figure PDF: no figure has been compiled".to_string())?;
        std::fs::read(dir.join("_figure.pdf")).map_err(|e| format!("no figure PDF: {e}"))
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

fn open_regular_nofollow(target: &std::path::Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt as _;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    options.open(target)
}

#[cfg(windows)]
fn metadata_is_reparse_point(metadata: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt as _;
    metadata.file_attributes() & 0x400 != 0
}

#[cfg(not(windows))]
fn metadata_is_reparse_point(_metadata: &std::fs::Metadata) -> bool {
    false
}

fn read_regular_file_limited(
    target: &std::path::Path,
    display_path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, String> {
    use std::io::Read as _;

    let metadata = std::fs::symlink_metadata(target)
        .map_err(|e| format!("cannot inspect {display_path}: {e}"))?;
    if metadata.file_type().is_symlink()
        || metadata_is_reparse_point(&metadata)
        || !metadata.is_file()
    {
        return Err(format!(
            "cannot read {display_path}: not a regular project file"
        ));
    }
    if metadata.len() > max_bytes {
        return Err(format!(
            "cannot read {display_path}: file exceeds the {max_bytes}-byte limit"
        ));
    }
    let file =
        open_regular_nofollow(target).map_err(|e| format!("cannot read {display_path}: {e}"))?;
    let opened_metadata = file
        .metadata()
        .map_err(|e| format!("cannot inspect opened {display_path}: {e}"))?;
    if !opened_metadata.is_file()
        || metadata_is_reparse_point(&opened_metadata)
        || opened_metadata.len() > max_bytes
    {
        return Err(format!(
            "cannot read {display_path}: opened file exceeds the {max_bytes}-byte limit or is not regular"
        ));
    }
    let mut bytes = Vec::with_capacity(opened_metadata.len() as usize);
    file.take(max_bytes.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| format!("cannot read {display_path}: {e}"))?;
    if bytes.len() as u64 > max_bytes {
        return Err(format!(
            "cannot read {display_path}: file exceeds the {max_bytes}-byte limit"
        ));
    }
    Ok(bytes)
}

pub(crate) fn read_project_file_limited(
    project_id: &str,
    rel_path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let target = crate::project::resolve_in_project(project_id, rel_path)?;
    read_regular_file_limited(&target, rel_path, max_bytes)
}

#[tauri::command]
pub async fn read_project_bytes(project_id: String, rel_path: String) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        read_project_file_limited(&project_id, &rel_path, MAX_PROJECT_BINARY_READ_BYTES)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

fn read_note_file_sync(project_id: &str, rel_path: &str) -> Result<Vec<u8>, String> {
    let media = std::path::Path::new(rel_path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            NOTE_FILE_EXTENSIONS
                .iter()
                .any(|allowed| extension.eq_ignore_ascii_case(allowed))
        });
    if !media {
        return Err(format!(
            "cannot read {rel_path}: notes read only audio, video and PDF files this way"
        ));
    }
    read_project_file_limited(project_id, rel_path, NOTE_FILE_MAX_BYTES)
}

#[tauri::command]
pub async fn read_note_file(project_id: String, rel_path: String) -> Result<Response, String> {
    let bytes =
        tauri::async_runtime::spawn_blocking(move || read_note_file_sync(&project_id, &rel_path))
            .await
            .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn write_project_bytes(
    project_id: String,
    rel_path: String,
    data_base64: String,
    expected_generation: Option<u64>,
) -> Result<crate::project::FileMutationResult, String> {
    let admission =
        crate::project::admit_project_file_write(project_id, rel_path, expected_generation)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode_b64(&data_base64)?;
        admission.write(&bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Return the last-compiled PDF for a project as raw bytes (no base64 tax).
/// `tauri::ipc::Response` sends the bytes straight through IPC; the frontend
/// receives an `ArrayBuffer`.
#[tauri::command]
pub async fn read_compiled_pdf(
    project_id: String,
    expected_output_id: Option<String>,
) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let meta = crate::project::read_meta(&project_id)?;
        let pdf = crate::document_engine::existing_compiled_pdf_path(
            &project_id,
            &meta.engine,
            &meta.main_doc,
        )?
        .ok_or_else(|| "no compiled PDF: this project has not been compiled".to_string())?;
        if pdf.exists() && !crate::document_engine::complete_pdf_file(&pdf) {
            return Err(
                "no compiled PDF: the last build stopped before it finished writing the PDF".into(),
            );
        }
        read_expected_pdf(&pdf, expected_output_id.as_deref())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

pub(crate) const CHANGED_COMPILED_PDF: &str = "compiled PDF changed";

fn read_expected_pdf(
    pdf: &std::path::Path,
    expected_output_id: Option<&str>,
) -> Result<Vec<u8>, String> {
    let Some(expected) = expected_output_id else {
        return std::fs::read(pdf).map_err(|e| format!("no compiled PDF: {e}"));
    };
    let (bytes, found) =
        crate::compiled_output::read(pdf).map_err(|e| format!("no compiled PDF: {e}"))?;
    if found == expected {
        Ok(bytes)
    } else {
        Err(format!("{CHANGED_COMPILED_PDF}: a newer build replaced it"))
    }
}

#[tauri::command]
pub async fn read_compiled_page(
    project_id: String,
    main_document: String,
) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let page = crate::notebook_toolchain::compiled_page(&project_id, &main_document)
            .ok_or_else(|| String::from(AppError::new("notebook.no_html_output")))?;
        std::fs::read(page).map_err(|error| {
            String::from(AppError::new("notebook.no_html_output").detail(error.to_string()))
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn compiled_output_path(
    project_id: String,
    main_document: String,
    page: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let output = if page {
            crate::notebook_toolchain::compiled_html(&project_id, Some(&main_document))?
        } else {
            let (_, root) = crate::project::read_compile_root(&project_id, &main_document)?;
            crate::document_engine::existing_compiled_pdf_path(
                &project_id,
                &root.engine,
                &main_document,
            )?
            .filter(|pdf| pdf.is_file())
            .ok_or_else(|| "no compiled PDF: this project has not been compiled".to_string())?
        };
        Ok(oleafly_core::plain_path(&output)
            .to_string_lossy()
            .into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

const MAX_BUILD_ARTIFACT_BYTES: u64 = 1024 * 1024;
const BUILD_ARTIFACT_EXTENSIONS: &[&str] = &["aux"];

fn readable_build_artifact(name: &str) -> bool {
    std::path::Path::new(name)
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|extension| BUILD_ARTIFACT_EXTENSIONS.contains(&extension))
}

fn read_build_artifact_blocking(project_id: &str, name: &str) -> Result<Option<String>, String> {
    use std::io::Read as _;

    if !readable_build_artifact(name) {
        return Err(format!("not a readable build artifact: {name}"));
    }
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let Some(build) = paths::existing_build_dir(project_id)? else {
        return Ok(None);
    };
    let path = crate::sandbox::resolve_within(&build, name)?;
    let metadata = match std::fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("cannot inspect {name}: {error}")),
    };
    if metadata.file_type().is_symlink() || metadata_is_reparse_point(&metadata) {
        return Err(format!("cannot read {name}: not a regular build artifact"));
    }
    if !metadata.is_file() {
        return Ok(None);
    }
    let file = open_regular_nofollow(&path).map_err(|e| format!("cannot read {name}: {e}"))?;
    let opened = file
        .metadata()
        .map_err(|e| format!("cannot inspect opened {name}: {e}"))?;
    if !opened.is_file() || metadata_is_reparse_point(&opened) {
        return Err(format!("cannot read {name}: not a regular build artifact"));
    }
    let mut bytes = Vec::new();
    file.take(MAX_BUILD_ARTIFACT_BYTES)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("cannot read {name}: {e}"))?;
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

#[tauri::command]
pub async fn read_build_artifact(
    project_id: String,
    name: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || read_build_artifact_blocking(&project_id, &name))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restricted_projects_report_the_bundled_engine() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let project = crate::paths::create_project_dir("restricted-engine").unwrap();
        std::fs::write(project.join("main.tex"), "\\documentclass{article}\n").unwrap();
        crate::project::write_meta(
            "restricted-engine",
            &crate::project::ProjectMeta {
                name: "Restricted".into(),
                main_doc: "main.tex".into(),
                engine: "latexmk".into(),
                tex_flavor: Some("lualatex".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            super::project_engine_sync("restricted-engine".into(), None)
                .unwrap()
                .id,
            "latexmk"
        );
        let (_, meta, engine) = super::isolated_compile_setup("restricted-engine").unwrap();
        assert_eq!(
            (engine.id().as_str(), meta.tex_flavor.as_deref()),
            ("latexmk", Some("lualatex"))
        );
        let _restricted = crate::trust::testing::restrict("restricted-engine");
        let (_, meta, engine) = super::isolated_compile_setup("restricted-engine").unwrap();
        assert_eq!(
            (
                engine.id().as_str(),
                meta.tex_flavor.as_deref(),
                meta.allow_shell_escape
            ),
            ("latex", None, false)
        );
        let descriptor = super::project_engine_sync("restricted-engine".into(), None).unwrap();
        assert_eq!(
            (
                descriptor.id.as_str(),
                descriptor.tex_flavor,
                descriptor.allow_shell_escape
            ),
            ("latex", None, false)
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn clearing_a_linked_build_empties_only_central_state() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let build = crate::paths::build_dir(&record.id).unwrap();
        std::fs::write(build.join("_oleafly_entry.aux"), b"aux").unwrap();

        tauri::async_runtime::block_on(clear_build_dir(record.id.clone())).unwrap();

        assert!(build.is_dir());
        assert_eq!(
            std::fs::read_dir(&build)
                .unwrap()
                .flatten()
                .map(|entry| entry.file_name())
                .collect::<Vec<_>>(),
            [std::ffi::OsString::from("CACHEDIR.TAG")]
        );
        assert!(!folder.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn clearing_a_linked_build_never_touches_a_build_folder_inside_the_user_folder() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("data");
        std::fs::create_dir(&data).unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let folder = directory.path().join("thesis");
        std::fs::create_dir_all(folder.join(".oleafly").join("build")).unwrap();
        let cli_pdf = folder.join(".oleafly").join("build").join("main.pdf");
        std::fs::write(&cli_pdf, b"%PDF cli").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        let central = crate::paths::build_dir(&linked.id).unwrap();
        std::fs::write(central.join("stale.aux"), b"stale").unwrap();

        tauri::async_runtime::block_on(clear_build_dir(linked.id.clone())).unwrap();

        assert_eq!(std::fs::read(&cli_pdf).unwrap(), b"%PDF cli");
        assert!(central.is_dir());
        assert!(!central.join("stale.aux").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn explorer_selects_the_whole_path_even_with_a_comma() {
        for (canonical, argument) in [
            (
                r"\\?\C:\Papers\Smith,J\main.tex",
                r#"/select,"C:\Papers\Smith,J\main.tex""#,
            ),
            (
                r"\\?\UNC\server\share\Smith, Jones\main.tex",
                r#"/select,"\\server\share\Smith, Jones\main.tex""#,
            ),
            (r"C:\Papers\main.tex", r#"/select,"C:\Papers\main.tex""#),
        ] {
            assert_eq!(explorer_select_argument(canonical), argument);
        }
    }

    #[test]
    fn project_reveal_targets_resolve_inside_the_project_only() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("data");
        std::fs::create_dir(&data).unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let folder = directory.path().join("thesis");
        std::fs::create_dir_all(folder.join("chapters")).unwrap();
        std::fs::write(folder.join("chapters").join("intro.tex"), b"x").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        let library = crate::paths::create_project_dir("paper").unwrap();

        assert_eq!(
            revealable_project_path(&linked.id, None).unwrap(),
            folder.canonicalize().unwrap()
        );
        assert_eq!(
            revealable_project_path(&linked.id, Some("chapters/intro.tex")).unwrap(),
            folder
                .join("chapters")
                .join("intro.tex")
                .canonicalize()
                .unwrap()
        );
        assert_eq!(revealable_project_path("paper", Some("")).unwrap(), library);
        for escape in ["../data", "/etc", "chapters/../../data"] {
            assert!(
                revealable_project_path(&linked.id, Some(escape)).is_err(),
                "{escape}"
            );
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn copied_paths_stay_inside_the_project_and_use_native_separators() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("data");
        std::fs::create_dir(&data).unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let folder = directory.path().join("thesis");
        std::fs::create_dir_all(folder.join("chapters")).unwrap();
        std::fs::write(folder.join("chapters").join("intro.tex"), b"x").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        let library = crate::paths::create_project_dir("paper").unwrap();
        let root =
            crate::project_availability::without_verbatim_prefix(&folder.canonicalize().unwrap());
        let text = |path: &std::path::Path| path.to_string_lossy().into_owned();

        assert_eq!(
            text(&project_entry_path(&linked.id, "").unwrap()),
            text(&root)
        );
        assert_eq!(
            text(&project_entry_path(&linked.id, "chapters/intro.tex").unwrap()),
            text(&root.join("chapters").join("intro.tex"))
        );
        assert_eq!(
            text(&project_entry_path(&linked.id, "chapters").unwrap()),
            text(&root.join("chapters"))
        );
        assert_eq!(
            text(&project_entry_path("paper", "").unwrap()),
            text(&crate::project_availability::without_verbatim_prefix(
                &library
            ))
        );
        for escape in [
            "../data",
            "/etc",
            "chapters/../../data",
            r"chapters\intro.tex",
        ] {
            assert!(project_entry_path(&linked.id, escape).is_err(), "{escape}");
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn folder_reveals_take_no_paths_and_never_fall_back_when_the_folder_is_gone() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("data");
        std::fs::create_dir(&data).unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let folder = directory.path().join("thesis");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("main.tex"), b"x").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        let inside = folder.canonicalize().unwrap().join("main.tex");

        for absolute in [
            inside.to_string_lossy().into_owned(),
            r"C:\Windows\System32".to_string(),
            r"\\server\share\paper".to_string(),
            "~/Desktop".to_string(),
        ] {
            assert!(
                revealable_project_path(&linked.id, Some(&absolute)).is_err(),
                "{absolute}"
            );
        }

        std::fs::remove_dir_all(&folder).unwrap();
        let missing = revealable_project_path(&linked.id, None).unwrap_err();
        assert!(missing.contains("project.linked_missing"), "{missing}");

        crate::linked_registry::update(&linked.id, |record| {
            record.removed_at = Some(1);
            Ok(())
        })
        .unwrap();
        std::fs::create_dir_all(&folder).unwrap();
        assert!(revealable_project_path(&linked.id, None).is_err());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn clearing_a_library_build_keeps_the_in_project_layout() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let root = crate::paths::create_project_dir("paper").unwrap();
        let build = crate::paths::build_dir("paper").unwrap();
        std::fs::write(build.join("_oleafly_entry.aux"), b"aux").unwrap();

        tauri::async_runtime::block_on(clear_build_dir("paper".into())).unwrap();

        assert_eq!(build, root.join(".oleafly").join("build"));
        assert!(build.is_dir());
        assert_eq!(std::fs::read_dir(&build).unwrap().count(), 0);
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn compile_fingerprints_are_never_read_from_a_linked_folder() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("main.tex"), b"\\documentclass{article}").unwrap();
        crate::compile_fingerprint::persist_after_compile(
            &folder,
            &crate::compile_fingerprint::CompiledOutput {
                main_document: "main.tex",
                engine_id: "latex",
                output_id: "pdf-v1:1:aa",
                output_revision: 1,
                compiled_at_ms: 1,
                started_ns: i64::MAX,
                log: "log",
            },
            &|| true,
        )
        .unwrap();
        assert!(
            crate::compile_fingerprint::validated_with_log(&folder, "main.tex", "latex").is_some()
        );
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let root = crate::paths::create_project_dir("paper").unwrap();

        assert_eq!(compile_fingerprint_root(&record.id).unwrap(), None);
        assert_eq!(compile_fingerprint_root("paper").unwrap(), Some(root));
        assert_eq!(
            compile_fingerprint_root("missing").unwrap_err(),
            "project does not exist: missing"
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn decode_b64_roundtrip_and_rejects_garbage() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let enc = STANDARD.encode(b"PNGDATA");
        assert_eq!(decode_b64(&enc).unwrap(), b"PNGDATA");
        assert!(decode_b64("not*base64!").is_err());
    }

    #[test]
    fn project_binary_reads_reject_non_files_and_oversized_payloads_before_allocation() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let small = root.join("small.png");
        let large = root.join("large.png");
        std::fs::write(&small, b"png").unwrap();
        std::fs::write(&large, b"12345").unwrap();

        assert_eq!(
            read_regular_file_limited(&small, "small.png", 3).unwrap(),
            b"png"
        );
        assert!(read_regular_file_limited(&large, "large.png", 4)
            .unwrap_err()
            .contains("4-byte limit"));
        assert!(read_regular_file_limited(root, "folder", 100)
            .unwrap_err()
            .contains("regular project file"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn note_files_are_audio_video_or_pdf_up_to_64_mib() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let project = crate::paths::create_project_dir("note-media").unwrap();
        let assets = project.join("assets");
        std::fs::create_dir_all(&assets).unwrap();
        let sized = |name: &str, len: u64| {
            let file = std::fs::File::create(assets.join(name)).unwrap();
            file.set_len(len).unwrap();
        };
        sized("talk.MP4", MAX_PROJECT_BINARY_READ_BYTES + 1);
        sized("song.flac", 3);
        sized("paper.pdf", 4);
        sized("huge.webm", NOTE_FILE_MAX_BYTES + 1);
        sized("notes.md", 3);
        sized("photo.png", 3);
        sized("no-extension", 3);

        assert_eq!(
            read_note_file_sync("note-media", "assets/talk.MP4")
                .unwrap()
                .len() as u64,
            MAX_PROJECT_BINARY_READ_BYTES + 1
        );
        assert!(read_project_file_limited(
            "note-media",
            "assets/talk.MP4",
            MAX_PROJECT_BINARY_READ_BYTES
        )
        .unwrap_err()
        .contains("byte limit"));
        assert_eq!(
            read_note_file_sync("note-media", "assets/song.flac")
                .unwrap()
                .len(),
            3
        );
        assert_eq!(
            read_note_file_sync("note-media", "assets/paper.pdf")
                .unwrap()
                .len(),
            4
        );
        assert!(read_note_file_sync("note-media", "assets/huge.webm")
            .unwrap_err()
            .contains(&format!("{NOTE_FILE_MAX_BYTES}-byte limit")));
        for refused in ["assets/notes.md", "assets/photo.png", "assets/no-extension"] {
            assert!(
                read_note_file_sync("note-media", refused)
                    .unwrap_err()
                    .contains("audio, video and PDF"),
                "{refused}"
            );
        }
        for outside in ["../note-media/assets/song.flac", "/etc/hosts.mp3"] {
            assert!(
                read_note_file_sync("note-media", outside).is_err(),
                "{outside}"
            );
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn compile_ticket_queue_is_bounded_without_eviction() {
        let mut latest = std::collections::HashMap::new();
        for i in 0..MAX_QUEUED_PROJECTS {
            register_compile_ticket(&mut latest, &format!("project-{i}"), i as u64).unwrap();
        }
        assert!(register_compile_ticket(&mut latest, "overflow", 999).is_err());
        assert_eq!(latest.len(), MAX_QUEUED_PROJECTS);
        assert_eq!(latest.get("project-0"), Some(&0));

        register_compile_ticket(&mut latest, "project-0", 1000).unwrap();
        assert_eq!(latest.get("project-0"), Some(&1000));
    }

    #[test]
    fn compile_ticket_is_removed_only_by_its_latest_request() {
        let mut latest = std::collections::HashMap::from([("project".to_string(), 2)]);
        assert!(!take_latest_compile_ticket(&mut latest, "project", 1));
        assert_eq!(latest.get("project"), Some(&2));
        assert!(take_latest_compile_ticket(&mut latest, "project", 2));
        assert!(latest.is_empty());
    }

    #[test]
    fn stop_reaches_a_compile_still_waiting_for_its_turn() {
        let mut latest = std::collections::HashMap::new();
        register_compile_ticket(&mut latest, "project", 1).unwrap();
        assert!(!stopped_while_waiting(&latest, "project"));
        latest.clear();
        assert!(stopped_while_waiting(&latest, "project"));
        assert!(!take_latest_compile_ticket(&mut latest, "project", 1));
    }

    #[test]
    fn a_newer_request_is_not_a_stop() {
        let mut latest = std::collections::HashMap::new();
        register_compile_ticket(&mut latest, "project", 1).unwrap();
        register_compile_ticket(&mut latest, "project", 2).unwrap();
        assert!(!stopped_while_waiting(&latest, "project"));
        assert!(!take_latest_compile_ticket(&mut latest, "project", 1));
    }

    #[test]
    fn a_figure_compile_leaves_the_project_open_for_saves() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let project = crate::paths::create_project_dir("figure-lock").unwrap();
        std::fs::write(project.join("main.tex"), "\\documentclass{article}\n").unwrap();
        crate::project::write_meta(
            "figure-lock",
            &crate::project::ProjectMeta {
                name: "Figure".into(),
                main_doc: "main.tex".into(),
                engine: "latex".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let build = tauri::async_runtime::block_on(prepare_figure_build(
            "figure-lock",
            "\\documentclass{standalone}".into(),
        ))
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(&build.entry_path).unwrap(),
            "\\documentclass{standalone}"
        );
        let writer =
            crate::worktree_lock::ProjectWorktreeLock::try_exclusive("figure-lock").unwrap();
        assert!(writer.is_some());
        drop(writer);
        drop(build);
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[tokio::test]
    async fn stopping_with_nothing_running_reports_false() {
        assert!(!stop_running(&crate::state::CompileCancel::default(), None).await);
    }

    #[tokio::test]
    async fn a_stop_before_the_figure_process_starts_is_kept_for_it() {
        let cancel = crate::state::CompileCancel::default();
        let _scope = crate::document_engine::CompileCancelScope::new(Some(&cancel));
        assert!(!stop_running(&cancel, None).await);
        assert!(cancel.is_requested());
    }

    async fn queue(state: &AppState, tickets: &[(&str, u64)]) {
        let mut latest = state.latest_compile.lock().await;
        for (project_id, ticket) in tickets {
            register_compile_ticket(&mut latest, project_id, *ticket).unwrap();
        }
    }

    #[tokio::test]
    async fn a_stop_for_another_project_leaves_the_running_compile_alone() {
        let state = AppState::default();
        let _running = state.compile_cancel.claim("a");
        queue(&state, &[("a", 1), ("b", 2)]).await;

        assert!(!stop_project_compile(&state, Some("b")).await);

        assert!(!state.compile_cancel.is_requested());
        let latest = state.latest_compile.lock().await;
        assert_eq!(latest.get("a"), Some(&1));
        assert!(!latest.contains_key("b"));
    }

    #[tokio::test]
    async fn a_stop_for_the_running_project_reaches_its_compile_only() {
        let state = AppState::default();
        let _running = state.compile_cancel.claim("a");
        queue(&state, &[("b", 2)]).await;

        assert!(!stop_project_compile(&state, Some("a")).await);

        assert!(state.compile_cancel.is_requested());
        assert_eq!(state.latest_compile.lock().await.get("b"), Some(&2));
    }

    #[tokio::test]
    async fn a_stop_without_a_project_reaches_every_compile() {
        let state = AppState::default();
        let _running = state.compile_cancel.claim("a");
        queue(&state, &[("a", 1), ("b", 2)]).await;

        assert!(!stop_project_compile(&state, None).await);

        assert!(state.compile_cancel.is_requested());
        assert!(state.latest_compile.lock().await.is_empty());
    }

    #[test]
    fn a_compile_log_reaches_only_the_window_that_started_it() {
        use tauri::Listener;
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let heard = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        for label in ["main", "project-2"] {
            let window = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap();
            let heard = heard.clone();
            window.listen("compile:log", move |event| {
                heard
                    .lock()
                    .unwrap()
                    .push(format!("{label} {}", event.payload()));
            });
        }

        CompileLog::new(app.handle(), "compile:log", Some("project-2".into())).emit("mine");
        CompileLog::new(app.handle(), "compile:log", None).emit("all");

        let mut heard = heard.lock().unwrap().clone();
        heard.sort();
        assert_eq!(
            heard,
            ["main \"all\"", "project-2 \"all\"", "project-2 \"mine\""]
        );
    }

    #[test]
    fn the_figure_and_main_compiles_stop_separately() {
        let state = AppState::default();
        let _figure = crate::document_engine::CompileCancelScope::new(Some(&state.figure_cancel));
        assert_eq!(state.compile_cancel.request(), None);
        assert!(!state.figure_cancel.is_requested());
    }

    #[test]
    fn desktop_build_adapter_uses_the_core_workspace_contract() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("paper.typ"), "= Paper").unwrap();
        let checkpoints: oleafly_core::CheckpointPolicy =
            serde_json::from_value(serde_json::json!({
                "legacy_always_include": ["research/notes"]
            }))
            .unwrap();
        let mut meta = crate::project::ProjectMeta {
            name: "Paper".into(),
            main_doc: "paper.typ".into(),
            engine: "typst".into(),
            checkpoints,
            ..crate::project::ProjectMeta::default()
        };
        meta.set_typst_version_pin(Some("0.13.1".into()));
        let workspace = desktop_workspace(
            &crate::project_location::ProjectLocation::library_at(
                "paper",
                directory.path().to_path_buf(),
            ),
            &meta,
            &meta.main_doc,
        )
        .unwrap();
        let prepared = workspace.prepare_build().unwrap();
        assert_eq!(prepared.engine(), oleafly_core::Engine::Typst);
        assert_eq!(prepared.main_document(), "paper.typ");
        assert!(prepared.source_path().ends_with("paper.typ"));
        assert!(prepared.build_directory().ends_with(".oleafly/build"));
        assert_eq!(
            workspace.manifest().checkpoints.extra["legacy_always_include"],
            serde_json::json!(["research/notes"])
        );
        assert_eq!(workspace.manifest().typst_version_pin(), Some("0.13.1"));
        assert_eq!(workspace.manifest().typst, meta.typst);
    }

    #[tokio::test]
    async fn a_main_document_gone_from_the_folder_is_a_coded_error_naming_it() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("index.qmd"), "# Home").unwrap();
        std::fs::create_dir(directory.path().join("notes.qmd")).unwrap();
        let meta = crate::project::ProjectMeta {
            name: "Site".into(),
            main_doc: "main.qmd".into(),
            engine: "quarto".into(),
            ..crate::project::ProjectMeta::default()
        };
        let location = crate::project_location::ProjectLocation::library_at(
            "site",
            directory.path().to_path_buf(),
        );
        for gone in ["main.qmd", "notes.qmd"] {
            let workspace = desktop_workspace(&location, &meta, gone).unwrap();
            assert_eq!(
                require_main_document(&workspace, gone).await,
                Err(String::from(
                    AppError::new("compile.main_missing").param("file", gone)
                ))
            );
        }
        let workspace = desktop_workspace(&location, &meta, "index.qmd").unwrap();
        assert_eq!(require_main_document(&workspace, "index.qmd").await, Ok(()));
    }

    #[test]
    fn desktop_build_adapter_prepares_the_requested_tex_root() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(
            directory.path().join("thesis.tex"),
            "\\documentclass{report}",
        )
        .unwrap();
        let meta = crate::project::ProjectMeta {
            name: "Thesis".into(),
            main_doc: "main.tex".into(),
            engine: "xetex".into(),
            ..crate::project::ProjectMeta::default()
        };
        let workspace = desktop_workspace(
            &crate::project_location::ProjectLocation::library_at(
                "paper",
                directory.path().to_path_buf(),
            ),
            &meta,
            "thesis.tex",
        )
        .unwrap();
        let prepared = workspace.prepare_build().unwrap();
        assert_eq!(prepared.engine(), oleafly_core::Engine::Tectonic);
        assert_eq!(prepared.main_document(), "thesis.tex");
        assert!(prepared.source_path().ends_with("thesis.tex"));
    }

    #[test]
    fn desktop_build_adapter_builds_linked_folders_in_central_state() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("Bob's Thèse, v2");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let before = crate::linked_registry::folder_snapshot_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();
        let meta = crate::project::ProjectMeta {
            name: "Thesis".into(),
            main_doc: "main.tex".into(),
            engine: "xetex".into(),
            ..crate::project::ProjectMeta::default()
        };
        let workspace = desktop_workspace(&location, &meta, "main.tex").unwrap();
        let prepared = workspace.prepare_build().unwrap();
        assert_eq!(
            prepared.build_directory(),
            crate::paths::build_dir(&record.id).unwrap()
        );
        assert_eq!(prepared.project_root(), location.root);
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            before
        );
        assert!(!folder.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn linked_latexmk_figures_build_in_a_private_scratch_folder() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let linked = crate::project_location::locate(&record.id).unwrap();
        let library = crate::project_location::ProjectLocation::library_at(
            "paper",
            crate::paths::create_project_dir("paper").unwrap(),
        );
        let latexmk = crate::document_engine::engine_for("latexmk", "main.tex").unwrap();
        let tectonic = crate::document_engine::engine_for("xetex", "main.tex").unwrap();
        assert!(figure_scratch(&library, latexmk).unwrap().is_none());
        assert!(figure_scratch(&linked, tectonic).unwrap().is_none());
        let scratch = figure_scratch(&linked, latexmk).unwrap().unwrap();
        let path = scratch.path().to_path_buf();
        assert!(path.is_absolute());
        assert!(path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("oleafly-figure-"));
        assert!(!path.starts_with(&linked.root));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        drop(scratch);
        assert!(!path.exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn figure_outputs_from_a_scratch_folder_replace_the_previous_figure() {
        let scratch = tempfile::tempdir().unwrap();
        let figures = tempfile::tempdir().unwrap();
        std::fs::write(scratch.path().join("_figure.pdf"), b"%PDF new").unwrap();
        std::fs::write(scratch.path().join("_figure.log"), b"log").unwrap();
        std::fs::write(figures.path().join("_figure.pdf"), b"%PDF old").unwrap();
        std::fs::write(figures.path().join("_figure.synctex.gz"), b"stale").unwrap();
        publish_figure_outputs(scratch.path(), figures.path()).unwrap();
        assert_eq!(
            std::fs::read(figures.path().join("_figure.pdf")).unwrap(),
            b"%PDF new"
        );
        assert_eq!(
            std::fs::read(figures.path().join("_figure.log")).unwrap(),
            b"log"
        );
        assert!(!figures.path().join("_figure.synctex.gz").exists());
    }

    #[test]
    fn reveal_capability_matches_only_the_exact_export() {
        let exported = std::path::PathBuf::from("/outside/oleafly/export.pdf");
        let allow = std::collections::VecDeque::from([exported.clone()]);
        assert!(assert_revealable(&exported, &allow).is_ok());
        assert!(assert_revealable(exported.parent().unwrap(), &allow).is_err());
        assert!(assert_revealable(&exported.join("child"), &allow).is_err());
    }

    #[test]
    fn reading_outputs_of_an_uncompiled_project_creates_no_build_directories() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let project = crate::paths::create_project_dir("uncompiled").unwrap();

        let pdf = tauri::async_runtime::block_on(read_compiled_pdf("uncompiled".into(), None));
        let figure = tauri::async_runtime::block_on(read_isolated_pdf("uncompiled".into()));

        assert!(matches!(pdf, Err(error) if error.contains("no compiled PDF")));
        assert!(matches!(figure, Err(error) if error.contains("no figure PDF")));
        assert!(!project.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_pdf_is_read_only_while_it_is_still_the_build_that_was_asked_for() {
        let directory = tempfile::tempdir().unwrap();
        let pdf = directory.path().join("main.pdf");
        std::fs::write(&pdf, b"%PDF-1.7 first").unwrap();
        let first = crate::document_engine::fingerprint_compile_output(b"%PDF-1.7 first");

        assert_eq!(read_expected_pdf(&pdf, None).unwrap(), b"%PDF-1.7 first");
        assert_eq!(
            read_expected_pdf(&pdf, Some(&first)).unwrap(),
            b"%PDF-1.7 first"
        );

        std::fs::write(&pdf, b"%PDF-1.7 second").unwrap();
        let refused = read_expected_pdf(&pdf, Some(&first)).unwrap_err();
        assert!(refused.starts_with(CHANGED_COMPILED_PDF), "{refused}");
        assert!(!refused.starts_with("no compiled PDF"));

        let missing = read_expected_pdf(&directory.path().join("gone.pdf"), Some(&first));
        assert!(matches!(missing, Err(error) if error.starts_with("no compiled PDF")));
    }

    #[test]
    fn build_artifacts_come_from_the_linked_projects_central_build_folder() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (linked, folder) = fixture.link("thesis");
        std::fs::create_dir_all(folder.join(".oleafly").join("build")).unwrap();
        std::fs::write(
            folder
                .join(".oleafly")
                .join("build")
                .join("_oleafly_entry.aux"),
            b"\\newlabel{cli}{{9}{9}}\n",
        )
        .unwrap();
        let before = crate::linked_registry::folder_snapshot_for_test(&folder);
        assert_eq!(
            read_build_artifact_blocking(&linked, "_oleafly_entry.aux").unwrap(),
            None
        );
        let central = crate::paths::build_dir(&linked).unwrap();
        std::fs::create_dir(central.join("chapters")).unwrap();
        std::fs::write(
            central.join("_oleafly_entry.aux"),
            b"\\newlabel{a}{{1}{1}}\n\\@input{chapters/ch1.aux}\n",
        )
        .unwrap();
        std::fs::write(
            central.join("chapters").join("ch1.aux"),
            b"\\newlabel{b}{{2}{2}}\n",
        )
        .unwrap();

        assert_eq!(
            read_build_artifact_blocking(&linked, "_oleafly_entry.aux")
                .unwrap()
                .as_deref(),
            Some("\\newlabel{a}{{1}{1}}\n\\@input{chapters/ch1.aux}\n")
        );
        assert_eq!(
            read_build_artifact_blocking(&linked, "chapters/ch1.aux")
                .unwrap()
                .as_deref(),
            Some("\\newlabel{b}{{2}{2}}\n")
        );
        assert_eq!(
            read_build_artifact_blocking(&linked, "chapters/missing.aux").unwrap(),
            None
        );
        assert_eq!(
            tauri::async_runtime::block_on(read_build_artifact(
                linked.clone(),
                "chapters/ch1.aux".into()
            ))
            .unwrap()
            .as_deref(),
            Some("\\newlabel{b}{{2}{2}}\n")
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            before
        );
    }

    #[test]
    fn library_build_artifacts_stay_in_the_project_and_a_read_creates_nothing() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let root = crate::paths::create_project_dir("paper").unwrap();

        assert_eq!(
            read_build_artifact_blocking("paper", "_oleafly_entry.aux").unwrap(),
            None
        );
        assert!(!root.join(".oleafly").exists());

        let build = crate::paths::build_dir("paper").unwrap();
        assert_eq!(build, root.join(".oleafly").join("build"));
        std::fs::write(build.join("_oleafly_entry.aux"), b"\\newlabel{a}{{1}{1}}\n").unwrap();
        std::fs::create_dir(build.join("folder.aux")).unwrap();
        assert_eq!(
            read_build_artifact_blocking("paper", "_oleafly_entry.aux")
                .unwrap()
                .as_deref(),
            Some("\\newlabel{a}{{1}{1}}\n")
        );
        assert_eq!(
            read_build_artifact_blocking("paper", "folder.aux").unwrap(),
            None
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn build_artifact_reads_refuse_other_files_and_escapes() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let root = crate::paths::create_project_dir("paper").unwrap();
        std::fs::write(root.join("secret.aux"), b"outside").unwrap();
        let build = crate::paths::build_dir("paper").unwrap();
        std::fs::write(build.join("_oleafly_entry.log"), b"log").unwrap();
        std::fs::write(build.join("_oleafly_entry.synctex.gz"), b"sync").unwrap();
        std::fs::write(build.join("fingerprint.json"), b"{}").unwrap();
        std::fs::write(build.join("inside.aux"), b"inside").unwrap();
        for name in [
            "",
            ".aux",
            "aux",
            "_oleafly_entry.log",
            "_oleafly_entry.synctex.gz",
            "fingerprint.json",
            "_oleafly_entry.pdf",
            "../../project.json",
            "../../secret.aux",
            "../build/inside.aux",
            "/etc/hosts.aux",
            "chapters\\ch1.aux",
        ] {
            assert!(
                read_build_artifact_blocking("paper", name).is_err(),
                "{name:?}"
            );
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("secret.aux"), build.join("escape.aux")).unwrap();
            std::os::unix::fs::symlink(build.join("inside.aux"), build.join("alias.aux")).unwrap();
            std::os::unix::fs::symlink(&root, build.join("outside")).unwrap();
            for name in ["escape.aux", "alias.aux", "outside/secret.aux"] {
                assert!(
                    read_build_artifact_blocking("paper", name).is_err(),
                    "{name:?}"
                );
            }
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn build_artifact_reads_are_lossy_and_capped() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        crate::paths::create_project_dir("paper").unwrap();
        let build = crate::paths::build_dir("paper").unwrap();
        std::fs::write(build.join("latin.aux"), b"\\newlabel{caf\xe9}{{1}{1}}\n").unwrap();
        let mut large = b"\\newlabel{early}{{1}{1}}\n".to_vec();
        large.resize(MAX_BUILD_ARTIFACT_BYTES as usize + 64, b'%');
        std::fs::write(build.join("large.aux"), &large).unwrap();

        let latin = read_build_artifact_blocking("paper", "latin.aux")
            .unwrap()
            .unwrap();
        assert_eq!(
            latin.replace(char::REPLACEMENT_CHARACTER, "?"),
            "\\newlabel{caf?}{{1}{1}}\n"
        );
        let capped = read_build_artifact_blocking("paper", "large.aux")
            .unwrap()
            .unwrap();
        assert_eq!(capped.len() as u64, MAX_BUILD_ARTIFACT_BYTES);
        assert!(capped.starts_with("\\newlabel{early}"));
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn an_untrusted_linked_folder_compiles_with_the_bundled_engine_until_trusted() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (linked, folder) = fixture.link("thesis");
        std::fs::write(
            folder.join("main.tex"),
            "% !TeX program = lualatex\n\\documentclass{article}\n",
        )
        .unwrap();
        std::fs::write(
            folder.join("project.json"),
            br#"{"main_doc":"main.tex","engine":"latexmk","tex_flavor":"lualatex"}"#,
        )
        .unwrap();
        let before = crate::linked_registry::folder_snapshot_for_test(&folder);

        let meta = crate::project::read_compile_meta(&linked, "main.tex").unwrap();
        assert_eq!(
            (
                meta.engine.as_str(),
                meta.tex_flavor.as_deref(),
                meta.allow_shell_escape
            ),
            ("xetex", None, false)
        );
        assert_eq!(
            project_engine_sync(linked.clone(), None).unwrap().id,
            "latex"
        );
        let location = crate::project_location::locate(&linked).unwrap();
        let prepared = desktop_workspace(&location, &meta, "main.tex")
            .unwrap()
            .prepare_build()
            .unwrap();
        assert_eq!(prepared.engine().manifest_name(), "xetex");
        assert_eq!(
            prepared.build_directory(),
            crate::paths::build_dir(&linked).unwrap()
        );
        assert!(!prepared.build_directory().starts_with(&folder));
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            before
        );

        fixture.trust(&linked, crate::trust::TrustScope::Folder);
        let trusted = crate::project::read_compile_meta(&linked, "main.tex").unwrap();
        assert_eq!(
            (trusted.engine.as_str(), trusted.tex_flavor.as_deref()),
            ("latexmk", Some("lualatex"))
        );
        assert_eq!(
            project_engine_sync(linked.clone(), None).unwrap().id,
            "latexmk"
        );
    }

    #[test]
    fn untrusted_linked_folders_only_reach_tectonic_typst_or_pandoc() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        for (name, main, source, engine) in [
            ("tex", "main.tex", "\\documentclass{article}\n", "latex"),
            ("typst", "main.typ", "= Title\n", "typst"),
            ("markdown", "notes.md", "# Notes\n", "markdown"),
        ] {
            let (linked, folder) = fixture.link(name);
            std::fs::write(folder.join(main), source).unwrap();
            std::fs::write(
                folder.join("project.json"),
                format!(r#"{{"main_doc":"{main}","engine":"latexmk","tex_flavor":"lualatex"}}"#),
            )
            .unwrap();
            let descriptor = project_engine_sync(linked.clone(), None).unwrap();
            assert_eq!(
                (
                    descriptor.id.as_str(),
                    descriptor.tex_flavor,
                    descriptor.allow_shell_escape
                ),
                (engine, None, false),
                "{main}"
            );
            let meta = crate::project::read_compile_meta(&linked, main).unwrap();
            let compiler = crate::document_engine::engine_for(&meta.engine, main).unwrap();
            assert_eq!(
                (compiler.id().as_str(), meta.tex_flavor.as_deref()),
                (engine, None),
                "{main}"
            );
        }
    }
}
