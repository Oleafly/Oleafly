use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::time::UNIX_EPOCH;

use oleafly_core::content::ContentHash;
use oleafly_core::pdf_sync::{free_name, numbered_name, target_extension, title_stem, PdfSync};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Emitter as _;

use crate::project::ProjectMeta;
use crate::project_availability::ProjectLocationInfo;
use crate::project_location::{ProjectLocation, MANIFEST_FILE};

const STATE_FILE: &str = "pdf-sync.json";
const WRITTEN_EVENT: &str = "pdf-sync:written";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum SyncedOutput {
    Pdf,
    Page,
}

impl SyncedOutput {
    fn extension(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Page => "html",
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct CompiledPdf {
    pub(crate) output_id: String,
    pub(crate) sources: Option<String>,
    pub(crate) kind: SyncedOutput,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct CompilePlan {
    sources: Option<String>,
}

impl CompilePlan {
    pub(crate) fn compiled(
        self,
        has_pdf: bool,
        output_id: Option<&str>,
        page: Option<&str>,
    ) -> Option<CompiledPdf> {
        if has_pdf {
            return Some(CompiledPdf {
                output_id: output_id?.to_owned(),
                sources: self.sources,
                kind: SyncedOutput::Pdf,
            });
        }
        Some(CompiledPdf {
            output_id: page_fingerprint(Path::new(page?))?,
            sources: self.sources,
            kind: SyncedOutput::Page,
        })
    }
}

fn page_fingerprint(page: &Path) -> Option<String> {
    std::fs::read(page)
        .ok()
        .map(|bytes| crate::document_engine::fingerprint_compile_output(&bytes))
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
struct SavedPdf {
    path: String,
    hash: String,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
struct DeviceState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sources: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    failed: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    saved: Option<SavedPdf>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    written: Vec<SavedPdf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    restored: Option<String>,
}

const WRITTEN_KEPT: usize = 4;

impl DeviceState {
    fn note_written(&mut self, path: &str, bytes: &[u8]) {
        self.written.retain(|copy| copy.path != path);
        self.written.push(SavedPdf {
            path: path.to_owned(),
            hash: ContentHash::digest(bytes).to_string(),
        });
        let extra = self.written.len().saturating_sub(WRITTEN_KEPT);
        self.written.drain(..extra);
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSyncStatus {
    enabled: bool,
    path: Option<String>,
    failed: Option<String>,
    local_only: bool,
}

/// The preview has no Sync toggle for a figure or a note, so nothing may turn
/// sync on there: nobody could turn it off again.
fn offers_sync(kind: &str, main_document: &str) -> bool {
    !matches!(kind, "image" | "diagram" | crate::project::NOTE_KIND)
        && main_document != crate::project::NOTE_FILE
}

/// The setting a document project starts with. The default ships off because a
/// synced PDF costs space: every checkpoint keeps a copy, and cloud sync
/// uploads it.
pub(crate) fn new_project_default() -> Option<PdfSync> {
    crate::config::pdf_sync_by_default().then(|| PdfSync {
        enabled: true,
        ..PdfSync::default()
    })
}

/// Gives a project that is new to this library the default, unless it came
/// with a choice of its own, on or off.
pub(crate) fn adopt_default(meta: &mut ProjectMeta) {
    if meta.pdf_sync.is_none() && offers_sync(&meta.kind, &meta.main_doc) {
        meta.pdf_sync = new_project_default();
    }
}

fn wants_sync(meta: &ProjectMeta, main_document: &str) -> bool {
    meta.main_doc == main_document && meta.pdf_sync.as_ref().is_some_and(|sync| sync.enabled)
}

/// Everything the project's settings say apart from the sync itself. The first
/// save notes the name of its PDF there, and that is no reason to build the
/// next one.
fn settings_key(meta: &ProjectMeta) -> Option<String> {
    let settings = ProjectMeta {
        pdf_sync: None,
        ..meta.clone()
    };
    let fields: BTreeMap<String, serde_json::Value> =
        serde_json::from_value(serde_json::to_value(settings).ok()?).ok()?;
    serde_json::to_string(&fields).ok()
}

fn list_folder(
    folder: &Path,
    relative: &str,
    files: &mut BTreeMap<String, String>,
) -> std::io::Result<()> {
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if oleafly_core::exclude::is_capture_excluded_component(&name) {
            continue;
        }
        let child = if relative.is_empty() {
            name.into_owned()
        } else {
            format!("{relative}/{name}")
        };
        if entry.file_type()?.is_dir() {
            list_folder(&entry.path(), &child, files)?;
            continue;
        }
        let metadata = entry.metadata()?;
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |elapsed| elapsed.as_nanos());
        files.insert(child, format!("{}\0{modified}", metadata.len()));
    }
    Ok(())
}

fn project_files(root: &Path) -> Option<BTreeMap<String, String>> {
    let mut files = BTreeMap::new();
    list_folder(root, "", &mut files).ok()?;
    Some(files)
}

fn source_stamp(files: &BTreeMap<String, String>, skipped: &[&str], settings: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(settings.as_bytes());
    for (name, details) in files {
        if skipped.contains(&name.as_str()) {
            continue;
        }
        hasher.update([0]);
        hasher.update(name.as_bytes());
        hasher.update([0]);
        hasher.update(details.as_bytes());
    }
    format!("{:x}", hasher.finalize())
}

/// `settings_key` covers the project's own `project.json`. In a folder that has
/// one of its own, the file is a source like any other.
fn stamp_for(project_id: &str, meta: &ProjectMeta, root: &Path) -> Option<String> {
    let files = project_files(root)?;
    let managed = crate::project_manifest::project_root_file_is_managed(project_id, MANIFEST_FILE)
        .unwrap_or(false)
        .then_some(MANIFEST_FILE);
    // A first save notes the PDF's name before it writes the file, so reading
    // the name after listing the folder always recognizes a PDF in the list.
    let sync = crate::project::read_meta(project_id).ok()?.pdf_sync;
    let target = sync.as_ref().and_then(PdfSync::target);
    let skipped: Vec<&str> = managed.into_iter().chain(target).collect();
    Some(source_stamp(&files, &skipped, &settings_key(meta)?))
}

pub(crate) async fn plan_compile(
    project_id: &str,
    meta: &ProjectMeta,
    main_document: &str,
    fast: bool,
    project_dir: &Path,
) -> Option<CompilePlan> {
    if fast || !wants_sync(meta, main_document) {
        return None;
    }
    let project_id = project_id.to_owned();
    let meta = meta.clone();
    let root = project_dir.to_path_buf();
    let sources =
        tauri::async_runtime::spawn_blocking(move || stamp_for(&project_id, &meta, &root))
            .await
            .ok()
            .flatten();
    Some(CompilePlan { sources })
}

pub(crate) async fn plan_live_compile(
    project_id: &str,
    main_document: &str,
) -> Option<CompilePlan> {
    let project_id = project_id.to_owned();
    let main_document = main_document.to_owned();
    let wanted = tauri::async_runtime::spawn_blocking(move || {
        crate::project::read_meta(&project_id).is_ok_and(|meta| wants_sync(&meta, &main_document))
    })
    .await
    .unwrap_or(false);
    wanted.then_some(CompilePlan { sources: None })
}

fn read_state(location: &ProjectLocation) -> DeviceState {
    std::fs::read(location.private_state_dir().join(STATE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_state(location: &ProjectLocation, state: &DeviceState) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
    crate::sandbox::atomic_write(
        &crate::paths::private_state_file(location, STATE_FILE)?,
        &bytes,
    )
}

fn names_in(root: &Path) -> HashSet<String> {
    std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| oleafly_core::portable::fold(&entry.file_name().to_string_lossy()))
        .collect()
}

fn own_copy_is_unchanged(device: &DeviceState, root: &Path, name: &str, shared: bool) -> bool {
    device
        .saved
        .iter()
        .filter(|_| !shared)
        .chain(&device.written)
        .filter(|copy| copy.path == name)
        .any(|copy| {
            ContentHash::digest_file(root.join(name))
                .is_ok_and(|hash| hash.to_string() == copy.hash)
        })
}

fn current_target<'a>(sync: &'a PdfSync, title: &str, kind: SyncedOutput) -> Option<&'a str> {
    sync.target().filter(|path| {
        sync.stem == title_stem(title) && target_extension(path) == Some(kind.extension())
    })
}

fn new_target(
    title: &str,
    root: &Path,
    device: &DeviceState,
    shared: bool,
    kind: SyncedOutput,
) -> (String, String) {
    let stem = title_stem(title);
    let first = numbered_name(&stem, 1, kind.extension());
    let path = if own_copy_is_unchanged(device, root, &first, shared) {
        first
    } else {
        let taken = names_in(root);
        free_name(&stem, kind.extension(), |name| {
            taken.contains(&oleafly_core::portable::fold(name))
        })
    };
    (stem, path)
}

fn claim_target(
    project_id: &str,
    meta: &ProjectMeta,
    root: &Path,
    device: &DeviceState,
    shared: bool,
    kind: SyncedOutput,
) -> Result<String, String> {
    let sync = meta.pdf_sync.clone().unwrap_or_default();
    if let Some(path) = current_target(&sync, &meta.name, kind) {
        return Ok(path.to_owned());
    }
    let (stem, path) = new_target(&meta.name, root, device, shared, kind);
    let claimed = path.clone();
    crate::project::update_pdf_sync(project_id, move |sync| {
        sync.stem = stem;
        sync.path = claimed;
    })?;
    Ok(path)
}

fn compiled_output_file(
    project_id: &str,
    meta: &ProjectMeta,
    main_document: &str,
    kind: SyncedOutput,
) -> Result<Option<std::path::PathBuf>, String> {
    match kind {
        SyncedOutput::Pdf => crate::document_engine::existing_compiled_pdf_path(
            project_id,
            &meta.engine,
            main_document,
        ),
        SyncedOutput::Page => Ok(crate::notebook_toolchain::compiled_page(
            project_id,
            main_document,
        )),
    }
}

fn compiled_bytes(
    project_id: &str,
    meta: &ProjectMeta,
    main_document: &str,
    compiled: &CompiledPdf,
) -> Result<Option<Vec<u8>>, String> {
    let Some(output) = compiled_output_file(project_id, meta, main_document, compiled.kind)? else {
        return Ok(None);
    };
    match crate::compiled_output::read(&output) {
        Ok((bytes, output_id)) => Ok((output_id == compiled.output_id).then_some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("could not read the compiled output: {error}")),
    }
}

fn nothing_changed(
    meta: &ProjectMeta,
    root: &Path,
    device: &DeviceState,
    compiled: &CompiledPdf,
) -> bool {
    compiled.sources.is_some()
        && compiled.sources == device.sources
        && device.failed.is_none()
        && meta
            .pdf_sync
            .as_ref()
            .and_then(|sync| current_target(sync, &meta.name, compiled.kind))
            .is_some_and(|path| root.join(path).is_file())
}

#[derive(Debug, Eq, PartialEq)]
enum Synced {
    Written(String),
    Unchanged,
    /// A newer compile has already put its own output in place.
    Replaced,
}

pub(crate) fn sync_compiled(
    project_id: &str,
    main_document: &str,
    compiled: &CompiledPdf,
) -> Result<Option<String>, String> {
    match sync_output(project_id, main_document, compiled)? {
        Synced::Written(path) => Ok(Some(path)),
        Synced::Unchanged | Synced::Replaced => Ok(None),
    }
}

fn sync_output(
    project_id: &str,
    main_document: &str,
    compiled: &CompiledPdf,
) -> Result<Synced, String> {
    let meta = crate::project::read_meta(project_id)?;
    if !wants_sync(&meta, main_document) {
        return Ok(Synced::Unchanged);
    }
    let location = crate::project_location::locate(project_id)?;
    let mut device = read_state(&location);
    if nothing_changed(&meta, &location.root, &device, compiled) {
        return Ok(Synced::Unchanged);
    }
    let Some(bytes) = compiled_bytes(project_id, &meta, main_document, compiled)? else {
        return Ok(Synced::Replaced);
    };
    let shared = crate::collab::registry::is_shared(project_id);
    let target = claim_target(
        project_id,
        &meta,
        &location.root,
        &device,
        shared,
        compiled.kind,
    )?;
    if shared && !crate::collab::disk::ShareRules::load(&location.root).leaves_out(&target, false) {
        return Ok(Synced::Unchanged);
    }
    match crate::project::write_synced_pdf(project_id, &target, &bytes) {
        Ok(written) => {
            device.sources = compiled.sources.clone();
            device.failed = None;
            device.note_written(&target, &bytes);
            write_state(&location, &device)?;
            Ok(if written {
                Synced::Written(target)
            } else {
                Synced::Unchanged
            })
        }
        Err(error) => {
            device.failed = Some(target);
            write_state(&location, &device)?;
            Err(error)
        }
    }
}

fn notify_written<R: tauri::Runtime>(app: &tauri::AppHandle<R>, project_id: &str, path: &str) {
    let _ = app.emit(
        WRITTEN_EVENT,
        serde_json::json!({ "projectId": project_id, "path": path }),
    );
}

fn report<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    project_id: &str,
    outcome: Result<Option<String>, String>,
) {
    match outcome {
        Ok(Some(path)) => notify_written(app, project_id, &path),
        Ok(None) => {}
        Err(error) => {
            let _ = crate::project::append_app_log(format!(
                "Could not update the synced PDF for project {project_id}: {error}"
            ));
        }
    }
}

/// Returns whether a newer compile has already replaced this one's output.
pub(crate) async fn sync_in_background<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    project_id: &str,
    main_document: &str,
    compiled: CompiledPdf,
) -> bool {
    let id = project_id.to_owned();
    let main_document = main_document.to_owned();
    let outcome =
        tauri::async_runtime::spawn_blocking(move || sync_output(&id, &main_document, &compiled))
            .await
            .unwrap_or_else(|error| Err(error.to_string()));
    let replaced = outcome == Ok(Synced::Replaced);
    report(
        app,
        project_id,
        outcome.map(|synced| match synced {
            Synced::Written(path) => Some(path),
            Synced::Unchanged | Synced::Replaced => None,
        }),
    );
    replaced
}

fn status(project_id: &str) -> Result<PdfSyncStatus, String> {
    let meta = crate::project::read_meta(project_id)?;
    let location = crate::project_location::locate(project_id)?;
    let sync = meta.pdf_sync.unwrap_or_default();
    Ok(PdfSyncStatus {
        path: sync.target().map(str::to_owned),
        failed: read_state(&location).failed.filter(|_| sync.enabled),
        enabled: sync.enabled,
        local_only: crate::collab::registry::is_shared(project_id),
    })
}

fn shown_output(
    project_id: &str,
    meta: &ProjectMeta,
    output_id: Option<String>,
    page: bool,
) -> Option<(String, SyncedOutput)> {
    if !page {
        return output_id.map(|output_id| (output_id, SyncedOutput::Pdf));
    }
    let page = crate::notebook_toolchain::compiled_page(project_id, &meta.main_doc)?;
    Some((page_fingerprint(&page)?, SyncedOutput::Page))
}

fn set_enabled(
    project_id: &str,
    enabled: bool,
    output_id: Option<String>,
    page: bool,
) -> Result<Result<Option<String>, String>, String> {
    let meta = crate::project::update_pdf_sync(project_id, |sync| sync.enabled = enabled)?;
    let Some((output_id, kind)) =
        shown_output(project_id, &meta, output_id, page).filter(|_| enabled)
    else {
        return Ok(Ok(None));
    };
    // The preview may be older than the text, so the next compile always saves.
    let compiled = CompiledPdf {
        output_id,
        sources: None,
        kind,
    };
    Ok(sync_compiled(project_id, &meta.main_doc, &compiled))
}

/// Remembers the checkpoint a restore put back, for `rebuilt_since_restore`.
pub(crate) fn note_restored(
    project_id: &str,
    checkpoint: &oleafly_history::SnapshotRoot,
) -> Result<(), String> {
    let meta = crate::project::read_meta(project_id)?;
    if meta
        .pdf_sync
        .as_ref()
        .and_then(PdfSync::active_target)
        .is_none()
    {
        return Ok(());
    }
    let location = crate::project_location::locate(project_id)?;
    let mut device = read_state(&location);
    device.restored = Some(checkpoint.to_string());
    write_state(&location, &device)
}

/// The synced file, while the project still stands at the checkpoint it was
/// restored to. Compiling that version again writes a PDF that differs from the
/// restored one only in when it was made, so on its own it is no new version.
pub(crate) fn rebuilt_since_restore(
    project_id: &str,
    current: &oleafly_history::SnapshotRoot,
) -> Option<String> {
    let location = crate::project_location::locate(project_id).ok()?;
    if read_state(&location).restored? != current.to_string() {
        return None;
    }
    let sync = crate::project::read_meta(project_id).ok()?.pdf_sync?;
    sync.active_target().map(str::to_owned)
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncingProjects {
    total: usize,
    enabled: usize,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedToProjects {
    total: usize,
    enabled: usize,
    failed: Vec<String>,
}

struct SyncedProject {
    id: String,
    name: String,
    enabled: bool,
}

/// Every project in the Library whose preview has the Sync toggle. A file
/// opened on its own isn't a project. One waiting for a checkpoint restore, or
/// whose folder was moved or is on a drive that isn't connected, can't be
/// changed until it opens again.
fn projects_with_sync() -> Result<Vec<SyncedProject>, String> {
    let listed = crate::project::list_projects_blocking()?;
    Ok(listed
        .into_iter()
        .filter(|project| {
            !project.recovery_pending
                && !project.loose_file
                && offers_sync(&project.kind, &project.main_doc)
                && folder_is_there(project)
        })
        .map(|project| SyncedProject {
            enabled: crate::project::read_meta(&project.id)
                .is_ok_and(|meta| meta.pdf_sync.is_some_and(|sync| sync.enabled)),
            id: project.id,
            name: project.name,
        })
        .collect())
}

fn folder_is_there(project: &crate::project::ProjectInfo) -> bool {
    match project.location {
        ProjectLocationInfo::Library => true,
        ProjectLocationInfo::Linked { .. } => crate::project_location::locate(&project.id).is_ok(),
    }
}

fn syncing_projects() -> Result<SyncingProjects, String> {
    let projects = projects_with_sync()?;
    Ok(SyncingProjects {
        total: projects.len(),
        enabled: projects.iter().filter(|project| project.enabled).count(),
    })
}

fn apply_to_projects(enabled: bool) -> Result<AppliedToProjects, String> {
    let mut projects = projects_with_sync()?;
    let mut failed = Vec::new();
    for project in &mut projects {
        if project.enabled == enabled {
            continue;
        }
        match switch_quietly(&project.id, enabled) {
            Ok(()) => project.enabled = enabled,
            Err(error) => {
                let _ = crate::project::append_app_log(format!(
                    "Could not change PDF sync for project {}: {error}",
                    project.id
                ));
                failed.push(project.name.clone());
            }
        }
    }
    Ok(AppliedToProjects {
        total: projects.len(),
        enabled: projects.iter().filter(|project| project.enabled).count(),
        failed,
    })
}

/// The Library sorts by the time a project folder last changed, and saving
/// `project.json` counts as a change. Putting the time back keeps the order
/// people know when one click changes every project.
fn switch_quietly(project_id: &str, enabled: bool) -> Result<(), String> {
    let location = crate::project_location::locate(project_id)?;
    let folder = (location.kind == crate::project_location::ProjectKind::Library)
        .then_some(location.root.as_path());
    let changed_at = folder.and_then(|root| std::fs::metadata(root).ok()?.modified().ok());
    crate::project::update_pdf_sync(project_id, |sync| sync.enabled = enabled)?;
    if let (Some(root), Some(changed_at)) = (folder, changed_at) {
        let _ = set_folder_time(root, changed_at);
    }
    Ok(())
}

#[cfg(windows)]
fn set_folder_time(folder: &Path, time: std::time::SystemTime) -> std::io::Result<()> {
    use std::os::windows::fs::OpenOptionsExt as _;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_WRITE_ATTRIBUTES,
    };
    std::fs::OpenOptions::new()
        .access_mode(FILE_WRITE_ATTRIBUTES)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(folder)?
        .set_modified(time)
}

#[cfg(not(windows))]
fn set_folder_time(folder: &Path, time: std::time::SystemTime) -> std::io::Result<()> {
    std::fs::File::open(folder)?.set_modified(time)
}

fn note_saved(project_id: &str, path: &str) -> Result<(), String> {
    let location = crate::project_location::locate(project_id)?;
    let hash = ContentHash::digest_file(crate::sandbox::resolve(project_id, path)?)
        .map_err(|error| format!("could not read {path}: {error}"))?;
    let mut device = read_state(&location);
    device.saved = Some(SavedPdf {
        path: path.to_owned(),
        hash: hash.to_string(),
    });
    write_state(&location, &device)
}

#[tauri::command]
pub async fn pdf_sync_status(project_id: String) -> Result<PdfSyncStatus, String> {
    tauri::async_runtime::spawn_blocking(move || status(&project_id))
        .await
        .map_err(|error| format!("PDF sync status task failed: {error}"))?
}

#[tauri::command]
pub async fn pdf_sync_set(
    app: tauri::AppHandle,
    project_id: String,
    enabled: bool,
    output_id: Option<String>,
    page: Option<bool>,
) -> Result<PdfSyncStatus, String> {
    let id = project_id.clone();
    let page = page.unwrap_or(false);
    let outcome =
        tauri::async_runtime::spawn_blocking(move || set_enabled(&id, enabled, output_id, page))
            .await
            .map_err(|error| format!("PDF sync task failed: {error}"))??;
    report(&app, &project_id, outcome);
    crate::app_usage::setting_toggle("doc.pdf_sync", Some("doc.pdf_sync"), enabled);
    tauri::async_runtime::spawn_blocking(move || status(&project_id))
        .await
        .map_err(|error| format!("PDF sync status task failed: {error}"))?
}

#[tauri::command]
pub async fn pdf_sync_set_default(enabled: bool) -> Result<(), String> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::config::set_pdf_sync_by_default(enabled)
    })
    .await
    .map_err(|error| format!("PDF sync default task failed: {error}"))?;
    if result.is_ok() {
        crate::app_usage::setting_toggle(
            "cfg.pdf_sync_default",
            Some("cfg.pdf_sync_default"),
            enabled,
        );
    }
    result
}

#[tauri::command]
pub async fn pdf_sync_projects() -> Result<SyncingProjects, String> {
    tauri::async_runtime::spawn_blocking(syncing_projects)
        .await
        .map_err(|error| format!("PDF sync overview task failed: {error}"))?
}

#[tauri::command]
pub async fn pdf_sync_apply_to_projects(enabled: bool) -> Result<AppliedToProjects, String> {
    tauri::async_runtime::spawn_blocking(move || apply_to_projects(enabled))
        .await
        .map_err(|error| format!("PDF sync task failed: {error}"))?
}

#[tauri::command]
pub async fn pdf_sync_note_saved(project_id: String, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || note_saved(&project_id, &path))
        .await
        .map_err(|error| format!("PDF sync task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn meta(name: &str, sync: Option<PdfSync>) -> ProjectMeta {
        ProjectMeta {
            name: name.to_owned(),
            main_doc: "main.tex".to_owned(),
            engine: "tectonic".to_owned(),
            pdf_sync: sync,
            ..ProjectMeta::default()
        }
    }

    fn synced(stem: &str, path: &str) -> PdfSync {
        PdfSync {
            enabled: true,
            stem: stem.to_owned(),
            path: path.to_owned(),
        }
    }

    fn compiled(sources: Option<&str>) -> CompiledPdf {
        CompiledPdf {
            output_id: "pdf-v1:1:aa".to_owned(),
            sources: sources.map(str::to_owned),
            kind: SyncedOutput::Pdf,
        }
    }

    fn device(sources: Option<&str>) -> DeviceState {
        DeviceState {
            sources: sources.map(str::to_owned),
            ..DeviceState::default()
        }
    }

    #[test]
    fn only_the_project_main_document_syncs_and_only_when_on() {
        let on = meta("Thesis", Some(synced("Thesis", "Thesis.pdf")));
        assert!(wants_sync(&on, "main.tex"));
        assert!(!wants_sync(&on, "supplement.tex"));
        assert!(!wants_sync(&meta("Thesis", None), "main.tex"));
        let off = meta(
            "Thesis",
            Some(PdfSync {
                enabled: false,
                ..synced("Thesis", "Thesis.pdf")
            }),
        );
        assert!(!wants_sync(&off, "main.tex"));
    }

    #[test]
    fn the_stamp_follows_sources_and_ignores_the_synced_pdf() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        std::fs::write(root.join("main.tex"), "one").unwrap();
        std::fs::write(root.join("Thesis.pdf"), "pdf").unwrap();
        std::fs::create_dir(root.join(".oleafly")).unwrap();
        std::fs::write(root.join(".oleafly/state"), "a").unwrap();
        let stamp =
            |settings| source_stamp(&project_files(root).unwrap(), &["Thesis.pdf"], settings);
        let first = stamp("settings");

        std::fs::write(root.join("Thesis.pdf"), "a longer pdf").unwrap();
        std::fs::write(root.join(".oleafly/state"), "changed").unwrap();
        assert_eq!(stamp("settings"), first);
        assert_ne!(stamp("other"), first);

        std::fs::write(root.join("main.tex"), "one more").unwrap();
        assert_ne!(stamp("settings"), first);
    }

    #[test]
    fn a_title_change_retires_the_current_target() {
        let pdf = SyncedOutput::Pdf;
        let sync = synced("Thesis", "Thesis.pdf");
        assert_eq!(current_target(&sync, "Thesis", pdf), Some("Thesis.pdf"));
        assert_eq!(current_target(&sync, "Dissertation", pdf), None);
        assert_eq!(current_target(&sync, "Thesis", SyncedOutput::Page), None);
        let numbered = synced("Thesis", "Thesis_2.pdf");
        assert_eq!(
            current_target(&numbered, "Thesis", pdf),
            Some("Thesis_2.pdf")
        );
    }

    #[test]
    fn a_new_target_never_lands_on_a_file_that_is_already_there() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let (stem, path) = new_target(
            "Thesis: Final",
            root,
            &DeviceState::default(),
            false,
            SyncedOutput::Pdf,
        );
        assert_eq!(
            (stem.as_str(), path.as_str()),
            ("Thesis_Final", "Thesis_Final.pdf")
        );

        std::fs::write(root.join("THESIS_FINAL.PDF"), "someone else's").unwrap();
        let (_, path) = new_target(
            "Thesis: Final",
            root,
            &DeviceState::default(),
            false,
            SyncedOutput::Pdf,
        );
        assert_eq!(path, "Thesis_Final_2.pdf");
    }

    #[test]
    fn a_pdf_saved_from_the_preview_is_adopted_until_it_is_edited() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        std::fs::write(root.join("Thesis.pdf"), "saved").unwrap();
        let saved = DeviceState {
            saved: Some(SavedPdf {
                path: "Thesis.pdf".to_owned(),
                hash: ContentHash::digest_file(root.join("Thesis.pdf"))
                    .unwrap()
                    .to_string(),
            }),
            ..DeviceState::default()
        };
        assert_eq!(
            new_target("Thesis", root, &saved, false, SyncedOutput::Pdf).1,
            "Thesis.pdf"
        );
        assert_eq!(
            new_target("Thesis", root, &saved, true, SyncedOutput::Pdf).1,
            "Thesis_2.pdf"
        );

        let mut synced = DeviceState::default();
        synced.note_written("Thesis.pdf", b"saved");
        assert_eq!(
            new_target("Thesis", root, &synced, true, SyncedOutput::Pdf).1,
            "Thesis.pdf"
        );

        std::fs::write(root.join("Thesis.pdf"), "edited by hand").unwrap();
        assert_eq!(
            new_target("Thesis", root, &saved, false, SyncedOutput::Pdf).1,
            "Thesis_2.pdf"
        );
        assert_eq!(
            new_target("Thesis", root, &synced, true, SyncedOutput::Pdf).1,
            "Thesis_2.pdf"
        );
    }

    #[test]
    fn a_recompile_of_the_same_sources_writes_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        std::fs::write(root.join("Thesis.pdf"), "pdf").unwrap();
        let on = meta("Thesis", Some(synced("Thesis", "Thesis.pdf")));
        assert!(nothing_changed(
            &on,
            root,
            &device(Some("s1")),
            &compiled(Some("s1"))
        ));
        assert!(!nothing_changed(
            &on,
            root,
            &device(Some("s1")),
            &compiled(Some("s2"))
        ));
        assert!(!nothing_changed(
            &on,
            root,
            &device(Some("s1")),
            &compiled(None)
        ));
    }

    #[test]
    fn a_missing_file_a_failed_write_or_a_new_title_still_write() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let on = meta("Thesis", Some(synced("Thesis", "Thesis.pdf")));
        let same = compiled(Some("s1"));
        assert!(!nothing_changed(&on, root, &device(Some("s1")), &same));

        std::fs::write(root.join("Thesis.pdf"), "pdf").unwrap();
        let failed = DeviceState {
            failed: Some("Thesis.pdf".to_owned()),
            ..device(Some("s1"))
        };
        assert!(!nothing_changed(&on, root, &failed, &same));

        let renamed = meta("Dissertation", Some(synced("Thesis", "Thesis.pdf")));
        assert!(!nothing_changed(&renamed, root, &device(Some("s1")), &same));
    }

    struct Fixture {
        id: &'static str,
        root: PathBuf,
        build: PathBuf,
        _data: tempfile::TempDir,
    }

    impl Fixture {
        fn new(id: &'static str, name: &str, sync: &str) -> Self {
            let data = tempfile::tempdir().unwrap();
            std::env::set_var("OLEAFLY_DATA_DIR", data.path());
            let root = crate::paths::create_project_dir(id).unwrap();
            std::fs::write(
                root.join("project.json"),
                format!(r#"{{"name":"{name}","main_doc":"main.tex","engine":"latexmk"{sync}}}"#),
            )
            .unwrap();
            std::fs::write(root.join("main.tex"), "\\documentclass{article}").unwrap();
            let build = root.join(".oleafly").join("build");
            std::fs::create_dir_all(&build).unwrap();
            Self {
                id,
                root,
                build,
                _data: data,
            }
        }

        fn built(&self, bytes: &[u8], sources: &str) -> CompiledPdf {
            std::fs::write(
                self.build.join(format!("{}.pdf", crate::paths::ENTRY_STEM)),
                bytes,
            )
            .unwrap();
            CompiledPdf {
                output_id: crate::document_engine::fingerprint_compile_output(bytes),
                sources: Some(sources.to_owned()),
                kind: SyncedOutput::Pdf,
            }
        }

        fn sync(&self, compiled: &CompiledPdf) -> Result<Option<String>, String> {
            sync_compiled(self.id, "main.tex", compiled)
        }

        fn read(&self, name: &str) -> Vec<u8> {
            std::fs::read(self.root.join(name)).unwrap()
        }
    }

    const SYNC_ON: &str = r#","pdf_sync":{"enabled":true}"#;

    #[test]
    fn compiles_keep_the_title_pdf_current_and_a_rename_leaves_the_old_copy_alone() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-cycle", "Thesis: One", SYNC_ON);

        let first = project.built(b"%PDF one", "s1");
        assert_eq!(
            project.sync(&first).unwrap().as_deref(),
            Some("Thesis_One.pdf")
        );
        assert_eq!(project.read("Thesis_One.pdf"), b"%PDF one");
        let sync = crate::project::read_meta(project.id)
            .unwrap()
            .pdf_sync
            .unwrap();
        assert_eq!(
            (sync.stem.as_str(), sync.path.as_str()),
            ("Thesis_One", "Thesis_One.pdf")
        );

        let unchanged = project.built(b"%PDF one, stamped again", "s1");
        assert_eq!(project.sync(&unchanged).unwrap(), None);
        assert_eq!(project.read("Thesis_One.pdf"), b"%PDF one");

        let second = project.built(b"%PDF two", "s2");
        assert_eq!(
            project.sync(&second).unwrap().as_deref(),
            Some("Thesis_One.pdf")
        );
        assert_eq!(project.read("Thesis_One.pdf"), b"%PDF two");

        crate::project::rename_project_blocking(project.id.to_owned(), "Dissertation".to_owned())
            .unwrap();
        let renamed = project.built(b"%PDF three", "s2");
        assert_eq!(
            project.sync(&renamed).unwrap().as_deref(),
            Some("Dissertation.pdf")
        );
        assert_eq!(project.read("Dissertation.pdf"), b"%PDF three");
        assert_eq!(project.read("Thesis_One.pdf"), b"%PDF two");

        let next = project.built(b"%PDF four", "s3");
        project.sync(&next).unwrap();
        assert_eq!(project.read("Thesis_One.pdf"), b"%PDF two");
        assert_eq!(project.read("Dissertation.pdf"), b"%PDF four");
    }

    #[test]
    fn the_first_save_leaves_the_sources_unchanged_for_the_next_compile() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-first", "Thesis", SYNC_ON);
        let stamp = || {
            let meta = crate::project::read_meta(project.id).unwrap();
            stamp_for(project.id, &meta, &project.root).unwrap()
        };
        let before = stamp();
        let compiled = project.built(b"%PDF 10:00", &before);
        assert_eq!(
            project.sync(&compiled).unwrap().as_deref(),
            Some("Thesis.pdf")
        );
        assert_eq!(stamp(), before);
        let mut before_the_save = crate::project::read_meta(project.id).unwrap();
        before_the_save.pdf_sync = None;
        assert_eq!(
            stamp_for(project.id, &before_the_save, &project.root).unwrap(),
            before,
            "a compile that read the settings just before the save"
        );
        let again = project.built(b"%PDF 10:01", &stamp());
        assert_eq!(project.sync(&again).unwrap(), None);
        assert_eq!(project.read("Thesis.pdf"), b"%PDF 10:00");

        let mut meta = crate::project::read_meta(project.id).unwrap();
        meta.engine = "tectonic".to_owned();
        crate::project::write_meta_at(&project.root.join("project.json"), &meta).unwrap();
        assert_ne!(stamp(), before, "another engine makes another PDF");
    }

    #[test]
    fn a_project_json_of_the_folders_own_counts_as_a_source() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (id, folder) = fixture.link("thesis");
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        let stamp = || {
            let meta = crate::project::read_meta(&id).unwrap();
            stamp_for(&id, &meta, &folder).unwrap()
        };
        std::fs::write(folder.join("project.json"), r#"{"figures":[1]}"#).unwrap();
        let before = stamp();
        assert_eq!(stamp(), before);
        std::fs::write(folder.join("project.json"), r#"{"figures":[1,2]}"#).unwrap();
        assert_ne!(stamp(), before);
    }

    #[test]
    fn turning_sync_on_with_an_old_preview_lets_the_next_compile_replace_it() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-stale", "Thesis", "");
        let shown = project.built(b"%PDF before the edit", "ignored");
        std::fs::write(project.root.join("main.tex"), "edited since").unwrap();
        for enabled in [true, false, true] {
            let output = Some(shown.output_id.clone());
            set_enabled(project.id, enabled, output, false)
                .unwrap()
                .unwrap();
        }
        assert_eq!(project.read("Thesis.pdf"), b"%PDF before the edit");

        let meta = crate::project::read_meta(project.id).unwrap();
        let sources = stamp_for(project.id, &meta, &project.root).unwrap();
        let edited = project.built(b"%PDF after the edit", &sources);
        assert_eq!(
            project.sync(&edited).unwrap().as_deref(),
            Some("Thesis.pdf")
        );
        assert_eq!(project.read("Thesis.pdf"), b"%PDF after the edit");
    }

    #[test]
    fn with_the_default_on_a_new_project_saves_its_pdf_after_the_first_compile() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        crate::config::set_pdf_sync_by_default(true).unwrap();
        let id = crate::project::create_typst_project("My paper".into()).unwrap();
        let root = crate::paths::project_dir(&id).unwrap();
        let build = root.join(".oleafly").join("build");
        std::fs::create_dir_all(&build).unwrap();
        let bytes = b"%PDF first";
        std::fs::write(
            build.join(format!("{}.pdf", crate::paths::ENTRY_STEM)),
            bytes,
        )
        .unwrap();
        let compiled = CompiledPdf {
            output_id: crate::document_engine::fingerprint_compile_output(bytes),
            sources: Some("s1".to_owned()),
            kind: SyncedOutput::Pdf,
        };

        assert!(!root.join("My_paper.pdf").exists());
        assert_eq!(
            sync_compiled(&id, "main.typ", &compiled)
                .unwrap()
                .as_deref(),
            Some("My_paper.pdf")
        );
        assert_eq!(std::fs::read(root.join("My_paper.pdf")).unwrap(), bytes);

        set_enabled(&id, false, None, false).unwrap().unwrap();
        crate::config::set_pdf_sync_by_default(false).unwrap();
        crate::config::set_pdf_sync_by_default(true).unwrap();
        assert!(!status(&id).unwrap().enabled);
    }

    fn library_project(id: &str, manifest: &str) -> PathBuf {
        let root = crate::paths::create_project_dir(id).unwrap();
        std::fs::write(root.join("project.json"), manifest).unwrap();
        std::fs::write(root.join("main.tex"), "\\documentclass{article}").unwrap();
        let day = std::time::Duration::from_secs(86_400);
        set_folder_time(&root, UNIX_EPOCH + 20_000 * day).unwrap();
        root
    }

    fn modified(folder: &Path) -> std::time::SystemTime {
        std::fs::metadata(folder).unwrap().modified().unwrap()
    }

    #[test]
    fn the_default_reaches_every_existing_document_and_leaves_the_library_order_alone() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let undecided = library_project(
            "undecided",
            r#"{"name":"Undecided","main_doc":"main.tex","engine":"tectonic","color":"7"}"#,
        );
        let off = library_project(
            "off",
            r#"{"name":"Off","main_doc":"main.tex","engine":"tectonic","pdf_sync":{"enabled":false,"stem":"Off","path":"Off.pdf"}}"#,
        );
        let on = library_project(
            "on",
            r#"{"name":"On","main_doc":"main.tex","engine":"tectonic","pdf_sync":{"enabled":true}}"#,
        );
        for (id, extra) in [
            ("figure", r#""kind":"diagram""#),
            ("note", r#""kind":"note""#),
            ("hidden", r#""hidden":true"#),
        ] {
            library_project(
                id,
                &format!(r#"{{"name":"{id}","main_doc":"main.tex","engine":"tectonic",{extra}}}"#),
            );
        }
        let untouched = std::fs::read(on.join("project.json")).unwrap();
        let times = [&undecided, &off, &on].map(|root| modified(root));
        assert_eq!(
            syncing_projects().unwrap(),
            SyncingProjects {
                total: 3,
                enabled: 1
            }
        );

        assert_eq!(
            apply_to_projects(true).unwrap(),
            AppliedToProjects {
                total: 3,
                enabled: 3,
                failed: Vec::new()
            }
        );
        assert_eq!([&undecided, &off, &on].map(|root| modified(root)), times);
        assert_eq!(std::fs::read(on.join("project.json")).unwrap(), untouched);
        let kept = crate::project::read_meta("off").unwrap();
        assert_eq!(kept.pdf_sync, Some(synced("Off", "Off.pdf")));
        assert_eq!(crate::project::read_meta("undecided").unwrap().color, "7");
        for id in ["figure", "note", "hidden"] {
            assert_eq!(
                crate::project::read_meta(id).unwrap().pdf_sync,
                None,
                "{id}"
            );
        }

        assert_eq!(apply_to_projects(false).unwrap().enabled, 0);
        assert!(!status("undecided").unwrap().enabled);
        assert_eq!(syncing_projects().unwrap().enabled, 0);
    }

    #[test]
    fn a_folder_opened_from_the_computer_starts_off_and_joins_when_the_default_is_applied() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (id, folder) = fixture.link("thesis");
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        assert!(!status(&id).unwrap().enabled);

        let applied = apply_to_projects(true).unwrap();
        assert_eq!((applied.total, applied.enabled), (1, 1));
        assert!(status(&id).unwrap().enabled);
        assert!(!folder.join("project.json").exists());
    }

    #[test]
    fn a_folder_that_is_gone_does_not_count_or_get_in_the_way() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (kept, _) = fixture.link("thesis");
        let (gone, folder) = fixture.link("deleted");
        assert_eq!(syncing_projects().unwrap().total, 2);
        std::fs::remove_dir_all(&folder).unwrap();

        let all_on = SyncingProjects {
            total: 1,
            enabled: 1,
        };
        assert_eq!(
            apply_to_projects(true).unwrap(),
            AppliedToProjects {
                total: 1,
                enabled: 1,
                failed: Vec::new()
            }
        );
        assert_eq!(syncing_projects().unwrap(), all_on);
        assert!(status(&kept).unwrap().enabled);
        assert!(status(&gone).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn a_project_that_cannot_be_changed_is_named_and_the_others_still_change() {
        use std::os::windows::fs::OpenOptionsExt as _;
        const FILE_SHARE_READ: u32 = 1;
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let manifest = |name: &str| {
            format!(r#"{{"name":"{name}","main_doc":"main.tex","engine":"tectonic"}}"#)
        };
        library_project("good", &manifest("Good"));
        let bad = library_project("bad", &manifest("Bad"));
        let open_elsewhere = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(bad.join("project.json"))
            .unwrap();

        let applied = apply_to_projects(true).unwrap();
        drop(open_elsewhere);

        assert_eq!((applied.total, applied.enabled), (2, 1));
        assert_eq!(applied.failed, ["Bad"]);
        assert!(status("good").unwrap().enabled);
        assert_eq!(apply_to_projects(true).unwrap().enabled, 2);
    }

    #[cfg(unix)]
    #[test]
    fn a_project_that_cannot_be_changed_is_named_and_the_others_still_change() {
        use std::os::unix::fs::PermissionsExt as _;
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let manifest = |name: &str| {
            format!(r#"{{"name":"{name}","main_doc":"main.tex","engine":"tectonic"}}"#)
        };
        library_project("good", &manifest("Good"));
        let bad = library_project("bad", &manifest("Bad"));
        let mode = |mode| std::fs::set_permissions(&bad, std::fs::Permissions::from_mode(mode));
        mode(0o500).unwrap();
        let writable_anyway = std::fs::write(bad.join("probe"), "").is_ok();

        let applied = apply_to_projects(true).unwrap();
        mode(0o700).unwrap();
        if writable_anyway {
            return;
        }

        assert_eq!((applied.total, applied.enabled), (2, 1));
        assert_eq!(applied.failed, ["Bad"]);
        assert!(status("good").unwrap().enabled);
        assert_eq!(apply_to_projects(true).unwrap().enabled, 2);
    }

    #[test]
    fn a_pdf_that_no_longer_matches_the_compile_is_never_copied() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-identity", "Thesis", SYNC_ON);
        let compiled = project.built(b"%PDF done", "s1");
        std::fs::write(
            project
                .build
                .join(format!("{}.pdf", crate::paths::ENTRY_STEM)),
            b"%PDF half writ",
        )
        .unwrap();
        assert_eq!(project.sync(&compiled).unwrap(), None);
        assert!(!project.root.join("Thesis.pdf").exists());
    }

    #[test]
    fn a_compile_of_another_document_or_with_sync_off_writes_nothing() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-other", "Thesis", SYNC_ON);
        let compiled = project.built(b"%PDF", "s1");
        assert_eq!(
            sync_compiled(project.id, "supplement.tex", &compiled).unwrap(),
            None
        );
        crate::project::update_pdf_sync(project.id, |sync| sync.enabled = false).unwrap();
        assert_eq!(project.sync(&compiled).unwrap(), None);
        assert!(!project.root.join("Thesis.pdf").exists());
    }

    #[test]
    fn a_file_someone_else_made_keeps_its_name_and_its_bytes() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-foreign", "Thesis", SYNC_ON);
        std::fs::write(project.root.join("Thesis.pdf"), "from the journal").unwrap();
        let compiled = project.built(b"%PDF", "s1");
        assert_eq!(
            project.sync(&compiled).unwrap().as_deref(),
            Some("Thesis_2.pdf")
        );
        assert_eq!(project.read("Thesis.pdf"), b"from the journal");

        let next = project.built(b"%PDF again", "s2");
        assert_eq!(
            project.sync(&next).unwrap().as_deref(),
            Some("Thesis_2.pdf")
        );
    }

    #[test]
    fn turning_sync_on_uses_the_pdf_saved_from_the_preview_and_the_current_preview() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-enable", "Thesis", "");
        std::fs::write(project.root.join("Thesis.pdf"), "saved earlier").unwrap();
        note_saved(project.id, "Thesis.pdf").unwrap();
        let shown = project.built(b"%PDF shown", "ignored");

        let outcome = set_enabled(project.id, true, Some(shown.output_id.clone()), false).unwrap();
        assert_eq!(outcome.unwrap().as_deref(), Some("Thesis.pdf"));
        assert_eq!(project.read("Thesis.pdf"), b"%PDF shown");
        let current = status(project.id).unwrap();
        assert!(current.enabled);
        assert_eq!(current.path.as_deref(), Some("Thesis.pdf"));

        assert_eq!(
            set_enabled(project.id, false, None, false)
                .unwrap()
                .unwrap(),
            None
        );
        assert!(!status(project.id).unwrap().enabled);
        assert_eq!(project.read("Thesis.pdf"), b"%PDF shown");
    }

    #[test]
    fn a_failed_write_is_reported_and_retried_by_the_next_compile() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-retry", "Thesis", SYNC_ON);
        let first = project.built(b"%PDF one", "s1");
        project.sync(&first).unwrap();

        std::fs::remove_file(project.root.join("Thesis.pdf")).unwrap();
        std::fs::create_dir(project.root.join("Thesis.pdf")).unwrap();
        let second = project.built(b"%PDF two", "s2");
        assert!(project.sync(&second).is_err());
        assert_eq!(
            status(project.id).unwrap().failed.as_deref(),
            Some("Thesis.pdf")
        );

        std::fs::remove_dir(project.root.join("Thesis.pdf")).unwrap();
        assert_eq!(
            project.sync(&second).unwrap().as_deref(),
            Some("Thesis.pdf")
        );
        assert_eq!(status(project.id).unwrap().failed, None);
        assert_eq!(project.read("Thesis.pdf"), b"%PDF two");
    }

    #[test]
    fn device_notes_stay_out_of_the_project_files() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-state", "Thesis", SYNC_ON);
        let compiled = project.built(b"%PDF", "s1");
        project.sync(&compiled).unwrap();
        assert!(project.root.join(".oleafly").join(STATE_FILE).is_file());
        assert!(!project.root.join(STATE_FILE).exists());
    }

    #[test]
    fn a_plan_needs_a_pdf_from_the_compile() {
        let plan = CompilePlan {
            sources: Some("s1".to_owned()),
        };
        assert_eq!(
            plan.clone().compiled(true, Some("pdf-v1:1:aa"), None),
            Some(compiled(Some("s1")))
        );
        assert_eq!(
            plan.clone().compiled(false, Some("pdf-v1:1:aa"), None),
            None
        );
        assert_eq!(plan.clone().compiled(true, None, None), None);
        assert_eq!(plan.compiled(false, None, Some("/missing/page.html")), None);
    }

    #[test]
    fn a_web_page_syncs_to_its_own_html_file_beside_the_pdf() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-page", "Report", SYNC_ON);
        let page = project
            .build
            .join(format!("{}.html", crate::paths::ENTRY_STEM));
        std::fs::write(&page, "<html>one</html>").unwrap();
        let plan = CompilePlan {
            sources: Some("s1".to_owned()),
        };
        let built = plan
            .compiled(false, None, Some(page.to_str().unwrap()))
            .unwrap();
        assert_eq!(built.kind, SyncedOutput::Page);
        assert_eq!(
            project.sync(&built).unwrap().as_deref(),
            Some("Report.html")
        );
        assert_eq!(project.read("Report.html"), b"<html>one</html>");

        let pdf = project.built(b"%PDF", "s2");
        assert_eq!(project.sync(&pdf).unwrap().as_deref(), Some("Report.pdf"));
        assert_eq!(project.read("Report.html"), b"<html>one</html>");

        std::fs::write(&page, "<html>two</html>").unwrap();
        let shown = set_enabled(project.id, true, None, true).unwrap();
        assert_eq!(shown.unwrap().as_deref(), Some("Report.html"));
        assert_eq!(project.read("Report.html"), b"<html>two</html>");
    }

    #[test]
    fn a_page_of_a_quarto_website_or_book_is_never_synced_alone() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let project = Fixture::new("pdf-sync-site", "Site", SYNC_ON);
        std::fs::write(
            project.root.join("_quarto.yml"),
            "project:\n  type: website\n",
        )
        .unwrap();
        let page = project
            .build
            .join(format!("{}.html", crate::paths::ENTRY_STEM));
        std::fs::write(&page, "<html>site</html>").unwrap();
        let built = CompilePlan { sources: None }
            .compiled(false, None, Some(page.to_str().unwrap()))
            .unwrap();
        assert_eq!(project.sync(&built).unwrap(), None);
        assert!(!project.root.join("Site.html").exists());
    }
}
