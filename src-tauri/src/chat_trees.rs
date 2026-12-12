mod compare;
mod files;
mod locks;
mod merge;
mod store;
mod worktree;

#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use crate::project_location::{
    LocateError, ManifestSource, ProjectKind, ProjectLocation, LIBRARY_STATE_DIR, MANIFEST_FILE,
};
use files::{Entry, IgnoreFiles, Limits, Staged};
use store::{Dirs, Record};

const MAX_MERGE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_APPLY_BYTES: u64 = 512 * 1024 * 1024;
const MAX_PREVIEW_BYTES: u64 = 2 * 1024 * 1024;
const ORPHAN_AGE_MS: u64 = 60 * 60 * 1000;
const COMMIT_MESSAGE: &str = "Changes from an Oleafly chat";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatTreeMode {
    Worktree,
    Copy,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTree {
    pub id: String,
    pub project_id: String,
    pub conversation_key: String,
    pub mode: ChatTreeMode,
    pub root: String,
    pub branch: Option<String>,
    pub base_ref: Option<String>,
    pub created_at: u64,
    pub virtual_project_id: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatTreeFileStatus {
    Added,
    Modified,
    Deleted,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTreeFileChange {
    pub path: String,
    pub status: ChatTreeFileStatus,
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct ChatTreeChanges {
    pub files: Vec<ChatTreeFileChange>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTreeFile {
    pub path: String,
    pub status: Option<ChatTreeFileStatus>,
    pub base: Option<String>,
    pub tree: Option<String>,
    pub project: Option<String>,
    pub binary: bool,
    pub too_large: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatTreeConflictReason {
    BothChanged,
    AddedInBoth,
    DeletedInProject,
    ChangedInProject,
    Binary,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ChatTreeConflict {
    pub path: String,
    pub reason: ChatTreeConflictReason,
    pub detail: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTreeApply {
    pub applied: Vec<String>,
    pub conflicts: Vec<ChatTreeConflict>,
    pub commit: Option<String>,
    pub project_state: Option<crate::project::ProjectStateChanged>,
}

struct Applied {
    applied: Vec<String>,
    conflicts: Vec<ChatTreeConflict>,
    commit: Option<String>,
    project_id: String,
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("chat workspace task failed: {error}"))?
}

#[tauri::command]
pub async fn chat_tree_create(
    project_id: String,
    conversation_key: String,
    mode: ChatTreeMode,
    title: Option<String>,
) -> Result<ChatTree, String> {
    blocking(move || create(&project_id, &conversation_key, mode, title.as_deref())).await
}

#[tauri::command]
pub async fn chat_tree_list(project_id: String) -> Result<Vec<ChatTree>, String> {
    blocking(move || list(&project_id)).await
}

#[tauri::command]
pub async fn chat_tree_set_conversation(
    tree_id: String,
    conversation_key: String,
) -> Result<ChatTree, String> {
    blocking(move || set_conversation(&tree_id, &conversation_key)).await
}

#[tauri::command]
pub async fn chat_tree_changes(tree_id: String) -> Result<ChatTreeChanges, String> {
    blocking(move || changes(&tree_id)).await
}

#[tauri::command]
pub async fn chat_tree_file(tree_id: String, path: String) -> Result<ChatTreeFile, String> {
    blocking(move || file(&tree_id, &path)).await
}

#[tauri::command]
pub async fn chat_tree_apply(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    tree_id: String,
    paths: Option<Vec<String>>,
) -> Result<ChatTreeApply, String> {
    let applied = blocking(move || apply(&tree_id, paths.as_deref())).await?;
    let project_state = if applied.applied.is_empty() {
        None
    } else {
        let project = applied.project_id.clone();
        let (meta, generation) = blocking(move || {
            Ok((
                crate::project::read_meta(&project)?,
                crate::project::project_mutation_generation(project).ok(),
            ))
        })
        .await?;
        crate::project::publish_project_state_changed(
            &app,
            state.inner(),
            &applied.project_id,
            meta,
            "chat-tree-apply",
            true,
            generation,
        )
        .ok()
    };
    Ok(ChatTreeApply {
        applied: applied.applied,
        conflicts: applied.conflicts,
        commit: applied.commit,
        project_state,
    })
}

#[tauri::command]
pub async fn chat_tree_resolve(tree_id: String, path: String) -> Result<(), String> {
    blocking(move || resolve(&tree_id, &path)).await
}

#[tauri::command]
pub async fn chat_tree_discard(tree_id: String) -> Result<(), String> {
    blocking(move || discard(&tree_id)).await
}

pub(crate) fn locate(base: &str, tree: &str) -> Result<ProjectLocation, LocateError> {
    let id = crate::paths::tree_project_id(base, tree);
    let missing = || LocateError::NotFound(format!("project does not exist: {id}"));
    let record = store::read(tree)
        .map_err(LocateError::Invalid)?
        .filter(|record| record.project_id == base)
        .ok_or_else(missing)?;
    let dirs = store::existing_dirs(tree)
        .map_err(LocateError::Invalid)?
        .ok_or_else(missing)?;
    let compile_dir = record.compile_dir.as_deref().map_or_else(
        || dirs.root.clone(),
        |relative| files::join(&dirs.root, relative),
    );
    Ok(ProjectLocation {
        id,
        kind: ProjectKind::Library,
        state_dir: dirs.root.join(LIBRARY_STATE_DIR),
        manifest: ManifestSource::Sidecar,
        compile_dir,
        root: dirs.root,
    })
}

pub(crate) fn is_tree_path(path: &Path) -> bool {
    let Ok(Some(trees)) = crate::paths::existing_chat_trees_root() else {
        return false;
    };
    path.starts_with(&trees)
        || path
            .canonicalize()
            .is_ok_and(|canonical| canonical.starts_with(&trees))
}

pub(crate) fn workspace_of(project_id: &str, path: &Path) -> Option<String> {
    let trees = crate::paths::existing_chat_trees_root().ok()??;
    let canonical = path.canonicalize().ok()?;
    let tree = canonical
        .strip_prefix(&trees)
        .ok()?
        .components()
        .next()?
        .as_os_str()
        .to_str()?
        .to_owned();
    let record = store::read(&tree).ok()??;
    let dirs = store::existing_dirs(&tree).ok()??;
    (record.project_id == project_id && dirs.root == canonical)
        .then(|| crate::paths::tree_project_id(project_id, &tree))
}

pub(crate) fn session_workspace(project_id: &str, project_path: &str) -> String {
    workspace_of(project_id, Path::new(project_path)).unwrap_or_else(|| project_id.to_owned())
}

fn view(record: &Record) -> Result<ChatTree, String> {
    let root = store::existing_dirs(&record.id)?
        .map(|dirs| dirs.root)
        .unwrap_or_else(|| {
            crate::paths::existing_chat_trees_root()
                .ok()
                .flatten()
                .map(|trees| Dirs::planned(&trees, &record.id).root)
                .unwrap_or_default()
        });
    Ok(ChatTree {
        id: record.id.clone(),
        project_id: record.project_id.clone(),
        conversation_key: record.conversation_key.clone(),
        mode: record.mode,
        root: crate::project_availability::without_verbatim_prefix(&root)
            .to_string_lossy()
            .into_owned(),
        branch: record.branch.clone(),
        base_ref: record.base_ref.clone(),
        created_at: record.created_at,
        virtual_project_id: crate::paths::tree_project_id(&record.project_id, &record.id),
    })
}

fn valid_key(conversation_key: &str) -> Result<(), String> {
    if store::valid_conversation_key(conversation_key) {
        Ok(())
    } else {
        Err("invalid conversation key".into())
    }
}

fn record_of(tree_id: &str) -> Result<Record, String> {
    if !crate::paths::is_tree_id(tree_id) {
        return Err(format!("invalid chat workspace id: {tree_id}"));
    }
    store::read(tree_id)?.ok_or_else(|| crate::app_error::AppError::new("chat_tree.missing").into())
}

fn dirs_of(record: &Record) -> Result<Dirs, String> {
    store::existing_dirs(&record.id)?
        .ok_or_else(|| crate::app_error::AppError::new("chat_tree.missing").into())
}

fn virtual_id(record: &Record) -> String {
    crate::paths::tree_project_id(&record.project_id, &record.id)
}

fn create(
    project_id: &str,
    conversation_key: &str,
    mode: ChatTreeMode,
    title: Option<&str>,
) -> Result<ChatTree, String> {
    crate::paths::validate_plain_project_id(project_id)?;
    valid_key(conversation_key)?;
    let earlier = {
        let _project = locks::project(project_id);
        existing(project_id, conversation_key, mode)?
    };
    if let Some(earlier) = earlier {
        return Ok(earlier);
    }
    let location = crate::project_location::locate(project_id).map_err(String::from)?;
    let mut meta = crate::project::read_meta(project_id)?;
    if crate::project::is_note(project_id, &meta) {
        return Err("A note can't have a chat workspace of its own.".into());
    }
    let head = {
        let _project = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
        match mode {
            ChatTreeMode::Worktree => {
                let head = worktree::head_commit(project_id, &location.root)?;
                Some(crate::git::snapshot_working_tree(&location.root, &head)?)
            }
            ChatTreeMode::Copy => None,
        }
    };
    let (tree, trees) = store::reserve()?;
    let mut pending = Pending {
        dirs: Dirs::planned(&trees, &tree),
        project_root: location.root.clone(),
        branch: None,
        kept: false,
        _creating: locks::Creating::new(&tree),
    };
    #[cfg(test)]
    tests::reached(tests::Moment::Creating);
    let mut record = Record::new(&tree, project_id, conversation_key, mode);
    match head {
        Some(head) => {
            let branch = worktree::branch_name(title, &tree);
            record.branch = Some(branch.clone());
            store::plan(&trees, &record)?;
            pending.branch = Some(branch.clone());
            worktree::add(&location.root, &pending.dirs.root, &branch, &head)?;
            let listed = files::list(
                &pending.dirs.root,
                IgnoreFiles::Skip,
                &meta.main_doc,
                Limits::Enforced,
            )?;
            files::copy_listed(&pending.dirs.root, &pending.dirs.base, &listed)?;
            record.base_ref = Some(head);
        }
        None => {
            let listed = files::list(
                &location.root,
                IgnoreFiles::Skip,
                &meta.main_doc,
                Limits::Enforced,
            )?;
            files::copy_listed(&location.root, &pending.dirs.base, &listed)?;
            files::copy_listed(&pending.dirs.base, &pending.dirs.root, &listed)?;
        }
    }
    create_missing_dir(&pending.dirs.base)?;
    create_missing_dir(&pending.dirs.root)?;
    record.compile_dir = location
        .compile_dir
        .strip_prefix(&location.root)
        .ok()
        .and_then(files::portable);
    record.managed_manifest =
        crate::project_manifest::location_root_file_is_managed(&location, MANIFEST_FILE);
    meta.pdf_sync = None;
    let state = pending.dirs.root.join(LIBRARY_STATE_DIR);
    crate::paths::ensure_real_directory(&state, "project data")?;
    crate::project::write_meta_at(&state.join(MANIFEST_FILE), &meta)?;
    let _project = locks::project(project_id);
    if let Some(earlier) = existing(project_id, conversation_key, mode)? {
        return Ok(earlier);
    }
    store::write(&trees, &record)?;
    pending.kept = true;
    view(&record)
}

fn existing(
    project_id: &str,
    conversation_key: &str,
    mode: ChatTreeMode,
) -> Result<Option<ChatTree>, String> {
    let Some(found) = store::list()?.into_iter().find(|record| {
        record.project_id == project_id && record.conversation_key == conversation_key
    }) else {
        return Ok(None);
    };
    if found.mode != mode {
        return Err("This chat already has a workspace of the other kind.".into());
    }
    view(&found).map(Some)
}

fn create_missing_dir(path: &Path) -> Result<(), String> {
    match std::fs::create_dir(path) {
        Err(error) if error.kind() != std::io::ErrorKind::AlreadyExists => {
            Err(format!("could not create the chat workspace: {error}"))
        }
        _ => Ok(()),
    }
}

struct Pending {
    dirs: Dirs,
    project_root: PathBuf,
    branch: Option<String>,
    kept: bool,
    _creating: locks::Creating,
}

impl Drop for Pending {
    fn drop(&mut self) {
        if self.kept {
            return;
        }
        if self.branch.is_some() {
            worktree::remove(&self.project_root, &self.dirs.root);
        }
        let _ = std::fs::remove_dir_all(&self.dirs.dir);
        if self.branch.is_some() {
            worktree::forget(&self.project_root, self.branch.as_deref());
        }
    }
}

fn list(project_id: &str) -> Result<Vec<ChatTree>, String> {
    crate::paths::validate_plain_project_id(project_id)?;
    store::list()?
        .iter()
        .filter(|record| record.project_id == project_id)
        .map(view)
        .collect()
}

fn set_conversation(tree_id: &str, conversation_key: &str) -> Result<ChatTree, String> {
    valid_key(conversation_key)?;
    let project_id = record_of(tree_id)?.project_id;
    let _tree = locks::tree(tree_id);
    let _project = locks::project(&project_id);
    let mut record = record_of(tree_id)?;
    if store::list()?.iter().any(|other| {
        other.id != record.id
            && other.project_id == record.project_id
            && other.conversation_key == conversation_key
    }) {
        return Err("Another chat workspace already belongs to this conversation.".into());
    }
    conversation_key.clone_into(&mut record.conversation_key);
    let trees = crate::paths::chat_trees_root()?;
    store::write(&trees, &record)?;
    view(&record)
}

fn main_doc(record: &Record) -> String {
    crate::project::read_meta(&virtual_id(record))
        .map(|meta| meta.main_doc)
        .unwrap_or_default()
}

fn managed(record: &Record, path: &str) -> bool {
    record.managed_manifest && path.eq_ignore_ascii_case(MANIFEST_FILE)
}

fn changed_files(record: &Record, dirs: &Dirs) -> Result<Vec<ChatTreeFileChange>, String> {
    let main = main_doc(record);
    let base = files::list(&dirs.base, IgnoreFiles::Skip, &main, Limits::Unbounded)?;
    let new = files::list_new(&dirs.root, &main, &base)?;
    let mut known = compare::Comparisons::begin(&record.id);
    let mut changes = Vec::new();
    for (path, stamp) in base.iter().filter(|(path, _)| !managed(record, path)) {
        let tree = match files::entry(&dirs.root, path)? {
            Entry::File(found, stamp) => Some((found, stamp)),
            Entry::Missing => None,
            Entry::Other => continue,
        };
        let before = files::join(&dirs.base, path);
        let after = tree
            .as_ref()
            .map(|(found, stamp)| (found.as_path(), *stamp));
        changes.extend(known.change(path, Some((&before, *stamp)), after)?);
    }
    for (path, stamp) in new.iter().filter(|(path, _)| !managed(record, path)) {
        let after = files::join(&dirs.root, path);
        changes.extend(known.change(path, None, Some((&after, *stamp)))?);
    }
    changes.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(changes)
}

fn held_record(tree_id: &str) -> Result<(locks::Held, Record, Dirs), String> {
    let held = locks::tree(&record_of(tree_id)?.id);
    let record = record_of(tree_id)?;
    let dirs = dirs_of(&record)?;
    Ok((held, record, dirs))
}

fn changes(tree_id: &str) -> Result<ChatTreeChanges, String> {
    let (_tree, record, dirs) = held_record(tree_id)?;
    Ok(ChatTreeChanges {
        files: changed_files(&record, &dirs)?,
    })
}

fn present(root: &Path, path: &str) -> Result<Option<PathBuf>, String> {
    Ok(match files::entry(root, path)? {
        Entry::File(found, _) => Some(found),
        Entry::Missing | Entry::Other => None,
    })
}

fn file(tree_id: &str, path: &str) -> Result<ChatTreeFile, String> {
    let (_tree, record, dirs) = held_record(tree_id)?;
    let project_root = crate::project_location::locate(&record.project_id)
        .map_err(String::from)?
        .root;
    let mut binary = false;
    let mut too_large = false;
    let mut side = |root: &Path| -> Result<Option<String>, String> {
        let Some(found) = present(root, path)? else {
            return Ok(None);
        };
        let Some(bytes) = files::read_limited(&found, MAX_PREVIEW_BYTES)? else {
            too_large = true;
            return Ok(None);
        };
        match files::text(&bytes) {
            Some(text) => Ok(Some(text.to_owned())),
            None => {
                binary = true;
                Ok(None)
            }
        }
    };
    let base = side(&dirs.base)?;
    let tree = side(&dirs.root)?;
    let project = side(&project_root)?;
    let status = if managed(&record, path) {
        None
    } else {
        compare::status(
            present(&dirs.base, path)?.as_deref(),
            present(&dirs.root, path)?.as_deref(),
        )?
    };
    Ok(ChatTreeFile {
        path: path.to_owned(),
        status,
        base,
        tree,
        project,
        binary,
        too_large,
    })
}

enum Outcome {
    Write(Vec<u8>),
    Delete,
    Keep,
    Conflict(ChatTreeConflictReason, Option<String>),
}

fn apply(tree_id: &str, only: Option<&[String]>) -> Result<Applied, String> {
    let (_held, record, dirs) = held_record(tree_id)?;
    let project_root = crate::project_location::locate(&record.project_id)
        .map_err(String::from)?
        .root;
    let tree_project = virtual_id(&record);
    let wanted: Option<BTreeSet<&str>> =
        only.map(|paths| paths.iter().map(String::as_str).collect());
    let selected: Vec<String> = changed_files(&record, &dirs)?
        .into_iter()
        .map(|change| change.path)
        .filter(|path| {
            wanted
                .as_ref()
                .is_none_or(|wanted| wanted.contains(path.as_str()))
        })
        .collect();
    let commit = match record.mode {
        ChatTreeMode::Worktree => commit_branch(&record, &dirs, &tree_project, &selected),
        ChatTreeMode::Copy => None,
    };
    let _tree = crate::worktree_lock::ProjectWorktreeLock::shared(&tree_project)?;
    let mut applied = Vec::new();
    let mut conflicts = Vec::new();
    for path in selected {
        match apply_file(&record.project_id, &dirs, &project_root, &path) {
            Ok(()) => applied.push(path),
            Err((reason, detail)) => conflicts.push(ChatTreeConflict {
                path,
                reason,
                detail,
            }),
        }
    }
    Ok(Applied {
        applied,
        conflicts,
        commit,
        project_id: record.project_id,
    })
}

fn apply_file(project_id: &str, dirs: &Dirs, project_root: &Path, path: &str) -> ApplyStep {
    let generation = crate::project::project_mutation_generation(project_id.to_owned()).ok();
    let staged = stage_tree(dirs, path).map_err(failed)?;
    let outcome = decide(dirs, staged.as_ref().map(Staged::path), project_root, path)
        .unwrap_or_else(|error| Outcome::Conflict(ChatTreeConflictReason::Failed, Some(error)));
    match outcome {
        Outcome::Conflict(reason, detail) => return Err((reason, detail)),
        Outcome::Keep => {}
        Outcome::Write(bytes) => write_project(project_id, path, &bytes, generation)?,
        Outcome::Delete => delete_project(project_id, path, generation)?,
    }
    #[cfg(test)]
    tests::reached(tests::Moment::Written);
    keep_as_base(dirs, path, staged).map_err(failed)
}

fn commit_branch(
    record: &Record,
    dirs: &Dirs,
    tree_project: &str,
    paths: &[String],
) -> Option<String> {
    let paths = worktree::committable(&dirs.root, paths);
    if !paths.is_empty() {
        if let Err(error) =
            crate::git::commit_paths_unattended_sync(tree_project, &paths, COMMIT_MESSAGE)
        {
            let _ = crate::project::append_app_log(format!(
                "Could not commit a chat's changes to its branch: {error}"
            ));
        }
    }
    worktree::head(&dirs.root).filter(|head| record.base_ref.as_deref() != Some(head.as_str()))
}

fn stage_tree(dirs: &Dirs, path: &str) -> Result<Option<Staged>, String> {
    match files::entry(&dirs.root, path)? {
        Entry::File(found, _) => Staged::copy(&found, &dirs.staging()).map(Some),
        Entry::Missing => Ok(None),
        Entry::Other => Err(format!("{path} is not a regular file")),
    }
}

fn keep_as_base(dirs: &Dirs, path: &str, staged: Option<Staged>) -> Result<(), String> {
    let target = files::join(&dirs.base, path);
    match staged {
        Some(staged) => staged.persist(&target),
        None => files::remove_file(&target),
    }
}

fn decide(
    dirs: &Dirs,
    tree: Option<&Path>,
    project_root: &Path,
    path: &str,
) -> Result<Outcome, String> {
    use ChatTreeConflictReason as Reason;
    let file = |root: &Path| -> Result<Option<PathBuf>, String> {
        match files::entry(root, path)? {
            Entry::File(found, _) => Ok(Some(found)),
            Entry::Missing => Ok(None),
            Entry::Other => Err(format!("{path} is not a regular file")),
        }
    };
    let base = file(&dirs.base)?;
    let project = file(project_root)?;
    Ok(match (base.as_deref(), tree, project.as_deref()) {
        (_, None, None) | (None, None, Some(_)) => Outcome::Keep,
        (None, Some(tree), None) => Outcome::Write(tree_bytes(tree, path)?),
        (None, Some(tree), Some(project)) => {
            if compare::equivalent(project, tree)? {
                Outcome::Keep
            } else {
                Outcome::Conflict(Reason::AddedInBoth, None)
            }
        }
        (Some(base), None, Some(project)) => {
            if compare::equivalent(project, base)? {
                Outcome::Delete
            } else {
                Outcome::Conflict(Reason::ChangedInProject, None)
            }
        }
        (Some(_), Some(_), None) => Outcome::Conflict(Reason::DeletedInProject, None),
        (Some(base), Some(tree), Some(project)) => {
            if files::same_contents(project, tree)? {
                Outcome::Keep
            } else if files::same_contents(project, base)? {
                Outcome::Write(written(tree, project, path)?)
            } else {
                merged(base, tree, project)?
            }
        }
    })
}

fn tree_bytes(tree: &Path, path: &str) -> Result<Vec<u8>, String> {
    files::read_limited(tree, MAX_APPLY_BYTES)?
        .ok_or_else(|| format!("{path} is too large to apply"))
}

fn written(tree: &Path, project: &Path, path: &str) -> Result<Vec<u8>, String> {
    let bytes = tree_bytes(tree, path)?;
    if u64::try_from(bytes.len()).map_or(true, |len| len > MAX_MERGE_BYTES) {
        return Ok(bytes);
    }
    let Some(current) = files::read_limited(project, MAX_MERGE_BYTES)? else {
        return Ok(bytes);
    };
    Ok(match (files::text(&bytes), files::text(&current)) {
        (Some(tree), Some(project)) => merge::in_style_of(tree, project),
        _ => bytes,
    })
}

fn merged(base: &Path, tree: &Path, project: &Path) -> Result<Outcome, String> {
    let read = |path: &Path| files::read_limited(path, MAX_MERGE_BYTES);
    let (Some(base), Some(tree), Some(project)) = (read(base)?, read(tree)?, read(project)?) else {
        return Ok(Outcome::Conflict(ChatTreeConflictReason::Binary, None));
    };
    let (Some(base), Some(tree), Some(project)) = (
        files::text(&base),
        files::text(&tree),
        files::text(&project),
    ) else {
        return Ok(Outcome::Conflict(ChatTreeConflictReason::Binary, None));
    };
    Ok(match merge::merge_into_project(base, project, tree) {
        Some(merged) if merged == project.as_bytes() => Outcome::Keep,
        Some(merged) => Outcome::Write(merged),
        None => Outcome::Conflict(ChatTreeConflictReason::BothChanged, None),
    })
}

type ApplyStep = Result<(), (ChatTreeConflictReason, Option<String>)>;

fn failed(error: String) -> (ChatTreeConflictReason, Option<String>) {
    (ChatTreeConflictReason::Failed, Some(error))
}

fn write_project(project_id: &str, path: &str, bytes: &[u8], generation: Option<u64>) -> ApplyStep {
    crate::collab::suggesting::tree_change_refused(project_id, &[path]).map_err(failed)?;
    crate::project::admit_project_file_write(project_id.to_owned(), path.to_owned(), generation)
        .and_then(|write| write.write(bytes))
        .map(|_| ())
        .map_err(failed)
}

fn delete_project(project_id: &str, path: &str, generation: Option<u64>) -> ApplyStep {
    crate::project::delete_file(project_id.to_owned(), path.to_owned(), generation, None)
        .map(|_| ())
        .map_err(failed)
}

fn resolve(tree_id: &str, path: &str) -> Result<(), String> {
    let portable = files::portable(Path::new(path));
    if path.contains('\\') || portable.as_deref() != Some(path) {
        return Err(format!("invalid path in a chat workspace: {path}"));
    }
    let (_tree, _record, dirs) = held_record(tree_id)?;
    let staged = stage_tree(&dirs, path)?;
    keep_as_base(&dirs, path, staged)
}

fn discard(tree_id: &str) -> Result<(), String> {
    if !crate::paths::is_tree_id(tree_id) {
        return Err(format!("invalid chat workspace id: {tree_id}"));
    }
    let _tree = locks::tree(tree_id);
    let record = store::read(tree_id)?;
    let repository = record
        .as_ref()
        .and_then(|record| repository_of(&record.project_id));
    remove(tree_id, record.as_ref(), repository.as_deref())
}

pub(crate) fn repository_of(project_id: &str) -> Option<PathBuf> {
    let root = crate::project_location::locate(project_id).ok()?.root;
    crate::trust::require_git(project_id, &root)
        .is_ok()
        .then_some(root)
}

fn remove(tree_id: &str, record: Option<&Record>, repository: Option<&Path>) -> Result<(), String> {
    let tree_project = record.map(virtual_id);
    let registered = record
        .filter(|record| record.mode == ChatTreeMode::Worktree)
        .zip(repository);
    if let (Some((_, repository)), Ok(Some(trees))) =
        (registered, crate::paths::existing_chat_trees_root())
    {
        worktree::remove(repository, &Dirs::planned(&trees, tree_id).root);
    }
    let removed = store::remove_dir(tree_id);
    if let Some((record, repository)) = registered {
        worktree::forget(repository, record.branch.as_deref());
    }
    removed?;
    compare::forget(tree_id);
    if let Some(tree_project) = tree_project {
        forget(&tree_project);
    }
    Ok(())
}

fn forget(tree_project: &str) {
    crate::agent_turns::remove_project(tree_project);
    if matches!(
        crate::paths::existing_checkpoint_store_dir(tree_project),
        Ok(Some(_))
    ) {
        let _ = crate::checkpoints::remove_project_checkpoint_data(tree_project);
    }
    if let Ok(lock) = crate::paths::project_worktree_lock_file(tree_project) {
        let _ = std::fs::remove_file(lock);
    }
}

fn remove_held(
    record: &Record,
    repository: Option<&Path>,
    gone: impl Fn(&Record) -> bool,
) -> Result<bool, String> {
    let _tree = locks::tree(&record.id);
    match store::read(&record.id)? {
        Some(current) if gone(&current) => {
            remove(&current.id, Some(&current), repository)?;
            Ok(true)
        }
        _ => Ok(false),
    }
}

fn remove_orphans(older_than_ms: u64) -> Result<(), String> {
    for orphan in store::orphans(older_than_ms)? {
        if !locks::is_creating(&orphan) {
            let planned = store::planned(&orphan);
            let repository = planned
                .as_ref()
                .and_then(|record| repository_of(&record.project_id));
            remove(&orphan, planned.as_ref(), repository.as_deref())?;
        }
    }
    Ok(())
}

pub(crate) fn discard_project(project_id: &str, repository: Option<&Path>) {
    let failed = |error: String| {
        let _ = crate::project::append_app_log(format!(
            "Could not discard the chat workspaces of {project_id}: {error}"
        ));
    };
    let records = match store::list() {
        Ok(records) => records,
        Err(error) => return failed(error),
    };
    for record in records
        .iter()
        .filter(|record| record.project_id == project_id)
    {
        let removed = remove_held(record, repository, |current| {
            current.project_id == project_id
        });
        if let Err(error) = removed {
            failed(error);
        }
    }
}

fn project_gone(project_id: &str) -> bool {
    matches!(
        crate::project_location::locate(project_id),
        Err(LocateError::NotFound(_))
    )
}

fn sweep() -> Vec<String> {
    let mut failures = Vec::new();
    match store::list() {
        Ok(records) => {
            for record in records
                .iter()
                .filter(|record| project_gone(&record.project_id))
            {
                let removed =
                    remove_held(record, None, |current| project_gone(&current.project_id));
                if let Err(error) = removed {
                    failures.push(error);
                }
            }
        }
        Err(error) => failures.push(error),
    }
    if let Err(error) = remove_orphans(ORPHAN_AGE_MS) {
        failures.push(error);
    }
    failures
}

pub(crate) fn cleanup_at_startup() {
    for failure in sweep() {
        let _ = crate::project::append_app_log(format!(
            "Could not clear a chat workspace whose project is gone: {failure}"
        ));
    }
}
