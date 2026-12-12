use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::SystemTime;

use super::ChatTreeMode;

const RECORD_FILE: &str = "tree.json";
const PLAN_FILE: &str = "plan.json";
const ROOT_DIR: &str = "root";
const BASE_DIR: &str = "base";
const STAGING_DIR: &str = "staging";
const RECORD_VERSION: u32 = 1;
const MAX_RECORD_BYTES: u64 = 64 * 1024;
pub(super) const MAX_CONVERSATION_KEY: usize = 256;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Record {
    pub(super) version: u32,
    pub(super) id: String,
    pub(super) project_id: String,
    pub(super) conversation_key: String,
    pub(super) mode: ChatTreeMode,
    #[serde(default)]
    pub(super) branch: Option<String>,
    #[serde(default)]
    pub(super) base_ref: Option<String>,
    pub(super) created_at: u64,
    #[serde(default)]
    pub(super) compile_dir: Option<String>,
    #[serde(default)]
    pub(super) managed_manifest: bool,
}

impl Record {
    pub(super) fn new(
        id: &str,
        project_id: &str,
        conversation_key: &str,
        mode: ChatTreeMode,
    ) -> Self {
        Self {
            version: RECORD_VERSION,
            id: id.to_owned(),
            project_id: project_id.to_owned(),
            conversation_key: conversation_key.to_owned(),
            mode,
            branch: None,
            base_ref: None,
            created_at: now_ms(),
            compile_dir: None,
            managed_manifest: false,
        }
    }

    fn is_valid(&self, tree: &str) -> bool {
        self.version == RECORD_VERSION
            && self.id == tree
            && crate::paths::validate_plain_project_id(&self.project_id).is_ok()
            && valid_conversation_key(&self.conversation_key)
            && self.compile_dir.as_deref().is_none_or(|relative| {
                !relative.contains('\\')
                    && super::files::portable(Path::new(relative)).as_deref() == Some(relative)
            })
    }
}

pub(super) fn valid_conversation_key(key: &str) -> bool {
    !key.trim().is_empty()
        && key.len() <= MAX_CONVERSATION_KEY
        && !key.chars().any(char::is_control)
}

pub(super) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

pub(super) struct Dirs {
    pub(super) dir: PathBuf,
    pub(super) root: PathBuf,
    pub(super) base: PathBuf,
}

impl Dirs {
    pub(super) fn planned(trees: &Path, tree: &str) -> Self {
        let dir = trees.join(tree);
        Self {
            root: dir.join(ROOT_DIR),
            base: dir.join(BASE_DIR),
            dir,
        }
    }

    pub(super) fn staging(&self) -> PathBuf {
        self.dir.join(STAGING_DIR)
    }
}

pub(super) fn existing_dirs(tree: &str) -> Result<Option<Dirs>, String> {
    let Some(trees) = crate::paths::existing_chat_trees_root()? else {
        return Ok(None);
    };
    let Some(dir) = child_directory(&trees, tree)? else {
        return Ok(None);
    };
    let Some(root) = child_directory(&dir, ROOT_DIR)? else {
        return Ok(None);
    };
    let base = child_directory(&dir, BASE_DIR)?.unwrap_or_else(|| dir.join(BASE_DIR));
    Ok(Some(Dirs { dir, root, base }))
}

fn child_directory(parent: &Path, name: &str) -> Result<Option<PathBuf>, String> {
    let Some(child) = crate::paths::existing_real_directory(&parent.join(name), "chat workspace")?
    else {
        return Ok(None);
    };
    if child.parent() != Some(parent) {
        return Err("a chat workspace escapes its folder".into());
    }
    Ok(Some(child))
}

pub(super) fn reserve() -> Result<(String, PathBuf), String> {
    let trees = crate::paths::chat_trees_root()?;
    for _ in 0..16 {
        let tree = format!("{:012x}", rand::random::<u64>() & 0x0000_ffff_ffff_ffff);
        let dir = trees.join(&tree);
        match std::fs::create_dir(&dir) {
            Ok(()) => return Ok((tree, trees)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("could not create a chat workspace: {error}")),
        }
    }
    Err("could not reserve a chat workspace".into())
}

#[derive(Clone, PartialEq, Eq)]
struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
}

fn cache() -> std::sync::MutexGuard<'static, HashMap<PathBuf, (Stamp, Record)>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, (Stamp, Record)>>> = OnceLock::new();
    CACHE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

pub(super) fn read(tree: &str) -> Result<Option<Record>, String> {
    let Some(trees) = crate::paths::existing_chat_trees_root()? else {
        return Ok(None);
    };
    read_in(&trees, tree)
}

fn read_in(trees: &Path, tree: &str) -> Result<Option<Record>, String> {
    if !crate::paths::is_tree_id(tree) {
        return Ok(None);
    }
    let path = trees.join(tree).join(RECORD_FILE);
    let metadata = match std::fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.is_file() && metadata.len() <= MAX_RECORD_BYTES => metadata,
        Ok(_) => return Ok(None),
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ) =>
        {
            cache().remove(&path);
            return Ok(None);
        }
        Err(error) => return Err(format!("could not read a chat workspace record: {error}")),
    };
    let stamp = Stamp {
        len: metadata.len(),
        modified: metadata.modified().ok(),
    };
    if let Some((cached, record)) = cache().get(&path) {
        if *cached == stamp {
            return Ok(Some(record.clone()));
        }
    }
    let record = std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Record>(&bytes).ok())
        .filter(|record| record.is_valid(tree));
    match &record {
        Some(record) => {
            cache().insert(path, (stamp, record.clone()));
        }
        None => {
            cache().remove(&path);
        }
    }
    Ok(record)
}

fn write_file(path: &Path, record: &Record) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(record)
        .map_err(|error| format!("could not encode a chat workspace record: {error}"))?;
    crate::sandbox::atomic_write(path, &bytes)
}

pub(super) fn write(trees: &Path, record: &Record) -> Result<(), String> {
    let path = trees.join(&record.id).join(RECORD_FILE);
    write_file(&path, record)?;
    cache().remove(&path);
    Ok(())
}

pub(super) fn plan(trees: &Path, record: &Record) -> Result<(), String> {
    write_file(&trees.join(&record.id).join(PLAN_FILE), record)
}

pub(super) fn planned(tree: &str) -> Option<Record> {
    let trees = crate::paths::existing_chat_trees_root().ok()??;
    let path = trees.join(tree).join(PLAN_FILE);
    let metadata = std::fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_RECORD_BYTES {
        return None;
    }
    serde_json::from_slice::<Record>(&std::fs::read(&path).ok()?)
        .ok()
        .filter(|record| record.is_valid(tree))
}

pub(super) fn list() -> Result<Vec<Record>, String> {
    let Some(trees) = crate::paths::existing_chat_trees_root()? else {
        return Ok(Vec::new());
    };
    let entries = std::fs::read_dir(&trees)
        .map_err(|error| format!("could not list chat workspaces: {error}"))?;
    let mut records = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(tree) = name.to_str() else {
            continue;
        };
        if let Some(record) = read_in(&trees, tree)? {
            records.push(record);
        }
    }
    records.sort_by(|left, right| {
        right
            .created_at
            .cmp(&left.created_at)
            .then_with(|| left.id.cmp(&right.id))
    });
    Ok(records)
}

fn has_record(dir: &Path) -> bool {
    !matches!(
        std::fs::symlink_metadata(dir.join(RECORD_FILE)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound
    )
}

pub(super) fn orphans(older_than_ms: u64) -> Result<Vec<String>, String> {
    let Some(trees) = crate::paths::existing_chat_trees_root()? else {
        return Ok(Vec::new());
    };
    let entries = std::fs::read_dir(&trees)
        .map_err(|error| format!("could not list chat workspaces: {error}"))?;
    let now = SystemTime::now();
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let Some(tree) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if !crate::paths::is_tree_id(&tree) || has_record(&trees.join(&tree)) {
            continue;
        }
        let old_enough = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age.as_millis() >= u128::from(older_than_ms));
        if old_enough {
            found.push(tree);
        }
    }
    Ok(found)
}

pub(super) fn remove_dir(tree: &str) -> Result<(), String> {
    let Some(trees) = crate::paths::existing_chat_trees_root()? else {
        return Ok(());
    };
    let Some(dir) = child_directory(&trees, tree)? else {
        return Ok(());
    };
    cache().remove(&dir.join(RECORD_FILE));
    oleafly_core::atomic::retry_tree_operation(|| match std::fs::remove_dir_all(&dir) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    })
    .map_err(|error| format!("could not remove the chat workspace: {error}"))
}

#[cfg(test)]
pub(super) fn forget_cache() {
    cache().clear();
}
