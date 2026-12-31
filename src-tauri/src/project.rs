use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use crate::paths;
use crate::project_location::{ProjectKind, ProjectLocation};
use crate::project_manifest::Route;
use crate::project_zip::{
    entry_path, is_left_out, too_deep, Extracted, ProjectArchive, ProjectFiles, MAX_IMPORT_BYTES,
};
use crate::sandbox::{atomic_write, guard_export_dest, resolve, AtomicFile};

pub use crate::sandbox::resolve_in_project;

pub(crate) mod shared_shell_escape;

const DEFAULT_MAIN_TEX: &str = "\\documentclass[11pt]{article}\n\
\\usepackage[T1]{fontenc}\n\
\\usepackage{hyperref}\n\
\n\
\\title{Untitled}\n\
\\author{}\n\
\n\
\\begin{document}\n\
\\maketitle\n\
\n\
\\section{Introduction}\n\
Write your \\LaTeX{} here.\n\
\n\
\\end{document}\n";

const DEFAULT_MAIN_TYPST: &str = "#set document(title: \"Untitled\", author: ())\n\
#set page(paper: \"us-letter\", margin: 1in)\n\
#set text(size: 11pt)\n\
\n\
= Untitled\n\
\n\
Write your document in Typst.\n";

const DEFAULT_MAIN_MARKDOWN: &str =
    "---\ntitle: Untitled\nauthor: ''\n---\n\n# Introduction\n\nWrite your document in Markdown.\n";

pub const SCRATCH_PROJECT_ID: &str = "__diagram_scratch__";

const DEFAULT_MAIN_DIAGRAM: &str = "\\documentclass[tikz,border=4pt]{standalone}\n\
\\usepackage{tikz}\n\
\\usetikzlibrary{shapes.geometric,arrows.meta,positioning,calc,backgrounds}\n\
\\begin{document}\n\
\\begin{tikzpicture}\n\
\\end{tikzpicture}\n\
\\end{document}\n";

#[derive(Serialize, Deserialize, Default, Clone)]
pub struct TexSpec {
    #[serde(default)]
    pub distribution: String,
    #[serde(default)]
    pub distribution_label: String,
    #[serde(default)]
    pub packages: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub recorded_at: f64,
}

#[derive(Serialize, Deserialize, Default, Clone)]
pub struct ProjectMeta {
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_main_doc")]
    pub main_doc: String,
    #[serde(default = "default_engine")]
    pub engine: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tex: Option<TexSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tex_flavor: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub typst: Option<oleafly_core::TypstSpec>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "oleafly_core::latex_build::lenient_latex_build"
    )]
    pub latex_build: Option<oleafly_core::latex_build::LatexBuild>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dictionary_locale: Option<String>,
    #[serde(default)]
    pub allow_shell_escape: bool,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default, skip_serializing)]
    pub exports: Vec<ExportRecord>,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub forked_from: Option<String>,
    #[serde(default)]
    pub checkpoints: oleafly_core::CheckpointPolicy,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf_sync: Option<oleafly_core::pdf_sync::PdfSync>,
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
}

impl ProjectMeta {
    pub(crate) fn typst_version_pin(&self) -> Option<&str> {
        self.typst
            .as_ref()?
            .version
            .as_deref()
            .map(str::trim)
            .filter(|version| !version.is_empty())
    }

    pub(crate) fn set_typst_version_pin(&mut self, version: Option<String>) {
        let version = version
            .map(|version| version.trim().to_owned())
            .filter(|version| !version.is_empty());
        match (self.typst.as_mut(), version) {
            (Some(spec), version) => {
                spec.version = version;
                if spec.is_empty() {
                    self.typst = None;
                }
            }
            (None, Some(version)) => {
                self.typst = Some(oleafly_core::TypstSpec {
                    version: Some(version),
                    ..oleafly_core::TypstSpec::default()
                });
            }
            (None, None) => {}
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStateChanged {
    pub project_id: String,
    pub revision: u64,
    pub reason: String,
    pub files_changed: bool,
    pub mutation_generation: Option<u64>,
    pub project: ProjectMeta,
    pub engine: crate::document_engine::EngineDescriptor,
}

pub(crate) fn publish_project_state_changed<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &crate::state::AppState,
    project_id: &str,
    project: ProjectMeta,
    reason: &str,
    files_changed: bool,
    mutation_generation: Option<u64>,
) -> Result<ProjectStateChanged, String> {
    use tauri::Emitter as _;

    let engine = project_state_engine(project_id, &project)?;
    let revision = state
        .project_state_revision
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);
    let payload = ProjectStateChanged {
        project_id: project_id.to_string(),
        revision,
        reason: reason.to_string(),
        files_changed,
        mutation_generation,
        project,
        engine,
    };
    let _ = app.emit("project-state-changed", &payload);
    Ok(payload)
}

pub(crate) fn project_state_engine(
    project_id: &str,
    project: &ProjectMeta,
) -> Result<crate::document_engine::EngineDescriptor, String> {
    let effective = crate::trust::restrict_compile_meta(project_id, project.clone())
        .unwrap_or_else(|_| untrusted_view(project));
    let mut engine =
        crate::document_engine::descriptor_for(&effective.engine, &effective.main_doc)?;
    crate::typst_toolchain::describe_project(&mut engine, &effective);
    crate::typst_options::describe(&mut engine, project_id, &effective);
    crate::latex_build::describe(&mut engine, &effective);
    crate::document_engine::describe_notebook_output(&mut engine, project_id, &effective.main_doc);
    engine.tex_flavor = effective.tex_flavor;
    engine.allow_shell_escape = effective.allow_shell_escape;
    Ok(engine)
}

struct SettingsWatch {
    project_id: String,
    before: Option<serde_json::Value>,
}

impl SettingsWatch {
    fn start(project_id: &str, touches_manifest: bool) -> Option<Self> {
        let watched = touches_manifest
            && crate::project_location::kind_of(project_id)
                .is_ok_and(|kind| kind == ProjectKind::Linked);
        watched.then(|| Self {
            project_id: project_id.to_owned(),
            before: read_meta(project_id)
                .ok()
                .and_then(|meta| serde_json::to_value(meta).ok()),
        })
    }

    fn publish<R: tauri::Runtime>(
        self,
        app: &tauri::AppHandle<R>,
        state: &crate::state::AppState,
        generation: u64,
    ) {
        let Ok(meta) = read_meta(&self.project_id) else {
            return;
        };
        if serde_json::to_value(&meta).ok() == self.before {
            return;
        }
        let _ = publish_project_state_changed(
            app,
            state,
            &self.project_id,
            meta,
            "project-settings-file-changed",
            false,
            Some(generation),
        );
    }
}

fn is_root_manifest(path: &str) -> bool {
    normalize_mutation_path(path, false).is_ok_and(|normalized| {
        normalized.eq_ignore_ascii_case(crate::project_location::MANIFEST_FILE)
    })
}

fn untrusted_view(project: &ProjectMeta) -> ProjectMeta {
    let mut restricted = project.clone();
    if let Ok(engine) = engine_for_untrusted_project(&restricted.main_doc) {
        restricted.engine = engine;
    }
    restricted.tex_flavor = None;
    restricted.allow_shell_escape = false;
    crate::latex_build::drop_programs(&mut restricted);
    restricted
}

const SHELL_ESCAPE_TRUST_VERSION: u8 = 2;
const LEGACY_SHELL_ESCAPE_TRUST_VERSION: u8 = 1;

#[derive(Serialize, Deserialize)]
struct ShellEscapeTrustRecord {
    version: u8,
    project_id: String,
    project_identity: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    shared_project: Option<String>,
}

const SHELL_ESCAPE_NEEDS_LATEXMK: &str =
    "external commands and code can only be allowed for the latexmk, Quarto and Calepin engines";

pub(crate) fn engine_runs_project_code(engine: &str) -> bool {
    oleafly_core::Engine::named(engine).is_some_and(oleafly_core::Engine::runs_project_code)
}

fn project_runs_code(meta: &ProjectMeta) -> bool {
    engine_runs_project_code(&meta.engine) || oleafly_core::weave::is_woven_source(&meta.main_doc)
}

pub(crate) fn engine_runs_notebook_code(engine: &str) -> bool {
    matches!(
        oleafly_core::Engine::named(engine),
        Some(oleafly_core::Engine::Quarto | oleafly_core::Engine::Calepin)
    )
}

fn shell_escape_trust_path(project_id: &str) -> Result<PathBuf, String> {
    paths::validate_project_id(project_id)?;
    Ok(paths::shell_escape_trust_root()?.join(format!("{project_id}.json")))
}

#[cfg(windows)]
fn windows_directory_identity(directory: &Path) -> Result<(u32, u64), String> {
    use std::os::windows::fs::OpenOptionsExt as _;
    use std::os::windows::io::AsRawHandle as _;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
    };

    let directory = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(directory)
        .map_err(|e| format!("failed to open project identity: {e}"))?;
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    let succeeded = unsafe {
        GetFileInformationByHandle(
            directory.as_raw_handle(),
            std::ptr::addr_of_mut!(information),
        )
    };
    if succeeded == 0 {
        return Err(format!(
            "failed to read project identity: {}",
            std::io::Error::last_os_error()
        ));
    }
    let file_index =
        (u64::from(information.nFileIndexHigh) << 32) | u64::from(information.nFileIndexLow);
    Ok((information.dwVolumeSerialNumber, file_index))
}

fn consent_identity(project_id: &str, directory: &Path) -> Option<String> {
    use sha2::{Digest, Sha256};

    let binding = crate::trust::current_binding(directory)?;
    let mut digest = Sha256::new();
    digest.update(b"oleafly-code-consent-v2\0");
    digest.update(project_id.as_bytes());
    digest.update([0]);
    digest.update(binding.as_bytes());
    Some(format!("{:x}", digest.finalize()))
}

fn shell_escape_project_identity(project_id: &str) -> Result<String, String> {
    let directory = paths::project_dir(project_id)?;
    consent_identity(project_id, &directory)
        .ok_or_else(|| "failed to inspect project identity".to_owned())
}

fn legacy_project_identity(project_id: &str) -> Result<String, String> {
    use sha2::{Digest, Sha256};

    let directory = paths::project_dir(project_id)?;
    let metadata = std::fs::symlink_metadata(&directory)
        .map_err(|e| format!("failed to inspect project identity: {e}"))?;
    let mut digest = Sha256::new();
    digest.update(b"oleafly-latex-shell-trust-v1\0");
    digest.update(project_id.as_bytes());
    digest.update([0]);

    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt as _;
        use std::os::unix::fs::MetadataExt as _;
        digest.update(directory.as_os_str().as_bytes());
        digest.update(metadata.dev().to_le_bytes());
        digest.update(metadata.ino().to_le_bytes());
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt as _;
        use std::os::windows::fs::MetadataExt as _;
        let (volume_serial_number, file_index) = windows_directory_identity(&directory)?;
        for unit in directory.as_os_str().encode_wide() {
            digest.update(unit.to_le_bytes());
        }
        digest.update(volume_serial_number.to_le_bytes());
        digest.update(file_index.to_le_bytes());
        digest.update(metadata.creation_time().to_le_bytes());
    }
    #[cfg(not(any(unix, windows)))]
    {
        digest.update(directory.to_string_lossy().as_bytes());
        let created = metadata
            .created()
            .ok()
            .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|value| value.as_nanos())
            .unwrap_or_default();
        digest.update(created.to_le_bytes());
    }

    Ok(format!("{:x}", digest.finalize()))
}

#[cfg(windows)]
fn trust_record_is_reparse_point(metadata: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt as _;
    metadata.file_attributes() & 0x400 != 0
}

#[cfg(not(windows))]
fn trust_record_is_reparse_point(_metadata: &std::fs::Metadata) -> bool {
    false
}

fn shell_escape_trust_record(project_id: &str) -> Result<Option<ShellEscapeTrustRecord>, String> {
    let expected_identity = shell_escape_project_identity(project_id)?;
    let path = shell_escape_trust_path(project_id)?;
    let metadata = match std::fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("failed to inspect local shell trust: {error}")),
    };
    if !metadata.is_file()
        || metadata.file_type().is_symlink()
        || trust_record_is_reparse_point(&metadata)
    {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("failed to read local shell trust: {e}"))?;
    let record: ShellEscapeTrustRecord = match serde_json::from_str(&raw) {
        Ok(record) => record,
        Err(_) => return Ok(None),
    };
    if record.project_id != project_id {
        return Ok(None);
    }
    if record.version == SHELL_ESCAPE_TRUST_VERSION {
        return Ok((record.project_identity == expected_identity).then_some(record));
    }
    let carried_over = record.version == LEGACY_SHELL_ESCAPE_TRUST_VERSION
        && legacy_project_identity(project_id)
            .is_ok_and(|legacy| legacy == record.project_identity);
    if !carried_over {
        return Ok(None);
    }
    if let Err(error) = write_shell_escape_trust_for(project_id, record.shared_project.as_deref()) {
        let _ = append_app_log(format!(
            "Could not update the code consent record for project {project_id}: {error}"
        ));
    }
    Ok(Some(ShellEscapeTrustRecord {
        version: SHELL_ESCAPE_TRUST_VERSION,
        project_identity: expected_identity,
        ..record
    }))
}

pub(crate) fn shell_escape_trusted(project_id: &str) -> Result<bool, String> {
    Ok(shell_escape_trust_record(paths::base_project_id(project_id))?.is_some())
}

pub(crate) fn shell_escape_shared_project(project_id: &str) -> Result<Option<String>, String> {
    Ok(
        shell_escape_trust_record(paths::base_project_id(project_id))?
            .and_then(|record| record.shared_project),
    )
}

#[cfg(test)]
pub(crate) fn write_shell_escape_trust(project_id: &str) -> Result<(), String> {
    write_shell_escape_trust_for(project_id, None)
}

fn write_shell_escape_trust_for(
    project_id: &str,
    shared_project: Option<&str>,
) -> Result<(), String> {
    let record = ShellEscapeTrustRecord {
        version: SHELL_ESCAPE_TRUST_VERSION,
        project_id: project_id.to_string(),
        project_identity: shell_escape_project_identity(project_id)?,
        shared_project: shared_project.map(str::to_owned),
    };
    let path = shell_escape_trust_path(project_id)?;
    if let Ok(metadata) = std::fs::symlink_metadata(&path) {
        if !metadata.is_file()
            || metadata.file_type().is_symlink()
            || trust_record_is_reparse_point(&metadata)
        {
            return Err("local shell trust path is not a regular file".into());
        }
    }
    let bytes = serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?;
    let transaction = AtomicFile::new(&path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        std::fs::set_permissions(
            transaction.staging_path(),
            std::fs::Permissions::from_mode(0o600),
        )
        .map_err(|e| format!("failed to protect local shell trust: {e}"))?;
    }
    #[cfg(windows)]
    crate::fsperm::harden_file(transaction.staging_path());
    std::fs::write(transaction.staging_path(), bytes)
        .map_err(|e| format!("failed to write local shell trust: {e}"))?;
    transaction.commit()?;
    crate::fsperm::harden_file(&path);
    Ok(())
}

pub(crate) fn revoke_shell_escape_trust(project_id: &str) -> Result<(), String> {
    let path = shell_escape_trust_path(project_id)?;
    match std::fs::symlink_metadata(&path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("failed to inspect local shell trust: {error}")),
        Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {
            Err("local shell trust path is unexpectedly a directory".into())
        }
        Ok(_) => std::fs::remove_file(&path)
            .map_err(|e| format!("failed to revoke local shell trust: {e}")),
    }
}

#[derive(Serialize, Deserialize, Default, Clone, PartialEq)]
pub struct ExportRecord {
    pub date: f64,
    pub filename: String,
    pub path: String,
}

const EXPORT_HISTORY_FILE: &str = "exports.json";
const EXPORT_HISTORY_LIMIT: usize = 50;

fn stored_export_history(private_dir: &Path) -> Vec<ExportRecord> {
    std::fs::read(private_dir.join(EXPORT_HISTORY_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn joined_export_history(older: Vec<ExportRecord>, newer: Vec<ExportRecord>) -> Vec<ExportRecord> {
    let mut joined = older;
    for record in newer {
        if !joined.contains(&record) {
            joined.push(record);
        }
    }
    joined.sort_by(|left, right| left.date.total_cmp(&right.date));
    if joined.len() > EXPORT_HISTORY_LIMIT {
        joined.drain(0..joined.len() - EXPORT_HISTORY_LIMIT);
    }
    joined
}

fn keep_export_history(project_id: &str, records: Vec<ExportRecord>) -> Result<(), String> {
    let location = crate::project_location::locate(project_id)?;
    let history = joined_export_history(
        records,
        stored_export_history(&location.private_state_dir()),
    );
    let bytes = serde_json::to_vec_pretty(&history).map_err(|error| error.to_string())?;
    atomic_write(
        &crate::paths::private_state_file(&location, EXPORT_HISTORY_FILE)?,
        &bytes,
    )
}

#[cfg(test)]
pub(crate) fn project_export_history(
    project_id: &str,
    legacy: &[ExportRecord],
) -> Vec<ExportRecord> {
    let stored = crate::project_location::locate(project_id)
        .map(|location| stored_export_history(&location.private_state_dir()))
        .unwrap_or_default();
    joined_export_history(legacy.to_vec(), stored)
}

fn record_export(project_id: &str, dest: String) {
    let _ = with_project_metadata(project_id, || {
        let filename = Path::new(&dest)
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .unwrap_or(dest.as_str())
            .to_string();
        let date = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0);
        keep_export_history(
            project_id,
            vec![ExportRecord {
                date,
                filename,
                path: dest,
            }],
        )
    });
}

fn default_main_doc() -> String {
    "main.tex".to_string()
}
fn default_engine() -> String {
    "xetex".to_string()
}

#[derive(Serialize)]
pub struct FileEntry {
    pub path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub unreadable: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub placeholder: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub read_only: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub partial: bool,
}

impl FileEntry {
    pub(crate) fn new(path: String, is_dir: bool) -> Self {
        Self {
            path,
            is_dir,
            unreadable: false,
            placeholder: false,
            read_only: false,
            partial: false,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FileConflictStrategy {
    #[default]
    Error,
    KeepBoth,
    Replace,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum RenameFileResult {
    Renamed {
        path: String,
        generation: u64,
    },
    Conflict {
        destination: String,
        suggested_destination: String,
        generation: u64,
    },
}

impl RenameFileResult {
    fn with_generation(self, generation: u64) -> Self {
        match self {
            Self::Renamed { path, .. } => Self::Renamed { path, generation },
            Self::Conflict {
                destination,
                suggested_destination,
                ..
            } => Self::Conflict {
                destination,
                suggested_destination,
                generation,
            },
        }
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CreateFileResult {
    Created {
        path: String,
        generation: u64,
    },
    Conflict {
        destination: String,
        suggested_destination: String,
        generation: u64,
    },
}

impl CreateFileResult {
    fn with_generation(self, generation: u64) -> Self {
        match self {
            Self::Created { path, .. } => Self::Created { path, generation },
            Self::Conflict {
                destination,
                suggested_destination,
                ..
            } => Self::Conflict {
                destination,
                suggested_destination,
                generation,
            },
        }
    }
}

fn create_path_in_project(
    kind: ProjectKind,
    root: &Path,
    requested: &Path,
    requested_rel: &str,
    is_dir: bool,
    strategy: FileConflictStrategy,
) -> Result<CreateFileResult, String> {
    if let Some(parent) = requested.parent() {
        if !parent.exists() {
            std::fs::create_dir_all(parent).map_err(|error| {
                crate::folder_write::Folder::new(kind, root).describe(
                    requested,
                    requested_rel,
                    error,
                    String::from,
                )
            })?;
        }
    }
    let target = match portable_collision(requested)? {
        None => requested.to_path_buf(),
        Some(_existing) => match strategy {
            FileConflictStrategy::Error => {
                let suggestion = unique_destination(requested, is_dir)?;
                return Ok(CreateFileResult::Conflict {
                    destination: requested_rel.to_string(),
                    suggested_destination: rel_slash(root, &suggestion),
                    generation: 0,
                });
            }
            FileConflictStrategy::KeepBoth => unique_destination(requested, is_dir)?,
            FileConflictStrategy::Replace => {
                return Err("creating cannot replace an existing file or folder".to_string());
            }
        },
    };
    // OS-level exclusive create: the collision check above cannot see a file
    // that a cloud-sync client or another process drops in between check and
    // write, so the write itself must refuse to replace. An AlreadyExists
    // race resolves as the same structured conflict as a detected collision.
    let created = if is_dir {
        std::fs::create_dir(&target)
    } else {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map(|_| ())
    };
    match created {
        Ok(()) => Ok(CreateFileResult::Created {
            path: rel_slash(root, &target),
            generation: 0,
        }),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let suggestion = unique_destination(&target, is_dir)?;
            Ok(CreateFileResult::Conflict {
                destination: rel_slash(root, &target),
                suggested_destination: rel_slash(root, &suggestion),
                generation: 0,
            })
        }
        Err(error) => Err(crate::folder_write::Folder::new(kind, root).describe(
            &target,
            &rel_slash(root, &target),
            error,
            String::from,
        )),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct FileMutationResult {
    pub generation: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CopyFileResult {
    pub path: String,
    pub generation: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ImportPathsResult {
    pub paths: Vec<String>,
    pub generation: u64,
}

#[derive(Serialize)]
pub struct ProjectExportInfo {
    pub date: f64,
    pub filename: String,
    pub path: String,
    pub format: String,
}

#[derive(Serialize)]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
    pub main_doc: String,
    pub engine: String,
    pub kind: String,
    pub created_at: f64,
    pub updated_at: f64,
    pub color: String,
    pub has_preview: bool,
    pub exports: Vec<ProjectExportInfo>,
    pub forked_from: Option<String>,
    pub recovery_pending: bool,
    pub location: crate::project_availability::ProjectLocationInfo,
    pub last_opened_at: f64,
    pub shared: Option<crate::collab::share::ProjectSharing>,
    pub imported_from: Option<String>,
    pub related_project: Option<String>,
    pub loose_file: bool,
}

fn imported_service(extra: &HashMap<String, serde_json::Value>) -> Option<String> {
    let service = extra.get("importedFrom")?.get("service")?.as_str()?;
    let known = !service.is_empty()
        && service.len() <= 32
        && service
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    known.then(|| service.to_string())
}

pub fn read_meta(project_id: &str) -> Result<ProjectMeta, String> {
    let route = crate::project_manifest::route_project(project_id)?;
    read_routed_meta(project_id, &route)
}

fn folder_name(location: &ProjectLocation) -> Option<String> {
    location
        .root
        .file_name()
        .map(|name| oleafly_core::project_title::cleaned_name(&name.to_string_lossy()))
}

fn linked_fallback_name(project_id: &str, location: &ProjectLocation) -> String {
    let detected = match crate::linked_registry::cached_membership(project_id) {
        Ok(crate::linked_registry::Membership::Active(member)) => member
            .record
            .detected_title
            .filter(|title| !title.trim().is_empty()),
        _ => None,
    };
    detected
        .or_else(|| folder_name(location))
        .unwrap_or_else(|| project_id.to_string())
}

fn missing_project_meta(project_id: &str, location: &ProjectLocation) -> ProjectMeta {
    let name = match location.kind {
        ProjectKind::Library => project_id.to_string(),
        ProjectKind::Linked => linked_fallback_name(project_id, location),
    };
    ProjectMeta {
        dictionary_locale: None,
        name,
        main_doc: default_main_doc(),
        engine: engine_for_new_project(&default_main_doc()).unwrap_or_else(|_| default_engine()),
        color: String::new(),
        kind: String::new(),
        exports: Vec::new(),
        hidden: false,
        forked_from: None,
        tex: None,
        tex_flavor: None,
        typst: None,
        latex_build: None,
        allow_shell_escape: false,
        checkpoints: oleafly_core::CheckpointPolicy::default(),
        pdf_sync: None,
        extra: HashMap::new(),
    }
}

fn read_routed_meta(project_id: &str, route: &Route) -> Result<ProjectMeta, String> {
    let location = route.location();
    let path = location.manifest_path();
    let mut meta = if path.exists() {
        let bytes =
            std::fs::read(&path).map_err(|e| format!("failed to read project.json: {e}"))?;
        parse_project_meta(&bytes)?
    } else {
        missing_project_meta(project_id, location)
    };
    if let Route::Split { location, folder } = route {
        merge_folder_fields(location, &mut meta, folder);
    }
    if location.kind == ProjectKind::Linked {
        if let Some(name) = linked_display_name_override(project_id) {
            meta.name = name;
        } else if meta.name.trim().is_empty() {
            meta.name = linked_fallback_name(project_id, location);
        }
    }
    meta.allow_shell_escape =
        project_runs_code(&meta) && shell_escape_trusted(project_id).unwrap_or(false);
    Ok(meta)
}

fn merge_folder_fields(
    location: &ProjectLocation,
    meta: &mut ProjectMeta,
    folder: &crate::project_manifest::FolderFields,
) {
    if let Some(name) = &folder.name {
        meta.name.clone_from(name);
    }
    let usable = |main: &str| {
        crate::sandbox::resolve_within(&location.root, main).is_ok_and(|path| path.is_file())
    };
    let declared = crate::sandbox::resolve_within(&location.root, &folder.main_doc).is_ok();
    if usable(&folder.main_doc) || (declared && !usable(&meta.main_doc)) {
        meta.main_doc.clone_from(&folder.main_doc);
    }
    meta.engine = folder
        .engine
        .clone()
        .filter(|engine| crate::document_engine::engine_for(engine, &meta.main_doc).is_ok())
        .or_else(|| engine_for_new_project(&meta.main_doc).ok())
        .unwrap_or_else(default_engine);
    meta.tex_flavor = validate_tex_flavor(&meta.engine, folder.tex_flavor.as_deref())
        .ok()
        .flatten();
    meta.typst = declared_typst(folder);
    meta.dictionary_locale.clone_from(&folder.dictionary_locale);
    match &folder.writing {
        Some(writing) => {
            meta.extra.insert(WRITING_KEY.to_owned(), writing.clone());
        }
        None => {
            meta.extra.remove(WRITING_KEY);
        }
    }
}

fn declared_typst(
    folder: &crate::project_manifest::FolderFields,
) -> Option<oleafly_core::TypstSpec> {
    folder
        .typst
        .clone()
        .and_then(|value| serde_json::from_value(value).ok())
}

pub(crate) fn parse_project_meta(bytes: &[u8]) -> Result<ProjectMeta, String> {
    let mut meta: ProjectMeta =
        serde_json::from_slice(bytes).map_err(|e| format!("invalid project.json: {e}"))?;
    if meta.main_doc.is_empty() {
        meta.main_doc = default_main_doc();
    }
    if meta.engine.is_empty() {
        meta.engine = default_engine();
    }
    normalize_loaded_tex_flavor(&mut meta)?;
    Ok(meta)
}

fn normalize_loaded_tex_flavor(meta: &mut ProjectMeta) -> Result<(), String> {
    if meta.engine != "latexmk" {
        meta.tex_flavor = None;
        meta.allow_shell_escape = false;
        return Ok(());
    }
    meta.tex_flavor = validate_tex_flavor(&meta.engine, meta.tex_flavor.as_deref())
        .map_err(|error| format!("invalid project.json: {error}"))?;
    Ok(())
}

#[derive(Clone, Copy)]
enum MetaWrite<'a> {
    Explicit(&'a [&'a str]),
    Device,
}

const MAIN_DOCUMENT_FIELDS: &[&str] = &["main_doc", "engine"];
const ENGINE_FIELDS: &[&str] = &["engine", "tex_flavor", "typst"];
const DICTIONARY_FIELDS: &[&str] = &["dictionary_locale"];
const WRITING_KEY: &str = "writing";
const WRITING_FIELDS: &[&str] = &[WRITING_KEY];
const WRITING_SETTINGS_LIMIT: usize = 256 * 1024;
const SHARED_SETTING_FIELDS: &[&str] = &[
    "main_doc",
    "engine",
    "tex_flavor",
    "typst",
    "dictionary_locale",
];

pub(crate) fn follow_shared_settings<T>(
    project_id: &str,
    follow: impl FnOnce(&mut ProjectMeta) -> Result<(T, bool), String>,
) -> Result<(T, Option<ProjectMeta>), String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        let (outcome, changed) = follow(&mut meta)?;
        if !changed {
            return Ok((outcome, None));
        }
        write_chosen_meta(project_id, &meta, SHARED_SETTING_FIELDS)?;
        Ok((outcome, Some(read_meta(project_id)?)))
    })
}

pub fn write_meta(project_id: &str, meta: &ProjectMeta) -> Result<(), String> {
    write_chosen_meta(project_id, meta, &[])
}

fn write_chosen_meta(project_id: &str, meta: &ProjectMeta, chosen: &[&str]) -> Result<(), String> {
    let route = crate::project_manifest::route_project(project_id)?;
    write_routed_meta(project_id, &route, meta, MetaWrite::Explicit(chosen))
}

pub(crate) fn write_device_meta(project_id: &str, meta: &ProjectMeta) -> Result<(), String> {
    let route = crate::project_manifest::route_project(project_id)?;
    write_routed_meta(project_id, &route, meta, MetaWrite::Device)
}

fn write_routed_meta(
    project_id: &str,
    route: &Route,
    meta: &ProjectMeta,
    intent: MetaWrite<'_>,
) -> Result<(), String> {
    if !meta.exports.is_empty() {
        let _ = keep_export_history(project_id, meta.exports.clone());
    }
    let written = write_routed_meta_now(project_id, route, meta, intent);
    match route {
        Route::Library(_) => crate::note_index::meta_written(project_id, meta),
        _ => crate::note_index::invalidate(),
    }
    written
}

fn write_routed_meta_now(
    project_id: &str,
    route: &Route,
    meta: &ProjectMeta,
    intent: MetaWrite<'_>,
) -> Result<(), String> {
    if let (Route::Split { location, folder }, MetaWrite::Explicit(chosen)) = (route, intent) {
        let effective = read_routed_meta(project_id, route)?;
        let mut changes = shared_field_changes(&effective, folder, meta, chosen);
        if changes.iter().any(|change| {
            matches!(
                change,
                crate::project_manifest::FieldChange::Set("main_doc", _)
            )
        }) {
            changes.extend(compile_dir_change(
                &location.root,
                folder.compile_dir.as_deref(),
                &folder.main_doc,
                &meta.main_doc,
            ));
        }
        if !changes.is_empty() {
            crate::project_manifest::write_folder_fields(&location.root, &changes).map_err(
                |failure| {
                    crate::folder_write::Folder::of(location).describe(
                        &location.root.join(crate::project_location::MANIFEST_FILE),
                        crate::project_location::MANIFEST_FILE,
                        failure,
                        String::from,
                    )
                },
            )?;
        }
    }
    let path = route.location().manifest_path();
    match route {
        Route::Library(location) => {
            write_meta_at_if_changed(&path, &library_meta_to_write(&location.root, &path, meta))
        }
        Route::Sidecar { .. } => write_meta_at_if_changed(&path, &linked_meta_to_write(meta, None)),
        Route::Split { folder, .. } => {
            write_meta_at_if_changed(&path, &linked_meta_to_write(meta, folder.name.as_deref()))
        }
    }
    .map(|_| ())
}

fn linked_meta_to_write<'a>(
    meta: &'a ProjectMeta,
    declared_name: Option<&str>,
) -> std::borrow::Cow<'a, ProjectMeta> {
    let name = declared_name.unwrap_or_default();
    if meta.name == name {
        return std::borrow::Cow::Borrowed(meta);
    }
    let mut next = meta.clone();
    name.clone_into(&mut next.name);
    std::borrow::Cow::Owned(next)
}

fn library_meta_to_write<'a>(
    root: &Path,
    manifest: &Path,
    meta: &'a ProjectMeta,
) -> std::borrow::Cow<'a, ProjectMeta> {
    use crate::project_manifest::FieldChange;
    use std::borrow::Cow;
    let Some(declared) = meta
        .extra
        .get("compile_dir")
        .and_then(serde_json::Value::as_str)
    else {
        return Cow::Borrowed(meta);
    };
    let Some(stored_main) = std::fs::read(manifest)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<ProjectMeta>(&bytes).ok())
        .map(|stored| stored.main_doc)
        .filter(|stored| *stored != meta.main_doc)
    else {
        return Cow::Borrowed(meta);
    };
    let Some(change) = compile_dir_change(root, Some(declared), &stored_main, &meta.main_doc)
    else {
        return Cow::Borrowed(meta);
    };
    let mut next = meta.clone();
    match change {
        FieldChange::Set(key, directory) => {
            next.extra.insert(key.to_owned(), directory.into());
        }
        FieldChange::SetValue(key, value) => {
            next.extra.insert(key.to_owned(), value);
        }
        FieldChange::Remove(key) => {
            next.extra.remove(key);
        }
    }
    Cow::Owned(next)
}

fn compile_dir_change(
    root: &Path,
    declared_dir: Option<&str>,
    declared_main: &str,
    main_doc: &str,
) -> Option<crate::project_manifest::FieldChange> {
    use crate::project_manifest::FieldChange;
    let directory = declared_dir?;
    let renamed = !root.join(declared_main).exists();
    let automatic = oleafly_core::compile_dir_for(declared_main).as_deref() == Some(directory);
    if renamed && !automatic {
        let real = |directory: &str| {
            std::fs::symlink_metadata(root.join(directory)).is_ok_and(|metadata| metadata.is_dir())
        };
        let holds_main =
            |directory: &str| Path::new(main_doc).starts_with(directory) && real(directory);
        if holds_main(directory) {
            return None;
        }
        let moved = (!real(directory))
            .then(|| declared_main.strip_prefix(directory)?.strip_prefix('/'))
            .flatten()
            .and_then(|inside| main_doc.strip_suffix(inside)?.strip_suffix('/'))
            .filter(|moved| holds_main(moved));
        if let Some(moved) = moved {
            return Some(FieldChange::Set("compile_dir", moved.to_owned()));
        }
    }
    Some(FieldChange::Remove("compile_dir"))
}

fn shared_field_changes(
    effective: &ProjectMeta,
    declared: &crate::project_manifest::FolderFields,
    next: &ProjectMeta,
    chosen: &[&str],
) -> Vec<crate::project_manifest::FieldChange> {
    use crate::project_manifest::FieldChange;
    let engine_name =
        |engine: &str| oleafly_core::Engine::named(engine).map(oleafly_core::Engine::manifest_name);
    let differs = |key: &str, from_effective: bool, from_declared: bool| {
        from_effective || (from_declared && chosen.contains(&key))
    };
    let text = |key: &'static str, changed: bool, after: &str| {
        changed.then(|| FieldChange::Set(key, after.to_owned()))
    };
    let optional = |key: &'static str, changed: bool, after: &Option<String>| {
        changed.then(|| {
            after.clone().map_or(FieldChange::Remove(key), |value| {
                FieldChange::Set(key, value)
            })
        })
    };
    let declared_flavor = declared
        .tex_flavor
        .as_deref()
        .filter(|flavor| *flavor != "auto");
    let typst = differs(
        "typst",
        effective.typst != next.typst,
        declared_typst(declared) != next.typst,
    )
    .then(|| match &next.typst {
        Some(spec) => serde_json::to_value(spec)
            .ok()
            .map(|value| FieldChange::SetValue("typst", value)),
        None => Some(FieldChange::Remove("typst")),
    })
    .flatten();
    [
        text("name", effective.name != next.name, &next.name),
        text(
            "main_doc",
            differs(
                "main_doc",
                effective.main_doc != next.main_doc,
                declared.main_doc != next.main_doc,
            ),
            &next.main_doc,
        ),
        text(
            "engine",
            differs(
                "engine",
                effective.engine != next.engine,
                engine_name(declared.engine.as_deref().unwrap_or_default())
                    != engine_name(&next.engine),
            ),
            &next.engine,
        ),
        optional(
            "tex_flavor",
            differs(
                "tex_flavor",
                effective.tex_flavor != next.tex_flavor,
                declared_flavor != next.tex_flavor.as_deref(),
            ),
            &next.tex_flavor,
        ),
        typst,
        optional(
            "dictionary_locale",
            effective.dictionary_locale != next.dictionary_locale,
            &next.dictionary_locale,
        ),
        differs(
            WRITING_KEY,
            effective.extra.get(WRITING_KEY) != next.extra.get(WRITING_KEY),
            declared.writing.as_ref() != next.extra.get(WRITING_KEY),
        )
        .then(|| match next.extra.get(WRITING_KEY) {
            Some(value) => FieldChange::SetValue(WRITING_KEY, value.clone()),
            None => FieldChange::Remove(WRITING_KEY),
        }),
    ]
    .into_iter()
    .flatten()
    .collect()
}

fn refresh_linked_mirror(project_id: &str) -> Result<bool, String> {
    if !matches!(
        crate::project_manifest::route_project(project_id)?,
        Route::Split { .. }
    ) {
        return Ok(false);
    }
    let Some(_worktree) = crate::worktree_lock::ProjectWorktreeLock::try_exclusive(project_id)?
    else {
        return Ok(false);
    };
    with_project_metadata_lock_held(project_id, || {
        let route = crate::project_manifest::route_project(project_id)?;
        let meta = read_routed_meta(project_id, &route)?;
        write_routed_meta(project_id, &route, &meta, MetaWrite::Device)?;
        Ok(true)
    })
}

const MAIN_DOCUMENT_CHANGED: &str =
    "The main document changed. Refresh the project and compile again.";

pub(crate) fn read_compile_meta(project_id: &str, main_doc: &str) -> Result<ProjectMeta, String> {
    read_compile_root(project_id, main_doc).map(|(meta, _)| meta)
}

pub(crate) fn read_compile_root(
    project_id: &str,
    main_doc: &str,
) -> Result<(ProjectMeta, ProjectMeta), String> {
    let meta = crate::trust::restrict_compile_meta(project_id, read_meta(project_id)?)?;
    let engine = compile_engine_for(project_id, &meta, main_doc).ok_or(MAIN_DOCUMENT_CHANGED)?;
    let root = if engine == meta.engine {
        meta.clone()
    } else {
        ProjectMeta {
            main_doc: main_doc.to_owned(),
            engine,
            tex_flavor: None,
            allow_shell_escape: false,
            ..meta.clone()
        }
    };
    Ok((meta, root))
}

fn compile_engine_for(project_id: &str, meta: &ProjectMeta, main_doc: &str) -> Option<String> {
    if meta.main_doc == main_doc {
        return Some(meta.engine.clone());
    }
    let format = oleafly_core::SourceFamily::of(main_doc)?;
    if oleafly_core::SourceFamily::of(&meta.main_doc) == Some(format) {
        if !same_format_root(project_id, meta, main_doc) {
            return None;
        }
        return main_document_engine(project_id, &meta.engine, main_doc).ok();
    }
    if !resolve(project_id, main_doc).is_ok_and(|path| path.is_file()) {
        return None;
    }
    let engine = engine_for_main_document(&meta.engine, main_doc).ok()?;
    Some(detected_notebook_engine(project_id, main_doc, engine))
}

fn same_format_root(project_id: &str, meta: &ProjectMeta, main_doc: &str) -> bool {
    crate::document_engine::engine_for(&meta.engine, main_doc).is_ok()
        && resolve(project_id, main_doc).is_ok_and(|path| path.is_file())
}

fn exports_with_project_engine(project_id: &str, meta: &ProjectMeta, main_doc: &str) -> bool {
    meta.main_doc == main_doc
        || compile_engine_for(project_id, meta, main_doc).as_deref() == Some(meta.engine.as_str())
}

pub(crate) fn ensure_compile_meta_unchanged(
    project_id: &str,
    main_doc: &str,
    started: &ProjectMeta,
) -> Result<(), String> {
    let current = read_compile_meta(project_id, main_doc)?;
    if current.main_doc != started.main_doc || current.engine != started.engine {
        return Err(MAIN_DOCUMENT_CHANGED.into());
    }
    Ok(())
}

fn project_meta_disk_value(meta: &ProjectMeta) -> Result<serde_json::Value, String> {
    let mut disk_meta = serde_json::to_value(meta).map_err(|e| e.to_string())?;
    disk_meta
        .as_object_mut()
        .ok_or("project metadata did not serialize as an object")?
        .remove("allow_shell_escape");
    Ok(disk_meta)
}

fn write_meta_value_at(path: &Path, disk_meta: &serde_json::Value) -> Result<(), String> {
    let written = write_meta_value_quietly(path, disk_meta);
    crate::note_index::invalidate();
    written
}

fn write_meta_value_quietly(path: &Path, disk_meta: &serde_json::Value) -> Result<(), String> {
    let s = serde_json::to_string_pretty(disk_meta).map_err(|e| e.to_string())?;
    atomic_write(path, s.as_bytes()).map_err(|e| format!("failed to write project.json: {e}"))
}

pub(crate) fn write_meta_at(path: &Path, meta: &ProjectMeta) -> Result<(), String> {
    write_meta_value_at(path, &project_meta_disk_value(meta)?)
}

fn stored_meta_matches(path: &Path, disk_meta: &serde_json::Value) -> bool {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<ProjectMeta>(&bytes).ok())
        .filter(|stored| stored.exports.is_empty())
        .and_then(|stored| project_meta_disk_value(&stored).ok())
        .is_some_and(|stored| stored == *disk_meta)
}

fn write_meta_at_if_changed(path: &Path, meta: &ProjectMeta) -> Result<bool, String> {
    let disk_meta = project_meta_disk_value(meta)?;
    if stored_meta_matches(path, &disk_meta) {
        return Ok(false);
    }
    write_meta_value_quietly(path, &disk_meta)?;
    Ok(true)
}

/// Relative path from `root` to `path`, always with forward-slash separators.
/// On Windows `to_string_lossy` yields backslashes; the frontend builds the file
/// tree and matches SyncTeX files by splitting on "/", so paths must be
/// normalized here or subfolders won't nest and lookups mismatch on Windows.
pub(crate) fn rel_slash(root: &Path, path: &Path) -> String {
    let relative = path.strip_prefix(root).unwrap_or(path);
    normalize_relative(relative)
        .unwrap_or_else(|| relative.to_string_lossy().into_owned())
        .replace('\\', "/")
}

pub(crate) const MAX_WALK_DEPTH: usize = 64;
const MAX_IMPORT_ENTRIES: usize = 5000;

fn walk(
    root: &Path,
    dir: &Path,
    out: &mut Vec<FileEntry>,
    unreadable: &mut Vec<(String, String)>,
    depth: usize,
) -> Result<(), String> {
    if depth >= MAX_WALK_DEPTH {
        return Ok(());
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if depth > 0 => {
            let relative = rel_slash(root, dir);
            if let Some(entry) = out.last_mut().filter(|entry| entry.path == relative) {
                entry.unreadable = true;
            }
            unreadable.push((relative, error.to_string()));
            return Ok(());
        }
        Err(error) => return Err(error.to_string()),
    };
    let mut items: Vec<_> = entries.filter_map(Result::ok).collect();
    items.sort_by_key(std::fs::DirEntry::file_name);
    for entry in items {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str == ".oleafly"
            || name_str == ".git"
            || oleafly_core::exclude::is_calepin_entry_name(&name_str)
        {
            continue;
        }
        let ft = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        out.push(FileEntry::new(rel_slash(root, &path), ft.is_dir()));
        if ft.is_dir() {
            walk(root, &path, out, unreadable, depth + 1)?;
        }
    }
    Ok(())
}

fn log_unreadable_project_folders(project_id: &str, folders: &[(String, String)]) {
    static LOGGED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    let logged = LOGGED.get_or_init(|| Mutex::new(HashSet::new()));
    for (folder, error) in folders {
        let first = {
            let mut logged = lock_unpoisoned(logged);
            logged.len() < 1024 && logged.insert(format!("{project_id}/{folder}"))
        };
        if first {
            let _ = append_app_log(format!(
                "Skipping unreadable folder {folder:?} in project {project_id:?}: {error}"
            ));
        }
    }
}

#[derive(Serialize)]
pub struct FileTreeListing {
    pub entries: Vec<FileEntry>,
    pub truncated: bool,
}

#[tauri::command]
pub async fn list_file_tree(project_id: String) -> Result<FileTreeListing, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<FileTreeListing, String> {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let location = crate::project_location::locate(&project_id)?;
        if location.kind == ProjectKind::Linked {
            let listing = crate::folder_listing::list_linked_folder(
                &location.root,
                crate::folder_listing::LINKED_LISTING_LIMIT,
            )?;
            log_unreadable_project_folders(&project_id, &listing.unreadable);
            return Ok(FileTreeListing {
                entries: listing.entries,
                truncated: listing.truncated,
            });
        }
        let root = location.root;
        let mut out = Vec::new();
        let mut unreadable = Vec::new();
        walk(&root, &root, &mut out, &mut unreadable, 0)?;
        log_unreadable_project_folders(&project_id, &unreadable);
        Ok(FileTreeListing {
            entries: out,
            truncated: false,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_files(project_id: String) -> Result<Vec<FileEntry>, String> {
    Ok(list_file_tree(project_id).await?.entries)
}

const MAX_EXISTENCE_CHECKS: usize = 2_000;

#[tauri::command]
pub async fn existing_project_files(
    project_id: String,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<String>, String> {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let location = crate::project_location::locate(&project_id)?;
        Ok(paths
            .into_iter()
            .take(MAX_EXISTENCE_CHECKS)
            .filter(|path| {
                crate::sandbox::resolve_readable_at(&location, path)
                    .is_ok_and(|resolved| resolved.is_file())
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

const MCP_LIST_RESULT_LIMIT: usize = 2_000;
const MCP_LIST_ENTRY_SCAN_LIMIT: usize = 10_000;
pub(crate) const MCP_SCAN_DEADLINE: std::time::Duration = std::time::Duration::from_secs(2);

pub(crate) struct BoundedFileList {
    pub entries: Vec<FileEntry>,
    pub scanned_entries: usize,
    pub truncated: bool,
}

#[derive(Clone, Copy)]
struct FileListLimits {
    max_results: usize,
    max_entries: usize,
    deadline: std::time::Instant,
}

pub(crate) struct ScanCancellation {
    cancelled: Arc<AtomicBool>,
    armed: bool,
}

impl ScanCancellation {
    pub(crate) fn new() -> (Self, Arc<AtomicBool>) {
        let cancelled = Arc::new(AtomicBool::new(false));
        (
            Self {
                cancelled: Arc::clone(&cancelled),
                armed: true,
            },
            cancelled,
        )
    }

    pub(crate) fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for ScanCancellation {
    fn drop(&mut self) {
        if self.armed {
            self.cancelled.store(true, Ordering::Release);
        }
    }
}

pub(crate) fn scan_should_stop(cancelled: &AtomicBool, deadline: std::time::Instant) -> bool {
    cancelled.load(Ordering::Acquire) || std::time::Instant::now() >= deadline
}

fn bounded_list_walk(
    root: &Path,
    dir: &Path,
    out: &mut BoundedFileList,
    limits: FileListLimits,
    cancelled: &AtomicBool,
    depth: usize,
) -> Result<(), String> {
    if scan_should_stop(cancelled, limits.deadline)
        || out.entries.len() >= limits.max_results
        || out.scanned_entries >= limits.max_entries
    {
        out.truncated = true;
        return Ok(());
    }
    if depth >= MAX_WALK_DEPTH {
        out.truncated = true;
        return Ok(());
    }

    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) if depth > 0 => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    let mut items = Vec::new();
    for entry in entries {
        if scan_should_stop(cancelled, limits.deadline) || out.scanned_entries >= limits.max_entries
        {
            out.truncated = true;
            break;
        }
        out.scanned_entries += 1;
        if let Ok(entry) = entry {
            items.push(entry);
        }
    }
    items.sort_by_key(std::fs::DirEntry::file_name);
    for entry in items {
        if scan_should_stop(cancelled, limits.deadline) || out.entries.len() >= limits.max_results {
            out.truncated = true;
            break;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name == ".oleafly" || name == ".git" {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(file_type) if !file_type.is_symlink() => file_type,
            _ => continue,
        };
        let path = entry.path();
        out.entries
            .push(FileEntry::new(rel_slash(root, &path), file_type.is_dir()));
        if file_type.is_dir() {
            bounded_list_walk(root, &path, out, limits, cancelled, depth + 1)?;
            if out.truncated {
                break;
            }
        }
    }
    Ok(())
}

pub(crate) async fn list_files_bounded(project_id: String) -> Result<BoundedFileList, String> {
    let (mut cancellation, cancelled) = ScanCancellation::new();
    let limits = FileListLimits {
        max_results: MCP_LIST_RESULT_LIMIT,
        max_entries: MCP_LIST_ENTRY_SCAN_LIMIT,
        deadline: std::time::Instant::now() + MCP_SCAN_DEADLINE,
    };
    let result =
        tauri::async_runtime::spawn_blocking(move || -> Result<BoundedFileList, String> {
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
            let root = paths::project_dir(&project_id)?;
            let mut out = BoundedFileList {
                entries: Vec::new(),
                scanned_entries: 0,
                truncated: false,
            };
            bounded_list_walk(&root, &root, &mut out, limits, &cancelled, 0)?;
            Ok(out)
        })
        .await
        .map_err(|e| e.to_string())?;
    cancellation.disarm();
    result
}

#[tauri::command]
pub async fn read_file(
    project_id: String,
    path: String,
    allow_missing: Option<bool>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !allow_missing.unwrap_or(false) {
            return read_file_blocking(&project_id, &path);
        }
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        read_text_file(&crate::sandbox::resolve_readable(&project_id, &path)?, true)
    })
    .await
    .map_err(|error| format!("failed to read file: {error}"))?
}

pub(crate) fn read_file_blocking(project_id: &str, path: &str) -> Result<String, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let p = crate::sandbox::resolve_readable(project_id, path)?;
    read_text_file(&p, false)
}

fn read_text_file(path: &Path, allow_missing: bool) -> Result<String, String> {
    match std::fs::read(path) {
        Ok(bytes) => decode_editable_text(bytes),
        Err(error) if allow_missing && error.kind() == std::io::ErrorKind::NotFound => {
            Ok(String::new())
        }
        Err(error) => Err(format!("Could not read {}: {error}", path.display())),
    }
}

fn decode_editable_text(bytes: Vec<u8>) -> Result<String, String> {
    String::from_utf8(bytes).map_err(|_| {
        "This file uses an unsupported text encoding. Save a copy as UTF-8 before editing it in Oleafly. The original file has not been changed.".into()
    })
}

pub(crate) fn read_file_limited(
    project_id: &str,
    path: &str,
    max_bytes: usize,
) -> Result<String, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let resolved = resolve(project_id, path)?;
    read_utf8_limited(&resolved, max_bytes)
        .map_err(|error| format!("failed to read {path}: {error}"))
}

fn read_utf8_limited(path: &Path, max_bytes: usize) -> Result<String, String> {
    use std::io::Read;

    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let mut bytes = Vec::with_capacity(max_bytes.min(64 * 1024));
    file.take(max_bytes.saturating_add(1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > max_bytes {
        return Err(format!("file exceeds the {max_bytes}-byte read limit"));
    }
    decode_editable_text(bytes)
}

#[cfg(test)]
mod imported_service_tests {
    use super::imported_service;
    use std::collections::HashMap;

    fn extra(value: serde_json::Value) -> HashMap<String, serde_json::Value> {
        HashMap::from([("importedFrom".to_string(), value)])
    }

    #[test]
    fn names_the_service_a_project_was_imported_from() {
        let origin = serde_json::json!({ "service": "overleaf", "server": "https://www.overleaf.com", "projectId": "abc" });
        assert_eq!(
            imported_service(&extra(origin)).as_deref(),
            Some("overleaf")
        );
        assert_eq!(imported_service(&HashMap::new()), None);
        assert_eq!(
            imported_service(&extra(serde_json::json!({ "service": 3 }))),
            None
        );
        assert_eq!(
            imported_service(&extra(serde_json::json!({ "service": "" }))),
            None
        );
        assert_eq!(
            imported_service(&extra(serde_json::json!({ "service": "Over leaf" }))),
            None
        );
        assert_eq!(
            imported_service(&extra(serde_json::json!({ "service": "x".repeat(33) }))),
            None
        );
    }
}

#[cfg(test)]
mod bounded_read_tests {
    use super::read_utf8_limited;

    #[test]
    fn optional_text_reads_only_treat_absent_files_as_empty() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("references.bib");
        assert!(super::read_text_file(&path, false).is_err());
        assert_eq!(super::read_text_file(&path, true).unwrap(), "");
        std::fs::write(&path, b"@book{old,title={caf\xe9}}").unwrap();
        assert!(super::read_text_file(&path, true).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"@book{old,title={caf\xe9}}");
        assert!(super::read_text_file(directory.path(), true).is_err());
        std::fs::write(&path, "@book{old,title={Original}}").unwrap();
        assert_eq!(
            super::read_text_file(&path, true).unwrap(),
            "@book{old,title={Original}}"
        );
    }

    #[test]
    fn limited_reads_reject_oversized_files_before_returning_content() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("bounded-read.txt");
        std::fs::write(&path, b"12345").unwrap();

        assert_eq!(read_utf8_limited(&path, 5).unwrap(), "12345");
        assert!(read_utf8_limited(&path, 4)
            .unwrap_err()
            .contains("read limit"));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_write_with_a_stale_disk_hash_is_refused_and_leaves_the_file_alone() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("main.tex");
        std::fs::write(&path, "loaded\r\n").unwrap();
        let loaded = crate::project_sources::source_hash(b"loaded\r\n");

        assert!(super::ensure_disk_unchanged(&path, Some(&loaded), "main.tex").is_ok());
        assert!(super::ensure_disk_unchanged(&path, None, "main.tex").is_ok());

        std::fs::write(&path, "agent edit\n").unwrap();
        let error = super::ensure_disk_unchanged(&path, Some(&loaded), "main.tex").unwrap_err();
        assert!(error.starts_with(super::DISK_CONFLICT));
        assert_eq!(std::fs::read(&path).unwrap(), b"agent edit\n");

        let missing = directory.path().join("deleted.tex");
        assert!(super::ensure_disk_unchanged(&missing, Some(&loaded), "deleted.tex").is_ok());
    }

    #[test]
    fn legacy_encoded_text_cannot_enter_an_editable_buffer_lossily() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("IEEEfull.bib");
        std::fs::write(&path, b"author = {M\xFCller}").unwrap();

        assert!(read_utf8_limited(&path, 1024)
            .unwrap_err()
            .contains("UTF-8"));
        assert!(super::decode_editable_text(std::fs::read(&path).unwrap()).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"author = {M\xFCller}");
        let _ = std::fs::remove_file(path);
    }
}

const MAX_COORDINATED_PROJECTS: usize = 128;
const MAX_PENDING_MUTATIONS_PER_PROJECT: usize = 256;
const MAX_TRACKED_MUTATION_SCOPES: usize = 16_384;
static NEXT_MUTATION_GENERATION: AtomicU64 = AtomicU64::new(1);

fn current_mutation_watermark() -> u64 {
    NEXT_MUTATION_GENERATION
        .load(Ordering::Acquire)
        .saturating_sub(1)
}

fn portable_scope_path(path: String) -> String {
    path.split('/')
        .map(|component| component.to_lowercase())
        .collect::<Vec<_>>()
        .join("/")
}

#[derive(Clone, Debug, Hash, PartialEq, Eq)]
struct MutationScope {
    path: String,
    descendants: bool,
}

impl MutationScope {
    fn file(path: String) -> Self {
        Self {
            path: portable_scope_path(path),
            descendants: false,
        }
    }

    fn subtree(path: String) -> Self {
        Self {
            path: portable_scope_path(path),
            descendants: true,
        }
    }

    fn intersects(&self, other: &Self) -> bool {
        self.path == other.path
            || (self.descendants && path_is_within(&other.path, &self.path))
            || (other.descendants && path_is_within(&self.path, &other.path))
    }
}

fn path_is_within(path: &str, root: &str) -> bool {
    root.is_empty()
        || path
            .strip_prefix(root)
            .is_some_and(|suffix| suffix.starts_with('/'))
}

const MANAGED_METADATA_CHANGE: &str =
    "project.json is managed by Oleafly and cannot be changed as a project file";

fn normalize_mutation_path(path: &str, allow_root: bool) -> Result<String, String> {
    let path_value = Path::new(path);
    if path.contains('\\')
        || path_value.is_absolute()
        || path_value.components().any(|component| {
            matches!(
                component,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
    {
        return Err(format!("illegal path: {path}"));
    }
    let normalized = normalize_relative(path_value)
        .ok_or_else(|| format!("illegal path: {path}"))?
        .replace('\\', "/");
    if !allow_root && normalized.is_empty() {
        return Err("a project file path must not be empty".into());
    }
    Ok(normalized)
}

fn refuse_internal_mutation_path(
    normalized: String,
    manifest_managed: bool,
) -> Result<String, String> {
    if manifest_managed {
        return Err(MANAGED_METADATA_CHANGE.into());
    }
    if reserved_project_internal_path(&normalized) {
        return Err(
            ".git and .oleafly are managed internally and cannot be changed as project files"
                .into(),
        );
    }
    Ok(normalized)
}

fn mutation_relative_path(
    project_id: &str,
    path: &str,
    allow_root: bool,
) -> Result<String, String> {
    let normalized = normalize_mutation_path(path, allow_root)?;
    let managed = crate::project_manifest::project_root_file_is_managed(project_id, &normalized)?;
    refuse_internal_mutation_path(normalized, managed)
}

fn refuse_name_windows_cannot_store(path: &str) -> Result<(), String> {
    path.split(['/', '\\'])
        .filter(|name| !matches!(*name, "" | "." | ".."))
        .find(|name| oleafly_core::portable::windows_name(name) != *name)
        .map_or(Ok(()), |name| {
            Err(
                crate::app_error::AppError::new("project.name_not_allowed_windows")
                    .param("name", name)
                    .into(),
            )
        })
}

fn reserved_project_internal_path(path: &str) -> bool {
    path.split('/').next().is_some_and(|component| {
        component.eq_ignore_ascii_case(".git") || component.eq_ignore_ascii_case(".oleafly")
    })
}

fn mutation_parent_path(path: &str) -> String {
    path.rsplit_once('/')
        .map_or_else(String::new, |(parent, _)| parent.to_string())
}

#[derive(Default)]
struct ProjectMutationState {
    committed_generation: u64,
    compacted_through: u64,
    pending: HashMap<u64, Vec<MutationScope>>,
    committed_scopes: HashMap<MutationScope, u64>,
}

struct ProjectMutationCoordinator {
    operation: Mutex<()>,
    metadata: Mutex<()>,
    state: Mutex<ProjectMutationState>,
}

impl ProjectMutationCoordinator {
    fn new(compacted_floor: u64) -> Self {
        Self {
            operation: Mutex::new(()),
            metadata: Mutex::new(()),
            state: Mutex::new(ProjectMutationState {
                committed_generation: compacted_floor,
                compacted_through: compacted_floor,
                ..ProjectMutationState::default()
            }),
        }
    }
}

struct MutationRegistryEntry {
    coordinator: Arc<ProjectMutationCoordinator>,
    last_used: u64,
}

#[derive(Default)]
struct MutationRegistry {
    clock: u64,
    projects: HashMap<String, MutationRegistryEntry>,
}

fn mutation_registry() -> &'static Mutex<MutationRegistry> {
    static REGISTRY: OnceLock<Mutex<MutationRegistry>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(MutationRegistry::default()))
}

fn lock_unpoisoned<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn project_mutation_coordinator(
    project_id: &str,
) -> Result<Arc<ProjectMutationCoordinator>, String> {
    paths::validate_project_id(project_id)?;
    let registry_key = project_id.to_ascii_lowercase();
    let mut registry = lock_unpoisoned(mutation_registry());
    registry.clock = registry.clock.saturating_add(1);
    let now = registry.clock;
    if let Some(entry) = registry.projects.get_mut(&registry_key) {
        entry.last_used = now;
        return Ok(Arc::clone(&entry.coordinator));
    }
    if registry.projects.len() >= MAX_COORDINATED_PROJECTS {
        let eviction = registry
            .projects
            .iter()
            .filter(|(_, entry)| Arc::strong_count(&entry.coordinator) == 1)
            .min_by_key(|(_, entry)| entry.last_used)
            .map(|(project_id, _)| project_id.clone());
        let Some(eviction) = eviction else {
            return Err(format!(
                "too many projects have active file mutations (limit {MAX_COORDINATED_PROJECTS})"
            ));
        };
        registry.projects.remove(&eviction);
    }
    let coordinator = Arc::new(ProjectMutationCoordinator::new(current_mutation_watermark()));
    registry.projects.insert(
        registry_key,
        MutationRegistryEntry {
            coordinator: Arc::clone(&coordinator),
            last_used: now,
        },
    );
    Ok(coordinator)
}

fn with_project_metadata<T>(
    project_id: &str,
    operation: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::exclusive(project_id)?;
    with_project_metadata_lock_held(project_id, operation)
}

pub(crate) fn read_project_worktree<T>(
    project_id: &str,
    operation: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    paths::validate_project_id(project_id)?;
    with_project_metadata(project_id, || {
        let root = paths::project_dir(project_id)?;
        operation(&root)
    })
}

pub(crate) fn with_project_metadata_lock_held<T>(
    project_id: &str,
    operation: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let coordinator = project_mutation_coordinator(project_id)?;
    let _metadata = lock_unpoisoned(&coordinator.metadata);
    operation()
}

struct MutationAdmission {
    project_id: String,
    coordinator: Arc<ProjectMutationCoordinator>,
    generation: u64,
    scopes: Vec<MutationScope>,
    commit_scopes: Vec<MutationScope>,
    expected_generation: Option<u64>,
    allow_pending_restore_recovery: bool,
    finished: bool,
}

fn admit_mutation(
    project_id: &str,
    scopes: Vec<MutationScope>,
    expected_generation: Option<u64>,
) -> Result<MutationAdmission, String> {
    admit_mutation_with_commit(project_id, scopes.clone(), scopes, expected_generation)
}

fn admit_mutation_with_commit(
    project_id: &str,
    scopes: Vec<MutationScope>,
    commit_scopes: Vec<MutationScope>,
    expected_generation: Option<u64>,
) -> Result<MutationAdmission, String> {
    admit_mutation_with_restore_policy(
        project_id,
        scopes,
        commit_scopes,
        expected_generation,
        false,
    )
}

fn admit_restore_recovery_mutation(
    project_id: &str,
    scopes: Vec<MutationScope>,
    expected_generation: Option<u64>,
) -> Result<MutationAdmission, String> {
    admit_mutation_with_restore_policy(
        project_id,
        scopes.clone(),
        scopes,
        expected_generation,
        true,
    )
}

fn admit_mutation_with_restore_policy(
    project_id: &str,
    scopes: Vec<MutationScope>,
    commit_scopes: Vec<MutationScope>,
    expected_generation: Option<u64>,
    allow_pending_restore_recovery: bool,
) -> Result<MutationAdmission, String> {
    let coordinator = project_mutation_coordinator(project_id)?;
    let generation = NEXT_MUTATION_GENERATION
        .fetch_update(Ordering::AcqRel, Ordering::Acquire, |current| {
            current.checked_add(1)
        })
        .map_err(|_| "project mutation generation is exhausted".to_string())?;
    {
        let mut state = lock_unpoisoned(&coordinator.state);
        if state.pending.len() >= MAX_PENDING_MUTATIONS_PER_PROJECT {
            return Err(format!(
                "too many file mutations are pending for this project (limit {MAX_PENDING_MUTATIONS_PER_PROJECT})"
            ));
        }
        state.pending.insert(generation, scopes.clone());
    }
    Ok(MutationAdmission {
        project_id: project_id.to_string(),
        coordinator,
        generation,
        scopes,
        commit_scopes,
        expected_generation,
        allow_pending_restore_recovery,
        finished: false,
    })
}

fn latest_overlapping_generation(
    scopes: &HashMap<MutationScope, u64>,
    requested: &[MutationScope],
    after: u64,
) -> Option<u64> {
    scopes
        .iter()
        .filter(|(scope, generation)| {
            **generation > after
                && requested
                    .iter()
                    .any(|requested| requested.intersects(scope))
        })
        .map(|(_, generation)| *generation)
        .max()
}

fn latest_pending_overlap(
    state: &ProjectMutationState,
    requested: &[MutationScope],
    after: u64,
) -> Option<u64> {
    state
        .pending
        .iter()
        .filter(|(generation, scopes)| {
            **generation > after
                && scopes.iter().any(|scope| {
                    requested
                        .iter()
                        .any(|requested| requested.intersects(scope))
                })
        })
        .map(|(generation, _)| *generation)
        .max()
}

fn mutation_conflict(current: u64, detail: &str) -> String {
    format!("mutation conflict at generation {current}: {detail}")
}

impl MutationAdmission {
    fn preflight(&self, state: &ProjectMutationState) -> Result<(), String> {
        if self.generation <= state.compacted_through {
            return Err(mutation_conflict(
                state.committed_generation,
                "the operation was admitted before compacted mutation history",
            ));
        }
        if let Some(expected) = self.expected_generation {
            if expected > state.committed_generation {
                return Err(mutation_conflict(
                    state.committed_generation,
                    "expectedGeneration is newer than the authoritative project generation",
                ));
            }
            if expected < state.compacted_through {
                return Err(mutation_conflict(
                    state.committed_generation,
                    "the expected generation predates retained mutation history",
                ));
            }
            if latest_overlapping_generation(&state.committed_scopes, &self.scopes, expected)
                .is_some()
            {
                return Err(mutation_conflict(
                    state.committed_generation,
                    "the target changed after expectedGeneration",
                ));
            }
        }
        if latest_overlapping_generation(&state.committed_scopes, &self.scopes, self.generation)
            .is_some()
        {
            return Err(mutation_conflict(
                state.committed_generation,
                "a newer delete, rename, or write already committed",
            ));
        }
        if latest_pending_overlap(state, &self.scopes, self.generation).is_some() {
            return Err(mutation_conflict(
                state.committed_generation,
                "a newer overlapping operation is already admitted",
            ));
        }
        Ok(())
    }

    fn remove_pending(&mut self, state: &mut ProjectMutationState) {
        state.pending.remove(&self.generation);
        self.finished = true;
    }

    fn record_commit(&mut self, state: &mut ProjectMutationState) {
        state.committed_generation = state.committed_generation.max(self.generation);
        let new_scopes = self
            .commit_scopes
            .iter()
            .filter(|scope| !state.committed_scopes.contains_key(*scope))
            .count();
        if state.committed_scopes.len().saturating_add(new_scopes) > MAX_TRACKED_MUTATION_SCOPES {
            state.committed_scopes.clear();
            state.compacted_through = state.committed_generation;
        }
        for scope in &self.commit_scopes {
            state
                .committed_scopes
                .insert(scope.clone(), self.generation);
        }
        self.remove_pending(state);
    }

    fn run<T>(self, operation: impl FnOnce() -> Result<T, String>) -> Result<(T, u64), String> {
        self.run_with_change_status(|| operation().map(|value| (value, true)))
    }

    fn run_with_change_status<T>(
        self,
        operation: impl FnOnce() -> Result<(T, bool), String>,
    ) -> Result<(T, u64), String> {
        let project_id = self.project_id.clone();
        let (value, generation, changed) = self.run_locked(operation)?;
        if changed {
            crate::linked_registry::note_changed(&project_id);
        }
        Ok((value, generation))
    }

    fn run_locked<T>(
        mut self,
        operation: impl FnOnce() -> Result<(T, bool), String>,
    ) -> Result<(T, u64, bool), String> {
        let coordinator = Arc::clone(&self.coordinator);
        let _operation = lock_unpoisoned(&coordinator.operation);
        let _worktree = if self.allow_pending_restore_recovery {
            crate::worktree_lock::ProjectWorktreeLock::exclusive_for_restore_recovery(
                &self.project_id,
            )?
        } else {
            crate::worktree_lock::ProjectWorktreeLock::exclusive(&self.project_id)?
        };
        {
            let state = lock_unpoisoned(&coordinator.state);
            self.preflight(&state)?;
        }

        let (value, changed) = operation()?;
        if !changed {
            let generation = {
                let mut state = lock_unpoisoned(&coordinator.state);
                self.remove_pending(&mut state);
                state.committed_generation
            };
            return Ok((value, generation, false));
        }
        let mut state = lock_unpoisoned(&coordinator.state);
        self.record_commit(&mut state);
        Ok((value, self.generation, true))
    }
}

impl Drop for MutationAdmission {
    fn drop(&mut self) {
        if !self.finished {
            let mut state = lock_unpoisoned(&self.coordinator.state);
            state.pending.remove(&self.generation);
            self.finished = true;
        }
    }
}

#[tauri::command]
pub fn project_mutation_generation(project_id: String) -> Result<u64, String> {
    let coordinator = project_mutation_coordinator(&project_id)?;
    let generation = lock_unpoisoned(&coordinator.state).committed_generation;
    Ok(generation)
}

pub(crate) struct ProjectWorktreeMutation<T> {
    pub value: Result<T, String>,
    pub project: ProjectMeta,
    pub generation: u64,
}

pub(crate) async fn mutate_project_worktree<T, F>(
    state: &crate::state::AppState,
    project_id: String,
    expected_generation: Option<u64>,
    operation: F,
) -> Result<ProjectWorktreeMutation<T>, String>
where
    T: Send + 'static,
    F: FnOnce(&Path) -> Result<(T, bool), String> + Send + 'static,
{
    mutate_project_worktree_with_restore_policy(
        state,
        project_id,
        expected_generation,
        false,
        operation,
    )
    .await
}

pub(crate) async fn mutate_project_worktree_recovering<T, F>(
    state: &crate::state::AppState,
    project_id: String,
    expected_generation: Option<u64>,
    operation: F,
) -> Result<ProjectWorktreeMutation<T>, String>
where
    T: Send + 'static,
    F: FnOnce(&Path) -> Result<(T, bool), String> + Send + 'static,
{
    mutate_project_worktree_with_restore_policy(
        state,
        project_id,
        expected_generation,
        true,
        operation,
    )
    .await
}

async fn mutate_project_worktree_with_restore_policy<T, F>(
    state: &crate::state::AppState,
    project_id: String,
    expected_generation: Option<u64>,
    allow_pending_restore_recovery: bool,
    operation: F,
) -> Result<ProjectWorktreeMutation<T>, String>
where
    T: Send + 'static,
    F: FnOnce(&Path) -> Result<(T, bool), String> + Send + 'static,
{
    paths::validate_project_id(&project_id)?;
    crate::checkpoint_publication::cancel_project_publications(&project_id);
    let scopes = vec![MutationScope::subtree(String::new())];
    let admission = if allow_pending_restore_recovery {
        admit_restore_recovery_mutation(&project_id, scopes, expected_generation)?
    } else {
        admit_mutation(&project_id, scopes, expected_generation)?
    };
    let _compile = state.compile_lock.lock().await;
    let _figure_compile = state.figure_compile_lock.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let ((value, project), generation) = admission.run_with_change_status(|| {
            with_project_metadata_lock_held(&project_id, || {
                let root = paths::project_dir(&project_id)?;
                if allow_pending_restore_recovery {
                    crate::checkpoints::recover_interrupted_restore_lock_held(&project_id)?;
                    if crate::worktree_lock::pending_restore_marker_exists(&project_id)? {
                        return Err(
                            "Checkpoint recovery is still pending for this project.".into()
                        );
                    }
                }
                let pre_state = read_meta(&project_id)?;
                let operation =
                    crate::agent_writes::by_the_app(&project_id, &root, || operation(&root));
                if allow_pending_restore_recovery {
                    let pending = crate::worktree_lock::pending_restore_marker_exists(&project_id);
                    match pending {
                        Ok(false) => {}
                        Ok(true) => {
                            return Err(match operation.as_ref() {
                                Ok(_) => {
                                    "Checkpoint recovery is still pending after the worktree mutation."
                                        .into()
                                }
                                Err(operation_error) => format!(
                                    "{operation_error} Recovery is still pending for this project."
                                ),
                            });
                        }
                        Err(marker_error) => {
                            return Err(match operation.as_ref() {
                                Ok(_) => format!(
                                    "Could not verify Checkpoint recovery state: {marker_error}"
                                ),
                                Err(operation_error) => format!(
                                    "{operation_error} Could not verify Checkpoint recovery state: {marker_error}"
                                ),
                            });
                        }
                    }
                }
                let (mut value, changed) = match operation {
                    Ok((value, changed)) => (Ok(value), changed),
                    Err(error) => (Err(error), true),
                };
                let project = match reconcile_external_worktree_meta(&project_id, &pre_state) {
                    Ok(project) => project,
                    Err(reconcile_error) => {
                        value = Err(match value {
                            Ok(_) => format!(
                                "worktree mutation completed, but project metadata reconciliation failed: {reconcile_error}"
                            ),
                            Err(operation_error) => format!(
                                "{operation_error}. Project metadata reconciliation also failed: {reconcile_error}"
                            ),
                        });
                        pre_state
                    }
                };
                Ok(((value, project), changed))
            })
        })?;
        Ok(ProjectWorktreeMutation {
            value,
            project,
            generation,
        })
    })
    .await
    .map_err(|error| format!("worktree mutation task failed: {error}"))?
}

#[tauri::command]
pub async fn write_file<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    path: String,
    content: String,
    expected_generation: Option<u64>,
    expected_hash: Option<String>,
) -> Result<FileMutationResult, String> {
    refuse_new_shared_file(&project_id, &path)?;
    let watch = SettingsWatch::start(&project_id, is_root_manifest(&path));
    let result = write_project_file(
        project_id,
        path,
        content,
        expected_generation,
        expected_hash,
    )
    .await?;
    if let Some(watch) = watch {
        watch.publish(&app, &state, result.generation);
    }
    Ok(result)
}

async fn write_project_file(
    project_id: String,
    path: String,
    content: String,
    expected_generation: Option<u64>,
    expected_hash: Option<String>,
) -> Result<FileMutationResult, String> {
    let relative = mutation_relative_path(&project_id, &path, false)?;
    let admission = admit_mutation(
        &project_id,
        vec![MutationScope::file(relative)],
        expected_generation,
    )?;
    tauri::async_runtime::spawn_blocking(move || -> Result<FileMutationResult, String> {
        let (_, generation) = admission.run_with_change_status(|| {
            let p = resolve(&project_id, &path)?;
            ensure_disk_unchanged(&p, expected_hash.as_deref(), &path)?;
            let written = write_project_bytes(&project_id, &p, &path, content.as_bytes())?;
            Ok(((), written))
        })?;
        Ok(FileMutationResult { generation })
    })
    .await
    .map_err(|e| format!("file write task failed: {e}"))?
}

pub(crate) fn replace_project_text(
    project_id: &str,
    path: &str,
    expected_hash: &str,
    text: &str,
) -> Result<(), String> {
    let relative = mutation_relative_path(project_id, path, false)?;
    let admission = admit_mutation(project_id, vec![MutationScope::file(relative)], None)?;
    admission.run_with_change_status(|| {
        let target = resolve(project_id, path)?;
        ensure_disk_unchanged(&target, Some(expected_hash), path)?;
        let written = write_project_bytes(project_id, &target, path, text.as_bytes())?;
        Ok(((), written))
    })?;
    Ok(())
}

pub(crate) fn write_synced_pdf(project_id: &str, path: &str, bytes: &[u8]) -> Result<bool, String> {
    let relative = mutation_relative_path(project_id, path, false)?;
    let admission = admit_mutation(project_id, vec![MutationScope::file(relative)], None)?;
    let (written, _) = admission.run_with_change_status(|| {
        let target = resolve(project_id, path)?;
        let written = write_project_bytes(project_id, &target, path, bytes)?;
        Ok((written, written))
    })?;
    Ok(written)
}

pub(crate) fn update_pdf_sync(
    project_id: &str,
    change: impl FnOnce(&mut oleafly_core::pdf_sync::PdfSync),
) -> Result<ProjectMeta, String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        let mut sync = meta.pdf_sync.take().unwrap_or_default();
        change(&mut sync);
        meta.pdf_sync = Some(sync);
        write_meta(project_id, &meta)?;
        Ok(meta)
    })
}

pub(crate) fn record_online_origin(
    project_id: &str,
    origin: serde_json::Value,
) -> Result<(), String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        meta.extra.insert("importedFrom".to_string(), origin);
        write_meta(project_id, &meta)
    })
}

pub(crate) fn update_imported_from(
    project_id: &str,
    change: impl FnOnce(&mut serde_json::Value) -> bool,
) -> Result<bool, String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        let Some(record) = meta.extra.get_mut("importedFrom") else {
            return Ok(false);
        };
        if !change(record) {
            return Ok(false);
        }
        write_meta(project_id, &meta)?;
        Ok(true)
    })
}

pub(crate) fn write_project_bytes(
    project_id: &str,
    target: &Path,
    path: &str,
    bytes: &[u8],
) -> Result<bool, String> {
    let failed = |error: String| format!("failed to write {path}: {error}");
    let location =
        crate::project_location::locate(project_id).map_err(|error| failed(error.into()))?;
    if disk_bytes_match(target, bytes) {
        return Ok(false);
    }
    crate::agent_writes::app_wrote(project_id, path, bytes);
    let folder = crate::folder_write::Folder::of(&location);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| folder.describe(target, path, error, String::from))?;
    }
    if location.kind == ProjectKind::Library {
        atomic_write(target, bytes).map_err(failed)?;
        crate::folder_watch::note_own_save(target, bytes);
        if path == NOTE_FILE {
            crate::note_index::note_file_written(project_id, bytes);
        }
        crate::agent_turns::note_app_write(project_id, path);
        if crate::collab::live::wants_local_events(project_id) {
            crate::collab::live::app_wrote(project_id, path);
        }
        return Ok(true);
    }
    let backups = location.private_state_dir().join("save-backups");
    crate::sandbox::atomic_write_preserving(target, bytes, &|| {
        location.ensure_linked_state(&backups)
    })
    .map_err(|failure| folder.describe(target, path, failure, |failure| failed(failure.into())))?;
    crate::folder_watch::note_own_save(target, bytes);
    if path == NOTE_FILE {
        crate::note_index::note_file_written(project_id, bytes);
    }
    crate::agent_turns::note_app_write(project_id, path);
    Ok(true)
}

/// Writes each file that is not in the project yet, under one mutation.
/// Anything already at a path, a dangling link or a case variant included,
/// stays as it is. Returns the paths it wrote.
pub(crate) fn add_missing_project_files(
    project_id: &str,
    files: &[(String, Vec<u8>)],
) -> Result<Vec<String>, String> {
    let paths: Vec<&str> = files.iter().map(|(path, _)| path.as_str()).collect();
    crate::collab::suggesting::tree_change_refused(project_id, &paths)?;
    let mut scopes = Vec::new();
    for path in &paths {
        let relative = mutation_relative_path(project_id, path, false)?;
        let scope = MutationScope::subtree(mutation_parent_path(&relative));
        if !scopes.contains(&scope) {
            scopes.push(scope);
        }
    }
    let admission = admit_mutation(project_id, scopes, None)?;
    let (written, _generation) = admission.run_with_change_status(|| {
        let mut written = Vec::new();
        for (path, bytes) in files {
            let target = resolve(project_id, path)?;
            if std::fs::symlink_metadata(&target).is_ok() || portable_collision(&target)?.is_some()
            {
                continue;
            }
            write_project_bytes(project_id, &target, path, bytes)?;
            written.push(path.clone());
        }
        let changed = !written.is_empty();
        Ok((written, changed))
    })?;
    Ok(written)
}

fn disk_bytes_match(target: &Path, bytes: &[u8]) -> bool {
    let Ok(metadata) = std::fs::symlink_metadata(target) else {
        return false;
    };
    if !metadata.is_file() || metadata.len() != bytes.len() as u64 {
        return false;
    }
    std::fs::read(target).is_ok_and(|current| current == bytes)
}

const DISK_CONFLICT: &str = "file changed on disk";

fn ensure_disk_unchanged(
    target: &Path,
    expected_hash: Option<&str>,
    path: &str,
) -> Result<(), String> {
    let Some(expected) = expected_hash else {
        return Ok(());
    };
    match std::fs::read(target) {
        Ok(bytes) if crate::project_sources::source_hash(&bytes) != expected => Err(format!(
            "{DISK_CONFLICT}: {path} was changed outside Oleafly after it was loaded"
        )),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Could not read {path}: {error}")),
    }
}

pub(crate) struct ProjectFileWrite {
    project_id: String,
    path: String,
    admission: MutationAdmission,
}

pub(crate) fn admit_project_file_write(
    project_id: String,
    path: String,
    expected_generation: Option<u64>,
) -> Result<ProjectFileWrite, String> {
    let relative = mutation_relative_path(&project_id, &path, false)?;
    let admission = admit_mutation(
        &project_id,
        vec![MutationScope::file(relative)],
        expected_generation,
    )?;
    Ok(ProjectFileWrite {
        project_id,
        path,
        admission,
    })
}

impl ProjectFileWrite {
    pub(crate) fn write(self, bytes: &[u8]) -> Result<FileMutationResult, String> {
        let project_id = self.project_id;
        let path = self.path;
        let (_, generation) = self.admission.run_with_change_status(|| {
            let target = resolve(&project_id, &path)?;
            let written = write_project_bytes(&project_id, &target, &path, bytes)?;
            Ok(((), written))
        })?;
        Ok(FileMutationResult { generation })
    }
}

fn refuse_new_shared_file(project_id: &str, path: &str) -> Result<(), String> {
    if resolve(project_id, path).is_ok_and(|target| target.exists()) {
        return Ok(());
    }
    crate::collab::suggesting::tree_change_refused(project_id, &[path])
}

#[tauri::command(async)]
pub fn create_file(
    project_id: String,
    path: String,
    is_dir: bool,
    conflict_strategy: Option<FileConflictStrategy>,
    expected_generation: Option<u64>,
) -> Result<CreateFileResult, String> {
    crate::collab::suggesting::tree_change_refused(&project_id, &[&path])?;
    if cfg!(windows) {
        refuse_name_windows_cannot_store(&path)?;
    }
    let relative = mutation_relative_path(&project_id, &path, false)?;
    let scope = MutationScope::subtree(mutation_parent_path(&relative));
    let admission = admit_mutation(&project_id, vec![scope], expected_generation)?;
    let strategy = conflict_strategy.unwrap_or_default();
    let (result, generation) = admission.run(|| {
        let kind = crate::project_location::kind_of(&project_id).unwrap_or(ProjectKind::Library);
        let root = paths::project_dir(&project_id)?;
        let requested = resolve(&project_id, &path)?;
        create_path_in_project(kind, &root, &requested, &path, is_dir, strategy)
    })?;
    Ok(result.with_generation(generation))
}

#[tauri::command(async)]
pub fn delete_file(
    project_id: String,
    path: String,
    expected_generation: Option<u64>,
    permanent: Option<bool>,
) -> Result<FileMutationResult, String> {
    crate::collab::suggesting::tree_change_refused(&project_id, &[&path])?;
    let deleted_rel = mutation_relative_path(&project_id, &path, true)?;
    if deleted_rel.is_empty() {
        return Err("refusing to delete project root".into());
    }
    let admission = admit_mutation(
        &project_id,
        vec![MutationScope::subtree(deleted_rel.clone())],
        expected_generation,
    )?;
    let (_, generation) = admission.run(|| {
        with_project_metadata_lock_held(&project_id, || {
            let p = resolve(&project_id, &path)?;
            let meta = read_meta(&project_id)?;
            if deletion_removes_main_document(&meta.main_doc, &deleted_rel) {
                return Err(
                    "cannot delete the configured main document. Select another main document first"
                        .into(),
                );
            }
            let kind = crate::project_location::kind_of(&project_id)?;
            let root = paths::project_dir(&project_id).ok();
            let folder = root
                .as_deref()
                .map(|root| crate::folder_write::Folder::new(kind, root));
            if permanent.map_or(kind == ProjectKind::Linked, |permanent| !permanent) {
                #[cfg(unix)]
                {
                    if folder.is_some_and(|folder| folder.refuses_trash(&p)) {
                        return Err(crate::folder_write::read_only(&path));
                    }
                }
                return crate::collab::live::deleting(&project_id, &deleted_rel, || {
                    crate::os_trash::move_to_trash(&p).map_err(|error| {
                        if folder.is_some_and(|folder| folder.refuses_trash(&p)) {
                            return crate::folder_write::read_only(&path);
                        }
                        let code = if error.in_use {
                            "project.trash_in_use"
                        } else {
                            "project.trash_unavailable"
                        };
                        crate::app_error::AppError::new(code)
                            .param("path", &path)
                            .detail(error)
                            .into()
                    })
                });
            }
            crate::collab::live::deleting(&project_id, &deleted_rel, || {
                if p.is_dir() {
                    std::fs::remove_dir_all(&p)
                } else {
                    std::fs::remove_file(&p)
                }
                .map_err(|error| {
                    let fallback = |failure| format!("failed to delete {path}: {failure}");
                    let (Some(root), Some(folder)) = (root.as_deref(), folder) else {
                        return fallback(crate::folder_write::WriteFailure::from(error));
                    };
                    folder.describe_with(
                        error,
                        |folder| {
                            let entry = folder.refused_removal(&p)?;
                            Some(if entry == p {
                                path.clone()
                            } else {
                                rel_slash(root, &entry)
                            })
                        },
                        fallback,
                    )
                })
            })
        })
    })?;
    Ok(FileMutationResult { generation })
}

fn deletion_removes_main_document(main_doc: &str, deleted_rel: &str) -> bool {
    main_doc == deleted_rel
        || main_doc
            .strip_prefix(deleted_rel)
            .is_some_and(|suffix| suffix.starts_with('/'))
}

#[tauri::command]
pub async fn rename_file(
    app: tauri::AppHandle,
    project_id: String,
    from: String,
    to: String,
    conflict_strategy: Option<FileConflictStrategy>,
    expected_generation: Option<u64>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<RenameFileResult, String> {
    crate::collab::suggesting::tree_change_refused(&project_id, &[&from, &to])?;
    let result = rename_file_synchronized(
        &state,
        project_id.clone(),
        from,
        to,
        conflict_strategy,
        expected_generation,
    )
    .await?;
    if matches!(result, RenameFileResult::Renamed { .. }) {
        if let Ok(meta) = read_meta(&project_id) {
            let _ = publish_project_state_changed(
                &app,
                &state,
                &project_id,
                meta,
                "file-renamed",
                true,
                project_mutation_generation(project_id.clone()).ok(),
            );
        }
    }
    Ok(result)
}

async fn rename_file_synchronized(
    state: &crate::state::AppState,
    project_id: String,
    from: String,
    to: String,
    conflict_strategy: Option<FileConflictStrategy>,
    expected_generation: Option<u64>,
) -> Result<RenameFileResult, String> {
    let _compile = state.compile_lock.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        rename_file_blocking(project_id, from, to, conflict_strategy, expected_generation)
    })
    .await
    .map_err(|error| format!("file rename task failed: {error}"))?
}

pub(crate) fn rename_file_blocking(
    project_id: String,
    from: String,
    to: String,
    conflict_strategy: Option<FileConflictStrategy>,
    expected_generation: Option<u64>,
) -> Result<RenameFileResult, String> {
    if cfg!(windows) {
        refuse_name_windows_cannot_store(&to)?;
    }
    let source_rel = mutation_relative_path(&project_id, &from, false)?;
    let destination_rel = mutation_relative_path(&project_id, &to, false)?;
    let destination_scope = MutationScope::subtree(mutation_parent_path(&destination_rel));
    let admission = admit_mutation(
        &project_id,
        vec![
            MutationScope::subtree(source_rel.clone()),
            destination_scope,
        ],
        expected_generation,
    )?;
    let strategy = conflict_strategy.unwrap_or_default();
    let (result, generation) = admission.run_with_change_status(|| {
        with_project_metadata_lock_held(&project_id, || {
            let location = crate::project_location::locate(&project_id)?;
            let meta = read_meta(&project_id)?;
            let src = resolve(&project_id, &from)?;
            let dst = resolve(&project_id, &to)?;
            let result = crate::collab::live::renaming(
                &project_id,
                &source_rel,
                || {
                    rename_path_and_update_meta(
                        &location,
                        &src,
                        &dst,
                        &destination_rel,
                        strategy,
                        meta,
                    )
                },
                |result| match result {
                    RenameFileResult::Renamed { path, .. } => Some(path.clone()),
                    RenameFileResult::Conflict { .. } => None,
                },
            )?;
            let changed = matches!(result, RenameFileResult::Renamed { .. });
            Ok((result, changed))
        })
    })?;
    Ok(result.with_generation(generation))
}

enum MoveRollback {
    Simple {
        current: PathBuf,
        original: PathBuf,
        case_only: bool,
    },
    Replaced {
        current: PathBuf,
        original: PathBuf,
        backup: PathBuf,
        replaced_original: PathBuf,
    },
    ReplacedByCopy {
        current: PathBuf,
        original: PathBuf,
        backup: PathBuf,
        replaced_original: PathBuf,
    },
}

struct MoveTransaction {
    result: RenameFileResult,
    rollback: Option<MoveRollback>,
}

impl MoveTransaction {
    fn commit(self) -> RenameFileResult {
        if let Some(
            MoveRollback::Replaced { backup, .. } | MoveRollback::ReplacedByCopy { backup, .. },
        ) = &self.rollback
        {
            let _ = remove_path(backup);
        }
        self.result
    }

    fn rollback(self) -> Result<(), String> {
        let Some(rollback) = self.rollback else {
            return Ok(());
        };
        match rollback {
            MoveRollback::Simple {
                current,
                original,
                case_only,
            } => {
                if case_only {
                    rename_case_only(&current, &original).map_err(String::from)
                } else {
                    rename_exclusive(&current, &original)
                        .map_err(|e| format!("failed to roll back move: {e}"))
                }
            }
            MoveRollback::Replaced {
                current,
                original,
                backup,
                replaced_original,
            } => {
                rename_exclusive(&current, &original)
                    .map_err(|e| format!("failed to restore the moved source: {e}"))?;
                rename_exclusive(&backup, &replaced_original)
                    .map_err(|e| format!("failed to restore the replaced destination: {e}"))
            }
            MoveRollback::ReplacedByCopy {
                current,
                original,
                backup,
                replaced_original,
            } => {
                rename_exclusive(&current, &original)
                    .map_err(|e| format!("failed to restore the moved source: {e}"))?;
                restore_replaced_copy(&backup, &replaced_original)
            }
        }
    }
}

fn restore_replaced_copy(backup: &Path, replaced: &Path) -> Result<(), String> {
    std::fs::copy(backup, replaced)
        .map_err(|e| format!("failed to restore the replaced destination: {e}"))?;
    let _ = std::fs::remove_file(backup);
    Ok(())
}

fn remap_main_document(main_doc: &str, from: &str, to: &str) -> Option<String> {
    if main_doc == from {
        return Some(to.to_string());
    }
    let suffix = main_doc.strip_prefix(from)?.strip_prefix('/')?;
    Some(format!("{to}/{suffix}"))
}

fn rename_path_and_update_meta(
    location: &ProjectLocation,
    src: &Path,
    requested_dst: &Path,
    requested_rel: &str,
    strategy: FileConflictStrategy,
    mut meta: ProjectMeta,
) -> Result<RenameFileResult, String> {
    let root = location.root.as_path();
    let source_rel = rel_slash(root, src);
    let transaction = stage_rename_path(location, src, requested_dst, requested_rel, strategy)?;
    let actual_destination = match &transaction.result {
        RenameFileResult::Renamed { path, .. } => path.clone(),
        RenameFileResult::Conflict { .. } => return Ok(transaction.commit()),
    };
    let Some(main_doc) = remap_main_document(&meta.main_doc, &source_rel, &actual_destination)
    else {
        return Ok(transaction.commit());
    };
    if main_doc == meta.main_doc {
        return Ok(transaction.commit());
    }

    let selected_engine = match engine_for_main_document(&meta.engine, &main_doc) {
        Ok(engine) => engine,
        Err(error) => {
            let rollback = transaction.rollback();
            return Err(match rollback {
                Ok(()) => format!("move would make the main document invalid and was rolled back: {error}"),
                Err(rollback_error) => format!(
                    "move would make the main document invalid: {error}. Rollback also failed: {rollback_error}"
                ),
            });
        }
    };
    if selected_engine != meta.engine && selected_engine != "latexmk" {
        meta.tex_flavor = None;
    }
    meta.engine = selected_engine;
    meta.main_doc = main_doc;
    let written = match crate::project_manifest::route(location.clone()) {
        Route::Library(_) => {
            let manifest = location.manifest_path();
            write_meta_at(
                &manifest,
                &library_meta_to_write(&location.root, &manifest, &meta),
            )
        }
        route => write_routed_meta(
            &location.id,
            &route,
            &meta,
            MetaWrite::Explicit(MAIN_DOCUMENT_FIELDS),
        ),
    };
    if let Err(error) = written {
        let rollback = transaction.rollback();
        return Err(match rollback {
            Ok(()) if crate::folder_write::is_read_only_refusal(&error) => error,
            Ok(()) => format!("failed to update the main document after the move. The move was rolled back: {error}"),
            Err(rollback_error) => format!(
                "failed to update the main document after the move: {error}. Rollback also failed: {rollback_error}"
            ),
        });
    }
    Ok(transaction.commit())
}

#[cfg(test)]
fn rename_path_in_project(
    location: &ProjectLocation,
    src: &Path,
    requested_dst: &Path,
    requested_rel: &str,
    strategy: FileConflictStrategy,
) -> Result<RenameFileResult, String> {
    Ok(stage_rename_path(location, src, requested_dst, requested_rel, strategy)?.commit())
}

fn stage_rename_path(
    location: &ProjectLocation,
    src: &Path,
    requested_dst: &Path,
    requested_rel: &str,
    strategy: FileConflictStrategy,
) -> Result<MoveTransaction, String> {
    let root = location.root.as_path();
    if src == root || requested_dst == root {
        return Err("refusing to move the project root".into());
    }
    let name = rel_slash(root, src);
    let destination_name = rel_slash(root, requested_dst);
    let refused = |failure: crate::folder_write::WriteFailure| {
        crate::folder_write::Folder::of(location).describe_with(
            failure,
            |folder| {
                [(src, &name), (requested_dst, &destination_name)]
                    .into_iter()
                    .find(|(target, _)| folder.refuses_writes_at(target))
                    .map(|(_, refused)| refused.clone())
                    .or_else(|| {
                        folder
                            .refuses_move_of(src, requested_dst)
                            .then(|| name.clone())
                    })
            },
            String::from,
        )
    };
    let source_meta = std::fs::symlink_metadata(src)
        .map_err(|e| format!("could not read the move source: {e}"))?;
    if source_meta.file_type().is_symlink() {
        return Err("refusing to move a symbolic link".into());
    }
    if source_meta.is_dir() && requested_dst.starts_with(src) {
        return Err("cannot move a folder into itself".into());
    }
    if src == requested_dst {
        return Ok(MoveTransaction {
            result: RenameFileResult::Renamed {
                path: requested_rel.to_string(),
                generation: 0,
            },
            rollback: None,
        });
    }

    if let Some(parent) = requested_dst.parent() {
        std::fs::create_dir_all(parent).map_err(|error| refused(error.into()))?;
    }

    let collision = portable_collision(requested_dst)?;
    if let Some(existing) = collision.as_ref() {
        if same_entry(src, existing) {
            rename_case_only(src, requested_dst).map_err(refused)?;
            return Ok(MoveTransaction {
                result: RenameFileResult::Renamed {
                    path: requested_rel.to_string(),
                    generation: 0,
                },
                rollback: Some(MoveRollback::Simple {
                    current: requested_dst.to_path_buf(),
                    original: src.to_path_buf(),
                    case_only: true,
                }),
            });
        }
    }

    let destination = match (collision, strategy) {
        (Some(_), FileConflictStrategy::Error) => {
            let suggested = unique_destination(requested_dst, source_meta.is_dir())?;
            return Ok(MoveTransaction {
                result: RenameFileResult::Conflict {
                    destination: requested_rel.to_string(),
                    suggested_destination: rel_slash(root, &suggested),
                    generation: 0,
                },
                rollback: None,
            });
        }
        (Some(_), FileConflictStrategy::KeepBoth) => {
            unique_destination(requested_dst, source_meta.is_dir())?
        }
        (Some(existing), FileConflictStrategy::Replace) => {
            let rollback =
                stage_replace_path(location, src, &existing, requested_dst).map_err(refused)?;
            return Ok(MoveTransaction {
                result: RenameFileResult::Renamed {
                    path: requested_rel.to_string(),
                    generation: 0,
                },
                rollback: Some(rollback),
            });
        }
        (None, _) => requested_dst.to_path_buf(),
    };

    match rename_exclusive(src, &destination) {
        Ok(()) => Ok(MoveTransaction {
            result: RenameFileResult::Renamed {
                path: rel_slash(root, &destination),
                generation: 0,
            },
            rollback: Some(MoveRollback::Simple {
                current: destination,
                original: src.to_path_buf(),
                case_only: false,
            }),
        }),
        Err(_error) if portable_collision(&destination)?.is_some() => {
            if strategy == FileConflictStrategy::KeepBoth {
                let retry = unique_destination(&destination, source_meta.is_dir())?;
                rename_exclusive(src, &retry).map_err(|error| {
                    refused(crate::folder_write::WriteFailure::io(
                        "move failed after choosing a unique name",
                        error,
                    ))
                })?;
                Ok(MoveTransaction {
                    result: RenameFileResult::Renamed {
                        path: rel_slash(root, &retry),
                        generation: 0,
                    },
                    rollback: Some(MoveRollback::Simple {
                        current: retry,
                        original: src.to_path_buf(),
                        case_only: false,
                    }),
                })
            } else {
                let suggested = unique_destination(&destination, source_meta.is_dir())?;
                Ok(MoveTransaction {
                    result: RenameFileResult::Conflict {
                        destination: rel_slash(root, &destination),
                        suggested_destination: rel_slash(root, &suggested),
                        generation: 0,
                    },
                    rollback: None,
                })
            }
        }
        Err(error) => Err(refused(crate::folder_write::WriteFailure::io(
            "move failed",
            error,
        ))),
    }
}

/// Find an existing sibling using case-insensitive comparison. This makes a
/// project created on Linux obey the same collision rules it will encounter on
/// the default macOS and Windows filesystems.
fn portable_collision(path: &Path) -> Result<Option<PathBuf>, String> {
    let Some(parent) = path.parent() else {
        return Ok(None);
    };
    let Some(file_name) = path.file_name() else {
        return Ok(None);
    };
    if !parent.is_dir() {
        return Ok(None);
    }
    let target = file_name.to_string_lossy().to_lowercase();
    for entry in std::fs::read_dir(parent).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_name().to_string_lossy().to_lowercase() == target {
            return Ok(Some(entry.path()));
        }
    }
    Ok(None)
}

fn same_entry(left: &Path, right: &Path) -> bool {
    if left == right {
        return true;
    }
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => left == right,
        _ => false,
    }
}

fn unique_destination(path: &Path, is_dir: bool) -> Result<PathBuf, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "destination has no parent folder".to_string())?;
    let name = path
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .ok_or_else(|| "destination name is not valid Unicode".to_string())?;
    let (base, extension) = if is_dir {
        (name.to_string(), String::new())
    } else {
        let stem = path
            .file_stem()
            .and_then(std::ffi::OsStr::to_str)
            .unwrap_or(name);
        let extension = path
            .extension()
            .and_then(std::ffi::OsStr::to_str)
            .map(|extension| format!(".{extension}"))
            .unwrap_or_default();
        (stem.to_string(), extension)
    };

    for suffix in 2..=10_000 {
        let candidate = parent.join(format!("{base} ({suffix}){extension}"));
        if portable_collision(&candidate)?.is_none() {
            return Ok(candidate);
        }
    }
    Err("could not find an available destination name".into())
}

fn unique_copy_destination(path: &Path, is_dir: bool) -> Result<PathBuf, String> {
    if portable_collision(path)?.is_none() {
        return Ok(path.to_path_buf());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "copy destination has no parent folder".to_string())?;
    let name = path
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .ok_or_else(|| "copy destination name is not valid Unicode".to_string())?;
    let (base, extension) = if is_dir {
        (name.to_string(), String::new())
    } else {
        let stem = path
            .file_stem()
            .and_then(std::ffi::OsStr::to_str)
            .unwrap_or(name);
        let extension = path
            .extension()
            .and_then(std::ffi::OsStr::to_str)
            .map(|value| format!(".{value}"))
            .unwrap_or_default();
        (stem.to_string(), extension)
    };
    for suffix in 2..=10_000 {
        let candidate = parent.join(format!("{base} {suffix}{extension}"));
        if portable_collision(&candidate)?.is_none() {
            return Ok(candidate);
        }
    }
    Err("could not find an available copy name".into())
}

fn rename_case_only(src: &Path, dst: &Path) -> Result<(), crate::folder_write::WriteFailure> {
    use crate::folder_write::WriteFailure;
    let parent = src
        .parent()
        .ok_or_else(|| "move source has no parent folder".to_string())?;
    let temporary = unique_temporary_path(parent, ".oleafly-case-rename")?;
    rename_exclusive(src, &temporary)
        .map_err(|error| WriteFailure::io("case-only move failed", error))?;
    if let Err(error) = rename_exclusive(&temporary, dst) {
        let rollback = rename_exclusive(&temporary, src);
        return Err(match rollback {
            Ok(()) => WriteFailure::io("case-only move failed and was rolled back", error),
            Err(rollback_error) => {
                format!("Case-only move failed: {error}. Rollback also failed: {rollback_error}")
                    .into()
            }
        });
    }
    Ok(())
}

fn stage_linked_replace_path(
    location: &ProjectLocation,
    src: &Path,
    existing: &Path,
    dst: &Path,
) -> Result<MoveRollback, crate::folder_write::WriteFailure> {
    use crate::folder_write::WriteFailure;
    let replaced = std::fs::symlink_metadata(existing)
        .map_err(|e| format!("could not read the existing destination: {e}"))?;
    if !replaced.is_file() || replaced.file_type().is_symlink() {
        return Err(
            crate::app_error::AppError::new("project.linked_replace_folder")
                .param("path", rel_slash(&location.root, existing))
                .into(),
        );
    }
    let backup_root = location.ensure_linked_state(&location.move_backups_dir())?;
    let backup = unique_temporary_path(&backup_root, "replaced")?;
    std::fs::copy(existing, &backup)
        .map_err(|e| format!("could not back up the existing destination: {e}"))?;
    if let Err(error) = std::fs::remove_file(existing) {
        let _ = std::fs::remove_file(&backup);
        return Err(crate::folder_write::Folder::of(location)
            .describe(
                existing,
                &rel_slash(&location.root, existing),
                WriteFailure::io("could not replace the existing destination", error),
                String::from,
            )
            .into());
    }
    if let Err(error) = rename_exclusive(src, dst) {
        return Err(match restore_replaced_copy(&backup, existing) {
            Ok(()) => WriteFailure::io("replace failed and was rolled back", error),
            Err(rollback_error) => {
                format!("Replace failed: {error}. Rollback also failed: {rollback_error}").into()
            }
        });
    }
    Ok(MoveRollback::ReplacedByCopy {
        current: dst.to_path_buf(),
        original: src.to_path_buf(),
        backup,
        replaced_original: existing.to_path_buf(),
    })
}

fn stage_replace_path(
    location: &ProjectLocation,
    src: &Path,
    existing: &Path,
    dst: &Path,
) -> Result<MoveRollback, crate::folder_write::WriteFailure> {
    if location.kind == ProjectKind::Linked {
        return stage_linked_replace_path(location, src, existing, dst);
    }
    let backup_root = location.move_backups_dir();
    ensure_private_directory(&location.root, &backup_root)?;
    let backup = unique_temporary_path(&backup_root, "replaced")?;
    rename_exclusive(existing, &backup)
        .map_err(|e| format!("could not stage the existing destination: {e}"))?;

    if let Err(error) = rename_exclusive(src, dst) {
        let rollback = rename_exclusive(&backup, existing);
        let message = match rollback {
            Ok(()) => format!("replace failed and was rolled back: {error}"),
            Err(rollback_error) => {
                format!("Replace failed: {error}. Rollback also failed: {rollback_error}")
            }
        };
        return Err(message.into());
    }

    Ok(MoveRollback::Replaced {
        current: dst.to_path_buf(),
        original: src.to_path_buf(),
        backup,
        replaced_original: existing.to_path_buf(),
    })
}

fn ensure_private_directory(root: &Path, directory: &Path) -> Result<(), String> {
    let internal = root.join(".oleafly");
    match std::fs::symlink_metadata(&internal) {
        Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
        Ok(_) => return Err("project data path is not a real directory".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir(&internal).map_err(|e| e.to_string())?;
        }
        Err(error) => return Err(error.to_string()),
    }
    match std::fs::symlink_metadata(directory) {
        Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
        Ok(_) => return Err("move backup path is not a real directory".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir(directory).map_err(|e| e.to_string())?;
        }
        Err(error) => return Err(error.to_string()),
    }
    let resolved = directory.canonicalize().map_err(|e| e.to_string())?;
    let resolved_root = root.canonicalize().map_err(|e| e.to_string())?;
    if !resolved.starts_with(&resolved_root)
        || resolved.parent().and_then(Path::parent) != Some(resolved_root.as_path())
    {
        return Err("move backup directory escapes the project".into());
    }
    Ok(())
}

pub(crate) fn unique_temporary_path(parent: &Path, prefix: &str) -> Result<PathBuf, String> {
    for suffix in 0..10_000_u32 {
        let candidate = parent.join(format!("{prefix}-{}-{suffix}", std::process::id()));
        if portable_collision(&candidate)?.is_none() {
            return Ok(candidate);
        }
    }
    Err("could not create a temporary move path".into())
}

pub(crate) fn create_unique_temporary_directory(
    parent: &Path,
    prefix: &str,
) -> Result<PathBuf, crate::folder_write::WriteFailure> {
    for suffix in 0..10_000_u32 {
        let candidate = parent.join(format!("{prefix}-{}-{suffix}", std::process::id()));
        match std::fs::create_dir(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(crate::folder_write::WriteFailure::io(
                    "could not create a staging directory",
                    error,
                ))
            }
        }
    }
    Err("could not reserve a staging directory".into())
}

fn remove_path(path: &Path) -> std::io::Result<()> {
    let metadata = std::fs::symlink_metadata(path)?;
    if metadata.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn rename_exclusive(src: &Path, dst: &Path) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let src = CString::new(src.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in source path"))?;
    let dst = CString::new(dst.as_os_str().as_bytes()).map_err(|_| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in destination path")
    })?;
    let result = unsafe { libc::renamex_np(src.as_ptr(), dst.as_ptr(), libc::RENAME_EXCL) };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn rename_exclusive(src: &Path, dst: &Path) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let src = CString::new(src.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in source path"))?;
    let dst = CString::new(dst.as_os_str().as_bytes()).map_err(|_| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "NUL in destination path")
    })?;
    let result = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            src.as_ptr(),
            libc::AT_FDCWD,
            dst.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(windows)]
fn rename_exclusive(src: &Path, dst: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;

    let src: Vec<u16> = src.as_os_str().encode_wide().chain(Some(0)).collect();
    let dst: Vec<u16> = dst.as_os_str().encode_wide().chain(Some(0)).collect();
    let result = unsafe { MoveFileExW(src.as_ptr(), dst.as_ptr(), 0) };
    if result != 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(any(
    target_os = "macos",
    target_os = "ios",
    target_os = "linux",
    target_os = "android",
    windows
)))]
fn rename_exclusive(src: &Path, dst: &Path) -> std::io::Result<()> {
    if dst.exists() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "destination already exists",
        ));
    }
    std::fs::rename(src, dst)
}

#[tauri::command]
pub async fn copy_file(
    project_id: String,
    from: String,
    to: String,
    expected_generation: Option<u64>,
) -> Result<CopyFileResult, String> {
    crate::collab::suggesting::tree_change_refused(&project_id, &[&to])?;
    let source_rel = mutation_relative_path(&project_id, &from, false)?;
    let destination_rel = mutation_relative_path(&project_id, &to, false)?;
    let source_scope = MutationScope::subtree(source_rel);
    let destination_scope = MutationScope::subtree(mutation_parent_path(&destination_rel));
    let admission = admit_mutation_with_commit(
        &project_id,
        vec![source_scope, destination_scope.clone()],
        vec![destination_scope],
        expected_generation,
    )?;
    tauri::async_runtime::spawn_blocking(move || -> Result<CopyFileResult, String> {
        let (path, generation) = admission.run(|| {
            let kind =
                crate::project_location::kind_of(&project_id).unwrap_or(ProjectKind::Library);
            let root = paths::project_dir(&project_id)?;
            let src = resolve(&project_id, &from)?;
            let requested_dst = resolve(&project_id, &to)?;
            copy_path_in_project(kind, &root, &src, &requested_dst)
        })?;
        Ok(CopyFileResult { path, generation })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn copy_path_in_project(
    kind: ProjectKind,
    root: &Path,
    src: &Path,
    requested_dst: &Path,
) -> Result<String, String> {
    static FILE_COPY_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let _guard = FILE_COPY_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "file copy lock is unavailable".to_string())?;
    if requested_dst == src {
        return Err("source and destination are the same".into());
    }
    let meta = std::fs::symlink_metadata(src).map_err(|e| e.to_string())?;
    if meta.file_type().is_symlink() {
        return Err("refusing to copy a symbolic link".into());
    }
    if meta.is_dir() && requested_dst.starts_with(src) {
        return Err("cannot copy a folder into itself".into());
    }
    let dst = unique_copy_destination(requested_dst, meta.is_dir())?;
    let name = rel_slash(root, &dst);
    let refused = |failure: crate::folder_write::WriteFailure| {
        crate::folder_write::Folder::new(kind, root).describe(&dst, &name, failure, String::from)
    };
    let parent = dst
        .parent()
        .ok_or_else(|| "copy destination has no parent folder".to_string())?;
    if !parent.exists() {
        std::fs::create_dir_all(parent).map_err(|error| refused(error.into()))?;
    }
    let staged = unique_temporary_path(parent, ".oleafly-copy")?;
    let copied = if meta.is_dir() {
        copy_dir_recursive(src, &staged, 0)
    } else {
        copy_regular_file(src, &staged).map_err(|failure| failure.context("copy failed"))
    };
    if let Err(error) = copied {
        if staged.exists() {
            let _ = remove_path(&staged);
        }
        return Err(refused(error));
    }
    if let Err(error) = rename_exclusive(&staged, &dst) {
        let _ = remove_path(&staged);
        return Err(refused(crate::folder_write::WriteFailure::io(
            "could not publish the copy",
            error,
        )));
    }
    Ok(name)
}

#[tauri::command]
pub async fn save_file_base64(
    project_id: String,
    path: String,
    data: String,
    expected_generation: Option<u64>,
) -> Result<FileMutationResult, String> {
    refuse_new_shared_file(&project_id, &path)?;
    let relative = mutation_relative_path(&project_id, &path, false)?;
    let admission = admit_mutation(
        &project_id,
        vec![MutationScope::file(relative)],
        expected_generation,
    )?;
    tauri::async_runtime::spawn_blocking(move || -> Result<FileMutationResult, String> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let bytes = STANDARD
            .decode(data.trim())
            .map_err(|e| format!("invalid base64: {e}"))?;
        let (_, generation) = admission.run_with_change_status(|| {
            let p = resolve(&project_id, &path)?;
            let written = write_project_bytes(&project_id, &p, &path, &bytes)?;
            Ok(((), written))
        })?;
        Ok(FileMutationResult { generation })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_file_base64(project_id: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let p = resolve(&project_id, &path)?;
        let bytes = std::fs::read(&p).map_err(|e| format!("failed to read {path}: {e}"))?;
        Ok(STANDARD.encode(&bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

const TABLE_IMPORT_ALLOWLIST_LIMIT: usize = 64;

#[tauri::command]
pub async fn pick_table_import_file(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(crate::i18n::t("dialog.tableImport.title"))
        .add_filter(
            crate::i18n::t("dialog.tableImport.filter"),
            &["csv", "tsv", "xlsx", "xls", "json"],
        )
        .pick_file(move |selection| {
            let _ = sender.send(selection);
        });
    let Some(selection) = receiver
        .await
        .map_err(|_| "The spreadsheet picker closed unexpectedly.".to_string())?
    else {
        return Ok(None);
    };
    let picked = selection
        .into_path()
        .map_err(|_| "That location is not a file Oleafly can read.".to_string())?;
    let canonical = canonical_table_import_path(&picked)?;
    let display = canonical.to_string_lossy().into_owned();
    allow_table_import_path(canonical, &state).await;
    Ok(Some(display))
}

#[tauri::command]
pub async fn register_picked_file_for_e2e(
    path: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<String, String> {
    if !cfg!(feature = "e2e-testing") {
        return Err("Spreadsheet registration is available only in e2e builds.".into());
    }
    let canonical = canonical_table_import_path(Path::new(&path))?;
    let display = canonical.to_string_lossy().into_owned();
    allow_table_import_path(canonical, &state).await;
    Ok(display)
}

#[tauri::command]
pub async fn read_picked_file_base64(
    path: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<String, String> {
    const MAX_PICKED_BYTES: usize = 16 * 1024 * 1024;
    let canonical = canonical_table_import_path(Path::new(&path))?;
    {
        let allowlist = state.table_import_allowlist.lock().await;
        assert_table_import_allowed(&canonical, &allowlist)?;
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let bytes = read_picked_file_bytes(&canonical, MAX_PICKED_BYTES)
            .map_err(|error| format!("failed to read {path}: {error}"))?;
        Ok(STANDARD.encode(&bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn canonical_table_import_path(path: &Path) -> Result<PathBuf, String> {
    let canonical = path
        .canonicalize()
        .map_err(|error| format!("failed to read {}: {error}", path.display()))?;
    let extension = canonical
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase());
    if !is_table_import_extension(extension.as_deref()) {
        return Err("Choose a CSV, TSV, XLS, XLSX, or JSON file.".into());
    }
    Ok(canonical)
}

async fn allow_table_import_path(canonical: PathBuf, state: &crate::state::AppState) {
    let mut allowlist = state.table_import_allowlist.lock().await;
    if allowlist.iter().any(|entry| entry == &canonical) {
        return;
    }
    if allowlist.len() >= TABLE_IMPORT_ALLOWLIST_LIMIT {
        allowlist.pop_front();
    }
    allowlist.push_back(canonical);
}

fn assert_table_import_allowed(
    canonical: &Path,
    allowlist: &std::collections::VecDeque<PathBuf>,
) -> Result<(), String> {
    if allowlist.iter().any(|entry| entry == canonical) {
        return Ok(());
    }
    Err(
        "Choose the spreadsheet again: Oleafly reads only files picked in its own import dialog."
            .into(),
    )
}

fn is_table_import_extension(extension: Option<&str>) -> bool {
    matches!(extension, Some("csv" | "tsv" | "xls" | "xlsx" | "json"))
}

fn read_picked_file_bytes(path: &Path, max_bytes: usize) -> Result<Vec<u8>, String> {
    use std::io::Read;

    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    if !file
        .metadata()
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("the selected path is not a file".into());
    }
    let mut bytes = Vec::with_capacity(max_bytes.min(64 * 1024));
    file.take(max_bytes.saturating_add(1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > max_bytes {
        return Err("the file is larger than the 16 MB table-import limit".into());
    }
    Ok(bytes)
}

pub(crate) use oleafly_core::app_log::{APP_LOG_FILE, PREVIOUS_APP_LOG_FILE};

pub fn append_app_log(message: String) -> Result<(), String> {
    crate::app_usage::plain_log("app", &message);
    write_app_log(&message)
}

pub(crate) fn write_app_log(message: &str) -> Result<(), String> {
    oleafly_core::app_log::AppLog::at(&paths::oleafly_root()?).write(message)
}

#[tauri::command(async)]
pub fn read_app_log(max_bytes: usize) -> Result<String, String> {
    oleafly_core::app_log::AppLog::at(&paths::oleafly_root()?).read(max_bytes)
}

async fn set_main_doc_synchronized(
    state: &crate::state::AppState,
    project_id: String,
    main_doc: String,
) -> Result<ProjectMeta, String> {
    let _guard = state.compile_lock.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let coordinator = project_mutation_coordinator(&project_id)?;
        let _operation = lock_unpoisoned(&coordinator.operation);
        set_main_doc_unlocked(project_id, main_doc)
    })
    .await
    .map_err(|error| format!("main-document update task failed: {error}"))?
}

#[tauri::command]
pub async fn set_main_doc(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    main_doc: String,
) -> Result<ProjectMeta, String> {
    crate::collab::settings::refuse_viewer(&project_id)?;
    let meta = set_main_doc_synchronized(&state, project_id.clone(), main_doc).await?;
    let _ = publish_project_state_changed(
        &app,
        &state,
        &project_id,
        meta.clone(),
        "main-document-changed",
        false,
        project_mutation_generation(project_id.clone()).ok(),
    );
    crate::collab::settings::local_changed(&project_id);
    Ok(meta)
}

#[cfg(test)]
pub(crate) fn set_main_doc_for_test(project_id: &str, main_doc: &str) {
    set_main_doc_unlocked(project_id.to_string(), main_doc.to_string()).unwrap();
}

fn set_main_doc_unlocked(project_id: String, main_doc: String) -> Result<ProjectMeta, String> {
    with_project_metadata(&project_id, || {
        let main_doc = main_doc.trim().to_string();
        if main_doc.is_empty() {
            return Err("main document path cannot be empty".into());
        }
        let resolved = resolve(&project_id, &main_doc)?;
        if !resolved.is_file() {
            return Err(format!("main document not found: {main_doc}"));
        }
        let mut meta = read_meta(&project_id)?;
        let selected_engine = main_document_engine(&project_id, &meta.engine, &main_doc)?;
        meta.main_doc = main_doc;
        if selected_engine != "latexmk" {
            meta.tex_flavor = None;
        }
        meta.engine = selected_engine;
        write_chosen_meta(&project_id, &meta, MAIN_DOCUMENT_FIELDS)?;
        read_meta(&project_id)
    })
}

pub(crate) fn remember_detected_main(project_id: &str, main_doc: &str) -> Result<bool, String> {
    with_project_metadata(project_id, || {
        let route = crate::project_manifest::route_project(project_id)?;
        if matches!(route, Route::Library(_)) || !resolve(project_id, main_doc)?.is_file() {
            return Ok(false);
        }
        let effective = read_routed_meta(project_id, &route)?;
        let engine = main_document_engine(project_id, &effective.engine, main_doc)?;
        let stored = linked_listing_meta(project_id);
        if stored
            .as_ref()
            .is_some_and(|stored| stored.main_doc == main_doc && stored.engine == engine)
        {
            return Ok(false);
        }
        let mut meta = stored.unwrap_or_else(|| ProjectMeta {
            name: String::new(),
            ..missing_project_meta(project_id, route.location())
        });
        meta.main_doc = main_doc.to_string();
        if engine != "latexmk" {
            meta.tex_flavor = None;
            meta.allow_shell_escape = false;
        }
        meta.engine = engine;
        if matches!(route, Route::Sidecar { .. }) {
            pin_typst_if_unpinned(&mut meta);
        }
        write_routed_meta(project_id, &route, &meta, MetaWrite::Device)?;
        Ok(true)
    })
}

fn main_document_engine(project_id: &str, current: &str, main_doc: &str) -> Result<String, String> {
    let engine = engine_for_main_document(current, main_doc)?;
    let typst = if engine == "calepin" {
        "typst".to_owned()
    } else {
        engine
    };
    Ok(detected_notebook_engine(project_id, main_doc, typst))
}

fn detected_notebook_engine(project_id: &str, main_doc: &str, engine: String) -> String {
    use std::io::Read as _;

    if engine != "typst" {
        return engine;
    }
    let mut head = Vec::new();
    let read = resolve(project_id, main_doc)
        .ok()
        .and_then(|path| std::fs::File::open(path).ok())
        .and_then(|file| file.take(64 * 1024).read_to_end(&mut head).ok());
    if read.is_some() && oleafly_core::typst_uses_calepin(&String::from_utf8_lossy(&head)) {
        "calepin".to_owned()
    } else {
        engine
    }
}

fn pin_typst_if_unpinned(meta: &mut ProjectMeta) {
    if meta.typst_version_pin().is_some() {
        return;
    }
    if let Some(pin) = crate::typst_toolchain::creation_pin(&meta.engine) {
        meta.set_typst_version_pin(pin.version);
    }
}

fn remember_main_on_open(project_id: &str) {
    if linked_listing_meta(project_id)
        .is_some_and(|stored| project_main_file_is_usable(project_id, &stored.main_doc))
    {
        return;
    }
    let remembered = detect_main_on_open(project_id).and_then(|detection| {
        match (detection.decision, detection.main) {
            (oleafly_core::Decision::Auto, Some(main)) => {
                remember_detected_main(project_id, &main).map(|_| ())
            }
            _ => Ok(()),
        }
    });
    if let Err(error) = remembered {
        let _ = append_app_log(format!(
            "Could not find the main document of {project_id}: {error}"
        ));
    }
}

#[tauri::command]
pub async fn main_document_candidates(
    project_id: String,
) -> Result<oleafly_core::Detection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let root = crate::project_location::locate(&project_id)?.root;
        oleafly_core::rank_main_documents(&root, &oleafly_core::DetectOptions::default())
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn detect_main_on_open(project_id: &str) -> Result<oleafly_core::Detection, String> {
    let route = crate::project_manifest::route_project(project_id)?;
    let saved = match &route {
        Route::Sidecar { location, .. } if !location.manifest_path().is_file() => None,
        _ => Some(read_routed_meta(project_id, &route)?.main_doc),
    };
    let options = oleafly_core::DetectOptions {
        saved_main: saved.as_deref(),
        ..oleafly_core::DetectOptions::default()
    };
    oleafly_core::detect_main_document(&route.location().root, &options)
        .map_err(|error| error.to_string())
}

fn settle_opened_folder(project_id: &str) {
    if !crate::linked_registry::is_linked_id(project_id) {
        return;
    }
    remember_main_on_open(project_id);
    crate::linked_registry::note_modified_on_disk(project_id);
}

#[tauri::command]
pub async fn set_project_engine(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    engine: String,
    flavor: Option<String>,
) -> Result<ProjectMeta, String> {
    crate::collab::settings::refuse_viewer(&project_id)?;
    let _guard = state.compile_lock.lock().await;
    let meta = set_project_engine_unlocked(&project_id, &engine, flavor.as_deref())?;
    let _ = publish_project_state_changed(
        &app,
        &state,
        &project_id,
        meta.clone(),
        "engine-changed",
        false,
        project_mutation_generation(project_id.clone()).ok(),
    );
    crate::collab::settings::local_changed(&project_id);
    Ok(meta)
}

fn set_project_engine_unlocked(
    project_id: &str,
    engine: &str,
    flavor: Option<&str>,
) -> Result<ProjectMeta, String> {
    let engine = engine.trim().to_string();
    if engine.is_empty() {
        return Err("engine name cannot be empty".into());
    }
    if engine.eq_ignore_ascii_case("latexmk") {
        crate::trust::require_trusted(project_id, crate::trust::Capability::SystemTex)?;
    }
    if engine_runs_notebook_code(&engine) {
        crate::trust::require_trusted(project_id, crate::trust::Capability::Notebook)?;
    }
    let flavor = validate_tex_flavor(&engine, flavor)?;
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        crate::document_engine::engine_for(&engine, &meta.main_doc)?;
        meta.engine = engine;
        meta.tex_flavor = flavor;
        write_chosen_meta(project_id, &meta, ENGINE_FIELDS)?;
        read_meta(project_id)
    })
}

pub(crate) fn set_project_typst_version_unlocked(
    project_id: &str,
    version: Option<String>,
) -> Result<ProjectMeta, String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        if !crate::typst_toolchain::is_typst_project(&meta) {
            return Err(
                crate::app_error::AppError::new("typst_toolchain.not_typst_project").into(),
            );
        }
        meta.set_typst_version_pin(version);
        write_chosen_meta(project_id, &meta, ENGINE_FIELDS)?;
        read_meta(project_id)
    })
}

pub(crate) fn set_project_typst_vendor_packages_unlocked(
    project_id: &str,
    enabled: bool,
) -> Result<ProjectMeta, String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        if !crate::typst_toolchain::is_typst_project(&meta) {
            return Err(
                crate::app_error::AppError::new("typst_toolchain.not_typst_project").into(),
            );
        }
        crate::typst_packages::set_vendor_flag(&mut meta, enabled);
        write_chosen_meta(project_id, &meta, ENGINE_FIELDS)?;
        read_meta(project_id)
    })
}

pub(crate) fn update_latex_build_unlocked(
    project_id: &str,
    update: impl FnOnce(&mut oleafly_core::latex_build::LatexBuild) -> Result<(), String>,
) -> Result<ProjectMeta, String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        let mut build = meta.latex_build.take().unwrap_or_default();
        update(&mut build)?;
        let build = build.checked().map_err(crate::latex_build::recipe_error)?;
        meta.latex_build = (!build.is_empty()).then_some(build);
        write_device_meta(project_id, &meta)?;
        read_meta(project_id)
    })
}

pub(crate) fn update_project_typst_spec_unlocked(
    project_id: &str,
    update: impl FnOnce(&mut oleafly_core::TypstSpec) -> Result<(), String>,
) -> Result<ProjectMeta, String> {
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        if !crate::typst_toolchain::is_typst_project(&meta) {
            return Err(
                crate::app_error::AppError::new("typst_toolchain.not_typst_project").into(),
            );
        }
        let mut spec = meta.typst.take().unwrap_or_default();
        update(&mut spec)?;
        meta.typst = (!spec.is_empty()).then_some(spec);
        write_chosen_meta(project_id, &meta, ENGINE_FIELDS)?;
        read_meta(project_id)
    })
}

#[tauri::command]
pub async fn set_project_dictionary_locale(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    locale: Option<String>,
) -> Result<ProjectMeta, String> {
    crate::collab::settings::refuse_viewer(&project_id)?;
    let locale = validate_dictionary_locale(&app, locale.as_deref())?;
    store_dictionary_locale(
        &app,
        &state,
        project_id,
        locale,
        MetaWrite::Explicit(DICTIONARY_FIELDS),
    )
    .await
}

#[tauri::command]
pub async fn reset_project_dictionary_locale_on_device(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
) -> Result<ProjectMeta, String> {
    if crate::collab::registry::is_shared(&project_id) {
        return read_meta(&project_id);
    }
    store_dictionary_locale(&app, &state, project_id, None, MetaWrite::Device).await
}

async fn store_dictionary_locale(
    app: &tauri::AppHandle,
    state: &crate::state::AppState,
    project_id: String,
    locale: Option<String>,
    intent: MetaWrite<'static>,
) -> Result<ProjectMeta, String> {
    let owned = project_id.clone();
    let meta = tauri::async_runtime::spawn_blocking(move || {
        write_dictionary_locale(&owned, locale, intent)
    })
    .await
    .map_err(|error| format!("failed to set the spelling dictionary: {error}"))??;
    let _ = publish_project_state_changed(
        app,
        state,
        &project_id,
        meta.clone(),
        "dictionary-changed",
        false,
        project_mutation_generation(project_id.clone()).ok(),
    );
    crate::collab::settings::local_changed(&project_id);
    Ok(meta)
}

fn write_dictionary_locale(
    project_id: &str,
    locale: Option<String>,
    intent: MetaWrite<'_>,
) -> Result<ProjectMeta, String> {
    with_project_metadata(project_id, || {
        let route = crate::project_manifest::route_project(project_id)?;
        let mut meta = read_routed_meta(project_id, &route)?;
        meta.dictionary_locale = locale;
        write_routed_meta(project_id, &route, &meta, intent)?;
        read_meta(project_id)
    })
}

#[tauri::command]
pub async fn set_project_writing_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    settings: Option<serde_json::Value>,
) -> Result<ProjectMeta, String> {
    crate::collab::settings::refuse_server_viewer(&project_id)?;
    let settings = validate_writing_settings(settings)?;
    let owned = project_id.clone();
    let meta =
        tauri::async_runtime::spawn_blocking(move || write_writing_settings(&owned, settings))
            .await
            .map_err(|error| format!("failed to save the writing settings: {error}"))??;
    let _ = publish_project_state_changed(
        &app,
        &state,
        &project_id,
        meta.clone(),
        "writing-changed",
        false,
        project_mutation_generation(project_id.clone()).ok(),
    );
    crate::collab::settings::local_changed(&project_id);
    Ok(meta)
}

fn validate_writing_settings(
    settings: Option<serde_json::Value>,
) -> Result<Option<serde_json::Value>, String> {
    let Some(value) = settings.filter(|value| !value.is_null()) else {
        return Ok(None);
    };
    if !value.is_object() {
        return Err("The writing settings must be a JSON object.".into());
    }
    let size = serde_json::to_vec(&value).map_or(usize::MAX, |bytes| bytes.len());
    if size > WRITING_SETTINGS_LIMIT {
        return Err("The writing settings are too large to save.".into());
    }
    Ok(Some(value))
}

fn write_writing_settings(
    project_id: &str,
    settings: Option<serde_json::Value>,
) -> Result<ProjectMeta, String> {
    with_project_metadata(project_id, || {
        let route = crate::project_manifest::route_project(project_id)?;
        let mut meta = read_routed_meta(project_id, &route)?;
        match settings {
            Some(value) => {
                meta.extra.insert(WRITING_KEY.to_owned(), value);
            }
            None => {
                meta.extra.remove(WRITING_KEY);
            }
        }
        write_routed_meta(
            project_id,
            &route,
            &meta,
            MetaWrite::Explicit(WRITING_FIELDS),
        )?;
        read_meta(project_id)
    })
}

fn validate_dictionary_locale(
    app: &tauri::AppHandle,
    locale: Option<&str>,
) -> Result<Option<String>, String> {
    let Some(locale) = locale.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let known = crate::dictionaries::catalog(app)?
        .iter()
        .any(|pack| pack.id == locale);
    if !known {
        return Err("That spelling dictionary is not in the catalog.".into());
    }
    Ok(Some(locale.to_string()))
}

#[tauri::command]
pub async fn set_project_shell_escape(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    allow_shell_escape: bool,
) -> Result<ProjectMeta, String> {
    let meta = shared_shell_escape::change(
        &project_id,
        allow_shell_escape,
        shared_shell_escape::ask(app.clone(), project_id.clone()),
        &state.compile_lock,
    )
    .await?;
    let _ = publish_project_state_changed(
        &app,
        &state,
        &project_id,
        meta.clone(),
        "shell-trust-changed",
        false,
        project_mutation_generation(project_id.clone()).ok(),
    );
    Ok(meta)
}

fn set_project_shell_escape_unlocked(
    project_id: &str,
    allow_shell_escape: bool,
    shared_project: Option<&str>,
) -> Result<ProjectMeta, String> {
    if allow_shell_escape {
        crate::trust::require_trusted(project_id, crate::trust::Capability::ShellEscape)?;
    }
    with_project_metadata(project_id, || {
        let mut meta = read_meta(project_id)?;
        if allow_shell_escape && !project_runs_code(&meta) {
            return Err(SHELL_ESCAPE_NEEDS_LATEXMK.into());
        }
        if allow_shell_escape {
            write_shell_escape_trust_for(project_id, shared_project)?;
        } else {
            revoke_shell_escape_trust(project_id)?;
        }
        meta.allow_shell_escape = allow_shell_escape;
        Ok(meta)
    })
}

pub(crate) fn validate_tex_flavor(
    engine: &str,
    flavor: Option<&str>,
) -> Result<Option<String>, String> {
    match flavor.map(str::trim) {
        None | Some("") | Some("auto") => Ok(None),
        Some(value) if crate::document_engine::LatexmkFlavor::parse(value).is_some() => {
            if engine == "latexmk" {
                Ok(Some(value.to_string()))
            } else {
                Err("an explicit compiler needs the latexmk engine".into())
            }
        }
        Some(other) => Err(format!("unknown compiler: {other}")),
    }
}

fn epoch_seconds() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

async fn collect_tex_spec() -> Result<Option<TexSpec>, String> {
    let Some(active) = crate::tex_distro::active_latexmk_distribution() else {
        return Ok(None::<TexSpec>);
    };
    // No tlmgr (e.g. MiKTeX, which installs packages on the fly) still yields
    // a distribution pin; the package map just stays empty.
    let packages = match active.tlmgr.as_deref() {
        Some(tlmgr) => crate::latex_engine::tlmgr_installed_versions_at(tlmgr).await?,
        None => std::collections::BTreeMap::new(),
    };
    Ok(Some(TexSpec {
        distribution: active.kind,
        distribution_label: active.label,
        packages,
        recorded_at: epoch_seconds(),
    }))
}

/// Capture the local TeX distribution + tlmgr package versions into the
/// project's reproducibility pin. Called after a project switches to latexmk.
/// The slow part (tlmgr info, seconds) runs before the lock is taken.
#[tauri::command]
pub async fn record_project_tex_spec(
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
) -> Result<Option<TexSpec>, String> {
    record_tex_spec(&state, project_id).await
}

pub(crate) fn record_tex_spec_for_new_project<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    project_id: &str,
) -> Option<tauri::async_runtime::JoinHandle<()>> {
    use tauri::Manager as _;
    if !read_meta(project_id).is_ok_and(|meta| meta.engine == crate::config::LATEXMK_ENGINE) {
        return None;
    }
    let app = app.clone();
    let project_id = project_id.to_owned();
    Some(tauri::async_runtime::spawn(async move {
        let state = app.state::<crate::state::AppState>();
        let _ = record_tex_spec(&state, project_id).await;
    }))
}

async fn record_tex_spec(
    state: &crate::state::AppState,
    project_id: String,
) -> Result<Option<TexSpec>, String> {
    let spec = collect_tex_spec().await?;
    let Some(spec) = spec else { return Ok(None) };
    let _guard = state.compile_lock.lock().await;
    with_project_metadata(&project_id, || {
        let mut meta = read_meta(&project_id)?;
        if meta.engine != "latexmk" {
            return Ok(None);
        }
        meta.tex = Some(spec.clone());
        write_meta(&project_id, &meta)?;
        Ok(Some(spec))
    })
}

#[derive(Serialize)]
pub struct TexStatus {
    pub pinned_label: String,
    pub local_label: Option<String>,
    pub distribution_differs: bool,
    pub missing_packages: Vec<String>,
    pub can_install_missing: bool,
}

#[tauri::command]
pub async fn project_tex_status(project_id: String) -> Result<Option<TexStatus>, String> {
    let prepared = tauri::async_runtime::spawn_blocking(
        move || -> Result<Option<(TexSpec, Option<crate::tex_distro::TexDistribution>)>, String> {
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
            let meta = read_meta(&project_id)?;
            if meta.engine != "latexmk" {
                return Ok(None);
            }
            let Some(spec) = meta.tex else {
                return Ok(None);
            };
            let active = crate::tex_distro::active_latexmk_distribution();
            Ok(Some((spec, active)))
        },
    )
    .await
    .map_err(|e| e.to_string())??;
    let Some((spec, active)) = prepared else {
        return Ok(None);
    };
    let local_label = active.as_ref().map(|d| d.label.clone());
    let active_tlmgr = active.as_ref().and_then(|d| d.tlmgr.as_deref());
    let can_install = active_tlmgr.is_some();
    let missing_packages = match active_tlmgr {
        Some(tlmgr) if !spec.packages.is_empty() => {
            let installed = crate::latex_engine::tlmgr_installed_versions_at(tlmgr)
                .await?
                .into_keys()
                .collect::<std::collections::BTreeSet<_>>();
            spec.packages
                .keys()
                .filter(|name| !installed.contains(*name))
                .cloned()
                .collect()
        }
        _ => Vec::new(),
    };
    let distribution_differs = local_label.as_deref() != Some(spec.distribution_label.as_str());
    Ok(Some(TexStatus {
        pinned_label: spec.distribution_label,
        local_label,
        distribution_differs,
        missing_packages,
        can_install_missing: can_install,
    }))
}

pub(crate) fn write_build_metadata(
    project_id: &str,
    revision: u64,
    engine: &str,
    output_id: Option<&str>,
    compile_time_ms: u64,
) {
    use sha2::Digest;
    let Ok(_worktree) = crate::worktree_lock::ProjectWorktreeLock::exclusive(project_id) else {
        return;
    };
    let Ok(dir) = paths::builds_metadata_dir(project_id) else {
        return;
    };
    let tex = read_meta(project_id).ok().and_then(|meta| meta.tex);
    let lockfile_hash = tex.as_ref().map(|spec| {
        let serialized = serde_json::to_vec(&spec.packages).unwrap_or_default();
        format!("sha256:{:x}", sha2::Sha256::digest(&serialized))
    });
    let record = serde_json::json!({
        "revision": revision,
        "engine": engine,
        "distribution": tex.as_ref().map(|spec| spec.distribution_label.clone()),
        "lockfile_hash": lockfile_hash,
        "output_id": output_id,
        "compile_time_ms": compile_time_ms,
        "completed_at": epoch_seconds(),
    });
    let path = dir.join(format!("build-{revision:010}.json"));
    if let Ok(bytes) = serde_json::to_vec_pretty(&record) {
        let _ = std::fs::write(path, bytes);
    }
    prune_build_metadata(&dir, 20);
}

fn prune_build_metadata(dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| name.starts_with("build-") && name.ends_with(".json"))
        .collect();
    if names.len() <= keep {
        return;
    }
    names.sort();
    let excess = names.len() - keep;
    for name in names.into_iter().take(excess) {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

pub(crate) fn engine_for_main_document(
    current_engine: &str,
    main_doc: &str,
) -> Result<String, String> {
    let current = current_engine.trim().to_ascii_lowercase();
    let current_is_calepin = current == "calepin";
    let current_is_other_format = matches!(
        current.as_str(),
        "typst" | "typ" | "markdown" | "md" | "pandoc" | "quarto" | "qmd" | "calepin"
    );
    let lower = main_doc.to_ascii_lowercase();
    let selected = if lower.ends_with(".typ") && current_is_calepin {
        "calepin".to_owned()
    } else if lower.ends_with(".typ") {
        "typst".to_owned()
    } else if lower.ends_with(".md") || lower.ends_with(".markdown") {
        "markdown".to_owned()
    } else if lower.ends_with(".qmd") || lower.ends_with(".rmd") {
        "quarto".to_owned()
    } else if current_is_other_format {
        default_engine()
    } else {
        current_engine.to_owned()
    };
    crate::document_engine::engine_for(&selected, main_doc)?;
    Ok(selected)
}

pub(crate) fn engine_for_untrusted_project(main_doc: &str) -> Result<String, String> {
    engine_for_main_document(&default_engine(), main_doc)
}

pub(crate) fn engine_for_new_project(main_doc: &str) -> Result<String, String> {
    let engine = engine_for_untrusted_project(main_doc)?;
    if engine != default_engine() || crate::config::latex_default_engine_choice().is_none() {
        return Ok(engine);
    }
    let latexmk = crate::config::LATEXMK_ENGINE.to_owned();
    crate::document_engine::engine_for(&latexmk, main_doc)?;
    Ok(latexmk)
}

pub(crate) fn template_engine(
    main_doc: &str,
    tex_flavor: Option<&str>,
) -> Result<(String, Option<String>), String> {
    let engine = engine_for_new_project(main_doc)?;
    let pinned = tex_flavor
        .and_then(crate::document_engine::LatexmkFlavor::parse)
        .filter(|_| {
            oleafly_core::SourceFamily::of(main_doc) == Some(oleafly_core::SourceFamily::Latex)
        })
        .filter(|_| {
            crate::document_engine::engine_for(crate::config::LATEXMK_ENGINE, main_doc).is_ok()
        });
    Ok(match pinned {
        Some(flavor) => (
            crate::config::LATEXMK_ENGINE.to_string(),
            Some(flavor.as_str().to_string()),
        ),
        None => (engine, None),
    })
}

pub(crate) fn declared_template_engine(
    declared: &str,
    main_doc: &str,
    tex_flavor: Option<&str>,
) -> Result<(String, Option<String>), String> {
    let notebook = oleafly_core::Engine::named(declared)
        .filter(|engine| {
            matches!(
                engine,
                oleafly_core::Engine::Quarto | oleafly_core::Engine::Calepin
            )
        })
        .map(oleafly_core::Engine::manifest_name)
        .filter(|name| crate::document_engine::engine_for(name, main_doc).is_ok());
    match notebook {
        Some(name) => Ok((name.to_owned(), None)),
        None => template_engine(main_doc, tex_flavor),
    }
}

#[tauri::command(async)]
pub fn set_default_latex_engine(engine: String) -> Result<(), String> {
    crate::config::set_latex_default_engine_choice(&engine)
}

fn project_main_file_is_usable(project_id: &str, main_doc: &str) -> bool {
    resolve(project_id, main_doc).is_ok_and(|path| path.is_file())
        && engine_for_untrusted_project(main_doc).is_ok()
}

fn infer_external_main_document(root: &Path, preferred: &str) -> Result<String, String> {
    let detection =
        oleafly_core::detect_main_document(root, &oleafly_core::DetectOptions::default())
            .map_err(|error| error.to_string())?;
    oleafly_core::SourceFamily::of(preferred)
        .and_then(|family| detection.best_of(family))
        .or_else(|| detection.best())
        .map(str::to_owned)
        .ok_or_else(|| {
            if detection.truncated {
                "project metadata is invalid and no supported main document was found within the bounded worktree scan".into()
            } else {
                "project metadata is invalid and the worktree has no supported main document".into()
            }
        })
}

fn reconcile_external_worktree_meta(
    project_id: &str,
    previous: &ProjectMeta,
) -> Result<ProjectMeta, String> {
    let root = paths::project_dir(project_id)?;
    let mut meta = read_meta(project_id).unwrap_or_else(|_| previous.clone());
    if meta.name.trim().is_empty() {
        meta.name = previous.name.clone();
    }
    if !project_main_file_is_usable(project_id, &meta.main_doc) {
        meta.main_doc = if project_main_file_is_usable(project_id, &previous.main_doc) {
            previous.main_doc.clone()
        } else {
            infer_external_main_document(&root, &previous.main_doc)?
        };
    }

    let requested_engine = if meta.engine == "latexmk" && previous.engine != "latexmk" {
        engine_for_untrusted_project(&meta.main_doc)?
    } else {
        engine_for_main_document(&meta.engine, &meta.main_doc)
            .and_then(|engine| {
                crate::document_engine::engine_for(&engine, &meta.main_doc).map(|_| engine)
            })
            .unwrap_or(engine_for_untrusted_project(&meta.main_doc)?)
    };
    meta.engine = requested_engine;
    if meta.engine != "latexmk" {
        meta.tex_flavor = None;
    }
    write_device_meta(project_id, &meta)?;
    read_meta(project_id)
}

#[tauri::command(async)]
pub fn create_markdown_project(name: String) -> Result<String, String> {
    let root = paths::projects_root()?;
    create_markdown_project_in(&root, name, true)
}

fn create_markdown_project_in(
    root: &Path,
    name: String,
    coordinate_worktree: bool,
) -> Result<String, String> {
    let reservation = reserve_unique_project_directory(root, coordinate_worktree)?;
    let dir = reservation.path().to_path_buf();
    let project_id = create_project_transaction(reservation, || {
        std::fs::write(dir.join("main.md"), DEFAULT_MAIN_MARKDOWN).map_err(|e| e.to_string())?;
        write_meta_at(
            &dir.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name,
                main_doc: "main.md".into(),
                engine: "markdown".into(),
                color: String::new(),
                kind: String::new(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                typst: None,
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: crate::pdf_sync::new_project_default(),
                extra: HashMap::new(),
            },
        )
    })?;
    if coordinate_worktree {
        initialize_git_for_new_project(&project_id);
    }
    Ok(project_id)
}

#[tauri::command]
pub async fn rename_project(project_id: String, name: String) -> Result<ProjectMeta, String> {
    tauri::async_runtime::spawn_blocking(move || rename_project_blocking(project_id, name))
        .await
        .map_err(|error| format!("project rename task failed: {error}"))?
}

pub(crate) fn rename_project_blocking(
    project_id: String,
    name: String,
) -> Result<ProjectMeta, String> {
    if crate::project_location::kind_of(&project_id)? == ProjectKind::Linked {
        return rename_linked_project(&project_id, name.trim());
    }
    with_project_metadata(&project_id, || {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(crate::app_error::AppError::new("project.name_empty").into());
        }
        let mut meta = read_meta(&project_id)?;
        meta.name = trimmed.to_string();
        write_meta(&project_id, &meta)?;
        Ok(meta)
    })
}

fn rename_linked_project(project_id: &str, name: &str) -> Result<ProjectMeta, String> {
    if name.is_empty() {
        return Err(crate::app_error::AppError::new("project.name_empty").into());
    }
    crate::linked_registry::update(project_id, |record| {
        record.display_name = Some(name.to_string());
        Ok(())
    })?;
    read_meta(project_id)
}

fn linked_display_name_override(project_id: &str) -> Option<String> {
    match crate::linked_registry::cached_membership(project_id) {
        Ok(crate::linked_registry::Membership::Active(member)) => member
            .record
            .display_name
            .filter(|name| !name.trim().is_empty()),
        _ => None,
    }
}

#[tauri::command]
pub async fn project_manifest_home(
    project_id: String,
) -> Result<crate::project_manifest::ManifestHome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::project_manifest::route_project(&project_id).map(|route| route.home())
    })
    .await
    .map_err(|error| format!("project settings lookup failed: {error}"))?
}

#[tauri::command]
pub async fn save_project_settings_to_folder(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
) -> Result<ProjectMeta, String> {
    let owned = project_id.clone();
    let (meta, generation) = tauri::async_runtime::spawn_blocking(move || {
        save_project_settings_to_folder_blocking(&owned)
    })
    .await
    .map_err(|error| format!("project settings task failed: {error}"))??;
    let _ = publish_project_state_changed(
        &app,
        &state,
        &project_id,
        meta.clone(),
        "project-settings-saved",
        true,
        Some(generation),
    );
    Ok(meta)
}

fn save_project_settings_to_folder_blocking(
    project_id: &str,
) -> Result<(ProjectMeta, u64), String> {
    let admission = admit_mutation(
        project_id,
        vec![MutationScope::file(
            crate::project_location::MANIFEST_FILE.to_string(),
        )],
        None,
    )?;
    admission.run(|| {
        with_project_metadata_lock_held(project_id, || {
            let route = crate::project_manifest::route_project(project_id)?;
            let Route::Sidecar {
                location,
                foreign: false,
            } = &route
            else {
                return Err(crate::app_error::AppError::new("project.settings_file_exists").into());
            };
            let meta = read_routed_meta(project_id, &route)?;
            if !project_main_file_is_usable(project_id, &meta.main_doc) {
                return Err(crate::app_error::AppError::new("project.settings_need_main").into());
            }
            crate::project_manifest::create_folder_manifest(
                &location.root,
                &crate::project_manifest::FolderSettings {
                    name: &meta.name,
                    main_doc: &meta.main_doc,
                    engine: &meta.engine,
                    tex_flavor: meta.tex_flavor.as_deref(),
                    typst: meta.typst.as_ref(),
                    dictionary_locale: meta.dictionary_locale.as_deref(),
                },
            )
            .map_err(|failure| settings_write_failure(location, failure))?;
            write_routed_meta(project_id, &route, &meta, MetaWrite::Device)?;
            read_meta(project_id)
        })
    })
}

fn settings_write_failure(
    location: &ProjectLocation,
    failure: crate::folder_write::WriteFailure,
) -> String {
    crate::folder_write::Folder::of(location).describe(
        &location.root.join(crate::project_location::MANIFEST_FILE),
        crate::project_location::MANIFEST_FILE,
        failure,
        String::from,
    )
}

#[tauri::command]
pub async fn project_compile_folder(
    project_id: String,
    main_doc: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let location = crate::project_location::locate(&project_id)?;
        Ok(location.compile_search_relative(&main_doc))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn get_project<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
) -> Result<ProjectMeta, String> {
    let (project, _git_initialization) = open_project(&app, &state, project_id).await?;
    Ok(project)
}

async fn open_project<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &crate::state::AppState,
    project_id: String,
) -> Result<(ProjectMeta, tauri::async_runtime::JoinHandle<()>), String> {
    paths::validate_project_id(&project_id)?;
    let marker_project_id = project_id.clone();
    let recovery_pending = tauri::async_runtime::spawn_blocking(move || {
        crate::worktree_lock::pending_restore_marker_exists(&marker_project_id)
    })
    .await
    .map_err(|error| format!("project open task failed: {error}"))??;
    if !recovery_pending {
        let read_project_id = project_id.clone();
        let project = tauri::async_runtime::spawn_blocking(move || {
            let _ = refresh_linked_mirror(&read_project_id);
            settle_opened_folder(&read_project_id);
            let project = read_meta(&read_project_id)?;
            crate::project_recents::record_project_opened_now(&read_project_id);
            Ok::<ProjectMeta, String>(project)
        })
        .await
        .map_err(|error| format!("project open task failed: {error}"))??;
        return Ok((project, schedule_git_initialization(project_id)));
    }
    let admission = admit_restore_recovery_mutation(
        &project_id,
        vec![MutationScope::subtree(String::new())],
        None,
    )?;
    let _compile = state.compile_lock.lock().await;
    let _figure_compile = state.figure_compile_lock.lock().await;
    let recovery_project_id = project_id.clone();
    let ((project, recovered), generation) = tauri::async_runtime::spawn_blocking(move || {
        recover_project_on_open_blocking(&recovery_project_id, admission)
    })
    .await
    .map_err(|error| format!("project recovery task failed: {error}"))??;
    let recorded = project_id.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        crate::project_recents::record_project_opened_now(&recorded)
    })
    .await;
    if recovered {
        let _ = publish_project_state_changed(
            app,
            state,
            &project_id,
            project.clone(),
            "checkpoint-restore-recovered",
            true,
            Some(generation),
        );
    }
    Ok((project, schedule_git_initialization(project_id)))
}

fn recover_project_on_open_blocking(
    project_id: &str,
    admission: MutationAdmission,
) -> Result<((ProjectMeta, bool), u64), String> {
    admission.run_with_change_status(|| {
        with_project_metadata_lock_held(project_id, || {
            let recovered = crate::checkpoints::recover_interrupted_restore_lock_held(project_id)?;
            let project = read_meta(project_id)?;
            Ok(((project, recovered), recovered))
        })
    })
}

#[cfg(test)]
pub(crate) fn recover_project_on_open_for_test(
    project_id: &str,
) -> Result<(ProjectMeta, bool), String> {
    let admission = admit_restore_recovery_mutation(
        project_id,
        vec![MutationScope::subtree(String::new())],
        None,
    )?;
    let ((project, recovered), _) = recover_project_on_open_blocking(project_id, admission)?;
    Ok((project, recovered))
}

#[tauri::command]
pub async fn set_project_color(project_id: String, color: String) -> Result<ProjectMeta, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_project_metadata(&project_id, || {
            let mut meta = read_meta(&project_id)?;
            meta.color = color;
            write_meta(&project_id, &meta)?;
            Ok(meta)
        })
    })
    .await
    .map_err(|error| format!("failed to set the project color: {error}"))?
}

/// Open the webview devtools. Only does anything in debug builds (`tauri dev`),
/// where devtools are compiled in; a no-op in release.
#[tauri::command]
pub fn open_devtools(webview: tauri::Webview) {
    #[cfg(debug_assertions)]
    webview.open_devtools();
    #[cfg(not(debug_assertions))]
    let _ = webview;
}

fn project_meta_for_enumeration_lock_held(
    project_id: &str,
    directory: &Path,
) -> Result<ProjectMeta, String> {
    paths::validate_project_id(project_id)?;
    let metadata_path = directory.join("project.json");
    let metadata =
        std::fs::symlink_metadata(&metadata_path).map_err(|error| match error.kind() {
            std::io::ErrorKind::NotFound => "it has no project.json".to_string(),
            _ => format!("project metadata is unavailable: {error}"),
        })?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("project metadata is not a regular file".into());
    }
    read_meta(project_id)
}

fn log_project_enumeration_skip(project_id: &str, error: &str) {
    static LOGGED: Mutex<Option<HashSet<String>>> = Mutex::new(None);
    let message = format!("Skipping project directory {project_id:?}: {error}");
    let first = LOGGED
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get_or_insert_with(HashSet::new)
        .insert(message.clone());
    if !first {
        return;
    }
    #[cfg(debug_assertions)]
    eprintln!("{message}");
    let _ = append_app_log(message);
}

fn recovery_pending_project_info(
    project_id: String,
    location: crate::project_availability::ProjectLocationInfo,
) -> ProjectInfo {
    ProjectInfo {
        name: project_id.clone(),
        main_doc: String::new(),
        engine: String::new(),
        kind: String::new(),
        created_at: 0.0,
        updated_at: 0.0,
        color: String::new(),
        has_preview: false,
        exports: Vec::new(),
        forked_from: None,
        recovery_pending: true,
        location,
        last_opened_at: 0.0,
        shared: None,
        imported_from: None,
        related_project: None,
        loose_file: false,
        id: project_id,
    }
}

const PROJECT_ENUMERATION_LOCK_BUDGET: std::time::Duration = std::time::Duration::from_millis(750);

fn project_export_infos(
    private_dir: Option<&Path>,
    legacy: &[ExportRecord],
) -> Vec<ProjectExportInfo> {
    joined_export_history(
        legacy.to_vec(),
        private_dir.map(stored_export_history).unwrap_or_default(),
    )
    .iter()
    .map(|export| ProjectExportInfo {
        date: export.date,
        filename: export.filename.clone(),
        path: export.path.clone(),
        format: Path::new(&export.filename)
            .extension()
            .and_then(std::ffi::OsStr::to_str)
            .unwrap_or_default()
            .to_ascii_lowercase(),
    })
    .collect()
}

enum EnumerationAdmission {
    Readable(crate::worktree_lock::ProjectWorktreeLock),
    RecoveryPending,
    Skip,
}

fn admit_enumeration(project_id: &str) -> EnumerationAdmission {
    let error = match crate::worktree_lock::ProjectWorktreeLock::shared_bounded(
        project_id,
        PROJECT_ENUMERATION_LOCK_BUDGET,
    ) {
        Ok(lock) => return EnumerationAdmission::Readable(lock),
        Err(error) => error,
    };
    match crate::worktree_lock::pending_restore_marker_exists(project_id) {
        Ok(true) => EnumerationAdmission::RecoveryPending,
        Ok(false) => match crate::worktree_lock::ProjectWorktreeLock::shared_bounded(
            project_id,
            PROJECT_ENUMERATION_LOCK_BUDGET,
        ) {
            Ok(lock) => EnumerationAdmission::Readable(lock),
            Err(retry_error) => {
                log_project_enumeration_skip(
                    project_id,
                    &format!("{error}; retry failed: {retry_error}"),
                );
                EnumerationAdmission::Skip
            }
        },
        Err(marker_error) => {
            log_project_enumeration_skip(
                project_id,
                &format!("{error}; could not inspect recovery marker: {marker_error}"),
            );
            EnumerationAdmission::Skip
        }
    }
}

pub(crate) fn linked_listing_meta(project_id: &str) -> Option<ProjectMeta> {
    let state_dir = crate::project_location::linked_state_dir(project_id).ok()??;
    let path = state_dir.join(crate::project_location::MANIFEST_FILE);
    let metadata = std::fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file()
        || metadata.file_type().is_symlink()
        || paths::is_reparse_point(&metadata)
    {
        return None;
    }
    parse_project_meta(&std::fs::read(&path).ok()?).ok()
}

pub(crate) fn linked_display_name(
    record: &crate::linked_registry::LinkRecord,
    meta: Option<&ProjectMeta>,
) -> String {
    record
        .display_name
        .clone()
        .filter(|name| !name.trim().is_empty())
        .or_else(|| {
            meta.map(|meta| meta.name.clone())
                .filter(|name| !name.is_empty())
        })
        .or_else(|| {
            record
                .detected_title
                .clone()
                .filter(|name| !name.trim().is_empty())
        })
        .or_else(|| {
            Path::new(&record.canonical_path)
                .file_name()
                .map(|name| oleafly_core::project_title::cleaned_name(&name.to_string_lossy()))
        })
        .unwrap_or_else(|| record.id.clone())
}

fn linked_project_info(
    record: &crate::linked_registry::LinkRecord,
    home: Option<&Path>,
) -> Option<ProjectInfo> {
    use crate::project_availability::{
        abbreviated_display_path, ProjectAvailability, ProjectLocationInfo,
    };
    let location = ProjectLocationInfo::Linked {
        display_path: abbreviated_display_path(Path::new(&record.canonical_path), home),
        availability: ProjectAvailability::Unknown,
    };
    let _worktree = match admit_enumeration(&record.id) {
        EnumerationAdmission::Readable(lock) => lock,
        EnumerationAdmission::RecoveryPending => {
            return Some(recovery_pending_project_info(record.id.clone(), location))
        }
        EnumerationAdmission::Skip => return None,
    };
    let meta = linked_listing_meta(&record.id);
    let engine = meta
        .as_ref()
        .map(|meta| meta.engine.clone())
        .filter(|engine| !engine.is_empty())
        .unwrap_or_else(default_engine);
    let main_doc = meta
        .as_ref()
        .map(|meta| meta.main_doc.clone())
        .unwrap_or_default();
    let has_preview = !main_doc.is_empty()
        && crate::document_engine::existing_compiled_pdf_path(&record.id, &engine, &main_doc)
            .ok()
            .flatten()
            .is_some_and(|path| path.is_file());
    Some(ProjectInfo {
        id: record.id.clone(),
        name: linked_display_name(record, meta.as_ref()),
        main_doc,
        engine,
        kind: meta.as_ref().map_or_else(
            || "document".to_string(),
            |meta| listed_kind(&record.id, meta, true),
        ),
        created_at: record.created_at as f64 / 1000.0,
        updated_at: record.changed_at.map_or(0.0, |at| at as f64 / 1000.0),
        color: meta
            .as_ref()
            .map(|meta| meta.color.clone())
            .unwrap_or_default(),
        has_preview,
        exports: meta
            .as_ref()
            .map(|meta| {
                let private_dir = crate::project_location::linked_state_dir(&record.id)
                    .ok()
                    .flatten()
                    .map(|dir| {
                        crate::project_location::private_state_dir(
                            crate::project_location::ProjectKind::Linked,
                            &dir,
                        )
                    });
                project_export_infos(private_dir.as_deref(), &meta.exports)
            })
            .unwrap_or_default(),
        forked_from: None,
        recovery_pending: false,
        location,
        last_opened_at: record.last_opened_at as f64 / 1000.0,
        shared: None,
        imported_from: meta.as_ref().and_then(|meta| imported_service(&meta.extra)),
        related_project: meta
            .as_ref()
            .and_then(|meta| related_project_of(&meta.extra)),
        loose_file: record.loose_file,
    })
}

fn linked_listing_entries() -> Vec<crate::linked_registry::LinkEntry> {
    crate::linked_registry::list().unwrap_or_else(|error| {
        log_project_enumeration_skip("linked registry", &error);
        Vec::new()
    })
}

fn claimed_by_linked_registry(entries: &[crate::linked_registry::LinkEntry]) -> HashSet<String> {
    entries
        .iter()
        .filter(|entry| match entry {
            crate::linked_registry::LinkEntry::Record(record) => record.is_active(),
            crate::linked_registry::LinkEntry::Corrupt { .. } => true,
        })
        .map(|entry| entry.id().to_string())
        .collect()
}

#[tauri::command]
pub async fn list_projects() -> Result<Vec<ProjectInfo>, String> {
    tauri::async_runtime::spawn_blocking(list_projects_blocking)
        .await
        .map_err(|error| format!("failed to list projects: {error}"))?
}

pub(crate) fn list_projects_blocking() -> Result<Vec<ProjectInfo>, String> {
    let (note_revision, note_root) = crate::note_index::listing_marks();
    let root = paths::projects_root()?;
    let linked = linked_listing_entries();
    let linked_ids = claimed_by_linked_registry(&linked);
    let opened = crate::project_recents::library_opened_at();
    let mut out = Vec::new();
    let entries = std::fs::read_dir(&root).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let id = entry.file_name().to_string_lossy().into_owned();
        if let Err(error) = paths::validate_plain_project_id(&id) {
            if !id.starts_with(".oleafly-") {
                log_project_enumeration_skip(&id, &error);
            }
            continue;
        }
        if linked_ids.contains(&id) {
            continue;
        }
        let _worktree = match admit_enumeration(&id) {
            EnumerationAdmission::Readable(lock) => lock,
            EnumerationAdmission::RecoveryPending => {
                out.push(recovery_pending_project_info(
                    id,
                    crate::project_availability::ProjectLocationInfo::Library,
                ));
                continue;
            }
            EnumerationAdmission::Skip => continue,
        };
        let meta = match project_meta_for_enumeration_lock_held(&id, &entry.path()) {
            Ok(meta) => meta,
            Err(error) => {
                log_project_enumeration_skip(&id, &error);
                continue;
            }
        };
        if meta.hidden {
            continue;
        }
        let fs_meta = entry.metadata().ok();
        let updated_at = fs_meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0);
        let created_at = fs_meta
            .as_ref()
            .and_then(|m| m.created().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64())
            .unwrap_or(updated_at);
        let has_preview =
            crate::document_engine::existing_compiled_pdf_path(&id, &meta.engine, &meta.main_doc)
                .ok()
                .flatten()
                .is_some_and(|path| path.is_file());
        let exports = project_export_infos(
            Some(
                &entry
                    .path()
                    .join(crate::project_location::LIBRARY_STATE_DIR),
            ),
            &meta.exports,
        );
        let imported_from = imported_service(&meta.extra);
        let related_project = related_project_of(&meta.extra);
        let kind = listed_kind(&id, &meta, false);
        out.push(ProjectInfo {
            name: if meta.name.is_empty() {
                id.clone()
            } else {
                meta.name
            },
            main_doc: meta.main_doc,
            engine: if meta.engine.is_empty() {
                default_engine()
            } else {
                meta.engine
            },
            kind,
            created_at,
            color: meta.color,
            has_preview,
            exports,
            forked_from: meta.forked_from,
            recovery_pending: false,
            location: crate::project_availability::ProjectLocationInfo::Library,
            last_opened_at: opened.get(&id).map_or(0.0, |at| *at as f64 / 1000.0),
            shared: crate::collab::share::sharing_of(&id),
            imported_from,
            related_project,
            loose_file: false,
            id,
            updated_at,
        });
    }
    let home = crate::project_availability::display_home();
    for entry in &linked {
        match entry {
            crate::linked_registry::LinkEntry::Record(record) if record.is_active() => {
                if let Some(info) = linked_project_info(record, home.as_deref()) {
                    out.push(info);
                }
            }
            crate::linked_registry::LinkEntry::Record(_) => {}
            crate::linked_registry::LinkEntry::Corrupt { id, error } => {
                log_project_enumeration_skip(id, error);
            }
        }
    }
    out.sort_by(|a, b| {
        b.updated_at
            .partial_cmp(&a.updated_at)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    crate::note_index::remember(&out, note_revision, note_root);
    Ok(out)
}

#[tauri::command(async)]
pub fn create_project<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
) -> Result<String, String> {
    let project_id = create_blank_project(name)?;
    record_tex_spec_for_new_project(&app, &project_id);
    crate::app_usage::feature_event(
        "doc.create.blank",
        "doc.create",
        "doc",
        Some(true),
        None,
        &[("kind", oleafly_usage::Prop::Str("blank".to_string()))],
    );
    Ok(project_id)
}

pub(crate) fn create_blank_project(name: String) -> Result<String, String> {
    let engine = engine_for_new_project(&default_main_doc())?;
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let dir = reservation.path().to_path_buf();
    let project_id = create_project_transaction(reservation, || {
        std::fs::write(dir.join("main.tex"), DEFAULT_MAIN_TEX).map_err(|e| e.to_string())?;
        write_meta_at(
            &dir.join("project.json"),
            &fresh_meta(name, default_main_doc(), engine),
        )
    })?;
    initialize_git_for_new_project(&project_id);
    Ok(project_id)
}

fn fresh_meta(name: String, main_doc: String, engine: String) -> ProjectMeta {
    let mut meta = ProjectMeta {
        name,
        main_doc,
        engine,
        checkpoints: oleafly_core::CheckpointPolicy::default(),
        ..Default::default()
    };
    crate::pdf_sync::adopt_default(&mut meta);
    meta
}

pub(crate) fn create_online_shell(
    name: String,
    main_doc: Option<&str>,
    flavor: Option<&str>,
    origin: serde_json::Value,
    finalize: impl FnOnce(&str) -> Result<(), String>,
) -> Result<String, String> {
    let main_doc = main_doc
        .map(str::trim)
        .filter(|main| !main.is_empty() && engine_for_untrusted_project(main).is_ok())
        .map_or_else(default_main_doc, str::to_owned);
    let engine = engine_for_new_project(&main_doc).unwrap_or_else(|_| default_engine());
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let dir = reservation.path().to_path_buf();
    let project_id = reservation.project_id().to_owned();
    let created = create_project_transaction(reservation, || {
        let mut meta = fresh_meta(name, main_doc, engine);
        adopt_online_engine(&mut meta, flavor);
        meta.extra.insert("importedFrom".to_string(), origin);
        write_meta_at(&dir.join("project.json"), &meta)?;
        finalize(&project_id)
    })?;
    initialize_git_for_new_project(&created);
    Ok(created)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfConversionFigure {
    pub name: String,
    pub data_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdHocProjectFile {
    pub path: String,
    pub data_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAdHocProjectRequest {
    pub name: String,
    pub target: String,
    pub text: Option<String>,
    pub main_file: Option<String>,
    pub files: Vec<AdHocProjectFile>,
}

fn safe_ad_hoc_project_path(path: &str) -> Result<PathBuf, String> {
    if path.is_empty() || path.len() > 4096 || path.contains('\\') {
        return Err("A converted file has an invalid path.".into());
    }
    let candidate = Path::new(path);
    let components: Vec<_> = candidate.components().collect();
    if components.is_empty()
        || components.len() > MAX_WALK_DEPTH
        || components
            .iter()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return Err("A converted file has an invalid path.".into());
    }
    let mut normalized = PathBuf::new();
    for component in components {
        let std::path::Component::Normal(segment) = component else {
            return Err("A converted file has an invalid path.".into());
        };
        let segment = segment
            .to_str()
            .ok_or_else(|| "A converted filename is not valid Unicode.".to_string())?;
        if !oleafly_core::portable::is_portable_component(segment) {
            return Err(
                "A converted file has a name that is not portable across platforms.".into(),
            );
        }
        if [".git", ".oleafly", "project.json"]
            .iter()
            .any(|reserved| segment.eq_ignore_ascii_case(reserved))
        {
            return Err("A converted file uses a reserved project path.".into());
        }
        normalized.push(segment);
    }
    Ok(normalized)
}

#[tauri::command]
pub async fn create_project_from_ad_hoc<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: CreateAdHocProjectRequest,
) -> Result<String, String> {
    let project_id =
        tauri::async_runtime::spawn_blocking(move || create_project_from_ad_hoc_blocking(request))
            .await
            .map_err(|error| error.to_string())??;
    record_tex_spec_for_new_project(&app, &project_id);
    Ok(project_id)
}

fn create_project_from_ad_hoc_blocking(
    request: CreateAdHocProjectRequest,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    const MAX_FILES: usize = 5000;
    const MAX_TOTAL_BYTES: usize = 256 * 1024 * 1024;
    let project_name: String = request.name.trim().chars().take(200).collect();
    let project_name = if project_name.is_empty() {
        "Converted document".into()
    } else {
        project_name
    };
    let (default_main, engine, expected_extension) = match request.target.as_str() {
        "latex" => ("main.tex", engine_for_new_project("main.tex")?, "tex"),
        "markdown" => ("main.md", "markdown".into(), "md"),
        "typst" => ("main.typ", "typst".into(), "typ"),
        _ => return Err("Choose a LaTeX, Markdown, or Typst project.".into()),
    };
    if request.files.len() > MAX_FILES {
        return Err("The conversion produced too many project files.".into());
    }
    let source_bundle = request.main_file.is_some();
    if source_bundle == request.text.is_some() {
        return Err("The converter supplied an invalid project payload.".into());
    }
    let main_doc = request.main_file.unwrap_or_else(|| default_main.into());
    let main_path = safe_ad_hoc_project_path(&main_doc)?;
    let extension = main_path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    if !extension.eq_ignore_ascii_case(expected_extension) {
        return Err("The converted main document does not match the project type.".into());
    }

    let mut decoded = Vec::with_capacity(request.files.len() + usize::from(!source_bundle));
    let mut paths = HashSet::new();
    let mut total = 0_usize;
    for file in request.files {
        let relative = safe_ad_hoc_project_path(&file.path)?;
        let normalized = relative
            .to_str()
            .ok_or_else(|| "A converted filename is not valid Unicode.".to_string())?
            .replace('\\', "/");
        if !source_bundle && !normalized.starts_with("assets/") {
            return Err("Converted media must stay inside the assets folder.".into());
        }
        if !paths.insert(normalized.to_ascii_lowercase()) {
            return Err("The conversion produced duplicate file paths.".into());
        }
        let encoded = file.data_base64.trim();
        let estimated = encoded.len().saturating_mul(3) / 4;
        if total.saturating_add(estimated) > MAX_TOTAL_BYTES {
            return Err("The converted project is larger than the 256 MB limit.".into());
        }
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| format!("Could not decode {}.", file.path))?;
        total = total.saturating_add(bytes.len());
        if total > MAX_TOTAL_BYTES {
            return Err("The converted project is larger than the 256 MB limit.".into());
        }
        decoded.push((relative, bytes));
    }
    if source_bundle {
        let main_key = main_path
            .to_str()
            .ok_or_else(|| "The converted main document has an invalid name.".to_string())?
            .replace('\\', "/")
            .to_ascii_lowercase();
        if !paths.contains(&main_key) {
            return Err("The source bundle is missing its main document.".into());
        }
    } else {
        let text = request.text.unwrap_or_default();
        total = total.saturating_add(text.len());
        if total > MAX_TOTAL_BYTES {
            return Err("The converted project is larger than the 256 MB limit.".into());
        }
        decoded.push((main_path.clone(), text.into_bytes()));
    }

    static AD_HOC_PROJECT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let _guard = AD_HOC_PROJECT_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "The converted-project lock is unavailable.".to_string())?;
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let staging = create_unique_temporary_directory(&root, ".oleafly-converted-project")?;
    let result = (|| -> Result<(), String> {
        for (path, bytes) in decoded {
            let destination = staging.join(path);
            if let Some(parent) = destination.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|error| format!("Could not create a project folder: {error}"))?;
            }
            atomic_write(&destination, &bytes)
                .map_err(|error| format!("Could not write a converted file: {error}"))?;
        }
        write_meta_at(
            &staging.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name: project_name,
                main_doc,
                typst: crate::typst_toolchain::creation_pin(&engine),
                engine,
                color: String::new(),
                kind: String::new(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: crate::pdf_sync::new_project_default(),
                extra: HashMap::new(),
            },
        )
    })();
    if let Err(error) = result {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    let project_id = reservation.publish_staged(&staging)?;
    initialize_git_for_new_project(&project_id);
    Ok(project_id)
}

#[tauri::command]
pub async fn create_project_from_pdf_conversion<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    tex: String,
    figures: Vec<PdfConversionFigure>,
) -> Result<String, String> {
    let project_id = tauri::async_runtime::spawn_blocking(move || {
        create_project_from_pdf_conversion_blocking(name, tex, figures)
    })
    .await
    .map_err(|error| error.to_string())??;
    record_tex_spec_for_new_project(&app, &project_id);
    Ok(project_id)
}

fn create_project_from_pdf_conversion_blocking(
    name: String,
    tex: String,
    figures: Vec<PdfConversionFigure>,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    static PDF_IMPORT_PROJECT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let _guard = PDF_IMPORT_PROJECT_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "PDF import project lock is unavailable".to_string())?;
    let engine = engine_for_new_project(&default_main_doc())?;
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let staging = create_unique_temporary_directory(&root, ".oleafly-pdf-import")?;

    let initialize = || -> Result<(), String> {
        let mut figure_names = HashSet::new();
        let mut decoded = Vec::with_capacity(figures.len());
        for figure in figures {
            let figure_path = Path::new(&figure.name);
            let portable_name = !figure.name.is_empty()
                && !figure.name.contains('/')
                && !figure.name.contains('\\')
                && figure.name != "."
                && figure.name != ".."
                && figure_path.file_name().and_then(std::ffi::OsStr::to_str)
                    == Some(figure.name.as_str());
            if !portable_name {
                return Err(format!("invalid imported figure name: {}", figure.name));
            }
            if !figure_names.insert(figure.name.to_lowercase()) {
                return Err(format!("duplicate imported figure name: {}", figure.name));
            }
            let bytes = STANDARD
                .decode(figure.data_base64.trim())
                .map_err(|e| format!("invalid figure data for {}: {e}", figure.name))?;
            decoded.push((figure.name, bytes));
        }

        atomic_write(&staging.join("main.tex"), tex.as_bytes())
            .map_err(|e| format!("could not write converted LaTeX: {e}"))?;
        if !decoded.is_empty() {
            let assets = staging.join("assets");
            std::fs::create_dir(&assets).map_err(|e| format!("could not create assets: {e}"))?;
            for (figure_name, bytes) in decoded {
                atomic_write(&assets.join(figure_name), &bytes)
                    .map_err(|e| format!("could not write imported figure: {e}"))?;
            }
        }
        write_meta_at(
            &staging.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name,
                main_doc: default_main_doc(),
                engine,
                color: String::new(),
                kind: String::new(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                typst: None,
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: crate::pdf_sync::new_project_default(),
                extra: HashMap::new(),
            },
        )?;
        Ok(())
    };

    if let Err(error) = initialize() {
        if staging.exists() {
            let _ = std::fs::remove_dir_all(&staging);
        }
        return Err(error);
    }
    let project_id = reservation.publish_staged(&staging)?;
    initialize_git_for_new_project(&project_id);
    Ok(project_id)
}

#[tauri::command(async)]
pub fn create_typst_project(name: String) -> Result<String, String> {
    let root = paths::projects_root()?;
    create_typst_project_in(&root, name, true)
}

fn create_typst_project_in(
    root: &Path,
    name: String,
    coordinate_worktree: bool,
) -> Result<String, String> {
    let reservation = reserve_unique_project_directory(root, coordinate_worktree)?;
    let dir = reservation.path().to_path_buf();
    let project_id = create_project_transaction(reservation, || {
        std::fs::write(dir.join("main.typ"), DEFAULT_MAIN_TYPST).map_err(|e| e.to_string())?;
        write_meta_at(
            &dir.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name,
                main_doc: "main.typ".into(),
                engine: "typst".into(),
                color: String::new(),
                kind: String::new(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                typst: crate::typst_toolchain::creation_pin("typst"),
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: crate::pdf_sync::new_project_default(),
                extra: HashMap::new(),
            },
        )
    })?;
    if coordinate_worktree {
        initialize_git_for_new_project(&project_id);
    }
    Ok(project_id)
}

#[tauri::command]
pub async fn import_overleaf_project<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: Option<String>,
    path: String,
) -> Result<String, String> {
    crate::path_grants::require_open(&path)?;
    let project_id =
        tauri::async_runtime::spawn_blocking(move || import_overleaf_project_blocking(name, &path))
            .await
            .map_err(|e| e.to_string())??;
    record_tex_spec_for_new_project(&app, &project_id);
    Ok(project_id)
}

fn import_overleaf_project_blocking(name: Option<String>, path: &str) -> Result<String, String> {
    let path = Path::new(path);
    let source = if path.is_dir() {
        ImportSource::Folder(path)
    } else {
        ImportSource::Archive(path)
    };
    import_overleaf_project_blocking_with(name, source, |_| None, |_| Ok(()))
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveProject {
    pub(crate) path: String,
    pub(crate) name: String,
    pub(crate) folder: Option<usize>,
}

pub(crate) fn archive_projects(
    archive: &mut ProjectArchive,
) -> Result<Vec<ArchiveProject>, String> {
    let scan = create_unique_temporary_directory(&paths::projects_root()?, ".oleafly-archive-scan")
        .map_err(|error| error.to_string())?;
    let found = archive
        .extract_heads(&scan, detection_source)
        .map(|folders| project_folders(&scan, folders));
    let _ = std::fs::remove_dir_all(&scan);
    let found = found?;
    Ok(if found.len() < 2 { Vec::new() } else { found })
}

fn detection_source(rel: &str) -> bool {
    let name = rel.rsplit('/').next().unwrap_or(rel).to_ascii_lowercase();
    let extension = name.rsplit_once('.').map(|(_, extension)| extension);
    matches!(
        name.as_str(),
        "project.json" | "_quarto.yml" | "_quarto.yaml" | "latexmkrc" | ".latexmkrc"
    ) || matches!(
        extension,
        Some("tex" | "ltx" | "latex" | "typ" | "md" | "markdown" | "qmd" | "rmd")
    )
}

fn is_project_folder(dir: &Path) -> bool {
    dir.join("project.json").is_file()
        || infer_main_document(dir).is_ok_and(|main| !main.contains('/'))
}

fn project_folders(root: &Path, folders: Vec<(String, PathBuf)>) -> Vec<ArchiveProject> {
    let mut found: Vec<ArchiveProject> = Vec::new();
    if is_project_folder(root) {
        return found;
    }
    for (path, folder) in folders {
        let in_a_project = found.last().is_some_and(|project| {
            path.strip_prefix(project.path.as_str())
                .is_some_and(|inside| inside.starts_with('/'))
        });
        if in_a_project || !is_project_folder(&folder) {
            continue;
        }
        let main = infer_main_document(&folder).ok();
        found.push(ArchiveProject {
            name: oleafly_core::project_title::imported_project_title(
                &folder,
                main.as_deref(),
                &folder_label(&path),
            ),
            path,
            folder: None,
        });
    }
    found
}

pub(crate) fn folder_label(folder: &str) -> String {
    folder
        .rsplit('/')
        .find(|segment| !segment.trim().is_empty())
        .unwrap_or(folder)
        .to_string()
}

pub(crate) fn import_project_directory_blocking(
    name: Option<String>,
    dir: &str,
    fallback_main: fn(&Path) -> Option<String>,
) -> Result<String, String> {
    import_overleaf_project_blocking_with(
        name,
        ImportSource::Folder(Path::new(dir)),
        fallback_main,
        |_| Ok(()),
    )
}

#[derive(Clone, Copy)]
enum ImportSource<'a> {
    Archive(&'a Path),
    OnlineProject(&'a Path),
    Folder(&'a Path),
}

impl<'a> ImportSource<'a> {
    fn path(self) -> &'a Path {
        match self {
            Self::Archive(path) | Self::OnlineProject(path) | Self::Folder(path) => path,
        }
    }

    fn fallback_name(self) -> Option<String> {
        self.path()
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
    }
}

fn import_overleaf_project_blocking_with(
    name: Option<String>,
    source: ImportSource<'_>,
    fallback_main: fn(&Path) -> Option<String>,
    finalize: impl FnOnce(&str) -> Result<(), String>,
) -> Result<String, String> {
    let path = source.path();
    if !path.exists() {
        return Err(format!("import source not found: {}", path.display()));
    }
    let fallback_name = source
        .fallback_name()
        .filter(|stem| !stem.trim().is_empty())
        .unwrap_or_else(|| "Imported project".to_string());
    let fill = |dir: &Path| match source {
        ImportSource::Archive(archive) => crate::project_zip::extract_unwrapped(archive, dir),
        ImportSource::OnlineProject(archive) => crate::project_zip::extract_all(archive, dir),
        ImportSource::Folder(folder) => {
            copy_tree_for_import(folder, dir, 0, &mut 0, &mut 0)?;
            flatten_single_root_folder(dir)?;
            Ok(Extracted::default())
        }
    };
    import_filled_project(name, &fallback_name, fill, fallback_main, finalize)
        .map(|(project_id, _)| project_id)
}

pub(crate) fn import_filled_project(
    name: Option<String>,
    fallback_name: &str,
    fill: impl FnOnce(&Path) -> Result<Extracted, String>,
    fallback_main: fn(&Path) -> Option<String>,
    finalize: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(String, usize), String> {
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let project_id = reservation.project_id().to_string();
    let dir = reservation.path().to_path_buf();
    let mut renamed = 0;
    let explicit_name = name.filter(|candidate| !candidate.trim().is_empty());
    let project_name = |dir: &Path, main_doc: &str| {
        explicit_name.clone().unwrap_or_else(|| {
            oleafly_core::project_title::imported_project_title(dir, Some(main_doc), fallback_name)
        })
    };
    create_project_transaction(reservation, || {
        let extracted = fill(&dir)?;
        renamed = extracted.renamed;
        if renamed > 0 {
            let _ = append_app_log(format!(
                "import {project_id}: {renamed} files got another name, because this computer can't use theirs"
            ));
        }
        let declared = oleafly_core::read_project_json::<ProjectMeta>(&dir).and_then(|mut meta| {
            meta.main_doc = declared_main(&dir, &extracted.path_of(&meta.main_doc)?)?;
            Some(meta)
        });
        let mut meta = match declared {
            Some(mut meta) => {
                meta.name = project_name(&dir, &meta.main_doc);
                meta
            }
            None => {
                let main_doc = match infer_main_document(&dir) {
                    Ok(main_doc) => main_doc,
                    Err(error) => fallback_main(&dir).ok_or(error)?,
                };
                let engine =
                    engine_for_untrusted_project(&main_doc).unwrap_or_else(|_| default_engine());
                fresh_meta(project_name(&dir, &main_doc), main_doc, engine)
            }
        };
        let imported_flavor = if meta.engine == crate::config::LATEXMK_ENGINE {
            meta.tex_flavor.take()
        } else {
            None
        };
        meta.engine = engine_for_new_project(&meta.main_doc).unwrap_or_else(|_| default_engine());
        meta.tex_flavor = validate_tex_flavor(&meta.engine, imported_flavor.as_deref())
            .ok()
            .flatten();
        meta.allow_shell_escape = false;
        meta.hidden = false;
        meta.forked_from = None;
        crate::pdf_sync::adopt_default(&mut meta);
        pin_typst_if_unpinned(&mut meta);
        write_meta_at(&dir.join("project.json"), &meta)?;
        finalize(&project_id)
    })?;
    initialize_git_for_new_project(&project_id);
    Ok((project_id, renamed))
}

#[cfg(test)]
pub(crate) fn import_project_zip_bytes(name: String, bytes: &[u8]) -> Result<String, String> {
    import_project_zip_bytes_with(name, bytes, |_| Ok(()))
}

pub(crate) fn import_project_zip_bytes_with(
    name: String,
    bytes: &[u8],
    finalize: impl FnOnce(&str) -> Result<(), String>,
) -> Result<String, String> {
    let root = paths::projects_root()?;
    let archive = unique_temporary_path(&root, ".oleafly-repository-import")?;
    atomic_write(&archive, bytes)
        .map_err(|error| format!("could not stage the repository archive: {error}"))?;
    let result = import_overleaf_project_blocking_with(
        Some(name),
        ImportSource::Archive(&archive),
        |_| None,
        finalize,
    );
    let _ = std::fs::remove_file(archive);
    result
}

pub(crate) fn import_online_project_archive_with(
    name: String,
    archive: &Path,
    finalize: impl FnOnce(&str) -> Result<(), String>,
) -> Result<String, String> {
    import_overleaf_project_blocking_with(
        Some(name),
        ImportSource::OnlineProject(archive),
        |_| None,
        finalize,
    )
}

pub(crate) fn apply_imported_settings(
    project_id: &str,
    main_doc: Option<&str>,
    flavor: Option<&str>,
    origin: serde_json::Value,
) -> Result<(), String> {
    let dir = paths::projects_root()?.join(project_id);
    let mut meta = oleafly_core::read_project_json::<ProjectMeta>(&dir)
        .ok_or_else(|| "the imported project has no metadata".to_string())?;
    adopt_online_settings(&dir, &mut meta, main_doc, flavor);
    meta.extra.insert("importedFrom".to_string(), origin);
    write_meta_at(&dir.join("project.json"), &meta)
}

pub(crate) fn adopt_online_settings(
    dir: &Path,
    meta: &mut ProjectMeta,
    main_doc: Option<&str>,
    flavor: Option<&str>,
) -> bool {
    let moved = adopt_online_main(dir, meta, main_doc);
    adopt_online_engine(meta, flavor) || moved
}

pub(crate) fn adopt_online_main(
    dir: &Path,
    meta: &mut ProjectMeta,
    main_doc: Option<&str>,
) -> bool {
    let Some(main) = main_doc.and_then(|main| declared_main(dir, main)) else {
        return false;
    };
    if meta.main_doc == main || engine_for_untrusted_project(&main).is_err() {
        return false;
    }
    meta.main_doc = main;
    true
}

pub(crate) fn adopt_online_engine(meta: &mut ProjectMeta, flavor: Option<&str>) -> bool {
    let before = (meta.engine.clone(), meta.tex_flavor.clone());
    if meta.main_doc.to_ascii_lowercase().ends_with(".tex")
        && crate::document_engine::engine_for(crate::config::LATEXMK_ENGINE, &meta.main_doc).is_ok()
    {
        meta.engine = crate::config::LATEXMK_ENGINE.to_string();
        meta.tex_flavor = validate_tex_flavor(&meta.engine, flavor).ok().flatten();
    }
    (meta.engine.clone(), meta.tex_flavor.clone()) != before
}

pub(crate) fn declared_main(dir: &Path, declared: &str) -> Option<String> {
    let main = entry_path(declared.trim())?;
    let file = crate::sandbox::resolve_within(dir, &main).ok()?;
    let usable = oleafly_core::SourceFamily::of(&main).is_some()
        && std::fs::symlink_metadata(file).is_ok_and(|metadata| metadata.is_file());
    usable.then_some(main)
}

pub(crate) fn copy_tree_for_import(
    source: &Path,
    dest: &Path,
    depth: usize,
    entries: &mut usize,
    total: &mut u64,
) -> Result<(), String> {
    if depth >= MAX_WALK_DEPTH {
        return Err(too_deep());
    }
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        if file_type.is_symlink() {
            continue;
        }
        let file_name = entry.file_name();
        let name_text = file_name.to_string_lossy();
        if is_left_out(&name_text) {
            continue;
        }
        *entries += 1;
        if *entries > MAX_IMPORT_ENTRIES {
            return Err(format!(
                "folder has too many files (> {MAX_IMPORT_ENTRIES})"
            ));
        }
        let target = dest.join(&file_name);
        if file_type.is_dir() {
            copy_tree_for_import(&entry.path(), &target, depth + 1, entries, total)?;
        } else if file_type.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            *total = total.saturating_add(size);
            if *total > MAX_IMPORT_BYTES {
                return Err("folder is larger than the 2 GB import limit".to_string());
            }
            std::fs::copy(entry.path(), &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub(crate) fn flatten_single_root_folder(dir: &Path) -> Result<(), String> {
    let entries: Vec<_> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();
    if entries.len() != 1 {
        return Ok(());
    }
    let only = &entries[0];
    if !only.file_type().map(|t| t.is_dir()).unwrap_or(false) {
        return Ok(());
    }
    let wrapper = unique_temporary_path(dir, ".oleafly-unwrap")?;
    std::fs::rename(only.path(), &wrapper).map_err(|e| e.to_string())?;
    for child in std::fs::read_dir(&wrapper)
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let target = dir.join(child.file_name());
        std::fs::rename(child.path(), target).map_err(|e| e.to_string())?;
    }
    std::fs::remove_dir(&wrapper).map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn infer_main_document(dir: &Path) -> Result<String, String> {
    let detection =
        oleafly_core::detect_main_document(dir, &oleafly_core::DetectOptions::default())
            .map_err(|error| error.to_string())?;
    detection
        .best()
        .map(str::to_owned)
        .ok_or_else(|| crate::app_error::AppError::new("project.import_no_main").into())
}

fn normalize_relative(path: &Path) -> Option<String> {
    let mut parts: Vec<String> = Vec::new();
    for component in path.components() {
        match component {
            std::path::Component::Normal(part) => {
                parts.push(part.to_string_lossy().into_owned());
            }
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                parts.pop()?;
            }
            _ => return None,
        }
    }
    Some(parts.join("/"))
}

pub(crate) fn create_library_project_with<F>(initialize: F) -> Result<String, String>
where
    F: FnOnce(&str, &Path) -> Result<(), String>,
{
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let staging = create_unique_temporary_directory(&root, ".oleafly-folder-copy")?;
    if let Err(error) = initialize(reservation.project_id(), &staging) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    reservation.publish_staged(&staging)
}

fn create_project_transaction<F>(
    reservation: ProjectDirectoryReservation,
    initialize: F,
) -> Result<String, String>
where
    F: FnOnce() -> Result<(), String>,
{
    initialize()?;
    reservation.commit()
}

fn git_auto_init_enabled() -> bool {
    crate::config::read_config()
        .map(|config| config.git_auto_init)
        .unwrap_or(true)
}

fn initialize_git_for_project(project_id: &str) -> Result<bool, String> {
    initialize_git(project_id, false)
}

fn initialize_git(project_id: &str, first_commit: bool) -> Result<bool, String> {
    if !git_auto_init_enabled() {
        return Ok(false);
    }
    let location = crate::project_location::locate(project_id)?;
    if location.kind == crate::project_location::ProjectKind::Linked
        || !crate::trust::is_trusted(project_id)
    {
        return Ok(false);
    }
    let dir = location.root;
    if dir.join(".git").exists() || !crate::git::git_available() {
        return Ok(false);
    }
    let Some(_worktree) = crate::worktree_lock::ProjectWorktreeLock::try_exclusive(project_id)?
    else {
        return Ok(false);
    };
    if !crate::git::ensure_repository(&dir)? {
        return Ok(false);
    }
    if first_commit {
        match crate::git::commit_baseline(&dir) {
            Ok(crate::git::Baseline::TooLarge(bytes)) => log_git_setup(format!(
                "Skipping the first Git commit for project {project_id:?}: its files add up to {bytes} bytes"
            )),
            Ok(crate::git::Baseline::SecretFiles(files)) => log_git_setup(format!(
                "Skipping the first Git commit for project {project_id:?}: these files usually hold keys or passwords and would stay in its history: {}",
                describe_files(&files)
            )),
            Ok(_) => {}
            Err(error) => log_git_setup(format!(
                "Skipping the first Git commit for project {project_id:?}: {error}"
            )),
        }
    }
    Ok(true)
}

fn describe_files(files: &[String]) -> String {
    const SHOWN: usize = 5;
    let mut text = files
        .iter()
        .take(SHOWN)
        .map(|file| format!("{file:?}"))
        .collect::<Vec<_>>()
        .join(", ");
    if files.len() > SHOWN {
        text.push_str(&format!(" and {} more", files.len() - SHOWN));
    }
    text
}

fn log_git_setup(message: String) {
    #[cfg(debug_assertions)]
    eprintln!("{message}");
    let _ = append_app_log(message);
}

pub(crate) fn initialize_git_for_project_quietly(project_id: &str) {
    if let Err(error) = initialize_git_for_project(project_id) {
        log_git_setup(format!(
            "Skipping Git initialization for project {project_id:?}: {error}"
        ));
    }
}

pub(crate) fn initialize_git_for_new_project(project_id: &str) {
    if let Err(error) = initialize_git(project_id, true) {
        log_git_setup(format!(
            "Skipping Git initialization for project {project_id:?}: {error}"
        ));
    }
}

fn schedule_git_initialization(project_id: String) -> tauri::async_runtime::JoinHandle<()> {
    tauri::async_runtime::spawn_blocking(move || initialize_git_for_project_quietly(&project_id))
}

#[tauri::command(async)]
pub fn create_image_project<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    source: String,
    color: Option<String>,
) -> Result<String, String> {
    let root = paths::projects_root()?;
    let project_id = create_image_project_in(&root, name, source, color, true)?;
    record_tex_spec_for_new_project(&app, &project_id);
    Ok(project_id)
}

fn create_image_project_in(
    root: &Path,
    name: String,
    source: String,
    color: Option<String>,
    coordinate_worktree: bool,
) -> Result<String, String> {
    let engine = engine_for_new_project(&default_main_doc())?;
    let reservation = reserve_unique_project_directory(root, coordinate_worktree)?;
    let dir = reservation.path().to_path_buf();
    let project_id = create_project_transaction(reservation, || {
        std::fs::write(dir.join("main.tex"), source).map_err(|e| e.to_string())?;
        write_meta_at(
            &dir.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name,
                main_doc: default_main_doc(),
                engine,
                color: color.unwrap_or_default(),
                kind: "image".into(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                typst: None,
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: None,
                extra: HashMap::new(),
            },
        )
    })?;
    if coordinate_worktree {
        initialize_git_for_new_project(&project_id);
    }
    Ok(project_id)
}

fn ensure_diagram_document(source: String) -> String {
    if source.contains("\\begin{document}") {
        return source;
    }
    format!(
        "\\documentclass[tikz,border=4pt]{{standalone}}\n\
         \\usepackage{{tikz}}\n\
         \\usetikzlibrary{{shapes.geometric,arrows.meta,positioning,calc,backgrounds}}\n\
         \\begin{{document}}\n\
         {}\n\
         \\end{{document}}\n",
        source.trim()
    )
}

const TYPST_DIAGRAM_PAGE: &str = "#set page(width: auto, height: auto, margin: 4pt)\n";

struct DiagramDocument {
    main_doc: &'static str,
    engine: String,
    typst: Option<oleafly_core::TypstSpec>,
    source: String,
}

fn diagram_document(language: Option<&str>, source: String) -> Result<DiagramDocument, String> {
    match language.unwrap_or("tikz") {
        "tikz" => Ok(DiagramDocument {
            main_doc: "main.tex",
            engine: engine_for_new_project("main.tex")?,
            typst: None,
            source: ensure_diagram_document(source),
        }),
        "typst" => Ok(DiagramDocument {
            main_doc: "main.typ",
            engine: "typst".into(),
            typst: crate::typst_toolchain::creation_pin("typst"),
            source: if source.contains("set page(") {
                source
            } else {
                format!("{TYPST_DIAGRAM_PAGE}{source}")
            },
        }),
        "mermaid" => Ok(DiagramDocument {
            main_doc: "main.md",
            engine: "markdown".into(),
            typst: None,
            source,
        }),
        other => Err(format!("Unknown diagram language \"{other}\".")),
    }
}

#[tauri::command(async)]
pub fn create_diagram_project<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    source: String,
    language: Option<String>,
) -> Result<String, String> {
    let project_id = create_diagram_project_from(name, source, language)?;
    record_tex_spec_for_new_project(&app, &project_id);
    Ok(project_id)
}

pub(crate) fn create_diagram_project_from(
    name: String,
    source: String,
    language: Option<String>,
) -> Result<String, String> {
    let document = diagram_document(language.as_deref(), source)?;
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let dir = reservation.path().to_path_buf();
    let project_id = create_project_transaction(reservation, || {
        std::fs::write(dir.join(document.main_doc), &document.source).map_err(|e| e.to_string())?;
        write_meta_at(
            &dir.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name,
                main_doc: document.main_doc.into(),
                engine: document.engine,
                color: String::new(),
                kind: "diagram".into(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                typst: document.typst,
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: None,
                extra: HashMap::new(),
            },
        )
    })?;
    initialize_git_for_new_project(&project_id);
    Ok(project_id)
}

pub use oleafly_core::front_matter::{NOTE_FILE, NOTE_KIND, NOTE_ORIGINS};
const NOTE_HEAD_BYTES: usize = 8 * 1024;
const RELATED_PROJECT_KEY: &str = "relatedProject";

#[tauri::command]
pub async fn create_note_project(
    name: String,
    source: String,
    related_project: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_related_project(related_project.as_deref())?;
        create_note_project_from(name, source, related_project)
    })
    .await
    .map_err(|error| format!("failed to create the note: {error}"))?
}

fn check_related_project(related: Option<&str>) -> Result<(), String> {
    let Some(related) = related.filter(|id| !id.is_empty()) else {
        return Ok(());
    };
    paths::validate_project_id(related)?;
    let projects = list_projects_blocking()?;
    let Some(project) = projects
        .iter()
        .find(|project| project.id == related && !project.recovery_pending)
    else {
        return Err(crate::app_error::AppError::new("notes.related_missing").into());
    };
    if project.kind == NOTE_KIND {
        return Err(crate::app_error::AppError::new("notes.related_is_note").into());
    }
    Ok(())
}

pub(crate) fn create_note_project_from(
    name: String,
    source: String,
    related_project: Option<String>,
) -> Result<String, String> {
    let mut extra = HashMap::new();
    if let Some(related) = related_project.filter(|id| !id.is_empty()) {
        paths::validate_project_id(&related)?;
        extra.insert(
            RELATED_PROJECT_KEY.to_string(),
            serde_json::Value::String(related),
        );
    }
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let dir = reservation.path().to_path_buf();
    let project_id = create_project_transaction(reservation, || {
        std::fs::write(dir.join(NOTE_FILE), &source).map_err(|e| e.to_string())?;
        write_meta_at(
            &dir.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name,
                main_doc: NOTE_FILE.into(),
                engine: "markdown".into(),
                color: String::new(),
                kind: NOTE_KIND.into(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                typst: None,
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: None,
                extra,
            },
        )
    })?;
    Ok(project_id)
}

#[tauri::command]
pub async fn set_note_related_project(
    note_id: String,
    related_project: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_related_project(related_project.as_deref())?;
        set_note_related_project_blocking(&note_id, related_project)
    })
    .await
    .map_err(|error| format!("failed to set the note's project: {error}"))?
}

pub(crate) fn set_note_related_project_blocking(
    note_id: &str,
    related_project: Option<String>,
) -> Result<(), String> {
    paths::validate_project_id(note_id)?;
    let related = related_project.filter(|id| !id.is_empty());
    if let Some(related) = &related {
        paths::validate_project_id(related)?;
        if related == note_id {
            return Err("A note can't be its own project.".into());
        }
    }
    with_project_metadata(note_id, || {
        let mut meta = read_meta(note_id)?;
        if !is_note(note_id, &meta) {
            return Err("Only a note has a related project.".into());
        }
        meta.kind = NOTE_KIND.into();
        match related {
            Some(related) => meta.extra.insert(
                RELATED_PROJECT_KEY.to_string(),
                serde_json::Value::String(related),
            ),
            None => meta.extra.remove(RELATED_PROJECT_KEY),
        };
        write_meta(note_id, &meta)
    })
}

pub(crate) fn related_project_of(extra: &HashMap<String, serde_json::Value>) -> Option<String> {
    let id = extra.get(RELATED_PROJECT_KEY)?.as_str()?;
    paths::validate_project_id(id).ok()?;
    Some(id.to_string())
}

pub(crate) fn note_related_project(note_id: &str) -> Option<String> {
    let meta = read_meta(note_id).ok()?;
    is_note(note_id, &meta)
        .then(|| related_project_of(&meta.extra))
        .flatten()
}

fn text_head(bytes: &[u8]) -> String {
    oleafly_core::encoding::utf8_prefix(&bytes[..bytes.len().min(NOTE_HEAD_BYTES)])
}

pub const NOTE_ASSETS: &str = "assets";
const NOTE_ORIGIN_VERSION: u32 = 1;
const NOTE_ASSET_STEM_CHARS: usize = 60;
const NOTE_ASSET_STEM_BYTES: usize = 120;
const NOTE_ASSET_HASH_CHARS: usize = 8;

fn adopts_declared_note(
    project_id: &str,
    meta: &ProjectMeta,
    linked: impl FnOnce() -> bool,
) -> bool {
    if !meta.kind.is_empty() || meta.main_doc != NOTE_FILE {
        return false;
    }
    let Ok(path) = crate::sandbox::resolve_readable(project_id, &meta.main_doc) else {
        return false;
    };
    let limit = oleafly_core::front_matter::NOTE_DECLARATION_BYTES;
    let mut bytes = Vec::with_capacity(limit);
    let read = std::fs::File::open(&path).and_then(|file| {
        use std::io::Read;
        file.take(limit as u64).read_to_end(&mut bytes)
    });
    let head = text_head(&bytes);
    read.is_ok()
        && oleafly_core::front_matter::declares_note(&head)
        && (oleafly_core::front_matter::split(&head)
            .and_then(|front| front.scalar("id"))
            .is_some_and(|id| !id.is_empty())
            || linked()
            || crate::collab::registry::is_shared(project_id))
}

fn listed_kind(project_id: &str, meta: &ProjectMeta, linked: bool) -> String {
    if !meta.kind.is_empty() {
        meta.kind.clone()
    } else if adopts_declared_note(project_id, meta, || linked) {
        NOTE_KIND.to_string()
    } else {
        "document".to_string()
    }
}

pub(crate) fn is_note(project_id: &str, meta: &ProjectMeta) -> bool {
    meta.kind == NOTE_KIND
        || adopts_declared_note(project_id, meta, || {
            crate::project_location::locate(project_id)
                .is_ok_and(|location| location.kind == ProjectKind::Linked)
        })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteAssetOrigin {
    pub sha256: String,
    pub copied_at: i64,
    pub project_id: String,
    pub task_id: String,
    pub source_path: String,
    pub runtime_id: String,
    pub agent_id: String,
    pub model_id: String,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteFileOrigin {
    pub sha256: String,
    pub copied_at: i64,
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum NoteOrigin {
    Task(NoteAssetOrigin),
    File(NoteFileOrigin),
}

impl NoteOrigin {
    fn sha256(&self) -> &str {
        match self {
            Self::Task(origin) => &origin.sha256,
            Self::File(origin) => &origin.sha256,
        }
    }

    fn named_after(&self) -> &str {
        match self {
            Self::Task(origin) => &origin.source_path,
            Self::File(origin) => &origin.file_name,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoteOriginRecord {
    version: u32,
    asset: String,
    #[serde(flatten)]
    origin: NoteOrigin,
}

const NOTE_IMPORT_MAX_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteAssetCopy {
    pub path: String,
    pub reused: bool,
}

fn note_asset_name(source_path: &str) -> (String, String) {
    let (stem, extension) = note_asset_parts(source_path);
    (
        oleafly_core::encoding::truncate_utf8(&stem, NOTE_ASSET_STEM_BYTES)
            .trim_end_matches('-')
            .to_string(),
        extension,
    )
}

fn note_asset_parts(source_path: &str) -> (String, String) {
    use unicode_normalization::UnicodeNormalization;
    let source_path: String = source_path
        .nfc()
        .filter(|c| !oleafly_core::portable::is_ignorable_code_point(*c))
        .collect();
    let source_path = source_path.as_str();
    let file = source_path.rsplit('/').next().unwrap_or(source_path);
    let (stem, extension) = match file.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => (stem, extension),
        _ => (file, ""),
    };
    let clean = |text: &str, limit: usize| -> String {
        let mut out = String::new();
        for character in text.chars() {
            if out.chars().count() >= limit {
                break;
            }
            if character.is_alphanumeric() || character == '-' || character == '_' {
                out.push(character);
            } else if !out.ends_with('-') {
                out.push('-');
            }
        }
        out.trim_matches('-').to_string()
    };
    let stem = clean(stem, NOTE_ASSET_STEM_CHARS);
    let extension = clean(extension, 12).to_ascii_lowercase();
    let stem = if stem.is_empty() {
        "artifact".to_string()
    } else {
        stem
    };
    (stem, extension)
}

pub(crate) fn note_asset_path(source_path: &str, sha256: &str, attempt: usize) -> String {
    let (stem, extension) = note_asset_name(source_path);
    let hash: String = sha256.chars().take(NOTE_ASSET_HASH_CHARS).collect();
    let name = if attempt <= 1 {
        format!("{stem}-{hash}")
    } else {
        format!("{stem}-{hash}-{attempt}")
    };
    if extension.is_empty() {
        format!("{NOTE_ASSETS}/{name}")
    } else {
        format!("{NOTE_ASSETS}/{name}.{extension}")
    }
}

fn existing_entry(target: &Path) -> Result<Option<PathBuf>, String> {
    let (Some(parent), Some(name)) = (target.parent(), target.file_name()) else {
        return Ok(None);
    };
    let read = match std::fs::read_dir(parent) {
        Ok(read) => read,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let wanted = oleafly_core::portable::fold(&name.to_string_lossy());
    let mut variant = None;
    for entry in read {
        let entry = entry.map_err(|error| error.to_string())?;
        let entry_name = entry.file_name();
        if entry_name == name {
            return Ok(Some(entry.path()));
        }
        if variant.is_none()
            && oleafly_core::portable::fold(&entry_name.to_string_lossy()) == wanted
        {
            variant = Some(entry.path());
        }
    }
    if variant.is_none() && std::fs::symlink_metadata(target).is_ok() {
        return Ok(Some(target.to_path_buf()));
    }
    Ok(variant)
}

fn note_asset_slot(
    note_id: &str,
    source_path: &str,
    sha256: &str,
) -> Result<(String, bool), String> {
    for attempt in 1..=99 {
        let path = note_asset_path(source_path, sha256, attempt);
        let target = resolve(note_id, &path)?;
        let Some(existing) = existing_entry(&target)? else {
            return Ok((path, false));
        };
        let on_disk = existing
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .map(|name| format!("{NOTE_ASSETS}/{name}"));
        if let Some(on_disk) = on_disk {
            if file_sha256(&existing).as_deref() == Some(sha256) {
                return Ok((on_disk, true));
            }
        }
    }
    Err("The note already has too many edited copies of this file.".into())
}

pub(crate) fn note_origin_path(asset_path: &str) -> String {
    let name = asset_path.rsplit('/').next().unwrap_or(asset_path);
    format!("{NOTE_ORIGINS}/{name}.json")
}

pub(crate) fn file_sha256(path: &Path) -> Option<String> {
    oleafly_research::isolation::hash_file(path)
        .ok()
        .map(|(hash, _)| hash)
}

pub(crate) fn copy_into_note(
    note_id: &str,
    bytes: &[u8],
    origin: NoteAssetOrigin,
) -> Result<NoteAssetCopy, String> {
    copy_origin_into_note(note_id, bytes, NoteOrigin::Task(origin))
}

#[tauri::command]
pub async fn note_import_file(
    drops: tauri::State<'_, crate::native_drop::NativeDropState>,
    project_id: String,
    source_path: String,
) -> Result<NoteAssetCopy, String> {
    crate::native_drop::require_dropped_or_picked(Some(&drops), &source_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        import_file_into_note(&project_id, Path::new(&source_path))
    })
    .await
    .map_err(|error| format!("failed to copy the file into the note: {error}"))?
}

pub(crate) fn import_file_into_note(note_id: &str, source: &Path) -> Result<NoteAssetCopy, String> {
    use std::io::Read;

    paths::validate_project_id(note_id)?;
    let unreadable =
        |error: std::io::Error| format!("Could not read {}: {error}", source.display());
    let metadata = std::fs::symlink_metadata(source).map_err(unreadable)?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("Only a regular file can be copied into a note.".into());
    }
    let too_large = || "The file is larger than the 64 MiB limit.".to_string();
    if metadata.len() > NOTE_IMPORT_MAX_BYTES {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(source)
        .and_then(|file| file.take(NOTE_IMPORT_MAX_BYTES + 1).read_to_end(&mut bytes))
        .map_err(unreadable)?;
    if bytes.len() as u64 > NOTE_IMPORT_MAX_BYTES {
        return Err(too_large());
    }
    let origin = NoteFileOrigin {
        sha256: crate::collab::disk::sha256_hex(&bytes),
        copied_at: crate::collab::commands::now_ms(),
        file_name: source
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "file".to_string()),
    };
    copy_origin_into_note(note_id, &bytes, NoteOrigin::File(origin))
}

fn copy_origin_into_note(
    note_id: &str,
    bytes: &[u8],
    origin: NoteOrigin,
) -> Result<NoteAssetCopy, String> {
    paths::validate_project_id(note_id)?;
    if !is_note(note_id, &read_meta(note_id)?) {
        return Err("Files can only be copied into a note.".into());
    }
    let admission = admit_mutation(
        note_id,
        vec![MutationScope::subtree(NOTE_ASSETS.to_string())],
        None,
    )?;
    let (copy, _generation) = admission.run_with_change_status(|| {
        let (path, present) = note_asset_slot(note_id, origin.named_after(), origin.sha256())?;
        let origin_path = note_origin_path(&path);
        let target = resolve(note_id, &path)?;
        let origin_target = resolve(note_id, &origin_path)?;
        let mut changed = false;
        if !present {
            crate::collab::suggesting::tree_change_refused(note_id, &[path.as_str()])?;
            write_project_bytes(note_id, &target, &path, bytes)?;
            changed = true;
        }
        if std::fs::symlink_metadata(&origin_target).is_err() {
            crate::collab::suggesting::tree_change_refused(note_id, &[origin_path.as_str()])?;
            let record = NoteOriginRecord {
                version: NOTE_ORIGIN_VERSION,
                asset: path.clone(),
                origin,
            };
            let json = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
            write_project_bytes(note_id, &origin_target, &origin_path, &json)?;
            changed = true;
        }
        Ok((
            NoteAssetCopy {
                path: path.clone(),
                reused: present,
            },
            changed,
        ))
    })?;
    Ok(copy)
}

#[tauri::command]
pub async fn get_or_create_scratch_project() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(get_or_create_scratch_project_blocking)
        .await
        .map_err(|error| format!("failed to prepare the scratch project: {error}"))?
}

pub(crate) fn get_or_create_scratch_project_blocking() -> Result<String, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::exclusive(SCRATCH_PROJECT_ID)?;
    let dir = paths::create_project_dir(SCRATCH_PROJECT_ID)?;
    with_project_metadata_lock_held(SCRATCH_PROJECT_ID, || {
        let meta_file = dir.join("project.json");
        if !meta_file.exists() {
            atomic_write(&dir.join("main.tex"), DEFAULT_MAIN_DIAGRAM.as_bytes())
                .map_err(|e| e.to_string())?;
            write_meta_at(
                &meta_file,
                &ProjectMeta {
                    latex_build: None,
                    dictionary_locale: None,
                    name: "Diagram Composer Scratch".to_string(),
                    main_doc: default_main_doc(),
                    engine: default_engine(),
                    color: String::new(),
                    kind: "diagram".into(),
                    exports: Vec::new(),
                    hidden: true,
                    forked_from: None,
                    tex: None,
                    tex_flavor: None,
                    typst: None,
                    allow_shell_escape: false,
                    checkpoints: oleafly_core::CheckpointPolicy::default(),
                    pdf_sync: None,
                    extra: HashMap::new(),
                },
            )?;
        }
        Ok(())
    })?;
    Ok(SCRATCH_PROJECT_ID.to_string())
}

#[derive(Serialize)]
pub struct FigureCacheResult {
    pub hash: String,
    pub already_cached: bool,
}

#[tauri::command(async)]
pub fn save_figure_to_cache(
    name: String,
    png_base64: String,
    tikz: String,
) -> Result<FigureCacheResult, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use sha2::{Digest, Sha256};

    let png_bytes = STANDARD
        .decode(png_base64.as_bytes())
        .map_err(|e| format!("invalid PNG data: {e}"))?;
    let mut hasher = Sha256::new();
    hasher.update(&png_bytes);
    let hash = format!("{:x}", hasher.finalize());

    let entry_dir = paths::figures_cache_root()?.join(&hash);
    if entry_dir.exists() {
        return Ok(FigureCacheResult {
            hash,
            already_cached: true,
        });
    }
    std::fs::create_dir_all(&entry_dir).map_err(|e| e.to_string())?;
    std::fs::write(entry_dir.join("figure.png"), &png_bytes).map_err(|e| e.to_string())?;
    std::fs::write(entry_dir.join("figure.tikz"), &tikz).map_err(|e| e.to_string())?;
    let meta = serde_json::json!({ "name": name, "hash": hash });
    std::fs::write(
        entry_dir.join("meta.json"),
        serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(FigureCacheResult {
        hash,
        already_cached: false,
    })
}

const ADJECTIVES: &[&str] = &[
    "flying", "swift", "cosmic", "velvet", "silent", "crimson", "lucky", "hidden", "mellow",
    "quantum", "amber", "frosty", "jolly", "nimble", "rosy", "sunny", "tidy", "vivid", "witty",
    "brave",
];
const COLORS: &[&str] = &[
    "pink", "azure", "emerald", "indigo", "maroon", "olive", "teal", "violet", "cyan", "coral",
    "lavender", "ruby", "slate", "gold", "mint",
];
const ANIMALS: &[&str] = &[
    "pikachu", "falcon", "otter", "panda", "lynx", "koala", "heron", "narwhal", "panther", "raven",
    "sable", "tiger", "viper", "wallaby", "yak", "zebu", "fox", "wolf", "crane", "moth",
];

fn pick<'a>(list: &'a [&'a str], seed: &mut u64) -> &'a str {
    *seed = seed
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    list[((*seed >> 33) as usize) % list.len()]
}

pub(crate) struct ProjectDirectoryReservation {
    project_id: String,
    path: PathBuf,
    identity_store: Option<PathBuf>,
    identity: Option<same_file::Handle>,
    _worktree: Option<crate::worktree_lock::ProjectWorktreeLock>,
    committed: bool,
}

impl ProjectDirectoryReservation {
    pub(crate) fn project_id(&self) -> &str {
        &self.project_id
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    pub(crate) fn commit(mut self) -> Result<String, String> {
        if let Some(store) = &self.identity_store {
            if let Err(error) =
                crate::project_ids::finalize_origin_at(store, &self.project_id, &self.path)
            {
                let _ = append_app_log(format!(
                    "could not record the origin of project {}: {error}",
                    self.project_id
                ));
            }
        }
        self.committed = true;
        Ok(self.project_id.clone())
    }

    fn publish_staged(self, staged: &Path) -> Result<String, String> {
        self.publish_staged_with(staged, rename_exclusive)
    }

    fn publish_staged_with(
        mut self,
        staged: &Path,
        publish: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
    ) -> Result<String, String> {
        let current = same_file::Handle::from_path(&self.path)
            .map_err(|error| format!("failed to verify reserved project identity: {error}"))?;
        if self.identity.as_ref() != Some(&current) {
            return Err("reserved project identity changed before publication".into());
        }
        // Windows does not necessarily remove a directory from the namespace
        // until its last open handle closes. Release both identity handles
        // after verification, while the per-id worktree lock still excludes
        // other Oleafly processes, so the staged rename can reuse this path.
        drop(current);
        drop(self.identity.take());
        if let Some(store) = &self.identity_store {
            if let Err(error) =
                crate::project_ids::finalize_origin_at(store, &self.project_id, staged)
            {
                let _ = append_app_log(format!(
                    "could not record the origin of project {}: {error}",
                    self.project_id
                ));
            }
        }
        std::fs::remove_dir(&self.path)
            .map_err(|error| format!("failed to release project reservation: {error}"))?;
        self.committed = true;
        if let Err(error) = publish(staged, &self.path) {
            if let Some(store) = &self.identity_store {
                let _ = crate::project_ids::forget_at(store, &self.project_id);
            }
            let cleanup = std::fs::remove_dir_all(staged);
            return Err(match cleanup {
                Ok(()) => format!("could not publish the imported project: {error}"),
                Err(cleanup_error) => format!(
                    "could not publish the imported project: {error}. Failed to remove its staging directory: {cleanup_error}"
                ),
            });
        }
        Ok(self.project_id.clone())
    }
}

impl Drop for ProjectDirectoryReservation {
    fn drop(&mut self) {
        if self.committed {
            return;
        }
        let Ok(current) = same_file::Handle::from_path(&self.path) else {
            return;
        };
        if self.identity.as_ref() != Some(&current) {
            return;
        }
        drop(current);
        drop(self.identity.take());
        let _ = std::fs::remove_dir_all(&self.path);
        if let Some(store) = &self.identity_store {
            let _ = crate::project_ids::forget_at(store, &self.project_id);
        }
    }
}

fn try_reserve_project_directory(
    root: &Path,
    project_id: &str,
    coordinate_worktree: bool,
) -> Result<Option<ProjectDirectoryReservation>, String> {
    try_reserve_project_directory_adopting(root, project_id, coordinate_worktree, None)
}

fn try_reserve_project_directory_adopting(
    root: &Path,
    project_id: &str,
    coordinate_worktree: bool,
    adopted: Option<oleafly_core::ids::ProjectId>,
) -> Result<Option<ProjectDirectoryReservation>, String> {
    paths::validate_project_id(project_id)?;
    let worktree = coordinate_worktree
        .then(|| {
            crate::worktree_lock::ProjectWorktreeLock::exclusive_for_identity_allocation(project_id)
        })
        .transpose()?;
    if coordinate_worktree
        && (crate::storage::recycled_project_identity_reserved_lock_held(project_id)?
            || paths::existing_checkpoint_store_dir(project_id)?.is_some()
            || crate::linked_registry::id_reserved(project_id)?)
    {
        return Ok(None);
    }
    let path = root.join(project_id);
    match std::fs::create_dir(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => return Ok(None),
        Err(error) => {
            return Err(format!(
                "failed to reserve project identity {project_id}: {error}"
            ));
        }
    }
    let identity_store = if coordinate_worktree {
        match crate::project_ids::store_path().and_then(|store| {
            crate::project_ids::mint_in(&store, project_id, adopted).map(|_| store)
        }) {
            Ok(store) => Some(store),
            Err(error) if adopted.is_none() => {
                let _ = append_app_log(format!(
                    "project {project_id} was created without a sync identity; it will get one when it first syncs: {error}"
                ));
                None
            }
            Err(error) => {
                let _ = std::fs::remove_dir(&path);
                return Err(format!(
                    "failed to bind project identity {project_id}: {error}"
                ));
            }
        }
    } else {
        None
    };
    let identity = match same_file::Handle::from_path(&path) {
        Ok(identity) => identity,
        Err(error) => {
            if let Some(store) = &identity_store {
                let _ = crate::project_ids::forget_at(store, project_id);
            }
            let _ = std::fs::remove_dir(&path);
            return Err(format!(
                "failed to bind project identity {project_id}: {error}"
            ));
        }
    };
    Ok(Some(ProjectDirectoryReservation {
        project_id: project_id.to_string(),
        path,
        identity_store,
        identity: Some(identity),
        _worktree: worktree,
        committed: false,
    }))
}

pub(crate) fn reserve_unique_project_directory(
    root: &Path,
    coordinate_worktree: bool,
) -> Result<ProjectDirectoryReservation, String> {
    for _ in 0..32 {
        let mut seed = rand::random::<u64>();
        pick(ADJECTIVES, &mut seed);
        pick(COLORS, &mut seed);
        let candidate = format!(
            "{}-{}-{}",
            pick(ADJECTIVES, &mut seed),
            pick(COLORS, &mut seed),
            pick(ANIMALS, &mut seed)
        );
        if let Some(reservation) =
            try_reserve_project_directory(root, &candidate, coordinate_worktree)?
        {
            return Ok(reservation);
        }
    }
    for _ in 0..32 {
        let candidate = format!("project-{:032x}", rand::random::<u128>());
        if let Some(reservation) =
            try_reserve_project_directory(root, &candidate, coordinate_worktree)?
        {
            return Ok(reservation);
        }
    }
    Err("could not allocate a unique project identity".into())
}

pub(crate) fn reserve_unique_project_directory_adopting(
    root: &Path,
    adopted: oleafly_core::ids::ProjectId,
) -> Result<ProjectDirectoryReservation, String> {
    for _ in 0..32 {
        let mut seed = rand::random::<u64>();
        pick(ADJECTIVES, &mut seed);
        pick(COLORS, &mut seed);
        let candidate = format!(
            "{}-{}-{}",
            pick(ADJECTIVES, &mut seed),
            pick(COLORS, &mut seed),
            pick(ANIMALS, &mut seed)
        );
        if let Some(reservation) =
            try_reserve_project_directory_adopting(root, &candidate, true, Some(adopted))?
        {
            return Ok(reservation);
        }
    }
    for _ in 0..32 {
        let candidate = format!("project-{:032x}", rand::random::<u128>());
        if let Some(reservation) =
            try_reserve_project_directory_adopting(root, &candidate, true, Some(adopted))?
        {
            return Ok(reservation);
        }
    }
    Err("could not allocate a unique project identity".into())
}

#[cfg(test)]
fn checkpoint_project_ids() -> Result<HashSet<String>, String> {
    let root = paths::oleafly_root()?.join("checkpoints");
    let metadata = match std::fs::symlink_metadata(&root) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(HashSet::new()),
        Err(error) => return Err(format!("failed to inspect Checkpoints identities: {error}")),
    };
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Checkpoints identity path is not a real directory".into());
    }
    let data = paths::oleafly_root()?
        .canonicalize()
        .map_err(|error| format!("failed to resolve Oleafly data directory: {error}"))?;
    let root = root
        .canonicalize()
        .map_err(|error| format!("failed to resolve Checkpoints identities: {error}"))?;
    if root.parent() != Some(data.as_path()) {
        return Err("Checkpoints identity path escapes the Oleafly data directory".into());
    }
    let mut ids = HashSet::new();
    for entry in std::fs::read_dir(root)
        .map_err(|error| format!("failed to read Checkpoints identities: {error}"))?
        .flatten()
    {
        let id = entry.file_name().to_string_lossy().into_owned();
        if paths::validate_project_id(&id).is_ok() {
            ids.insert(id);
        }
    }
    Ok(ids)
}

#[tauri::command]
pub async fn export_pdf(
    project_id: String,
    dest: String,
    data_base64: Option<String>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<(), String> {
    crate::path_grants::require_save(&dest)?;
    let bytes = data_base64
        .as_deref()
        .map(crate::commands::decode_b64)
        .transpose()?;
    export_pdf_bytes(project_id, dest, bytes, &state).await
}

pub(crate) async fn export_pdf_bytes(
    project_id: String,
    dest: String,
    bytes: Option<Vec<u8>>,
    state: &crate::state::AppState,
) -> Result<(), String> {
    crate::path_grants::require_save(&dest)?;
    let staged_project = project_id.clone();
    let staged_dest = dest.clone();
    tauri::async_runtime::spawn_blocking(move || {
        stage_exported_pdf(&staged_project, &staged_dest, bytes.as_deref())
    })
    .await
    .map_err(|error| format!("failed to export PDF: {error}"))??;

    if let Ok(canon) = std::path::Path::new(&dest).canonicalize() {
        let mut allow = state.reveal_allowlist.lock().await;
        if allow.len() >= 1024 {
            allow.pop_front();
        }
        allow.push_back(canon);
    }

    let _ = tauri::async_runtime::spawn_blocking(move || record_pdf_export(project_id, dest)).await;
    Ok(())
}

fn stage_exported_pdf(project_id: &str, dest: &str, bytes: Option<&[u8]>) -> Result<(), String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let root = paths::project_dir(project_id)?;
    require_export_destination_outside_project(&root, dest)?;
    let transaction = AtomicFile::for_export(dest)?;
    let staged = match bytes {
        Some(bytes) => std::fs::write(transaction.staging_path(), bytes),
        None => {
            let meta = read_meta(project_id)?;
            crate::document_engine::existing_compiled_pdf_path(
                project_id,
                &meta.engine,
                &meta.main_doc,
            )?
            .filter(|pdf| pdf.is_file())
            .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))
            .and_then(|pdf| std::fs::copy(pdf, transaction.staging_path()))
            .map(|_| ())
        }
    };
    staged.map_err(|error| {
        String::from(crate::app_error::AppError::new("export.stage_failed").detail(error))
    })?;
    transaction.commit()
}

pub(crate) fn record_pdf_export(project_id: String, dest: String) -> Result<(), String> {
    record_export(&project_id, dest);
    Ok(())
}

// `--embed-resources` requires pandoc 2.19+; the search order and the gate
// live in `oleafly_core::pandoc`, shared with the CLI.
#[cfg(test)]
fn pandoc_version_supported(version_stdout: &[u8]) -> bool {
    oleafly_core::pandoc::pandoc_version_supported(version_stdout)
}

/// Locate a usable `pandoc` binary: the bundled sidecar, the managed copy,
/// `PATH`, then the usual install folders (GUI apps start with a minimal
/// PATH that misses Homebrew and conda).
pub(crate) fn find_pandoc() -> Option<String> {
    let search = oleafly_core::pandoc::PandocSearch {
        bundled_dirs: oleafly_core::sidecar::executable_dir()
            .map(|dir| oleafly_core::sidecar::bundled_tool_dirs(&dir))
            .unwrap_or_default(),
        data_root: paths::oleafly_root().ok(),
        home: paths::home_dir().ok(),
        path: std::env::var_os("PATH"),
    };
    oleafly_core::pandoc::find_pandoc(&search, std::time::Duration::from_secs(5))
        .path
        .and_then(|path| path.into_os_string().into_string().ok())
}

async fn notebook_export_lane<'a>(
    state: &'a crate::state::AppState,
    project_id: &str,
) -> Result<Option<tokio::sync::MutexGuard<'a, ()>>, String> {
    let meta = read_meta(project_id)?;
    if !crate::document_engine::exports_through_engine(&meta.engine, &meta.main_doc) {
        return Ok(None);
    }
    Ok(Some(state.compile_lock.lock().await))
}

/// Convert the main document to another format via `pandoc`. Pandoc infers the
/// output format from the destination extension; `format` selects a few
/// per-format flags that make the result usable (slide splitting for PowerPoint,
/// a self-contained HTML file, a table of contents for EPUB). Errors clearly if
/// pandoc isn't installed.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn export_document(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    project_id: String,
    main_doc: String,
    format: String,
    dest: String,
    state: tauri::State<'_, crate::state::AppState>,
    typst_variant: Option<String>,
    offline: Option<bool>,
) -> Result<ExportOutcome, String> {
    let reveal_dest = dest.clone();
    let mut notes = oleafly_core::typst_html::TypstHtmlNotes::default();
    let mut warnings = Vec::new();
    crate::path_grants::require_save(&dest)?;
    guard_export_dest(&dest)?;
    let compile_lane = notebook_export_lane(state.inner(), &project_id).await?;
    let worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
    let meta = read_meta(&project_id)?;
    if !exports_with_project_engine(&project_id, &meta, &main_doc) {
        return Err(crate::app_error::AppError::new("export.main_document_changed").into());
    }
    validate_conversion_export(&meta, &format, &dest)?;
    let location = crate::project_location::locate(&project_id).map_err(String::from)?;
    let root = location.root.clone();
    resolve_export_main_document(&project_id, &main_doc)?;
    require_export_destination_outside_project(&root, &dest)?;
    if crate::document_engine::exports_through_engine(&meta.engine, &meta.main_doc) {
        if compile_lane.is_none() {
            return Err(crate::app_error::AppError::new("export.main_document_changed").into());
        }
        crate::document_engine::require_notebook_trust(&project_id, &meta.engine, &meta.main_doc)?;
        let effective = crate::trust::restrict_compile_meta(&project_id, meta.clone())?;
        let transaction = AtomicFile::for_export(&dest)?;
        let _owner = state.compile_cancel.claim(&project_id);
        warnings =
            crate::document_engine::export_notebook(crate::document_engine::NotebookExport {
                engine: &effective.engine,
                project_dir: &root,
                main_document: &main_doc,
                format: &format,
                destination: transaction.staging_path(),
                allow_code: effective.allow_shell_escape,
                cancel: Some(&state.compile_cancel),
                log: Some(&app),
                log_window: crate::caller::own_window_label(&webview),
            })
            .await?;
        transaction.commit()?;
    } else {
        let found = tauri::async_runtime::spawn_blocking(find_pandoc)
            .await
            .map_err(|e| e.to_string())?;
        let pandoc = match found {
            Some(p) => p,
            None => download_pandoc_impl(app, &state.pandoc_install_lock).await?,
        };
        let transaction = AtomicFile::for_export(&dest)?;
        let staged_dest = transaction.staging_path().to_string_lossy().into_owned();
        let build_dir = crate::paths::existing_build_dir(&project_id).ok().flatten();
        let staging_dir = export_staging_dir(&location);
        let html_export = crate::typst_export::HtmlExport {
            project_id: &project_id,
            root: &root,
            main_doc: &main_doc,
            format: &format,
            pandoc: Path::new(&pandoc),
            output: &staged_dest,
            destination: Path::new(&dest),
            variant: typst_variant,
            offline: offline.unwrap_or(false),
        };
        match crate::typst_export::convert_through_html(&html_export).await {
            Ok(crate::typst_export::HtmlRoute::Converted(html_notes)) => notes = html_notes,
            through_html => {
                let reader_media =
                    crate::typst_export::ReaderMedia::for_export(&html_export, &meta).await?;
                let reader = run_export_with_media(
                    Path::new(&pandoc),
                    ExportJob {
                        root: &root,
                        build_dir,
                        main_doc: &main_doc,
                        format: &format,
                        output: &staged_dest,
                        staging_dir,
                        temp_dir: None,
                    },
                    reader_media
                        .as_ref()
                        .map(crate::typst_export::ReaderMedia::source_media),
                )
                .await;
                match (reader, through_html) {
                    (Ok(found), through_html) => {
                        warnings = found;
                        notes = crate::typst_export::notes_after_reader(&through_html);
                        if let Some(media) = &reader_media {
                            media.publish(&html_export).await?;
                        }
                    }
                    (Err(_), Ok(crate::typst_export::HtmlRoute::Lossy(staged))) => {
                        notes = staged.convert(&html_export).await?;
                    }
                    (Err(error), through_html) => return Err(through_html.err().unwrap_or(error)),
                }
            }
        }
        transaction.commit()?;
    }
    drop(worktree);
    if let Ok(canon) = Path::new(&reveal_dest).canonicalize() {
        let mut allow = state.reveal_allowlist.lock().await;
        if allow.len() >= 1024 {
            allow.pop_front();
        }
        allow.push_back(canon);
    }

    record_export(&project_id, dest);
    Ok(ExportOutcome { notes, warnings })
}

#[tauri::command]
pub async fn render_notebook_pdf(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    project_id: String,
    main_doc: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<tauri::ipc::Response, String> {
    let compile_lane = notebook_export_lane(state.inner(), &project_id).await?;
    let worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
    let meta = read_meta(&project_id)?;
    if !exports_with_project_engine(&project_id, &meta, &main_doc) {
        return Err(crate::app_error::AppError::new("export.main_document_changed").into());
    }
    if compile_lane.is_none()
        || !crate::document_engine::exports_pdf_through_engine(&meta.engine, &meta.main_doc)
    {
        return Err(crate::app_error::AppError::new("export.unsupported_format")
            .param("format", "pdf")
            .into());
    }
    resolve_export_main_document(&project_id, &main_doc)?;
    let root = crate::project_location::locate(&project_id)
        .map_err(String::from)?
        .root;
    crate::document_engine::require_notebook_trust(&project_id, &meta.engine, &meta.main_doc)?;
    let effective = crate::trust::restrict_compile_meta(&project_id, meta)?;
    let scratch = tempfile::Builder::new()
        .prefix("oleafly-page-")
        .tempdir()
        .map_err(|error| {
            String::from(
                crate::app_error::AppError::new("notebook.export_save_failed").detail(error),
            )
        })?;
    let destination = scratch.path().join("page.pdf");
    let _owner = state.compile_cancel.claim(&project_id);
    crate::document_engine::export_notebook(crate::document_engine::NotebookExport {
        engine: &effective.engine,
        project_dir: &root,
        main_document: &main_doc,
        format: "pdf",
        destination: &destination,
        allow_code: effective.allow_shell_escape,
        cancel: Some(&state.compile_cancel),
        log: Some(&app),
        log_window: crate::caller::own_window_label(&webview),
    })
    .await?;
    drop(worktree);
    let bytes = tokio::fs::read(&destination).await.map_err(|error| {
        String::from(crate::app_error::AppError::new("notebook.export_save_failed").detail(error))
    })?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Serialize, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportOutcome {
    #[serde(flatten)]
    pub notes: oleafly_core::typst_html::TypstHtmlNotes,
    pub warnings: Vec<String>,
}

struct ExportJob<'a> {
    root: &'a Path,
    build_dir: Option<PathBuf>,
    main_doc: &'a str,
    format: &'a str,
    output: &'a str,
    staging_dir: Option<PathBuf>,
    temp_dir: Option<&'a Path>,
}

fn export_staging_dir(location: &crate::project_location::ProjectLocation) -> Option<PathBuf> {
    paths::state_subdirectory(location, crate::pandoc_citations::STAGING_DIR).ok()
}

pub(crate) struct AppToolRunner;

impl oleafly_doctools::ToolRunner for AppToolRunner {
    fn run<'a>(
        &'a self,
        program: &'a Path,
        args: &'a [String],
        working_dir: &'a Path,
        variables: &'a [(String, String)],
    ) -> oleafly_doctools::RunFuture<'a> {
        Box::pin(
            crate::document_engine::run_supervised_external_with_variables(
                program,
                args,
                working_dir,
                variables,
            ),
        )
    }
}

fn export_typst() -> Option<PathBuf> {
    crate::document_engine::resolve_bundled_sidecar("typst").ok()
}

#[cfg(test)]
async fn run_export_pandoc(pandoc: &Path, job: ExportJob<'_>) -> Result<Vec<String>, String> {
    run_export_with_media(pandoc, job, None).await
}

async fn run_export_with_media(
    pandoc: &Path,
    job: ExportJob<'_>,
    media: Option<oleafly_doctools::typst_html::SourceMedia<'_>>,
) -> Result<Vec<String>, String> {
    let shared = oleafly_doctools::export::ExportJob {
        root: job.root,
        build_dir: job.build_dir,
        main_doc: job.main_doc,
        format: job.format,
        output: job.output,
        staging_dir: job.staging_dir,
        temp_dir: job.temp_dir,
        typst: export_typst(),
    };
    oleafly_doctools::export::run_export_with_media(&AppToolRunner, pandoc, shared, media)
        .await
        .map(|warnings| {
            warnings
                .iter()
                .map(crate::pandoc_citations::coded_export_error)
                .collect()
        })
        .map_err(|error| crate::pandoc_citations::coded_export_error(&error))
}

fn export_would_write_inside_project(project_root: &Path, destination: &str) -> bool {
    let Ok(project_root) = project_root.canonicalize() else {
        return false;
    };
    let destination = Path::new(destination);
    let canonical_destination = destination.canonicalize().ok().or_else(|| {
        destination.parent().and_then(|parent| {
            parent
                .canonicalize()
                .ok()
                .and_then(|parent| destination.file_name().map(|name| parent.join(name)))
        })
    });
    canonical_destination.is_some_and(|destination| destination.starts_with(&project_root))
}

fn resolve_export_main_document(project_id: &str, main_doc: &str) -> Result<PathBuf, String> {
    resolve(project_id, main_doc)
}

pub(crate) fn require_export_destination_outside_project(
    project_root: &Path,
    destination: &str,
) -> Result<(), String> {
    if export_would_write_inside_project(project_root, destination) {
        return Err(crate::app_error::AppError::new("export.inside_project").into());
    }
    Ok(())
}

fn validate_conversion_export(
    meta: &ProjectMeta,
    format: &str,
    dest: &str,
) -> Result<&'static str, String> {
    let engine_pdf = format == "pdf"
        && crate::document_engine::exports_pdf_through_engine(&meta.engine, &meta.main_doc);
    let Some((writer, extension)) =
        crate::conversion::export_writer(format).or_else(|| engine_pdf.then_some(("pdf", "pdf")))
    else {
        return Err(crate::app_error::AppError::new("export.unsupported_format")
            .param("format", format)
            .into());
    };
    if !Path::new(dest)
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .map(|value| value.eq_ignore_ascii_case(extension))
        .unwrap_or(false)
    {
        return Err(
            crate::app_error::AppError::new("export.destination_extension")
                .param("extension", extension)
                .into(),
        );
    }
    if engine_pdf {
        return Ok(writer);
    }
    let descriptor = crate::document_engine::descriptor_for(&meta.engine, &meta.main_doc)?;
    if !descriptor
        .capabilities
        .conversion_exports
        .iter()
        .any(|candidate| candidate.as_str() == format)
    {
        return Err(crate::app_error::AppError::new("export.format_not_offered")
            .param("engine", &descriptor.label)
            .param("format", format)
            .into());
    }
    Ok(writer)
}

#[cfg(test)]
fn docx_pandoc_args() -> Vec<String> {
    crate::conversion::import_plan("docx", "latex")
        .expect("docx -> latex is a registered import route")
        .args
}

#[cfg(test)]
fn markdown_pandoc_args() -> Vec<String> {
    crate::conversion::import_plan("md", "latex")
        .expect("md -> latex is a registered import route")
        .args
}

fn validate_docx_bytes(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 4 || &bytes[0..2] != b"PK" {
        return Err("not a .docx file (missing zip container signature)".into());
    }
    Ok(())
}

fn decode_docx_base64(data: &str) -> Result<Vec<u8>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let bytes = STANDARD
        .decode(data.trim())
        .map_err(|e| format!("invalid base64: {e}"))?;
    validate_docx_bytes(&bytes)?;
    Ok(bytes)
}

async fn create_project_from_pandoc_source(
    name: String,
    plan: crate::conversion::ImportPlan,
    bytes: Vec<u8>,
    bibliographies: crate::pandoc_citations::ImportBibliographies,
) -> Result<String, String> {
    let source_name = plan.source_name.to_string();
    let main_doc = plan.main_doc.to_string();
    let engine = if plan.engine == default_engine() {
        engine_for_new_project(&main_doc)?
    } else {
        plan.engine.to_string()
    };
    let args = plan.args;
    let dropped_bibliography = args
        .iter()
        .any(|argument| argument == crate::conversion::NO_BIBLIOGRAPHY);
    let pandoc = tauri::async_runtime::spawn_blocking(find_pandoc)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| String::from(crate::app_error::AppError::new("tools.pandoc_missing")))?;
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let staging = create_unique_temporary_directory(&root, ".oleafly-document-import")?;
    let result: Result<(), String> = async {
        atomic_write(&staging.join(&source_name), &bytes)
            .map_err(|e| format!("failed to write {source_name}: {e}"))?;
        for (file_name, contents) in &bibliographies.files {
            atomic_write(&staging.join(file_name), contents)
                .map_err(|e| format!("failed to write {file_name}: {e}"))?;
        }
        crate::conversion::stage_import_filter(&staging)?;
        let (log, code) =
            crate::document_engine::run_supervised_external(Path::new(&pandoc), &args, &staging)
                .await?;
        if code != Some(0) {
            return Err(crate::app_error::AppError::new("project.import_failed")
                .detail(crate::pandoc_citations::failure_detail(&log))
                .into());
        }
        let _ = std::fs::remove_file(staging.join(&source_name));
        let _ = std::fs::remove_file(
            staging.join(oleafly_core::engine_spec::DEFAULT_FONTS_FILTER_NAME),
        );
        if main_doc.ends_with(".typ") {
            apply_typst_fixup(&staging.join(&main_doc))?;
        }
        if dropped_bibliography && main_doc.ends_with(".md") {
            drop_false_bibliography_in(&staging.join(&main_doc))?;
        }
        if let Some(note) =
            crate::pandoc_citations::missing_bibliographies_note(&main_doc, &bibliographies.missing)
        {
            add_import_note(&staging.join(&main_doc), &note)?;
        }
        let name =
            oleafly_core::project_title::imported_project_title(&staging, Some(&main_doc), &name);
        write_meta_at(
            &staging.join("project.json"),
            &ProjectMeta {
                latex_build: None,
                dictionary_locale: None,
                name,
                main_doc,
                typst: crate::typst_toolchain::creation_pin(&engine),
                engine,
                color: String::new(),
                kind: String::new(),
                exports: Vec::new(),
                hidden: false,
                forked_from: None,
                tex: None,
                tex_flavor: None,
                allow_shell_escape: false,
                checkpoints: oleafly_core::CheckpointPolicy::default(),
                pdf_sync: crate::pdf_sync::new_project_default(),
                extra: HashMap::new(),
            },
        )?;
        Ok(())
    }
    .await;
    if let Err(error) = result {
        if staging.exists() {
            let _ = std::fs::remove_dir_all(&staging);
        }
        return Err(error);
    }
    let project_id = reservation.publish_staged(&staging)?;
    let git_project_id = project_id.clone();
    tauri::async_runtime::spawn_blocking(move || initialize_git_for_new_project(&git_project_id))
        .await
        .map_err(|e| e.to_string())?;
    Ok(project_id)
}

fn add_import_note(path: &Path, note: &str) -> Result<(), String> {
    let source = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let is_markdown = path
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|extension| extension.eq_ignore_ascii_case("md"));
    let noted = if is_markdown {
        format!("{source}{note}")
    } else {
        format!("{note}{source}")
    };
    atomic_write(path, noted.as_bytes()).map_err(|e| e.to_string())
}

fn drop_false_bibliography_in(path: &Path) -> Result<(), String> {
    let source = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let fixed = crate::conversion::drop_false_bibliography(&source);
    if fixed != source {
        atomic_write(path, fixed.as_bytes()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Rewrite a generated Typst file in place, patching pandoc output bugs.
fn apply_typst_fixup(path: &Path) -> Result<(), String> {
    let source = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let fixed = crate::conversion::fixup_typst_source(&source);
    if fixed != source {
        atomic_write(path, fixed.as_bytes()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn create_project_from_docx<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    data_base64: String,
) -> Result<String, String> {
    let bytes = decode_docx_base64(&data_base64)?;
    let plan =
        crate::conversion::import_plan("docx", "latex").expect("docx -> latex route is registered");
    let project_id =
        create_project_from_pandoc_source(name, plan, bytes, Default::default()).await?;
    record_tex_spec_for_new_project(&app, &project_id);
    Ok(project_id)
}

#[tauri::command]
pub async fn import_document<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
    target: Option<String>,
) -> Result<String, String> {
    crate::path_grants::require_open(&path)?;
    let project_id = import_document_file(path, target).await?;
    record_tex_spec_for_new_project(&app, &project_id);
    Ok(project_id)
}

pub(crate) async fn import_document_file(
    path: String,
    target: Option<String>,
) -> Result<String, String> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err(format!("import source not found: {path}"));
    }
    let extension = source
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let name = source
        .file_stem()
        .and_then(std::ffi::OsStr::to_str)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("Imported document")
        .to_string();
    let read_path = source.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(read_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("failed to read {path}: {e}"))?;
    let target_kind = target.as_deref().unwrap_or("latex").to_ascii_lowercase();
    let mut plan = crate::conversion::import_plan(&extension, &target_kind).ok_or_else(|| {
        format!(
            "Converting .{extension} to a {target_kind} project is not supported. \
             Choose a .docx, .md, .markdown, .html, .htm, or .typ file."
        )
    })?;
    if extension == "docx" {
        validate_docx_bytes(&bytes)?;
    }
    // Markdown and Typst name their bibliographies; copy them in beside the
    // new main document so the project compiles on its own.
    let bibliographies = match crate::pandoc_citations::BibliographySource::for_reader(&extension) {
        Some(kind) => {
            let text = String::from_utf8_lossy(&bytes).into_owned();
            let source = source.clone();
            let bibliographies = tauri::async_runtime::spawn_blocking(move || {
                crate::pandoc_citations::collect_import_bibliographies(kind, &source, &text)
            })
            .await
            .map_err(|e| e.to_string())?;
            // Pinned whatever Rust found: pandoc reads front matter the YAML
            // reader here may miss, and would write the path it names.
            plan.add_bibliographies(&bibliographies.local_names());
            bibliographies
        }
        None => Default::default(),
    };
    create_project_from_pandoc_source(name, plan, bytes, bibliographies).await
}

#[tauri::command]
pub async fn has_pandoc() -> bool {
    tauri::async_runtime::spawn_blocking(|| find_pandoc().is_some())
        .await
        .unwrap_or(false)
}

#[derive(Clone, serde::Serialize)]
struct PandocProgress {
    received: u64,
    total: Option<u64>,
}

fn pandoc_asset() -> Result<(String, bool, &'static str, PathBuf), String> {
    pandoc_asset_for(std::env::consts::OS, std::env::consts::ARCH)
}

fn pandoc_asset_for(os: &str, arch: &str) -> Result<(String, bool, &'static str, PathBuf), String> {
    const V: &str = "3.9.0.2";
    let base = format!("https://github.com/jgm/pandoc/releases/download/{V}");
    match (os, arch) {
        // macOS archives extract to an arch-suffixed directory
        // (pandoc-<V>-arm64/, pandoc-<V>-x86_64/), unlike the Linux/Windows ones.
        ("macos", "aarch64") => Ok((
            format!("{base}/pandoc-{V}-arm64-macOS.zip"),
            false,
            "6e9eca844076bcbb599bbeebbba78a70f93b5307782b85c2c272872812c88875",
            PathBuf::from(format!("pandoc-{V}-arm64/bin/pandoc")),
        )),
        ("macos", "x86_64") => Ok((
            format!("{base}/pandoc-{V}-x86_64-macOS.zip"),
            false,
            "b9fbceabccbc8f34ac021a50483fc32f8160568d0b4b2c22d81bb29e3054fd82",
            PathBuf::from(format!("pandoc-{V}-x86_64/bin/pandoc")),
        )),
        ("linux", "x86_64") => Ok((
            format!("{base}/pandoc-{V}-linux-amd64.tar.gz"),
            true,
            "a69abfababda8a56969a254b09f9553a7be89ddec00d4e0fe9fd585d71a67508",
            PathBuf::from(format!("pandoc-{V}/bin/pandoc")),
        )),
        ("linux", "aarch64") => Ok((
            format!("{base}/pandoc-{V}-linux-arm64.tar.gz"),
            true,
            "b6d21e8f9c3b15744f5a7ab40248019157ed7793875dbe0383d4c82ff572b528",
            PathBuf::from(format!("pandoc-{V}/bin/pandoc")),
        )),
        ("windows", "x86_64") => Ok((
            format!("{base}/pandoc-{V}-windows-x86_64.zip"),
            false,
            "c97542f2800f446e788d9f74237856d995421ad1bb3cc8324286840c5f272d3a",
            PathBuf::from(format!("pandoc-{V}/pandoc.exe")),
        )),
        _ => Err(format!(
            "Automatic Pandoc download is not supported on {}/{}. Install Pandoc manually.",
            os, arch
        )),
    }
}

fn extract_pandoc(
    archive: &std::path::Path,
    is_targz: bool,
    dest: &std::path::Path,
    expected: &Path,
) -> Result<(), String> {
    use std::io::Read;
    // The real pandoc binary is ~150-230MB uncompressed depending on platform
    // (Windows is the largest); this just bounds a corrupted/substituted
    // release asset from filling the disk, with headroom for pandoc growth.
    const MAX_EXECUTABLE_BYTES: u64 = 300 * 1024 * 1024;
    let file = std::fs::File::open(archive).map_err(|e| e.to_string())?;
    if is_targz {
        let gz = flate2::read::GzDecoder::new(file);
        let mut ar = tar::Archive::new(gz);
        for entry in ar.entries().map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path().map_err(|e| e.to_string())?.into_owned();
            if path == expected {
                if !entry.header().entry_type().is_file() || entry.size() > MAX_EXECUTABLE_BYTES {
                    return Err("invalid pandoc executable member".to_string());
                }
                let mut out = std::fs::File::create(dest).map_err(|e| e.to_string())?;
                let copied = std::io::copy(&mut entry.take(MAX_EXECUTABLE_BYTES + 1), &mut out)
                    .map_err(|e| e.to_string())?;
                if copied > MAX_EXECUTABLE_BYTES {
                    return Err("pandoc executable exceeds size limit".to_string());
                }
                return Ok(());
            }
        }
    } else {
        let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        for i in 0..zip.len() {
            let f = zip.by_index(i).map_err(|e| e.to_string())?;
            let Some(path) = f.enclosed_name() else {
                continue;
            };
            if path == expected {
                if !f.is_file() || f.size() > MAX_EXECUTABLE_BYTES {
                    return Err("invalid pandoc executable member".to_string());
                }
                let mut out = std::fs::File::create(dest).map_err(|e| e.to_string())?;
                let copied = std::io::copy(&mut f.take(MAX_EXECUTABLE_BYTES + 1), &mut out)
                    .map_err(|e| e.to_string())?;
                if copied > MAX_EXECUTABLE_BYTES {
                    return Err("pandoc executable exceeds size limit".to_string());
                }
                return Ok(());
            }
        }
    }
    Err("pandoc binary not found in the downloaded archive.".to_string())
}

#[tauri::command]
pub async fn download_pandoc(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<String, String> {
    download_pandoc_impl(app, &state.pandoc_install_lock).await
}

async fn download_pandoc_impl(
    app: tauri::AppHandle,
    install_lock: &tauri::async_runtime::Mutex<()>,
) -> Result<String, String> {
    use futures_util::StreamExt;
    use std::io::Write as _;
    use tauri::Emitter;

    let _install = install_lock.lock().await;
    if let Some(p) = find_pandoc() {
        return Ok(p);
    }
    let (url, is_targz, expected_sha256, expected_member) = pandoc_asset()?;
    let bin_dir = paths::oleafly_root()?.join("bin");
    std::fs::create_dir_all(&bin_dir).map_err(|e| e.to_string())?;
    let nonce = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos()
    );
    let tmp = bin_dir.join(format!("pandoc-{nonce}.archive"));
    let staging = bin_dir.join(format!("pandoc-{nonce}.staging"));

    struct Cleanup(Vec<PathBuf>);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            for path in &self.0 {
                let _ = std::fs::remove_file(path);
            }
        }
    }
    let mut cleanup = Cleanup(vec![tmp.clone(), staging.clone()]);

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| format!("failed to configure download: {e}"))?;
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("download failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("download failed: {e}"))?;
    const MAX_ARCHIVE_BYTES: u64 = 150 * 1024 * 1024;
    let total = resp.content_length();
    if total.is_some_and(|size| size > MAX_ARCHIVE_BYTES) {
        return Err("pandoc download exceeds the 150 MB safety limit".to_string());
    }
    let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    let mut received: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("download interrupted: {e}"))?;
        received += chunk.len() as u64;
        if received > MAX_ARCHIVE_BYTES {
            drop(file);
            let _ = std::fs::remove_file(&tmp);
            return Err("pandoc download exceeded the 150 MB safety limit".to_string());
        }
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        let _ = app.emit(
            "pandoc-download-progress",
            PandocProgress { received, total },
        );
    }
    file.flush().map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);

    use sha2::{Digest, Sha256};
    let mut archive = std::fs::File::open(&tmp).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut archive, &mut hasher).map_err(|e| e.to_string())?;
    let actual = format!("{:x}", hasher.finalize());
    if actual != expected_sha256 {
        return Err(format!(
            "Pandoc archive integrity check failed (expected {expected_sha256}, got {actual})"
        ));
    }

    let dest = bin_dir.join(if cfg!(windows) {
        "pandoc.exe"
    } else {
        "pandoc"
    });
    extract_pandoc(&tmp, is_targz, &staging, &expected_member)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&staging, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
    }
    // Windows' FlushFileBuffers rejects read-only handles with "Access is
    // denied", so the durability sync needs a writable handle, and that handle
    // must be closed before the binary can be executed or renamed below.
    let staging_file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&staging)
        .map_err(|e| e.to_string())?;
    staging_file.sync_all().map_err(|e| e.to_string())?;
    drop(staging_file);
    let mut command = std::process::Command::new(&staging);
    command.arg("--version");
    let version = crate::proc::output_contained_with_timeout(
        command,
        oleafly_core::pandoc::SHIPPED_PANDOC_TIMEOUT,
    )
    .map_err(|e| format!("Downloaded Pandoc failed to run: {e}"))?;
    if !version.status.success()
        || !String::from_utf8_lossy(&version.stdout).starts_with("pandoc 3.9.0.2")
    {
        return Err("Downloaded executable did not identify as Pandoc 3.9.0.2".to_string());
    }
    let backup = bin_dir.join(format!("pandoc-{nonce}.previous"));
    if dest.exists() {
        std::fs::rename(&dest, &backup)
            .map_err(|e| format!("failed to stage prior Pandoc cache: {e}"))?;
        cleanup.0.push(backup.clone());
    }
    if let Err(error) = std::fs::rename(&staging, &dest) {
        if backup.exists() {
            let _ = std::fs::rename(&backup, &dest);
        }
        return Err(format!("failed to publish Pandoc atomically: {error}"));
    }
    drop(cleanup);
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command(async)]
pub fn create_project_from_template(
    app: tauri::AppHandle,
    name: String,
    template_id: String,
    color: Option<String>,
) -> Result<String, String> {
    let root = paths::projects_root()?;
    let reservation = reserve_unique_project_directory(&root, true)?;
    let dir = reservation.path().to_path_buf();
    let project_id = create_project_transaction(reservation, || {
        let manifest = crate::templates::instantiate(&app, &template_id, &dir)?;
        let (engine, tex_flavor) = declared_template_engine(
            &manifest.engine,
            &manifest.main_doc,
            manifest.tex_flavor.as_deref(),
        )?;
        crate::document_engine::engine_for(&engine, &manifest.main_doc)?;
        let kind = manifest.project_kind();
        crate::assets::stage_template_fonts(&manifest, &dir)?;
        let color = color
            .filter(|c| !c.is_empty())
            .or(manifest.default_color)
            .unwrap_or_default();
        let mut meta = ProjectMeta {
            latex_build: None,
            dictionary_locale: None,
            name,
            main_doc: manifest.main_doc,
            typst: crate::typst_toolchain::creation_pin(&engine),
            engine,
            color,
            kind: kind.to_owned(),
            exports: Vec::new(),
            hidden: false,
            forked_from: None,
            tex: None,
            tex_flavor,
            allow_shell_escape: false,
            checkpoints: oleafly_core::CheckpointPolicy::default(),
            pdf_sync: None,
            extra: HashMap::new(),
        };
        crate::pdf_sync::adopt_default(&mut meta);
        write_meta_at(&dir.join("project.json"), &meta)
    })?;
    initialize_git_for_new_project(&project_id);
    record_tex_spec_for_new_project(&app, &project_id);
    crate::app_usage::feature_event(
        "doc.template.use",
        "doc.template",
        "doc",
        Some(true),
        None,
        &[("action", oleafly_usage::Prop::Str("use".to_string()))],
    );
    Ok(project_id)
}

#[derive(Serialize)]
pub struct SearchHit {
    pub project_id: String,
    pub project_name: String,
    pub path: String,
    pub line: u32,
    pub preview: String,
}

const SEARCH_LIMIT: usize = 200;
const MCP_SEARCH_RESULT_LIMIT: usize = 20;
pub(crate) const MCP_SEARCH_ENTRY_SCAN_LIMIT: usize = 5_000;
pub(crate) const MCP_SEARCH_FILE_SCAN_LIMIT: usize = 2_000;
const MCP_SEARCH_FILE_BYTE_LIMIT: usize = 2 * 1024 * 1024;
const MCP_SEARCH_TOTAL_BYTE_LIMIT: usize = 32 * 1024 * 1024;
const LINKED_SEARCH_ENTRY_LIMIT: usize = 20_000;
const LINKED_SEARCH_FILE_LIMIT: usize = 3_000;

pub(crate) struct BoundedSearch {
    pub hits: Vec<SearchHit>,
    pub scanned_entries: usize,
    pub scanned_files: usize,
    pub scanned_bytes: usize,
    pub truncated: bool,
}

#[derive(Clone, Copy)]
struct SearchLimits {
    max_results: usize,
    max_entries: usize,
    max_files: usize,
    max_file_bytes: usize,
    max_total_bytes: usize,
    deadline: std::time::Instant,
}

fn is_searchable(name: &str) -> bool {
    let n = name.to_lowercase();
    n.ends_with(".tex")
        || n.ends_with(".typ")
        || n.ends_with(".bib")
        || n.ends_with(".sty")
        || n.ends_with(".cls")
        || n.ends_with(".txt")
        || n.ends_with(".md")
}

fn search_walk(
    project_id: &str,
    project_name: &str,
    root: &Path,
    dir: &Path,
    q_lower: &str,
    hits: &mut Vec<SearchHit>,
    depth: usize,
) {
    if depth >= MAX_WALK_DEPTH {
        return;
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        if hits.len() >= SEARCH_LIMIT {
            return;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str == ".oleafly"
            || name_str == ".git"
            || oleafly_core::exclude::is_calepin_entry_name(&name_str)
        {
            continue;
        }
        let ft = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() {
            search_walk(
                project_id,
                project_name,
                root,
                &path,
                q_lower,
                hits,
                depth + 1,
            );
            continue;
        }
        if !is_searchable(&name_str) || crate::cloud_files::path_is_placeholder(&path) {
            continue;
        }
        let rel = rel_slash(root, &path);
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(_) => continue,
        };
        for (i, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(q_lower) {
                let preview: String = line.trim().chars().take(160).collect();
                hits.push(SearchHit {
                    project_id: project_id.to_string(),
                    project_name: project_name.to_string(),
                    path: rel.clone(),
                    line: (i as u32) + 1,
                    preview,
                });
                if hits.len() >= SEARCH_LIMIT {
                    return;
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn bounded_search_walk(
    project_id: &str,
    project_name: &str,
    root: &Path,
    dir: &Path,
    query_lower: &str,
    out: &mut BoundedSearch,
    limits: SearchLimits,
    cancelled: &AtomicBool,
    depth: usize,
) {
    if scan_should_stop(cancelled, limits.deadline)
        || out.hits.len() >= limits.max_results
        || out.scanned_entries >= limits.max_entries
        || out.scanned_files >= limits.max_files
        || out.scanned_bytes >= limits.max_total_bytes
    {
        out.truncated = true;
        return;
    }
    if depth >= MAX_WALK_DEPTH {
        out.truncated = true;
        return;
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    let mut items = Vec::new();
    for entry in entries {
        if scan_should_stop(cancelled, limits.deadline) || out.scanned_entries >= limits.max_entries
        {
            out.truncated = true;
            break;
        }
        out.scanned_entries += 1;
        if let Ok(entry) = entry {
            items.push(entry);
        }
    }
    items.sort_by_key(std::fs::DirEntry::file_name);

    for entry in items {
        if scan_should_stop(cancelled, limits.deadline) || out.hits.len() >= limits.max_results {
            out.truncated = true;
            break;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name == ".oleafly" || name == ".git" {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(file_type) if !file_type.is_symlink() => file_type,
            _ => continue,
        };
        let path = entry.path();
        if file_type.is_dir() {
            bounded_search_walk(
                project_id,
                project_name,
                root,
                &path,
                query_lower,
                out,
                limits,
                cancelled,
                depth + 1,
            );
            if out.truncated {
                break;
            }
            continue;
        }
        if !is_searchable(&name) {
            continue;
        }
        if out.scanned_files >= limits.max_files || out.scanned_bytes >= limits.max_total_bytes {
            out.truncated = true;
            break;
        }
        out.scanned_files += 1;
        let metadata = match std::fs::symlink_metadata(&path) {
            Ok(metadata)
                if metadata.is_file()
                    && !metadata.file_type().is_symlink()
                    && !crate::cloud_files::is_placeholder(&path, &metadata) =>
            {
                metadata
            }
            _ => continue,
        };
        if metadata.len() > limits.max_file_bytes as u64 {
            out.truncated = true;
            continue;
        }
        let remaining = limits.max_total_bytes.saturating_sub(out.scanned_bytes);
        let read_limit = limits.max_file_bytes.min(remaining);
        if read_limit == 0 {
            out.truncated = true;
            break;
        }
        let mut bytes = Vec::with_capacity((metadata.len() as usize).min(read_limit));
        let read = std::fs::File::open(&path).and_then(|file| {
            use std::io::Read as _;
            file.take(read_limit.saturating_add(1) as u64)
                .read_to_end(&mut bytes)
        });
        if read.is_err() {
            continue;
        }
        out.scanned_bytes = out
            .scanned_bytes
            .saturating_add(bytes.len().min(read_limit));
        if bytes.len() > read_limit {
            out.truncated = true;
            continue;
        }
        let text = match String::from_utf8(bytes) {
            Ok(text) => text,
            Err(_) => continue,
        };
        let relative = rel_slash(root, &path);
        for (index, line) in text.lines().enumerate() {
            if scan_should_stop(cancelled, limits.deadline) {
                out.truncated = true;
                break;
            }
            if line.to_lowercase().contains(query_lower) {
                out.hits.push(SearchHit {
                    project_id: project_id.to_string(),
                    project_name: project_name.to_string(),
                    path: relative.clone(),
                    line: u32::try_from(index.saturating_add(1)).unwrap_or(u32::MAX),
                    preview: line.trim().chars().take(160).collect(),
                });
                if out.hits.len() >= limits.max_results {
                    out.truncated = true;
                    break;
                }
            }
        }
        if out.truncated {
            break;
        }
    }
}

#[tauri::command]
pub async fn search_docs(query: String) -> Result<Vec<SearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<SearchHit>, String> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let q_lower = q.to_lowercase();
        let mut hits: Vec<SearchHit> = Vec::new();
        visit_search_roots(|root| {
            if hits.len() >= SEARCH_LIMIT {
                return false;
            }
            if !root.linked {
                search_walk(
                    root.id, root.name, root.root, root.root, &q_lower, &mut hits, 0,
                );
                return true;
            }
            let never_cancelled = AtomicBool::new(false);
            let mut found = BoundedSearch {
                hits: Vec::new(),
                scanned_entries: 0,
                scanned_files: 0,
                scanned_bytes: 0,
                truncated: false,
            };
            bounded_search_walk(
                root.id,
                root.name,
                root.root,
                root.root,
                &q_lower,
                &mut found,
                SearchLimits {
                    max_results: SEARCH_LIMIT - hits.len(),
                    max_entries: LINKED_SEARCH_ENTRY_LIMIT,
                    max_files: LINKED_SEARCH_FILE_LIMIT,
                    max_file_bytes: MCP_SEARCH_FILE_BYTE_LIMIT,
                    max_total_bytes: MCP_SEARCH_TOTAL_BYTE_LIMIT,
                    deadline: std::time::Instant::now() + MCP_SCAN_DEADLINE,
                },
                &never_cancelled,
                0,
            );
            hits.extend(found.hits);
            true
        })?;
        Ok(hits)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) struct SearchRoot<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub root: &'a Path,
    pub linked: bool,
}

pub(crate) fn visit_search_roots(
    mut visit: impl FnMut(SearchRoot<'_>) -> bool,
) -> Result<(), String> {
    let root = paths::projects_root()?;
    let linked = linked_listing_entries();
    let linked_ids = claimed_by_linked_registry(&linked);
    let entries = std::fs::read_dir(&root).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let project_id = entry.file_name().to_string_lossy().into_owned();
        if paths::validate_project_id(&project_id).is_err() || linked_ids.contains(&project_id) {
            continue;
        }
        let _worktree = match crate::worktree_lock::ProjectWorktreeLock::shared(&project_id) {
            Ok(lock) => lock,
            Err(error) => {
                log_project_enumeration_skip(&project_id, &error);
                continue;
            }
        };
        let meta = match project_meta_for_enumeration_lock_held(&project_id, &entry.path()) {
            Ok(meta) if !meta.hidden => meta,
            Ok(_) => continue,
            Err(error) => {
                log_project_enumeration_skip(&project_id, &error);
                continue;
            }
        };
        let project_name = if meta.name.is_empty() {
            project_id.clone()
        } else {
            meta.name
        };
        let path = entry.path();
        let found = SearchRoot {
            id: &project_id,
            name: &project_name,
            root: &path,
            linked: false,
        };
        if !visit(found) {
            return Ok(());
        }
    }
    visit_linked_roots(&linked, &mut visit);
    Ok(())
}

fn visit_linked_roots(
    linked: &[crate::linked_registry::LinkEntry],
    visit: &mut impl FnMut(SearchRoot<'_>) -> bool,
) {
    let records: Vec<&crate::linked_registry::LinkRecord> = linked
        .iter()
        .filter_map(|entry| match entry {
            crate::linked_registry::LinkEntry::Record(record) if record.is_active() => {
                Some(record.as_ref())
            }
            _ => None,
        })
        .collect();
    if records.is_empty() {
        return;
    }
    let available: HashSet<String> = crate::project_availability::probe_linked_projects(
        records.iter().map(|record| record.id.clone()).collect(),
        crate::project_availability::LINKED_PROBE_BUDGET,
    )
    .into_iter()
    .filter(|report| report.availability == crate::project_availability::ProjectAvailability::Ok)
    .map(|report| report.project_id)
    .collect();
    for record in records
        .into_iter()
        .filter(|record| available.contains(&record.id))
    {
        let _worktree = match crate::worktree_lock::ProjectWorktreeLock::shared(&record.id) {
            Ok(lock) => lock,
            Err(error) => {
                log_project_enumeration_skip(&record.id, &error);
                continue;
            }
        };
        let Ok(root) = paths::project_dir(&record.id) else {
            continue;
        };
        let project_name = linked_display_name(record, linked_listing_meta(&record.id).as_ref());
        let found = SearchRoot {
            id: &record.id,
            name: &project_name,
            root: &root,
            linked: true,
        };
        if !visit(found) {
            return;
        }
    }
}

pub(crate) fn with_search_root<T>(
    project_id: &str,
    visit: impl FnOnce(SearchRoot<'_>) -> T,
) -> Result<T, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let root = paths::project_dir(project_id)?;
    let meta = read_meta(project_id).unwrap_or_default();
    let name = if meta.name.is_empty() {
        project_id.to_string()
    } else {
        meta.name
    };
    Ok(visit(SearchRoot {
        id: project_id,
        name: &name,
        root: &root,
        linked: false,
    }))
}

#[tauri::command]
pub async fn search_project(project_id: String, query: String) -> Result<Vec<SearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<SearchHit>, String> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let q_lower = q.to_lowercase();
        with_search_root(&project_id, |root| {
            let mut hits: Vec<SearchHit> = Vec::new();
            search_walk(
                root.id, root.name, root.root, root.root, &q_lower, &mut hits, 0,
            );
            hits
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) async fn search_project_bounded(
    project_id: String,
    query: String,
) -> Result<BoundedSearch, String> {
    let (mut cancellation, cancelled) = ScanCancellation::new();
    let limits = SearchLimits {
        max_results: MCP_SEARCH_RESULT_LIMIT,
        max_entries: MCP_SEARCH_ENTRY_SCAN_LIMIT,
        max_files: MCP_SEARCH_FILE_SCAN_LIMIT,
        max_file_bytes: MCP_SEARCH_FILE_BYTE_LIMIT,
        max_total_bytes: MCP_SEARCH_TOTAL_BYTE_LIMIT,
        deadline: std::time::Instant::now() + MCP_SCAN_DEADLINE,
    };
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<BoundedSearch, String> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(BoundedSearch {
                hits: Vec::new(),
                scanned_entries: 0,
                scanned_files: 0,
                scanned_bytes: 0,
                truncated: false,
            });
        }
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let root = paths::project_dir(&project_id)?;
        let meta = read_meta(&project_id).unwrap_or_default();
        let project_name = if meta.name.is_empty() {
            project_id.clone()
        } else {
            meta.name
        };
        let mut out = BoundedSearch {
            hits: Vec::new(),
            scanned_entries: 0,
            scanned_files: 0,
            scanned_bytes: 0,
            truncated: false,
        };
        bounded_search_walk(
            &project_id,
            &project_name,
            &root,
            &root,
            &query.to_lowercase(),
            &mut out,
            limits,
            &cancelled,
            0,
        );
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?;
    cancellation.disarm();
    result
}

#[derive(Serialize, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectZipReport {
    pub skipped_links: usize,
}

fn archived_project_meta(path: &Path) -> Option<Vec<u8>> {
    let raw = std::fs::read(path).ok()?;
    let mut meta: serde_json::Value = serde_json::from_slice(&raw).ok()?;
    let fields = meta.as_object_mut()?;
    fields.insert("exports".into(), serde_json::Value::Array(Vec::new()));
    fields.remove("forked_from");
    serde_json::to_vec_pretty(&meta).ok()
}

#[tauri::command]
pub async fn download_project_zip(
    project_id: String,
    dest: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<ProjectZipReport, String> {
    let report = write_project_zip(project_id, dest.clone()).await?;
    crate::commands::allow_reveal_export(&dest, &state).await;
    Ok(report)
}

async fn write_project_zip(project_id: String, dest: String) -> Result<ProjectZipReport, String> {
    crate::path_grants::require_save(&dest)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<ProjectZipReport, String> {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let root = paths::project_dir(&project_id)?;
        require_export_destination_outside_project(&root, &dest)?;
        let transaction = AtomicFile::for_export(&dest)?;
        let file = std::fs::File::create(transaction.staging_path()).map_err(|e| e.to_string())?;
        let mut writer = zip::ZipWriter::new(std::io::BufWriter::new(file));
        let cancel = AtomicBool::new(false);
        let files = ProjectFiles::scan(&root, &cancel)?;
        let library = crate::project_location::kind_of(&project_id)? == ProjectKind::Library;
        let manifest = library
            .then(|| archived_project_meta(&root.join(crate::project_location::MANIFEST_FILE)))
            .flatten();
        files.write(&mut writer, "", manifest.as_deref(), &cancel)?;
        crate::project_zip::finish(writer)?;
        transaction.commit()?;
        Ok(ProjectZipReport {
            skipped_links: files.skipped_links,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn duplicate_project(project_id: String, new_name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        crate::project_location::refuse_linked(&project_id, "project.linked_not_duplicable")?;
        let root = paths::projects_root()?;
        let reservation = reserve_unique_project_directory(&root, true)?;
        let _source_worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        let src = paths::project_dir(&project_id)?;
        let new_id = reservation.project_id().to_string();
        let dst = reservation.path().to_path_buf();
        let duplicated = (|| -> Result<(), String> {
            copy_dir_recursive(&src, &dst, 0)?;
            let mut meta = read_meta(&new_id)?;
            let source_name = if meta.name.is_empty() {
                project_id.clone()
            } else {
                meta.name.clone()
            };
            meta.name = new_name;
            meta.forked_from = Some(source_name);
            meta.allow_shell_escape = false;
            crate::pdf_sync::adopt_default(&mut meta);
            write_meta(&new_id, &meta)?;
            give_duplicated_note_a_new_id(&dst, &meta)
        })();
        duplicated?;
        match crate::project_ids::mint(&project_id, None)
            .and_then(|source| crate::project_ids::set_duplicated_from(&new_id, source.project))
        {
            Ok(()) => {}
            Err(error) => {
                let _ = append_app_log(format!(
                    "could not record that {new_id} was duplicated from {project_id}: {error}"
                ));
            }
        }
        let created = reservation.commit()?;
        initialize_git_for_new_project(&created);
        Ok(created)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn with_fresh_note_id(text: &str, id: &str) -> Option<String> {
    let front = oleafly_core::front_matter::split(text)?;
    let line = front
        .lines()
        .iter()
        .rfind(|line| oleafly_core::front_matter::key_of(line) == Some("id"))?;
    let start = line.as_ptr() as usize - text.as_ptr() as usize;
    let end = start + line.len();
    Some(format!("{}id: {id}{}", &text[..start], &text[end..]))
}

fn give_duplicated_note_a_new_id(dir: &Path, meta: &ProjectMeta) -> Result<(), String> {
    if meta.main_doc != NOTE_FILE {
        return Ok(());
    }
    let path = dir.join(NOTE_FILE);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Ok(());
    };
    let declared = meta.kind == NOTE_KIND
        || (meta.kind.is_empty()
            && oleafly_core::front_matter::declares_note(&text_head(text.as_bytes())));
    if !declared {
        return Ok(());
    }
    match with_fresh_note_id(&text, &oleafly_core::ids::random_uuid()) {
        Some(fresh) => atomic_write(&path, fresh.as_bytes()).map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

fn copy_regular_file(src: &Path, dst: &Path) -> Result<(), crate::folder_write::WriteFailure> {
    std::fs::copy(src, dst).map(|_| ()).map_err(|error| {
        if std::fs::File::open(src).is_ok() {
            error.into()
        } else {
            error.to_string().into()
        }
    })
}

fn copy_dir_recursive(
    src: &Path,
    dst: &Path,
    depth: usize,
) -> Result<(), crate::folder_write::WriteFailure> {
    if depth >= MAX_WALK_DEPTH {
        return Err(format!("copy exceeds the maximum folder depth of {MAX_WALK_DEPTH}").into());
    }
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let ft = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        let dest = dst.join(entry.file_name());
        if ft.is_dir() {
            copy_dir_recursive(&path, &dest, depth + 1)?;
        } else {
            copy_regular_file(&path, &dest)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn import_paths_into_project<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    dest_dir: String,
    source_paths: Vec<String>,
    expected_generation: Option<u64>,
) -> Result<ImportPathsResult, String> {
    crate::collab::suggesting::tree_change_refused(&project_id, &[&dest_dir])?;
    {
        use tauri::Manager;
        let drops = app.try_state::<crate::native_drop::NativeDropState>();
        for source in &source_paths {
            crate::native_drop::require_dropped_or_picked(drops.as_deref(), source)?;
        }
    }
    let into_root = normalize_mutation_path(&dest_dir, true).is_ok_and(|dir| dir.is_empty());
    let brings_manifest = source_paths.iter().any(|source| {
        Path::new(source)
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .is_some_and(is_root_manifest)
    });
    let watch = SettingsWatch::start(&project_id, into_root && brings_manifest);
    let result =
        import_project_paths(project_id, dest_dir, source_paths, expected_generation).await?;
    if let Some(watch) = watch {
        watch.publish(&app, &state, result.generation);
    }
    Ok(result)
}

async fn import_project_paths(
    project_id: String,
    dest_dir: String,
    source_paths: Vec<String>,
    expected_generation: Option<u64>,
) -> Result<ImportPathsResult, String> {
    if source_paths.is_empty() {
        let generation = project_mutation_generation(project_id)?;
        return Ok(ImportPathsResult {
            paths: Vec::new(),
            generation,
        });
    }
    let destination_rel = mutation_relative_path(&project_id, &dest_dir, true)?;
    let destination_scope = MutationScope::subtree(destination_rel);
    let conflict_scopes = vec![MutationScope::subtree(String::new())];
    let admission = admit_mutation_with_commit(
        &project_id,
        conflict_scopes,
        vec![destination_scope],
        expected_generation,
    )?;
    tauri::async_runtime::spawn_blocking(move || -> Result<ImportPathsResult, String> {
        let (paths, generation) = admission.run(|| {
            let dest_parent = resolve(&project_id, &dest_dir)?;
            let location = crate::project_location::locate(&project_id)?;
            let sources: Vec<PathBuf> = source_paths.iter().map(PathBuf::from).collect();
            import_paths_transactional(&location, &dest_parent, &sources)
        })?;
        Ok(ImportPathsResult { paths, generation })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn validate_import_source(path: &Path, depth: usize) -> Result<(), String> {
    if depth >= MAX_WALK_DEPTH {
        return Err(format!(
            "import exceeds the maximum folder depth of {MAX_WALK_DEPTH}"
        ));
    }
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if metadata.file_type().is_symlink() {
        return Err(format!("refusing to import a symlink: {}", path.display()));
    }
    if metadata.is_file() {
        return Ok(());
    }
    if !metadata.is_dir() {
        return Err(format!(
            "only regular files and folders can be imported: {}",
            path.display()
        ));
    }
    for entry in std::fs::read_dir(path).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        validate_import_source(&entry.path(), depth + 1)?;
    }
    Ok(())
}

fn unique_import_dest(
    dir: &Path,
    name: &str,
    reserved: &mut HashSet<String>,
) -> Result<PathBuf, String> {
    let available = |candidate: &Path, reserved: &HashSet<String>| -> Result<bool, String> {
        let key = candidate
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .ok_or_else(|| "import destination name is not valid Unicode".to_string())?
            .to_lowercase();
        Ok(!reserved.contains(&key) && portable_collision(candidate)?.is_none())
    };
    let candidate = dir.join(name);
    if available(&candidate, reserved)? {
        reserved.insert(name.to_lowercase());
        return Ok(candidate);
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 2..=10_000 {
        let candidate = dir.join(format!("{stem} ({n}){ext}"));
        if available(&candidate, reserved)? {
            let key = candidate
                .file_name()
                .and_then(std::ffi::OsStr::to_str)
                .ok_or_else(|| "import destination name is not valid Unicode".to_string())?
                .to_lowercase();
            reserved.insert(key);
            return Ok(candidate);
        }
    }
    Err("could not find an available import destination".into())
}

fn import_paths_transactional(
    location: &ProjectLocation,
    dest_parent: &Path,
    sources: &[PathBuf],
) -> Result<Vec<String>, String> {
    import_paths_transactional_with(location, dest_parent, sources, &mut |from, to| {
        rename_exclusive(from, to)
    })
}

fn import_paths_transactional_with<F>(
    location: &ProjectLocation,
    dest_parent: &Path,
    sources: &[PathBuf],
    publish: &mut F,
) -> Result<Vec<String>, String>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let project_root = location.root.as_path();
    let destination_meta = std::fs::symlink_metadata(dest_parent)
        .map_err(|e| format!("cannot read the import destination: {e}"))?;
    if !destination_meta.is_dir() || destination_meta.file_type().is_symlink() {
        return Err("import destination is not a real directory".into());
    }
    let canonical_destination = dest_parent
        .canonicalize()
        .map_err(|e| format!("cannot resolve the import destination: {e}"))?;
    let canonical_root = project_root
        .canonicalize()
        .map_err(|e| format!("cannot resolve the project: {e}"))?;
    if !canonical_destination.starts_with(&canonical_root) {
        return Err("import destination escapes the project".into());
    }

    let mut reserved = HashSet::new();
    let mut plans = Vec::with_capacity(sources.len());
    for source in sources {
        validate_import_source(source, 0)?;
        let metadata = std::fs::symlink_metadata(source)
            .map_err(|e| format!("cannot read {}: {e}", source.display()))?;
        let canonical_source = source
            .canonicalize()
            .map_err(|e| format!("cannot resolve {}: {e}", source.display()))?;
        if metadata.is_dir() && canonical_destination.starts_with(&canonical_source) {
            return Err(format!(
                "cannot import a folder into itself: {}",
                source.display()
            ));
        }
        let name = source
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .ok_or_else(|| format!("invalid source path: {}", source.display()))?;
        let destination = unique_import_dest(dest_parent, name, &mut reserved)?;
        let destination_rel = rel_slash(project_root, &destination);
        if crate::project_manifest::location_root_file_is_managed(location, &destination_rel) {
            return Err(
                "project.json is managed by Oleafly and cannot be imported as a project file"
                    .into(),
            );
        }
        if reserved_project_internal_path(&destination_rel) {
            return Err(
                ".git and .oleafly are managed internally and cannot be imported as project files"
                    .into(),
            );
        }
        plans.push((source.clone(), metadata.is_dir(), destination));
    }
    if plans.is_empty() {
        return Ok(Vec::new());
    }
    let refused = |destination: &Path, failure: crate::folder_write::WriteFailure| {
        crate::folder_write::Folder::new(location.kind, project_root).describe(
            destination,
            &rel_slash(project_root, destination),
            failure,
            String::from,
        )
    };

    let staging = match location.kind {
        ProjectKind::Library => {
            let staging_root = project_root
                .join(crate::project_location::LIBRARY_STATE_DIR)
                .join("import-staging");
            ensure_private_directory(project_root, &staging_root)?;
            let staging = unique_temporary_path(&staging_root, "batch")?;
            std::fs::create_dir(&staging).map_err(|e| format!("cannot stage the import: {e}"))?;
            staging
        }
        ProjectKind::Linked => create_unique_temporary_directory(project_root, ".oleafly-import")
            .map_err(|failure| refused(&plans[0].2, failure))?,
    };

    let mut staged = Vec::with_capacity(plans.len());
    for (index, (source, is_dir, destination)) in plans.iter().enumerate() {
        let staged_path = staging.join(format!("item-{index}"));
        let result = if *is_dir {
            copy_dir_recursive(source, &staged_path, 0)
        } else {
            copy_regular_file(source, &staged_path)
                .map_err(|failure| failure.context("import failed"))
        };
        if let Err(error) = result {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(refused(destination, error));
        }
        staged.push((staged_path, destination.clone()));
    }

    let mut committed: Vec<(PathBuf, PathBuf)> = Vec::new();
    for (staged_path, destination) in &staged {
        if let Err(error) = publish(staged_path, destination) {
            let mut rollback_errors = Vec::new();
            for (published, original_stage) in committed.iter().rev() {
                if let Err(rollback_error) = rename_exclusive(published, original_stage) {
                    rollback_errors.push(rollback_error.to_string());
                }
            }
            let _ = std::fs::remove_dir_all(&staging);
            return if rollback_errors.is_empty() {
                Err(refused(
                    destination,
                    crate::folder_write::WriteFailure::io(
                        "Could not publish the import. Changes were rolled back",
                        error,
                    ),
                ))
            } else {
                Err(format!(
                    "Could not publish the import: {error}. Rollback also failed: {}",
                    rollback_errors.join(". ")
                ))
            };
        }
        committed.push((destination.clone(), staged_path.clone()));
    }

    let _ = std::fs::remove_dir(&staging);
    Ok(plans
        .iter()
        .map(|(_, _, destination)| rel_slash(project_root, destination))
        .collect())
}

#[tauri::command]
pub async fn clear_build_cache(project_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clear_build_cache_blocking(project_id))
        .await
        .map_err(|error| format!("failed to clear the build cache: {error}"))?
}

fn clear_build_cache_blocking(project_id: String) -> Result<(), String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::exclusive(&project_id)?;
    let Some(build) = paths::existing_build_dir(&project_id)? else {
        return Ok(());
    };
    if let Ok(entries) = std::fs::read_dir(&build) {
        for entry in entries.flatten() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn recycle_project(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    project_id: String,
    state: tauri::State<'_, crate::state::AppState>,
    collab: tauri::State<'_, crate::collab::state::CollabState>,
) -> Result<(), String> {
    crate::project_windows::refuse_if_open_elsewhere(&webview, &project_id)?;
    let (recycled, restarted) = crate::collab::live::resumed_if_failed(
        collab.inner(),
        crate::collab::live::app_host(app.clone()),
        &project_id,
        recycle_project_synchronized(&state, project_id.clone()),
    )
    .await;
    if restarted {
        crate::collab::live::commands::settle_started(app, project_id).await;
    }
    recycled
}

fn recyclable_project_exists(dir: &Path) -> Result<bool, String> {
    match std::fs::symlink_metadata(dir) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!(
            "failed to inspect project before deletion: {error}"
        )),
        Ok(metadata)
            if !metadata.is_dir()
                || metadata.file_type().is_symlink()
                || paths::is_reparse_point(&metadata) =>
        {
            Err(crate::app_error::AppError::new("project.not_recyclable").into())
        }
        Ok(_) => Ok(true),
    }
}

pub(crate) async fn recycle_project_synchronized(
    state: &crate::state::AppState,
    project_id: String,
) -> Result<(), String> {
    let admission = admit_recycle(&project_id)?;
    let _compile = state.compile_lock.lock().await;
    let _figure_compile = state.figure_compile_lock.lock().await;
    recycle_admitted(project_id, admission).await
}

pub(crate) fn discard_unopened_projects(project_ids: Vec<String>) -> Vec<(String, String)> {
    let mut failed = Vec::new();
    for project_id in project_ids {
        let removed = admit_recycle(&project_id).and_then(|admission| {
            admission.run_with_change_status(|| {
                with_project_metadata_lock_held(&project_id, || {
                    let verified =
                        crate::project_location::LibraryProjectDir::resolve(&project_id)?;
                    std::fs::remove_dir_all(verified.path())
                        .map_err(|error| format!("failed to remove project: {error}"))?;
                    Ok(((), true))
                })
            })
        });
        if let Err(error) = removed {
            failed.push((project_id, error));
        }
    }
    failed
}

fn admit_recycle(project_id: &str) -> Result<MutationAdmission, String> {
    paths::validate_project_id(project_id)?;
    crate::project_location::refuse_linked(project_id, "project.linked_not_recyclable")?;
    let projects = paths::projects_root()?
        .canonicalize()
        .map_err(|error| format!("failed to resolve projects root: {error}"))?;
    recyclable_project_exists(&projects.join(project_id))?;
    crate::checkpoint_publication::cancel_project_publications(project_id);
    admit_mutation(
        project_id,
        vec![MutationScope::subtree(String::new())],
        None,
    )
}

async fn recycle_admitted(project_id: String, admission: MutationAdmission) -> Result<(), String> {
    crate::collab::live::stop(&project_id).await;
    let recycled_id = project_id.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let overleaf = crate::overleaf::overleaf_link_of(&project_id)
            .ok()
            .flatten();
        let repository = crate::chat_trees::repository_of(&project_id);
        let (recycled, _) = admission.run_with_change_status(|| {
            with_project_metadata_lock_held(&project_id, || {
                let root = paths::projects_root()?
                    .canonicalize()
                    .map_err(|error| format!("failed to resolve projects root: {error}"))?;
                if !recyclable_project_exists(&root.join(&project_id))? {
                    revoke_shell_escape_trust(&project_id)?;
                    return Err(crate::app_error::AppError::new("project.not_found").into());
                }
                let verified = crate::project_location::LibraryProjectDir::resolve(&project_id)?;
                let project_name = read_meta(&project_id)
                    .map(|meta| meta.name)
                    .unwrap_or_else(|_| project_id.clone());
                revoke_shell_escape_trust(&project_id)?;
                if overleaf.is_some() {
                    let _ = crate::collab::live::overleaf::remove_folder_lock(verified.path());
                }
                let recycled = crate::storage::recycle_project_directory(&verified, &project_name)?;
                Ok((recycled, true))
            })
        })?;
        let moved = repository.and_then(|_| crate::storage::recycled_project(&recycled).ok());
        crate::chat_trees::discard_project(&project_id, moved.as_deref());
        if let Some(link) = overleaf {
            let _ =
                crate::collab::live::overleaf::forget_overleaf_project(&link, &project_id, None);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    crate::collab::share::forget_local_keeping_origin(&recycled_id).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        allow_table_import_path, assert_table_import_allowed, canonical_table_import_path,
        copy_into_note, copy_path_in_project, create_blank_project, create_diagram_project_from,
        create_image_project_in, create_markdown_project_in, create_note_project_from,
        create_path_in_project, create_project_from_ad_hoc_blocking,
        create_project_from_pdf_conversion_blocking, create_project_transaction,
        create_typst_project_in, declared_template_engine, duplicate_project,
        engine_for_main_document, engine_for_untrusted_project, engine_runs_notebook_code,
        engine_runs_project_code, export_would_write_inside_project, extract_pandoc,
        flatten_single_root_folder, get_or_create_scratch_project_blocking, import_file_into_note,
        import_paths_transactional, import_paths_transactional_with, import_project_zip_bytes,
        import_project_zip_bytes_with, infer_main_document, is_table_import_extension,
        list_projects_blocking, normalize_loaded_tex_flavor, normalize_relative, note_asset_name,
        note_asset_path, note_origin_path, pandoc_asset_for, pandoc_version_supported, read_meta,
        read_picked_file_bytes, refuse_name_windows_cannot_store, rel_slash, rename_exclusive,
        rename_path_in_project, safe_ad_hoc_project_path, search_docs, set_main_doc_synchronized,
        set_main_doc_unlocked, set_note_related_project_blocking, text_head,
        try_reserve_project_directory, try_reserve_project_directory_adopting,
        validate_conversion_export, validate_tex_flavor, write_meta_at, write_project_zip,
        AdHocProjectFile, CreateAdHocProjectRequest, CreateFileResult, FileConflictStrategy,
        MutationScope, NoteAssetCopy, NoteAssetOrigin, PdfConversionFigure, ProjectMeta,
        RenameFileResult, SearchHit, TexSpec, NOTE_FILE, NOTE_HEAD_BYTES, NOTE_KIND,
        SCRATCH_PROJECT_ID, TABLE_IMPORT_ALLOWLIST_LIMIT,
    };
    use std::collections::HashMap;
    use std::io::Write;
    use std::path::Path;
    use std::sync::Arc;

    fn library(root: &Path) -> crate::project_location::ProjectLocation {
        crate::project_location::ProjectLocation::library_at("paper", root.to_path_buf())
    }

    fn test_dir(label: &str) -> std::path::PathBuf {
        tempfile::Builder::new()
            .prefix(&format!("oleafly-{label}-"))
            .tempdir()
            .unwrap()
            .keep()
    }

    fn open_and_wait_for_git<R: tauri::Runtime>(
        app: &tauri::AppHandle<R>,
        state: &crate::state::AppState,
        project_id: &str,
    ) -> Result<ProjectMeta, String> {
        tauri::async_runtime::block_on(async {
            let (project, git_initialization) =
                super::open_project(app, state, project_id.to_string()).await?;
            git_initialization
                .await
                .map_err(|error| error.to_string())?;
            Ok(project)
        })
    }

    #[test]
    fn a_library_workflow_leaves_the_pinned_on_disk_layout() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let data = directory.path().canonicalize().unwrap();
        let root = crate::paths::create_project_dir("pinned").unwrap();
        std::fs::write(root.join("main.tex"), "\\documentclass{article}").unwrap();
        write_meta_at(
            &root.join("project.json"),
            &ProjectMeta {
                name: "Pinned".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        crate::paths::build_dir("pinned").unwrap();
        crate::paths::figure_build_dir("pinned").unwrap();
        super::write_build_metadata("pinned", 1, "xetex", Some("out"), 3);
        std::fs::write(root.join("draft.tex"), "draft").unwrap();
        std::fs::write(root.join("paper.tex"), "paper").unwrap();
        rename_path_in_project(
            &library(&root),
            &root.join("draft.tex"),
            &root.join("paper.tex"),
            "paper.tex",
            FileConflictStrategy::Replace,
        )
        .unwrap();
        let sources = test_dir("pinned-import-sources");
        std::fs::write(sources.join("figure.png"), b"png").unwrap();
        import_paths_transactional(&library(&root), &root, &[sources.join("figure.png")]).unwrap();
        assert!(!crate::worktree_lock::pending_restore_marker_exists("pinned").unwrap());

        assert_eq!(
            crate::paths::relative_tree_for_test(&data),
            [
                "project-worktree-locks",
                "project-worktree-locks/pinned.lock",
                "projects",
                "projects/pinned",
                "projects/pinned/.oleafly",
                "projects/pinned/.oleafly/build",
                "projects/pinned/.oleafly/builds",
                "projects/pinned/.oleafly/builds/build-0000000001.json",
                "projects/pinned/.oleafly/figbuild",
                "projects/pinned/.oleafly/import-staging",
                "projects/pinned/.oleafly/move-backups",
                "projects/pinned/figure.png",
                "projects/pinned/main.tex",
                "projects/pinned/paper.tex",
                "projects/pinned/project.json",
            ]
        );
        std::fs::remove_dir_all(sources).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_library_projects_own_write_never_reaches_the_watcher_shared_or_not() {
        use notify::event::{DataChange, ModifyKind};
        use notify::{Event, EventKind};
        let library = crate::collab::testing::TempLibrary::new();
        let shared = library.project("own-write-shared", &[]);
        let solo = library.project("own-write-solo", &[]);
        let _shared = crate::collab::testing::share("own-write-shared");
        let observe = |project_id: &str, root: &Path| {
            let target = root.join("main.tex");
            let written = super::write_project_bytes(
                project_id,
                &target,
                "main.tex",
                b"\\documentclass{article}",
            )
            .unwrap();
            let mut batch = crate::folder_watch::Batch::default();
            batch.absorb(
                root,
                &Event::new(EventKind::Modify(ModifyKind::Data(DataChange::Content)))
                    .add_path(target),
                std::time::Instant::now(),
            );
            let change = batch.take(project_id, &|relative| {
                crate::folder_watch::is_own_write(&root.join(relative))
            });
            (written, change)
        };

        let (shared_written, shared_change) = observe("own-write-shared", &shared);
        let (solo_written, solo_change) = observe("own-write-solo", &solo);

        assert!(shared_written);
        assert!(solo_written);
        assert_eq!(shared_change, None);
        assert_eq!(solo_change, None);
    }

    #[test]
    fn a_file_another_program_rewrites_during_a_save_is_never_taken_for_ours() {
        let library = crate::collab::testing::TempLibrary::new();
        let library_root = library.project("rewritten-during-save", &[]);
        let folder = tempfile::tempdir().unwrap();
        let linked = crate::linked_registry::register_folder_for_test(folder.path());
        let linked_root = crate::project_location::locate(&linked.id).unwrap().root;

        for (project_id, root) in [
            ("rewritten-during-save", library_root),
            (linked.id.as_str(), linked_root),
        ] {
            let target = root.join("main.tex");
            for round in 0..20 {
                let saved = format!("saved by Oleafly {round}\n");
                let (seen, path) = (saved.clone(), target.clone());
                let formatter = std::thread::spawn(move || {
                    let pause = || std::thread::sleep(std::time::Duration::from_millis(1));
                    while std::fs::read_to_string(&path).unwrap_or_default() != seen {
                        pause();
                    }
                    while std::fs::write(&path, format!("{seen}formatted\n")).is_err() {
                        pause();
                    }
                });
                super::write_project_bytes(project_id, &target, "main.tex", saved.as_bytes())
                    .unwrap();
                formatter.join().unwrap();
                assert!(
                    !crate::folder_watch::is_own_write(&target),
                    "{project_id}, round {round}"
                );
            }
        }
    }

    #[test]
    fn linked_metadata_lives_in_the_sidecar_and_a_folder_project_json_is_never_rewritten() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("workspace");
        std::fs::create_dir(&folder).unwrap();
        let foreign: &[u8] = br#"{"name":"nx-app","targets":{"build":{}}}"#;
        std::fs::write(folder.join("project.json"), foreign).unwrap();
        std::fs::write(folder.join("draft.tex"), "\\documentclass{article}").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();

        let mut meta = read_meta(&record.id).unwrap();
        assert_eq!(meta.name, "Workspace");
        meta.main_doc = "draft.tex".into();
        meta.color = "#224466".into();
        super::write_meta(&record.id, &meta).unwrap();
        assert_eq!(read_meta(&record.id).unwrap().color, "#224466");

        let result = super::rename_path_and_update_meta(
            &location,
            &location.root.join("draft.tex"),
            &location.root.join("final.tex"),
            "final.tex",
            FileConflictStrategy::Error,
            meta,
        )
        .unwrap();
        assert!(
            matches!(result, RenameFileResult::Renamed { ref path, .. } if path == "final.tex")
        );
        assert_eq!(read_meta(&record.id).unwrap().main_doc, "final.tex");
        assert_eq!(std::fs::read(folder.join("project.json")).unwrap(), foreign);
        assert!(location.manifest_path().is_file());
        assert!(!folder.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn an_oleafly_manifest_in_a_linked_folder_supplies_the_shared_settings_only() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        std::fs::create_dir(folder.join("chapters")).unwrap();
        std::fs::write(
            folder.join("chapters").join("thesis.tex"),
            "\\documentclass{book}",
        )
        .unwrap();
        let manifest = "{\n  \"name\": \"Doctoral thesis\",\n  \"main_doc\": \"chapters/thesis.tex\",\n  \"engine\": \"LaTeXmk\",\n  \"tex_flavor\": \"lualatex\",\n  \"dictionary_locale\": \"de-DE\",\n  \"allow_shell_escape\": true,\n  \"color\": \"#ff0000\",\n  \"hidden\": true,\n  \"exports\": [{\"date\": 1.0, \"filename\": \"x.pdf\", \"path\": \"/elsewhere/x.pdf\"}]\n}\n";
        std::fs::write(folder.join("project.json"), manifest).unwrap();

        let meta = read_meta(&project_id).unwrap();
        assert_eq!(
            (
                meta.name.as_str(),
                meta.main_doc.as_str(),
                meta.engine.as_str(),
                meta.tex_flavor.as_deref(),
                meta.dictionary_locale.as_deref()
            ),
            (
                "Doctoral thesis",
                "chapters/thesis.tex",
                "latexmk",
                Some("lualatex"),
                Some("de-DE")
            )
        );
        assert!(!meta.allow_shell_escape);
        assert!(meta.color.is_empty() && !meta.hidden && meta.exports.is_empty());

        let compile = super::read_compile_meta(&project_id, "chapters/thesis.tex").unwrap();
        assert_eq!(
            (
                compile.engine.as_str(),
                compile.tex_flavor.as_deref(),
                compile.allow_shell_escape
            ),
            ("xetex", None, false)
        );
        let descriptor = super::project_state_engine(&project_id, &meta).unwrap();
        assert_eq!(
            (descriptor.id.as_str(), descriptor.tex_flavor.as_deref()),
            ("latex", None)
        );

        fixture.trust(&project_id, crate::trust::TrustScope::Folder);
        let descriptor =
            super::project_state_engine(&project_id, &read_meta(&project_id).unwrap()).unwrap();
        assert_eq!(
            (
                descriptor.id.as_str(),
                descriptor.tex_flavor.as_deref(),
                descriptor.allow_shell_escape
            ),
            ("latexmk", Some("lualatex"), false)
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            manifest
        );
        assert!(!crate::project_location::locate(&project_id)
            .unwrap()
            .manifest_path()
            .exists());
    }

    #[test]
    fn a_folder_manifest_main_that_is_missing_falls_back_to_this_devices_choice() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        std::fs::write(folder.join("draft.tex"), "\\documentclass{article}").unwrap();
        super::write_meta(
            &project_id,
            &ProjectMeta {
                name: "thesis".into(),
                main_doc: "draft.tex".into(),
                engine: "xetex".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        std::fs::write(
            folder.join("project.json"),
            "{\"main_doc\":\"final.tex\",\"engine\":\"typst\"}",
        )
        .unwrap();
        let meta = read_meta(&project_id).unwrap();
        assert_eq!(
            (meta.main_doc.as_str(), meta.engine.as_str()),
            ("draft.tex", "xetex")
        );
        std::fs::write(folder.join("final.tex"), "\\documentclass{article}").unwrap();
        let meta = read_meta(&project_id).unwrap();
        assert_eq!(
            (
                meta.main_doc.as_str(),
                meta.engine.as_str(),
                meta.name.as_str()
            ),
            ("final.tex", "xetex", "Thesis")
        );
        std::fs::remove_file(folder.join("draft.tex")).unwrap();
        std::fs::remove_file(folder.join("final.tex")).unwrap();
        assert_eq!(read_meta(&project_id).unwrap().main_doc, "final.tex");
    }

    #[test]
    fn an_explicit_choice_reaches_the_folder_manifest_even_when_it_matches_a_fallback() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        std::fs::write(folder.join("draft.tex"), "\\documentclass{article}").unwrap();
        super::write_meta(
            &project_id,
            &ProjectMeta {
                name: "thesis".into(),
                main_doc: "draft.tex".into(),
                engine: "xetex".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        let manifest = folder.join("project.json");
        let read = || std::fs::read_to_string(&manifest).unwrap();

        std::fs::write(&manifest, "{\n  \"main_doc\": \"final.tex\"\n}\n").unwrap();
        assert_eq!(read_meta(&project_id).unwrap().main_doc, "draft.tex");
        set_main_doc_unlocked(project_id.clone(), "draft.tex".into()).unwrap();
        assert_eq!(read(), "{\n  \"main_doc\": \"draft.tex\"\n}\n");

        std::fs::write(
            &manifest,
            "{\n  \"main_doc\": \"draft.tex\",\n  \"engine\": \"typst\",\n  \"tex_flavor\": \"xelatex\"\n}\n",
        )
        .unwrap();
        assert_eq!(read_meta(&project_id).unwrap().engine, "xetex");
        super::set_project_engine_unlocked(&project_id, "xetex", None).unwrap();
        assert_eq!(
            read(),
            "{\n  \"main_doc\": \"draft.tex\",\n  \"engine\": \"xetex\"\n}\n"
        );
        assert!(oleafly_core::Workspace::open(&folder)
            .unwrap()
            .manifest()
            .engine()
            .is_ok());

        std::fs::write(
            &manifest,
            "{\n  \"main_doc\": \"final.tex\",\n  \"engine\": \"typst\"\n}\n",
        )
        .unwrap();
        set_main_doc_unlocked(project_id.clone(), "draft.tex".into()).unwrap();
        assert_eq!(
            read(),
            "{\n  \"main_doc\": \"draft.tex\",\n  \"engine\": \"xetex\"\n}\n"
        );

        let settled = "{\n  \"main_doc\": \"draft.tex\"\n}\n";
        std::fs::write(&manifest, settled).unwrap();
        let modified = std::fs::metadata(&manifest).unwrap().modified().unwrap();
        set_main_doc_unlocked(project_id.clone(), "draft.tex".into()).unwrap();
        super::set_project_engine_unlocked(&project_id, "xetex", None).unwrap();
        assert_eq!(read(), settled);
        assert_eq!(
            std::fs::metadata(&manifest).unwrap().modified().unwrap(),
            modified
        );
    }

    fn linked_folder_with(
        fixture: &crate::trust::testing::LinkedFixture,
        name: &str,
        manifest: Option<&str>,
    ) -> (String, std::path::PathBuf) {
        let (project_id, folder) = fixture.link(name);
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        if let Some(manifest) = manifest {
            std::fs::write(folder.join("project.json"), manifest).unwrap();
        }
        (project_id, folder)
    }

    fn spelling_locale(project_id: &str) -> Option<String> {
        read_meta(project_id).unwrap().dictionary_locale
    }

    #[test]
    fn a_chosen_spelling_language_reaches_the_folder_only_through_its_oleafly_manifest() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let explicit = super::MetaWrite::Explicit(super::DICTIONARY_FIELDS);

        let (plain_id, plain) = linked_folder_with(&fixture, "notes", None);
        let untouched = crate::linked_registry::folder_snapshot_for_test(&plain);
        assert!(matches!(
            crate::project_manifest::route_project(&plain_id).unwrap(),
            crate::project_manifest::Route::Sidecar { foreign: false, .. }
        ));
        let meta =
            super::write_dictionary_locale(&plain_id, Some("cs_CZ".into()), explicit).unwrap();
        assert_eq!(meta.dictionary_locale.as_deref(), Some("cs_CZ"));
        assert_eq!(spelling_locale(&plain_id).as_deref(), Some("cs_CZ"));
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&plain),
            untouched
        );

        let (foreign_id, foreign) = linked_folder_with(
            &fixture,
            "workspace",
            Some(crate::project_manifest::NX_PROJECT_JSON),
        );
        let untouched = crate::linked_registry::folder_snapshot_for_test(&foreign);
        assert!(matches!(
            crate::project_manifest::route_project(&foreign_id).unwrap(),
            crate::project_manifest::Route::Sidecar { foreign: true, .. }
        ));
        super::write_dictionary_locale(&foreign_id, Some("cs_CZ".into()), explicit).unwrap();
        assert_eq!(spelling_locale(&foreign_id).as_deref(), Some("cs_CZ"));
        assert_eq!(
            std::fs::read_to_string(foreign.join("project.json")).unwrap(),
            crate::project_manifest::NX_PROJECT_JSON
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&foreign),
            untouched
        );

        let (shared_id, shared) = linked_folder_with(
            &fixture,
            "thesis",
            Some("{\n  \"main_doc\": \"main.tex\",\n  \"dictionary_locale\": \"de-DE\"\n}\n"),
        );
        assert!(matches!(
            crate::project_manifest::route_project(&shared_id).unwrap(),
            crate::project_manifest::Route::Split { .. }
        ));
        let meta =
            super::write_dictionary_locale(&shared_id, Some("cs_CZ".into()), explicit).unwrap();
        assert_eq!(meta.dictionary_locale.as_deref(), Some("cs_CZ"));
        assert_eq!(
            std::fs::read_to_string(shared.join("project.json")).unwrap(),
            "{\n  \"main_doc\": \"main.tex\",\n  \"dictionary_locale\": \"cs_CZ\"\n}\n"
        );
        super::write_dictionary_locale(&shared_id, None, explicit).unwrap();
        assert_eq!(spelling_locale(&shared_id), None);
        assert_eq!(
            std::fs::read_to_string(shared.join("project.json")).unwrap(),
            "{\n  \"main_doc\": \"main.tex\"\n}\n"
        );
    }

    #[test]
    fn writing_settings_live_in_the_shared_folder_manifest_and_validate_their_shape() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let settings = serde_json::json!({"profile": "cvpr", "rules": [{"id": "rule-1", "find": "dataset", "replace": "data set"}]});

        let (plain_id, _plain) = linked_folder_with(&fixture, "notes", None);
        let meta = super::write_writing_settings(&plain_id, Some(settings.clone())).unwrap();
        assert_eq!(meta.extra.get(super::WRITING_KEY), Some(&settings));
        assert_eq!(
            read_meta(&plain_id).unwrap().extra.get(super::WRITING_KEY),
            Some(&settings)
        );

        let (shared_id, shared) = linked_folder_with(
            &fixture,
            "thesis",
            Some("{\n  \"main_doc\": \"main.tex\"\n}\n"),
        );
        assert!(matches!(
            crate::project_manifest::route_project(&shared_id).unwrap(),
            crate::project_manifest::Route::Split { .. }
        ));
        super::write_writing_settings(&shared_id, Some(settings.clone())).unwrap();
        let written: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(shared.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(written.get("writing"), Some(&settings));
        assert_eq!(
            read_meta(&shared_id).unwrap().extra.get(super::WRITING_KEY),
            Some(&settings)
        );
        super::write_writing_settings(&shared_id, None).unwrap();
        assert_eq!(
            std::fs::read_to_string(shared.join("project.json")).unwrap(),
            "{\n  \"main_doc\": \"main.tex\"\n}\n"
        );
        assert_eq!(
            read_meta(&shared_id).unwrap().extra.get(super::WRITING_KEY),
            None
        );

        assert_eq!(super::validate_writing_settings(None).unwrap(), None);
        assert_eq!(
            super::validate_writing_settings(Some(serde_json::Value::Null)).unwrap(),
            None
        );
        assert!(super::validate_writing_settings(Some(serde_json::json!(["x"]))).is_err());
        let huge = serde_json::json!({"ignored": ["x".repeat(super::WRITING_SETTINGS_LIMIT)]});
        assert!(super::validate_writing_settings(Some(huge)).is_err());
    }

    #[test]
    fn a_removed_dictionary_resets_the_language_on_this_device_and_never_in_the_folder() {
        let fixture = crate::trust::testing::LinkedFixture::new();

        let (plain_id, plain) = linked_folder_with(&fixture, "notes", None);
        super::write_dictionary_locale(
            &plain_id,
            Some("cs_CZ".into()),
            super::MetaWrite::Explicit(super::DICTIONARY_FIELDS),
        )
        .unwrap();
        let untouched = crate::linked_registry::folder_snapshot_for_test(&plain);
        let meta =
            super::write_dictionary_locale(&plain_id, None, super::MetaWrite::Device).unwrap();
        assert_eq!(meta.dictionary_locale, None);
        assert_eq!(spelling_locale(&plain_id), None);
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&plain),
            untouched
        );

        let manifest = "{\n  \"main_doc\": \"main.tex\",\n  \"dictionary_locale\": \"cs_CZ\"\n}\n";
        let (shared_id, shared) = linked_folder_with(&fixture, "thesis", Some(manifest));
        assert!(matches!(
            crate::project_manifest::route_project(&shared_id).unwrap(),
            crate::project_manifest::Route::Split { .. }
        ));
        let untouched = crate::linked_registry::folder_snapshot_for_test(&shared);
        let meta =
            super::write_dictionary_locale(&shared_id, None, super::MetaWrite::Device).unwrap();
        assert_eq!(meta.dictionary_locale.as_deref(), Some("cs_CZ"));
        assert_eq!(spelling_locale(&shared_id).as_deref(), Some("cs_CZ"));
        assert_eq!(
            std::fs::read_to_string(shared.join("project.json")).unwrap(),
            manifest
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&shared),
            untouched
        );
    }

    #[test]
    fn a_foreign_project_json_in_a_linked_folder_is_never_adopted_or_rewritten() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("workspace");
        std::fs::write(
            folder.join("project.json"),
            crate::project_manifest::NX_PROJECT_JSON,
        )
        .unwrap();
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(folder.join("paper.tex"), "\\documentclass{article}").unwrap();
        let before = crate::linked_registry::folder_snapshot_for_test(&folder);

        assert_eq!(read_meta(&project_id).unwrap().name, "Workspace");
        set_main_doc_unlocked(project_id.clone(), "paper.tex".into()).unwrap();
        super::rename_project_blocking(project_id.clone(), "Renamed".into()).unwrap();
        super::set_project_engine_unlocked(&project_id, "xetex", None).unwrap();
        tauri::async_runtime::block_on(super::set_project_color(
            project_id.clone(),
            "#224466".into(),
        ))
        .unwrap();
        super::record_pdf_export(project_id.clone(), "/exports/paper.pdf".into()).unwrap();
        let previous = read_meta(&project_id).unwrap();
        super::reconcile_external_worktree_meta(&project_id, &previous).unwrap();

        let meta = read_meta(&project_id).unwrap();
        assert_eq!(
            (
                meta.name.as_str(),
                meta.main_doc.as_str(),
                meta.color.as_str(),
                super::project_export_history(&project_id, &meta.exports).len()
            ),
            ("Renamed", "paper.tex", "#224466", 1)
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            before
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            crate::project_manifest::NX_PROJECT_JSON
        );
    }

    #[test]
    fn renaming_a_folder_project_sets_a_name_for_this_device_and_leaves_the_folder_alone() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        oleafly_core::Workspace::init(
            &folder,
            oleafly_core::InitOptions {
                name: Some("Thesis".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let (plain_id, plain) = fixture.link("notes");
        std::fs::write(plain.join("notes.md"), "# Notes").unwrap();
        let manifest = std::fs::read_to_string(folder.join("project.json")).unwrap();
        let before = crate::linked_registry::folder_snapshot_for_test(&folder);
        let plain_before = crate::linked_registry::folder_snapshot_for_test(&plain);

        let renamed =
            super::rename_project_blocking(project_id.clone(), "  My thesis  ".into()).unwrap();
        super::rename_project_blocking(plain_id.clone(), "Reading notes".into()).unwrap();

        assert_eq!(renamed.name, "My thesis");
        assert_eq!(read_meta(&project_id).unwrap().name, "My thesis");
        assert_eq!(read_meta(&plain_id).unwrap().name, "Reading notes");
        assert_eq!(
            crate::linked_registry::get(&project_id)
                .unwrap()
                .unwrap()
                .display_name
                .as_deref(),
            Some("My thesis")
        );
        let listed = super::list_projects_blocking().unwrap();
        let name_of = |id: &str| {
            listed
                .iter()
                .find(|project| project.id == id)
                .unwrap()
                .name
                .clone()
        };
        assert_eq!(name_of(&project_id), "My thesis");
        assert_eq!(name_of(&plain_id), "Reading notes");
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            manifest
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            before
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&plain),
            plain_before
        );
        assert!(
            super::rename_project_blocking(project_id.clone(), "   ".into())
                .err()
                .unwrap()
                .contains("project.name_empty")
        );
        assert_eq!(read_meta(&project_id).unwrap().name, "My thesis");
    }

    #[test]
    fn explicit_changes_to_shared_settings_rewrite_only_those_values_in_the_folder_manifest() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        oleafly_core::Workspace::init(
            &folder,
            oleafly_core::InitOptions {
                name: Some("Thesis".into()),
                ..Default::default()
            },
        )
        .unwrap();
        std::fs::write(folder.join("paper.tex"), "\\documentclass{article}").unwrap();
        let original = std::fs::read_to_string(folder.join("project.json")).unwrap();

        set_main_doc_unlocked(project_id.clone(), "paper.tex".into()).unwrap();
        let after = std::fs::read_to_string(folder.join("project.json")).unwrap();
        assert_eq!(
            after,
            original.replace("\"main_doc\": \"main.tex\"", "\"main_doc\": \"paper.tex\"")
        );
        super::rename_project_blocking(project_id.clone(), "Thesis draft".into()).unwrap();
        let renamed = std::fs::read_to_string(folder.join("project.json")).unwrap();
        assert_eq!(renamed, after);

        let modified = std::fs::metadata(folder.join("project.json"))
            .unwrap()
            .modified()
            .unwrap();
        set_main_doc_unlocked(project_id.clone(), "paper.tex".into()).unwrap();
        super::rename_project_blocking(project_id.clone(), "Thesis draft".into()).unwrap();
        tauri::async_runtime::block_on(super::set_project_color(
            project_id.clone(),
            "#224466".into(),
        ))
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            renamed
        );
        assert_eq!(
            std::fs::metadata(folder.join("project.json"))
                .unwrap()
                .modified()
                .unwrap(),
            modified
        );
        let mut names: Vec<String> = std::fs::read_dir(&folder)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["main.tex", "paper.tex", "project.json"]);
        assert_eq!(
            oleafly_core::Workspace::open(&folder)
                .unwrap()
                .manifest()
                .main_doc,
            "paper.tex"
        );
    }

    fn write_nested_paper(folder: &Path) {
        std::fs::create_dir_all(folder.join("paper/sections")).unwrap();
        std::fs::write(
            folder.join("paper/main.tex"),
            "\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(folder.join("paper/sections/intro.tex"), "Intro.").unwrap();
    }

    #[test]
    fn choosing_a_main_document_compiles_in_its_folder() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("repo");
        write_nested_paper(&folder);
        std::fs::write(
            folder.join("top.tex"),
            "\\documentclass{article}\n\\begin{document}\nTop.\n\\end{document}\n",
        )
        .unwrap();
        oleafly_core::Workspace::init(
            &folder,
            oleafly_core::InitOptions {
                main_document: Some("paper/main.tex".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let manifest = || -> serde_json::Value {
            serde_json::from_str(&std::fs::read_to_string(folder.join("project.json")).unwrap())
                .unwrap()
        };
        let declared = || {
            let value = manifest();
            (
                value["main_doc"].as_str().map(str::to_owned),
                value
                    .get("compile_dir")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_owned),
            )
        };
        let cli_opens = || {
            oleafly_core::Workspace::open(&folder)
                .map(|workspace| workspace.compile_directory())
                .map_err(|error| error.to_string())
        };
        assert_eq!(declared(), (Some("paper/main.tex".into()), None));
        assert_eq!(cli_opens(), Ok(folder.join("paper")));

        super::rename_file_blocking(
            project_id.clone(),
            "paper".into(),
            "thesis".into(),
            None,
            None,
        )
        .unwrap();
        assert_eq!(declared(), (Some("thesis/main.tex".into()), None));
        assert_eq!(cli_opens(), Ok(folder.join("thesis")));

        set_main_doc_unlocked(project_id.clone(), "top.tex".into()).unwrap();
        assert_eq!(declared(), (Some("top.tex".into()), None));
        assert_eq!(cli_opens(), Ok(folder.clone()));

        set_main_doc_unlocked(project_id.clone(), "thesis/main.tex".into()).unwrap();
        assert_eq!(declared(), (Some("thesis/main.tex".into()), None));
        assert_eq!(cli_opens(), Ok(folder.join("thesis")));

        std::fs::create_dir(folder.join("thesis/v2")).unwrap();
        std::fs::copy(
            folder.join("thesis/main.tex"),
            folder.join("thesis/v2/main.tex"),
        )
        .unwrap();
        let choose = |compile_dir: &str| {
            let mut value = manifest();
            value["compile_dir"] = compile_dir.into();
            std::fs::write(folder.join("project.json"), value.to_string()).unwrap();
        };
        choose("thesis");
        set_main_doc_unlocked(project_id.clone(), "thesis/v2/main.tex".into()).unwrap();
        assert_eq!(declared(), (Some("thesis/v2/main.tex".into()), None));
        assert_eq!(cli_opens(), Ok(folder.join("thesis/v2")));

        choose("thesis");
        super::rename_file_blocking(
            project_id.clone(),
            "thesis".into(),
            "book".into(),
            None,
            None,
        )
        .unwrap();
        assert_eq!(
            declared(),
            (Some("book/v2/main.tex".into()), Some("book".into()))
        );
        assert_eq!(cli_opens(), Ok(folder.join("book")));
        set_main_doc_unlocked(project_id.clone(), "book/main.tex".into()).unwrap();
        assert_eq!(cli_opens(), Ok(folder.join("book")));
        assert_eq!(declared(), (Some("book/main.tex".into()), None));
    }

    #[test]
    fn saving_project_settings_leaves_out_the_automatic_compile_dir() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("repo");
        write_nested_paper(&folder);
        set_main_doc_unlocked(project_id.clone(), "paper/main.tex".into()).unwrap();
        super::save_project_settings_to_folder_blocking(&project_id).unwrap();
        let saved: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(folder.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(saved["main_doc"], "paper/main.tex");
        assert!(saved.get("compile_dir").is_none());
        assert_eq!(
            oleafly_core::Workspace::open(&folder)
                .unwrap()
                .compile_directory(),
            folder.join("paper")
        );
    }

    #[test]
    fn a_library_main_document_change_drops_an_imported_compile_dir() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("library-compile-dir");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let source = data.join("repository");
        write_nested_paper(&source);
        std::fs::write(
            source.join("top.tex"),
            "\\documentclass{article}\n\\begin{document}\nTop.\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            source.join("project.json"),
            r#"{"name":"Repository","main_doc":"paper/main.tex","engine":"latexmk","compile_dir":"paper"}"#,
        )
        .unwrap();
        let project_id =
            super::import_overleaf_project_blocking(None, &source.to_string_lossy()).unwrap();
        let project = crate::paths::project_dir(&project_id)
            .unwrap()
            .canonicalize()
            .unwrap();
        let declared = || {
            let value: serde_json::Value = serde_json::from_str(
                &std::fs::read_to_string(project.join("project.json")).unwrap(),
            )
            .unwrap();
            (
                value["main_doc"].as_str().map(str::to_owned),
                value
                    .get("compile_dir")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_owned),
            )
        };
        let cli_opens = || {
            oleafly_core::Workspace::open(&project)
                .map(|workspace| workspace.compile_directory())
                .map_err(|error| error.to_string())
        };
        let outcome = (|| {
            let mut steps = vec![(declared(), cli_opens())];
            super::rename_file_blocking(
                project_id.clone(),
                "paper".into(),
                "thesis".into(),
                None,
                None,
            )?;
            steps.push((declared(), cli_opens()));
            set_main_doc_unlocked(project_id.clone(), "top.tex".into())?;
            steps.push((declared(), cli_opens()));
            set_main_doc_unlocked(project_id.clone(), "thesis/main.tex".into())?;
            steps.push((declared(), cli_opens()));
            Ok::<_, String>(steps)
        })();
        std::env::remove_var("OLEAFLY_DATA_DIR");
        let steps = outcome.unwrap();
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(
            steps,
            [
                (
                    (Some("paper/main.tex".into()), Some("paper".into())),
                    Ok(project.join("paper"))
                ),
                (
                    (Some("thesis/main.tex".into()), None),
                    Ok(project.join("thesis"))
                ),
                ((Some("top.tex".into()), None), Ok(project.clone())),
                (
                    (Some("thesis/main.tex".into()), None),
                    Ok(project.join("thesis"))
                ),
            ]
        );
    }

    #[test]
    fn a_trusted_engine_change_writes_the_folder_manifest_and_clearing_the_flavor_removes_it() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        oleafly_core::Workspace::init(&folder, oleafly_core::InitOptions::default()).unwrap();
        let manifest = || -> serde_json::Value {
            serde_json::from_str(&std::fs::read_to_string(folder.join("project.json")).unwrap())
                .unwrap()
        };
        assert!(
            super::set_project_engine_unlocked(&project_id, "latexmk", Some("xelatex")).is_err()
        );
        assert_eq!(manifest()["engine"], "xetex");
        fixture.trust(&project_id, crate::trust::TrustScope::Folder);
        super::set_project_engine_unlocked(&project_id, "latexmk", Some("xelatex")).unwrap();
        assert_eq!(
            (
                manifest()["engine"].as_str(),
                manifest()["tex_flavor"].as_str()
            ),
            (Some("latexmk"), Some("xelatex"))
        );
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        assert!(manifest().get("tex_flavor").is_none());
        assert_eq!(read_meta(&project_id).unwrap().tex_flavor, None);
        assert!(oleafly_core::Workspace::open(&folder).is_ok());
    }

    #[test]
    fn the_folder_manifest_wins_after_a_teammate_edit_and_reconcile_never_writes_it() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        oleafly_core::Workspace::init(
            &folder,
            oleafly_core::InitOptions {
                name: Some("Thesis".into()),
                ..Default::default()
            },
        )
        .unwrap();
        std::fs::write(folder.join("paper.tex"), "\\documentclass{article}").unwrap();
        tauri::async_runtime::block_on(super::set_project_color(
            project_id.clone(),
            "#224466".into(),
        ))
        .unwrap();
        let pulled = std::fs::read_to_string(folder.join("project.json"))
            .unwrap()
            .replace("\"main_doc\": \"main.tex\"", "\"main_doc\": \"paper.tex\"");
        std::fs::write(folder.join("project.json"), &pulled).unwrap();

        assert_eq!(read_meta(&project_id).unwrap().main_doc, "paper.tex");
        assert_eq!(
            super::linked_listing_meta(&project_id).unwrap().main_doc,
            "main.tex"
        );
        assert!(super::refresh_linked_mirror(&project_id).unwrap());
        assert_eq!(
            super::linked_listing_meta(&project_id).unwrap().main_doc,
            "paper.tex"
        );
        assert_eq!(read_meta(&project_id).unwrap().color, "#224466");

        let previous = read_meta(&project_id).unwrap();
        std::fs::remove_file(folder.join("paper.tex")).unwrap();
        let reconciled = super::reconcile_external_worktree_meta(&project_id, &previous).unwrap();
        assert_eq!(reconciled.main_doc, "main.tex");
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            pulled
        );
        assert_eq!(read_meta(&project_id).unwrap().main_doc, "main.tex");
    }

    #[test]
    fn moving_the_main_document_of_a_linked_folder_updates_its_own_manifest() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        oleafly_core::Workspace::init(&folder, oleafly_core::InitOptions::default()).unwrap();
        let location = crate::project_location::locate(&project_id).unwrap();
        let meta = read_meta(&project_id).unwrap();
        super::rename_path_and_update_meta(
            &location,
            &folder.join("main.tex"),
            &folder.join("thesis.tex"),
            "thesis.tex",
            FileConflictStrategy::Error,
            meta,
        )
        .unwrap();
        assert_eq!(
            oleafly_core::Workspace::open(&folder)
                .unwrap()
                .manifest()
                .main_doc,
            "thesis.tex"
        );
        assert_eq!(read_meta(&project_id).unwrap().main_doc, "thesis.tex");
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn saving_the_bytes_already_on_disk_leaves_an_opened_folder_untouched() {
        use std::os::unix::fs::MetadataExt as _;
        let fixture = crate::trust::testing::LinkedFixture::new();
        let unlinked = fixture.folders.path().join("untouched");
        std::fs::create_dir_all(&unlinked).unwrap();
        let original = "\\documentclass{article}\n\\begin{document}\nSame.\n\\end{document}\n";
        std::fs::write(unlinked.join("main.tex"), original).unwrap();
        let past = std::time::SystemTime::now() - std::time::Duration::from_secs(3_600);
        std::fs::File::options()
            .write(true)
            .open(unlinked.join("main.tex"))
            .unwrap()
            .set_modified(past)
            .unwrap();
        std::fs::File::open(&unlinked)
            .unwrap()
            .set_modified(past)
            .unwrap();
        let (project_id, folder) = fixture.link("untouched");
        let main = folder.join("main.tex");
        let file_before = std::fs::metadata(&main).unwrap();
        let folder_before = std::fs::metadata(&folder).unwrap();
        let generation_before = super::project_mutation_generation(project_id.clone()).unwrap();
        let loaded = crate::project_sources::source_hash(original.as_bytes());

        let mut generations = Vec::new();
        for expected_hash in [Some(loaded.clone()), None] {
            let result = super::write_project_file(
                project_id.clone(),
                "main.tex".into(),
                original.into(),
                None,
                expected_hash,
            )
            .await
            .unwrap();
            generations.push(result.generation);
        }
        let file_after = std::fs::metadata(&main).unwrap();
        assert_eq!(
            file_after.modified().unwrap(),
            file_before.modified().unwrap()
        );
        assert_eq!(file_after.ino(), file_before.ino());
        assert_eq!(
            std::fs::metadata(&folder).unwrap().modified().unwrap(),
            folder_before.modified().unwrap()
        );
        let names: Vec<_> = std::fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["main.tex"]);
        assert_eq!(generations, [generation_before, generation_before]);

        let stale = crate::project_sources::source_hash(b"loaded before an outside edit\n");
        let error = super::write_project_file(
            project_id.clone(),
            "main.tex".into(),
            original.into(),
            None,
            Some(stale),
        )
        .await
        .unwrap_err();
        assert!(error.starts_with(super::DISK_CONFLICT), "{error}");

        let changed = super::write_project_file(
            project_id.clone(),
            "main.tex".into(),
            "changed\n".into(),
            None,
            Some(loaded),
        )
        .await
        .unwrap();
        assert!(changed.generation > generation_before);
        assert_eq!(std::fs::read_to_string(&main).unwrap(), "changed\n");
        assert_ne!(
            std::fs::metadata(&main).unwrap().modified().unwrap(),
            file_before.modified().unwrap()
        );
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_linked_folders_own_project_json_is_editable_but_an_oleafly_manifest_is_not() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (foreign_id, foreign) = fixture.link("workspace");
        std::fs::write(foreign.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(
            foreign.join("project.json"),
            crate::project_manifest::NX_PROJECT_JSON,
        )
        .unwrap();
        super::write_project_file(
            foreign_id.clone(),
            "project.json".into(),
            "{\"name\":\"web\"}\n".into(),
            None,
            None,
        )
        .await
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(foreign.join("project.json")).unwrap(),
            "{\"name\":\"web\"}\n"
        );
        super::rename_file_blocking(
            foreign_id.clone(),
            "project.json".into(),
            "project.nx.json".into(),
            None,
            None,
        )
        .unwrap();
        super::create_file(foreign_id.clone(), "project.json".into(), false, None, None).unwrap();
        super::delete_file(foreign_id.clone(), "project.json".into(), None, None).unwrap();
        assert!(!foreign.join("project.json").exists());

        let (managed_id, managed) = fixture.link("thesis");
        oleafly_core::Workspace::init(&managed, oleafly_core::InitOptions::default()).unwrap();
        let error = super::write_project_file(
            managed_id.clone(),
            "project.json".into(),
            "{}".into(),
            None,
            None,
        )
        .await
        .unwrap_err();
        assert!(error.contains("managed by Oleafly"), "{error}");
        assert!(
            super::delete_file(managed_id.clone(), "PROJECT.JSON".into(), None, None)
                .unwrap_err()
                .contains("managed by Oleafly")
        );
        assert!(super::write_project_file(
            managed_id,
            ".git/config".into(),
            "x".into(),
            None,
            None
        )
        .await
        .unwrap_err()
        .contains("managed internally"));
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_manifest_saved_or_imported_into_a_linked_folder_publishes_the_settings_it_declares()
    {
        use tauri::{Listener as _, Manager as _};
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(folder.join("paper.tex"), "\\documentclass{article}").unwrap();
        let app = tauri::test::mock_builder()
            .manage(crate::state::AppState::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let published = Arc::new(std::sync::Mutex::new(Vec::<serde_json::Value>::new()));
        let sink = Arc::clone(&published);
        app.listen("project-state-changed", move |event| {
            sink.lock()
                .unwrap()
                .push(serde_json::from_str(event.payload()).unwrap());
        });
        let write = |path: &str, content: &str| {
            super::write_file(
                app.handle().clone(),
                app.state(),
                project_id.clone(),
                path.into(),
                content.into(),
                None,
                None,
            )
        };
        let summary = |event: &serde_json::Value| {
            (
                event["projectId"].as_str().map(str::to_owned),
                event["project"]["name"].as_str().map(str::to_owned),
                event["project"]["main_doc"].as_str().map(str::to_owned),
                event["engine"]["id"].as_str().map(str::to_owned),
                event["filesChanged"].as_bool(),
                event["mutationGeneration"].as_u64(),
            )
        };

        write("project.json", "{\"main_doc\": \"paper\"}")
            .await
            .unwrap();
        write("notes/project.json", "{\"main_doc\": \"paper.tex\"}")
            .await
            .unwrap();
        assert!(published.lock().unwrap().is_empty());
        let saved = write(
            "project.json",
            "{\"name\": \"Thesis\", \"main_doc\": \"paper.tex\"}",
        )
        .await
        .unwrap();
        assert_eq!(
            published
                .lock()
                .unwrap()
                .iter()
                .map(summary)
                .collect::<Vec<_>>(),
            [(
                Some(project_id.clone()),
                Some("Thesis".to_owned()),
                Some("paper.tex".to_owned()),
                Some("latex".to_owned()),
                Some(false),
                Some(saved.generation)
            )]
        );

        let (imported_id, imported) = fixture.link("imported");
        std::fs::write(imported.join("paper.tex"), "\\documentclass{article}").unwrap();
        let sources = test_dir("import-folder-manifest");
        std::fs::write(
            sources.join("project.json"),
            "{\"name\": \"Imported\", \"main_doc\": \"paper.tex\"}",
        )
        .unwrap();
        crate::path_grants::grant(
            crate::path_grants::Access::Open,
            &sources.join("project.json"),
        );
        let result = super::import_paths_into_project(
            app.handle().clone(),
            app.state(),
            imported_id.clone(),
            String::new(),
            vec![sources.join("project.json").to_string_lossy().into_owned()],
            None,
        )
        .await
        .unwrap();
        assert_eq!(result.paths, ["project.json"]);
        assert_eq!(
            published
                .lock()
                .unwrap()
                .iter()
                .skip(1)
                .map(summary)
                .collect::<Vec<_>>(),
            [(
                Some(imported_id),
                Some("Imported".to_owned()),
                Some("paper.tex".to_owned()),
                Some("latex".to_owned()),
                Some(false),
                Some(result.generation)
            )]
        );
        std::fs::remove_dir_all(sources).unwrap();
    }

    #[test]
    fn importing_a_project_json_follows_whose_file_it_would_be() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (plain_id, plain) = fixture.link("plain");
        let (managed_id, managed) = fixture.link("managed");
        oleafly_core::Workspace::init(&managed, oleafly_core::InitOptions::default()).unwrap();
        let sources = test_dir("import-project-json");
        std::fs::write(
            sources.join("project.json"),
            crate::project_manifest::NX_PROJECT_JSON,
        )
        .unwrap();

        let plain_location = crate::project_location::locate(&plain_id).unwrap();
        assert_eq!(
            import_paths_transactional(&plain_location, &plain, &[sources.join("project.json")])
                .unwrap(),
            ["project.json"]
        );
        assert_eq!(
            crate::project_manifest::route_project(&plain_id)
                .unwrap()
                .home(),
            crate::project_manifest::ManifestHome::DeviceForeign
        );
        let managed_location = crate::project_location::locate(&managed_id).unwrap();
        let before = std::fs::read(managed.join("project.json")).unwrap();
        assert_eq!(
            import_paths_transactional(
                &managed_location,
                &managed,
                &[sources.join("project.json")]
            )
            .unwrap(),
            ["project (2).json"]
        );
        assert_eq!(std::fs::read(managed.join("project.json")).unwrap(), before);
        std::fs::remove_dir_all(sources).unwrap();
    }

    #[test]
    fn saving_project_settings_writes_a_manifest_only_when_the_name_is_free() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        assert!(super::save_project_settings_to_folder_blocking(&project_id)
            .map(|_| ())
            .unwrap_err()
            .contains("project.settings_need_main"));
        std::fs::write(folder.join("thesis.tex"), "\\documentclass{book}").unwrap();
        set_main_doc_unlocked(project_id.clone(), "thesis.tex".into()).unwrap();
        tauri::async_runtime::block_on(super::set_project_color(
            project_id.clone(),
            "#224466".into(),
        ))
        .unwrap();
        let mut expected: Vec<String> = crate::linked_registry::folder_snapshot_for_test(&folder)
            .into_iter()
            .map(|(path, ..)| path)
            .collect();
        expected.push("project.json".into());
        expected.sort();

        let (meta, _) = super::save_project_settings_to_folder_blocking(&project_id).unwrap();
        assert_eq!(meta.main_doc, "thesis.tex");
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            "{\n  \"name\": \"Thesis\",\n  \"main_doc\": \"thesis.tex\",\n  \"engine\": \"xetex\"\n}\n"
        );
        let after: Vec<String> = crate::linked_registry::folder_snapshot_for_test(&folder)
            .into_iter()
            .map(|(path, ..)| path)
            .collect();
        assert_eq!(after, expected);
        assert_eq!(
            tauri::async_runtime::block_on(super::project_manifest_home(project_id.clone()))
                .unwrap(),
            crate::project_manifest::ManifestHome::Folder
        );
        assert_eq!(
            oleafly_core::Workspace::open(&folder)
                .unwrap()
                .manifest()
                .main_doc,
            "thesis.tex"
        );
        assert_eq!(read_meta(&project_id).unwrap().color, "#224466");

        let saved = std::fs::read(folder.join("project.json")).unwrap();
        assert!(super::save_project_settings_to_folder_blocking(&project_id)
            .map(|_| ())
            .unwrap_err()
            .contains("project.settings_file_exists"));
        assert_eq!(std::fs::read(folder.join("project.json")).unwrap(), saved);

        let (foreign_id, foreign) = fixture.link("workspace");
        std::fs::write(foreign.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(
            foreign.join("project.json"),
            crate::project_manifest::NX_PROJECT_JSON,
        )
        .unwrap();
        assert!(super::save_project_settings_to_folder_blocking(&foreign_id)
            .map(|_| ())
            .unwrap_err()
            .contains("project.settings_file_exists"));
        assert_eq!(
            std::fs::read_to_string(foreign.join("project.json")).unwrap(),
            crate::project_manifest::NX_PROJECT_JSON
        );
    }

    fn linked_fixture(folders: &Path) -> (String, std::path::PathBuf) {
        let folder = folders.join("thesis");
        std::fs::create_dir_all(folder.join("figures")).unwrap();
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(folder.join("notes.tex"), "notes").unwrap();
        std::fs::write(folder.join("figures/plot.png"), "png").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        (record.id, folder.canonicalize().unwrap())
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn saving_in_a_linked_folder_keeps_hard_links_and_leaves_nothing_behind() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        std::fs::hard_link(folder.join("notes.tex"), folder.join("notes-alias.tex")).unwrap();
        let before = crate::linked_registry::folder_snapshot_for_test(&folder)
            .into_iter()
            .map(|(path, _, _)| path)
            .collect::<Vec<_>>();

        let written =
            super::write_project_file(id, "notes.tex".into(), "revised".into(), None, None).await;
        std::env::remove_var("OLEAFLY_DATA_DIR");

        written.unwrap();
        assert_eq!(
            std::fs::read_to_string(folder.join("notes-alias.tex")).unwrap(),
            "revised"
        );
        assert!(
            same_file::is_same_file(folder.join("notes.tex"), folder.join("notes-alias.tex"))
                .unwrap()
        );
        let after = crate::linked_registry::folder_snapshot_for_test(&folder)
            .into_iter()
            .map(|(path, _, _)| path)
            .collect::<Vec<_>>();
        assert_eq!(after, before);
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn an_oleafly_save_is_not_reported_back_but_an_outside_edit_is() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let stamp = |seconds: i64| {
            let when = std::time::SystemTime::now();
            let when = if seconds < 0 {
                when - std::time::Duration::from_secs(seconds.unsigned_abs())
            } else {
                when + std::time::Duration::from_secs(seconds.unsigned_abs())
            };
            std::fs::File::options()
                .write(true)
                .open(folder.join("notes.tex"))
                .unwrap()
                .set_modified(when)
                .unwrap();
        };
        stamp(-60);
        let (sender, receiver) = std::sync::mpsc::channel();
        let sender = std::sync::Mutex::new(sender);
        let sink: crate::folder_watch::ChangeSink = std::sync::Arc::new(move |change| {
            let _ = sender
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .send(change);
        });
        let watched = crate::folder_watch::watch_project(
            &id,
            sink,
            Some(crate::folder_watch::WatchMode::Poll(
                std::time::Duration::from_millis(50),
            )),
        );
        std::thread::sleep(std::time::Duration::from_millis(200));

        let saved = super::write_project_file(
            id.clone(),
            "notes.tex".into(),
            "saved by Oleafly".into(),
            None,
            None,
        )
        .await;
        let echo = receiver.recv_timeout(std::time::Duration::from_millis(1_200));
        std::fs::write(folder.join("notes.tex"), "edited in another editor").unwrap();
        stamp(60);
        let outside = receiver.recv_timeout(std::time::Duration::from_secs(10));
        crate::folder_watch::stop_all();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(watched.unwrap().is_some());
        saved.unwrap();
        assert!(echo.is_err(), "{echo:?}");
        let outside = outside.expect("an outside edit is reported");
        assert_eq!(outside.paths, ["notes.tex"]);
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn an_outbound_bibliography_link_can_be_read_but_never_written() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        let zotero = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let library = zotero.path().join("My Library.bib");
        std::fs::write(&library, "@misc{zotero}").unwrap();
        std::os::unix::fs::symlink(&library, folder.join("refs.bib")).unwrap();
        let project_id = mutation_project_id("library-link");
        let project = crate::paths::create_project_dir(&project_id).unwrap();
        std::os::unix::fs::symlink(&library, project.join("refs.bib")).unwrap();

        let read = super::read_file(id.clone(), "refs.bib".into(), None).await;
        let sources = crate::project_sources::read_project_sources_sync(
            &id,
            crate::project_sources::ProjectSourcesRequest {
                paths: vec!["refs.bib".into()],
                known: Vec::new(),
            },
            crate::project_sources::SourceLimits::DEFAULT,
        );
        let write =
            super::write_project_file(id.clone(), "refs.bib".into(), "@misc{x}".into(), None, None)
                .await;
        let delete = super::delete_file(id.clone(), "refs.bib".into(), None, None);
        let tree = super::list_file_tree(id).await;
        let library_read = super::read_file(project_id, "refs.bib".into(), None).await;
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(read.unwrap(), "@misc{zotero}");
        let sources = sources.unwrap();
        assert_eq!(sources.files.len(), 1, "{:?}", sources.unreadable);
        assert_eq!(sources.files[0].text, "@misc{zotero}");
        assert!(write.is_err());
        assert!(delete.is_err());
        assert_eq!(std::fs::read_to_string(&library).unwrap(), "@misc{zotero}");
        assert!(folder.join("refs.bib").is_symlink());
        let tree = tree.unwrap();
        let link = tree
            .entries
            .iter()
            .find(|entry| entry.path == "refs.bib")
            .unwrap();
        assert!(link.read_only);
        assert!(library_read.is_err());
    }

    #[test]
    fn deleting_inside_a_linked_folder_moves_the_item_to_the_trash() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());

        let file = super::delete_file(id.clone(), "notes.tex".into(), None, None);
        let directory = super::delete_file(id, "figures".into(), None, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        file.unwrap();
        directory.unwrap();
        assert!(!folder.join("notes.tex").exists());
        assert!(!folder.join("figures").exists());
        assert!(crate::os_trash::test_support::trashed(
            &folder.join("notes.tex")
        ));
        assert!(crate::os_trash::test_support::trashed(
            &folder.join("figures")
        ));
        assert!(folder.join("main.tex").is_file());
    }

    #[test]
    fn deleting_in_a_linked_shared_project_moves_the_file_to_recently_deleted_for_everyone() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let rig = crate::collab::live::write::rig::LiveRig::start(
            &id,
            &folder,
            &[
                ("main.tex", "\\documentclass{article}"),
                ("notes.tex", "notes"),
            ],
        );
        let live = rig.go_live();

        let deleted = super::delete_file(id, "notes.tex".into(), None, None);
        drop(live);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        deleted.unwrap();
        assert!(!folder.join("notes.tex").exists());
        assert!(crate::os_trash::test_support::trashed(
            &folder.join("notes.tex")
        ));
        assert_eq!(rig.paths(), vec!["main.tex".to_owned()]);
        assert_eq!(rig.trashed(), vec!["notes.tex".to_owned()]);
    }

    #[test]
    fn a_linked_folder_without_a_trash_deletes_for_good_only_when_asked() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        crate::os_trash::test_support::refuse(&folder.join("notes.tex"));

        let refused = super::delete_file(id.clone(), "notes.tex".into(), None, None);
        let kept = folder.join("notes.tex").is_file();
        let permanent = super::delete_file(id, "notes.tex".into(), None, Some(true));
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let error = refused.unwrap_err();
        assert!(
            error.contains("\"code\":\"project.trash_unavailable\""),
            "{error}"
        );
        assert!(error.contains("\"path\":\"notes.tex\""), "{error}");
        assert!(kept);
        permanent.unwrap();
        assert!(!folder.join("notes.tex").exists());
        assert!(!crate::os_trash::test_support::trashed(
            &folder.join("notes.tex")
        ));
    }

    #[test]
    fn a_file_open_in_another_program_is_never_offered_for_deleting_for_good() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        crate::os_trash::test_support::hold_open(&folder.join("notes.tex"));

        let refused = super::delete_file(id, "notes.tex".into(), None, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let error = refused.unwrap_err();
        assert!(
            error.contains("\"code\":\"project.trash_in_use\""),
            "{error}"
        );
        assert!(!error.contains("project.trash_unavailable"), "{error}");
        assert!(error.contains("\"path\":\"notes.tex\""), "{error}");
        assert!(folder.join("notes.tex").is_file());
    }

    #[test]
    fn deleting_in_a_library_project_skips_the_trash_by_default() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let project_id = mutation_project_id("library-delete");
        let project = crate::paths::create_project_dir(&project_id).unwrap();
        std::fs::write(project.join("main.tex"), "x").unwrap();
        std::fs::write(project.join("notes.tex"), "notes").unwrap();

        let deleted = super::delete_file(project_id, "notes.tex".into(), None, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        deleted.unwrap();
        assert!(!project.join("notes.tex").exists());
        assert!(!crate::os_trash::test_support::trashed(
            &project.join("notes.tex")
        ));
    }

    #[test]
    fn a_library_project_file_goes_to_the_trash_when_the_caller_asks() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let project_id = mutation_project_id("library-trash");
        let project = crate::paths::create_project_dir(&project_id).unwrap();
        std::fs::write(project.join("main.tex"), "x").unwrap();
        std::fs::write(project.join("note (Laptop).md"), "theirs").unwrap();
        std::fs::write(project.join("old.md"), "old").unwrap();

        let trashed = super::delete_file(
            project_id.clone(),
            "note (Laptop).md".into(),
            None,
            Some(false),
        );
        crate::os_trash::test_support::refuse(&project.join("old.md"));
        let refused = super::delete_file(project_id, "old.md".into(), None, Some(false));
        std::env::remove_var("OLEAFLY_DATA_DIR");

        trashed.unwrap();
        assert!(!project.join("note (Laptop).md").exists());
        assert!(crate::os_trash::test_support::trashed(
            &project.join("note (Laptop).md")
        ));
        let error = refused.unwrap_err();
        assert!(
            error.contains("\"code\":\"project.trash_unavailable\""),
            "{error}"
        );
        assert!(project.join("old.md").is_file());
    }

    #[test]
    fn a_new_linked_folder_error_has_an_english_message() {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../src/i18n/locales/en/errors.json")).unwrap();
        for code in [
            "trash_unavailable",
            "linked_replace_folder",
            "folder_read_only",
        ] {
            assert!(catalog["project"][code].is_string(), "{code}");
        }
    }

    fn read_only_name(error: &str) -> String {
        assert!(!error.contains("os error"), "{error}");
        let json = error
            .strip_prefix(crate::app_error::PREFIX)
            .unwrap_or_else(|| panic!("not a coded error: {error}"));
        let value: serde_json::Value = serde_json::from_str(json).unwrap();
        assert_eq!(value["code"], crate::folder_write::READ_ONLY, "{error}");
        assert!(value["detail"].is_null(), "{error}");
        value["params"]["name"].as_str().unwrap().to_string()
    }

    #[cfg(unix)]
    fn lock_folder(folder: &Path) -> Option<LockedFolder> {
        use std::os::unix::fs::PermissionsExt as _;
        std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o555)).unwrap();
        let guard = LockedFolder(folder.to_path_buf());
        let probe = folder.join(".oleafly-write-probe");
        if std::fs::File::create(&probe).is_ok() {
            let _ = std::fs::remove_file(&probe);
            eprintln!("skipping: this user can write into a folder with mode 555");
            return None;
        }
        Some(guard)
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn saves_into_a_read_only_linked_folder_name_the_file_without_os_text() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let Some(_locked) = lock_folder(&folder) else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        };

        let saved =
            super::write_project_file(id.clone(), "notes.tex".into(), "revised".into(), None, None)
                .await;
        let picture = super::admit_project_file_write(id.clone(), "diagrams/flow.png".into(), None)
            .and_then(|write| write.write(b"png"));
        let equation = super::admit_project_file_write(id.clone(), "equation.png".into(), None)
            .and_then(|write| write.write(b"png"));
        let pdf = super::save_file_base64(id, "notes.pdf".into(), "cGRm".into(), None).await;
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(read_only_name(&saved.unwrap_err()), "notes.tex");
        assert_eq!(read_only_name(&picture.unwrap_err()), "diagrams/flow.png");
        assert_eq!(read_only_name(&equation.unwrap_err()), "equation.png");
        assert_eq!(read_only_name(&pdf.unwrap_err()), "notes.pdf");
        assert_eq!(
            std::fs::read_to_string(folder.join("notes.tex")).unwrap(),
            "notes"
        );
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn file_tree_changes_in_a_read_only_linked_folder_name_the_entry() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        std::fs::write(folder.join("draft.tex"), "draft").unwrap();
        let external = folders.path().join("external.tex");
        std::fs::write(&external, "external").unwrap();
        let Some(_locked) = lock_folder(&folder) else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        };

        let created = super::create_file(id.clone(), "chapter.tex".into(), false, None, None);
        let created_folder = super::create_file(id.clone(), "appendix".into(), true, None, None);
        let renamed = super::rename_file_blocking(
            id.clone(),
            "notes.tex".into(),
            "summary.tex".into(),
            None,
            None,
        );
        let replaced = super::rename_file_blocking(
            id.clone(),
            "notes.tex".into(),
            "draft.tex".into(),
            Some(FileConflictStrategy::Replace),
            None,
        );
        let trashed = super::delete_file(id.clone(), "notes.tex".into(), None, None);
        let removed = super::delete_file(id.clone(), "notes.tex".into(), None, Some(true));
        let copied = super::copy_file(
            id.clone(),
            "notes.tex".into(),
            "notes copy.tex".into(),
            None,
        )
        .await;
        let imported = super::import_project_paths(
            id,
            String::new(),
            vec![external.to_string_lossy().into_owned()],
            None,
        )
        .await;
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(read_only_name(&created.unwrap_err()), "chapter.tex");
        assert_eq!(read_only_name(&created_folder.unwrap_err()), "appendix");
        assert_eq!(read_only_name(&renamed.unwrap_err()), "notes.tex");
        assert_eq!(read_only_name(&replaced.unwrap_err()), "draft.tex");
        assert_eq!(read_only_name(&trashed.unwrap_err()), "notes.tex");
        assert_eq!(read_only_name(&removed.unwrap_err()), "notes.tex");
        assert_eq!(read_only_name(&copied.unwrap_err()), "notes copy.tex");
        assert_eq!(read_only_name(&imported.unwrap_err()), "external.tex");
        assert_eq!(
            std::fs::read_to_string(folder.join("notes.tex")).unwrap(),
            "notes"
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("draft.tex")).unwrap(),
            "draft"
        );
        assert!(!crate::os_trash::test_support::trashed(
            &folder.join("notes.tex")
        ));
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_read_only_library_project_keeps_its_original_errors() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let project_id = mutation_project_id("read-only-library");
        let project = crate::paths::create_project_dir(&project_id).unwrap();
        std::fs::write(project.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(project.join("notes.tex"), "notes").unwrap();
        let Some(_locked) = lock_folder(&project) else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        };

        let saved = super::write_project_file(
            project_id.clone(),
            "notes.tex".into(),
            "revised".into(),
            None,
            None,
        )
        .await;
        let created =
            super::create_file(project_id.clone(), "chapter.tex".into(), false, None, None);
        let renamed = super::rename_file_blocking(
            project_id.clone(),
            "notes.tex".into(),
            "summary.tex".into(),
            None,
            None,
        );
        let removed = super::delete_file(project_id, "notes.tex".into(), None, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let denied = std::io::Error::from_raw_os_error(libc::EACCES);
        assert_eq!(
            saved.unwrap_err(),
            format!("failed to write notes.tex: failed to create staging file: {denied}")
        );
        assert_eq!(created.unwrap_err(), denied.to_string());
        assert_eq!(renamed.unwrap_err(), format!("move failed: {denied}"));
        assert_eq!(
            removed.unwrap_err(),
            format!("failed to delete notes.tex: {denied}")
        );
    }

    fn is_read_only_refusal(error: &str) -> bool {
        crate::folder_write::is_read_only_refusal(error)
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_read_only_file_in_a_writable_linked_folder_keeps_the_os_text() {
        use std::os::unix::fs::PermissionsExt as _;
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let notes = folder.join("notes.tex");
        std::fs::hard_link(&notes, folder.join("notes-alias.tex")).unwrap();
        std::fs::set_permissions(&notes, std::fs::Permissions::from_mode(0o444)).unwrap();
        if std::fs::OpenOptions::new().write(true).open(&notes).is_ok() {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        }

        let writable =
            super::write_project_file(id.clone(), "notes.tex".into(), "revised".into(), None, None)
                .await;
        let locked = lock_folder(&folder);
        let refused =
            super::write_project_file(id, "notes.tex".into(), "revised".into(), None, None).await;
        drop(locked);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let writable = writable.unwrap_err();
        assert!(!is_read_only_refusal(&writable), "{writable}");
        assert!(
            writable.starts_with("failed to write notes.tex: failed to write the linked file: "),
            "{writable}"
        );
        assert!(!writable.contains("previous version"), "{writable}");
        assert_eq!(read_only_name(&refused.unwrap_err()), "notes.tex");
        assert_eq!(std::fs::read_to_string(&notes).unwrap(), "notes");
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_move_into_a_read_only_subfolder_names_the_destination() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let Some(_locked) = lock_folder(&folder.join("figures")) else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        };

        let moved = super::rename_file_blocking(
            id.clone(),
            "notes.tex".into(),
            "figures/notes.tex".into(),
            None,
            None,
        );
        let saved = super::write_project_file(
            id.clone(),
            "figures/new.tex".into(),
            "new".into(),
            None,
            None,
        )
        .await;
        let root_file =
            super::write_project_file(id, "notes.tex".into(), "revised".into(), None, None).await;
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(read_only_name(&moved.unwrap_err()), "figures/notes.tex");
        assert_eq!(read_only_name(&saved.unwrap_err()), "figures/new.tex");
        root_file.unwrap();
        assert_eq!(
            std::fs::read_to_string(folder.join("notes.tex")).unwrap(),
            "revised"
        );
    }

    #[cfg(target_os = "macos")]
    struct Unlocked(std::ffi::CString);

    #[cfg(target_os = "macos")]
    impl Drop for Unlocked {
        fn drop(&mut self) {
            unsafe { libc::chflags(self.0.as_ptr(), 0) };
        }
    }

    #[cfg(target_os = "macos")]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_finder_locked_file_in_a_writable_linked_folder_keeps_the_os_text() {
        use std::os::unix::ffi::OsStrExt as _;
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let lock = |path: &Path| {
            let path = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
            assert_eq!(
                unsafe { libc::chflags(path.as_ptr(), libc::UF_IMMUTABLE) },
                0
            );
            Unlocked(path)
        };
        let _notes = lock(&folder.join("notes.tex"));
        let _plot = lock(&folder.join("figures/plot.png"));

        let saved =
            super::write_project_file(id.clone(), "notes.tex".into(), "revised".into(), None, None)
                .await;
        let renamed = super::rename_file_blocking(
            id.clone(),
            "notes.tex".into(),
            "summary.tex".into(),
            None,
            None,
        );
        let removed = super::delete_file(id.clone(), "notes.tex".into(), None, Some(true));
        let removed_folder = super::delete_file(id.clone(), "figures".into(), None, Some(true));
        let trashed = super::delete_file(id, "notes.tex".into(), None, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let not_permitted = std::io::Error::from_raw_os_error(libc::EPERM).to_string();
        assert_eq!(
            removed_folder.as_ref().unwrap_err(),
            &format!("failed to delete figures: {not_permitted}")
        );
        for error in [
            saved.unwrap_err(),
            renamed.unwrap_err(),
            removed.unwrap_err(),
            removed_folder.unwrap_err(),
        ] {
            assert!(!is_read_only_refusal(&error), "{error}");
            assert!(error.contains(&not_permitted), "{error}");
        }
        let trashed = trashed.unwrap_err();
        assert!(trashed.contains("project.trash_unavailable"), "{trashed}");
        assert_eq!(
            std::fs::read_to_string(folder.join("notes.tex")).unwrap(),
            "notes"
        );
    }

    #[cfg(unix)]
    #[test]
    fn settings_shared_in_a_read_only_folder_name_project_json() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        std::fs::create_dir(folder.join("chapters")).unwrap();
        for name in ["thesis.tex", "appendix.tex"] {
            std::fs::write(folder.join("chapters").join(name), "\\documentclass{book}").unwrap();
        }
        let manifest = "{\n  \"name\": \"Thesis\",\n  \"main_doc\": \"chapters/thesis.tex\",\n  \"engine\": \"LaTeXmk\"\n}\n";
        std::fs::write(folder.join("project.json"), manifest).unwrap();
        let Some(_locked) = lock_folder(&folder) else {
            return;
        };

        let main = set_main_doc_unlocked(project_id.clone(), "chapters/appendix.tex".into());
        let engine = super::set_project_engine_unlocked(&project_id, "xetex", None);
        let dictionary = super::write_dictionary_locale(
            &project_id,
            Some("de-DE".into()),
            super::MetaWrite::Explicit(super::DICTIONARY_FIELDS),
        );
        let remapped = super::rename_file_blocking(
            project_id.clone(),
            "chapters/thesis.tex".into(),
            "chapters/final.tex".into(),
            None,
            None,
        );
        let renamed = super::rename_project_blocking(project_id.clone(), "Renamed".into());

        assert_eq!(
            read_only_name(&main.map(|_| ()).unwrap_err()),
            "project.json"
        );
        assert_eq!(
            read_only_name(&engine.map(|_| ()).unwrap_err()),
            "project.json"
        );
        assert_eq!(
            read_only_name(&dictionary.map(|_| ()).unwrap_err()),
            "project.json"
        );
        assert_eq!(read_only_name(&remapped.unwrap_err()), "project.json");
        assert_eq!(renamed.unwrap().name, "Renamed");
        assert!(folder.join("chapters/thesis.tex").is_file());
        assert!(!folder.join("chapters/final.tex").exists());
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            manifest
        );
    }

    #[cfg(unix)]
    #[test]
    fn moving_or_deleting_a_read_only_subfolder_names_the_entry_that_failed() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        std::fs::create_dir(folder.join("archive")).unwrap();
        std::fs::create_dir_all(folder.join("data/raw")).unwrap();
        std::fs::write(folder.join("data/raw/samples.csv"), "1,2").unwrap();
        let (Some(_figures), Some(_raw)) = (
            lock_folder(&folder.join("figures")),
            lock_folder(&folder.join("data/raw")),
        ) else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        };

        let moved = super::rename_file_blocking(
            id.clone(),
            "figures".into(),
            "archive/figures".into(),
            None,
            None,
        );
        let deleted = super::delete_file(id.clone(), "figures".into(), None, Some(true));
        let nested = super::delete_file(id.clone(), "data".into(), None, Some(true));
        let holder_moved = super::rename_file_blocking(
            id.clone(),
            "data".into(),
            "archive/data".into(),
            None,
            None,
        );
        let holder_moved_in = folder.join("archive/data/raw/samples.csv").is_file();
        let holder_back =
            super::rename_file_blocking(id, "archive/data".into(), "data".into(), None, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(read_only_name(&moved.unwrap_err()), "figures");
        assert_eq!(read_only_name(&deleted.unwrap_err()), "figures/plot.png");
        assert_eq!(read_only_name(&nested.unwrap_err()), "data/raw/samples.csv");
        holder_moved.unwrap();
        assert!(holder_moved_in);
        holder_back.unwrap();
        assert!(folder.join("figures/plot.png").is_file());
        assert!(folder.join("data/raw/samples.csv").is_file());
        assert!(!folder.join("archive/figures").exists());
    }

    #[cfg(unix)]
    #[test]
    fn trashing_a_read_only_folder_with_contents_never_falls_through_to_a_permanent_delete() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let figures = folder.join("figures");
        std::fs::create_dir(figures.join("sub")).unwrap();
        for name in ["a.txt", "b.txt"] {
            std::fs::write(figures.join("sub").join(name), name).unwrap();
        }
        let empty = folder.join("empty");
        std::fs::create_dir(&empty).unwrap();
        let (Some(_figures), Some(_empty)) = (lock_folder(&figures), lock_folder(&empty)) else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        };

        let trashed = super::delete_file(id.clone(), "figures".into(), None, None);
        let empty_trashed = super::delete_file(id.clone(), "empty".into(), None, None);
        let empty_kept = empty.is_dir();
        let empty_removed = super::delete_file(id, "empty".into(), None, Some(true));
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(read_only_name(&trashed.unwrap_err()), "figures");
        for name in ["plot.png", "sub/a.txt", "sub/b.txt"] {
            assert!(figures.join(name).is_file(), "{name}");
        }
        assert!(!crate::os_trash::test_support::trashed(&figures));
        let empty_trashed = empty_trashed.unwrap_err();
        assert!(
            empty_trashed.contains("\"code\":\"project.trash_unavailable\""),
            "{empty_trashed}"
        );
        assert!(empty_kept);
        empty_removed.unwrap();
        assert!(!empty.exists());
    }

    #[cfg(unix)]
    #[test]
    fn deleting_a_folder_with_an_unreadable_subfolder_keeps_the_os_text() {
        use std::os::unix::fs::PermissionsExt as _;
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let private = folder.join("data/private");
        std::fs::create_dir_all(&private).unwrap();
        std::fs::write(private.join("keys.txt"), "secret").unwrap();
        std::fs::set_permissions(&private, std::fs::Permissions::from_mode(0o000)).unwrap();
        let _restore = LockedFolder(private.clone());
        if std::fs::read_dir(&private).is_ok() {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        }

        let removed = super::delete_file(id, "data".into(), None, Some(true));
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let removed = removed.unwrap_err();
        assert!(!is_read_only_refusal(&removed), "{removed}");
        assert_eq!(
            removed,
            format!(
                "failed to delete data: {}",
                std::io::Error::from_raw_os_error(libc::EACCES)
            )
        );
    }

    #[cfg(unix)]
    #[test]
    fn saving_project_settings_into_a_read_only_folder_names_project_json() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("thesis");
        std::fs::write(folder.join("thesis.tex"), "\\documentclass{book}").unwrap();
        set_main_doc_unlocked(project_id.clone(), "thesis.tex".into()).unwrap();
        let Some(_locked) = lock_folder(&folder) else {
            return;
        };

        let saved = super::save_project_settings_to_folder_blocking(&project_id).map(|_| ());

        assert_eq!(read_only_name(&saved.unwrap_err()), "project.json");
        assert!(!folder.join("project.json").exists());
        assert_eq!(read_meta(&project_id).unwrap().main_doc, "thesis.tex");
    }

    #[cfg(unix)]
    #[test]
    fn a_settings_failure_in_a_writable_folder_keeps_the_settings_error() {
        let folder = tempfile::tempdir().unwrap();
        let location = crate::project_location::ProjectLocation {
            id: format!("{}{:032x}", crate::linked_registry::LINKED_ID_PREFIX, 9),
            kind: crate::project_location::ProjectKind::Linked,
            root: folder.path().to_path_buf(),
            state_dir: folder.path().join("unused-state"),
            manifest: crate::project_location::ManifestSource::Sidecar,
        };
        let denied = || std::io::Error::from_raw_os_error(libc::EACCES);
        let failure = || {
            let message: String = crate::app_error::AppError::new("project.settings_write_failed")
                .detail(denied())
                .into();
            crate::folder_write::WriteFailure::with_cause(message, denied())
        };

        let kept = super::settings_write_failure(&location, failure());
        let refused = lock_folder(folder.path())
            .map(|_locked| super::settings_write_failure(&location, failure()));

        assert_eq!(kept, String::from(failure()));
        assert!(kept.contains("project.settings_write_failed"), "{kept}");
        assert!(kept.contains(&denied().to_string()), "{kept}");
        if let Some(refused) = refused {
            assert_eq!(read_only_name(&refused), "project.json");
        }
    }

    #[cfg(windows)]
    struct DeniedFolder(std::path::PathBuf);

    #[cfg(windows)]
    impl Drop for DeniedFolder {
        fn drop(&mut self) {
            let _ = std::process::Command::new("icacls")
                .arg(&self.0)
                .args(["/remove:d", "*S-1-1-0"])
                .status();
        }
    }

    #[cfg(windows)]
    fn deny_everyone(path: &Path, rights: &str) -> DeniedFolder {
        let denied = std::process::Command::new("icacls")
            .arg(path)
            .args(["/deny", &format!("*S-1-1-0:({rights})")])
            .status()
            .is_ok_and(|status| status.success());
        let guard = DeniedFolder(path.to_path_buf());
        assert!(
            denied,
            "icacls could not deny {rights} on {}",
            path.display()
        );
        guard
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_refuses_deletion_in_a_writable_linked_folder_keeps_the_os_text_on_windows() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let thesis = folders.path().join("thesis");
        let _notes = deny_everyone(&thesis.join("notes.tex"), "DE");
        let _children = deny_everyone(&thesis, "DC");

        let removed = super::delete_file(id, "notes.tex".into(), None, Some(true));
        let folder_is_read_only = crate::folder_status::folder_is_read_only(&folder);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let removed = removed.unwrap_err();
        assert!(!folder_is_read_only);
        assert!(!is_read_only_refusal(&removed), "{removed}");
        assert!(
            removed.starts_with("failed to delete notes.tex: "),
            "{removed}"
        );
        assert!(folder.join("notes.tex").is_file());
    }

    #[cfg(windows)]
    #[test]
    fn writes_into_a_linked_folder_that_denies_new_files_name_the_file() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        let _denied = deny_everyone(&folders.path().join("thesis"), "WD,AD");

        let saved = super::admit_project_file_write(id.clone(), "notes.tex".into(), None)
            .and_then(|write| write.write(b"revised"));
        let created = super::create_file(id, "chapter.tex".into(), false, None, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(read_only_name(&saved.unwrap_err()), "notes.tex");
        assert_eq!(read_only_name(&created.unwrap_err()), "chapter.tex");
        assert_eq!(
            std::fs::read_to_string(folder.join("notes.tex")).unwrap(),
            "notes"
        );
    }

    #[test]
    fn replacing_a_file_in_a_linked_folder_keeps_the_backup_out_of_the_folder() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("draft.tex"), "new draft").unwrap();
        std::fs::write(folder.join("paper.tex"), "published").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();

        let result = rename_path_in_project(
            &location,
            &location.root.join("draft.tex"),
            &location.root.join("paper.tex"),
            "paper.tex",
            FileConflictStrategy::Replace,
        )
        .unwrap();

        assert_eq!(
            result,
            RenameFileResult::Renamed {
                path: "paper.tex".into(),
                generation: 0
            }
        );
        assert_eq!(
            std::fs::read_to_string(location.root.join("paper.tex")).unwrap(),
            "new draft"
        );
        let mut names: Vec<String> = std::fs::read_dir(&location.root)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["paper.tex"]);
        assert_eq!(
            std::fs::read_dir(location.move_backups_dir())
                .unwrap()
                .count(),
            0
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_linked_replace_backs_the_replaced_file_up_by_copy_and_can_roll_back() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("draft.tex"), "new draft").unwrap();
        std::fs::write(folder.join("paper.tex"), "published").unwrap();
        std::fs::hard_link(folder.join("paper.tex"), folder.join("paper-alias.tex")).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();

        let transaction = super::stage_rename_path(
            &location,
            &location.root.join("draft.tex"),
            &location.root.join("paper.tex"),
            "paper.tex",
            FileConflictStrategy::Replace,
        )
        .unwrap();
        let backups: Vec<_> = std::fs::read_dir(location.move_backups_dir())
            .unwrap()
            .flatten()
            .map(|entry| entry.path())
            .collect();
        let backup_is_a_copy = backups.len() == 1
            && !same_file::is_same_file(&backups[0], location.root.join("paper-alias.tex"))
                .unwrap()
            && std::fs::read_to_string(&backups[0]).unwrap() == "published";
        let staged = std::fs::read_to_string(location.root.join("paper.tex")).unwrap();
        transaction.rollback().unwrap();
        let restored_paper = std::fs::read_to_string(location.root.join("paper.tex")).unwrap();
        let restored_draft = std::fs::read_to_string(location.root.join("draft.tex")).unwrap();
        let leftover = std::fs::read_dir(location.move_backups_dir())
            .unwrap()
            .count();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(backup_is_a_copy, "{backups:?}");
        assert_eq!(staged, "new draft");
        assert_eq!(restored_paper, "published");
        assert_eq!(restored_draft, "new draft");
        assert_eq!(leftover, 0);
    }

    #[test]
    fn replacing_a_whole_folder_is_refused_in_a_linked_folder() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir_all(folder.join("figures")).unwrap();
        std::fs::write(folder.join("figures/plot.png"), "png").unwrap();
        std::fs::create_dir_all(folder.join("images")).unwrap();
        std::fs::write(folder.join("images/other.png"), "other").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();

        let error = rename_path_in_project(
            &location,
            &location.root.join("images"),
            &location.root.join("figures"),
            "figures",
            FileConflictStrategy::Replace,
        )
        .unwrap_err();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(
            error.contains("\"code\":\"project.linked_replace_folder\""),
            "{error}"
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("figures/plot.png")).unwrap(),
            "png"
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("images/other.png")).unwrap(),
            "other"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_substituted_linked_backup_directory_refuses_the_replace() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let outside = folders.path().join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(folder.join("draft.tex"), "new draft").unwrap();
        std::fs::write(folder.join("paper.tex"), "published").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();
        std::os::unix::fs::symlink(&outside, location.state_dir.join("state")).unwrap();

        assert!(rename_path_in_project(
            &location,
            &location.root.join("draft.tex"),
            &location.root.join("paper.tex"),
            "paper.tex",
            FileConflictStrategy::Replace,
        )
        .is_err());
        assert_eq!(
            std::fs::read_to_string(folder.join("paper.tex")).unwrap(),
            "published"
        );
        assert_eq!(
            std::fs::read_to_string(folder.join("draft.tex")).unwrap(),
            "new draft"
        );
        assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0);
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn importing_into_a_linked_folder_stages_transiently_inside_it() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();
        let sources = test_dir("linked-import-sources");
        std::fs::write(sources.join("a.txt"), "a").unwrap();

        let imported =
            import_paths_transactional(&location, &location.root, &[sources.join("a.txt")])
                .unwrap();

        assert_eq!(imported, ["a.txt"]);
        let names: Vec<String> = std::fs::read_dir(&location.root)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["a.txt"]);
        assert!(!location.state_dir.join("import-staging").exists());
        std::fs::remove_dir_all(sources).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn a_failed_linked_import_leaves_no_staging_behind() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();
        let sources = test_dir("linked-import-failure");
        std::fs::write(sources.join("first.txt"), "first").unwrap();
        std::fs::write(sources.join("second.txt"), "second").unwrap();
        let mut published = 0;

        let error = import_paths_transactional_with(
            &location,
            &location.root,
            &[sources.join("first.txt"), sources.join("second.txt")],
            &mut |from, to| {
                published += 1;
                if published == 2 {
                    return Err(std::io::Error::other("injected publish failure"));
                }
                rename_exclusive(from, to)
            },
        )
        .unwrap_err();

        assert!(error.contains("rolled back"), "{error}");
        assert_eq!(std::fs::read_dir(&location.root).unwrap().count(), 0);
        std::fs::remove_dir_all(sources).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn linked_build_records_are_written_to_central_state() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        super::write_build_metadata(&record.id, 3, "xetex", None, 1);
        let state = crate::paths::existing_linked_root()
            .unwrap()
            .unwrap()
            .join(&record.id);
        assert!(state.join("builds").join("build-0000000003.json").is_file());
        assert!(!folder.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn library_reservation_skips_an_identity_held_by_the_folder_registry() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let projects = crate::paths::projects_root().unwrap();
        std::fs::create_dir_all(directory.path().join("linked").join("shared-project")).unwrap();
        assert!(
            try_reserve_project_directory(&projects, "shared-project", true)
                .unwrap()
                .is_none()
        );
        assert!(!projects.join("shared-project").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn library_identities_never_use_the_linked_prefix() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let projects = crate::paths::projects_root().unwrap();
        for _ in 0..64 {
            let reservation = super::reserve_unique_project_directory(&projects, true).unwrap();
            assert!(!reservation
                .project_id()
                .starts_with(crate::linked_registry::LINKED_ID_PREFIX));
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn picked_table_reads_allow_only_supported_extensions_and_stay_bounded() {
        assert!(is_table_import_extension(Some("csv")));
        assert!(is_table_import_extension(Some("tsv")));
        assert!(is_table_import_extension(Some("xls")));
        assert!(is_table_import_extension(Some("xlsx")));
        assert!(is_table_import_extension(Some("json")));
        assert!(!is_table_import_extension(Some("ods")));
        assert!(!is_table_import_extension(None));

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("table.csv");
        std::fs::write(&path, b"a,b,c").unwrap();
        assert_eq!(read_picked_file_bytes(&path, 5).unwrap(), b"a,b,c");
        assert!(read_picked_file_bytes(&path, 4)
            .unwrap_err()
            .contains("table-import limit"));
    }

    #[test]
    fn picked_table_paths_resolve_to_canonical_spreadsheets() {
        let directory = tempfile::tempdir().unwrap();
        let spreadsheet = directory.path().join("results.CSV");
        std::fs::write(&spreadsheet, b"a,b").unwrap();
        let nested = directory.path().join("nested");
        std::fs::create_dir(&nested).unwrap();

        let canonical = canonical_table_import_path(&spreadsheet).unwrap();
        assert_eq!(
            canonical,
            canonical_table_import_path(&nested.join("../results.CSV")).unwrap()
        );

        let notes = directory.path().join("notes.txt");
        std::fs::write(&notes, b"secret").unwrap();
        assert!(canonical_table_import_path(&notes)
            .unwrap_err()
            .contains("CSV, TSV, XLS, XLSX, or JSON"));
        assert!(canonical_table_import_path(&directory.path().join("missing.csv")).is_err());
    }

    #[test]
    fn picked_table_reads_are_refused_outside_the_allowlist() {
        let directory = tempfile::tempdir().unwrap();
        let picked = directory.path().join("picked.csv");
        let sibling = directory.path().join("sibling.csv");
        std::fs::write(&picked, b"a,b").unwrap();
        std::fs::write(&sibling, b"c,d").unwrap();
        let picked = canonical_table_import_path(&picked).unwrap();
        let sibling = canonical_table_import_path(&sibling).unwrap();

        let mut allowlist = std::collections::VecDeque::new();
        assert!(assert_table_import_allowed(&picked, &allowlist).is_err());

        allowlist.push_back(picked.clone());
        assert!(assert_table_import_allowed(&picked, &allowlist).is_ok());
        assert!(assert_table_import_allowed(&sibling, &allowlist)
            .unwrap_err()
            .contains("its own import dialog"));

        allowlist.pop_front();
        assert!(assert_table_import_allowed(&picked, &allowlist).is_err());
    }

    #[test]
    fn the_table_import_allowlist_is_bounded_and_free_of_duplicates() {
        let state = crate::state::AppState::default();
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        tauri::async_runtime::block_on(async {
            let first = root.join("first.csv");
            std::fs::write(&first, b"a").unwrap();
            allow_table_import_path(first.clone(), &state).await;
            allow_table_import_path(first.clone(), &state).await;
            assert_eq!(state.table_import_allowlist.lock().await.len(), 1);

            for index in 0..TABLE_IMPORT_ALLOWLIST_LIMIT {
                allow_table_import_path(root.join(format!("bulk-{index}.csv")), &state).await;
            }
            let allowlist = state.table_import_allowlist.lock().await;
            assert_eq!(allowlist.len(), TABLE_IMPORT_ALLOWLIST_LIMIT);
            assert!(assert_table_import_allowed(&first, &allowlist).is_err());
        });
    }

    #[test]
    fn project_identity_is_rechecked_after_waiting_for_its_cross_process_lock() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let projects = crate::paths::projects_root().unwrap();
        let project_id = "shared-project";
        let held = crate::worktree_lock::ProjectWorktreeLock::exclusive(project_id).unwrap();
        let worker_projects = projects.clone();
        let worker = std::thread::spawn(move || {
            try_reserve_project_directory(&worker_projects, project_id, true)
        });

        let winner = projects.join(project_id);
        std::fs::create_dir(&winner).unwrap();
        std::fs::write(winner.join("winner.txt"), b"first creator").unwrap();
        let recovery = winner.join(".oleafly");
        std::fs::create_dir(&recovery).unwrap();
        std::fs::write(
            recovery.join(crate::worktree_lock::RESTORE_PENDING_FILE),
            b"pending",
        )
        .unwrap();
        drop(held);

        assert!(worker.join().unwrap().unwrap().is_none());
        assert_eq!(
            std::fs::read(winner.join("winner.txt")).unwrap(),
            b"first creator"
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn external_history_owners_are_rechecked_after_waiting_for_the_identity_lock() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let projects = crate::paths::projects_root().unwrap();

        let checkpoint_id = "checkpoint-owner";
        let checkpoint_lock =
            crate::worktree_lock::ProjectWorktreeLock::exclusive(checkpoint_id).unwrap();
        let worker_projects = projects.clone();
        let checkpoint_worker = std::thread::spawn(move || {
            try_reserve_project_directory(&worker_projects, checkpoint_id, true)
        });
        let store_path = crate::paths::checkpoint_store_dir(checkpoint_id).unwrap();
        oleafly_history::Store::open(&store_path).unwrap();
        drop(checkpoint_lock);
        assert!(checkpoint_worker.join().unwrap().unwrap().is_none());
        assert!(!projects.join(checkpoint_id).exists());

        let recycled_id = "recycled-owner";
        let recycled_lock =
            crate::worktree_lock::ProjectWorktreeLock::exclusive(recycled_id).unwrap();
        let active = projects.join(recycled_id);
        std::fs::create_dir(&active).unwrap();
        std::fs::write(active.join("project.json"), br#"{"name":"Owner"}"#).unwrap();
        let worker_projects = projects.clone();
        let recycled_worker = std::thread::spawn(move || {
            try_reserve_project_directory(&worker_projects, recycled_id, true)
        });
        crate::storage::recycle_project_directory(
            &crate::project_location::LibraryProjectDir::resolve(recycled_id).unwrap(),
            "Owner",
        )
        .unwrap();
        drop(recycled_lock);
        assert!(recycled_worker.join().unwrap().unwrap().is_none());
        assert!(!projects.join(recycled_id).exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn two_creators_cannot_both_claim_the_same_project_identity() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let projects = crate::paths::projects_root().unwrap();
        let start = Arc::new(std::sync::Barrier::new(2));

        let spawn_creator = |owner: &'static str| {
            let projects = projects.clone();
            let start = Arc::clone(&start);
            std::thread::spawn(move || -> Result<bool, String> {
                start.wait();
                let Some(reservation) =
                    try_reserve_project_directory(&projects, "shared-project", true)?
                else {
                    return Ok(false);
                };
                let path = reservation.path().to_path_buf();
                create_project_transaction(reservation, || {
                    std::fs::write(path.join("owner.txt"), owner).map_err(|error| error.to_string())
                })?;
                Ok(true)
            })
        };

        let first = spawn_creator("first");
        let second = spawn_creator("second");
        let first_created = first.join().unwrap().unwrap();
        let second_created = second.join().unwrap().unwrap();

        assert_ne!(first_created, second_created);
        let owner =
            std::fs::read_to_string(projects.join("shared-project").join("owner.txt")).unwrap();
        assert!(owner == "first" || owner == "second");
        let binding = crate::project_ids::binding("shared-project")
            .unwrap()
            .unwrap();
        assert!(binding.origin_digest.is_some());
        assert!(binding.duplicated_from.is_none());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn failed_staged_publication_preserves_race_winner_and_cleans_its_stage() {
        let root = test_dir("project-publication-race");
        let reservation = try_reserve_project_directory(&root, "shared-project", false)
            .unwrap()
            .unwrap();
        let destination = reservation.path().to_path_buf();
        let staging = root.join(".staged-project");
        std::fs::create_dir(&staging).unwrap();
        std::fs::write(staging.join("project.json"), b"staged").unwrap();

        let error = reservation
            .publish_staged_with(&staging, |_, destination| {
                std::fs::create_dir(destination)?;
                std::fs::write(destination.join("winner.txt"), b"race winner")?;
                Err(std::io::Error::new(
                    std::io::ErrorKind::AlreadyExists,
                    "injected destination race",
                ))
            })
            .unwrap_err();

        assert!(error.contains("injected destination race"));
        assert_eq!(
            std::fs::read(destination.join("winner.txt")).unwrap(),
            b"race winner"
        );
        assert!(!staging.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    fn mutation_project_id(label: &str) -> String {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        format!(
            "mutation-{label}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        )
    }

    fn zip_with_member(path: &Path, member: &str, contents: &[u8]) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        zip.start_file(member, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(contents).unwrap();
        zip.finish().unwrap();
    }

    fn zip_with_members(path: &Path, members: &[(&str, &[u8])]) {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (member, contents) in members {
            zip.start_file(*member, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(contents).unwrap();
        }
        zip.finish().unwrap();
    }

    fn listed_in(archive: &Path) -> Vec<super::ArchiveProject> {
        super::archive_projects(&mut super::ProjectArchive::open(archive).unwrap()).unwrap()
    }

    const ARTICLE: &[u8] = b"\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n";

    #[test]
    fn an_archive_of_several_projects_lists_each_project_folder_with_its_title() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("archive-projects");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("track.zip");
        zip_with_members(
            &archive,
            &[
                ("README.md", b"# Course track\n"),
                ("paper-one/main.tex", b"\\documentclass{article}\n\\title{First paper}\n\\begin{document}\n\\end{document}\n"),
                ("paper-one/figures/plot.png", b"png"),
                ("paper_two/main.typ", b"#set document(title: \"Second paper\")\nHello\n"),
                ("course/lesson-1/main.tex", ARTICLE),
                ("course/lesson-1/chapters/intro.tex", b"Intro\n"),
                ("course/lesson-2/notes.md", b"---\ntitle: Second lesson\n---\nText\n"),
                ("course/shared/logo.png", b"png"),
            ],
        );
        let listed = listed_in(&archive);
        let entry = |path: &str, name: &str| super::ArchiveProject {
            path: path.into(),
            name: name.into(),
            folder: None,
        };
        assert_eq!(
            listed,
            vec![
                entry("course/lesson-1", "Lesson 1"),
                entry("course/lesson-2", "Second lesson"),
                entry("paper-one", "First paper"),
                entry("paper_two", "Second paper"),
            ]
        );
        assert!(std::fs::read_dir(crate::paths::projects_root().unwrap())
            .unwrap()
            .flatten()
            .all(|entry| !entry
                .file_name()
                .to_string_lossy()
                .starts_with(".oleafly-archive-scan")));
    }

    #[test]
    fn an_archive_of_one_project_lists_nothing_so_it_imports_as_before() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("archive-one-project");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let wrapped = data.join("wrapped.zip");
        zip_with_members(
            &wrapped,
            &[
                ("paper/main.tex", ARTICLE),
                ("paper/chapters/one.tex", b"One\n"),
                ("paper/appendix/extra.tex", ARTICLE),
            ],
        );
        assert!(listed_in(&wrapped).is_empty());
        let flat = data.join("flat.zip");
        zip_with_members(
            &flat,
            &[
                ("main.tex", ARTICLE),
                ("examples/demo/main.tex", ARTICLE),
                ("examples/other/main.tex", ARTICLE),
            ],
        );
        assert!(listed_in(&flat).is_empty());
        let nested_main = data.join("nested-main.zip");
        zip_with_members(
            &nested_main,
            &[("src/main.tex", ARTICLE), ("figures/a.png", b"png")],
        );
        assert!(listed_in(&nested_main).is_empty());
    }

    #[test]
    fn a_main_document_outside_the_project_is_neither_read_nor_kept() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("import-main-outside");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let secret = b"\\documentclass{article}\n\\title{Secret plans}\n";
        std::fs::write(data.join("secret.tex"), secret).unwrap();
        let neighbour = crate::paths::projects_root().unwrap().join("neighbour");
        std::fs::create_dir_all(&neighbour).unwrap();
        std::fs::write(neighbour.join("main.tex"), secret).unwrap();
        let absolute = data.join("secret.tex").to_string_lossy().into_owned();
        for outside in [
            absolute.as_str(),
            "../neighbour/main.tex",
            "a/../../secret.tex",
        ] {
            let manifest = serde_json::json!({ "main_doc": outside }).to_string();
            let alone = data.join("alone.zip");
            zip_with_member(&alone, "project.json", manifest.as_bytes());
            let error = super::import_overleaf_project_blocking(None, &alone.to_string_lossy())
                .unwrap_err();
            assert!(
                error.contains("project.import_no_main"),
                "{outside}: {error}"
            );

            let beside = data.join("beside.zip");
            zip_with_members(
                &beside,
                &[
                    ("project.json", manifest.as_bytes()),
                    ("paper.tex", ARTICLE),
                ],
            );
            let folder = data.join("beside");
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("project.json"), &manifest).unwrap();
            std::fs::write(folder.join("paper.tex"), ARTICLE).unwrap();
            for source in [beside, folder] {
                let id = super::import_overleaf_project_blocking(None, &source.to_string_lossy())
                    .unwrap();
                let meta = read_meta(&id).unwrap();
                assert_eq!(
                    (meta.main_doc.as_str(), meta.name.as_str()),
                    ("paper.tex", "Beside"),
                    "{outside}"
                );
                super::apply_imported_settings(&id, Some(outside), None, serde_json::json!({}))
                    .unwrap();
                assert_eq!(read_meta(&id).unwrap().main_doc, "paper.tex", "{outside}");
            }
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn an_imported_project_always_shows_in_the_library() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("import-hidden");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("quiet.zip");
        zip_with_members(
            &archive,
            &[
                ("main.tex", ARTICLE),
                (
                    "project.json",
                    br#"{"name":"Quiet","main_doc":"main.tex","hidden":true,"forked_from":"Old"}"#,
                ),
            ],
        );
        let id = super::import_overleaf_project_blocking(None, &archive.to_string_lossy()).unwrap();
        let meta = read_meta(&id).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(&data).unwrap();
        assert!(!meta.hidden && meta.forked_from.is_none());
        assert_eq!(meta.name, "Quiet");
    }

    #[test]
    fn projects_in_folders_this_computer_spells_differently_are_listed_and_imported() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("archive-spelling");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("track.zip");
        zip_with_members(
            &archive,
            &[
                ("Cafe\u{301}/main.tex", ARTICLE),
                ("Cafe\u{301}/r\u{e9}sum\u{e9}.txt", b"text"),
                ("Lecture: 1/main.tex", ARTICLE),
                ("Notes/main.tex", ARTICLE),
                ("notes/paper.tex", ARTICLE),
            ],
        );
        let listed = listed_in(&archive);
        let names = listed
            .iter()
            .map(|project| project.name.as_str())
            .collect::<Vec<_>>();
        assert_eq!(names, ["Caf\u{e9}", "Lecture: 1", "Notes", "Notes"]);
        let chosen = listed
            .into_iter()
            .map(|project| project.path)
            .collect::<Vec<_>>();
        let mains = crate::library_archive::import_for_test(&archive, &chosen)
            .into_iter()
            .map(|id| read_meta(&id).unwrap().main_doc)
            .collect::<Vec<_>>();
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(mains, ["main.tex", "main.tex", "main.tex", "paper.tex"]);
    }

    #[test]
    fn a_wrapped_archive_keeps_its_own_main_document_when_names_collide() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("wrapped-collision");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("paper.zip");
        zip_with_members(
            &archive,
            &[
                ("paper/caf\u{e9}.tex", b"first" as &[u8]),
                ("paper/cafe\u{301}.tex", b"second"),
                ("paper/Why.tex", b"third"),
                ("paper/why.tex", b"fourth"),
                ("paper/project.json", br#"{"main_doc":"why.tex"}"#),
            ],
        );
        let id = super::import_overleaf_project_blocking(None, &archive.to_string_lossy()).unwrap();
        let main = read_meta(&id).unwrap().main_doc;
        let text =
            std::fs::read_to_string(crate::paths::project_dir(&id).unwrap().join(&main)).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(text, "fourth", "{main}");
    }

    #[test]
    fn a_folder_import_brings_deep_files_and_a_wrapper_that_holds_its_own_name() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("import-deep");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let folder = data.join("picked");
        let deep = format!("{}/data.csv", vec!["d"; 20].join("/"));
        let deep_file = folder.join("thesis").join(&deep);
        std::fs::create_dir_all(deep_file.parent().unwrap()).unwrap();
        std::fs::write(&deep_file, "1").unwrap();
        std::fs::write(folder.join("thesis/main.tex"), ARTICLE).unwrap();
        std::fs::create_dir_all(folder.join("thesis/thesis")).unwrap();
        std::fs::write(folder.join("thesis/thesis/notes.txt"), "n").unwrap();
        let imported = super::import_overleaf_project_blocking(None, &folder.to_string_lossy());
        let root = imported.map(|id| crate::paths::project_dir(&id).unwrap());
        let found = root.as_ref().map(|root| {
            (
                root.join(&deep).is_file(),
                root.join("thesis/notes.txt").is_file(),
            )
        });
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(found, Ok((true, true)));
    }

    #[test]
    fn an_imported_archive_is_named_by_its_project_file_then_its_title_then_its_file_name() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("import-titles");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let name_of = |archive: &Path| {
            let id =
                super::import_overleaf_project_blocking(None, &archive.to_string_lossy()).unwrap();
            read_meta(&id).unwrap().name
        };
        let named = data.join("coastal-paper.zip");
        {
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&named).unwrap());
            let options = zip::write::SimpleFileOptions::default();
            zip.start_file("coastal-paper/main.tex", options).unwrap();
            zip.write_all(b"\\documentclass{article}\n\\title{Coastal erosion}\n")
                .unwrap();
            zip.start_file("coastal-paper/project.json", options)
                .unwrap();
            zip.write_all(br#"{"name":"Erosion study","main_doc":"main.tex","engine":"tectonic"}"#)
                .unwrap();
            zip.finish().unwrap();
        }
        assert_eq!(name_of(&named), "Erosion study");
        let titled = data.join("rainfall_report.zip");
        zip_with_member(&titled, "main.tex", b"\\documentclass{article}\n\\title{Rainfall over the Delta}\n\\begin{document}\n\\end{document}\n");
        assert_eq!(name_of(&titled), "Rainfall over the Delta");
        let plain = data.join("sample-files.zip");
        zip_with_member(
            &plain,
            "sample-files/main.tex",
            b"\\documentclass{article}\n\\begin{document}\n\\end{document}\n",
        );
        assert_eq!(name_of(&plain), "Sample files");
        let chosen = super::import_overleaf_project_blocking(
            Some("My name".into()),
            &plain.to_string_lossy(),
        )
        .unwrap();
        assert_eq!(read_meta(&chosen).unwrap().name, "My name");
    }

    #[test]
    fn repository_archive_bytes_use_the_guarded_import() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("repository-bytes-import");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("repository.zip");
        zip_with_member(&archive, "owner-repo/main.tex", b"\\documentclass{article}");
        let bytes = std::fs::read(&archive).unwrap();

        let project_id = import_project_zip_bytes("Research repository".into(), &bytes).unwrap();
        let project = crate::paths::project_dir(&project_id).unwrap();
        assert!(project.join("main.tex").is_file());
        assert!(project.join("project.json").is_file());
        assert!(!std::fs::read_dir(crate::paths::projects_root().unwrap())
            .unwrap()
            .flatten()
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .starts_with(".oleafly-repository-import")));

        std::fs::remove_dir_all(&project).unwrap();

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    fn write_git_auto_init(enabled: bool) {
        crate::config::write_config(&crate::config::AppConfig {
            git_auto_init: enabled,
            ..Default::default()
        })
        .unwrap();
    }

    fn git_dir_of(project_id: &str) -> std::path::PathBuf {
        crate::paths::project_dir(project_id).unwrap().join(".git")
    }

    fn git_output(root: &std::path::Path, args: &[&str]) -> String {
        let mut command = std::process::Command::new("git");
        crate::git::clear_inherited_git_env(&mut command);
        let output = command.current_dir(root).args(args).output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    #[test]
    fn created_projects_start_as_git_repositories_unless_the_setting_is_off() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("git-auto-init-create");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("repository.zip");
        zip_with_member(&archive, "owner-repo/main.tex", b"\\documentclass{article}");
        let bytes = std::fs::read(&archive).unwrap();
        let tex = "\\documentclass{article}\\begin{document}Ready\\end{document}".to_string();

        let latex = super::create_blank_project("Paper".into()).unwrap();
        let converted =
            create_project_from_pdf_conversion_blocking("Converted".into(), tex.clone(), vec![])
                .unwrap();
        let imported = import_project_zip_bytes("Imported".into(), &bytes).unwrap();
        let markdown = super::create_markdown_project("Notes".into()).unwrap();
        let typst = super::create_typst_project("Typst".into()).unwrap();
        let diagram =
            create_diagram_project_from("Figure".into(), "\\draw (0,0);".into(), None).unwrap();

        for project_id in [&latex, &converted, &imported, &markdown, &typst, &diagram] {
            let root = crate::paths::project_dir(project_id).unwrap();
            assert!(
                root.join(".git").is_dir(),
                "{project_id} should start as a repository"
            );
            assert_eq!(
                git_output(&root, &["log", "--format=%s"]),
                "Create project",
                "{project_id} starts with exactly one commit"
            );
            assert_eq!(
                git_output(&root, &["status", "--porcelain"]),
                "",
                "{project_id} has every file in its first commit"
            );
            assert!(git_output(&root, &["ls-files"])
                .lines()
                .all(|path| !path.starts_with(".oleafly/")));
            assert!(!root.join(".gitignore").exists());
        }

        write_git_auto_init(false);
        let plain = super::create_blank_project("Plain".into()).unwrap();
        let plain_converted =
            create_project_from_pdf_conversion_blocking("Plain converted".into(), tex, vec![])
                .unwrap();
        let plain_imported = import_project_zip_bytes("Plain imported".into(), &bytes).unwrap();
        for project_id in [&plain, &plain_converted, &plain_imported] {
            assert!(
                !git_dir_of(project_id).exists(),
                "{project_id} must stay plain while the setting is off"
            );
        }

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    fn sync_choice(project_id: &str) -> Option<bool> {
        read_meta(project_id)
            .unwrap()
            .pdf_sync
            .map(|sync| sync.enabled)
    }

    #[test]
    fn document_projects_start_with_pdf_sync_once_the_setting_is_on() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("pdf-sync-default-create");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("paper.zip");
        zip_with_member(&archive, "paper/main.tex", b"\\documentclass{article}");
        let bytes = std::fs::read(&archive).unwrap();
        let documents = || {
            let ad_hoc = super::CreateAdHocProjectRequest {
                name: "Ad hoc".into(),
                target: "latex".into(),
                text: Some("\\documentclass{article}".into()),
                main_file: None,
                files: Vec::new(),
            };
            [
                super::create_blank_project("Paper".into()).unwrap(),
                super::create_markdown_project("Report".into()).unwrap(),
                super::create_typst_project("Typst".into()).unwrap(),
                super::create_project_from_ad_hoc_blocking(ad_hoc).unwrap(),
                create_project_from_pdf_conversion_blocking(
                    "Converted".into(),
                    "\\documentclass{article}\\begin{document}Hi\\end{document}".into(),
                    vec![],
                )
                .unwrap(),
                import_project_zip_bytes("Imported".into(), &bytes).unwrap(),
                super::create_online_shell(
                    "Live".into(),
                    None,
                    None,
                    serde_json::json!({}),
                    |_| Ok(()),
                )
                .unwrap(),
            ]
        };
        for project_id in documents() {
            assert_eq!(sync_choice(&project_id), None, "{project_id}");
        }

        crate::config::set_pdf_sync_by_default(true).unwrap();
        for project_id in documents() {
            assert_eq!(sync_choice(&project_id), Some(true), "{project_id}");
        }
        let figure =
            create_diagram_project_from("Figure".into(), "\\draw (0,0);".into(), None).unwrap();
        let image = super::create_image_project_in(
            &crate::paths::projects_root().unwrap(),
            "Image".into(),
            "\\documentclass{standalone}".into(),
            None,
            true,
        )
        .unwrap();
        let note = super::create_note_project_from("Note".into(), "Text".into(), None).unwrap();
        let scratch = super::get_or_create_scratch_project_blocking().unwrap();
        for project_id in [figure, image, note, scratch] {
            assert_eq!(sync_choice(&project_id), None, "{project_id}");
        }

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn an_import_or_a_duplicate_keeps_the_pdf_sync_choice_it_came_with() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("pdf-sync-default-keep");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let import = |name: &str, manifest: &str| {
            let folder = data.join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
            std::fs::write(folder.join("project.json"), manifest).unwrap();
            super::import_project_directory_blocking(None, folder.to_str().unwrap(), |_| None)
                .unwrap()
        };
        let duplicate = |id: &str| {
            tauri::async_runtime::block_on(super::duplicate_project(id.into(), "Copy".into()))
                .unwrap()
        };

        crate::config::set_pdf_sync_by_default(true).unwrap();
        let off = import(
            "off",
            r#"{"name":"Off","main_doc":"main.tex","engine":"tectonic","pdf_sync":{"enabled":false}}"#,
        );
        assert_eq!(sync_choice(&off), Some(false));
        assert_eq!(sync_choice(&duplicate(&off)), Some(false));

        let undecided = import(
            "undecided",
            r#"{"name":"Undecided","main_doc":"main.tex","engine":"tectonic"}"#,
        );
        assert_eq!(sync_choice(&undecided), Some(true));

        let figure = import(
            "figure",
            r#"{"name":"Figure","main_doc":"main.tex","engine":"tectonic","kind":"image"}"#,
        );
        assert_eq!(sync_choice(&figure), None);

        crate::config::set_pdf_sync_by_default(false).unwrap();
        assert_eq!(sync_choice(&duplicate(&undecided)), Some(true));

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn an_imported_folder_with_secret_files_gets_a_repository_but_no_first_commit() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("git-import-secrets");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        write_git_auto_init(true);
        let source = data.join("thesis");
        std::fs::create_dir_all(source.join("analysis")).unwrap();
        std::fs::write(source.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(source.join("analysis").join(".env"), "API_KEY=abc\n").unwrap();
        std::fs::write(source.join("deploy.pem"), "-----BEGIN PRIVATE KEY-----\n").unwrap();

        let project_id =
            super::import_overleaf_project_blocking(None, &source.to_string_lossy()).unwrap();

        let root = crate::paths::project_dir(&project_id).unwrap();
        assert!(root.join(".git").is_dir(), "the project is a repository");
        assert_eq!(git_output(&root, &["rev-list", "--all", "--count"]), "0");
        let status = git_output(&root, &["status", "--porcelain", "--untracked-files=all"]);
        for path in ["deploy.pem", "main.tex", "project.json"] {
            assert!(
                status.lines().any(|line| line == format!("?? {path}")),
                "{path} stays untracked and visible:\n{status}"
            );
        }
        assert!(!root.join(".gitignore").exists());
        let log = std::fs::read_to_string(data.join("app.log")).unwrap();
        assert!(
            log.lines()
                .any(|line| line.contains("Skipping the first Git commit")
                    && line.contains("keys or passwords")
                    && line.contains("\"deploy.pem\"")),
            "{log}"
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn describe_files_names_the_first_five_and_counts_the_rest() {
        let files: Vec<String> = (1..=7).map(|n| format!("k{n}.pem")).collect();
        assert_eq!(super::describe_files(&files[..1]), "\"k1.pem\"");
        assert_eq!(
            super::describe_files(&files),
            "\"k1.pem\", \"k2.pem\", \"k3.pem\", \"k4.pem\", \"k5.pem\" and 2 more"
        );
    }

    #[test]
    fn restricted_projects_compile_only_with_the_bundled_toolchain() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("restricted-compile");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = "restricted-compile";
        let project_dir = root.join("projects").join(project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::write(
            project_dir.join("main.tex"),
            "% !TeX program = lualatex\n\\documentclass{article}\n",
        )
        .unwrap();
        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Restricted".into(),
                main_doc: "main.tex".into(),
                engine: "latexmk".into(),
                tex_flavor: Some("lualatex".into()),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        super::set_project_shell_escape_unlocked(project_id, true, None).unwrap();
        let trusted = super::read_compile_meta(project_id, "main.tex").unwrap();
        assert_eq!(trusted.engine, "latexmk");
        assert!(trusted.allow_shell_escape);
        let restricted = crate::trust::testing::restrict(project_id);
        let meta = super::read_compile_meta(project_id, "main.tex").unwrap();
        assert_eq!(meta.engine, "xetex");
        assert_eq!(meta.tex_flavor, None);
        assert!(!meta.allow_shell_escape);
        super::ensure_compile_meta_unchanged(project_id, "main.tex", &meta).unwrap();
        let engine = super::set_project_engine_unlocked(project_id, "latexmk", Some("lualatex"))
            .err()
            .unwrap();
        assert!(engine.contains("\"code\":\"trust.system_tex\""), "{engine}");
        let shell = super::set_project_shell_escape_unlocked(project_id, true, None)
            .err()
            .unwrap();
        assert!(shell.contains("\"code\":\"trust.shell_escape\""), "{shell}");
        assert!(super::set_project_shell_escape_unlocked(project_id, false, None).is_ok());
        drop(restricted);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_project_is_still_created_when_git_is_missing() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("git-missing-create");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        write_git_auto_init(true);
        let missing = data
            .join("no-git")
            .join(if cfg!(windows) { "git.exe" } else { "git" });
        let git = crate::git::testing::use_git_program(missing);

        let project_id = super::create_blank_project("No Git".into()).unwrap();

        drop(git);
        let root = crate::paths::project_dir(&project_id).unwrap();
        assert!(root.join("main.tex").is_file());
        assert!(!root.join(".git").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn linked_and_restricted_projects_are_never_given_a_repository() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("git-auto-init-linked");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        write_git_auto_init(true);
        let folders = tempfile::tempdir().unwrap();
        let folder = folders.path().join("thesis");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        assert!(!super::initialize_git_for_project(&linked.id).unwrap());
        assert!(!folder.join(".git").exists());
        let library = super::create_blank_project("Restricted copy".into()).unwrap();
        std::fs::remove_dir_all(git_dir_of(&library)).unwrap();
        let restricted = crate::trust::testing::restrict(&library);
        assert!(!super::initialize_git_for_project(&library).unwrap());
        assert!(!git_dir_of(&library).exists());
        drop(restricted);
        assert!(super::initialize_git_for_project(&library).unwrap());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn opening_a_project_initialises_git_only_while_the_setting_is_on() {
        use tauri::Manager as _;

        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("git-auto-init-open");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let app = tauri::test::mock_builder()
            .manage(crate::state::AppState::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let handle = app.handle().clone();
        let state = app.state::<crate::state::AppState>();
        let open = |project_id: &str| open_and_wait_for_git(&handle, &state, project_id);

        write_git_auto_init(false);
        let project_id = super::create_blank_project("Existing".into()).unwrap();
        assert!(!git_dir_of(&project_id).exists());
        assert_eq!(open(&project_id).unwrap().name, "Existing");
        assert!(!git_dir_of(&project_id).exists());

        write_git_auto_init(true);
        assert_eq!(open(&project_id).unwrap().name, "Existing");
        let git = git_dir_of(&project_id);
        assert!(git.is_dir());
        assert!(
            !git.join("refs")
                .join("heads")
                .read_dir()
                .unwrap()
                .any(|_| true),
            "opening a project must not commit"
        );
        open(&project_id).unwrap();
        assert!(git.is_dir());

        assert!(open("never-created-project").is_err());
        assert!(!crate::paths::projects_root()
            .unwrap()
            .join("never-created-project")
            .exists());
        super::initialize_git_for_project_quietly("never-created-project");
        assert!(!crate::paths::projects_root()
            .unwrap()
            .join("never-created-project")
            .exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn opening_records_when_each_kind_of_project_was_last_opened_without_touching_it() {
        use tauri::Manager as _;

        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("last-opened");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        write_git_auto_init(false);
        let app = tauri::test::mock_builder()
            .manage(crate::state::AppState::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let handle = app.handle().clone();
        let state = app.state::<crate::state::AppState>();
        let library = super::create_blank_project("Paper".into()).unwrap();
        let folder = test_dir("last-opened-folder");
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        let never = super::create_blank_project("Never opened".into()).unwrap();
        let library_dir = crate::paths::project_dir(&library).unwrap();
        let library_before = crate::linked_registry::folder_snapshot_for_test(&library_dir);
        let folder_before = crate::linked_registry::folder_snapshot_for_test(&folder);
        let listed_at = |project_id: &str| {
            super::list_projects_blocking()
                .unwrap()
                .into_iter()
                .find(|project| project.id == project_id)
                .unwrap()
                .last_opened_at
        };
        assert_eq!(listed_at(&library), 0.0);

        let started = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs_f64();
        for project_id in [&library, &linked.id] {
            open_and_wait_for_git(&handle, &state, project_id).unwrap();
        }

        assert!(listed_at(&library) >= started.floor());
        assert!(listed_at(&linked.id) >= started.floor());
        assert_eq!(listed_at(&never), 0.0);
        assert_eq!(
            crate::linked_registry::get(&linked.id)
                .unwrap()
                .unwrap()
                .last_opened_at as f64
                / 1000.0,
            listed_at(&linked.id)
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&library_dir),
            library_before
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&folder),
            folder_before
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
        std::fs::remove_dir_all(folder).unwrap();
    }

    fn backdate(path: &Path, seconds: u64) {
        std::fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(seconds))
            .unwrap();
    }

    fn modified_seconds(path: &Path) -> f64 {
        let modified = std::fs::symlink_metadata(path).unwrap().modified().unwrap();
        let millis = modified
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis();
        u64::try_from(millis).unwrap() as f64 / 1000.0
    }

    #[test]
    fn reopening_a_folder_from_its_card_keeps_its_main_and_lists_when_its_files_changed() {
        use tauri::Manager as _;

        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("linked-reopen");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        write_git_auto_init(false);
        let app = tauri::test::mock_builder()
            .manage(crate::state::AppState::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let handle = app.handle().clone();
        let state = app.state::<crate::state::AppState>();
        let thesis = test_dir("linked-reopen-thesis");
        std::fs::create_dir(thesis.join("paper")).unwrap();
        let main = thesis.join("paper").join("main.tex");
        std::fs::write(&main, "\\documentclass{article}").unwrap();
        backdate(&main, 3_600);
        let papers = test_dir("linked-reopen-papers");
        for part in ["alpha", "beta"] {
            std::fs::create_dir(papers.join(part)).unwrap();
            std::fs::write(
                papers.join(part).join("report.tex"),
                "\\documentclass{article}",
            )
            .unwrap();
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
        let thesis_link = crate::linked_registry::register_folder_for_test(&thesis);
        let papers_link = crate::linked_registry::register_folder_for_test(&papers);
        let thesis_before = crate::linked_registry::folder_snapshot_for_test(&thesis);
        let papers_before = crate::linked_registry::folder_snapshot_for_test(&papers);
        let listed = |project_id: &str| {
            super::list_projects_blocking()
                .unwrap()
                .into_iter()
                .find(|project| project.id == project_id)
                .unwrap()
        };
        assert_eq!(listed(&thesis_link.id).main_doc, "");

        let opened = open_and_wait_for_git(&handle, &state, &thesis_link.id).unwrap();
        open_and_wait_for_git(&handle, &state, &papers_link.id).unwrap();

        assert_eq!(opened.main_doc, "paper/main.tex");
        let thesis_info = listed(&thesis_link.id);
        assert_eq!(thesis_info.main_doc, "paper/main.tex");
        assert_eq!(thesis_info.updated_at, modified_seconds(&main));
        let papers_info = listed(&papers_link.id);
        assert_eq!(papers_info.main_doc, "");
        assert_eq!(papers_info.updated_at, modified_seconds(&papers));
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&thesis),
            thesis_before
        );
        assert_eq!(
            crate::linked_registry::folder_snapshot_for_test(&papers),
            papers_before
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
        std::fs::remove_dir_all(thesis).unwrap();
        std::fs::remove_dir_all(papers).unwrap();
    }

    #[test]
    fn a_folder_is_listed_as_updated_when_its_files_change_not_when_it_compiles() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("linked-changed");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let saved = test_dir("linked-changed-saved");
        let compiled = test_dir("linked-changed-compiled");
        let mut links = Vec::new();
        for folder in [&saved, &compiled] {
            std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
            let link = crate::linked_registry::register_folder_for_test(folder);
            crate::linked_registry::update(&link.id, |record| {
                record.last_opened_at = 4_102_444_800_000;
                Ok(())
            })
            .unwrap();
            links.push(link.id);
        }
        let listed_at = |project_id: &str| {
            super::list_projects_blocking()
                .unwrap()
                .into_iter()
                .find(|project| project.id == project_id)
                .unwrap()
                .updated_at
        };
        let before = [listed_at(&links[0]), listed_at(&links[1])];
        let started = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs_f64();

        tauri::async_runtime::block_on(super::write_project_file(
            links[0].clone(),
            "main.tex".into(),
            "\\documentclass{book}".into(),
            None,
            None,
        ))
        .unwrap();
        super::write_build_metadata(&links[1], 1, "xetex", None, 1);

        assert_eq!(before, [0.0, 0.0]);
        let changed_at = |project_id: &str| {
            crate::linked_registry::get(project_id)
                .unwrap()
                .unwrap()
                .changed_at
        };
        let saved_at = changed_at(&links[0]).expect("the save is recorded");
        assert!(saved_at as f64 / 1000.0 >= started.floor());
        assert_eq!(listed_at(&links[0]), saved_at as f64 / 1000.0);
        assert_eq!(changed_at(&links[1]), None);
        assert_eq!(listed_at(&links[1]), 0.0);
        assert_eq!(
            std::fs::read_to_string(saved.join("main.tex")).unwrap(),
            "\\documentclass{book}"
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
        std::fs::remove_dir_all(saved).unwrap();
        std::fs::remove_dir_all(compiled).unwrap();
    }

    #[test]
    fn repository_finalize_failure_rolls_back_the_owned_project_transaction() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("repository-finalize-failure");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("repository.zip");
        zip_with_member(&archive, "owner-repo/main.tex", b"\\documentclass{article}");
        let bytes = std::fs::read(&archive).unwrap();

        let error =
            import_project_zip_bytes_with("Research repository".into(), &bytes, |project_id| {
                let project = crate::paths::project_dir(project_id)?;
                std::fs::write(project.join("attach-started"), b"owned")
                    .map_err(|error| error.to_string())?;
                Err("injected repository attach failure".into())
            })
            .unwrap_err();

        assert!(error.contains("injected repository attach failure"));
        assert!(!std::fs::read_dir(crate::paths::projects_root().unwrap())
            .unwrap()
            .flatten()
            .any(|entry| !entry.file_name().to_string_lossy().starts_with('.')));
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn invalid_repository_archive_bytes_leave_no_staging_file() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("repository-bytes-invalid");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);

        assert!(import_project_zip_bytes("Broken repository".into(), b"not a zip").is_err());
        assert!(!std::fs::read_dir(crate::paths::projects_root().unwrap())
            .unwrap()
            .flatten()
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .starts_with(".oleafly-repository-import")));

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn repository_import_drops_case_variant_internal_restore_markers() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("repository-uppercase-internal");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let archive = data.join("repository.zip");
        let file = std::fs::File::create(&archive).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("owner-repo/main.tex", options).unwrap();
        zip.write_all(b"\\documentclass{article}").unwrap();
        zip.start_file("owner-repo/.OLEAFLY/checkpoint-restore-pending", options)
            .unwrap();
        zip.write_all(b"").unwrap();
        zip.start_file("owner-repo/.GIT/config", options).unwrap();
        zip.write_all(b"untrusted").unwrap();
        zip.finish().unwrap();
        let bytes = std::fs::read(&archive).unwrap();

        let project_id = import_project_zip_bytes("Safe import".into(), &bytes).unwrap();
        let project = crate::paths::project_dir(&project_id).unwrap();
        assert!(project.join("main.tex").is_file());
        let entries: Vec<String> = std::fs::read_dir(&project)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        assert!(!entries
            .iter()
            .any(|name| name == ".OLEAFLY" || name == ".GIT"));
        let git_config =
            std::fs::read_to_string(project.join(".git").join("config")).unwrap_or_default();
        assert!(
            !git_config.contains("untrusted"),
            "the archive's own Git metadata must never reach the project repository"
        );
        crate::worktree_lock::ProjectWorktreeLock::shared(&project_id).unwrap();

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn rel_slash_strips_root_and_forces_forward_slashes() {
        let root = Path::new("/proj");
        assert_eq!(rel_slash(root, &root.join("main.tex")), "main.tex");
        assert_eq!(
            rel_slash(root, &root.join("sections").join("intro.tex")),
            "sections/intro.tex"
        );
        let win_like = Path::new("/proj/sections\\intro.tex");
        assert_eq!(rel_slash(root, win_like), "sections/intro.tex");
    }

    #[test]
    fn mutation_paths_use_one_portable_normalized_wire_format() {
        assert_eq!(
            super::normalize_mutation_path("chapters/./one.tex", false).unwrap(),
            "chapters/one.tex"
        );
        assert!(super::normalize_mutation_path("../outside.tex", false).is_err());
        assert!(super::normalize_mutation_path("..\\outside.tex", false).is_err());
        assert!(super::normalize_mutation_path("chapters\\one.tex", false).is_err());
        assert!(super::normalize_mutation_path("", false).is_err());
        assert_eq!(super::normalize_mutation_path("./", true).unwrap(), "");
        assert!(super::refuse_internal_mutation_path("project.json".into(), true).is_err());
        assert!(super::refuse_internal_mutation_path(".git/config".into(), false).is_err());
        assert_eq!(
            super::refuse_internal_mutation_path("notes/project.json".into(), false).unwrap(),
            "notes/project.json"
        );
    }

    #[test]
    fn mutation_scopes_and_project_ids_alias_case_portably() {
        let upper_file = MutationScope::file("Chapters/Main.TEX".into());
        let lower_file = MutationScope::file("chapters/main.tex".into());
        let lower_parent = MutationScope::subtree("chapters".into());
        assert!(upper_file.intersects(&lower_file));
        assert!(upper_file.intersects(&lower_parent));

        let upper = super::project_mutation_coordinator("Portable-Project").unwrap();
        let lower = super::project_mutation_coordinator("portable-project").unwrap();
        assert!(Arc::ptr_eq(&upper, &lower));
    }

    #[test]
    fn coordinator_eviction_retains_a_fail_closed_generation_floor() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("mutation-coordinator-eviction");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("eviction-target");
        let stale_generation = super::project_mutation_generation(project_id.clone()).unwrap();
        let admission = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            Some(stale_generation),
        )
        .unwrap();
        let (_, committed_generation) = admission.run(|| Ok::<(), String>(())).unwrap();
        let before = Arc::downgrade(&super::project_mutation_coordinator(&project_id).unwrap());

        for index in 0..=super::MAX_COORDINATED_PROJECTS {
            let id = mutation_project_id(&format!("eviction-{index}"));
            super::project_mutation_generation(id).unwrap();
        }

        assert!(
            before.upgrade().is_none(),
            "the target coordinator was not evicted"
        );
        let after = super::project_mutation_coordinator(&project_id).unwrap();
        assert!(super::lock_unpoisoned(&after.state).committed_generation >= committed_generation);
        let stale = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("MAIN.TEX".into())],
            Some(stale_generation),
        )
        .unwrap();
        assert!(stale
            .run(|| Ok::<(), String>(()))
            .unwrap_err()
            .contains("mutation conflict"));

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn bounded_file_listing_enforces_result_entry_and_cancellation_limits() {
        let root = test_dir("bounded-list");
        for index in 0..8 {
            std::fs::write(root.join(format!("file-{index}.tex")), "body").unwrap();
        }
        let cancelled = std::sync::atomic::AtomicBool::new(false);
        let mut listing = super::BoundedFileList {
            entries: Vec::new(),
            scanned_entries: 0,
            truncated: false,
        };
        super::bounded_list_walk(
            &root,
            &root,
            &mut listing,
            super::FileListLimits {
                max_results: 3,
                max_entries: 5,
                deadline: std::time::Instant::now() + std::time::Duration::from_secs(1),
            },
            &cancelled,
            0,
        )
        .unwrap();
        assert_eq!(listing.entries.len(), 3);
        assert!(listing.scanned_entries <= 5);
        assert!(listing.truncated);

        cancelled.store(true, std::sync::atomic::Ordering::Release);
        let mut cancelled_listing = super::BoundedFileList {
            entries: Vec::new(),
            scanned_entries: 0,
            truncated: false,
        };
        super::bounded_list_walk(
            &root,
            &root,
            &mut cancelled_listing,
            super::FileListLimits {
                max_results: 100,
                max_entries: 100,
                deadline: std::time::Instant::now() + std::time::Duration::from_secs(1),
            },
            &cancelled,
            0,
        )
        .unwrap();
        assert!(cancelled_listing.entries.is_empty());
        assert!(cancelled_listing.truncated);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn project_search_never_reads_a_cloud_placeholder() {
        let root = test_dir("search-placeholder");
        std::fs::write(root.join("local.tex"), "needle\n").unwrap();
        std::fs::write(root.join("evicted.tex"), "needle\n").unwrap();
        crate::cloud_files::test_support::mark(&root.join("evicted.tex"));

        let mut hits: Vec<SearchHit> = Vec::new();
        super::search_walk("project", "Project", &root, &root, "needle", &mut hits, 0);
        let cancelled = std::sync::atomic::AtomicBool::new(false);
        let mut search = super::BoundedSearch {
            hits: Vec::new(),
            scanned_entries: 0,
            scanned_files: 0,
            scanned_bytes: 0,
            truncated: false,
        };
        super::bounded_search_walk(
            "project",
            "Project",
            &root,
            &root,
            "needle",
            &mut search,
            super::SearchLimits {
                max_results: 20,
                max_entries: 20,
                max_files: 20,
                max_file_bytes: 1024,
                max_total_bytes: 4096,
                deadline: std::time::Instant::now() + std::time::Duration::from_secs(5),
            },
            &cancelled,
            0,
        );
        std::fs::remove_dir_all(&root).unwrap();

        let paths =
            |hits: &[SearchHit]| hits.iter().map(|hit| hit.path.clone()).collect::<Vec<_>>();
        assert_eq!(paths(&hits), ["local.tex"]);
        assert_eq!(paths(&search.hits), ["local.tex"]);
        assert_eq!(search.scanned_bytes, "needle\n".len());
    }

    #[test]
    fn bounded_search_enforces_aggregate_result_and_byte_limits() {
        let root = test_dir("bounded-search");
        for index in 0..6 {
            std::fs::write(root.join(format!("file-{index}.tex")), "needle\n").unwrap();
        }
        let cancelled = std::sync::atomic::AtomicBool::new(false);
        let mut search = super::BoundedSearch {
            hits: Vec::new(),
            scanned_entries: 0,
            scanned_files: 0,
            scanned_bytes: 0,
            truncated: false,
        };
        super::bounded_search_walk(
            "project",
            "Project",
            &root,
            &root,
            "needle",
            &mut search,
            super::SearchLimits {
                max_results: 2,
                max_entries: 20,
                max_files: 20,
                max_file_bytes: 64,
                max_total_bytes: 64,
                deadline: std::time::Instant::now() + std::time::Duration::from_secs(1),
            },
            &cancelled,
            0,
        );
        assert_eq!(search.hits.len(), 2);
        assert!(search.scanned_files <= 2);
        assert!(search.scanned_bytes <= 64);
        assert!(search.truncated);

        let large = test_dir("bounded-search-bytes");
        std::fs::write(large.join("large.tex"), "needle".repeat(100)).unwrap();
        let mut byte_limited = super::BoundedSearch {
            hits: Vec::new(),
            scanned_entries: 0,
            scanned_files: 0,
            scanned_bytes: 0,
            truncated: false,
        };
        super::bounded_search_walk(
            "project",
            "Project",
            &large,
            &large,
            "needle",
            &mut byte_limited,
            super::SearchLimits {
                max_results: 20,
                max_entries: 20,
                max_files: 20,
                max_file_bytes: 1_024,
                max_total_bytes: 16,
                deadline: std::time::Instant::now() + std::time::Duration::from_secs(1),
            },
            &cancelled,
            0,
        );
        assert!(byte_limited.hits.is_empty());
        assert!(byte_limited.scanned_bytes <= 16);
        assert!(byte_limited.truncated);
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(large).unwrap();
    }

    #[test]
    fn bounded_search_truncates_previews() {
        let root = test_dir("bounded-search-preview");
        let long_line = format!("needle {}", "x".repeat(300));
        std::fs::write(root.join("doc.tex"), long_line).unwrap();
        let cancelled = std::sync::atomic::AtomicBool::new(false);
        let mut search = super::BoundedSearch {
            hits: Vec::new(),
            scanned_entries: 0,
            scanned_files: 0,
            scanned_bytes: 0,
            truncated: false,
        };
        super::bounded_search_walk(
            "project",
            "Project",
            &root,
            &root,
            "needle",
            &mut search,
            super::SearchLimits {
                max_results: 20,
                max_entries: 20,
                max_files: 20,
                max_file_bytes: 1_024,
                max_total_bytes: 1_024,
                deadline: std::time::Instant::now() + std::time::Duration::from_secs(1),
            },
            &cancelled,
            0,
        );
        assert_eq!(search.hits.len(), 1);
        assert_eq!(search.hits[0].preview.chars().count(), 160);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn search_walk_truncates_previews_and_caps_results() {
        let root = test_dir("search-unbounded");
        let long_line = format!("needle {}", "x".repeat(300));
        let mut source = String::new();
        for _ in 0..250 {
            source.push_str(&long_line);
            source.push('\n');
        }
        std::fs::write(root.join("doc.tex"), source).unwrap();
        let mut hits: Vec<SearchHit> = Vec::new();
        super::search_walk("project", "Project", &root, &root, "needle", &mut hits, 0);
        assert_eq!(hits.len(), 200);
        for hit in &hits {
            assert_eq!(hit.preview.chars().count(), 160);
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn paused_write_cannot_recreate_a_renamed_path_but_a_new_write_can() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("mutation-rename-tombstone");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let old = root.join("draft.tex");
        let new = root.join("final.tex");
        std::fs::write(&old, "original").unwrap();
        let project_id = mutation_project_id("rename");

        let stale_write = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("draft.tex".into())],
            None,
        )
        .unwrap();
        let rename = super::admit_mutation(
            &project_id,
            vec![
                MutationScope::subtree("draft.tex".into()),
                MutationScope::subtree("final.tex".into()),
            ],
            None,
        )
        .unwrap();
        rename
            .run(|| std::fs::rename(&old, &new).map_err(|error| error.to_string()))
            .unwrap();

        let error = stale_write
            .run(|| std::fs::write(&old, "stale").map_err(|error| error.to_string()))
            .unwrap_err();
        assert!(error.contains("mutation conflict"));
        assert!(
            !old.exists(),
            "the stale autosave must not recreate the source"
        );
        assert_eq!(std::fs::read_to_string(&new).unwrap(), "original");

        let corrective = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("draft.tex".into())],
            None,
        )
        .unwrap();
        corrective
            .run(|| std::fs::write(&old, "restored").map_err(|error| error.to_string()))
            .unwrap();
        assert_eq!(std::fs::read_to_string(&old).unwrap(), "restored");
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn paused_write_cannot_recreate_a_deleted_subtree() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("mutation-delete-tombstone");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let folder = root.join("chapters");
        let file = folder.join("one.tex");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(&file, "original").unwrap();
        let project_id = mutation_project_id("delete");

        let stale_write = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("chapters/one.tex".into())],
            None,
        )
        .unwrap();
        let delete = super::admit_mutation(
            &project_id,
            vec![MutationScope::subtree("chapters".into())],
            None,
        )
        .unwrap();
        delete
            .run(|| std::fs::remove_dir_all(&folder).map_err(|error| error.to_string()))
            .unwrap();

        let error = stale_write
            .run(|| {
                std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
                std::fs::write(&file, "stale").map_err(|error| error.to_string())
            })
            .unwrap_err();
        assert!(error.contains("mutation conflict"));
        assert!(!folder.exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    fn folder_listing(root: &Path) -> Vec<(String, u64)> {
        let mut entries = Vec::new();
        let mut pending = vec![root.to_path_buf()];
        while let Some(directory) = pending.pop() {
            for entry in std::fs::read_dir(&directory).unwrap() {
                let path = entry.unwrap().path();
                let metadata = std::fs::symlink_metadata(&path).unwrap();
                if metadata.is_dir() {
                    pending.push(path.clone());
                }
                entries.push((
                    rel_slash(root, &path),
                    if metadata.is_file() {
                        metadata.len()
                    } else {
                        0
                    },
                ));
            }
        }
        entries.sort();
        entries
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn recycling_a_linked_folder_is_refused_and_leaves_it_and_its_trust_untouched() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("recycle-linked");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let folder = test_dir("recycle-linked-folder");
        std::fs::write(folder.join("main.tex"), "keep").unwrap();
        std::fs::create_dir(folder.join("figures")).unwrap();
        std::fs::write(folder.join("figures").join("plot.pdf"), b"%PDF").unwrap();
        let before = folder_listing(&folder);
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        let trust_path = super::shell_escape_trust_path(&linked.id).unwrap();
        std::fs::write(&trust_path, b"{}").unwrap();
        let state = crate::state::AppState::default();

        let error = super::recycle_project_synchronized(&state, linked.id.clone())
            .await
            .unwrap_err();

        assert!(
            error.contains("\"code\":\"project.linked_not_recyclable\""),
            "{error}"
        );
        assert_eq!(folder_listing(&folder), before);
        assert!(trust_path.exists());
        assert!(!data.join("recycle-bin").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn duplicating_a_linked_folder_is_refused_without_reserving_a_project() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("duplicate-linked");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let folder = test_dir("duplicate-linked-folder");
        std::fs::write(folder.join("main.tex"), "keep").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);

        let error = duplicate_project(linked.id.clone(), "Copy".into())
            .await
            .unwrap_err();

        assert!(
            error.contains("\"code\":\"project.linked_not_duplicable\""),
            "{error}"
        );
        assert!(std::fs::read_dir(crate::paths::projects_root().unwrap())
            .unwrap()
            .next()
            .is_none());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn linked_folders_join_the_listing_from_the_registry_without_touching_them() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("listing-linked");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let library_dir = crate::paths::projects_root().unwrap().join("paper");
        std::fs::create_dir(&library_dir).unwrap();
        write_meta_at(
            &library_dir.join("project.json"),
            &ProjectMeta {
                name: "Paper".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        let folder = test_dir("listing-linked-folder");
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        let linked = crate::linked_registry::register_folder_for_test(&folder);
        let copied = crate::paths::projects_root().unwrap().join(&linked.id);
        std::fs::create_dir(&copied).unwrap();
        write_meta_at(
            &copied.join("project.json"),
            &ProjectMeta {
                name: "Hand copy".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        let removed_folder = test_dir("listing-linked-removed");
        let removed = crate::linked_registry::register_folder_for_test(&removed_folder);
        crate::linked_registry::update(&removed.id, |next| {
            next.removed_at = Some(1);
            Ok(())
        })
        .unwrap();
        std::fs::remove_dir_all(&folder).unwrap();

        let listed = super::list_projects_blocking().unwrap();

        let library =
            serde_json::to_value(listed.iter().find(|project| project.id == "paper").unwrap())
                .unwrap();
        assert_eq!(
            library["location"],
            serde_json::json!({ "kind": "library" })
        );
        let entries: Vec<_> = listed
            .iter()
            .filter(|project| project.id == linked.id)
            .collect();
        assert_eq!(entries.len(), 1);
        let entry = serde_json::to_value(entries[0]).unwrap();
        let basename = folder.file_name().unwrap().to_str().unwrap();
        assert_eq!(
            entry["name"],
            oleafly_core::project_title::cleaned_name(basename)
        );
        assert_eq!(entry["location"]["kind"], "linked");
        assert_eq!(entry["location"]["availability"], "unknown");
        assert!(entry["location"]["display_path"]
            .as_str()
            .unwrap()
            .ends_with(basename));
        assert!(!entries[0].has_preview);
        assert!(listed.iter().all(|project| project.id != removed.id));
        assert!(!folder.exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
        std::fs::remove_dir_all(removed_folder).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn global_search_covers_available_linked_folders_and_skips_missing_ones() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("search-linked");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let present = test_dir("search-linked-present");
        std::fs::write(present.join("chapter.tex"), "the needle is here").unwrap();
        let gone = test_dir("search-linked-gone");
        std::fs::write(gone.join("chapter.tex"), "another needle").unwrap();
        let present_link = crate::linked_registry::register_folder_for_test(&present);
        let gone_link = crate::linked_registry::register_folder_for_test(&gone);
        std::fs::remove_dir_all(&gone).unwrap();

        let hits = search_docs("needle".into()).await.unwrap();

        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].project_id, present_link.id);
        assert_eq!(hits[0].path, "chapter.tex");
        assert!(hits.iter().all(|hit| hit.project_id != gone_link.id));
        assert!(!present.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
        std::fs::remove_dir_all(present).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn recycling_a_missing_project_is_refused_with_a_typed_error() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("recycle-missing");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        crate::paths::projects_root().unwrap();
        let project_id = mutation_project_id("recycle-missing");
        let state = crate::state::AppState::default();

        let error = super::recycle_project_synchronized(&state, project_id.clone())
            .await
            .unwrap_err();

        assert!(error.contains("\"code\":\"project.not_found\""), "{error}");
        assert!(!data.join("recycle-bin").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn recycling_a_symlinked_project_is_refused_and_keeps_its_target() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("recycle-symlink");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let projects = crate::paths::projects_root().unwrap();
        let outside = data.join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("main.tex"), "keep").unwrap();
        let project_id = mutation_project_id("recycle-symlink");
        std::os::unix::fs::symlink(&outside, projects.join(&project_id)).unwrap();
        let state = crate::state::AppState::default();

        let error = super::recycle_project_synchronized(&state, project_id.clone())
            .await
            .unwrap_err();

        assert!(
            error.contains("\"code\":\"project.not_recyclable\""),
            "{error}"
        );
        assert_eq!(
            std::fs::read_to_string(outside.join("main.tex")).unwrap(),
            "keep"
        );
        assert!(std::fs::symlink_metadata(projects.join(&project_id))
            .unwrap()
            .file_type()
            .is_symlink());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn project_recycling_rejects_queued_and_late_writes_without_resurrection() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("project-delete-coordinator");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("delete-project");
        let project_dir = data.join("projects").join(&project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::write(project_dir.join("main.tex"), "original").unwrap();
        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Delete race".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        super::set_project_shell_escape_unlocked(&project_id, true, None).unwrap();
        let trust_path = super::shell_escape_trust_path(&project_id).unwrap();
        assert!(trust_path.is_file());

        let queued = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            None,
        )
        .unwrap();
        let state = crate::state::AppState::default();
        super::recycle_project_synchronized(&state, project_id.clone())
            .await
            .unwrap();
        assert!(!project_dir.exists());
        assert!(!trust_path.exists());

        let queued_error = queued
            .run(|| {
                let path = crate::sandbox::resolve(&project_id, "main.tex")?;
                std::fs::write(path, "stale").map_err(|error| error.to_string())
            })
            .unwrap_err();
        assert!(queued_error.contains("mutation conflict"));

        let late_error = super::write_project_file(
            project_id.clone(),
            "main.tex".into(),
            "late".into(),
            None,
            None,
        )
        .await
        .unwrap_err();
        assert!(late_error.contains("does not exist"));
        assert!(!project_dir.exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn edit_admitted_during_external_write_runs_after_the_committed_external_write() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("mutation-overlap");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let file = root.join("main.tex");
        std::fs::write(&file, "initial").unwrap();
        let project_id = mutation_project_id("overlap");
        let external = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            None,
        )
        .unwrap();
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let external_file = file.clone();
        let worker = std::thread::spawn(move || {
            external.run(|| {
                started_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                std::fs::write(&external_file, "external").map_err(|error| error.to_string())
            })
        });
        started_rx.recv().unwrap();

        let local = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            None,
        )
        .unwrap();
        release_tx.send(()).unwrap();
        let (_, external_generation) = worker.join().unwrap().unwrap();
        local
            .run(|| std::fs::write(&file, "local").map_err(|error| error.to_string()))
            .unwrap();
        assert!(external_generation > 0);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "local");
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn expected_generation_rejects_stale_overlap_and_allows_corrective_write() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("mutation-precondition");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let file = root.join("main.tex");
        let project_id = mutation_project_id("precondition");
        let baseline = super::project_mutation_generation(project_id.clone()).unwrap();

        let external = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            Some(baseline),
        )
        .unwrap();
        let (_, external_generation) = external
            .run(|| std::fs::write(&file, "external").map_err(|error| error.to_string()))
            .unwrap();

        let stale = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            Some(baseline),
        )
        .unwrap();
        assert!(stale
            .run(|| std::fs::write(&file, "stale").map_err(|error| error.to_string()))
            .unwrap_err()
            .contains("target changed"));

        let corrective = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            Some(external_generation),
        )
        .unwrap();
        corrective
            .run(|| std::fs::write(&file, "local").map_err(|error| error.to_string()))
            .unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "local");
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn mutation_admission_waits_for_a_cross_process_reader() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("mutation-cross-process-reader");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("cross-process-reader");
        let reader = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id).unwrap();
        let admission = super::admit_mutation(
            &project_id,
            vec![MutationScope::file("main.tex".into())],
            None,
        )
        .unwrap();
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (finished_tx, finished_rx) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            let result = admission.run(|| Ok::<(), String>(()));
            finished_tx.send(result).unwrap();
        });

        started_rx
            .recv_timeout(std::time::Duration::from_secs(1))
            .unwrap();
        assert!(finished_rx
            .recv_timeout(std::time::Duration::from_millis(100))
            .is_err());

        drop(reader);
        finished_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap()
            .unwrap();
        worker.join().unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn concurrent_main_document_change_and_parent_rename_do_not_lose_metadata() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("metadata-rename-race");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("metadata");
        let root = data.join("projects").join(&project_id);
        std::fs::create_dir_all(root.join("chapters")).unwrap();
        std::fs::write(root.join("chapters/main.tex"), "main").unwrap();
        std::fs::write(root.join("alternate.tex"), "alternate").unwrap();
        write_meta_at(
            &root.join("project.json"),
            &ProjectMeta {
                name: "Race".into(),
                main_doc: "chapters/main.tex".into(),
                engine: "xetex".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();

        let coordinator = super::project_mutation_coordinator(&project_id).unwrap();
        let held = super::lock_unpoisoned(&coordinator.metadata);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let rename_id = project_id.clone();
        let rename_ready = ready_tx.clone();
        let rename = std::thread::spawn(move || {
            rename_ready.send(()).unwrap();
            super::rename_file_blocking(rename_id, "chapters".into(), "moved".into(), None, None)
        });
        let main_id = project_id.clone();
        let main = std::thread::spawn(move || {
            ready_tx.send(()).unwrap();
            set_main_doc_unlocked(main_id, "alternate.tex".into())
        });
        ready_rx.recv().unwrap();
        ready_rx.recv().unwrap();
        drop(held);

        rename.join().unwrap().unwrap();
        main.join().unwrap().unwrap();
        let meta = super::read_meta(&project_id).unwrap();
        assert_eq!(meta.main_doc, "alternate.tex");
        assert!(root.join("moved/main.tex").is_file());
        assert!(!root.join("chapters").exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn repeated_copy_uses_portable_names_without_overwriting() {
        let root = test_dir("copy-repeat");
        let source = root.join("draft.tex");
        let requested = root.join("draft copy.tex");
        std::fs::write(&source, "original").unwrap();
        std::fs::write(&requested, "existing copy").unwrap();

        let first = copy_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &source,
            &requested,
        )
        .unwrap();
        let second = copy_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &source,
            &requested,
        )
        .unwrap();

        assert_eq!(first, "draft copy 2.tex");
        assert_eq!(second, "draft copy 3.tex");
        assert_eq!(
            std::fs::read_to_string(&requested).unwrap(),
            "existing copy"
        );
        assert_eq!(
            std::fs::read_to_string(root.join(&first)).unwrap(),
            "original"
        );
        assert_eq!(
            std::fs::read_to_string(root.join(&second)).unwrap(),
            "original"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn concurrent_copy_requests_publish_distinct_complete_files() {
        let root = Arc::new(test_dir("copy-concurrent"));
        let source = root.join("draft.tex");
        let requested = root.join("draft copy.tex");
        let payload = "complete payload".repeat(8_192);
        std::fs::write(&source, &payload).unwrap();
        let mut workers = Vec::new();
        for _ in 0..6 {
            let root = Arc::clone(&root);
            let source = source.clone();
            let requested = requested.clone();
            workers.push(std::thread::spawn(move || {
                copy_path_in_project(
                    crate::project_location::ProjectKind::Library,
                    &root,
                    &source,
                    &requested,
                )
                .unwrap()
            }));
        }
        let mut destinations: Vec<String> = workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .collect();
        destinations.sort();
        destinations.dedup();
        assert_eq!(destinations.len(), 6);
        for destination in destinations {
            assert_eq!(
                std::fs::read_to_string(root.join(destination)).unwrap(),
                payload
            );
        }
        std::fs::remove_dir_all(root.as_path()).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn copy_and_import_commands_share_authoritative_destination_generation() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("coordinated-copy-import");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("copy-import");
        let project = data.join("projects").join(&project_id);
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("draft.tex"), "draft").unwrap();
        let external = data.join("external.tex");
        std::fs::write(&external, "external").unwrap();
        let baseline = super::project_mutation_generation(project_id.clone()).unwrap();

        let copied = super::copy_file(
            project_id.clone(),
            "draft.tex".into(),
            "draft copy.tex".into(),
            Some(baseline),
        )
        .await
        .unwrap();
        assert_eq!(copied.path, "draft copy.tex");
        assert!(copied.generation > baseline);

        let imported = super::import_project_paths(
            project_id.clone(),
            String::new(),
            vec![external.to_string_lossy().into_owned()],
            Some(copied.generation),
        )
        .await
        .unwrap();
        assert_eq!(imported.paths, ["external.tex"]);
        assert!(imported.generation > copied.generation);
        assert_eq!(
            std::fs::read_to_string(project.join("external.tex")).unwrap(),
            "external"
        );

        let stale = super::copy_file(
            project_id,
            "draft.tex".into(),
            "another.tex".into(),
            Some(baseline),
        )
        .await
        .unwrap_err();
        assert!(stale.contains("mutation conflict"));
        assert!(!project.join("another.tex").exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn deep_copy_fails_explicitly_and_removes_its_partial_stage() {
        let root = test_dir("copy-depth");
        let source = root.join("deep");
        let mut cursor = source.clone();
        std::fs::create_dir(&cursor).unwrap();
        for index in 0..64 {
            cursor = cursor.join(format!("d{index}"));
            std::fs::create_dir(&cursor).unwrap();
        }
        std::fs::write(cursor.join("leaf.txt"), "leaf").unwrap();
        let requested = root.join("deep copy");

        let error = copy_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &source,
            &requested,
        )
        .unwrap_err();

        assert!(error.contains("maximum folder depth"));
        assert!(!requested.exists());
        assert!(std::fs::read_dir(&root)
            .unwrap()
            .flatten()
            .all(|entry| !entry
                .file_name()
                .to_string_lossy()
                .starts_with(".oleafly-copy")));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn multi_source_import_preflights_every_source_before_mutating() {
        let project = test_dir("import-preflight-project");
        let destination = project.join("imports");
        std::fs::create_dir(&destination).unwrap();
        let sources = test_dir("import-preflight-sources");
        let valid = sources.join("valid.txt");
        std::fs::write(&valid, "valid").unwrap();
        let missing = sources.join("missing.txt");

        let error = import_paths_transactional(&library(&project), &destination, &[valid, missing])
            .unwrap_err();

        assert!(error.contains("cannot read"));
        assert_eq!(std::fs::read_dir(&destination).unwrap().count(), 0);
        assert!(!project.join(".oleafly").exists());
        std::fs::remove_dir_all(project).unwrap();
        std::fs::remove_dir_all(sources).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn import_rejects_nested_symlinks_before_staging_any_source() {
        let project = test_dir("import-symlink-project");
        let destination = project.join("imports");
        std::fs::create_dir(&destination).unwrap();
        let sources = test_dir("import-symlink-sources");
        let safe = sources.join("safe.txt");
        let folder = sources.join("folder");
        std::fs::write(&safe, "safe").unwrap();
        std::fs::create_dir(&folder).unwrap();
        std::os::unix::fs::symlink(&safe, folder.join("link.txt")).unwrap();

        let error = import_paths_transactional(&library(&project), &destination, &[safe, folder])
            .unwrap_err();

        assert!(error.contains("symlink"));
        assert_eq!(std::fs::read_dir(&destination).unwrap().count(), 0);
        assert!(!project.join(".oleafly").exists());
        std::fs::remove_dir_all(project).unwrap();
        std::fs::remove_dir_all(sources).unwrap();
    }

    #[test]
    fn multi_source_import_rolls_back_an_injected_publish_failure() {
        let project = test_dir("import-rollback-project");
        let destination = project.join("imports");
        std::fs::create_dir(&destination).unwrap();
        let sources = test_dir("import-rollback-sources");
        let first = sources.join("first.txt");
        let second = sources.join("second.txt");
        std::fs::write(&first, "first").unwrap();
        std::fs::write(&second, "second").unwrap();
        let mut publishes = 0;

        let error = import_paths_transactional_with(
            &library(&project),
            &destination,
            &[first, second],
            &mut |from, to| {
                publishes += 1;
                if publishes == 2 {
                    Err(std::io::Error::other("injected publish failure"))
                } else {
                    rename_exclusive(from, to)
                }
            },
        )
        .unwrap_err();

        assert!(error.contains("rolled back"));
        assert_eq!(std::fs::read_dir(&destination).unwrap().count(), 0);
        std::fs::remove_dir_all(project).unwrap();
        std::fs::remove_dir_all(sources).unwrap();
    }

    #[test]
    fn import_names_are_reserved_case_insensitively_across_the_batch() {
        let project = test_dir("import-portable-project");
        let destination = project.join("imports");
        std::fs::create_dir(&destination).unwrap();
        let sources = test_dir("import-portable-sources");
        let left = sources.join("left");
        let right = sources.join("right");
        std::fs::create_dir(&left).unwrap();
        std::fs::create_dir(&right).unwrap();
        let first = left.join("Paper.tex");
        let second = right.join("paper.tex");
        std::fs::write(&first, "first").unwrap();
        std::fs::write(&second, "second").unwrap();

        let imported =
            import_paths_transactional(&library(&project), &destination, &[first, second]).unwrap();

        assert_eq!(imported, ["imports/Paper.tex", "imports/paper (2).tex"]);
        assert_eq!(
            std::fs::read_to_string(destination.join("Paper.tex")).unwrap(),
            "first"
        );
        assert_eq!(
            std::fs::read_to_string(destination.join("paper (2).tex")).unwrap(),
            "second"
        );
        std::fs::remove_dir_all(project).unwrap();
        std::fs::remove_dir_all(sources).unwrap();
    }

    #[test]
    fn converted_pdf_figure_deserializes_the_frontend_ipc_contract() {
        let figure: PdfConversionFigure = serde_json::from_value(serde_json::json!({
            "name": "figure.png",
            "dataBase64": "AQID"
        }))
        .unwrap();

        assert_eq!(figure.name, "figure.png");
        assert_eq!(figure.data_base64, "AQID");
    }

    #[test]
    fn converted_pdf_project_is_published_only_after_every_payload_is_valid() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("converted-project");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);

        let id = create_project_from_pdf_conversion_blocking(
            "Imported".into(),
            "\\documentclass{article}\\begin{document}Ready\\end{document}".into(),
            vec![PdfConversionFigure {
                name: "figure.png".into(),
                data_base64: "AQID".into(),
            }],
        )
        .unwrap();
        let project = data.join("projects").join(&id);
        assert!(project.join("project.json").is_file());
        assert!(project.join("main.tex").is_file());
        assert_eq!(
            std::fs::read(project.join("assets").join("figure.png")).unwrap(),
            [1, 2, 3]
        );

        let visible_before = std::fs::read_dir(data.join("projects")).unwrap().count();
        let error = create_project_from_pdf_conversion_blocking(
            "Broken".into(),
            "partial".into(),
            vec![PdfConversionFigure {
                name: "bad.png".into(),
                data_base64: "not base64".into(),
            }],
        )
        .unwrap_err();
        assert!(error.contains("invalid figure data"));
        assert_eq!(
            std::fs::read_dir(data.join("projects")).unwrap().count(),
            visible_before
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn failed_deep_zip_export_preserves_the_existing_artifact() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("zip-depth");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "deep-project";
        let project = data.join("projects").join(project_id);
        let mut cursor = project.clone();
        std::fs::create_dir_all(&cursor).unwrap();
        for index in 0..64 {
            cursor = cursor.join(format!("d{index}"));
            std::fs::create_dir(&cursor).unwrap();
        }
        std::fs::write(cursor.join("leaf.txt"), "leaf").unwrap();
        let destination = data.join("existing.zip");
        std::fs::write(&destination, b"previous archive").unwrap();
        crate::path_grants::grant(crate::path_grants::Access::Save, &destination);

        let error = write_project_zip(
            project_id.into(),
            destination.to_string_lossy().into_owned(),
        )
        .await
        .unwrap_err();

        assert!(error.contains("project.too_deep"), "{error}");
        assert_eq!(std::fs::read(&destination).unwrap(), b"previous archive");
        assert_eq!(
            std::fs::read_dir(&data)
                .unwrap()
                .flatten()
                .filter(|entry| { entry.file_name().to_string_lossy().contains(".oleafly-") })
                .count(),
            0
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn zip_export_rejects_a_project_owned_destination_before_staging() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("zip-export-destination");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "zip-export";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(&project).unwrap();
        let destination = project.join("main.tex");
        std::fs::write(&destination, "source").unwrap();
        crate::path_grants::grant(crate::path_grants::Access::Save, &destination);

        let error = write_project_zip(
            project_id.into(),
            destination.to_string_lossy().into_owned(),
        )
        .await
        .unwrap_err();
        assert_eq!(
            crate::app_error::english(&error).as_deref(),
            Some("Choose an export destination outside this project.")
        );
        assert_eq!(std::fs::read_to_string(&destination).unwrap(), "source");

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    fn zip_entries(path: &std::path::Path) -> std::collections::BTreeMap<String, String> {
        let file = std::fs::File::open(path).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let mut entries = std::collections::BTreeMap::new();
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).unwrap();
            if entry.is_dir() {
                continue;
            }
            let mut text = String::new();
            std::io::Read::read_to_string(&mut entry, &mut text).unwrap();
            entries.insert(entry.name().unwrap().into_owned(), text);
        }
        entries
    }

    #[test]
    fn export_history_stays_out_of_the_shared_project_file() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("export-history-private");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "export-history";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("main.tex"), "source").unwrap();
        std::fs::write(
            project.join("project.json"),
            serde_json::json!({ "name": "Paper", "main_doc": "main.tex", "engine": "latex" })
                .to_string(),
        )
        .unwrap();

        super::record_pdf_export(project_id.into(), "/Users/ada/Desktop/paper.pdf".into()).unwrap();

        let manifest: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(project.join("project.json")).unwrap())
                .unwrap();
        assert!(manifest.get("exports").is_none());
        let history = super::project_export_history(project_id, &[]);
        assert_eq!(
            history
                .iter()
                .map(|record| (record.filename.as_str(), record.path.as_str()))
                .collect::<Vec<_>>(),
            [("paper.pdf", "/Users/ada/Desktop/paper.pdf")]
        );
        assert!(project
            .join(crate::project_location::LIBRARY_STATE_DIR)
            .join("exports.json")
            .is_file());
    }

    #[test]
    fn an_older_project_file_keeps_its_export_history_and_drops_the_paths() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("export-history-legacy");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "export-legacy";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("main.tex"), "source").unwrap();
        std::fs::write(
            project.join("project.json"),
            serde_json::json!({
                "name": "Paper",
                "main_doc": "main.tex",
                "engine": "latex",
                "exports": [{ "date": 1.0, "filename": "a.docx", "path": "/Users/ada/OleaflyDemo/a.docx" }],
            })
            .to_string(),
        )
        .unwrap();

        let meta = read_meta(project_id).unwrap();
        assert_eq!(
            super::project_export_history(project_id, &meta.exports).len(),
            1
        );
        super::write_meta(project_id, &meta).unwrap();

        let written = std::fs::read_to_string(project.join("project.json")).unwrap();
        assert!(!written.contains("OleaflyDemo"));
        let reread = read_meta(project_id).unwrap();
        assert!(reread.exports.is_empty());
        assert_eq!(
            super::project_export_history(project_id, &reread.exports)
                .iter()
                .map(|record| record.filename.as_str())
                .collect::<Vec<_>>(),
            ["a.docx"]
        );
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn zip_export_leaves_past_export_paths_out_of_the_library_manifest() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("zip-export-manifest");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "zip-manifest";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(project.join("chapters")).unwrap();
        std::fs::write(project.join("main.tex"), "source").unwrap();
        std::fs::write(project.join("chapters").join("project.json"), "{\"own\":1}").unwrap();
        std::fs::write(
            project.join("project.json"),
            serde_json::json!({
                "name": "Paper",
                "main_doc": "main.tex",
                "engine": "typst",
                "forked_from": "Earlier paper",
                "exports": [{ "date": 1.0, "filename": "a.pdf", "path": "/Users/ada/Desktop/a.pdf" }],
            })
            .to_string(),
        )
        .unwrap();
        let outside = tempfile::tempdir().unwrap();
        let destination = outside.path().join("paper.zip");
        crate::path_grants::grant(crate::path_grants::Access::Save, &destination);

        let report = write_project_zip(
            project_id.into(),
            destination.to_string_lossy().into_owned(),
        )
        .await
        .unwrap();

        assert_eq!(report.skipped_links, 0);
        let entries = zip_entries(&destination);
        let manifest: serde_json::Value = serde_json::from_str(&entries["project.json"]).unwrap();
        assert_eq!(manifest["exports"], serde_json::json!([]));
        assert!(manifest.get("forked_from").is_none());
        assert_eq!(manifest["engine"], "typst");
        assert_eq!(manifest["main_doc"], "main.tex");
        assert_eq!(entries["chapters/project.json"], "{\"own\":1}");
        assert_eq!(entries["main.tex"], "source");

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn zip_export_counts_the_links_it_leaves_out() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("zip-export-links");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "zip-links";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("main.tex"), "source").unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("figure.png"), "figure").unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("figure.png"),
            project.join("figure.png"),
        )
        .unwrap();
        std::os::unix::fs::symlink(outside.path(), project.join("figures")).unwrap();
        let destination = outside.path().join("paper.zip");
        crate::path_grants::grant(crate::path_grants::Access::Save, &destination);

        let report = write_project_zip(
            project_id.into(),
            destination.to_string_lossy().into_owned(),
        )
        .await
        .unwrap();

        assert_eq!(report.skipped_links, 2);
        assert_eq!(
            zip_entries(&destination).keys().collect::<Vec<_>>(),
            vec!["main.tex"]
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn adding_missing_files_writes_new_ones_and_keeps_what_is_there() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("add-missing-files");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Add Missing".into()).unwrap();
        let dir = crate::paths::project_dir(&project_id).unwrap();
        std::fs::create_dir_all(dir.join("fonts")).unwrap();
        std::fs::write(dir.join("fonts/Kept.ttf"), b"mine").unwrap();
        std::fs::write(dir.join("fonts/case.TTF"), b"mine").unwrap();
        let files = vec![
            ("fonts/Kept.ttf".to_string(), b"pack".to_vec()),
            ("fonts/Case.ttf".to_string(), b"pack".to_vec()),
            ("fonts/New.ttf".to_string(), b"pack".to_vec()),
            ("New.fontspec".to_string(), b"shim".to_vec()),
        ];

        let written = super::add_missing_project_files(&project_id, &files).unwrap();
        assert_eq!(written, ["fonts/New.ttf", "New.fontspec"]);
        assert_eq!(std::fs::read(dir.join("fonts/Kept.ttf")).unwrap(), b"mine");
        assert_eq!(std::fs::read(dir.join("fonts/New.ttf")).unwrap(), b"pack");
        assert_eq!(std::fs::read(dir.join("New.fontspec")).unwrap(), b"shim");
        assert!(super::add_missing_project_files(&project_id, &files)
            .unwrap()
            .is_empty());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn adding_missing_files_never_writes_through_a_link() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("add-missing-links");
        let outside = test_dir("add-missing-outside");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Add Links".into()).unwrap();
        let dir = crate::paths::project_dir(&project_id).unwrap();
        std::os::unix::fs::symlink(
            outside.join("planted.fontspec"),
            dir.join("Planted.fontspec"),
        )
        .unwrap();

        let written = super::add_missing_project_files(
            &project_id,
            &[("Planted.fontspec".to_string(), b"shim".to_vec())],
        )
        .unwrap();
        assert!(written.is_empty());
        assert!(!outside.join("planted.fontspec").exists());

        std::os::unix::fs::symlink(&outside, dir.join("fonts")).unwrap();
        assert!(super::add_missing_project_files(
            &project_id,
            &[("fonts/Escape.ttf".to_string(), b"pack".to_vec())],
        )
        .is_err());
        assert!(!outside.join("Escape.ttf").exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn create_file_command_round_trips_conflict_and_keep_both() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("create-command-roundtrip");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Create Command".into()).unwrap();

        let created =
            super::create_file(project_id.clone(), "notes.tex".into(), false, None, None).unwrap();
        assert!(
            matches!(created, CreateFileResult::Created { ref path, .. } if path == "notes.tex")
        );

        let conflict =
            super::create_file(project_id.clone(), "notes.tex".into(), false, None, None).unwrap();
        assert!(matches!(
            conflict,
            CreateFileResult::Conflict { ref suggested_destination, .. }
                if suggested_destination == "notes (2).tex"
        ));

        let kept = super::create_file(
            project_id.clone(),
            "notes.tex".into(),
            false,
            Some(FileConflictStrategy::KeepBoth),
            None,
        )
        .unwrap();
        assert!(
            matches!(kept, CreateFileResult::Created { ref path, .. } if path == "notes (2).tex")
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn create_conflicts_with_a_case_variant_sibling_on_any_platform() {
        let root = test_dir("create-case-conflict");
        std::fs::write(root.join("Paper.tex"), "published").unwrap();

        let result = create_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &root.join("paper.tex"),
            "paper.tex",
            false,
            FileConflictStrategy::Error,
        )
        .unwrap();

        assert_eq!(
            result,
            CreateFileResult::Conflict {
                destination: "paper.tex".into(),
                suggested_destination: "paper (2).tex".into(),
                generation: 0,
            }
        );
        assert_eq!(
            std::fs::read_to_string(root.join("Paper.tex")).unwrap(),
            "published"
        );
        assert!(!root.join("paper (2).tex").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn create_conflict_is_non_destructive_for_an_exact_existing_file() {
        let root = test_dir("create-exact-conflict");
        std::fs::write(root.join("notes.tex"), "keep me").unwrap();

        let result = create_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &root.join("notes.tex"),
            "notes.tex",
            false,
            FileConflictStrategy::Error,
        )
        .unwrap();

        assert!(matches!(result, CreateFileResult::Conflict { .. }));
        assert_eq!(
            std::fs::read_to_string(root.join("notes.tex")).unwrap(),
            "keep me"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn create_keep_both_writes_the_suggested_sibling() {
        let root = test_dir("create-keep-both");
        std::fs::write(root.join("notes.tex"), "keep me").unwrap();

        let result = create_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &root.join("notes.tex"),
            "notes.tex",
            false,
            FileConflictStrategy::KeepBoth,
        )
        .unwrap();

        assert_eq!(
            result,
            CreateFileResult::Created {
                path: "notes (2).tex".into(),
                generation: 0,
            }
        );
        assert!(root.join("notes (2).tex").is_file());
        assert_eq!(
            std::fs::read_to_string(root.join("notes.tex")).unwrap(),
            "keep me"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn create_never_replaces_an_existing_entry() {
        let root = test_dir("create-no-replace");
        std::fs::write(root.join("notes.tex"), "keep me").unwrap();

        let result = create_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &root.join("notes.tex"),
            "notes.tex",
            false,
            FileConflictStrategy::Replace,
        );

        assert!(result.is_err());
        assert_eq!(
            std::fs::read_to_string(root.join("notes.tex")).unwrap(),
            "keep me"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creating_an_existing_folder_reports_a_structured_conflict() {
        let root = test_dir("create-dir-conflict");
        std::fs::create_dir(root.join("figures")).unwrap();

        let result = create_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &root.join("figures"),
            "figures",
            true,
            FileConflictStrategy::Error,
        )
        .unwrap();

        assert!(
            matches!(result, CreateFileResult::Conflict { .. }),
            "an existing folder is a taken name, not a silent merge"
        );
        assert!(root.join("figures").is_dir());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn keep_both_survives_the_suggested_name_also_being_taken() {
        let root = test_dir("create-suggestion-taken");
        std::fs::write(root.join("notes.tex"), "original").unwrap();
        std::fs::write(root.join("notes (2).tex"), "already claimed").unwrap();

        let result = create_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &root.join("notes.tex"),
            "notes.tex",
            false,
            FileConflictStrategy::KeepBoth,
        )
        .unwrap();

        assert_eq!(
            result,
            CreateFileResult::Created {
                path: "notes (3).tex".into(),
                generation: 0,
            }
        );
        assert_eq!(
            std::fs::read_to_string(root.join("notes (2).tex")).unwrap(),
            "already claimed"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creating_a_folder_conflicts_with_a_case_variant_entry() {
        let root = test_dir("create-dir-case-conflict");
        std::fs::write(root.join("Results"), "a file").unwrap();

        let result = create_path_in_project(
            crate::project_location::ProjectKind::Library,
            &root,
            &root.join("results"),
            "results",
            true,
            FileConflictStrategy::Error,
        )
        .unwrap();

        assert!(matches!(result, CreateFileResult::Conflict { .. }));
        assert_eq!(
            std::fs::read_to_string(root.join("Results")).unwrap(),
            "a file"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn names_windows_cannot_store_are_refused_with_the_name() {
        for (path, name) in [
            ("figures/fig:1.tex", "fig:1.tex"),
            ("what?.tex", "what?.tex"),
            ("chapters/notes.", "notes."),
            ("aux.tex", "aux.tex"),
            ("a|b/main.tex", "a|b"),
        ] {
            let error = refuse_name_windows_cannot_store(path).unwrap_err();
            let error: serde_json::Value =
                serde_json::from_str(error.strip_prefix("@oleafly/error:").unwrap()).unwrap();
            assert_eq!(error["code"], "project.name_not_allowed_windows");
            assert_eq!(error["params"]["name"], name);
        }
        let long_chinese_name = format!("章节/{}.tex", "引".repeat(100));
        for path in ["main.tex", "a\\b.tex", ".latexmkrc", &long_chinese_name] {
            assert_eq!(refuse_name_windows_cannot_store(path), Ok(()), "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_file_with_a_name_windows_cannot_store_is_never_created() {
        let error =
            crate::project::create_file("missing".into(), "fig:1.tex".into(), false, None, None)
                .err();
        assert!(error.is_some_and(|error| error.contains("project.name_not_allowed_windows")));
        let error = crate::project::rename_file_blocking(
            "missing".into(),
            "main.tex".into(),
            "fig:1.tex".into(),
            None,
            None,
        )
        .err();
        assert!(error.is_some_and(|error| error.contains("project.name_not_allowed_windows")));
    }

    #[test]
    fn rename_conflict_is_non_destructive_and_suggests_a_portable_name() {
        let root = test_dir("rename-conflict");
        let src = root.join("draft.tex");
        let dst = root.join("paper.tex");
        std::fs::write(&src, "new draft").unwrap();
        std::fs::write(&dst, "published").unwrap();

        let result = rename_path_in_project(
            &library(&root),
            &src,
            &dst,
            "paper.tex",
            FileConflictStrategy::Error,
        )
        .unwrap();

        assert_eq!(
            result,
            RenameFileResult::Conflict {
                destination: "paper.tex".into(),
                suggested_destination: "paper (2).tex".into(),
                generation: 0,
            }
        );
        assert_eq!(std::fs::read_to_string(src).unwrap(), "new draft");
        assert_eq!(std::fs::read_to_string(dst).unwrap(), "published");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn main_document_file_rename_is_persisted_for_restart() {
        let root = test_dir("rename-main-file");
        let src = root.join("draft.tex");
        let dst = root.join("final.tex");
        std::fs::write(&src, "document").unwrap();
        let meta = ProjectMeta {
            main_doc: "draft.tex".into(),
            engine: "xetex".into(),
            ..ProjectMeta::default()
        };
        write_meta_at(&root.join("project.json"), &meta).unwrap();

        let result = super::rename_path_and_update_meta(
            &library(&root),
            &src,
            &dst,
            "final.tex",
            FileConflictStrategy::Error,
            meta,
        )
        .unwrap();

        assert!(matches!(
            result,
            RenameFileResult::Renamed { ref path, .. } if path == "final.tex"
        ));
        let restarted: ProjectMeta =
            serde_json::from_str(&std::fs::read_to_string(root.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(restarted.main_doc, "final.tex");
        assert!(dst.is_file());
        assert!(!src.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn parent_rename_persists_collision_resolved_main_document_path() {
        let root = test_dir("rename-main-parent");
        let src = root.join("chapters");
        let requested = root.join("renamed");
        std::fs::create_dir(&src).unwrap();
        std::fs::write(src.join("main.tex"), "document").unwrap();
        std::fs::create_dir(&requested).unwrap();
        let meta = ProjectMeta {
            main_doc: "chapters/main.tex".into(),
            engine: "xetex".into(),
            ..ProjectMeta::default()
        };
        write_meta_at(&root.join("project.json"), &meta).unwrap();

        let result = super::rename_path_and_update_meta(
            &library(&root),
            &src,
            &requested,
            "renamed",
            FileConflictStrategy::KeepBoth,
            meta,
        )
        .unwrap();

        assert!(matches!(
            result,
            RenameFileResult::Renamed { ref path, .. } if path == "renamed (2)"
        ));
        let restarted: ProjectMeta =
            serde_json::from_str(&std::fs::read_to_string(root.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(restarted.main_doc, "renamed (2)/main.tex");
        assert!(root.join("renamed (2)/main.tex").is_file());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn case_only_main_document_rename_is_persisted() {
        let root = test_dir("rename-main-case");
        let src = root.join("Paper.tex");
        let dst = root.join("paper.tex");
        std::fs::write(&src, "document").unwrap();
        let meta = ProjectMeta {
            main_doc: "Paper.tex".into(),
            engine: "xetex".into(),
            ..ProjectMeta::default()
        };
        write_meta_at(&root.join("project.json"), &meta).unwrap();

        super::rename_path_and_update_meta(
            &library(&root),
            &src,
            &dst,
            "paper.tex",
            FileConflictStrategy::Error,
            meta,
        )
        .unwrap();

        let restarted: ProjectMeta =
            serde_json::from_str(&std::fs::read_to_string(root.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(restarted.main_doc, "paper.tex");
        assert!(dst.is_file());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_main_document_metadata_commit_rolls_back_the_move() {
        let root = test_dir("rename-main-rollback");
        let src = root.join("draft.tex");
        let dst = root.join("final.tex");
        std::fs::write(&src, "document").unwrap();
        std::fs::create_dir(root.join("project.json")).unwrap();
        let meta = ProjectMeta {
            main_doc: "draft.tex".into(),
            engine: "xetex".into(),
            ..ProjectMeta::default()
        };

        let error = super::rename_path_and_update_meta(
            &library(&root),
            &src,
            &dst,
            "final.tex",
            FileConflictStrategy::Error,
            meta,
        )
        .unwrap_err();

        assert!(error.contains("rolled back"));
        assert!(src.is_file());
        assert!(!dst.exists());
        assert_eq!(std::fs::read_to_string(src).unwrap(), "document");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn main_document_delete_guard_is_segment_aware() {
        assert!(super::deletion_removes_main_document(
            "chapters/main.tex",
            "chapters/main.tex"
        ));
        assert!(super::deletion_removes_main_document(
            "chapters/main.tex",
            "chapters"
        ));
        assert!(!super::deletion_removes_main_document(
            "chapters-old/main.tex",
            "chapters"
        ));
        assert!(!super::deletion_removes_main_document(
            "chapters/main.tex",
            "chapter"
        ));
    }

    #[test]
    fn keep_both_never_merges_or_overwrites_the_destination() {
        let root = test_dir("rename-keep-both");
        let src = root.join("draft.tex");
        let dst = root.join("paper.tex");
        std::fs::write(&src, "new draft").unwrap();
        std::fs::write(&dst, "published").unwrap();

        let result = rename_path_in_project(
            &library(&root),
            &src,
            &dst,
            "paper.tex",
            FileConflictStrategy::KeepBoth,
        )
        .unwrap();

        assert_eq!(
            result,
            RenameFileResult::Renamed {
                path: "paper (2).tex".into(),
                generation: 0,
            }
        );
        assert!(!src.exists());
        assert_eq!(std::fs::read_to_string(dst).unwrap(), "published");
        assert_eq!(
            std::fs::read_to_string(root.join("paper (2).tex")).unwrap(),
            "new draft"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn replace_stages_the_old_destination_before_moving_the_source() {
        let root = test_dir("rename-replace");
        let src = root.join("draft.tex");
        let dst = root.join("paper.tex");
        std::fs::write(&src, "new draft").unwrap();
        std::fs::write(&dst, "published").unwrap();

        let result = rename_path_in_project(
            &library(&root),
            &src,
            &dst,
            "paper.tex",
            FileConflictStrategy::Replace,
        )
        .unwrap();

        assert_eq!(
            result,
            RenameFileResult::Renamed {
                path: "paper.tex".into(),
                generation: 0,
            }
        );
        assert!(!src.exists());
        assert_eq!(std::fs::read_to_string(dst).unwrap(), "new draft");
        let backups = root.join(".oleafly").join("move-backups");
        assert_eq!(std::fs::read_dir(backups).unwrap().count(), 0);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn collisions_are_case_insensitive_even_on_case_sensitive_filesystems() {
        let root = test_dir("rename-portable-case");
        let target_dir = root.join("target");
        std::fs::create_dir(&target_dir).unwrap();
        let src = root.join("draft.tex");
        let existing = target_dir.join("Paper.tex");
        let requested = target_dir.join("paper.tex");
        std::fs::write(&src, "new draft").unwrap();
        std::fs::write(&existing, "published").unwrap();

        let result = rename_path_in_project(
            &library(&root),
            &src,
            &requested,
            "target/paper.tex",
            FileConflictStrategy::Error,
        )
        .unwrap();

        assert!(matches!(result, RenameFileResult::Conflict { .. }));
        assert_eq!(std::fs::read_to_string(src).unwrap(), "new draft");
        assert_eq!(std::fs::read_to_string(existing).unwrap(), "published");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_case_only_rename_uses_a_two_step_move() {
        let root = test_dir("rename-case-only");
        let src = root.join("Paper.tex");
        let dst = root.join("paper.tex");
        std::fs::write(&src, "paper").unwrap();

        let result = rename_path_in_project(
            &library(&root),
            &src,
            &dst,
            "paper.tex",
            FileConflictStrategy::Error,
        )
        .unwrap();

        assert_eq!(
            result,
            RenameFileResult::Renamed {
                path: "paper.tex".into(),
                generation: 0,
            }
        );
        assert_eq!(std::fs::read_to_string(dst).unwrap(), "paper");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_folder_cannot_be_moved_into_its_descendant() {
        let root = test_dir("rename-descendant");
        let src = root.join("chapters");
        std::fs::create_dir(&src).unwrap();
        std::fs::write(src.join("intro.tex"), "intro").unwrap();
        let dst = src.join("archive");

        let error = rename_path_in_project(
            &library(&root),
            &src,
            &dst,
            "chapters/archive",
            FileConflictStrategy::Error,
        )
        .unwrap_err();

        assert!(error.contains("into itself"));
        assert!(src.join("intro.tex").is_file());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn main_document_selection_switches_engine_safely() {
        assert_eq!(
            engine_for_main_document("xetex", "main.typ").unwrap(),
            "typst"
        );
        assert_eq!(
            engine_for_main_document("typst", "main.tex").unwrap(),
            "xetex"
        );
        assert_eq!(
            engine_for_main_document("luatex", "main.ltx").unwrap(),
            "luatex"
        );
        assert_eq!(
            engine_for_main_document("typst", "main.md").unwrap(),
            "markdown"
        );
        assert_eq!(
            engine_for_main_document("markdown", "main.tex").unwrap(),
            "xetex"
        );
    }

    #[test]
    fn a_typst_main_document_picks_calepin_or_typst_from_what_it_imports() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("typst-or-calepin");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = "typst-or-calepin";
        let project_dir = root.join("projects").join(project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::write(project_dir.join("plain.typ"), "= Plain\n").unwrap();
        std::fs::write(
            project_dir.join("notebook.typ"),
            "#import \"/.calepin/calepin.typ\": *\n= Notebook\n",
        )
        .unwrap();
        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Typst".into(),
                main_doc: "plain.typ".into(),
                engine: "typst".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        assert_eq!(
            set_main_doc_unlocked(project_id.into(), "notebook.typ".into())
                .unwrap()
                .engine,
            "calepin"
        );
        assert_eq!(
            super::read_compile_meta(project_id, "plain.typ").map(|meta| meta.engine),
            Ok("calepin".to_owned())
        );
        assert_eq!(
            super::read_compile_root(project_id, "plain.typ")
                .unwrap()
                .1
                .engine,
            "typst"
        );
        assert_eq!(
            set_main_doc_unlocked(project_id.into(), "plain.typ".into())
                .unwrap()
                .engine,
            "typst"
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn notebook_engines_follow_their_main_documents() {
        assert_eq!(
            engine_for_main_document("xetex", "paper.qmd").unwrap(),
            "quarto"
        );
        assert_eq!(
            engine_for_main_document("typst", "analysis.Rmd").unwrap(),
            "quarto"
        );
        assert_eq!(
            engine_for_main_document("quarto", "main.tex").unwrap(),
            "xetex"
        );
        assert_eq!(
            engine_for_main_document("calepin", "chapters/two.typ").unwrap(),
            "calepin"
        );
        assert_eq!(
            engine_for_main_document("calepin", "notes.md").unwrap(),
            "markdown"
        );
        assert_eq!(engine_for_untrusted_project("report.typ").unwrap(), "typst");
        assert_eq!(
            declared_template_engine("calepin", "report.typ", None).unwrap(),
            ("calepin".to_owned(), None)
        );
        assert_eq!(
            declared_template_engine("Quarto", "slides.qmd", None)
                .unwrap()
                .0,
            "quarto"
        );
        assert_eq!(
            declared_template_engine("calepin", "report.tex", Some("pdflatex"))
                .unwrap()
                .0,
            "latexmk"
        );
        assert!(engine_runs_project_code("latexmk"));
        assert!(engine_runs_project_code("quarto"));
        assert!(engine_runs_project_code("calepin"));
        assert!(!engine_runs_project_code("xetex"));
        assert!(!engine_runs_project_code("typst"));
        assert!(engine_runs_notebook_code("calepin"));
        assert!(!engine_runs_notebook_code("latexmk"));
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn main_document_selection_waits_for_an_active_compile() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("main-doc-compile-race");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = "compile-race";
        let project_dir = root.join("projects").join(project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::write(project_dir.join("main.tex"), "old main").unwrap();
        std::fs::write(project_dir.join("replacement.typ"), "new main").unwrap();
        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Compile race".into(),
                main_doc: "main.tex".into(),
                engine: "xetex".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();

        let state = Arc::new(crate::state::AppState::default());
        let compile_guard = state.compile_lock.lock().await;
        let setter_state = Arc::clone(&state);
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let update = tokio::spawn(async move {
            let _ = started_tx.send(());
            set_main_doc_synchronized(
                setter_state.as_ref(),
                project_id.into(),
                "replacement.typ".into(),
            )
            .await
        });
        started_rx.await.unwrap();
        tokio::task::yield_now().await;

        assert!(!update.is_finished());
        assert_eq!(read_meta(project_id).unwrap().main_doc, "main.tex");

        drop(compile_guard);
        let selected = update.await.unwrap().unwrap();
        assert_eq!(selected.main_doc, "replacement.typ");
        assert_eq!(selected.engine, "typst");
        assert_eq!(read_meta(project_id).unwrap().main_doc, "replacement.typ");
        let before_switch = ProjectMeta {
            main_doc: "main.tex".into(),
            engine: "xetex".into(),
            ..ProjectMeta::default()
        };
        assert!(
            super::ensure_compile_meta_unchanged(project_id, "main.tex", &before_switch).is_err()
        );
        assert!(
            super::ensure_compile_meta_unchanged(project_id, "replacement.typ", &selected).is_ok()
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn notebook_exports_wait_for_the_compile_lane_and_other_exports_do_not() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("notebook-export-lane");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        for (project_id, main_doc, engine) in [
            ("notebook-export", "report.qmd", "quarto"),
            ("latex-export", "main.tex", "xetex"),
        ] {
            let project_dir = root.join("projects").join(project_id);
            std::fs::create_dir_all(&project_dir).unwrap();
            std::fs::write(project_dir.join(main_doc), "text").unwrap();
            write_meta_at(
                &project_dir.join("project.json"),
                &ProjectMeta {
                    name: project_id.into(),
                    main_doc: main_doc.into(),
                    engine: engine.into(),
                    ..ProjectMeta::default()
                },
            )
            .unwrap();
        }

        let state = Arc::new(crate::state::AppState::default());
        let compile_guard = state.compile_lock.lock().await;
        assert!(super::notebook_export_lane(state.as_ref(), "latex-export")
            .await
            .unwrap()
            .is_none());
        let export_state = Arc::clone(&state);
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let export = tokio::spawn(async move {
            let _ = started_tx.send(());
            super::notebook_export_lane(export_state.as_ref(), "notebook-export")
                .await
                .map(|lane| lane.is_some())
        });
        started_rx.await.unwrap();
        tokio::task::yield_now().await;
        assert!(!export.is_finished());

        drop(compile_guard);
        assert!(export.await.unwrap().unwrap());
    }

    #[test]
    fn compile_meta_accepts_a_tex_root_override_the_stored_engine_can_compile() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("tex-root-override");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = "tex-root-override";
        let project_dir = root.join("projects").join(project_id);
        std::fs::create_dir_all(project_dir.join("chapters")).unwrap();
        std::fs::create_dir_all(project_dir.join("folder.tex")).unwrap();
        std::fs::write(project_dir.join("main.tex"), "\\documentclass{article}\n").unwrap();
        std::fs::write(project_dir.join("thesis.tex"), "\\documentclass{report}\n").unwrap();
        std::fs::write(
            project_dir.join("chapters/ch1.tex"),
            "% !TeX root = ../thesis.tex\n\\chapter{One}\n",
        )
        .unwrap();
        std::fs::write(project_dir.join("notes.md"), "# Notes\n").unwrap();
        std::fs::write(project_dir.join("slides.typ"), "= Slides\n").unwrap();
        std::fs::write(project_dir.join("handout.typ"), "= Handout\n").unwrap();
        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Override".into(),
                main_doc: "main.tex".into(),
                engine: "xetex".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();

        let meta = super::read_compile_meta(project_id, "thesis.tex").unwrap();
        assert_eq!(meta.main_doc, "main.tex");
        assert_eq!(meta.engine, "xetex");
        assert!(super::read_compile_meta(project_id, "main.tex").is_ok());
        assert!(super::read_compile_meta(project_id, "chapters/ch1.tex").is_ok());
        for rejected in [
            "missing.tex",
            "folder.tex",
            "missing.md",
            "../escape.tex",
            "../escape.md",
            "/etc/hosts.tex",
            "refs.bib",
        ] {
            assert!(
                super::read_compile_meta(project_id, rejected).is_err(),
                "{rejected} must not be accepted as a compile target"
            );
        }

        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Override".into(),
                main_doc: "main.tex".into(),
                engine: "latexmk".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        assert!(super::read_compile_meta(project_id, "thesis.tex").is_ok());

        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Override".into(),
                main_doc: "slides.typ".into(),
                engine: "typst".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        assert!(super::read_compile_meta(project_id, "slides.typ").is_ok());
        let handout = super::read_compile_meta(project_id, "handout.typ").unwrap();
        assert_eq!(
            (handout.main_doc.as_str(), handout.engine.as_str()),
            ("slides.typ", "typst")
        );
        assert!(super::read_compile_meta(project_id, "missing.typ").is_err());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_document_in_another_format_compiles_with_its_own_engine() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("format-root");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = "format-root";
        let project_dir = root.join("projects").join(project_id);
        std::fs::create_dir_all(project_dir.join("notes")).unwrap();
        for (path, text) in [
            ("main.tex", "\\documentclass{article}\n"),
            ("letter.tex", "\\documentclass{letter}\n"),
            ("notes/meeting.md", "# Meeting\n"),
            ("slides.typ", "= Slides\n"),
            (
                "report.typ",
                "#import \"/.calepin/calepin.typ\" as calepin\n#show: calepin.document\n",
            ),
            ("analysis.Rmd", "# Analysis\n"),
        ] {
            std::fs::write(project_dir.join(path), text).unwrap();
        }
        let stored = ProjectMeta {
            name: "Formats".into(),
            main_doc: "main.tex".into(),
            engine: "latexmk".into(),
            tex_flavor: Some("lualatex".into()),
            allow_shell_escape: true,
            ..ProjectMeta::default()
        };
        write_meta_at(&project_dir.join("project.json"), &stored).unwrap();

        let (meta, compiled) = super::read_compile_root(project_id, "notes/meeting.md").unwrap();
        assert_eq!(
            (meta.main_doc.as_str(), meta.engine.as_str()),
            ("main.tex", "latexmk")
        );
        assert_eq!(compiled.engine, "markdown");
        assert_eq!(compiled.tex_flavor, None);
        assert!(!compiled.allow_shell_escape);
        for (main, engine) in [
            ("main.tex", "latexmk"),
            ("letter.tex", "latexmk"),
            ("slides.typ", "typst"),
            ("report.typ", "calepin"),
            ("analysis.Rmd", "quarto"),
        ] {
            assert_eq!(
                super::read_compile_root(project_id, main).unwrap().1.engine,
                engine,
                "{main}"
            );
        }
        let (_, latex) = super::read_compile_root(project_id, "letter.tex").unwrap();
        assert_eq!(latex.tex_flavor.as_deref(), Some("lualatex"));
        let (_, typst) = super::read_compile_root(project_id, "slides.typ").unwrap();
        assert_eq!(typst.main_doc, "slides.typ");
        assert!(crate::typst_toolchain::is_typst_project(&typst));

        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                main_doc: "analysis.Rmd".into(),
                engine: "quarto".into(),
                tex_flavor: None,
                ..stored
            },
        )
        .unwrap();
        assert_eq!(
            super::read_compile_root(project_id, "letter.tex")
                .unwrap()
                .1
                .engine,
            "xetex"
        );
        assert_eq!(
            super::read_compile_root(project_id, "notes/meeting.md")
                .unwrap()
                .1
                .engine,
            "markdown"
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn compile_meta_recheck_rejects_a_moved_stored_main_for_either_target() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("tex-root-recheck");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = "tex-root-recheck";
        let project_dir = root.join("projects").join(project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        for name in ["main.tex", "thesis.tex", "other.tex"] {
            std::fs::write(project_dir.join(name), "\\documentclass{article}\n").unwrap();
        }
        let stored = ProjectMeta {
            name: "Recheck".into(),
            main_doc: "main.tex".into(),
            engine: "xetex".into(),
            ..ProjectMeta::default()
        };
        write_meta_at(&project_dir.join("project.json"), &stored).unwrap();

        let override_start = super::read_compile_meta(project_id, "thesis.tex").unwrap();
        let stored_start = super::read_compile_meta(project_id, "main.tex").unwrap();
        assert!(
            super::ensure_compile_meta_unchanged(project_id, "thesis.tex", &override_start).is_ok()
        );

        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                main_doc: "other.tex".into(),
                ..stored
            },
        )
        .unwrap();

        assert!(
            super::ensure_compile_meta_unchanged(project_id, "thesis.tex", &override_start)
                .is_err()
        );
        assert!(
            super::ensure_compile_meta_unchanged(project_id, "main.tex", &stored_start).is_err()
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn main_document_rename_waits_for_an_active_compile() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("main-doc-rename-compile-race");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = "rename-compile-race";
        let project_dir = root.join("projects").join(project_id);
        std::fs::create_dir_all(project_dir.join("chapters")).unwrap();
        std::fs::write(project_dir.join("chapters/main.tex"), "main").unwrap();
        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Rename compile race".into(),
                main_doc: "chapters/main.tex".into(),
                engine: "xetex".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();

        let state = Arc::new(crate::state::AppState::default());
        let compile_guard = state.compile_lock.lock().await;
        let rename_state = Arc::clone(&state);
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let rename = tokio::spawn(async move {
            let _ = started_tx.send(());
            super::rename_file_synchronized(
                rename_state.as_ref(),
                project_id.into(),
                "chapters".into(),
                "moved".into(),
                None,
                None,
            )
            .await
        });
        started_rx.await.unwrap();
        tokio::task::yield_now().await;

        assert!(!rename.is_finished());
        assert!(project_dir.join("chapters/main.tex").is_file());
        assert_eq!(read_meta(project_id).unwrap().main_doc, "chapters/main.tex");

        drop(compile_guard);
        let result = rename.await.unwrap().unwrap();
        assert!(matches!(result, RenameFileResult::Renamed { .. }));
        assert!(project_dir.join("moved/main.tex").is_file());
        assert_eq!(read_meta(project_id).unwrap().main_doc, "moved/main.tex");

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn typst_project_metadata_round_trips() {
        let meta = ProjectMeta {
            latex_build: None,
            dictionary_locale: None,
            name: "Typst paper".into(),
            main_doc: "chapters/main.typ".into(),
            engine: "typst".into(),
            color: String::new(),
            kind: String::new(),
            exports: Vec::new(),
            hidden: false,
            forked_from: None,
            tex: None,
            tex_flavor: None,
            typst: None,
            allow_shell_escape: false,
            checkpoints: oleafly_core::CheckpointPolicy::default(),
            pdf_sync: None,
            extra: HashMap::new(),
        };
        let json = serde_json::to_string(&meta).unwrap();
        assert!(json.contains("\"allow_shell_escape\":false"));
        let decoded: ProjectMeta = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded.main_doc, "chapters/main.typ");
        assert_eq!(decoded.engine, "typst");
    }

    #[test]
    fn desktop_metadata_write_preserves_checkpoint_policy_and_unknown_fields() {
        let dir = test_dir("checkpoint-policy-roundtrip");
        let path = dir.join("project.json");
        let mut meta: ProjectMeta = serde_json::from_value(serde_json::json!({
            "name": "Portable",
            "main_doc": "main.tex",
            "engine": "latexmk",
            "allow_shell_escape": true,
            "checkpoints": {
                "mode": "engine_dependencies",
                "always_include": ["figures/*.png"],
                "ignored": ["scratch/*.tmp"]
            },
            "future_editor": {"layout": "wide"}
        }))
        .unwrap();
        meta.allow_shell_escape = true;

        write_meta_at(&path, &meta).unwrap();

        let output: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(
            output["checkpoints"]["always_include"],
            serde_json::json!(["figures/*.png"])
        );
        assert_eq!(output["future_editor"]["layout"], "wide");
        assert!(output.get("allow_shell_escape").is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn malformed_checkpoint_policy_does_not_block_desktop_project_reads() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("checkpoint-policy-malformed-read");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Malformed policy".into()).unwrap();
        let metadata_path = crate::paths::project_dir(&project_id)
            .unwrap()
            .join("project.json");
        std::fs::write(
            &metadata_path,
            r#"{
              "name":"Malformed policy",
              "main_doc":"main.tex",
              "engine":"xetex",
              "checkpoints":{"mode":["engine_dependencies"]}
            }"#,
        )
        .unwrap();

        let meta = read_meta(&project_id).unwrap();
        assert!(meta.checkpoints.validate().is_err());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn checkpoint_project_ids_skip_malformed_entries_and_keep_valid_reservations() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("checkpoint-project-identities");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let checkpoints = root.join("checkpoints");
        std::fs::create_dir_all(checkpoints.join("reserved-project")).unwrap();
        std::fs::create_dir(checkpoints.join("not a project id")).unwrap();

        let ids = super::checkpoint_project_ids().unwrap();
        assert_eq!(
            ids,
            std::collections::HashSet::from(["reserved-project".to_string()])
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn create_markdown_project_writes_source_and_metadata() {
        let root = test_dir("markdown-create");
        let id = create_markdown_project_in(&root, "Markdown paper".into(), false).unwrap();
        let dir = root.join(id);
        let source = std::fs::read_to_string(dir.join("main.md")).unwrap();
        let meta: ProjectMeta =
            serde_json::from_str(&std::fs::read_to_string(dir.join("project.json")).unwrap())
                .unwrap();
        assert!(source.contains("# Introduction"));
        assert_eq!(meta.main_doc, "main.md");
        assert_eq!(meta.engine, "markdown");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn managed_pandoc_manifest_is_exact_and_fail_closed() {
        let (url, _, hash, member) = pandoc_asset_for("macos", "aarch64").unwrap();
        assert!(url.ends_with("pandoc-3.9.0.2-arm64-macOS.zip"));
        assert_eq!(
            hash,
            "6e9eca844076bcbb599bbeebbba78a70f93b5307782b85c2c272872812c88875"
        );
        assert_eq!(member, Path::new("pandoc-3.9.0.2-arm64/bin/pandoc"));
        let (url, tar, hash, member) = pandoc_asset_for("macos", "x86_64").unwrap();
        assert!(!tar && url.ends_with("pandoc-3.9.0.2-x86_64-macOS.zip"));
        assert_eq!(
            hash,
            "b9fbceabccbc8f34ac021a50483fc32f8160568d0b4b2c22d81bb29e3054fd82"
        );
        assert_eq!(member, Path::new("pandoc-3.9.0.2-x86_64/bin/pandoc"));
        let (url, tar, hash, _) = pandoc_asset_for("linux", "x86_64").unwrap();
        assert!(tar && url.ends_with("pandoc-3.9.0.2-linux-amd64.tar.gz"));
        assert_eq!(
            hash,
            "a69abfababda8a56969a254b09f9553a7be89ddec00d4e0fe9fd585d71a67508"
        );
        let (url, _, hash, member) = pandoc_asset_for("windows", "x86_64").unwrap();
        assert!(url.ends_with("pandoc-3.9.0.2-windows-x86_64.zip"));
        assert_eq!(
            hash,
            "c97542f2800f446e788d9f74237856d995421ad1bb3cc8324286840c5f272d3a"
        );
        assert_eq!(member, Path::new("pandoc-3.9.0.2/pandoc.exe"));
        let (url, tar, hash, member) = pandoc_asset_for("linux", "aarch64").unwrap();
        assert!(tar && url.ends_with("pandoc-3.9.0.2-linux-arm64.tar.gz"));
        assert_eq!(
            hash,
            "b6d21e8f9c3b15744f5a7ab40248019157ed7793875dbe0383d4c82ff572b528"
        );
        assert_eq!(member, Path::new("pandoc-3.9.0.2/bin/pandoc"));
    }

    #[test]
    fn windows_pandoc_zip_extracts_only_the_exact_nested_member() {
        let root = test_dir("pandoc-windows-zip");
        let expected = Path::new("pandoc-3.9.0.2/pandoc.exe");
        let valid_archive = root.join("valid.zip");
        let valid_dest = root.join("valid-pandoc.exe");
        zip_with_member(&valid_archive, "pandoc-3.9.0.2/pandoc.exe", b"valid");
        extract_pandoc(&valid_archive, false, &valid_dest, expected).unwrap();
        assert_eq!(std::fs::read(valid_dest).unwrap(), b"valid");

        for (name, member) in [
            ("basename", "pandoc.exe"),
            ("wrong-version", "pandoc-3.8/pandoc.exe"),
            ("unsafe", "../pandoc-3.9.0.2/pandoc.exe"),
        ] {
            let archive = root.join(format!("{name}.zip"));
            let dest = root.join(format!("{name}-pandoc.exe"));
            zip_with_member(&archive, member, b"invalid");
            assert!(extract_pandoc(&archive, false, &dest, expected).is_err());
            assert!(!dest.exists());
        }

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn create_typst_project_writes_source_and_metadata() {
        let root = test_dir("typst-create");
        let id = create_typst_project_in(&root, "Typst paper".into(), false).unwrap();
        let dir = root.join(id);
        assert!(dir.join("main.typ").is_file());
        let meta: ProjectMeta =
            serde_json::from_str(&std::fs::read_to_string(dir.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(meta.name, "Typst paper");
        assert_eq!(meta.main_doc, "main.typ");
        assert_eq!(meta.engine, "typst");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_project_initialization_removes_partial_directory() {
        let root = test_dir("typst-rollback");
        let reservation = try_reserve_project_directory(&root, "partial-project", false)
            .unwrap()
            .unwrap();
        let dir = reservation.path().to_path_buf();
        let result = create_project_transaction(reservation, || {
            std::fs::write(dir.join("main.typ"), "partial").unwrap();
            Err("simulated metadata failure".into())
        });
        assert!(result.is_err());
        assert!(!dir.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn image_project_uses_transactional_initializer() {
        let root = test_dir("image-create");
        let id = create_image_project_in(
            &root,
            "Diagram".into(),
            "\\documentclass{standalone}".into(),
            Some("#123456".into()),
            false,
        )
        .unwrap();
        let dir = root.join(id);
        let meta: ProjectMeta =
            serde_json::from_str(&std::fs::read_to_string(dir.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(meta.kind, "image");
        assert!(dir.join("main.tex").is_file());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn conversion_exports_are_allowlisted_by_persisted_engine() {
        let latex = ProjectMeta {
            main_doc: "main.tex".into(),
            engine: "xetex".into(),
            ..ProjectMeta::default()
        };
        assert_eq!(
            validate_conversion_export(&latex, "docx", "/tmp/out.docx").unwrap(),
            "docx"
        );
        assert!(validate_conversion_export(&latex, "exe", "/tmp/out.exe").is_err());
        assert!(validate_conversion_export(&latex, "docx", "/tmp/crafted.html").is_err());
        let typst = ProjectMeta {
            main_doc: "main.typ".into(),
            engine: "typst".into(),
            ..ProjectMeta::default()
        };
        assert_eq!(
            validate_conversion_export(&typst, "docx", "/tmp/out.docx").unwrap(),
            "docx"
        );
        assert_eq!(
            validate_conversion_export(&typst, "tex", "/tmp/out.tex").unwrap(),
            "latex"
        );
        assert!(validate_conversion_export(&typst, "pptx", "/tmp/out.pptx").is_err());
        assert_eq!(
            validate_conversion_export(&latex, "typst", "/tmp/out.typ").unwrap(),
            "typst"
        );
        let markdown = ProjectMeta {
            main_doc: "main.md".into(),
            engine: "markdown".into(),
            ..ProjectMeta::default()
        };
        assert!(validate_conversion_export(&markdown, "md", "/tmp/out.md").is_err());
        assert_eq!(
            validate_conversion_export(&markdown, "html", "/tmp/out.html").unwrap(),
            "html5"
        );
        assert_eq!(
            validate_conversion_export(&markdown, "txt", "/tmp/out.txt").unwrap(),
            "plain"
        );
    }

    #[test]
    fn export_rejects_destinations_inside_the_project() {
        let directory = tempfile::tempdir().unwrap();
        let project = directory.path().join("project");
        std::fs::create_dir(&project).unwrap();
        let main = project.join("main.tex");
        let existing = project.join("references.bib");
        let new = project.join("exports").join("paper.docx");
        let outside = directory.path().join("paper.docx");
        std::fs::write(&main, "source").unwrap();
        std::fs::write(&existing, "references").unwrap();
        std::fs::create_dir(project.join("exports")).unwrap();

        assert!(export_would_write_inside_project(
            &project,
            &main.to_string_lossy()
        ));
        assert!(export_would_write_inside_project(
            &project,
            &existing.to_string_lossy()
        ));
        assert!(export_would_write_inside_project(
            &project,
            &new.to_string_lossy()
        ));
        assert!(!export_would_write_inside_project(
            &project,
            &outside.to_string_lossy()
        ));
    }

    #[test]
    fn export_main_document_cannot_escape_its_project() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("export-main-document");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "export-main-document";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(&project).unwrap();
        let outside = data.join("projects").join("outside.tex");
        std::fs::write(&outside, "outside source").unwrap();
        std::fs::write(project.join("main.tex"), "project source").unwrap();

        assert!(super::resolve_export_main_document(project_id, "../outside.tex").is_err());
        assert!(super::resolve_export_main_document(project_id, "main.tex").is_ok());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn pdf_export_rejects_a_project_owned_destination_before_staging() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("pdf-export-destination");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "pdf-export";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(&project).unwrap();
        let destination = project.join("main.tex");
        std::fs::write(&destination, "source").unwrap();

        let error =
            super::stage_exported_pdf(project_id, &destination.to_string_lossy(), Some(b"%PDF"))
                .unwrap_err();
        assert_eq!(
            crate::app_error::english(&error).as_deref(),
            Some("Choose an export destination outside this project.")
        );
        assert_eq!(std::fs::read_to_string(&destination).unwrap(), "source");

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn pdf_export_saves_the_bytes_it_was_given_whatever_the_build_folder_holds() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("pdf-export-bytes");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = "pdf-export-bytes";
        let project = data.join("projects").join(project_id);
        std::fs::create_dir_all(project.join(".oleafly").join("build")).unwrap();
        std::fs::write(
            project
                .join(".oleafly")
                .join("build")
                .join("_oleafly_entry.pdf"),
            b"%PDF-truncated",
        )
        .unwrap();
        let outside = tempfile::tempdir().unwrap();
        let destination = outside.path().join("paper.pdf");

        super::stage_exported_pdf(
            project_id,
            &destination.to_string_lossy(),
            Some(b"%PDF-shown-in-preview"),
        )
        .unwrap();

        assert_eq!(
            std::fs::read(&destination).unwrap(),
            b"%PDF-shown-in-preview"
        );

        let meta = ProjectMeta {
            engine: super::default_engine(),
            main_doc: "main.tex".into(),
            ..ProjectMeta::default()
        };
        super::write_meta(project_id, &meta).unwrap();
        let copied = outside.path().join("copied.pdf");
        super::stage_exported_pdf(project_id, &copied.to_string_lossy(), None).unwrap();
        assert_eq!(std::fs::read(&copied).unwrap(), b"%PDF-truncated");

        std::fs::remove_file(
            project
                .join(".oleafly")
                .join("build")
                .join("_oleafly_entry.pdf"),
        )
        .unwrap();
        let missing = outside.path().join("missing.pdf");
        let error =
            super::stage_exported_pdf(project_id, &missing.to_string_lossy(), None).unwrap_err();
        assert!(
            error.contains("\"code\":\"export.stage_failed\""),
            "{error}"
        );
        assert!(!missing.exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn conversion_exports_explain_a_destination_with_the_wrong_extension() {
        let error = validate_conversion_export(
            &ProjectMeta {
                engine: "typst".into(),
                main_doc: "main.typ".into(),
                ..Default::default()
            },
            "docx",
            "/tmp/paper",
        )
        .unwrap_err();
        assert_eq!(
            crate::app_error::english(&error).as_deref(),
            Some("Name the file with a .docx extension, then export again.")
        );
    }

    #[test]
    fn docx_pandoc_args_extract_media_into_assets() {
        let args = super::docx_pandoc_args();
        assert!(args.contains(&"--from=docx".to_string()));
        assert!(args.contains(&"--to=latex".to_string()));
        assert!(args.contains(&"--standalone".to_string()));
        assert!(args.contains(&"--extract-media=assets".to_string()));
        let o = args.iter().position(|a| a == "-o").unwrap();
        assert_eq!(args[o + 1], "main.tex");
        assert_eq!(args.last().unwrap(), "source.docx");
    }

    #[test]
    fn markdown_pandoc_args_enable_pandoc_markdown_extensions() {
        let args = super::markdown_pandoc_args();
        assert!(args.contains(&"--from=markdown".to_string()));
        assert!(!args.contains(&"--from=gfm".to_string()));
        assert!(args.contains(&"--to=latex".to_string()));
        assert!(args.contains(&"--standalone".to_string()));
        assert!(args.windows(2).any(|pair| pair == ["-o", "main.tex"]));
        assert_eq!(args.last().unwrap(), "source.md");
    }

    const SMITH_BIB: &str = "@article{smith2020,\n  author = {Smith, John},\n  title = {A Title},\n  journal = {Journal},\n  year = {2020}\n}\n";
    const JONES_BIB: &str = "@article{jones2021,\n  author = {Jones, Kate},\n  title = {Another Title},\n  journal = {Journal},\n  year = {2021}\n}\n";

    fn pandoc_for_tests() -> Option<std::path::PathBuf> {
        let pandoc = super::find_pandoc().map(std::path::PathBuf::from);
        if pandoc.is_none() {
            eprintln!("Pandoc sidecar is not staged; skipping executable conversion check");
        }
        pandoc
    }

    fn docx_text(path: &Path) -> String {
        use std::io::Read as _;
        let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
        let mut xml = String::new();
        archive
            .by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut xml)
            .unwrap();
        let mut text = String::new();
        let mut in_tag = false;
        for character in xml.chars() {
            match character {
                '<' => {
                    in_tag = true;
                    text.push(' ');
                }
                '>' => in_tag = false,
                _ if !in_tag => text.push(character),
                _ => {}
            }
        }
        let text = text
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace('\u{a0}', " ");
        text.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    fn export_docx(
        pandoc: &Path,
        root: &Path,
        build_dir: Option<std::path::PathBuf>,
        main_doc: &str,
    ) -> Result<String, String> {
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");
        tauri::async_runtime::block_on(super::run_export_pandoc(
            pandoc,
            super::ExportJob {
                root,
                build_dir,
                main_doc,
                format: "docx",
                output: &staged.to_string_lossy(),
                staging_dir: None,
                temp_dir: None,
            },
        ))?;
        Ok(docx_text(&staged))
    }

    fn top_level_names(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(folder)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }

    fn new_names_while<T>(
        folders: &[&Path],
        work: impl FnOnce() -> T,
    ) -> (T, Vec<std::collections::BTreeSet<String>>) {
        use std::sync::atomic::{AtomicBool, Ordering};
        let before: Vec<Vec<String>> = folders
            .iter()
            .map(|folder| top_level_names(folder))
            .collect();
        let done = AtomicBool::new(false);
        std::thread::scope(|scope| {
            let watcher = scope.spawn(|| {
                let mut appeared = vec![std::collections::BTreeSet::new(); folders.len()];
                while !done.load(Ordering::Acquire) {
                    for (index, folder) in folders.iter().enumerate() {
                        for name in top_level_names(folder) {
                            if !before[index].contains(&name) {
                                appeared[index].insert(name);
                            }
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(1));
                }
                appeared
            });
            let result = work();
            done.store(true, Ordering::Release);
            (result, watcher.join().unwrap())
        })
    }

    fn holds_a_filter_folder(names: &std::collections::BTreeSet<String>) -> bool {
        names.iter().any(|name| name.starts_with("oleafly-export-"))
    }

    #[test]
    fn docx_export_keeps_citations_and_numbers_equation_refs() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        let paper = project.path().join("paper");
        std::fs::create_dir_all(paper.join("sections")).unwrap();
        std::fs::write(
            paper.join("main.tex"),
            "\\documentclass{article}\n\\usepackage{amsmath}\n\\usepackage{biblatex}\n\\addbibresource{refs.bib}\n\\begin{document}\n\\section{Method}\\label{sec:method}\nWe follow the comparison by \\cite{smith2020}.\n\\input{sections/intro}\n\\begin{equation}\\label{eq:mae}\nMAE = \\frac{1}{n}\\sum_i |y_i - \\hat y_i|\n\\end{equation}\nEquation \\eqref{eq:mae} and Section~\\ref{sec:method}.\n\\printbibliography\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            paper.join("sections/intro.tex"),
            "Text from an included section.\n",
        )
        .unwrap();
        std::fs::write(paper.join("refs.bib"), SMITH_BIB).unwrap();
        let build = tempfile::tempdir().unwrap();
        std::fs::write(
            build.path().join(crate::paths::ENTRY_TEX),
            "\\input{\\detokenize{paper/main.tex}}\n",
        )
        .unwrap();
        std::fs::write(
            build.path().join("_oleafly_entry.aux"),
            "\\relax\n\\newlabel{sec:method}{{2}{3}{Method}{section.2}{}}\n\\newlabel{eq:mae}{{2.1}{3}{}{equation.2.1}{}}\n",
        )
        .unwrap();

        let text = export_docx(
            &pandoc,
            project.path(),
            Some(build.path().to_path_buf()),
            "paper/main.tex",
        )
        .unwrap();

        assert!(!text.contains("comparison by ."), "{text}");
        assert!(text.contains("comparison by (Smith 2020)"), "{text}");
        assert!(text.contains("Equation (2.1) and Section 2"), "{text}");
        assert!(!text.contains("[eq:mae]"), "{text}");
        assert!(!text.contains("\\label"), "{text}");
        assert!(text.contains("Text from an included section."), "{text}");
        assert!(
            text.contains("A Title"),
            "the reference list is filled: {text}"
        );
    }

    #[test]
    fn docx_export_without_a_compile_falls_back_to_project_bibliographies() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::write(
            project.path().join("main.tex"),
            "\\documentclass{article}\n\\usepackage{amsmath}\n\\usepackage{natbib}\n\\begin{document}\nSee \\citet{smith2020} and \\citep{jones2021}.\n\\begin{equation}\\label{eq:mae} a = b \\end{equation}\nEquation \\eqref{eq:mae}.\n\\bibliographystyle{plainnat}\n\\bibliography{typo}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(project.path().join("refs.bib"), SMITH_BIB).unwrap();
        std::fs::write(project.path().join("more.bib"), JONES_BIB).unwrap();

        let text = export_docx(&pandoc, project.path(), None, "main.tex").unwrap();

        assert!(text.contains("See Smith (2020) and (Jones 2021)"), "{text}");
        assert!(text.contains("Equation (eq:mae)"), "{text}");
        assert!(!text.contains("[eq:mae]"), "{text}");
    }

    #[test]
    fn docx_export_names_an_unreadable_bibliography() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::write(
            project.path().join("main.tex"),
            "\\documentclass{article}\n\\begin{document}\nSee \\cite{smith2020}.\n\\bibliography{refs}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            project.path().join("refs.bib"),
            "@article{smith2020, author={Smith, title={A}, year=2020}\n",
        )
        .unwrap();

        let error = export_docx(&pandoc, project.path(), None, "main.tex").unwrap_err();

        assert!(error.contains("export.bibliography_unreadable"), "{error}");
        assert!(error.contains("refs.bib"), "{error}");
        assert_eq!(
            crate::app_error::english(&error)
                .map(|message| message
                    .starts_with("Oleafly couldn't read the bibliography refs.bib.")),
            Some(true),
            "{error}"
        );
    }

    #[test]
    fn docx_export_of_a_markdown_project_uses_the_project_bibliographies() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(project.path().join("bib")).unwrap();
        std::fs::write(
            project.path().join("main.md"),
            "# Method\n\nWe follow prior work [@smith2020].\n\n# References\n",
        )
        .unwrap();
        std::fs::write(project.path().join("bib/refs.bib"), SMITH_BIB).unwrap();

        let text = export_docx(&pandoc, project.path(), None, "main.md").unwrap();

        assert!(text.contains("We follow prior work (Smith 2020)"), "{text}");
        assert!(!text.contains("@smith2020"), "{text}");
    }

    #[test]
    fn docx_export_keeps_the_bibliography_a_markdown_document_declares() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::write(
            project.path().join("main.md"),
            "---\nbibliography: refs.json\n---\n\nCite [@csl1].\n",
        )
        .unwrap();
        std::fs::write(
            project.path().join("refs.json"),
            r#"[{"id":"csl1","type":"book","title":"T","author":[{"family":"Doe"}],"issued":{"date-parts":[[2020]]}}]"#,
        )
        .unwrap();
        std::fs::write(project.path().join("other.bib"), SMITH_BIB).unwrap();

        let text = export_docx(&pandoc, project.path(), None, "main.md").unwrap();

        assert!(text.contains("Cite (Doe 2020)"), "{text}");
    }

    #[test]
    fn docx_export_of_markdown_ignores_a_broken_bibliography_it_does_not_cite() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(project.path().join("archive")).unwrap();
        std::fs::write(
            project.path().join("main.md"),
            "We follow prior work [@smith2020].\n",
        )
        .unwrap();
        std::fs::write(project.path().join("refs.bib"), SMITH_BIB).unwrap();
        std::fs::write(
            project.path().join("archive/old.bib"),
            "@article{broken, title={A\n",
        )
        .unwrap();

        let text = export_docx(&pandoc, project.path(), None, "main.md").unwrap();

        assert!(text.contains("We follow prior work (Smith 2020)"), "{text}");
    }

    #[test]
    fn docx_export_of_markdown_ignores_a_broken_bibliography_that_only_names_a_cited_key_in_a_field(
    ) {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(project.path().join("archive")).unwrap();
        std::fs::write(
            project.path().join("main.md"),
            "We follow prior work [@smith].\n",
        )
        .unwrap();
        std::fs::write(
            project.path().join("refs.bib"),
            SMITH_BIB.replace("smith2020", "smith"),
        )
        .unwrap();
        std::fs::write(
            project.path().join("archive/old.bib"),
            "@article{broken, author = {Smith, John}, title={A\n",
        )
        .unwrap();

        let text = export_docx(&pandoc, project.path(), None, "main.md").unwrap();

        assert!(text.contains("We follow prior work (Smith 2020)"), "{text}");
    }

    #[test]
    fn docx_export_shows_a_saved_mermaid_figure_instead_of_its_source() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        std::fs::create_dir_all(root.join("notes/figures")).unwrap();
        std::fs::write(
            root.join("notes/main.md"),
            "```mermaid\nflowchart TD\n    A --> B\n```\n",
        )
        .unwrap();
        std::fs::write(
            root.join("notes/figures/mermaid-a8a349062462ae46.png"),
            base64::Engine::decode(
                &base64::engine::general_purpose::STANDARD,
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
            )
            .unwrap(),
        )
        .unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");
        tauri::async_runtime::block_on(super::run_export_pandoc(
            &pandoc,
            super::ExportJob {
                root,
                build_dir: None,
                main_doc: "notes/main.md",
                format: "docx",
                output: &staged.to_string_lossy(),
                staging_dir: None,
                temp_dir: None,
            },
        ))
        .unwrap();

        let archive = zip::ZipArchive::new(std::fs::File::open(&staged).unwrap()).unwrap();
        assert!(
            archive
                .file_names()
                .any(|name| name.is_ok_and(|name| name.starts_with("word/media/"))),
            "no embedded figure"
        );
        assert!(!docx_text(&staged).contains("flowchart"));
    }

    #[test]
    fn tex_export_of_a_markdown_project_writes_natbib_citations() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::write(
            project.path().join("main.md"),
            "# Method\n\nWe follow prior work [@smith2020].\n",
        )
        .unwrap();
        std::fs::write(project.path().join("refs.bib"), SMITH_BIB).unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.tex");
        tauri::async_runtime::block_on(super::run_export_pandoc(
            &pandoc,
            super::ExportJob {
                root: project.path(),
                build_dir: None,
                main_doc: "main.md",
                format: "tex",
                output: &staged.to_string_lossy(),
                staging_dir: None,
                temp_dir: None,
            },
        ))
        .unwrap();
        let tex = std::fs::read_to_string(&staged).unwrap();

        assert!(tex.contains("\\citep{smith2020}"), "{tex}");
        assert!(tex.contains("\\bibliography{refs.bib}"), "{tex}");
        assert!(!tex.contains("{[}@"), "{tex}");
    }

    #[test]
    fn exports_find_images_in_a_project_folder_named_with_the_search_path_separator() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        let separator = if cfg!(windows) { ';' } else { ':' };
        let root = project.path().join(format!("Thesis 2024{separator}25"));
        std::fs::create_dir_all(root.join("paper")).unwrap();
        std::fs::write(root.join("paper/main.md"), "![A figure](figure.png)\n").unwrap();
        std::fs::write(root.join("paper/figure.png"), tagged_png("separator")).unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");
        tauri::async_runtime::block_on(super::run_export_pandoc(
            &pandoc,
            super::ExportJob {
                root: &root,
                build_dir: None,
                main_doc: "paper/main.md",
                format: "docx",
                output: &staged.to_string_lossy(),
                staging_dir: None,
                temp_dir: None,
            },
        ))
        .unwrap();

        let archive = zip::ZipArchive::new(std::fs::File::open(&staged).unwrap()).unwrap();
        assert!(
            archive
                .file_names()
                .any(|name| name.is_ok_and(|name| name.starts_with("word/media/"))),
            "the figure next to the main document is missing"
        );
    }

    const ONE_PIXEL_PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    fn tagged_png(tag: &str) -> Vec<u8> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let mut bytes = STANDARD.decode(ONE_PIXEL_PNG).unwrap();
        bytes.extend_from_slice(tag.as_bytes());
        bytes
    }

    fn bundled_tool(name: &str) -> Option<std::path::PathBuf> {
        let triple = crate::biber_toolchain::host_triple_guess()?;
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!("{name}-{triple}{}", std::env::consts::EXE_SUFFIX));
        path.is_file().then_some(path)
    }

    fn write_project(root: &Path, files: &[(&str, &[u8])]) {
        for (name, contents) in files {
            let path = root.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, contents).unwrap();
        }
    }

    struct RealExport {
        _output: tempfile::TempDir,
        file: std::path::PathBuf,
        warnings: Vec<oleafly_doctools::DocError>,
    }

    fn real_export(
        root: &Path,
        main_doc: &str,
        format: &str,
    ) -> Option<Result<RealExport, oleafly_doctools::DocError>> {
        let pandoc = bundled_tool("pandoc")?;
        let typst = bundled_tool("typst")?;
        let output = tempfile::tempdir().unwrap();
        let file = output.path().join(format!("out.{format}"));
        let staged = file.to_string_lossy().into_owned();
        let job = oleafly_doctools::export::ExportJob {
            root,
            build_dir: None,
            main_doc,
            format,
            output: &staged,
            staging_dir: None,
            temp_dir: None,
            typst: Some(typst),
        };
        let exported = tauri::async_runtime::block_on(oleafly_doctools::export::run_export_pandoc(
            &super::AppToolRunner,
            &pandoc,
            job,
        ));
        Some(exported.map(|warnings| RealExport {
            _output: output,
            file,
            warnings,
        }))
    }

    fn archive_names(path: &Path) -> Vec<String> {
        zip::ZipArchive::new(std::fs::File::open(path).unwrap())
            .unwrap()
            .file_names()
            .filter_map(|name| name.ok().map(|name| name.to_string()))
            .collect()
    }

    fn archive_entry(path: &Path, name: &str) -> Vec<u8> {
        use std::io::Read as _;
        let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
        let mut bytes = Vec::new();
        archive
            .by_name(name)
            .unwrap()
            .read_to_end(&mut bytes)
            .unwrap();
        bytes
    }

    fn media_with_extension(path: &Path, folder: &str, extension: &str) -> Vec<String> {
        archive_names(path)
            .into_iter()
            .filter(|name| name.contains(folder) && name.ends_with(extension))
            .collect()
    }

    fn slides(path: &Path) -> Vec<String> {
        let mut names: Vec<(u32, String)> = archive_names(path)
            .into_iter()
            .filter_map(|name| {
                let number = name
                    .strip_prefix("ppt/slides/slide")?
                    .strip_suffix(".xml")?
                    .parse()
                    .ok()?;
                Some((number, name))
            })
            .collect();
        names.sort();
        names
            .into_iter()
            .map(|(_, name)| String::from_utf8(archive_entry(path, &name)).unwrap())
            .collect()
    }

    #[test]
    fn exports_find_bare_image_names_through_graphicspath() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[
                (
                    "main.tex",
                    b"\\documentclass{article}\n\\usepackage{graphicx}\n\\graphicspath{{figures/}}\n\\begin{document}\n\\includegraphics{raster}\n\\end{document}\n",
                ),
                ("figures/raster.png", &tagged_png("raster")),
            ],
        );
        let Some(docx) = real_export(root, "main.tex", "docx") else {
            return;
        };
        let docx = docx.unwrap();
        assert!(docx.warnings.is_empty(), "{:?}", docx.warnings);
        assert_eq!(
            media_with_extension(&docx.file, "word/media/", ".png").len(),
            1
        );

        let pptx = real_export(root, "main.tex", "pptx").unwrap().unwrap();
        assert_eq!(
            media_with_extension(&pptx.file, "ppt/media/", ".png").len(),
            1
        );

        let html = real_export(root, "main.tex", "html").unwrap().unwrap();
        let page = std::fs::read_to_string(&html.file).unwrap();
        assert!(page.contains("data:image/png"), "{page}");

        for (format, wanted) in [
            ("md", "(figures/raster.png)"),
            ("typst", "figures/raster.png"),
        ] {
            let exported = real_export(root, "main.tex", format).unwrap().unwrap();
            let text = std::fs::read_to_string(&exported.file).unwrap();
            assert!(text.contains(wanted), "{format}: {text}");
        }
    }

    #[test]
    fn exports_read_images_from_the_main_files_folder_first() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        let main_copy = tagged_png("main folder");
        write_project(
            root,
            &[
                (
                    "paper/main.tex",
                    b"\\documentclass{article}\n\\usepackage{graphicx}\n\\graphicspath{{../shared/}}\n\\begin{document}\n\\includegraphics{figures/plot}\n\n\\includegraphics{up}\n\\end{document}\n",
                ),
                ("paper/figures/plot.png", &main_copy),
                ("figures/plot.png", &tagged_png("project root")),
                ("shared/up.png", &tagged_png("shared")),
            ],
        );
        let Some(docx) = real_export(root, "paper/main.tex", "docx") else {
            return;
        };
        let docx = docx.unwrap();
        assert!(docx.warnings.is_empty(), "{:?}", docx.warnings);
        let media = media_with_extension(&docx.file, "word/media/", ".png");
        assert_eq!(media.len(), 2, "{media:?}");
        assert!(media
            .iter()
            .any(|name| archive_entry(&docx.file, name) == main_copy));
        assert!(!media
            .iter()
            .any(|name| archive_entry(&docx.file, name) == tagged_png("project root")));
    }

    #[test]
    fn pdf_figures_become_pictures_of_the_same_size() {
        let Some(typst) = bundled_tool("typst") else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[
                (
                    "main.tex",
                    b"\\documentclass{book}\n\\usepackage{graphicx}\n\\begin{document}\n\\chapter{One}\n\\includegraphics{figure}\n\n\\includegraphics[width=1in]{figure}\n\\end{document}\n",
                ),
                (
                    "figure.typ",
                    b"#set page(width: 3in, height: 2in)\n#rect(width: 100%, height: 100%, fill: blue)\n",
                ),
            ],
        );
        let drawn = std::process::Command::new(typst)
            .arg("compile")
            .arg(root.join("figure.typ"))
            .arg(root.join("figure.pdf"))
            .status()
            .unwrap();
        assert!(drawn.success());
        let Some(docx) = real_export(root, "main.tex", "docx") else {
            return;
        };
        let docx = docx.unwrap();
        assert!(docx.warnings.is_empty(), "{:?}", docx.warnings);
        assert!(media_with_extension(&docx.file, "word/media/", ".pdf").is_empty());
        assert_eq!(
            media_with_extension(&docx.file, "word/media/", ".png").len(),
            1
        );
        let document = String::from_utf8(archive_entry(&docx.file, "word/document.xml")).unwrap();
        assert!(
            document.contains("cx=\"2743200\" cy=\"1828800\""),
            "{document}"
        );
        assert!(
            document.contains("cx=\"914400\" cy=\"609600\""),
            "{document}"
        );

        let epub = real_export(root, "main.tex", "epub").unwrap().unwrap();
        assert!(media_with_extension(&epub.file, "EPUB/media/", ".pdf").is_empty());
        assert_eq!(
            media_with_extension(&epub.file, "EPUB/media/", ".png").len(),
            1
        );

        let html = real_export(root, "main.tex", "html").unwrap().unwrap();
        let page = std::fs::read_to_string(&html.file).unwrap();
        assert!(!page.contains("application/pdf"), "{page}");
        assert!(page.contains("data:image/png"), "{page}");
    }

    #[test]
    fn beamer_frames_become_one_slide_each() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[
                (
                    "main.tex",
                    b"\\documentclass{beamer}\n\\title{Deck}\n\\begin{document}\n\\frame{\\titlepage}\n\\begin{frame}\n\\titlepage\n\\end{frame}\n\\begin{frame}{First}\nBody one\n\\end{frame}\n\\begin{frame}\n\\frametitle{Second}\nBody two\n\\includegraphics[width=0.5\\textwidth]{figs/raster}\n\\end{frame}\n\\begin{frame}<1->[t]{Third}{Sub}\n\\begin{columns}\n\\begin{column}{0.5\\textwidth}Left\\end{column}\n\\begin{column}{0.5\\textwidth}Right\\end{column}\n\\end{columns}\n\\end{frame}\n\\section{Part}\n\\subsection{Outline only}\n\\subsubsection{Outline detail}\n\\begin{frame}{Fourth}\n\\begin{block}{Note}Inside\\end{block}\n\\end{frame}\n\\begin{frame}\nNo title\n\\end{frame}\n\\end{document}\n",
                ),
                ("figs/raster.png", &tagged_png("frame")),
            ],
        );
        let Some(pptx) = real_export(root, "main.tex", "pptx") else {
            return;
        };
        let pptx = pptx.unwrap();
        let slides = slides(&pptx.file);
        let text = |slide: &str| {
            let mut words = String::new();
            for part in slide.split("<a:t>").skip(1) {
                words.push_str(part.split("</a:t>").next().unwrap_or_default());
                words.push(' ');
            }
            words.trim().to_owned()
        };
        let shown: Vec<String> = slides.iter().map(|slide| text(slide)).collect();
        assert_eq!(
            shown,
            [
                "Deck",
                "First Body one",
                "Second Body two",
                "Third Sub Left Right",
                "Part",
                "Fourth Note Inside",
                "No title",
            ],
            "{slides:?}"
        );
        assert!(slides[2].contains("<p:pic>"), "{}", slides[2]);
        assert!(!pptx
            .warnings
            .iter()
            .any(|warning| warning.code.contains("skipped")));
    }

    #[test]
    fn pictures_inside_frame_environments_stay_on_their_slides() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[
                (
                    "main.tex",
                    b"\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{Centered}\n\\begin{center}\n\\includegraphics[width=2cm]{a}\n\\end{center}\n\\end{frame}\n\\begin{frame}{Block}\n\\begin{block}{T}\n\\includegraphics[width=2cm]{a}\n\\end{block}\n\\end{frame}\n\\begin{frame}{Boxed}\n\\begin{minipage}{.5\\textwidth}\n\\includegraphics[width=2cm]{a}\n\\end{minipage}\n\\end{frame}\n\\begin{frame}{In a column}\n\\begin{columns}\n\\begin{column}{.5\\textwidth}\n\\begin{center}\n\\includegraphics[width=2cm]{a}\n\\end{center}\n\\end{column}\n\\begin{column}{.5\\textwidth}\nBeside\n\\end{column}\n\\end{columns}\n\\end{frame}\n\\end{document}\n",
                ),
                ("a.png", &tagged_png("frame")),
            ],
        );
        let Some(pptx) = real_export(root, "main.tex", "pptx") else {
            return;
        };
        let slides = slides(&pptx.unwrap().file);
        assert_eq!(slides.len(), 4, "{slides:?}");
        for slide in &slides {
            assert!(slide.contains("<p:pic>"), "{slide}");
        }
        assert!(slides[3].contains("Beside"), "{}", slides[3]);
    }

    #[test]
    fn frames_keep_columns_powerpoint_cannot_lay_out() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[
                (
                    "main.tex",
                    b"\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{Trio}\n\\begin{columns}\n\\begin{column}{.3\\textwidth}\nAlpha\n\\end{column}\n\\begin{column}{.3\\textwidth}\nBeta\n\\end{column}\n\\begin{column}{.3\\textwidth}\nGamma\n\\end{column}\n\\end{columns}\n\\end{frame}\n\\begin{frame}{Commands}\n\\begin{columns}\n\\column{.5\\textwidth}\n\\begin{itemize}\n\\item Listed\n\\end{itemize}\n\\column{.5\\textwidth}\n\\includegraphics{a}\n\\end{columns}\n\\end{frame}\n\\end{document}\n",
                ),
                ("a.png", &tagged_png("frame")),
            ],
        );
        let Some(pptx) = real_export(root, "main.tex", "pptx") else {
            return;
        };
        let pptx = pptx.unwrap();
        let slides = slides(&pptx.file);
        assert_eq!(slides.len(), 2, "{slides:?}");
        for word in ["Alpha", "Beta", "Gamma"] {
            assert!(slides[0].contains(word), "{word}: {}", slides[0]);
        }
        assert!(slides[1].contains("Listed"), "{}", slides[1]);
        assert!(slides[1].contains("<p:pic>"), "{}", slides[1]);
        assert!(pptx.warnings.is_empty(), "{:?}", pptx.warnings);
    }

    #[test]
    fn a_bibliography_inside_a_frame_still_numbers_its_citations() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.tex",
                b"\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{Refs}\nSee \\cite{a}.\n\\begin{thebibliography}{9}\n\\bibitem{a} Author. Title.\n\\end{thebibliography}\n\\end{frame}\n\\end{document}\n",
            )],
        );
        let Some(pptx) = real_export(root, "main.tex", "pptx") else {
            return;
        };
        let slides = slides(&pptx.unwrap().file);
        assert_eq!(slides.len(), 1, "{slides:?}");
        assert!(slides[0].contains("See [1]."), "{}", slides[0]);
        assert!(slides[0].contains("Author. Title."), "{}", slides[0]);
    }

    #[test]
    fn overlay_text_a_slide_loses_is_reported() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.tex",
                b"\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{Steps}\nFirst\\pause\n\\uncover<2>{Second}\n\\only<3>{Third}\n\\end{frame}\n\\end{document}\n",
            )],
        );
        let Some(pptx) = real_export(root, "main.tex", "pptx") else {
            return;
        };
        let warnings = pptx.unwrap().warnings;
        for name in ["uncover", "only"] {
            assert!(
                warnings.iter().any(|warning| {
                    warning.code == "export.warning_content_skipped_at"
                        && warning.params.contains(&("name", name.to_string()))
                }),
                "{name}: {warnings:?}"
            );
        }
        assert_eq!(warnings.len(), 2, "{warnings:?}");
    }

    #[test]
    fn a_block_powerpoint_refuses_is_reported() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.md",
                b"---\ntitle: Deck\n---\n\n## One\n\n::: columns\n::: column\nLeft\n:::\n::: column\nMiddle\n:::\n::: column\nRight\n:::\n:::\n",
            )],
        );
        let Some(pptx) = real_export(root, "main.md", "pptx") else {
            return;
        };
        let warnings = pptx.unwrap().warnings;
        assert_eq!(warnings.len(), 1, "{warnings:?}");
        assert_eq!(warnings[0].code, "export.warning_block_dropped");
        assert_eq!(
            crate::app_error::english(&crate::pandoc_citations::coded_export_error(&warnings[0]))
                .as_deref(),
            Some("Part of the document couldn't be written to this format, so it was left out.")
        );
    }

    #[test]
    fn raw_commands_a_format_ignores_are_not_reported() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.md",
                b"---\ntitle: Deck\n---\n\n# One\n\nBefore\n\n\\newpage\n\nAfter\n",
            )],
        );
        for format in ["docx", "html"] {
            let Some(exported) = real_export(root, "main.md", format) else {
                return;
            };
            let exported = exported.unwrap();
            assert!(exported.warnings.is_empty(), "{:?}", exported.warnings);
        }
    }

    #[test]
    fn the_beamer_frame_shorthand_keeps_its_slides() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.tex",
                b"\\documentclass{beamer}\n\\newcommand{\\hl}[1]{\\textbf{#1}}\n\\begin{document}\n\\frame{\\frametitle{Short}Short \\hl{text}.}\n\\begin{frame}{Long}\nLong text\n\\end{frame}\n\\frame[plain]{Plain text}\n\\end{document}\n",
            )],
        );
        let Some(pptx) = real_export(root, "main.tex", "pptx") else {
            return;
        };
        let slides = slides(&pptx.unwrap().file);
        assert_eq!(slides.len(), 3, "{slides:?}");
        assert!(slides[0].contains("Short"), "{}", slides[0]);
        assert!(slides[0].contains("text"), "{}", slides[0]);
        assert!(slides[1].contains("Long"), "{}", slides[1]);
        assert!(slides[2].contains("Plain text"), "{}", slides[2]);
    }

    #[test]
    fn markdown_slides_keep_their_own_structure() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.md",
                b"---\ntitle: Deck\n---\n\n## One\n\n::: columns\n::: column\nLeft\n:::\n::: column\nRight\n:::\n:::\n\n## Two\n\nBody\n",
            )],
        );
        let Some(pptx) = real_export(root, "main.md", "pptx") else {
            return;
        };
        let slides = slides(&pptx.unwrap().file);
        assert_eq!(slides.len(), 3, "{slides:?}");
        assert!(slides[1].contains("Left") && slides[1].contains("Right"));
    }

    #[test]
    fn exports_name_what_they_could_not_carry_over() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.tex",
                b"\\documentclass{article}\n\\usepackage{tikz}\n\\usepackage{graphicx}\n\\begin{document}\nSee \\cite{nowhere} and Eq.~\\eqref{eq:one}.\n\\begin{equation}\\label{eq:one}\nx\n\\end{equation}\n\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}\n\n\\includegraphics{gone.png}\n\\end{document}\n",
            )],
        );
        let Some(docx) = real_export(root, "main.tex", "docx") else {
            return;
        };
        let docx = docx.unwrap();
        let codes: Vec<&str> = docx.warnings.iter().map(|warning| warning.code).collect();
        for code in [
            "export.warning_content_skipped_at",
            "export.warning_citation_missing",
            "export.warning_image_missing",
            "export.warning_references_unnumbered",
        ] {
            assert!(codes.contains(&code), "{code}: {codes:?}");
        }
        for warning in &docx.warnings {
            let english =
                crate::app_error::english(&crate::pandoc_citations::coded_export_error(warning));
            assert!(english.is_some(), "{warning:?}");
            assert!(!english.unwrap().contains("{{"), "{warning:?}");
        }
    }

    #[test]
    fn a_powerpoint_export_with_a_missing_image_names_it() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.tex",
                b"\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{A}\n\\includegraphics{gone.png}\n\\end{frame}\n\\end{document}\n",
            )],
        );
        let Some(pptx) = real_export(root, "main.tex", "pptx") else {
            return;
        };
        let error = pptx.err().unwrap();
        assert_eq!(error.code, "export.image_missing");
        assert_eq!(
            crate::app_error::english(&crate::pandoc_citations::coded_export_error(&error))
                .as_deref(),
            Some("Oleafly couldn't find the image gone.png. Check its name, then export again.")
        );
    }

    #[test]
    fn text_exports_keep_the_title_author_and_abstract() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.tex",
                b"\\documentclass{article}\n\\title{Paper Title}\n\\author{Ann Author}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\nAbstract text.\n\\end{abstract}\n\\section{Intro}\nBody.\n\\end{document}\n",
            )],
        );
        for format in ["md", "txt"] {
            let Some(exported) = real_export(root, "main.tex", format) else {
                return;
            };
            let text = std::fs::read_to_string(exported.unwrap().file).unwrap();
            for wanted in ["Paper Title", "Ann Author", "Abstract text."] {
                assert!(text.contains(wanted), "{format}: {text}");
            }
        }
    }

    #[test]
    fn epub_math_is_mathml() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.md",
                b"---\ntitle: Book\n---\n\n# One\n\n$$\\int_0^1 x^2 dx = \\frac{1}{3}$$\n",
            )],
        );
        let Some(epub) = real_export(root, "main.md", "epub") else {
            return;
        };
        let epub = epub.unwrap();
        let chapter = archive_names(&epub.file)
            .into_iter()
            .find(|name| name.ends_with("ch001.xhtml"))
            .unwrap();
        let text = String::from_utf8(archive_entry(&epub.file, &chapter)).unwrap();
        assert!(text.contains("<math"), "{text}");
        assert!(!text.contains("$$"), "{text}");
    }

    #[test]
    fn markdown_to_typst_keeps_a_discovered_bibliography_and_compiles() {
        let Some(typst) = bundled_tool("typst") else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[
                ("paper/main.md", b"# Method\n\nWe follow [@smith2020].\n"),
                ("paper/refs.bib", SMITH_BIB.as_bytes()),
            ],
        );
        let Some(exported) = real_export(root, "paper/main.md", "typst") else {
            return;
        };
        let exported = exported.unwrap();
        let source = std::fs::read_to_string(&exported.file).unwrap();
        assert!(source.contains("#bibliography((\"refs.bib\"))"), "{source}");
        let folder = exported.file.parent().unwrap();
        std::fs::copy(root.join("paper/refs.bib"), folder.join("refs.bib")).unwrap();
        let compiled = std::process::Command::new(typst)
            .arg("compile")
            .arg(&exported.file)
            .arg(folder.join("out.pdf"))
            .output()
            .unwrap();
        assert!(
            compiled.status.success(),
            "{}",
            String::from_utf8_lossy(&compiled.stderr)
        );
    }

    #[test]
    fn a_source_export_names_an_image_it_could_not_find() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        write_project(
            root,
            &[(
                "main.tex",
                b"\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{gone}\n\\end{document}\n",
            )],
        );
        let Some(exported) = real_export(root, "main.tex", "typst") else {
            return;
        };
        let codes: Vec<&str> = exported
            .unwrap()
            .warnings
            .iter()
            .map(|warning| warning.code)
            .collect();
        assert_eq!(codes, ["export.warning_image_missing"]);
    }

    #[test]
    fn the_export_outcome_keeps_typst_notes_beside_the_warnings() {
        let outcome = super::ExportOutcome {
            warnings: vec!["first".into()],
            ..super::ExportOutcome::default()
        };
        let json = serde_json::to_value(&outcome).unwrap();
        assert_eq!(json["warnings"][0], "first");
        assert_eq!(json["skipped"], serde_json::json!([]));
        assert!(json["outdatedTypst"].is_null());
        assert!(json["readFromSource"].is_null());
    }

    #[test]
    fn docx_export_of_a_root_main_document_keeps_included_text() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(project.path().join("sections")).unwrap();
        std::fs::write(
            project.path().join("main.tex"),
            "\\documentclass{article}\n\\begin{document}\nOpening.\n\\input{sections/intro}\n\\include{sections/outro}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            project.path().join("sections/intro.tex"),
            "Text from the introduction.\n",
        )
        .unwrap();
        std::fs::write(
            project.path().join("sections/outro.tex"),
            "Text from the closing section.\n",
        )
        .unwrap();

        let text = export_docx(&pandoc, project.path(), None, "main.tex").unwrap();

        assert!(text.contains("Text from the introduction."), "{text}");
        assert!(text.contains("Text from the closing section."), "{text}");
    }

    #[test]
    fn docx_export_without_citations_ignores_stray_bibliographies() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        const BROKEN_BIB: &str = "@article{old, author={Smith, title={A}, year=2020}\n";
        let latex = tempfile::tempdir().unwrap();
        std::fs::write(
            latex.path().join("main.tex"),
            "\\documentclass{article}\n\\begin{document}\nA paper without citations.\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(latex.path().join("old-backup.bib"), BROKEN_BIB).unwrap();
        let text = export_docx(&pandoc, latex.path(), None, "main.tex").unwrap();
        assert!(text.contains("A paper without citations."), "{text}");

        std::fs::write(
            latex.path().join("main.tex"),
            "\\documentclass{article}\n\\begin{document}\nStill no citations.\n\\bibliography{old-backup}\n\\end{document}\n",
        )
        .unwrap();
        let text = export_docx(&pandoc, latex.path(), None, "main.tex").unwrap();
        assert!(text.contains("Still no citations."), "{text}");

        let markdown = tempfile::tempdir().unwrap();
        std::fs::write(
            markdown.path().join("main.md"),
            "# Notes\n\nNo citations here.\n",
        )
        .unwrap();
        std::fs::write(markdown.path().join("old-backup.bib"), BROKEN_BIB).unwrap();
        let text = export_docx(&pandoc, markdown.path(), None, "main.md").unwrap();
        assert!(text.contains("No citations here."), "{text}");
    }

    #[test]
    fn docx_export_from_a_non_ascii_folder_reads_its_bibliography_and_numbers() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        // Both the project and the temporary folder sit under names outside
        // CP1252, as they do under C:\Users\<name> for a Japanese profile on
        // an English Windows. Pandoc opens a Lua filter through the ANSI code
        // page there, so the Windows job fails if the filter is handed to
        // pandoc by its absolute path in that temporary folder.
        let outer = tempfile::tempdir().unwrap();
        let root = outer.path().join("Übung 論文");
        let scratch = outer.path().join("論文");
        std::fs::create_dir_all(root.join("paper")).unwrap();
        std::fs::create_dir_all(&scratch).unwrap();
        write_cited_paper(&root);
        let build = tempfile::tempdir().unwrap();
        std::fs::write(
            build.path().join(crate::paths::ENTRY_TEX),
            "\\input{\\detokenize{paper/main.tex}}\n",
        )
        .unwrap();
        std::fs::write(
            build.path().join("_oleafly_entry.aux"),
            "\\relax\n\\newlabel{eq:mae}{{3.2}{3}{}{equation.3.2}{}}\n",
        )
        .unwrap();
        let location =
            crate::project_location::ProjectLocation::library_at("export-test", root.clone());
        let staging = super::export_staging_dir(&location).unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");
        let before = top_level_names(&root);

        let (exported, appeared) = new_names_while(&[&root, &staging, &scratch], || {
            tauri::async_runtime::block_on(super::run_export_pandoc(
                &pandoc,
                super::ExportJob {
                    root: &root,
                    build_dir: Some(build.path().to_path_buf()),
                    main_doc: "paper/main.tex",
                    format: "docx",
                    output: &staged.to_string_lossy(),
                    staging_dir: Some(staging.clone()),
                    temp_dir: Some(&scratch),
                },
            ))
        });
        exported.unwrap();
        let text = docx_text(&staged);

        assert!(text.contains("We follow (Smith 2020)"), "{text}");
        assert!(text.contains("A Title"), "{text}");
        assert!(text.contains("Equation (3.2)"), "{text}");
        assert!(appeared[0].is_empty(), "{appeared:?}");
        assert!(holds_a_filter_folder(&appeared[1]), "{appeared:?}");
        assert!(appeared[2].is_empty(), "{appeared:?}");
        assert_eq!(before, [".oleafly", "paper"]);
        assert_eq!(top_level_names(&root), before);
        assert!(top_level_names(&staging).is_empty());
        assert!(top_level_names(&scratch).is_empty());
    }

    fn write_cited_paper(root: &Path) {
        std::fs::write(
            root.join("paper/main.tex"),
            "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nWe follow \\cite{smith2020}.\n\\begin{equation}\\label{eq:mae} a = b \\end{equation}\nEquation \\eqref{eq:mae}.\n\\bibliography{refs}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(root.join("paper/refs.bib"), SMITH_BIB).unwrap();
    }

    #[test]
    fn docx_export_from_a_linked_folder_stages_nothing_in_it() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folders = tempfile::tempdir().unwrap();
        let folder = folders.path().join("Übung 論文");
        std::fs::create_dir_all(folder.join("paper")).unwrap();
        write_cited_paper(&folder);
        let scratch = folders.path().join("論文");
        std::fs::create_dir_all(&scratch).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let location = crate::project_location::locate(&record.id).unwrap();
        let staging = super::export_staging_dir(&location).unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");
        let before = top_level_names(&location.root);

        let (exported, appeared) = new_names_while(&[&location.root, &staging, &scratch], || {
            tauri::async_runtime::block_on(super::run_export_pandoc(
                &pandoc,
                super::ExportJob {
                    root: &location.root,
                    build_dir: None,
                    main_doc: "paper/main.tex",
                    format: "docx",
                    output: &staged.to_string_lossy(),
                    staging_dir: Some(staging.clone()),
                    temp_dir: Some(&scratch),
                },
            ))
        });
        std::env::remove_var("OLEAFLY_DATA_DIR");
        exported.unwrap();
        let text = docx_text(&staged);

        assert!(text.contains("We follow (Smith 2020)"), "{text}");
        assert!(
            staging.starts_with(data.path().canonicalize().unwrap()),
            "{staging:?}"
        );
        assert!(appeared[0].is_empty(), "{appeared:?}");
        assert!(holds_a_filter_folder(&appeared[1]), "{appeared:?}");
        assert!(appeared[2].is_empty(), "{appeared:?}");
        assert_eq!(before, ["paper"]);
        assert_eq!(top_level_names(&location.root), before);
        assert!(top_level_names(&staging).is_empty());
        assert!(top_level_names(&scratch).is_empty());
    }

    #[test]
    fn docx_export_from_a_canonical_root_reads_a_bibliography_in_a_subfolder() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        // Project roots are canonical: on Windows they carry the `\\?\`
        // prefix. The bibliography sits in a subfolder, where the fallback
        // (files beside the main document or at the root) does not look, so
        // only the declared path can find it.
        let project = tempfile::tempdir().unwrap();
        let root = project.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("paper").join("bib")).unwrap();
        std::fs::write(
            root.join("paper").join("main.tex"),
            "\\documentclass{article}\n\\usepackage{biblatex}\n\\addbibresource{bib/refs.bib}\n\\begin{document}\nWe follow \\cite{smith2020}.\n\\printbibliography\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(root.join("paper").join("bib").join("refs.bib"), SMITH_BIB).unwrap();
        let location =
            crate::project_location::ProjectLocation::library_at("export-test", root.clone());
        let staging = super::export_staging_dir(&location).unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");

        tauri::async_runtime::block_on(super::run_export_pandoc(
            &pandoc,
            super::ExportJob {
                root: &root,
                build_dir: None,
                main_doc: "paper/main.tex",
                format: "docx",
                output: &staged.to_string_lossy(),
                staging_dir: Some(staging),
                temp_dir: None,
            },
        ))
        .unwrap();
        let text = docx_text(&staged);

        assert!(text.contains("We follow (Smith 2020)"), "{text}");
        assert!(
            text.contains("A Title"),
            "the reference list is filled: {text}"
        );
    }

    #[test]
    fn docx_export_reads_same_named_fallback_bibliographies_from_both_folders() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        // Citeproc looks a relative bibliography up from the main document's
        // folder first, so a root refs.bib named "refs.bib" would read the
        // paper's own refs.bib a second time.
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        std::fs::create_dir_all(root.join("paper")).unwrap();
        std::fs::write(
            root.join("paper/main.tex"),
            "\\documentclass{article}\n\\usepackage{natbib}\n\\begin{document}\nSee \\citet{smith2020} and \\citep{jones2021}.\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(root.join("paper/refs.bib"), JONES_BIB).unwrap();
        std::fs::write(root.join("refs.bib"), SMITH_BIB).unwrap();
        let location =
            crate::project_location::ProjectLocation::library_at("export-test", root.to_path_buf());
        let staging = super::export_staging_dir(&location).unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");

        tauri::async_runtime::block_on(super::run_export_pandoc(
            &pandoc,
            super::ExportJob {
                root,
                build_dir: None,
                main_doc: "paper/main.tex",
                format: "docx",
                output: &staged.to_string_lossy(),
                staging_dir: Some(staging),
                temp_dir: None,
            },
        ))
        .unwrap();
        let text = docx_text(&staged);

        assert!(text.contains("See Smith (2020) and (Jones 2021)"), "{text}");
    }

    #[test]
    fn docx_export_names_an_unreadable_fallback_bibliography_from_the_root() {
        let Some(pandoc) = pandoc_for_tests() else {
            return;
        };
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        std::fs::create_dir_all(root.join("paper")).unwrap();
        std::fs::write(
            root.join("paper/main.tex"),
            "\\documentclass{article}\n\\begin{document}\nSee \\cite{smith2020}.\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            root.join("paper/broken.bib"),
            "@article{smith2020, author={Smith, title={A}, year=2020}\n",
        )
        .unwrap();
        let location =
            crate::project_location::ProjectLocation::library_at("export-test", root.to_path_buf());
        let staging = super::export_staging_dir(&location).unwrap();
        let output = tempfile::tempdir().unwrap();
        let staged = output.path().join("out.docx");

        let error = tauri::async_runtime::block_on(super::run_export_pandoc(
            &pandoc,
            super::ExportJob {
                root,
                build_dir: None,
                main_doc: "paper/main.tex",
                format: "docx",
                output: &staged.to_string_lossy(),
                staging_dir: Some(staging),
                temp_dir: None,
            },
        ))
        .unwrap_err();

        assert_eq!(
            crate::app_error::english(&error).map(|message| message
                .starts_with("Oleafly couldn't read the bibliography paper/broken.bib.")),
            Some(true),
            "{error}"
        );
    }

    #[test]
    fn export_staging_lives_in_the_project_data_area() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let library = tempfile::tempdir().unwrap();
        let location = crate::project_location::ProjectLocation::library_at(
            "export-test",
            library.path().to_path_buf(),
        );
        let staging = super::export_staging_dir(&location).unwrap();
        assert_eq!(
            staging,
            library
                .path()
                .canonicalize()
                .unwrap()
                .join(".oleafly")
                .join(crate::pandoc_citations::STAGING_DIR)
        );

        let folders = tempfile::tempdir().unwrap();
        let folder = folders.path().join("thesis");
        std::fs::create_dir(&folder).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let linked = crate::project_location::locate(&record.id).unwrap();
        let staging = super::export_staging_dir(&linked).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(
            staging.starts_with(data.path().canonicalize().unwrap()),
            "{staging:?}"
        );
        assert!(staging.is_dir());
        assert!(top_level_names(&folder).is_empty());
    }

    fn import_into_new_project(
        source: &Path,
        target: &str,
    ) -> (tempfile::TempDir, std::path::PathBuf) {
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let id = tauri::async_runtime::block_on(super::import_document_file(
            source.to_string_lossy().into_owned(),
            Some(target.into()),
        ))
        .unwrap();
        let dir = crate::paths::project_dir(&id).unwrap();
        (data, dir)
    }

    #[test]
    fn markdown_import_to_latex_keeps_citations_and_copies_the_bibliography() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let sources = tempfile::tempdir().unwrap();
        let paper = sources.path().join("paper.md");
        std::fs::write(
            &paper,
            "# Method\n\nWe follow prior work [@smith2020] and compare with @jones2021.\n\n# References\n",
        )
        .unwrap();
        std::fs::write(
            sources.path().join("refs.bib"),
            format!("{SMITH_BIB}\n{JONES_BIB}"),
        )
        .unwrap();

        let (_data, dir) = import_into_new_project(&paper, "latex");
        let tex = std::fs::read_to_string(dir.join("main.tex")).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(!tex.contains("{[}@"), "{tex}");
        assert!(tex.contains("\\citep{smith2020}"), "{tex}");
        assert!(tex.contains("\\citet{jones2021}"), "{tex}");
        assert!(tex.contains("\\bibliography{refs.bib}"), "{tex}");
        assert!(dir.join("refs.bib").is_file());
    }

    #[test]
    fn a_converted_document_is_named_by_its_title_then_its_cleaned_file_name() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let sources = tempfile::tempdir().unwrap();
        let titled = sources.path().join("field_notes.md");
        std::fs::write(&titled, "---\ntitle: Tidal flats survey\n---\n\nText.\n").unwrap();
        let plain = sources.path().join("rainfall_report.md");
        std::fs::write(&plain, "Text.\n").unwrap();

        let names = [&titled, &plain].map(|source| {
            let (_data, dir) = import_into_new_project(source, "latex");
            let meta: super::ProjectMeta =
                serde_json::from_str(&std::fs::read_to_string(dir.join("project.json")).unwrap())
                    .unwrap();
            meta.name
        });
        std::env::remove_var("OLEAFLY_DATA_DIR");
        assert_eq!(names, ["Tidal flats survey", "Rainfall report"]);
    }

    #[test]
    fn markdown_import_copies_named_bibliographies_under_local_names() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let sources = tempfile::tempdir().unwrap();
        let zotero = tempfile::tempdir().unwrap();
        let library = zotero.path().join("My Library.bib");
        std::fs::write(&library, SMITH_BIB).unwrap();
        std::fs::write(sources.path().join("unrelated.bib"), JONES_BIB).unwrap();
        let paper = sources.path().join("paper.md");
        std::fs::write(
            &paper,
            format!(
                "---\ntitle: Paper\nbibliography:\n  - \"{}\"\n  - ~/oleafly-missing-folder/lost.bib\n---\n\nWe follow prior work [@smith2020].\n",
                library.to_string_lossy().replace('\\', "/")
            ),
        )
        .unwrap();

        let (_data, dir) = import_into_new_project(&paper, "latex");
        let tex = std::fs::read_to_string(dir.join("main.tex")).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(tex.contains("\\citep{smith2020}"), "{tex}");
        assert!(tex.contains("\\bibliography{My-Library.bib}"), "{tex}");
        assert!(dir.join("My-Library.bib").is_file());
        assert!(!dir.join("unrelated.bib").exists());
        let zotero_path = zotero.path().to_string_lossy().replace('\\', "/");
        assert!(!tex.contains(&zotero_path), "{tex}");
        assert!(!tex.contains("textasciitilde"), "{tex}");
        assert!(!tex.contains("oleafly-missing-folder"), "{tex}");
        assert!(
            tex.contains("lost.bib"),
            "the note names the missing file: {tex}"
        );
    }

    #[test]
    fn markdown_import_with_late_front_matter_never_writes_a_home_path() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        // Pandoc reads all three front matters; none names a file this
        // machine has, and there is no .bib beside the source. The last one
        // is indented with a tab, which the Rust YAML reader rejects.
        for (text, noted) in [
            ("\n---\nbibliography: \"/Users/someone/Zotero/My Library.bib\"\n---\n\nSee [@smith2020].\n", true),
            ("Intro.\n\n---\nbibliography: \"/Users/someone/Zotero/My Library.bib\"\n---\n\nSee [@smith2020].\n", true),
            ("---\nbibliography:\n\t- \"/Users/someone/Zotero/My Library.bib\"\n---\n\nSee [@smith2020].\n", false),
        ] {
            let sources = tempfile::tempdir().unwrap();
            let paper = sources.path().join("paper.md");
            std::fs::write(&paper, text).unwrap();

            let (_data, dir) = import_into_new_project(&paper, "latex");
            let tex = std::fs::read_to_string(dir.join("main.tex")).unwrap();
            std::env::remove_var("OLEAFLY_DATA_DIR");

            assert!(tex.contains("\\citep{smith2020}"), "{tex}");
            assert!(!tex.contains("/Users"), "{tex}");
            assert!(!tex.contains("Zotero"), "{tex}");
            assert!(!tex.contains("\\bibliography{"), "{tex}");
            assert_eq!(
                tex.contains("% Oleafly couldn't copy these bibliography files into the project: My Library.bib."),
                noted,
                "{tex}"
            );
        }
    }

    #[test]
    fn typst_import_to_markdown_adds_no_empty_bibliography_entry() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let sources = tempfile::tempdir().unwrap();
        let paper = sources.path().join("paper.typ");
        std::fs::write(&paper, "= Method\n\nPlain text, no citations.\n").unwrap();

        let (_data, dir) = import_into_new_project(&paper, "markdown");
        let markdown = std::fs::read_to_string(dir.join("main.md")).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(markdown.contains("Plain text, no citations."), "{markdown}");
        assert!(!markdown.contains("bibliography"), "{markdown}");
        assert!(!markdown.starts_with("---"), "{markdown}");
    }

    #[test]
    fn typst_import_to_latex_keeps_citations_and_copies_the_bibliography() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let sources = tempfile::tempdir().unwrap();
        let paper = sources.path().join("paper.typ");
        std::fs::write(
            &paper,
            "= Method\n\nSee @smith2020 and #cite(<jones2021>).\n\n#bibliography(\"refs.bib\")\n",
        )
        .unwrap();
        std::fs::write(
            sources.path().join("refs.bib"),
            format!("{SMITH_BIB}\n{JONES_BIB}"),
        )
        .unwrap();

        let (_data, dir) = import_into_new_project(&paper, "latex");
        let tex = std::fs::read_to_string(dir.join("main.tex")).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(tex.contains("\\citep{smith2020}"), "{tex}");
        assert!(tex.contains("\\citep{jones2021}"), "{tex}");
        assert!(tex.contains("\\bibliography{refs.bib}"), "{tex}");
        assert!(dir.join("refs.bib").is_file());
    }

    #[test]
    fn typst_import_names_a_yaml_bibliography_it_cannot_copy() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let sources = tempfile::tempdir().unwrap();
        let paper = sources.path().join("paper.typ");
        std::fs::write(
            &paper,
            "= Method\n\nSee @smith2020.\n\n#bibliography(\"works.yml\", style: \"apa\")\n",
        )
        .unwrap();
        std::fs::write(
            sources.path().join("works.yml"),
            "smith2020:\n  type: article\n  title: A Title\n",
        )
        .unwrap();
        let folder = sources.path().to_string_lossy().replace('\\', "/");

        for (target, main_doc, note) in [
            (
                "latex",
                "main.tex",
                "% Oleafly couldn't copy these bibliography files into the project: works.yml.",
            ),
            (
                "markdown",
                "main.md",
                "<!-- Oleafly couldn't copy these bibliography files into the project: works.yml.",
            ),
        ] {
            let (_data, dir) = import_into_new_project(&paper, target);
            let text = std::fs::read_to_string(dir.join(main_doc)).unwrap();
            std::env::remove_var("OLEAFLY_DATA_DIR");

            assert!(text.contains(note), "{target}: {text}");
            assert!(!text.contains(&folder), "{target}: {text}");
            assert!(!text.contains("bibliography: false"), "{target}: {text}");
            assert!(!dir.join("works.yml").exists(), "{target}");
        }
    }

    #[test]
    fn markdown_import_to_typst_keeps_one_references_heading() {
        let Some(_pandoc) = pandoc_for_tests() else {
            return;
        };
        let _env_guard = crate::paths::data_dir_env_lock();
        let sources = tempfile::tempdir().unwrap();
        let paper = sources.path().join("paper.md");
        std::fs::write(
            &paper,
            "# Method\n\nWe follow prior work [@smith2020].\n\n# References\n",
        )
        .unwrap();
        std::fs::write(sources.path().join("refs.bib"), SMITH_BIB).unwrap();

        let (_data, dir) = import_into_new_project(&paper, "typst");
        let typ = std::fs::read_to_string(dir.join("main.typ")).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert!(typ.contains("@smith2020"), "{typ}");
        assert!(
            typ.contains("#bibliography((\"refs.bib\"), title: [References])"),
            "{typ}"
        );
        assert!(!typ.contains("= References"), "{typ}");
        assert!(dir.join("refs.bib").is_file());
    }

    #[test]
    fn docx_base64_must_decode_and_look_like_zip() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        assert!(super::decode_docx_base64("not base64 ???").is_err());
        let bogus = STANDARD.encode(b"plain text");
        assert!(super::decode_docx_base64(&bogus).is_err());
        let zipish = STANDARD.encode(b"PK\x03\x04rest-of-file");
        assert!(super::decode_docx_base64(&zipish).is_ok());
    }

    #[test]
    fn scratch_project_is_hidden_and_idempotent() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("scratch-project");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let id1 = get_or_create_scratch_project_blocking().unwrap();
        let id2 = get_or_create_scratch_project_blocking().unwrap();
        assert_eq!(id1, id2);
        assert_eq!(id1, SCRATCH_PROJECT_ID);
        let meta = read_meta(&id1).unwrap();
        assert!(meta.hidden);
        assert_eq!(meta.kind, "diagram");
        let listed = super::list_projects_blocking().unwrap();
        assert!(listed.iter().all(|p| p.id != SCRATCH_PROJECT_ID));
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    struct LockedFolder(std::path::PathBuf);

    #[cfg(unix)]
    impl Drop for LockedFolder {
        fn drop(&mut self) {
            use std::os::unix::fs::PermissionsExt as _;
            let _ = std::fs::set_permissions(&self.0, std::fs::Permissions::from_mode(0o700));
        }
    }

    #[cfg(unix)]
    fn tree_with_locked_folder(root: &Path) -> Option<LockedFolder> {
        use std::os::unix::fs::PermissionsExt as _;
        std::fs::write(root.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::create_dir(root.join("figures")).unwrap();
        std::fs::write(root.join("figures/plot.png"), b"png").unwrap();
        let locked = root.join("locked");
        std::fs::create_dir(&locked).unwrap();
        std::fs::write(locked.join("hidden.tex"), "x").unwrap();
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        let guard = LockedFolder(locked);
        if std::fs::read_dir(&guard.0).is_ok() {
            eprintln!("skipping: this user can read a folder with mode 000");
            return None;
        }
        Some(guard)
    }

    #[cfg(unix)]
    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn listing_files_skips_an_unreadable_folder_and_logs_it_once() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("list-files-unreadable");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("list-files-unreadable");
        let project = crate::paths::create_project_dir(&project_id).unwrap();
        let Some(locked) = tree_with_locked_folder(&project) else {
            std::env::remove_var("OLEAFLY_DATA_DIR");
            return;
        };

        let first = super::list_files(project_id.clone()).await.unwrap();
        let second = super::list_files(project_id.clone()).await.unwrap();

        let listed: Vec<_> = first
            .iter()
            .map(|entry| (entry.path.as_str(), entry.is_dir, entry.unreadable))
            .collect();
        assert_eq!(
            listed,
            [
                ("figures", true, false),
                ("figures/plot.png", false, false),
                ("locked", true, true),
                ("main.tex", false, false)
            ]
        );
        assert_eq!(second.len(), 4);
        let log = std::fs::read_to_string(data.join("app.log")).unwrap();
        assert_eq!(log.matches("\"locked\"").count(), 1);
        drop(locked);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn open_files_the_listing_skipped_can_still_be_found_on_disk() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let (id, folder) = linked_fixture(folders.path());
        std::fs::create_dir_all(folder.join("build")).unwrap();
        std::fs::write(folder.join("build/generated.tex"), "generated").unwrap();

        let found = super::existing_project_files(
            id,
            vec![
                "main.tex".into(),
                "build/generated.tex".into(),
                "figures".into(),
                "gone.tex".into(),
                "../outside.tex".into(),
            ],
        )
        .await;
        std::env::remove_var("OLEAFLY_DATA_DIR");

        assert_eq!(found.unwrap(), ["main.tex", "build/generated.tex"]);
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_linked_file_tree_uses_the_folder_listing_and_a_library_tree_is_unchanged() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("thesis");
        std::fs::create_dir_all(folder.join("node_modules/pkg")).unwrap();
        std::fs::write(folder.join("main.tex"), "x").unwrap();
        std::fs::write(folder.join("node_modules/pkg/index.js"), "x").unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let project_id = mutation_project_id("file-tree-library");
        let project = crate::paths::create_project_dir(&project_id).unwrap();
        std::fs::create_dir_all(project.join("node_modules/pkg")).unwrap();
        std::fs::write(project.join("main.tex"), "x").unwrap();
        std::fs::write(project.join("node_modules/pkg/index.js"), "x").unwrap();

        let linked = super::list_file_tree(record.id.clone()).await.unwrap();
        let library = super::list_file_tree(project_id.clone()).await.unwrap();
        let files = super::list_files(record.id.clone()).await.unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");

        let paths = |entries: &[super::FileEntry]| {
            entries
                .iter()
                .map(|entry| entry.path.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(paths(&linked.entries), ["main.tex"]);
        assert!(!linked.truncated);
        assert_eq!(paths(&files), ["main.tex"]);
        assert_eq!(
            paths(&library.entries),
            [
                "main.tex",
                "node_modules",
                "node_modules/pkg",
                "node_modules/pkg/index.js"
            ]
        );
        assert!(!library.truncated);
    }

    #[cfg(unix)]
    #[test]
    fn bounded_file_listing_skips_an_unreadable_folder() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        let Some(locked) = tree_with_locked_folder(&root) else {
            return;
        };
        let cancelled = std::sync::atomic::AtomicBool::new(false);
        let mut listing = super::BoundedFileList {
            entries: Vec::new(),
            scanned_entries: 0,
            truncated: false,
        };
        let limits = super::FileListLimits {
            max_results: 100,
            max_entries: 100,
            deadline: std::time::Instant::now() + std::time::Duration::from_secs(5),
        };

        let listed = super::bounded_list_walk(&root, &root, &mut listing, limits, &cancelled, 0);
        drop(locked);

        listed.unwrap();
        assert_eq!(listing.entries.len(), 4);
        assert!(!listing.truncated);
    }

    #[test]
    fn metadata_writes_skip_semantically_identical_files() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("project.json");
        let compact =
            r##"{"name":"Stable","main_doc":"main.tex","engine":"xetex","color":"#287fd1"}"##;
        std::fs::write(&path, compact).unwrap();
        let mut meta: ProjectMeta = serde_json::from_str(compact).unwrap();

        assert!(!super::write_meta_at_if_changed(&path, &meta).unwrap());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), compact);

        meta.color = "#d12828".into();
        assert!(super::write_meta_at_if_changed(&path, &meta).unwrap());
        let stored: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(stored["color"], "#d12828");

        std::fs::write(&path, "{malformed").unwrap();
        assert!(super::write_meta_at_if_changed(&path, &meta).unwrap());
        std::fs::remove_file(&path).unwrap();
        assert!(super::write_meta_at_if_changed(&path, &meta).unwrap());
        assert!(path.is_file());
    }

    #[test]
    fn a_reconciled_worktree_keeps_the_previous_document_family() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("reconcile-family");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("reconcile-family");
        let project_dir = data.join("projects").join(&project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::write(
            project_dir.join("paper.tex"),
            "\\documentclass{article}\n\\begin{document}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            project_dir.join("aaa.tex"),
            "%\\documentclass{article}\n%\\begin{document}\n",
        )
        .unwrap();
        std::fs::write(project_dir.join("main.typ"), "= Notes\n").unwrap();
        std::fs::write(
            project_dir.join("project.json"),
            r#"{"name":"Gone","main_doc":"gone.tex","engine":"xetex"}"#,
        )
        .unwrap();
        let previous = read_meta(&project_id).unwrap();
        let reconciled = super::reconcile_external_worktree_meta(&project_id, &previous).unwrap();
        assert_eq!(
            (reconciled.main_doc.as_str(), reconciled.engine.as_str()),
            ("paper.tex", "xetex")
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn metadata_setters_leave_an_unchanged_project_json_untouched() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("metadata-unchanged");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("metadata-unchanged");
        let project_dir = data.join("projects").join(&project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::write(project_dir.join("main.tex"), "\\documentclass{article}").unwrap();
        let manifest = project_dir.join("project.json");
        let compact =
            r##"{"name":"Stable","main_doc":"main.tex","engine":"xetex","color":"#287fd1"}"##;
        std::fs::write(&manifest, compact).unwrap();

        super::rename_project_blocking(project_id.clone(), "Stable".into()).unwrap();
        set_main_doc_unlocked(project_id.clone(), "main.tex".into()).unwrap();
        super::set_project_engine_unlocked(&project_id, "xetex", None).unwrap();
        tauri::async_runtime::block_on(super::set_project_color(
            project_id.clone(),
            "#287fd1".into(),
        ))
        .unwrap();
        let previous = read_meta(&project_id).unwrap();
        super::reconcile_external_worktree_meta(&project_id, &previous).unwrap();
        assert_eq!(std::fs::read_to_string(&manifest).unwrap(), compact);

        super::rename_project_blocking(project_id.clone(), "Renamed".into()).unwrap();
        assert_eq!(read_meta(&project_id).unwrap().name, "Renamed");
        assert_ne!(std::fs::read_to_string(&manifest).unwrap(), compact);

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn clearing_the_build_cache_of_an_uncompiled_project_creates_nothing() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("clear-cache-uncompiled");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project = crate::paths::create_project_dir("uncompiled").unwrap();

        super::clear_build_cache_blocking("uncompiled".into()).unwrap();

        assert!(!project.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn project_listing_reports_previews_without_creating_build_directories() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("listing-build-free");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let project_id = mutation_project_id("listing-build-free");
        let project_dir = data.join("projects").join(&project_id);
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::write(project_dir.join("main.tex"), "\\documentclass{article}").unwrap();
        write_meta_at(
            &project_dir.join("project.json"),
            &ProjectMeta {
                name: "Fresh".into(),
                main_doc: "main.tex".into(),
                engine: "xetex".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();

        let listed = super::list_projects_blocking().unwrap();
        assert!(
            !listed
                .iter()
                .find(|project| project.id == project_id)
                .unwrap()
                .has_preview
        );
        assert!(!project_dir.join(".oleafly").exists());

        let build = project_dir.join(".oleafly").join("build");
        std::fs::create_dir_all(&build).unwrap();
        std::fs::write(
            build.join(format!("{}.pdf", crate::paths::ENTRY_STEM)),
            b"%PDF",
        )
        .unwrap();
        let listed = super::list_projects_blocking().unwrap();
        assert!(
            listed
                .iter()
                .find(|project| project.id == project_id)
                .unwrap()
                .has_preview
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn project_enumeration_excludes_internal_invalid_and_unreadable_directories() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("project-enumeration");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let projects = crate::paths::projects_root().unwrap();

        let project_meta = |name: &str| ProjectMeta {
            latex_build: None,
            dictionary_locale: None,
            name: name.into(),
            main_doc: "main.tex".into(),
            engine: "xetex".into(),
            color: String::new(),
            kind: String::new(),
            exports: Vec::new(),
            hidden: false,
            forked_from: None,
            tex: None,
            tex_flavor: None,
            typst: None,
            allow_shell_escape: false,
            checkpoints: oleafly_core::CheckpointPolicy::default(),
            pdf_sync: None,
            extra: HashMap::new(),
        };

        let valid = projects.join("valid-project");
        std::fs::create_dir(&valid).unwrap();
        std::fs::write(valid.join("main.tex"), "valid").unwrap();
        write_meta_at(&valid.join("project.json"), &project_meta("Valid")).unwrap();

        let missing = projects.join("missing-metadata");
        std::fs::create_dir(&missing).unwrap();
        let corrupt = projects.join("corrupt-metadata");
        std::fs::create_dir(&corrupt).unwrap();
        std::fs::write(corrupt.join("project.json"), "{not json").unwrap();
        let invalid = projects.join("invalid.project");
        std::fs::create_dir(&invalid).unwrap();
        write_meta_at(
            &invalid.join("project.json"),
            &project_meta("Invalid identifier"),
        )
        .unwrap();

        let staging = projects.join(".oleafly-pdf-import-test");
        let published = projects.join("published-project");
        let ready = Arc::new(std::sync::Barrier::new(2));
        let publish = Arc::new(std::sync::Barrier::new(2));
        let worker = {
            let ready = Arc::clone(&ready);
            let publish = Arc::clone(&publish);
            let staging = staging.clone();
            let published = published.clone();
            std::thread::spawn(move || {
                std::fs::create_dir(&staging).unwrap();
                std::fs::write(staging.join("main.tex"), "staged").unwrap();
                write_meta_at(
                    &staging.join("project.json"),
                    &ProjectMeta {
                        latex_build: None,
                        dictionary_locale: None,
                        name: "Published".into(),
                        main_doc: "main.tex".into(),
                        engine: "xetex".into(),
                        color: String::new(),
                        kind: String::new(),
                        exports: Vec::new(),
                        hidden: false,
                        forked_from: None,
                        tex: None,
                        tex_flavor: None,
                        typst: None,
                        allow_shell_escape: false,
                        checkpoints: oleafly_core::CheckpointPolicy::default(),
                        pdf_sync: None,
                        extra: HashMap::new(),
                    },
                )
                .unwrap();
                ready.wait();
                publish.wait();
                std::fs::rename(&staging, &published).unwrap();
            })
        };

        ready.wait();
        let staged_listing = super::list_projects_blocking().unwrap();
        assert_eq!(
            staged_listing
                .iter()
                .map(|project| project.id.as_str())
                .collect::<Vec<_>>(),
            ["valid-project"]
        );
        assert!(search_docs("staged".into()).await.unwrap().is_empty());
        assert_eq!(
            search_docs("valid".into()).await.unwrap()[0].project_id,
            "valid-project"
        );
        publish.wait();
        worker.join().unwrap();

        let published_listing = super::list_projects_blocking().unwrap();
        let mut ids: Vec<_> = published_listing
            .iter()
            .map(|project| project.id.as_str())
            .collect();
        ids.sort_unstable();
        assert_eq!(ids, ["published-project", "valid-project"]);

        let log = std::fs::read_to_string(data.join("app.log")).unwrap();
        assert_eq!(
            log.matches("\"missing-metadata\": it has no project.json")
                .count(),
            1
        );
        assert!(log.contains("corrupt-metadata"));
        assert!(log.contains("invalid.project"));
        assert!(!log.contains(".oleafly-pdf-import-test"));

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn note_project_is_a_visible_note_with_its_related_project() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-project");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let source = "---\ntitle: Masking\nicon: 🧪\n---\n\nRun 3 reached 64.1%.\n";
        let id = create_note_project_from(
            "Masking".to_string(),
            source.to_string(),
            Some("paper-1".to_string()),
        )
        .unwrap();
        let meta = read_meta(&id).unwrap();
        assert_eq!(meta.kind, NOTE_KIND);
        assert_eq!(meta.main_doc, NOTE_FILE);
        assert_eq!(meta.engine, "markdown");
        assert!(!meta.hidden);
        let dir = crate::paths::project_dir(&id).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join(NOTE_FILE)).unwrap(),
            source
        );
        assert!(!dir.join(".git").exists(), "a note gets no repository");
        let listed = list_projects_blocking()
            .unwrap()
            .into_iter()
            .find(|project| project.id == id)
            .unwrap();
        assert_eq!(listed.kind, NOTE_KIND);
        assert_eq!(listed.related_project.as_deref(), Some("paper-1"));
        let facts = crate::note_facts::note_facts_blocking(None, None).unwrap();
        assert_eq!(facts.len(), 1);
        assert_eq!(facts[0].id, id);
        assert_eq!(facts[0].icon.as_deref(), Some("🧪"));
        assert_eq!(facts[0].related_project.as_deref(), Some("paper-1"));
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_note_links_only_to_a_project_in_the_library_that_is_not_a_note() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-project-related-check");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let paper = create_blank_project("Paper".to_string()).unwrap();
        let other = create_note_project_from("Other".to_string(), String::new(), None).unwrap();
        let create = |related: Option<&str>| {
            tauri::async_runtime::block_on(super::create_note_project(
                "Linked".to_string(),
                String::new(),
                related.map(str::to_string),
            ))
        };
        let code = |error: String| crate::app_error::code(&error);
        assert_eq!(
            code(create(Some("missing-project")).unwrap_err()).as_deref(),
            Some("notes.related_missing")
        );
        assert_eq!(
            code(create(Some(&other)).unwrap_err()).as_deref(),
            Some("notes.related_is_note")
        );
        assert!(create(Some("../escape"))
            .unwrap_err()
            .contains("illegal project id"));
        let linked = create(Some(&paper)).unwrap();
        assert_eq!(
            read_meta(&linked).unwrap().extra[super::RELATED_PROJECT_KEY],
            paper.as_str()
        );
        assert!(create(None).is_ok());
        let relink = |related: &str| {
            tauri::async_runtime::block_on(super::set_note_related_project(
                linked.clone(),
                Some(related.to_string()),
            ))
        };
        assert_eq!(
            code(relink(&other).unwrap_err()).as_deref(),
            Some("notes.related_is_note")
        );
        assert_eq!(
            code(relink("missing-project").unwrap_err()).as_deref(),
            Some("notes.related_missing")
        );
        for code in ["notes.related_missing", "notes.related_is_note"] {
            let text: String = crate::app_error::AppError::new(code).into();
            assert!(crate::app_error::english(&text).is_some(), "{code}");
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_linked_folder_whose_note_declares_itself_is_listed_as_a_note() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let folder = folders.path().join("lab-note");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(
            folder.join(NOTE_FILE),
            "---\nkind : note\nid: n-1\n---\nBody\n",
        )
        .unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let state = crate::project_location::linked_state_dir(&record.id)
            .unwrap()
            .unwrap();
        std::fs::create_dir_all(&state).unwrap();
        std::fs::write(
            state.join(crate::project_location::MANIFEST_FILE),
            serde_json::json!({"name": "Lab note", "main_doc": NOTE_FILE}).to_string(),
        )
        .unwrap();
        let kind = list_projects_blocking()
            .unwrap()
            .into_iter()
            .find(|project| project.id == record.id)
            .map(|project| project.kind);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        assert_eq!(kind.as_deref(), Some(NOTE_KIND));
    }

    #[test]
    fn note_project_refuses_a_malformed_related_project() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-project-bad-related");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let error = create_note_project_from(
            "Bad".to_string(),
            String::new(),
            Some("../escape".to_string()),
        )
        .unwrap_err();
        assert!(error.contains("illegal project id"));
        let without = create_note_project_from("Plain".to_string(), String::new(), None).unwrap();
        let listed = list_projects_blocking()
            .unwrap()
            .into_iter()
            .find(|project| project.id == without)
            .unwrap();
        assert_eq!(listed.related_project, None);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn note_asset_names_are_portable() {
        assert_eq!(
            note_asset_name("figures/Loss curve (v2).PNG"),
            ("Loss-curve-v2".to_string(), "png".to_string())
        );
        assert_eq!(
            note_asset_name("out/.hidden"),
            ("hidden".to_string(), String::new())
        );
        assert_eq!(
            note_asset_name("out/???.csv"),
            ("artifact".to_string(), "csv".to_string())
        );
        assert_eq!(note_asset_name("Makefile").0, "Makefile");
        assert_eq!(note_asset_name(&"a".repeat(200)).0.len(), 60);
        assert_eq!(
            note_asset_path("figs/loss.png", "1a2b3c4d5e6f", 1),
            "assets/loss-1a2b3c4d.png"
        );
        assert_eq!(
            note_asset_path("figs/loss.png", "1a2b3c4d5e6f", 2),
            "assets/loss-1a2b3c4d-2.png"
        );
        assert_eq!(
            note_asset_path("Makefile", "ff00ff00ff", 1),
            "assets/Makefile-ff00ff00"
        );
        assert_eq!(
            note_origin_path("assets/loss-1a2b3c4d.png"),
            "assets/origins/loss-1a2b3c4d.png.json"
        );
    }

    #[test]
    fn note_asset_names_fit_every_file_system() {
        let wide = "\u{20000}".repeat(60);
        let path = note_asset_path(&format!("{wide}.png"), "1a2b3c4d5e6f", 99);
        let origin = note_origin_path(&path);
        let name = origin.rsplit('/').next().unwrap();
        assert!(name.len() <= 200, "{} bytes", name.len());
        assert!(path.starts_with("assets/\u{20000}"));
        assert_eq!(note_asset_name(&"é".repeat(80)).0, "é".repeat(60));
    }

    #[test]
    fn a_fresh_note_id_replaces_only_the_front_matter_id() {
        assert_eq!(
            super::with_fresh_note_id(
                "\u{feff}---\r\ntitle: A\r\nid: old\r\n---\r\nid: body\r\n",
                "new"
            )
            .as_deref(),
            Some("\u{feff}---\r\ntitle: A\r\nid: new\r\n---\r\nid: body\r\n")
        );
        assert_eq!(
            super::with_fresh_note_id("---\nid: a\nid: b # x\n---\n", "c").as_deref(),
            Some("---\nid: a\nid: c\n---\n")
        );
        assert_eq!(super::with_fresh_note_id("---\ntitle: A\n---\n", "c"), None);
        assert_eq!(super::with_fresh_note_id("id: a\n", "c"), None);
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn a_duplicated_note_gets_its_own_id() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("duplicate-note-id");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let source = create_note_project_from(
            "Masking".into(),
            "---\nkind: note\nid: n-1\n---\nBody\n".into(),
            None,
        )
        .unwrap();
        let copy = duplicate_project(source.clone(), "Masking copy".into())
            .await
            .unwrap();
        let read = |id: &str| {
            std::fs::read_to_string(crate::paths::project_dir(id).unwrap().join(NOTE_FILE)).unwrap()
        };
        let id_of = |text: &str| {
            oleafly_core::front_matter::split(text)
                .unwrap()
                .scalar("id")
                .unwrap()
        };
        assert_eq!(id_of(&read(&source)), "n-1");
        let copied = read(&copy);
        assert_ne!(id_of(&copied), "n-1");
        assert!(copied.starts_with("---\nkind: note\nid: "));
        assert!(copied.ends_with("\n---\nBody\n"));
        let paper = super::create_blank_project("Paper".into()).unwrap();
        let paper_copy = duplicate_project(paper.clone(), "Paper copy".into())
            .await
            .unwrap();
        assert!(!crate::paths::project_dir(&paper_copy)
            .unwrap()
            .join(NOTE_FILE)
            .exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn discarding_unopened_notes_removes_each_one_and_reports_the_missing_ones() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("batch-discard");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let created: Vec<String> = (0..3)
            .map(|index| {
                create_note_project_from(format!("Imported {index}"), "Body".into(), None).unwrap()
            })
            .collect();
        let mut ids = created.clone();
        ids.push("never-created".into());
        let failed = super::discard_unopened_projects(ids);
        assert_eq!(
            failed.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(),
            vec!["never-created"]
        );
        let projects = crate::paths::projects_root().unwrap();
        for id in &created {
            assert!(!projects.join(id).exists());
        }
        assert!(super::discard_unopened_projects(Vec::new()).is_empty());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_note_is_recognised_from_its_own_front_matter() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-declared");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let joined = crate::paths::create_project_dir("joined-note").unwrap();
        std::fs::write(
            joined.join(NOTE_FILE),
            "---\ntitle: Shared\nkind: note\n---\nHi\n",
        )
        .unwrap();
        write_meta_at(
            &joined.join("project.json"),
            &ProjectMeta {
                name: "Shared".into(),
                main_doc: NOTE_FILE.into(),
                engine: "markdown".into(),
                ..read_meta("joined-note").unwrap()
            },
        )
        .unwrap();
        let _shared = crate::collab::testing::share("joined-note");
        let older = crate::paths::create_project_dir("older-note-md").unwrap();
        std::fs::write(older.join(NOTE_FILE), "---\nkind: note\n---\nMine\n").unwrap();
        write_meta_at(
            &older.join("project.json"),
            &ProjectMeta {
                name: "Older".into(),
                main_doc: NOTE_FILE.into(),
                engine: "markdown".into(),
                ..read_meta("older-note-md").unwrap()
            },
        )
        .unwrap();
        let plain = crate::paths::create_project_dir("plain-md").unwrap();
        std::fs::write(plain.join("main.md"), "---\nkind: note\n---\n").unwrap();
        write_meta_at(
            &plain.join("project.json"),
            &ProjectMeta {
                name: "Plain".into(),
                main_doc: "main.md".into(),
                engine: "markdown".into(),
                ..read_meta("plain-md").unwrap()
            },
        )
        .unwrap();
        let listed = list_projects_blocking().unwrap();
        let kind_of = |id: &str| {
            listed
                .iter()
                .find(|project| project.id == id)
                .unwrap()
                .kind
                .clone()
        };
        assert_eq!(kind_of("joined-note"), NOTE_KIND);
        assert_eq!(kind_of("older-note-md"), "document");
        assert!(!super::is_note(
            "older-note-md",
            &read_meta("older-note-md").unwrap()
        ));
        assert_eq!(kind_of("plain-md"), "document");
        assert!(crate::note_facts::note_facts_blocking(None, None)
            .unwrap()
            .iter()
            .any(|facts| facts.id == "joined-note"));
        set_note_related_project_blocking("joined-note", Some("paper-3".into())).unwrap();
        assert_eq!(read_meta("joined-note").unwrap().kind, NOTE_KIND);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    fn origin(task: &str, source: &str, sha256: &str) -> NoteAssetOrigin {
        NoteAssetOrigin {
            sha256: sha256.to_string(),
            copied_at: 1,
            project_id: "paper-1".to_string(),
            task_id: task.to_string(),
            source_path: source.to_string(),
            runtime_id: "acp".to_string(),
            agent_id: "claude".to_string(),
            model_id: "default".to_string(),
            finished_at: Some(2),
        }
    }

    fn sha(bytes: &[u8]) -> String {
        crate::collab::disk::sha256_hex(bytes)
    }

    #[test]
    fn copying_into_a_note_names_files_by_content_and_records_each_origin_on_its_own() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-asset-copy");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let note = create_note_project_from("Note".to_string(), String::new(), None).unwrap();
        let dir = crate::paths::project_dir(&note).unwrap();
        let one = sha(b"png-1");
        let two = sha(b"png-2");

        let first = copy_into_note(&note, b"png-1", origin("t1", "figs/loss.png", &one)).unwrap();
        let first_path = format!("assets/loss-{}.png", &one[..8]);
        assert_eq!(
            first,
            NoteAssetCopy {
                path: first_path.clone(),
                reused: false
            }
        );
        assert_eq!(std::fs::read(dir.join(&first_path)).unwrap(), b"png-1");

        let again = copy_into_note(&note, b"png-1", origin("t9", "other/loss.png", &one)).unwrap();
        assert_eq!(again.path, first_path);
        assert!(again.reused);

        let newer = copy_into_note(&note, b"png-2", origin("t2", "figs/loss.png", &two)).unwrap();
        assert_eq!(newer.path, format!("assets/loss-{}.png", &two[..8]));
        assert!(!newer.reused);

        std::fs::write(dir.join(&first_path), b"edited").unwrap();
        let replaced =
            copy_into_note(&note, b"png-1", origin("t1", "figs/loss.png", &one)).unwrap();
        assert_eq!(replaced.path, format!("assets/loss-{}-2.png", &one[..8]));
        assert_eq!(std::fs::read(dir.join(&first_path)).unwrap(), b"edited");

        let record: serde_json::Value = serde_json::from_slice(
            &std::fs::read(dir.join(note_origin_path(&first_path))).unwrap(),
        )
        .unwrap();
        assert_eq!(record["version"], 1);
        assert_eq!(record["asset"], first_path.as_str());
        assert_eq!(record["kind"], "task");
        assert_eq!(record["taskId"], "t1");
        assert_eq!(record["sourcePath"], "figs/loss.png");
        assert!(record.get("projectName").is_none());
        assert!(record.get("taskTitle").is_none());
        let second: serde_json::Value = serde_json::from_slice(
            &std::fs::read(dir.join(note_origin_path(&newer.path))).unwrap(),
        )
        .unwrap();
        assert_eq!(second["taskId"], "t2");
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copying_refuses_a_project_that_is_not_a_note() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-asset-refusals");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let plain = create_blank_project("Plain".to_string()).unwrap();
        let error = copy_into_note(&plain, b"x", origin("t1", "a.png", &sha(b"x"))).unwrap_err();
        assert_eq!(error, "Files can only be copied into a note.");
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copying_a_picked_file_into_a_note_names_it_by_content_and_records_where_it_came_from() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-file-import");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let note = create_note_project_from("Note".to_string(), String::new(), None).unwrap();
        let dir = crate::paths::project_dir(&note).unwrap();
        let outside = test_dir("note-file-import-source");
        let source = outside.join("Analysis run 3.ipynb");
        std::fs::write(&source, b"{\"nbformat\": 4}").unwrap();
        let hash = sha(b"{\"nbformat\": 4}");

        let copy = import_file_into_note(&note, &source).unwrap();
        let path = format!("assets/Analysis-run-3-{}.ipynb", &hash[..8]);
        assert_eq!(
            copy,
            NoteAssetCopy {
                path: path.clone(),
                reused: false
            }
        );
        assert_eq!(
            std::fs::read(dir.join(&path)).unwrap(),
            b"{\"nbformat\": 4}"
        );
        let record: serde_json::Value =
            serde_json::from_slice(&std::fs::read(dir.join(note_origin_path(&path))).unwrap())
                .unwrap();
        assert_eq!(record["version"], 1);
        assert_eq!(record["kind"], "file");
        assert_eq!(record["asset"], path.as_str());
        assert_eq!(record["sha256"], hash.as_str());
        assert_eq!(
            record["fileName"],
            source.file_name().unwrap().to_string_lossy().as_ref()
        );
        assert!(record.get("sourcePath").is_none());
        assert!(!String::from_utf8_lossy(
            &std::fs::read(dir.join(note_origin_path(&path))).unwrap()
        )
        .contains(&*source.parent().unwrap().to_string_lossy()));
        assert!(record["copiedAt"].as_i64().unwrap() > 0);
        assert!(record.get("taskId").is_none());

        let again = import_file_into_note(&note, &source).unwrap();
        assert_eq!(again.path, path);
        assert!(again.reused);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn copying_a_picked_file_refuses_folders_links_large_files_and_plain_projects() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-file-import-refusals");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let note = create_note_project_from("Note".to_string(), String::new(), None).unwrap();
        let plain = create_blank_project("Plain".to_string()).unwrap();
        let outside = test_dir("note-file-import-refusal-sources");
        let small = outside.join("small.ipynb");
        std::fs::write(&small, b"{}").unwrap();
        let large = outside.join("large.ipynb");
        std::fs::File::create(&large)
            .unwrap()
            .set_len(super::NOTE_IMPORT_MAX_BYTES + 1)
            .unwrap();

        assert_eq!(
            import_file_into_note(&note, &outside).unwrap_err(),
            "Only a regular file can be copied into a note."
        );
        assert_eq!(
            import_file_into_note(&note, &large).unwrap_err(),
            "The file is larger than the 64 MiB limit."
        );
        assert!(import_file_into_note(&note, &outside.join("gone.ipynb"))
            .unwrap_err()
            .starts_with("Could not read "));
        assert!(import_file_into_note("../escape", &small)
            .unwrap_err()
            .contains("illegal project id"));
        assert_eq!(
            import_file_into_note(&plain, &small).unwrap_err(),
            "Files can only be copied into a note."
        );
        #[cfg(unix)]
        {
            let link = outside.join("link.ipynb");
            std::os::unix::fs::symlink(&small, &link).unwrap();
            assert_eq!(
                import_file_into_note(&note, &link).unwrap_err(),
                "Only a regular file can be copied into a note."
            );
        }
        let assets = crate::paths::project_dir(&note).unwrap().join("assets");
        assert!(!assets.exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn a_note_can_change_or_drop_its_related_project() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-related-project");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let note = create_note_project_from("Note".to_string(), String::new(), None).unwrap();
        let related = |id: &str| {
            list_projects_blocking()
                .unwrap()
                .into_iter()
                .find(|project| project.id == id)
                .unwrap()
                .related_project
        };
        set_note_related_project_blocking(&note, Some("paper-2".to_string())).unwrap();
        assert_eq!(related(&note).as_deref(), Some("paper-2"));
        set_note_related_project_blocking(&note, Some(String::new())).unwrap();
        assert_eq!(related(&note), None);
        assert!(
            set_note_related_project_blocking(&note, Some("../x".to_string()))
                .unwrap_err()
                .contains("illegal project id")
        );
        assert_eq!(
            set_note_related_project_blocking(&note, Some(note.clone())).unwrap_err(),
            "A note can't be its own project."
        );
        let plain = create_blank_project("Plain".to_string()).unwrap();
        assert_eq!(
            set_note_related_project_blocking(&plain, Some("paper-2".to_string())).unwrap_err(),
            "Only a note has a related project."
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn note_head_stops_at_a_character_boundary() {
        let text = format!("{}é", "a".repeat(NOTE_HEAD_BYTES - 1));
        let head = text_head(text.as_bytes());
        assert_eq!(head.len(), NOTE_HEAD_BYTES - 1);
        assert!(head.chars().all(|c| c == 'a'));
        assert_eq!(text_head("short".as_bytes()), "short");
        let latin1 = b"---\ntitle: caf\xe9\nkind: note\n---\nBody";
        assert!(oleafly_core::front_matter::declares_note(&text_head(
            latin1
        )));
        let invalid = vec![0xffu8; NOTE_HEAD_BYTES * 4];
        assert_eq!(
            text_head(&invalid).chars().count(),
            NOTE_HEAD_BYTES,
            "each bad byte reads as one replacement character"
        );
    }

    #[test]
    fn copying_reuses_a_file_whose_name_differs_only_in_case() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("note-asset-case");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let note = create_note_project_from("Note".to_string(), String::new(), None).unwrap();
        let dir = crate::paths::project_dir(&note).unwrap();
        let hash = sha(b"png-1");
        let on_disk = format!("assets/Loss-{}.png", &hash[..8]);
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(dir.join(&on_disk), b"png-1").unwrap();
        let copy = copy_into_note(&note, b"png-1", origin("t1", "figs/loss.png", &hash)).unwrap();
        assert_eq!(
            copy,
            NoteAssetCopy {
                path: on_disk.clone(),
                reused: true
            }
        );
        let names: Vec<String> = std::fs::read_dir(dir.join("assets"))
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name != "origins")
            .collect();
        assert_eq!(
            names,
            vec![on_disk.trim_start_matches("assets/").to_string()]
        );
        assert!(dir.join(note_origin_path(&on_disk)).is_file());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn diagram_project_has_diagram_kind() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("diagram-project");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let id = create_diagram_project_from(
            "My Diagram".to_string(),
            "\\documentclass{standalone}".to_string(),
            None,
        )
        .unwrap();
        let meta = read_meta(&id).unwrap();
        assert_eq!(meta.kind, "diagram");
        assert_eq!(meta.name, "My Diagram");
        assert!(!meta.hidden);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn diagram_project_wraps_a_bare_tikz_body_into_a_compilable_document() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("diagram-project-bare-body");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let id = create_diagram_project_from(
            "Bare Body".to_string(),
            "\\definecolor{c000000}{HTML}{000000}\n\\begin{tikzpicture}\n\\end{tikzpicture}"
                .to_string(),
            None,
        )
        .unwrap();
        let dir = crate::paths::project_dir(&id).unwrap();
        let main_tex = std::fs::read_to_string(dir.join("main.tex")).unwrap();
        assert!(main_tex.contains("\\documentclass"));
        assert!(main_tex.contains("\\usepackage{tikz}"));
        assert!(main_tex.contains("\\begin{document}"));
        assert!(main_tex.contains("\\end{document}"));
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn diagram_project_leaves_an_already_wrapped_document_untouched() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("diagram-project-already-wrapped");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let source = "\\documentclass[tikz,border=4pt]{standalone}\n\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\n\\end{tikzpicture}\n\\end{document}\n";
        let id =
            create_diagram_project_from("Already Wrapped".to_string(), source.to_string(), None)
                .unwrap();
        let dir = crate::paths::project_dir(&id).unwrap();
        let main_tex = std::fs::read_to_string(dir.join("main.tex")).unwrap();
        assert_eq!(main_tex, source);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn diagram_project_without_a_language_or_with_tikz_stays_a_latex_project() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("diagram-project-tikz");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        for language in [None, Some("tikz".to_string())] {
            let id = create_diagram_project_from(
                "TikZ".to_string(),
                "\\draw (0,0);".to_string(),
                language,
            )
            .unwrap();
            let dir = crate::paths::project_dir(&id).unwrap();
            let main_tex = std::fs::read_to_string(dir.join("main.tex")).unwrap();
            assert!(main_tex.contains("\\begin{document}"));
            assert!(!dir.join("main.typ").exists());
            assert!(!dir.join("main.md").exists());
            let meta = read_meta(&id).unwrap();
            assert_eq!(meta.main_doc, "main.tex");
            assert_eq!(meta.engine, "xetex");
            assert_eq!(meta.kind, "diagram");
            assert!(meta.typst.is_none());
        }
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn typst_diagram_project_compiles_main_typ_with_a_pinned_typst() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("diagram-project-typst");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let body = "#import \"@preview/fletcher:0.5.8\" as fletcher: diagram, node, edge\n#diagram(node((0, 0), [A]), edge(\"->\"), node((1, 0), [B]))\n";
        let id =
            create_diagram_project_from("Flow".to_string(), body.to_string(), Some("typst".into()))
                .unwrap();
        let dir = crate::paths::project_dir(&id).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("main.typ")).unwrap(),
            format!("#set page(width: auto, height: auto, margin: 4pt)\n{body}")
        );
        assert!(!dir.join("main.tex").exists());
        let meta = read_meta(&id).unwrap();
        assert_eq!(meta.main_doc, "main.typ");
        assert_eq!(meta.engine, "typst");
        assert_eq!(meta.kind, "diagram");
        assert_eq!(meta.typst, crate::typst_toolchain::creation_pin("typst"));
        assert_eq!(
            meta.typst.as_ref().and_then(|spec| spec.version.clone()),
            Some(crate::typst_toolchain::default_version())
        );
        assert!(crate::document_engine::engine_for(&meta.engine, &meta.main_doc).is_ok());

        let paged = "#set page(width: 120pt, height: 80pt)\n#rect()\n";
        let id = create_diagram_project_from(
            "Paged".to_string(),
            paged.to_string(),
            Some("typst".into()),
        )
        .unwrap();
        let dir = crate::paths::project_dir(&id).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("main.typ")).unwrap(),
            paged
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn mermaid_diagram_project_is_a_markdown_project_holding_the_source_as_given() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("diagram-project-mermaid");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let source = "```mermaid\nflowchart TD\n    A --> B\n```\n";
        let id = create_diagram_project_from(
            "Chart".to_string(),
            source.to_string(),
            Some("mermaid".into()),
        )
        .unwrap();
        let dir = crate::paths::project_dir(&id).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("main.md")).unwrap(),
            source
        );
        assert!(!dir.join("main.tex").exists());
        let meta = read_meta(&id).unwrap();
        assert_eq!(meta.main_doc, "main.md");
        assert_eq!(meta.engine, "markdown");
        assert_eq!(meta.kind, "diagram");
        assert!(meta.typst.is_none());
        assert!(crate::document_engine::engine_for(&meta.engine, &meta.main_doc).is_ok());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn diagram_project_rejects_an_unknown_language_without_creating_a_project() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("diagram-project-unknown-language");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let projects = crate::paths::projects_root().unwrap();
        let count = || {
            std::fs::read_dir(&projects)
                .map(|entries| entries.count())
                .unwrap_or(0)
        };
        let before = count();
        let error = create_diagram_project_from(
            "Graph".to_string(),
            "digraph { a -> b }".to_string(),
            Some("graphviz".into()),
        )
        .unwrap_err();
        assert!(error.contains("graphviz"), "{error}");
        assert_eq!(count(), before);
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn pandoc_version_gate_accepts_2_19_plus_rejects_older() {
        assert!(pandoc_version_supported(b"pandoc 2.19\nfeatures: ..."));
        assert!(pandoc_version_supported(b"pandoc 3.9.0.2\nfeatures: ..."));
        assert!(!pandoc_version_supported(b"pandoc 2.12\nfeatures: ..."));
        assert!(!pandoc_version_supported(b"pandoc 1.19.2.1\nfeatures: ..."));
        assert!(!pandoc_version_supported(b""));
        assert!(!pandoc_version_supported(b"not pandoc output"));
    }

    #[test]
    fn new_project_starts_from_the_safe_checkpoint_policy() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("new-project-checkpoint-policy");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        std::fs::create_dir_all(&root).unwrap();

        let project_id = super::create_blank_project("Configured".to_string()).unwrap();
        let policy = read_meta(&project_id).unwrap().checkpoints;
        assert_eq!(policy, oleafly_core::CheckpointPolicy::default());
        assert_eq!(policy.mode.as_str(), "engine_dependencies");
        assert!(policy.extra.is_empty());
        assert!(crate::paths::existing_checkpoint_store_dir(&project_id)
            .unwrap()
            .is_none());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn abandoned_reservations_forget_their_identity_and_adoption_never_clones() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let projects = crate::paths::projects_root().unwrap();
        let adopted = oleafly_core::ids::ProjectId::new();
        let first =
            try_reserve_project_directory_adopting(&projects, "adopted-one", true, Some(adopted))
                .unwrap()
                .unwrap();
        assert_eq!(
            crate::project_ids::binding("adopted-one")
                .unwrap()
                .unwrap()
                .project,
            adopted
        );
        assert!(try_reserve_project_directory_adopting(
            &projects,
            "adopted-two",
            true,
            Some(adopted)
        )
        .is_err());
        assert!(!projects.join("adopted-two").exists());
        drop(first);
        assert!(crate::project_ids::binding("adopted-one")
            .unwrap()
            .is_none());
        assert!(!projects.join("adopted-one").exists());
        let scratch = super::get_or_create_scratch_project_blocking().unwrap();
        assert!(crate::project_ids::binding(&scratch).unwrap().is_none());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn duplicate_project_records_the_fork_source() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("duplicate-project-fork");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let source_id = super::create_blank_project("Original Paper".to_string()).unwrap();
        super::set_project_engine_unlocked(&source_id, "latexmk", None).unwrap();
        super::set_project_shell_escape_unlocked(&source_id, true, None).unwrap();
        let source_policy: oleafly_core::CheckpointPolicy =
            serde_json::from_value(serde_json::json!({
                "mode": "engine_dependencies",
                "legacy_always_include": ["source-assets/*.png"]
            }))
            .unwrap();
        super::with_project_metadata(&source_id, || {
            let mut meta = read_meta(&source_id)?;
            meta.checkpoints = source_policy.clone();
            super::write_meta(&source_id, &meta)?;
            Ok(meta)
        })
        .unwrap();
        assert!(read_meta(&source_id).unwrap().allow_shell_escape);
        let source_checkpoint_store = crate::paths::checkpoint_store_dir(&source_id).unwrap();
        oleafly_history::Store::open(&source_checkpoint_store).unwrap();
        let source_binding = crate::project_ids::binding(&source_id).unwrap().unwrap();
        let fork_id = duplicate_project(source_id, "Original Paper (copy)".to_string())
            .await
            .unwrap();
        let fork_binding = crate::project_ids::binding(&fork_id).unwrap().unwrap();
        assert_ne!(fork_binding.project, source_binding.project);
        assert_eq!(fork_binding.duplicated_from, Some(source_binding.project));
        assert!(fork_binding.origin_digest.is_some());
        assert!(source_binding.origin_digest.is_some());
        let meta = read_meta(&fork_id).unwrap();
        assert_eq!(meta.name, "Original Paper (copy)");
        assert_eq!(meta.forked_from.as_deref(), Some("Original Paper"));
        assert_eq!(meta.checkpoints, source_policy);
        assert!(!meta.allow_shell_escape);
        assert!(!std::fs::read_to_string(
            crate::paths::project_dir(&fork_id)
                .unwrap()
                .join("project.json")
        )
        .unwrap()
        .contains("allow_shell_escape"));
        assert!(source_checkpoint_store.exists());
        assert!(crate::paths::existing_checkpoint_store_dir(&fork_id)
            .unwrap()
            .is_none());
        assert!(!root.join("checkpoints").join(&fork_id).exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn shell_escape_consent_is_device_local_and_project_json_cannot_grant_it() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("shell-trust-local");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Untrusted Paper".into()).unwrap();
        let project = crate::paths::project_dir(&project_id).unwrap();

        std::fs::write(
            project.join("project.json"),
            r#"{
  "name": "Untrusted Paper",
  "main_doc": "main.tex",
  "engine": "latexmk",
  "allow_shell_escape": true
}"#,
        )
        .unwrap();
        assert!(!read_meta(&project_id).unwrap().allow_shell_escape);

        let trusted = super::set_project_shell_escape_unlocked(&project_id, true, None).unwrap();
        assert!(trusted.allow_shell_escape);
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);

        let renamed = tauri::async_runtime::block_on(super::rename_project(
            project_id.clone(),
            "Trusted Paper".into(),
        ))
        .unwrap();
        assert_eq!(renamed.name, "Trusted Paper");
        assert!(renamed.allow_shell_escape);
        assert!(!std::fs::read_to_string(project.join("project.json"))
            .unwrap()
            .contains("allow_shell_escape"));
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);

        super::set_project_engine_unlocked(&project_id, "xetex", None).unwrap();
        assert!(!read_meta(&project_id).unwrap().allow_shell_escape);
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);
        assert!(super::set_project_shell_escape_unlocked(&project_id, true, None).is_ok());
        assert!(super::set_project_shell_escape_unlocked(&project_id, false, None).is_ok());
        assert!(!read_meta(&project_id).unwrap().allow_shell_escape);

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn generic_and_agent_file_mutations_cannot_change_project_metadata_or_internals() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("reserved-project-metadata");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Reserved Metadata".into()).unwrap();

        let write_error = super::write_project_file(
            project_id.clone(),
            "project.json".into(),
            "{}".into(),
            None,
            None,
        )
        .await
        .unwrap_err();
        assert!(write_error.contains("managed by Oleafly"));
        assert!(
            super::admit_project_file_write(project_id.clone(), "PROJECT.JSON".into(), None,)
                .err()
                .unwrap()
                .contains("managed by Oleafly")
        );
        assert!(
            super::create_file(project_id.clone(), "project.json".into(), false, None, None)
                .unwrap_err()
                .contains("managed by Oleafly")
        );
        assert!(
            super::delete_file(project_id.clone(), "project.json".into(), None, None)
                .unwrap_err()
                .contains("managed by Oleafly")
        );
        assert!(super::rename_file_blocking(
            project_id.clone(),
            "main.tex".into(),
            "project.json".into(),
            None,
            None,
        )
        .unwrap_err()
        .contains("managed by Oleafly"));
        assert!(super::copy_file(
            project_id.clone(),
            "main.tex".into(),
            "project.json".into(),
            None,
        )
        .await
        .unwrap_err()
        .contains("managed by Oleafly"));

        for internal in [".oleafly/build/marker", ".GIT/config"] {
            assert!(super::write_project_file(
                project_id.clone(),
                internal.into(),
                "untrusted".into(),
                None,
                None,
            )
            .await
            .unwrap_err()
            .contains("managed internally"));
            assert!(
                super::admit_project_file_write(project_id.clone(), internal.into(), None)
                    .err()
                    .unwrap()
                    .contains("managed internally")
            );
        }

        assert!(crate::paths::project_dir(&project_id)
            .unwrap()
            .join("project.json")
            .is_file());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn external_worktree_mutation_is_compile_serialized_and_keeps_the_permission() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("external-worktree-trust");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Git Trust".into()).unwrap();
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        super::set_project_shell_escape_unlocked(&project_id, true, None).unwrap();
        let state = Arc::new(crate::state::AppState::default());

        let compile_guard = state.compile_lock.lock().await;
        let worker_state = Arc::clone(&state);
        let worker_id = project_id.clone();
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let worker = tokio::spawn(async move {
            super::mutate_project_worktree(&worker_state, worker_id, None, move |project| {
                let _ = started_tx.send(());
                std::fs::write(
                    project.join("project.json"),
                    r#"{"name":"Git Trust","main_doc":"main.tex","engine":"xetex"}"#,
                )
                .map_err(|error| error.to_string())?;
                Ok(((), true))
            })
            .await
        });
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(50), started_rx)
                .await
                .is_err()
        );
        drop(compile_guard);
        let changed = worker.await.unwrap().unwrap();
        changed.value.unwrap();
        assert_eq!(changed.project.engine, "xetex");
        assert!(!changed.project.allow_shell_escape);
        assert!(super::shell_escape_trust_path(&project_id)
            .unwrap()
            .exists());

        let changed_back =
            super::mutate_project_worktree(&state, project_id.clone(), None, move |project| {
                std::fs::write(
                    project.join("project.json"),
                    r#"{"name":"Git Trust","main_doc":"main.tex","engine":"latexmk"}"#,
                )
                .map_err(|error| error.to_string())?;
                Ok(((), true))
            })
            .await
            .unwrap();
        changed_back.value.unwrap();
        assert_eq!(changed_back.project.engine, "xetex");
        assert!(!changed_back.project.allow_shell_escape);

        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        super::set_project_shell_escape_unlocked(&project_id, true, None).unwrap();
        let before_failure = super::project_mutation_generation(project_id.clone()).unwrap();
        let failed = super::mutate_project_worktree(
            &state,
            project_id.clone(),
            None,
            move |_project| -> Result<((), bool), String> {
                Err("simulated conflicting pull".into())
            },
        )
        .await
        .unwrap();
        assert_eq!(
            failed.value.unwrap_err(),
            "simulated conflicting pull".to_string()
        );
        assert!(failed.generation > before_failure);
        assert!(failed.project.allow_shell_escape);
        assert!(super::shell_escape_trust_path(&project_id)
            .unwrap()
            .exists());

        let repaired = super::mutate_project_worktree(
            &state,
            project_id.clone(),
            None,
            move |project| -> Result<((), bool), String> {
                std::fs::write(project.join("project.json"), "{malformed")
                    .map_err(|error| error.to_string())?;
                Ok(((), true))
            },
        )
        .await
        .unwrap();
        repaired.value.unwrap();
        assert_eq!(repaired.project.main_doc, "main.tex");
        assert_eq!(repaired.project.engine, "latexmk");
        assert!(repaired.project.allow_shell_escape);
        assert!(serde_json::from_str::<serde_json::Value>(
            &std::fs::read_to_string(
                crate::paths::project_dir(&project_id)
                    .unwrap()
                    .join("project.json")
            )
            .unwrap()
        )
        .is_ok());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn recovering_worktree_mutation_fails_before_metadata_reconciliation() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("recover-before-metadata");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let state = crate::state::AppState::default();

        for corrupt_journal in [false, true] {
            let project_id = super::create_blank_project(format!(
                "Unreconciled {} journal",
                if corrupt_journal {
                    "corrupt"
                } else {
                    "missing"
                }
            ))
            .unwrap();
            super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
            super::set_project_shell_escape_unlocked(&project_id, true, None).unwrap();
            let project = crate::paths::project_dir(&project_id).unwrap();
            let manifest = br#"{"name":"Unreconciled","main_doc":"main.tex","engine":"latexmk"}"#;
            std::fs::write(project.join("project.json"), manifest).unwrap();

            if corrupt_journal {
                let store = oleafly_history::Store::open(
                    crate::paths::checkpoint_store_dir(&project_id).unwrap(),
                )
                .unwrap();
                std::fs::create_dir(store.root().join("restore-transaction")).unwrap();
                std::fs::write(
                    store.root().join("restore-transaction/restore-plan.json"),
                    b"{corrupt",
                )
                .unwrap();
            }
            let internal = project.join(".oleafly");
            std::fs::create_dir(&internal).unwrap();
            std::fs::write(
                internal.join(crate::worktree_lock::RESTORE_PENDING_FILE),
                b"pending",
            )
            .unwrap();

            let before_generation = super::project_mutation_generation(project_id.clone()).unwrap();
            let operation_called = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let operation_called_in_worker = Arc::clone(&operation_called);
            let recovery_project_id = project_id.clone();
            let result = super::mutate_project_worktree_recovering(
                &state,
                project_id.clone(),
                None,
                move |_project| {
                    operation_called_in_worker.store(true, std::sync::atomic::Ordering::SeqCst);
                    crate::checkpoints::recover_interrupted_restore_lock_held(
                        &recovery_project_id,
                    )?;
                    Ok(((), true))
                },
            )
            .await;

            assert!(result.is_err());
            assert!(!operation_called.load(std::sync::atomic::Ordering::SeqCst));
            assert_eq!(
                std::fs::read(project.join("project.json")).unwrap(),
                manifest
            );
            assert!(super::shell_escape_trust_path(&project_id)
                .unwrap()
                .exists());
            assert_eq!(
                super::project_mutation_generation(project_id.clone()).unwrap(),
                before_generation
            );
            assert_eq!(
                state
                    .project_state_revision
                    .load(std::sync::atomic::Ordering::SeqCst),
                0
            );
        }

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[allow(clippy::await_holding_lock)]
    #[tokio::test]
    async fn recovering_worktree_mutation_fails_closed_when_a_marker_remains() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("recover-marker-remains");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Pending restore".into()).unwrap();
        let project = crate::paths::project_dir(&project_id).unwrap();
        let manifest = br#"{"name":"Pending restore","main_doc":"main.tex","engine":"xetex"}"#;
        std::fs::write(project.join("project.json"), manifest).unwrap();
        let before_generation = super::project_mutation_generation(project_id.clone()).unwrap();
        let state = crate::state::AppState::default();

        let result = super::mutate_project_worktree_recovering(
            &state,
            project_id.clone(),
            None,
            move |project| -> Result<((), bool), String> {
                let internal = project.join(".oleafly");
                std::fs::create_dir(&internal).map_err(|error| error.to_string())?;
                std::fs::write(
                    internal.join(crate::worktree_lock::RESTORE_PENDING_FILE),
                    b"pending",
                )
                .map_err(|error| error.to_string())?;
                Err("simulated interrupted restore".into())
            },
        )
        .await;

        assert!(result.err().unwrap().contains("Recovery is still pending"));
        assert_eq!(
            std::fs::read(project.join("project.json")).unwrap(),
            manifest
        );
        assert_eq!(
            super::project_mutation_generation(project_id).unwrap(),
            before_generation
        );
        assert_eq!(
            state
                .project_state_revision
                .load(std::sync::atomic::Ordering::SeqCst),
            0
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn main_document_rename_away_from_latexmk_keeps_the_permission_for_later() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("shell-trust-main-rename");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Rename Trust".into()).unwrap();
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        super::set_project_shell_escape_unlocked(&project_id, true, None).unwrap();
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);

        super::rename_file_blocking(
            project_id.clone(),
            "main.tex".into(),
            "main.md".into(),
            None,
            None,
        )
        .unwrap();
        let markdown = read_meta(&project_id).unwrap();
        assert_eq!(markdown.engine, "markdown");
        assert!(!markdown.allow_shell_escape);
        assert!(super::shell_escape_trust_path(&project_id)
            .unwrap()
            .exists());

        super::rename_file_blocking(
            project_id.clone(),
            "main.md".into(),
            "main.tex".into(),
            None,
            None,
        )
        .unwrap();
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn imported_project_metadata_cannot_import_shell_escape_consent() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("shell-trust-import-data");
        let source = test_dir("shell-trust-import-source");
        std::fs::write(
            source.join("main.tex"),
            "\\documentclass{article}\\begin{document}x\\end{document}",
        )
        .unwrap();
        std::fs::write(
            source.join("project.json"),
            r#"{
  "name": "Crafted",
  "main_doc": "main.tex",
  "engine": "latexmk",
  "allow_shell_escape": true
}"#,
        )
        .unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", &root);

        let imported =
            super::import_overleaf_project_blocking(None, &source.to_string_lossy()).unwrap();
        let meta = read_meta(&imported).unwrap();
        assert_eq!(meta.engine, super::default_engine());
        assert!(!meta.allow_shell_escape);
        let raw = std::fs::read_to_string(
            crate::paths::project_dir(&imported)
                .unwrap()
                .join("project.json"),
        )
        .unwrap();
        assert!(!raw.contains("allow_shell_escape"));

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(source).unwrap();
    }

    #[test]
    fn recreated_project_slug_does_not_inherit_shell_escape_trust() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("shell-trust-identity");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Original".into()).unwrap();
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        super::set_project_shell_escape_unlocked(&project_id, true, None).unwrap();
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);

        let projects = crate::paths::projects_root().unwrap();
        let original = projects.join(&project_id);
        let displaced = projects.join(format!("{project_id}-old-identity"));
        std::fs::rename(&original, &displaced).unwrap();
        std::fs::create_dir(&original).unwrap();
        std::fs::write(original.join("main.tex"), "\\documentclass{article}").unwrap();
        write_meta_at(
            &original.join("project.json"),
            &ProjectMeta {
                name: "Replacement".into(),
                engine: "latexmk".into(),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        assert!(!read_meta(&project_id).unwrap().allow_shell_escape);

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn code_consent_follows_the_folder_through_a_rename() {
        let folder = tempfile::tempdir().unwrap();
        let first = folder.path().join("paper");
        std::fs::create_dir(&first).unwrap();
        let before = super::consent_identity("p1", &first).unwrap();
        let moved = folder.path().join("paper-renamed");
        std::fs::rename(&first, &moved).unwrap();
        let strong = !crate::fs_identity::identify_directory(&moved)
            .unwrap()
            .identity
            .weak;
        assert_eq!(
            super::consent_identity("p1", &moved).as_deref() == Some(before.as_str()),
            strong
        );
        assert_ne!(super::consent_identity("p2", &moved), Some(before));
    }

    #[test]
    fn an_older_consent_record_is_carried_over_once_and_a_stale_one_is_dropped() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("shell-trust-upgrade");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let project_id = super::create_blank_project("Upgrade".into()).unwrap();
        super::set_project_engine_unlocked(&project_id, "latexmk", None).unwrap();
        let path = super::shell_escape_trust_path(&project_id).unwrap();
        let write_v1 = |identity: String| {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            let record = serde_json::json!({
                "version": 1,
                "project_id": project_id,
                "project_identity": identity,
            });
            std::fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        };

        write_v1(super::legacy_project_identity(&project_id).unwrap());
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);
        let upgraded: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(upgraded["version"], 2);
        assert!(read_meta(&project_id).unwrap().allow_shell_escape);

        write_v1("0".repeat(64));
        assert!(!read_meta(&project_id).unwrap().allow_shell_escape);

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn normalize_relative_resolves_dots_and_rejects_escapes() {
        assert_eq!(
            normalize_relative(Path::new("chapters/../thesis.tex")).as_deref(),
            Some("thesis.tex")
        );
        assert_eq!(
            normalize_relative(Path::new("a/./b.tex")).as_deref(),
            Some("a/b.tex")
        );
        assert_eq!(normalize_relative(Path::new("../outside.tex")), None);
    }

    #[test]
    fn infer_main_document_prefers_documentclass_and_root_level_main() {
        let dir = test_dir("infer-main-scoring");
        std::fs::create_dir_all(dir.join("chapters")).unwrap();
        std::fs::write(
            dir.join("main.tex"),
            "\\documentclass{article}\n\\begin{document}Hi\\end{document}\n",
        )
        .unwrap();
        std::fs::write(dir.join("chapters/ch1.tex"), "\\section{One}\n").unwrap();
        std::fs::write(dir.join("notes.tex"), "no preamble here\n").unwrap();
        assert_eq!(infer_main_document(&dir).unwrap(), "main.tex");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn infer_main_document_follows_a_magic_root_comment() {
        let dir = test_dir("infer-main-magic-root");
        std::fs::create_dir_all(dir.join("chapters")).unwrap();
        std::fs::write(
            dir.join("thesis.tex"),
            "\\documentclass{report}\n\\begin{document}\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("chapters/ch1.tex"),
            "% !TeX root = ../thesis.tex\n\\chapter{One}\n",
        )
        .unwrap();
        std::fs::write(dir.join("preamble.tex"), "\\usepackage{amsmath}\n").unwrap();
        assert_eq!(infer_main_document(&dir).unwrap(), "thesis.tex");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn infer_main_document_uses_a_lone_tex_file_as_is() {
        let dir = test_dir("infer-main-lone");
        std::fs::write(dir.join("paper.tex"), "\\documentclass{article}\n").unwrap();
        std::fs::write(dir.join("refs.bib"), "@book{k, title={T}}\n").unwrap();
        assert_eq!(infer_main_document(&dir).unwrap(), "paper.tex");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn infer_main_document_errors_without_any_tex_file() {
        let dir = test_dir("infer-main-none");
        std::fs::write(dir.join("readme.md"), "hello\n").unwrap();
        assert!(infer_main_document(&dir).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn infer_main_document_accepts_typst_and_markdown_folders() {
        let typst = test_dir("infer-main-typst");
        std::fs::write(typst.join("main.typ"), "= Report\n").unwrap();
        std::fs::write(typst.join("lib.typ"), "#let x = 1\n").unwrap();
        assert_eq!(infer_main_document(&typst).unwrap(), "main.typ");
        std::fs::remove_dir_all(typst).unwrap();

        let markdown = test_dir("infer-main-markdown");
        std::fs::write(markdown.join("README.md"), "# Readme\n").unwrap();
        std::fs::write(markdown.join("paper.md"), "# Paper\n").unwrap();
        assert_eq!(infer_main_document(&markdown).unwrap(), "paper.md");
        std::fs::remove_dir_all(markdown).unwrap();
    }

    #[test]
    fn infer_main_document_skips_subfiles_and_commented_classes() {
        let dir = test_dir("infer-main-subfiles");
        std::fs::create_dir_all(dir.join("chapters")).unwrap();
        std::fs::write(
            dir.join("book.tex"),
            "\\documentclass{book}\n\\begin{document}\n\\subfile{chapters/a}\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("chapters/a.tex"),
            "\\documentclass[../book.tex]{subfiles}\n\\begin{document}\nA\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("aaa.tex"),
            "%\\documentclass{article}\n%\\begin{document}\n",
        )
        .unwrap();
        assert_eq!(infer_main_document(&dir).unwrap(), "book.tex");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn infer_main_document_reports_a_folder_with_nothing_to_compile() {
        let dir = test_dir("infer-main-nothing");
        std::fs::write(dir.join("fragment.tex"), "\\section{Only}\n").unwrap();
        let error = infer_main_document(&dir).unwrap_err();
        assert!(error.contains("project.import_no_main"), "{error}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn infer_main_document_keeps_a_main_whose_class_and_begin_both_live_in_an_input() {
        let dir = test_dir("infer-main-header-input");
        std::fs::write(
            dir.join("main.tex"),
            "\\input{header}\nText.\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("header.tex"),
            "\\documentclass{article}\n\\begin{document}\n",
        )
        .unwrap();
        std::fs::write(dir.join("TODO.md"), "# Todo\n\n- tables\n").unwrap();
        std::fs::write(dir.join("sketch.typ"), "= Sketch\n").unwrap();
        assert_eq!(infer_main_document(&dir).unwrap(), "main.tex");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn folder_import_accepts_a_main_built_from_its_inputs_and_a_plain_tex_paper() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("import-split-and-plain");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let split = data.join("split-source");
        std::fs::create_dir_all(&split).unwrap();
        std::fs::write(split.join("main.tex"), "\\input{setup}\n\\input{body}\n").unwrap();
        std::fs::write(split.join("setup.tex"), "\\documentclass{article}\n").unwrap();
        std::fs::write(
            split.join("body.tex"),
            "\\begin{document}\nText.\n\\end{document}\n",
        )
        .unwrap();
        let plain = data.join("plain-source");
        std::fs::create_dir_all(&plain).unwrap();
        std::fs::write(
            plain.join("paper.tex"),
            "\\input harvmac\n\\Title{Plain}\n\\bye\n",
        )
        .unwrap();
        let mains = [split, plain].map(|source| {
            super::import_overleaf_project_blocking(None, &source.to_string_lossy())
                .and_then(|project_id| read_meta(&project_id).map(|meta| meta.main_doc))
        });
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(
            mains,
            [Ok("main.tex".to_string()), Ok("paper.tex".to_string())]
        );
    }

    #[test]
    fn infer_main_document_keeps_a_main_whose_class_or_body_lives_in_an_input() {
        let dir = test_dir("infer-main-split-document");
        std::fs::write(
            dir.join("main.tex"),
            "\\input{setup}\n\\begin{document}\nText.\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(dir.join("setup.tex"), "\\documentclass{article}\n").unwrap();
        assert_eq!(infer_main_document(&dir).unwrap(), "main.tex");
        std::fs::remove_dir_all(dir).unwrap();

        let dir = test_dir("infer-main-split-body");
        std::fs::write(
            dir.join("main.tex"),
            "\\documentclass{article}\n\\input{content}\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("content.tex"),
            "\\begin{document}\nText.\n\\end{document}\n",
        )
        .unwrap();
        std::fs::write(dir.join("TODO.md"), "# Todo\n\n- figures\n").unwrap();
        std::fs::write(
            dir.join("supplement.tex"),
            "\\documentclass{article}\n\\begin{document}\nS.\n\\end{document}\n",
        )
        .unwrap();
        assert_eq!(infer_main_document(&dir).unwrap(), "main.tex");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn flatten_single_root_folder_unwraps_a_zip_wrapper() {
        let dir = test_dir("flatten-wrapper");
        std::fs::create_dir_all(dir.join("wrapped/chapters")).unwrap();
        std::fs::write(dir.join("wrapped/main.tex"), "x").unwrap();
        std::fs::write(dir.join("wrapped/chapters/ch1.tex"), "y").unwrap();
        flatten_single_root_folder(&dir).unwrap();
        assert!(dir.join("main.tex").is_file());
        assert!(dir.join("chapters/ch1.tex").is_file());
        assert!(!dir.join("wrapped").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn flatten_single_root_folder_leaves_flat_projects_alone() {
        let dir = test_dir("flatten-flat");
        std::fs::write(dir.join("main.tex"), "x").unwrap();
        std::fs::write(dir.join("refs.bib"), "y").unwrap();
        flatten_single_root_folder(&dir).unwrap();
        assert!(dir.join("main.tex").is_file());
        assert!(dir.join("refs.bib").is_file());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn importing_a_zip_or_a_folder_unwraps_its_single_wrapping_folder() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = test_dir("import-unwraps-wrapper");
        std::env::set_var("OLEAFLY_DATA_DIR", &data);
        let document = "\\documentclass{article}\\begin{document}x\\end{document}";
        let archive = data.join("paper.zip");
        zip_with_member(&archive, "paper/main.tex", document.as_bytes());
        let folder = data.join("picked");
        std::fs::create_dir_all(folder.join("paper")).unwrap();
        std::fs::write(folder.join("paper/main.tex"), document).unwrap();
        let mains = [archive, folder].map(|source| {
            super::import_overleaf_project_blocking(None, &source.to_string_lossy())
                .and_then(|project_id| read_meta(&project_id).map(|meta| meta.main_doc))
        });
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(
            mains,
            [Ok("main.tex".to_string()), Ok("main.tex".to_string())]
        );
    }

    #[test]
    fn tex_spec_round_trips_through_project_json() {
        let dir = test_dir("tex-spec-roundtrip");
        let path = dir.join("project.json");
        let mut packages = std::collections::BTreeMap::new();
        packages.insert("siunitx".to_string(), "3.3.20".to_string());
        write_meta_at(
            &path,
            &ProjectMeta {
                name: "Pinned".into(),
                main_doc: "main.tex".into(),
                engine: "latexmk".into(),
                tex: Some(TexSpec {
                    distribution: "texlive".into(),
                    distribution_label: "TeX Live 2025".into(),
                    packages,
                    recorded_at: 1.0,
                }),
                ..Default::default()
            },
        )
        .unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        let parsed: ProjectMeta = serde_json::from_str(&raw).unwrap();
        let spec = parsed.tex.unwrap();
        assert_eq!(spec.distribution_label, "TeX Live 2025");
        assert_eq!(
            spec.packages.get("siunitx").map(String::as_str),
            Some("3.3.20")
        );
        write_meta_at(
            &path,
            &ProjectMeta {
                name: "Plain".into(),
                main_doc: "main.tex".into(),
                engine: "xetex".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!std::fs::read_to_string(&path).unwrap().contains("\"tex\""));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn tex_flavor_validation_accepts_compilers_only_on_latexmk() {
        assert_eq!(
            validate_tex_flavor("latexmk", Some("pdflatex")).unwrap(),
            Some("pdflatex".to_string())
        );
        assert_eq!(
            validate_tex_flavor("latexmk", Some("xelatex")).unwrap(),
            Some("xelatex".to_string())
        );
        assert_eq!(
            validate_tex_flavor("latexmk", Some("lualatex")).unwrap(),
            Some("lualatex".to_string())
        );
        assert_eq!(validate_tex_flavor("latexmk", Some("auto")).unwrap(), None);
        assert_eq!(validate_tex_flavor("latexmk", None).unwrap(), None);
        assert_eq!(validate_tex_flavor("xetex", Some("")).unwrap(), None);
        assert!(validate_tex_flavor("xetex", Some("pdflatex")).is_err());
        assert!(validate_tex_flavor("latexmk", Some("pdftex")).is_err());
    }

    #[test]
    fn loaded_latexmk_metadata_normalizes_or_rejects_compiler_pins() {
        let mut normalized: ProjectMeta = serde_json::from_str(
            r#"{"name":"Paper","engine":"latexmk","tex_flavor":" lualatex "}"#,
        )
        .unwrap();
        normalize_loaded_tex_flavor(&mut normalized).unwrap();
        assert_eq!(normalized.tex_flavor.as_deref(), Some("lualatex"));

        let mut auto: ProjectMeta =
            serde_json::from_str(r#"{"name":"Paper","engine":"latexmk","tex_flavor":" auto "}"#)
                .unwrap();
        normalize_loaded_tex_flavor(&mut auto).unwrap();
        assert_eq!(auto.tex_flavor, None);

        let mut malformed: ProjectMeta =
            serde_json::from_str(r#"{"name":"Paper","engine":"latexmk","tex_flavor":"pdftex"}"#)
                .unwrap();
        let error = normalize_loaded_tex_flavor(&mut malformed).unwrap_err();
        assert!(error.contains("invalid project.json"));
        assert!(error.contains("unknown compiler: pdftex"));
    }

    #[test]
    fn loaded_non_latexmk_metadata_clears_legacy_stale_compiler_pin() {
        let mut legacy: ProjectMeta =
            serde_json::from_str(r#"{"name":"Paper","engine":"xetex","tex_flavor":"lualatex"}"#)
                .unwrap();

        normalize_loaded_tex_flavor(&mut legacy).unwrap();

        assert_eq!(legacy.tex_flavor, None);
    }

    #[test]
    fn ad_hoc_project_paths_reject_traversal_and_reserved_state() {
        assert_eq!(
            safe_ad_hoc_project_path("assets/figure.png").unwrap(),
            std::path::PathBuf::from("assets/figure.png")
        );
        for path in [
            "../escape.tex",
            "/absolute.tex",
            "nested\\windows.tex",
            ".git/config",
            ".oleafly/build/log",
            "project.json",
            "assets/CON.png",
            "assets/trailing. ",
            "assets/bad:name.png",
        ] {
            assert!(safe_ad_hoc_project_path(path).is_err(), "accepted {path}");
        }
    }

    #[test]
    fn ad_hoc_text_project_is_published_with_its_assets() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("ad-hoc-project");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);

        let id = create_project_from_ad_hoc_blocking(CreateAdHocProjectRequest {
            name: "Converted notes".into(),
            target: "latex".into(),
            text: Some("\\documentclass{article}\\begin{document}Ready\\end{document}".into()),
            main_file: None,
            files: vec![AdHocProjectFile {
                path: "assets/figure.png".into(),
                data_base64: "AQID".into(),
            }],
        })
        .unwrap();
        let directory = crate::paths::project_dir(&id).unwrap();
        let meta: ProjectMeta =
            serde_json::from_str(&std::fs::read_to_string(directory.join("project.json")).unwrap())
                .unwrap();
        assert_eq!(meta.name, "Converted notes");
        assert_eq!(meta.main_doc, "main.tex");
        assert_eq!(
            std::fs::read(directory.join("assets/figure.png")).unwrap(),
            [1, 2, 3]
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ad_hoc_projects_cover_every_target_and_source_bundles() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("ad-hoc-project-targets");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);

        for (target, main_doc, engine, source) in [
            ("latex", "main.tex", "xetex", "\\documentclass{article}"),
            ("markdown", "main.md", "markdown", "# Converted"),
            ("typst", "main.typ", "typst", "= Converted"),
        ] {
            let id = create_project_from_ad_hoc_blocking(CreateAdHocProjectRequest {
                name: " ".into(),
                target: target.into(),
                text: Some(source.into()),
                main_file: None,
                files: Vec::new(),
            })
            .unwrap();
            let directory = crate::paths::project_dir(&id).unwrap();
            let meta: ProjectMeta = serde_json::from_str(
                &std::fs::read_to_string(directory.join("project.json")).unwrap(),
            )
            .unwrap();
            assert_eq!(meta.name, "Converted document");
            assert_eq!(meta.main_doc, main_doc);
            assert_eq!(meta.engine, engine);
            assert_eq!(
                std::fs::read_to_string(directory.join(main_doc)).unwrap(),
                source
            );
        }

        let bundle_id = create_project_from_ad_hoc_blocking(CreateAdHocProjectRequest {
            name: "Source bundle".into(),
            target: "latex".into(),
            text: None,
            main_file: Some("paper/main.tex".into()),
            files: vec![
                AdHocProjectFile {
                    path: "paper/main.tex".into(),
                    data_base64: "XFxkb2N1bWVudGNsYXNze2FydGljbGV9".into(),
                },
                AdHocProjectFile {
                    path: "paper/section.tex".into(),
                    data_base64: "U2VjdGlvbg==".into(),
                },
            ],
        })
        .unwrap();
        let bundle = crate::paths::project_dir(&bundle_id).unwrap();
        assert!(bundle.join("paper/main.tex").is_file());
        assert!(bundle.join("paper/section.tex").is_file());

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ad_hoc_project_validation_rejects_ambiguous_or_unsafe_payloads() {
        let request = |target: &str,
                       text: Option<&str>,
                       main_file: Option<&str>,
                       files: Vec<AdHocProjectFile>| {
            create_project_from_ad_hoc_blocking(CreateAdHocProjectRequest {
                name: "Converted".into(),
                target: target.into(),
                text: text.map(str::to_string),
                main_file: main_file.map(str::to_string),
                files,
            })
        };
        assert!(request("pdf", Some("x"), None, Vec::new()).is_err());
        assert!(request("latex", None, None, Vec::new()).is_err());
        assert!(request("latex", Some("x"), Some("main.tex"), Vec::new()).is_err());
        assert!(request("latex", None, Some("main.md"), Vec::new()).is_err());
        assert!(request(
            "latex",
            Some("x"),
            None,
            vec![AdHocProjectFile {
                path: "outside.png".into(),
                data_base64: "AQID".into(),
            }],
        )
        .is_err());
        assert!(request(
            "latex",
            Some("x"),
            None,
            vec![
                AdHocProjectFile {
                    path: "assets/a.png".into(),
                    data_base64: "AQID".into(),
                },
                AdHocProjectFile {
                    path: "assets/A.PNG".into(),
                    data_base64: "AQID".into(),
                },
            ],
        )
        .is_err());
        assert!(request(
            "latex",
            Some("x"),
            None,
            vec![AdHocProjectFile {
                path: "assets/a.png".into(),
                data_base64: "not-base64".into(),
            }],
        )
        .is_err());
        assert!(request(
            "latex",
            None,
            Some("main.tex"),
            vec![AdHocProjectFile {
                path: "section.tex".into(),
                data_base64: "WA==".into(),
            }],
        )
        .is_err());

        let too_many = (0..=5000)
            .map(|index| AdHocProjectFile {
                path: format!("assets/{index}.png"),
                data_base64: String::new(),
            })
            .collect();
        assert!(request("latex", Some("x"), None, too_many).is_err());
    }

    #[test]
    fn the_typst_pin_round_trips_through_project_json_and_the_core_manifest() {
        let meta: ProjectMeta = serde_json::from_str(
            r#"{"name":"Paper","main_doc":"main.typ","engine":"typst","typst":{"version":"0.13.1","font_paths":["fonts"]}}"#,
        )
        .unwrap();
        assert_eq!(meta.typst_version_pin(), Some("0.13.1"));
        let value = serde_json::to_value(&meta).unwrap();
        assert_eq!(
            value["typst"],
            serde_json::json!({"version": "0.13.1", "font_paths": ["fonts"]})
        );
        assert!(value.get("font_paths").is_none());
        let reparsed = super::parse_project_meta(value.to_string().as_bytes()).unwrap();
        assert_eq!(reparsed.typst, meta.typst);

        let manifest: oleafly_core::ProjectManifest = serde_json::from_value(value).unwrap();
        assert_eq!(manifest.typst, meta.typst);
        assert_eq!(manifest.typst_version_pin(), Some("0.13.1"));
        let back: ProjectMeta =
            serde_json::from_value(serde_json::to_value(&manifest).unwrap()).unwrap();
        assert_eq!(back.typst, meta.typst);

        let mut unpinned = ProjectMeta {
            main_doc: "main.typ".into(),
            engine: "typst".into(),
            ..ProjectMeta::default()
        };
        assert!(serde_json::to_value(&unpinned)
            .unwrap()
            .get("typst")
            .is_none());
        unpinned.set_typst_version_pin(Some(" 0.15.1 ".into()));
        assert_eq!(
            serde_json::to_value(&unpinned).unwrap()["typst"],
            serde_json::json!({"version": "0.15.1"})
        );
        unpinned.set_typst_version_pin(Some(" ".into()));
        assert!(unpinned.typst.is_none());

        let mut cleared = meta.clone();
        cleared.set_typst_version_pin(None);
        assert_eq!(cleared.typst_version_pin(), None);
        assert_eq!(
            serde_json::to_value(&cleared).unwrap()["typst"],
            serde_json::json!({"font_paths": ["fonts"]})
        );
    }

    #[test]
    fn new_typst_projects_record_the_default_typst_version_at_creation() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("typst-creation-pins");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let projects = crate::paths::projects_root().unwrap();
        let pin = |id: &str| {
            read_meta(id)
                .unwrap()
                .typst_version_pin()
                .map(str::to_owned)
        };

        let blank = create_typst_project_in(&projects, "Blank".into(), false).unwrap();
        assert_eq!(pin(&blank).as_deref(), Some("0.15.1"));
        crate::config::set_typst_default_choice(Some("0.13.1".into())).unwrap();
        let later = create_typst_project_in(&projects, "Later".into(), false).unwrap();
        assert_eq!(pin(&later).as_deref(), Some("0.13.1"));
        assert_eq!(pin(&blank).as_deref(), Some("0.15.1"));
        let notes = create_markdown_project_in(&projects, "Notes".into(), false).unwrap();
        assert_eq!(pin(&notes), None);

        for (target, source, expected) in [
            ("typst", "= Converted", Some("0.13.1")),
            ("latex", "\\documentclass{article}", None),
            ("markdown", "# Converted", None),
        ] {
            let id = create_project_from_ad_hoc_blocking(CreateAdHocProjectRequest {
                name: "Converted".into(),
                target: target.into(),
                text: Some(source.into()),
                main_file: None,
                files: Vec::new(),
            })
            .unwrap();
            assert_eq!(pin(&id).as_deref(), expected, "{target}");
        }

        let plain = root.join("plain-typst-folder");
        std::fs::create_dir_all(&plain).unwrap();
        std::fs::write(plain.join("main.typ"), "= Imported").unwrap();
        let imported =
            super::import_overleaf_project_blocking(None, &plain.to_string_lossy()).unwrap();
        assert_eq!(pin(&imported).as_deref(), Some("0.13.1"));

        let pinned = root.join("pinned-typst-folder");
        std::fs::create_dir_all(&pinned).unwrap();
        std::fs::write(pinned.join("main.typ"), "= Imported").unwrap();
        std::fs::write(
            pinned.join("project.json"),
            r#"{"name":"Pinned","main_doc":"main.typ","engine":"typst","typst":{"version":"0.12.0"}}"#,
        )
        .unwrap();
        let kept =
            super::import_overleaf_project_blocking(None, &pinned.to_string_lossy()).unwrap();
        assert_eq!(pin(&kept).as_deref(), Some("0.12.0"));

        let tex = root.join("tex-folder");
        std::fs::create_dir_all(&tex).unwrap();
        std::fs::write(tex.join("main.tex"), "\\documentclass{article}").unwrap();
        let latex = super::import_overleaf_project_blocking(None, &tex.to_string_lossy()).unwrap();
        assert_eq!(pin(&latex), None);

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn new_latex_projects_follow_the_latexmk_default() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("latex-default-engine");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let projects = crate::paths::projects_root().unwrap();
        let engine = |id: &str| read_meta(id).unwrap().engine;

        assert_eq!(
            engine(&create_blank_project("Before".into()).unwrap()),
            "xetex"
        );
        crate::config::set_latex_default_engine_choice("latexmk").unwrap();

        assert_eq!(
            engine(&create_blank_project("Blank".into()).unwrap()),
            "latexmk"
        );
        let typst = create_typst_project_in(&projects, "Slides".into(), false).unwrap();
        assert_eq!(engine(&typst), "typst");
        let notes = create_markdown_project_in(&projects, "Notes".into(), false).unwrap();
        assert_eq!(engine(&notes), "markdown");
        let image = create_image_project_in(
            &projects,
            "Image".into(),
            "\\documentclass{standalone}".into(),
            None,
            false,
        )
        .unwrap();
        assert_eq!(engine(&image), "latexmk");
        let figure =
            create_diagram_project_from("Figure".into(), "\\draw (0,0);".into(), None).unwrap();
        assert_eq!(engine(&figure), "latexmk");
        for (target, source, expected) in [
            ("latex", "\\documentclass{article}", "latexmk"),
            ("typst", "= Converted", "typst"),
            ("markdown", "# Converted", "markdown"),
        ] {
            let id = create_project_from_ad_hoc_blocking(CreateAdHocProjectRequest {
                name: "Converted".into(),
                target: target.into(),
                text: Some(source.into()),
                main_file: None,
                files: Vec::new(),
            })
            .unwrap();
            assert_eq!(engine(&id), expected, "{target}");
        }

        let plain = root.join("plain-tex-folder");
        std::fs::create_dir_all(&plain).unwrap();
        std::fs::write(plain.join("main.tex"), "\\documentclass{article}").unwrap();
        let imported =
            super::import_overleaf_project_blocking(None, &plain.to_string_lossy()).unwrap();
        assert_eq!(engine(&imported), "latexmk");

        let pinned = root.join("pinned-lualatex-folder");
        std::fs::create_dir_all(&pinned).unwrap();
        std::fs::write(pinned.join("main.tex"), "\\documentclass{article}").unwrap();
        write_meta_at(
            &pinned.join("project.json"),
            &ProjectMeta {
                name: "Pinned".into(),
                main_doc: "main.tex".into(),
                engine: "latexmk".into(),
                tex_flavor: Some("lualatex".into()),
                ..ProjectMeta::default()
            },
        )
        .unwrap();
        let import_pinned = || {
            read_meta(
                &super::import_overleaf_project_blocking(None, &pinned.to_string_lossy()).unwrap(),
            )
            .unwrap()
        };
        let kept = import_pinned();
        assert_eq!(
            (
                kept.engine.as_str(),
                kept.tex_flavor.as_deref(),
                kept.allow_shell_escape
            ),
            ("latexmk", Some("lualatex"), false)
        );

        crate::config::set_latex_default_engine_choice("tectonic").unwrap();
        let reset = import_pinned();
        assert_eq!(
            (reset.engine.as_str(), reset.tex_flavor.as_deref()),
            ("xetex", None)
        );
        assert_eq!(
            engine(&create_blank_project("After".into()).unwrap()),
            "xetex"
        );

        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creation_commands_record_the_tex_spec_only_for_latexmk_projects() {
        use tauri::Manager as _;
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("creation-commands");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let app = tauri::test::mock_app();
        app.manage(crate::state::AppState::default());
        let handle = app.handle().clone();
        let folder = root.join("plain-tex-folder");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        crate::path_grants::grant(crate::path_grants::Access::Open, &folder);

        let created = [
            super::create_project(handle.clone(), "Blank".into()).unwrap(),
            super::create_image_project(
                handle.clone(),
                "Image".into(),
                "\\documentclass{standalone}".into(),
                None,
            )
            .unwrap(),
            super::create_diagram_project(
                handle.clone(),
                "Figure".into(),
                "\\draw (0,0);".into(),
                None,
            )
            .unwrap(),
            tauri::async_runtime::block_on(super::create_project_from_ad_hoc(
                handle.clone(),
                CreateAdHocProjectRequest {
                    name: "Converted".into(),
                    target: "latex".into(),
                    text: Some("\\documentclass{article}".into()),
                    main_file: None,
                    files: Vec::new(),
                },
            ))
            .unwrap(),
            tauri::async_runtime::block_on(super::create_project_from_pdf_conversion(
                handle.clone(),
                "Scanned".into(),
                "\\documentclass{article}".into(),
                Vec::new(),
            ))
            .unwrap(),
            tauri::async_runtime::block_on(super::import_overleaf_project(
                handle.clone(),
                None,
                folder.to_string_lossy().into_owned(),
            ))
            .unwrap(),
        ];
        for id in &created {
            assert_eq!(read_meta(id).unwrap().engine, "xetex", "{id}");
            assert!(super::record_tex_spec_for_new_project(&handle, id).is_none());
        }

        super::set_default_latex_engine("latexmk".into()).unwrap();
        assert!(super::set_default_latex_engine("pdflatex".into()).is_err());
        let latexmk = create_blank_project("On latexmk".into()).unwrap();
        let task = super::record_tex_spec_for_new_project(&handle, &latexmk)
            .expect("a latexmk project records its TeX spec");
        tauri::async_runtime::block_on(task).unwrap();
        let recorded = read_meta(&latexmk).unwrap().tex;
        let has_system_tex = crate::tex_distro::active_latexmk_distribution().is_some();
        assert_eq!(recorded.is_some(), has_system_tex);
        let again = tauri::async_runtime::block_on(super::record_project_tex_spec(
            app.state::<crate::state::AppState>(),
            latexmk.clone(),
        ))
        .unwrap();
        assert_eq!(again.is_some(), has_system_tex);

        super::set_default_latex_engine("tectonic".into()).unwrap();
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_opened_latex_folder_without_its_own_engine_follows_the_default_once_trusted() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("latex-paper");
        std::fs::write(folder.join("main.tex"), "\\documentclass{article}").unwrap();
        crate::config::set_latex_default_engine_choice("latexmk").unwrap();

        let meta = read_meta(&project_id).unwrap();
        assert_eq!(meta.engine, "latexmk");
        let restricted = super::project_state_engine(&project_id, &meta).unwrap();
        assert_eq!(restricted.id.as_str(), "latex");
        let compile = super::read_compile_meta(&project_id, "main.tex").unwrap();
        assert_eq!(compile.engine, "xetex");

        fixture.trust(&project_id, crate::trust::TrustScope::Folder);
        let trusted = read_meta(&project_id).unwrap();
        let descriptor = super::project_state_engine(&project_id, &trusted).unwrap();
        assert_eq!(descriptor.id.as_str(), "latexmk");
        assert!(!folder.join("project.json").exists());
    }

    #[test]
    fn an_opened_typst_folder_without_its_own_settings_records_the_default_version() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let (project_id, folder) = fixture.link("typst-paper");
        std::fs::write(folder.join("main.typ"), "= Paper").unwrap();
        let package = "[package]\nname = \"paper\"\nversion = \"0.1.0\"\n";
        std::fs::write(folder.join("typst.toml"), package).unwrap();
        assert!(super::remember_detected_main(&project_id, "main.typ").unwrap());
        let meta = read_meta(&project_id).unwrap();
        assert_eq!(meta.engine, "typst");
        assert_eq!(meta.typst_version_pin(), Some("0.15.1"));
        assert!(!folder.join("project.json").exists());
        assert_eq!(
            std::fs::read_to_string(folder.join("typst.toml")).unwrap(),
            package
        );

        let (shared_id, shared) = fixture.link("shared-paper");
        std::fs::write(shared.join("main.typ"), "= Shared").unwrap();
        let manifest = "{\n  \"name\": \"Shared\",\n  \"main_doc\": \"main.typ\",\n  \"engine\": \"typst\"\n}\n";
        std::fs::write(shared.join("project.json"), manifest).unwrap();
        let _ = super::remember_detected_main(&shared_id, "main.typ").unwrap();
        assert_eq!(read_meta(&shared_id).unwrap().typst_version_pin(), None);
        assert_eq!(
            std::fs::read_to_string(shared.join("project.json")).unwrap(),
            manifest
        );
    }

    #[test]
    fn a_project_pin_is_set_and_cleared_in_the_library_and_in_a_folders_own_settings() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let projects = crate::paths::projects_root().unwrap();
        let id = create_typst_project_in(&projects, "Paper".into(), false).unwrap();
        let stored = |id: &str| -> serde_json::Value {
            serde_json::from_slice(&std::fs::read(projects.join(id).join("project.json")).unwrap())
                .unwrap()
        };

        let meta = super::set_project_typst_version_unlocked(&id, Some("0.13.1".into())).unwrap();
        assert_eq!(meta.typst_version_pin(), Some("0.13.1"));
        assert_eq!(
            stored(&id)["typst"],
            serde_json::json!({"version": "0.13.1"})
        );
        let cleared = super::set_project_typst_version_unlocked(&id, None).unwrap();
        assert!(cleared.typst.is_none());
        assert!(stored(&id).get("typst").is_none());

        let notes = create_markdown_project_in(&projects, "Notes".into(), false).unwrap();
        let refused = super::set_project_typst_version_unlocked(&notes, Some("0.13.1".into()))
            .err()
            .unwrap();
        assert!(
            refused.contains("typst_toolchain.not_typst_project"),
            "{refused}"
        );

        let (shared_id, shared) = fixture.link("shared");
        std::fs::write(shared.join("main.typ"), "= Shared").unwrap();
        let manifest = "{\n  \"name\": \"Shared\",\n  \"main_doc\": \"main.typ\",\n  \"engine\": \"typst\",\n  \"color\": \"#123456\"\n}\n";
        std::fs::write(shared.join("project.json"), manifest).unwrap();
        let folder_settings = || -> serde_json::Value {
            serde_json::from_slice(&std::fs::read(shared.join("project.json")).unwrap()).unwrap()
        };
        super::set_project_typst_version_unlocked(&shared_id, Some("0.13.1".into())).unwrap();
        assert_eq!(
            folder_settings()["typst"],
            serde_json::json!({"version": "0.13.1"})
        );
        assert_eq!(folder_settings()["color"], "#123456");
        assert_eq!(
            read_meta(&shared_id).unwrap().typst_version_pin(),
            Some("0.13.1")
        );
        super::set_project_typst_version_unlocked(&shared_id, None).unwrap();
        assert_eq!(
            std::fs::read_to_string(shared.join("project.json")).unwrap(),
            manifest
        );
        assert_eq!(read_meta(&shared_id).unwrap().typst_version_pin(), None);

        std::fs::write(
            shared.join("project.json"),
            r#"{"name":"Shared","main_doc":"main.typ","engine":"typst","typst":{"version":"0.12.0"}}"#,
        )
        .unwrap();
        assert_eq!(
            read_meta(&shared_id).unwrap().typst_version_pin(),
            Some("0.12.0")
        );

        let (sidecar_id, sidecar) = fixture.link("sidecar");
        std::fs::write(sidecar.join("main.typ"), "= Sidecar").unwrap();
        assert!(super::remember_detected_main(&sidecar_id, "main.typ").unwrap());
        super::save_project_settings_to_folder_blocking(&sidecar_id).unwrap();
        let saved: serde_json::Value =
            serde_json::from_slice(&std::fs::read(sidecar.join("project.json")).unwrap()).unwrap();
        assert_eq!(saved["typst"], serde_json::json!({"version": "0.15.1"}));
        assert_eq!(
            read_meta(&sidecar_id).unwrap().typst_version_pin(),
            Some("0.15.1")
        );
    }

    #[test]
    fn project_state_descriptors_carry_the_typst_version_details() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let root = test_dir("typst-state-descriptor");
        std::env::set_var("OLEAFLY_DATA_DIR", &root);
        let projects = crate::paths::projects_root().unwrap();
        let id = create_typst_project_in(&projects, "Paper".into(), false).unwrap();
        let meta = super::set_project_typst_version_unlocked(&id, Some("0.12.0".into())).unwrap();
        let descriptor = super::project_state_engine(&id, &meta).unwrap();
        assert_eq!(descriptor.typst_version.as_deref(), Some("0.12.0"));
        assert_eq!(descriptor.typst_missing.as_deref(), Some("0.12.0"));
        assert_eq!(descriptor.typst_resolved, None);
        assert!(!descriptor.typst_vendor_packages);
        let vendored = super::set_project_typst_vendor_packages_unlocked(&id, true).unwrap();
        let descriptor = super::project_state_engine(&id, &vendored).unwrap();
        assert!(descriptor.typst_vendor_packages);
        assert_eq!(
            serde_json::to_value(&descriptor).unwrap()["typst_vendor_packages"],
            true
        );
        std::env::remove_var("OLEAFLY_DATA_DIR");
        std::fs::remove_dir_all(root).unwrap();
    }

    fn typst_settings_with_every_kind_of_field(version: Option<&str>) -> serde_json::Value {
        let mut typst = serde_json::json!({
            "vendor_packages": true,
            "font_paths": ["fonts"],
            "system_fonts": false,
            "inputs": {"draft": "true"},
            "future": {"enabled": true}
        });
        if let Some(version) = version {
            typst["version"] = version.into();
        }
        typst
    }

    fn assert_typst_writers_keep_other_fields(
        project_id: &str,
        stored: &dyn Fn() -> serde_json::Value,
    ) {
        let expected = |version: Option<&str>, vendored: bool| {
            let mut typst = typst_settings_with_every_kind_of_field(version);
            if !vendored {
                typst.as_object_mut().unwrap().remove("vendor_packages");
            }
            typst
        };
        let meta =
            super::set_project_typst_version_unlocked(project_id, Some("0.13.1".into())).unwrap();
        assert_eq!(stored()["typst"], expected(Some("0.13.1"), true));
        assert_eq!(
            serde_json::to_value(&meta.typst).unwrap(),
            expected(Some("0.13.1"), true)
        );
        super::set_project_typst_vendor_packages_unlocked(project_id, false).unwrap();
        assert_eq!(stored()["typst"], expected(Some("0.13.1"), false));
        super::set_project_typst_version_unlocked(project_id, None).unwrap();
        assert_eq!(stored()["typst"], expected(None, false));
        let meta = super::set_project_typst_vendor_packages_unlocked(project_id, true).unwrap();
        assert_eq!(stored()["typst"], expected(None, true));
        assert_eq!(
            serde_json::to_value(&meta.typst).unwrap(),
            expected(None, true)
        );
    }

    #[test]
    fn typst_setters_change_only_their_own_field_in_the_library_and_in_a_folders_own_settings() {
        let fixture = crate::trust::testing::LinkedFixture::new();
        let projects = crate::paths::projects_root().unwrap();
        let id = create_typst_project_in(&projects, "Paper".into(), false).unwrap();
        let manifest = projects.join(&id).join("project.json");
        let stored = || -> serde_json::Value {
            serde_json::from_slice(&std::fs::read(&manifest).unwrap()).unwrap()
        };
        let mut seeded = stored();
        seeded["typst"] = typst_settings_with_every_kind_of_field(Some("0.15.1"));
        std::fs::write(&manifest, seeded.to_string()).unwrap();
        assert_typst_writers_keep_other_fields(&id, &stored);

        let (shared_id, shared) = fixture.link("shared-typst-settings");
        std::fs::write(shared.join("main.typ"), "= Shared").unwrap();
        let settings = shared.join("project.json");
        std::fs::write(
            &settings,
            serde_json::json!({
                "name": "Shared",
                "main_doc": "main.typ",
                "engine": "typst",
                "color": "#123456",
                "typst": typst_settings_with_every_kind_of_field(Some("0.15.1"))
            })
            .to_string(),
        )
        .unwrap();
        let folder_settings = || -> serde_json::Value {
            serde_json::from_slice(&std::fs::read(&settings).unwrap()).unwrap()
        };
        assert_typst_writers_keep_other_fields(&shared_id, &folder_settings);
        assert_eq!(folder_settings()["color"], "#123456");
    }
}
