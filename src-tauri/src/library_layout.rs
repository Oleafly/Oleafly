use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

mod merge;

use crate::cloud::engine::now_ms;
pub(crate) use merge::{joined, merged, narrowed};

const LAYOUT_FILE: &str = "library-layout.json";
const BACKUP_FILE: &str = "library-layout.backup.json";
const LOCK_FILE: &str = ".library-layout.lock";
pub(crate) const LAYOUT_VERSION: u32 = 1;
pub(crate) const MAX_LAYOUT_BYTES: u64 = 8 * 1024 * 1024;
const MAX_REVISION: u64 = 1 << 53;
const LOCK_TIMEOUT: Duration = Duration::from_secs(20);
const REPAIR_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_NAME_CHARS: usize = 200;
const FIRST_WORKSPACE: &str = "main";
const DEFAULT_COLOR: &str = "#1982c4";
pub(crate) const CHANGED_EVENT: &str = "library-layout-changed";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub workspace: String,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Placement {
    pub workspace: String,
    #[serde(default)]
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Layout {
    pub version: u32,
    #[serde(default)]
    pub revision: u64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub origin: String,
    #[serde(default)]
    pub workspaces: Vec<Workspace>,
    #[serde(default)]
    pub folders: Vec<Folder>,
    #[serde(default)]
    pub projects: BTreeMap<String, Placement>,
}

impl Layout {
    pub(crate) fn plain() -> Self {
        repaired(Self::default())
    }

    pub(crate) fn same_content(&self, other: &Self) -> bool {
        self.workspaces == other.workspaces
            && self.folders == other.folders
            && self.projects == other.projects
    }

    pub(crate) fn is_plain(&self) -> bool {
        self.same_content(&Self::plain())
    }

    pub(crate) fn top(&self) -> Placement {
        Placement {
            workspace: self
                .workspaces
                .first()
                .map_or_else(|| FIRST_WORKSPACE.into(), |first| first.id.clone()),
            folder: None,
        }
    }

    pub(crate) fn place_of(&self, project: &str) -> Placement {
        self.projects
            .get(project)
            .cloned()
            .unwrap_or_else(|| self.top())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Recovery {
    Restored,
    Lost,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LayoutState {
    pub layout: Layout,
    pub writable: bool,
    pub recovery: Option<Recovery>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SaveOutcome {
    pub saved: bool,
    pub layout: Layout,
}

pub(crate) enum Parsed {
    Current(Layout),
    Newer(Layout),
    Damaged(String),
}

fn layout_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn log(message: String) {
    let _ = crate::project::append_app_log(message);
}

fn capped_name(name: &str) -> String {
    name.trim().chars().take(MAX_NAME_CHARS).collect()
}

pub(crate) fn folder_color(raw: &str) -> String {
    let hex = raw.strip_prefix('#').is_some_and(|digits| {
        digits.len() == 6 && digits.bytes().all(|one| one.is_ascii_hexdigit())
    });
    if hex {
        raw.to_ascii_lowercase()
    } else {
        DEFAULT_COLOR.into()
    }
}

fn reattach(folders: &mut [Folder]) {
    let places = folders
        .iter()
        .enumerate()
        .map(|(index, folder)| (folder.id.clone(), index))
        .collect::<HashMap<_, _>>();
    let parents = folders
        .iter()
        .map(|folder| places.get(folder.parent.as_deref()?).copied())
        .collect::<Vec<_>>();
    let mut seen = vec![false; folders.len()];
    let mut settled = vec![false; folders.len()];
    for start in 0..folders.len() {
        let mut path = Vec::new();
        let mut next = Some(start);
        while let Some(at) = next.filter(|&at| !seen[at]) {
            seen[at] = true;
            path.push(at);
            next = parents[at];
        }
        for at in path.into_iter().rev() {
            match parents[at].filter(|&parent| settled[parent]) {
                Some(parent) => folders[at].workspace = folders[parent].workspace.clone(),
                None => folders[at].parent = None,
            }
            settled[at] = true;
        }
    }
}

pub(crate) fn repaired(mut layout: Layout) -> Layout {
    layout.version = LAYOUT_VERSION;
    if layout.revision >= MAX_REVISION {
        layout.revision = 0;
        layout.origin.clear();
    }
    let mut workspace_ids = HashSet::new();
    layout
        .workspaces
        .retain(|workspace| !workspace.id.is_empty() && workspace_ids.insert(workspace.id.clone()));
    if layout.workspaces.is_empty() {
        layout.workspaces.push(Workspace {
            id: FIRST_WORKSPACE.into(),
            name: String::new(),
        });
        workspace_ids.insert(FIRST_WORKSPACE.into());
    }
    let first = layout.workspaces[0].id.clone();
    for workspace in &mut layout.workspaces {
        workspace.name = capped_name(&workspace.name);
    }

    let mut folder_ids = HashSet::new();
    layout
        .folders
        .retain(|folder| !folder.id.is_empty() && folder_ids.insert(folder.id.clone()));
    for folder in &mut layout.folders {
        folder.name = capped_name(&folder.name);
        folder.color = folder_color(&folder.color);
        if !workspace_ids.contains(&folder.workspace) {
            folder.workspace.clone_from(&first);
        }
    }
    reattach(&mut layout.folders);

    let homes = layout
        .folders
        .iter()
        .map(|folder| (folder.id.as_str(), folder.workspace.as_str()))
        .collect::<HashMap<_, _>>();
    for placement in layout.projects.values_mut() {
        match placement
            .folder
            .as_deref()
            .and_then(|folder| homes.get(folder))
        {
            Some(workspace) => placement.workspace = (*workspace).to_string(),
            None => {
                placement.folder = None;
                if !workspace_ids.contains(&placement.workspace) {
                    placement.workspace.clone_from(&first);
                }
            }
        }
    }
    layout
}

fn read_bounded(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let unreadable = |error: std::io::Error| format!("could not read the library layout: {error}");
    match std::fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => return Err("the library layout is not a regular file".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(unreadable(error)),
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take(MAX_LAYOUT_BYTES + 1).read_to_end(&mut bytes))
        .map_err(unreadable)?;
    if bytes.len() as u64 > MAX_LAYOUT_BYTES {
        return Err("the library layout is too large to read".into());
    }
    Ok(Some(bytes))
}

pub(crate) fn parse(bytes: &[u8]) -> Parsed {
    match serde_json::from_slice(bytes) {
        Ok(value) => parse_value(value),
        Err(error) => Parsed::Damaged(error.to_string()),
    }
}

pub(crate) fn parse_value(value: serde_json::Value) -> Parsed {
    let version = value.get("version").and_then(serde_json::Value::as_u64);
    let newer = version.is_some_and(|version| version > u64::from(LAYOUT_VERSION));
    match serde_json::from_value::<Layout>(value) {
        Ok(layout) if newer => Parsed::Newer(repaired(layout)),
        Ok(layout) => Parsed::Current(repaired(layout)),
        Err(_) if newer => Parsed::Newer(repaired(Layout::default())),
        Err(error) => Parsed::Damaged(error.to_string()),
    }
}

fn from_backup(root: &Path) -> Option<LayoutState> {
    match read_bounded(&root.join(BACKUP_FILE)).map(|bytes| bytes.map(|bytes| parse(&bytes))) {
        Ok(Some(Parsed::Current(layout))) => Some(LayoutState {
            layout: Layout {
                revision: now_ms().max(layout.revision + 1),
                origin: oleafly_core::ids::random_uuid(),
                ..layout
            },
            writable: true,
            recovery: Some(Recovery::Restored),
        }),
        Ok(Some(Parsed::Newer(layout))) => Some(LayoutState {
            layout,
            writable: false,
            recovery: None,
        }),
        Ok(Some(Parsed::Damaged(error))) => {
            log(format!("The library layout backup is damaged: {error}"));
            None
        }
        Ok(None) => None,
        Err(error) => {
            log(format!("Could not read the library layout backup: {error}"));
            None
        }
    }
}

fn set_aside(path: &Path) -> Result<PathBuf, String> {
    let kept = path.with_file_name(format!("library-layout.damaged-{}.json", now_ms()));
    crate::sandbox::replace_file(path, &kept)
        .map_err(|error| format!("could not keep the damaged library layout: {error}"))?;
    Ok(kept)
}

struct Seen {
    state: LayoutState,
    damage: Option<String>,
}

impl Seen {
    fn needs_repair(&self) -> bool {
        self.damage.is_some() || self.state.recovery.is_some()
    }
}

fn look(root: &Path) -> Result<Seen, String> {
    let read = |layout, writable| Seen {
        state: LayoutState {
            layout,
            writable,
            recovery: None,
        },
        damage: None,
    };
    let damage = match read_bounded(&root.join(LAYOUT_FILE))?.map(|bytes| parse(&bytes)) {
        Some(Parsed::Current(layout)) => return Ok(read(layout, true)),
        Some(Parsed::Newer(layout)) => return Ok(read(layout, false)),
        Some(Parsed::Damaged(error)) => Some(error),
        None => None,
    };
    let state = from_backup(root).unwrap_or_else(|| LayoutState {
        layout: Layout::plain(),
        writable: true,
        recovery: damage.is_some().then_some(Recovery::Lost),
    });
    Ok(Seen { state, damage })
}

fn load_from(root: &Path) -> Result<LayoutState, String> {
    let Seen { state, damage } = look(root)?;
    let path = root.join(LAYOUT_FILE);
    if let Some(error) = damage {
        let kept = set_aside(&path)?;
        log(format!(
            "The library layout is damaged ({error}). It was kept as {:?}",
            kept.file_name().unwrap_or_default()
        ));
    }
    if state.recovery == Some(Recovery::Restored) {
        log("The library layout was restored from its backup".into());
        let written = encoded(&state.layout).and_then(|bytes| write_layout(&path, &bytes));
        if let Err(error) = written {
            log(format!("Could not put the library layout back: {error}"));
        }
    }
    Ok(state)
}

fn write_layout(path: &Path, bytes: &[u8]) -> Result<(), String> {
    crate::sandbox::atomic_write(path, bytes)?;
    crate::fsperm::harden_file(path);
    Ok(())
}

pub(crate) fn encoded(layout: &Layout) -> Result<Vec<u8>, String> {
    let bytes = serde_json::to_vec(layout)
        .map_err(|error| format!("could not encode the library layout: {error}"))?;
    if bytes.len() as u64 > MAX_LAYOUT_BYTES {
        return Err("the library layout is too large to save".into());
    }
    Ok(bytes)
}

fn writable(state: LayoutState) -> Result<Layout, String> {
    if state.writable {
        Ok(state.layout)
    } else {
        Err("the library layout was saved by a newer version of Oleafly".into())
    }
}

fn write_next(root: &Path, current: &Layout, next: Layout) -> Result<Layout, String> {
    let next = Layout {
        revision: current.revision + 1,
        origin: if current.origin.is_empty() {
            oleafly_core::ids::random_uuid()
        } else {
            current.origin.clone()
        },
        ..repaired(next)
    };
    let bytes = encoded(&next)?;
    write_layout(&root.join(LAYOUT_FILE), &bytes)?;
    if let Err(error) = write_layout(&root.join(BACKUP_FILE), &bytes) {
        log(format!("Could not back up the library layout: {error}"));
    }
    Ok(next)
}

fn save_to(root: &Path, base_revision: u64, layout: Layout) -> Result<SaveOutcome, String> {
    let current = writable(load_from(root)?)?;
    if current.revision != base_revision {
        return Ok(SaveOutcome {
            saved: false,
            layout: current,
        });
    }
    Ok(SaveOutcome {
        saved: true,
        layout: write_next(root, &current, layout)?,
    })
}

fn update_in(
    root: &Path,
    change: impl FnOnce(&Layout) -> Result<Layout, String>,
) -> Result<(Layout, bool), String> {
    let current = writable(load_from(root)?)?;
    let next = repaired(change(&current)?);
    if next.same_content(&current) {
        return Ok((current, false));
    }
    Ok((write_next(root, &current, next)?, true))
}

fn lock_layout(root: &Path, wait: Duration) -> Result<std::fs::File, String> {
    std::fs::create_dir_all(root)
        .and_then(|()| {
            std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(root.join(LOCK_FILE))
        })
        .and_then(|file| {
            oleafly_core::locking::lock_file(&file, true, wait)?;
            Ok(file)
        })
        .map_err(|error| format!("could not lock the library layout: {error}"))
}

fn locked<T>(
    root: &Path,
    wait: Duration,
    work: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    let _turn = oleafly_core::locking::lock_mutex(layout_lock(), wait)
        .map_err(|error| format!("could not lock the library layout: {error}"))?;
    let _file = lock_layout(root, wait)?;
    work(root)
}

fn in_locked_root<T>(work: impl FnOnce(&Path) -> Result<T, String>) -> Result<T, String> {
    locked(&crate::paths::oleafly_root()?, LOCK_TIMEOUT, work)
}

pub(crate) type ChangeSink = Box<dyn Fn(u64) + Send + Sync>;

fn sink() -> &'static OnceLock<ChangeSink> {
    static SINK: OnceLock<ChangeSink> = OnceLock::new();
    &SINK
}

pub(crate) fn install_sink(installed: ChangeSink) {
    let _ = sink().set(installed);
}

fn announce(revision: u64) {
    if let Some(tell) = sink().get() {
        tell(revision);
    }
}

fn load_in(root: &Path, wait: Duration) -> Result<LayoutState, String> {
    let seen = look(root);
    if seen.as_ref().is_ok_and(|seen| !seen.needs_repair()) {
        return seen.map(|seen| seen.state);
    }
    locked(root, wait, load_from).or_else(|error| {
        let seen = seen?;
        log(format!("Could not repair the library layout: {error}"));
        Ok(seen.state)
    })
}

pub(crate) fn load() -> Result<LayoutState, String> {
    load_in(&crate::paths::oleafly_root()?, REPAIR_TIMEOUT)
}

pub(crate) fn update(
    change: impl FnOnce(&Layout) -> Result<Layout, String>,
) -> Result<Layout, String> {
    let (layout, changed) = in_locked_root(|root| update_in(root, change))?;
    if changed {
        announce(layout.revision);
    }
    Ok(layout)
}

pub(crate) fn snapshot() -> Option<LayoutState> {
    load()
        .inspect_err(|error| log(format!("Could not load the library layout: {error}")))
        .ok()
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("the library layout task failed: {error}"))?
}

#[tauri::command]
pub async fn library_layout_load() -> Result<LayoutState, String> {
    blocking(load).await
}

#[tauri::command]
pub async fn library_layout_save(
    base_revision: u64,
    layout: Layout,
) -> Result<SaveOutcome, String> {
    let outcome =
        blocking(move || in_locked_root(|root| save_to(root, base_revision, layout))).await?;
    if outcome.saved {
        announce(outcome.layout.revision);
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace(id: &str, name: &str) -> Workspace {
        Workspace {
            id: id.into(),
            name: name.into(),
        }
    }

    fn folder(id: &str, workspace: &str, parent: Option<&str>) -> Folder {
        Folder {
            id: id.into(),
            workspace: workspace.into(),
            parent: parent.map(Into::into),
            name: id.to_uppercase(),
            color: "#cfbaf0".into(),
        }
    }

    fn placed(workspace: &str, folder: Option<&str>) -> Placement {
        Placement {
            workspace: workspace.into(),
            folder: folder.map(Into::into),
        }
    }

    fn sample() -> Layout {
        Layout {
            version: LAYOUT_VERSION,
            revision: 0,
            origin: String::new(),
            workspaces: vec![workspace("phd", "PhD"), workspace("own", "Personal")],
            folders: vec![
                folder("thesis", "phd", None),
                folder("chapters", "phd", Some("thesis")),
            ],
            projects: BTreeMap::from([
                ("methods".to_string(), placed("phd", Some("chapters"))),
                ("budget".to_string(), placed("own", None)),
            ]),
        }
    }

    fn files_named(root: &Path, start: &str) -> Vec<PathBuf> {
        std::fs::read_dir(root)
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().starts_with(start))
            .map(|entry| entry.path())
            .collect()
    }

    #[test]
    fn a_library_without_a_layout_has_one_unnamed_workspace() {
        let root = tempfile::tempdir().unwrap();
        let state = load_from(root.path()).unwrap();
        assert!(state.writable);
        assert_eq!(
            state.layout.workspaces,
            vec![workspace(FIRST_WORKSPACE, "")]
        );
        assert!(files_named(root.path(), "library-layout").is_empty());
    }

    #[test]
    fn a_saved_layout_comes_back_with_a_new_revision() {
        let root = tempfile::tempdir().unwrap();
        let outcome = save_to(root.path(), 0, sample()).unwrap();
        assert!(outcome.saved);
        assert_eq!(outcome.layout.revision, 1);
        assert_eq!(load_from(root.path()).unwrap().layout, outcome.layout);
        assert_eq!(outcome.layout.folders, sample().folders);
        assert_eq!(outcome.layout.projects, sample().projects);
    }

    #[test]
    fn a_save_from_an_old_revision_changes_nothing_and_returns_the_newest() {
        let root = tempfile::tempdir().unwrap();
        let first = save_to(root.path(), 0, sample()).unwrap().layout;
        let outcome = save_to(root.path(), 0, Layout::default()).unwrap();
        assert!(!outcome.saved);
        assert_eq!(outcome.layout, first);
        assert_eq!(load_from(root.path()).unwrap().layout, first);
    }

    #[test]
    fn a_damaged_layout_is_kept_and_the_backup_is_used() {
        let root = tempfile::tempdir().unwrap();
        let saved = save_to(root.path(), 0, sample()).unwrap().layout;
        std::fs::write(root.path().join(LAYOUT_FILE), b"{\"version\": 1, \"fol").unwrap();
        let state = load_from(root.path()).unwrap();
        assert!(state.writable);
        assert!(state.layout.same_content(&saved));
        assert_eq!(state.recovery, Some(Recovery::Restored));
        let again = load_from(root.path()).unwrap();
        assert_eq!((again.layout, again.recovery), (state.layout, None));
        let kept = files_named(root.path(), "library-layout.damaged-");
        assert_eq!(kept.len(), 1);
        assert_eq!(std::fs::read(&kept[0]).unwrap(), b"{\"version\": 1, \"fol");
    }

    #[test]
    fn a_damaged_layout_without_a_backup_starts_again_and_says_so() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join(LAYOUT_FILE), b"[]").unwrap();
        let state = load_from(root.path()).unwrap();
        assert_eq!(state.recovery, Some(Recovery::Lost));
        assert_eq!(state.layout, repaired(Layout::default()));
        assert_eq!(files_named(root.path(), "library-layout.damaged-").len(), 1);
    }

    #[test]
    fn a_missing_layout_is_recovered_from_its_backup() {
        let root = tempfile::tempdir().unwrap();
        let saved = save_to(root.path(), 0, sample()).unwrap().layout;
        std::fs::remove_file(root.path().join(LAYOUT_FILE)).unwrap();
        let restored = load_from(root.path()).unwrap().layout;
        assert!(restored.same_content(&saved));
    }

    #[test]
    fn a_layout_from_an_old_backup_is_never_taken_for_the_one_that_was_lost() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path();
        let old = save_to(root, 0, sample()).unwrap().layout;
        let backup = std::fs::read(root.join(BACKUP_FILE)).unwrap();
        let mut newest = old.clone();
        newest.folders.push(folder("later", "phd", None));
        let newest = save_to(root, old.revision, newest).unwrap().layout;
        std::fs::write(root.join(BACKUP_FILE), backup).unwrap();
        std::fs::remove_file(root.join(LAYOUT_FILE)).unwrap();

        let restored = load_from(root).unwrap().layout;
        assert!(restored.same_content(&old));
        assert_ne!(restored.origin, newest.origin);
        assert!(restored.revision > newest.revision);
        let from_a_window_that_still_shows_the_lost_one =
            save_to(root, newest.revision, newest.clone()).unwrap();
        assert!(!from_a_window_that_still_shows_the_lost_one.saved);
        assert_eq!(load_from(root).unwrap().layout, restored);
    }

    #[test]
    fn a_backup_from_a_newer_version_is_shown_and_never_replaced() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path();
        let mut newer = serde_json::to_value(sample()).unwrap();
        newer["version"] = 2.into();
        let newer = serde_json::to_vec(&newer).unwrap();
        for damaged in [false, true] {
            std::fs::write(root.join(BACKUP_FILE), &newer).unwrap();
            if damaged {
                std::fs::write(root.join(LAYOUT_FILE), "{").unwrap();
            }
            let state = load_from(root).unwrap();
            assert_eq!((state.writable, state.recovery), (false, None));
            assert_eq!(state.layout.folders, sample().folders);
            assert!(save_to(root, 0, Layout::default()).is_err());
            assert_eq!(std::fs::read(root.join(BACKUP_FILE)).unwrap(), newer);
        }
    }

    #[test]
    fn a_damaged_layout_is_only_repaired_by_the_copy_that_has_the_turn() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path();
        let saved = save_to(root, 0, sample()).unwrap().layout;
        let path = root.join(LAYOUT_FILE);
        std::fs::write(&path, "{").unwrap();
        let other_copy = lock_layout(root, LOCK_TIMEOUT).unwrap();
        let shown = load_in(root, Duration::ZERO).unwrap();
        assert!(shown.layout.same_content(&saved));
        assert_eq!(std::fs::read(&path).unwrap(), b"{");
        assert!(files_named(root, "library-layout.damaged-").is_empty());
        drop(other_copy);
        let repaired = load_in(root, LOCK_TIMEOUT).unwrap();
        assert_eq!(repaired.recovery, Some(Recovery::Restored));
        assert_eq!(files_named(root, "library-layout.damaged-").len(), 1);
        assert_eq!(load_in(root, LOCK_TIMEOUT).unwrap().layout, repaired.layout);
    }

    #[test]
    fn copies_that_start_together_on_a_damaged_layout_keep_what_the_first_one_saves() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path();
        for round in 0..5 {
            save_to(root, load_from(root).unwrap().layout.revision, sample()).unwrap();
            std::fs::write(root.join(LAYOUT_FILE), "{").unwrap();
            std::thread::scope(|scope| {
                for app in 0..4 {
                    scope.spawn(move || {
                        let mut seen = load_in(root, LOCK_TIMEOUT).unwrap().layout;
                        loop {
                            seen.projects
                                .insert(format!("{round}-{app}"), placed("phd", None));
                            let file = lock_layout(root, LOCK_TIMEOUT).unwrap();
                            let outcome = save_to(root, seen.revision, seen).unwrap();
                            drop(file);
                            if outcome.saved {
                                break;
                            }
                            seen = outcome.layout;
                        }
                    });
                }
            });
            let layout = load_from(root).unwrap().layout;
            let kept = (0..4).filter(|app| layout.projects.contains_key(&format!("{round}-{app}")));
            assert_eq!(kept.count(), 4, "round {round}");
        }
    }

    #[test]
    fn a_damaged_revision_number_starts_again() {
        let root = tempfile::tempdir().unwrap();
        let mut damaged = sample();
        damaged.revision = u64::MAX;
        let bytes = serde_json::to_vec(&damaged).unwrap();
        std::fs::write(root.path().join(LAYOUT_FILE), bytes).unwrap();
        let loaded = load_from(root.path()).unwrap().layout;
        assert!(loaded.revision < MAX_REVISION);
        let outcome = save_to(root.path(), loaded.revision, loaded.clone()).unwrap();
        assert!(outcome.saved && outcome.layout.revision > loaded.revision);
    }

    #[test]
    fn a_layout_from_a_newer_version_is_shown_and_never_written() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(LAYOUT_FILE);
        let mut newer = serde_json::to_value(sample()).unwrap();
        newer["version"] = 2.into();
        newer["tags"] = serde_json::json!(["kept"]);
        let bytes = serde_json::to_vec(&newer).unwrap();
        std::fs::write(&path, &bytes).unwrap();
        let state = load_from(root.path()).unwrap();
        assert!(!state.writable);
        assert_eq!(state.layout.folders, sample().folders);
        assert!(save_to(root.path(), 0, Layout::default()).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
    }

    #[test]
    fn an_oversized_layout_is_an_error_and_stays_on_disk() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(LAYOUT_FILE);
        let file = std::fs::File::create(&path).unwrap();
        file.set_len(MAX_LAYOUT_BYTES + 1).unwrap();
        assert!(load_from(root.path()).is_err());
        assert!(save_to(root.path(), 0, sample()).is_err());
        assert_eq!(
            std::fs::metadata(&path).unwrap().len(),
            MAX_LAYOUT_BYTES + 1
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_layout_behind_a_symlink_is_refused() {
        let root = tempfile::tempdir().unwrap();
        let outside = root.path().join("outside.json");
        std::fs::write(&outside, serde_json::to_vec(&sample()).unwrap()).unwrap();
        std::os::unix::fs::symlink(&outside, root.path().join(LAYOUT_FILE)).unwrap();
        assert!(load_from(root.path()).is_err());
    }

    #[test]
    fn folders_in_a_loop_or_without_a_parent_move_to_the_top() {
        let mut layout = sample();
        layout.folders = vec![
            folder("a", "phd", Some("b")),
            folder("b", "phd", Some("a")),
            folder("own-parent", "phd", Some("own-parent")),
            folder("lost", "phd", Some("gone")),
            folder("abroad", "own", Some("a")),
            folder("homeless", "gone", None),
        ];
        let fixed = repaired(layout);
        let parent = |id: &str| {
            fixed
                .folders
                .iter()
                .find(|folder| folder.id == id)
                .unwrap()
                .parent
                .clone()
        };
        assert_eq!(parent("a"), Some("b".into()));
        assert_eq!(parent("b"), None);
        assert_eq!(parent("own-parent"), None);
        assert_eq!(parent("lost"), None);
        assert_eq!(parent("abroad"), Some("a".into()));
        assert!(fixed.folders.iter().all(|folder| folder.workspace == "phd"));
    }

    fn thesis_moved_to_own(layout: &Layout) -> Layout {
        let mut moved = layout.clone();
        for folder in &mut moved.folders {
            folder.workspace = "own".into();
        }
        repaired(moved)
    }

    #[test]
    fn a_folder_made_inside_one_that_moved_to_another_workspace_stays_inside_it() {
        let base = repaired(sample());
        let ours = thesis_moved_to_own(&base);
        let mut theirs = base.clone();
        theirs
            .folders
            .push(folder("drafts", "phd", Some("chapters")));
        theirs
            .projects
            .insert("poster".into(), placed("phd", Some("drafts")));
        let together = [
            merged(&base, &ours, &theirs).unwrap(),
            merged(&base, &theirs, &ours).unwrap(),
            joined(&ours, &theirs, []),
        ];
        for layout in together {
            let drafts = layout.folders.iter().find(|one| one.id == "drafts");
            assert_eq!(drafts, Some(&folder("drafts", "own", Some("chapters"))));
            assert_eq!(layout.projects["poster"], placed("own", Some("drafts")));
        }
    }

    #[test]
    fn a_folder_with_the_same_name_is_found_inside_a_parent_that_moved() {
        let mut ours = thesis_moved_to_own(&repaired(sample()));
        ours.folders.push(folder("mine", "own", Some("thesis")));
        let mut theirs = repaired(sample());
        theirs.folders.push(folder("yours", "phd", Some("thesis")));
        for (layout, id) in [(&mut ours, "mine"), (&mut theirs, "yours")] {
            let last = layout.folders.last_mut().unwrap();
            assert_eq!(last.id, id);
            last.name = "Figures".into();
        }
        let layout = joined(&ours, &theirs, []);
        let named = layout.folders.iter().filter(|one| one.name == "Figures");
        assert_eq!(named.count(), 1);
    }

    #[test]
    fn folder_colors_are_always_six_digit_hex() {
        assert_eq!(folder_color("#CFbaF0"), "#cfbaf0");
        for bad in ["", "red", "#fff", "cfbaf0", "#cfbaf0;", "#cfbag0", "url(x)"] {
            assert_eq!(folder_color(bad), DEFAULT_COLOR, "{bad}");
        }
        let mut layout = serde_json::to_value(sample()).unwrap();
        layout["folders"][0]["color"] = "url(https://example.org)".into();
        layout["folders"][1]
            .as_object_mut()
            .unwrap()
            .remove("color");
        let Parsed::Current(layout) = parse_value(layout) else {
            panic!("the layout must be readable");
        };
        assert!(layout.folders.iter().all(|one| one.color == DEFAULT_COLOR));
    }

    #[test]
    fn projects_follow_their_folder_and_never_point_at_a_missing_one() {
        let mut layout = sample();
        layout.projects = BTreeMap::from([
            ("moved".to_string(), placed("own", Some("chapters"))),
            ("orphan".to_string(), placed("own", Some("gone"))),
            ("lost".to_string(), placed("gone", None)),
        ]);
        let fixed = repaired(layout);
        assert_eq!(fixed.projects["moved"], placed("phd", Some("chapters")));
        assert_eq!(fixed.projects["orphan"], placed("own", None));
        assert_eq!(fixed.projects["lost"], placed("phd", None));
    }

    #[test]
    fn names_are_trimmed_and_capped() {
        let mut layout = sample();
        layout.workspaces[0].name = format!("  {}  ", "é".repeat(MAX_NAME_CHARS + 5));
        let fixed = repaired(layout);
        assert_eq!(fixed.workspaces[0].name, "é".repeat(MAX_NAME_CHARS));
    }

    #[derive(Clone)]
    enum OnDisk {
        Good(Layout),
        Damaged,
        Missing,
    }

    impl OnDisk {
        fn good(&self) -> Option<&Layout> {
            match self {
                Self::Good(layout) => Some(layout),
                Self::Damaged | Self::Missing => None,
            }
        }
    }

    fn all_files(folder: &Path) -> BTreeMap<PathBuf, (Vec<u8>, std::time::SystemTime)> {
        let mut found = BTreeMap::new();
        for entry in std::fs::read_dir(folder).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                found.extend(all_files(&path));
            } else {
                let changed = entry.metadata().unwrap().modified().unwrap();
                found.insert(path.clone(), (std::fs::read(&path).unwrap(), changed));
            }
        }
        found
    }

    fn cut_short(path: &Path, random: &mut rand::rngs::StdRng) -> OnDisk {
        use rand::Rng;
        let Ok(bytes) = std::fs::read(path) else {
            return OnDisk::Missing;
        };
        std::fs::write(path, &bytes[..random.gen_range(0..bytes.len())]).unwrap();
        OnDisk::Damaged
    }

    fn faults(seed: u64) {
        use rand::{Rng, SeedableRng};
        let mut random = rand::rngs::StdRng::seed_from_u64(seed);
        let home = tempfile::tempdir().unwrap();
        let root = home.path();
        for id in ["methods", "budget"] {
            let project = root.join("projects").join(id);
            std::fs::create_dir_all(project.join(".oleafly")).unwrap();
            std::fs::write(project.join("main.tex"), format!("text of {id}")).unwrap();
            std::fs::write(project.join(".oleafly/state.json"), "{}").unwrap();
        }
        let projects = all_files(&root.join("projects"));
        let (main, backup) = (root.join(LAYOUT_FILE), root.join(BACKUP_FILE));
        let mut kept = (OnDisk::Missing, OnDisk::Missing);
        for step in 0..40 {
            match random.gen_range(0..8) {
                0 => kept.0 = cut_short(&main, &mut random),
                1 => kept.1 = cut_short(&backup, &mut random),
                2 => {
                    let _ = std::fs::remove_file(&main);
                    kept.0 = OnDisk::Missing;
                }
                3 => {
                    let mut next = load_from(root).unwrap().layout;
                    next.revision += 1;
                    next.folders
                        .push(folder(&format!("cut-{step}"), FIRST_WORKSPACE, None));
                    let next = repaired(next);
                    if kept.0.good().is_none() && kept.1.good().is_some() {
                        kept.0 = kept.1.clone();
                    }
                    write_layout(&main, &encoded(&next).unwrap()).unwrap();
                    kept.0 = OnDisk::Good(next);
                }
                4 => {
                    std::fs::write(root.join(format!(".library-layout.{step}.tmp")), "{").unwrap();
                }
                _ => {
                    let mut next = load_from(root).unwrap().layout;
                    let base = next.revision;
                    next.folders
                        .push(folder(&format!("made-{step}"), FIRST_WORKSPACE, None));
                    next.projects
                        .insert("methods".into(), placed(FIRST_WORKSPACE, None));
                    let outcome = save_to(root, base, next).unwrap();
                    assert!(outcome.saved, "seed {seed} step {step}");
                    let saved = OnDisk::Good(outcome.layout);
                    kept = (saved.clone(), saved);
                }
            }
            let expected = kept
                .0
                .good()
                .or(kept.1.good())
                .cloned()
                .unwrap_or_else(Layout::plain);
            let state = load_from(root).unwrap();
            assert!(
                state.layout.same_content(&expected),
                "seed {seed} step {step}"
            );
            assert_eq!(load_from(root).unwrap().recovery, None);
            if kept.0.good().is_none() {
                kept.0 = match kept.1.good() {
                    Some(layout) => OnDisk::Good(layout.clone()),
                    None => OnDisk::Missing,
                };
            }
        }
        assert_eq!(all_files(&root.join("projects")), projects, "seed {seed}");
    }

    #[test]
    fn cut_off_writes_and_lost_files_never_cost_more_than_the_last_save() {
        for seed in 0..15 {
            faults(seed);
        }
    }

    #[test]
    fn two_running_copies_of_the_app_never_undo_each_other() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path();
        let turn = || loop {
            if let Ok(file) = lock_layout(root, LOCK_TIMEOUT) {
                break file;
            }
        };
        let turn = &turn;
        let mut made = Vec::new();
        std::thread::scope(|scope| {
            for app in 0..4 {
                made.extend((0..12).map(|item| format!("project-{app}-{item}")));
                scope.spawn(move || {
                    for item in 0..12 {
                        let id = format!("project-{app}-{item}");
                        if item % 2 == 0 {
                            let _file = turn();
                            update_in(root, |layout| {
                                let mut next = layout.clone();
                                next.projects
                                    .insert(id.clone(), placed(FIRST_WORKSPACE, None));
                                Ok(next)
                            })
                            .unwrap();
                            continue;
                        }
                        let mut seen = load_from(root).unwrap().layout;
                        loop {
                            let base = seen.revision;
                            seen.projects
                                .insert(id.clone(), placed(FIRST_WORKSPACE, None));
                            let _file = turn();
                            let outcome = save_to(root, base, seen).unwrap();
                            if outcome.saved {
                                break;
                            }
                            seen = outcome.layout;
                        }
                    }
                });
            }
        });
        let layout = load_from(root).unwrap().layout;
        made.sort();
        assert_eq!(layout.projects.into_keys().collect::<Vec<_>>(), made);
        assert_eq!(layout.revision, 48);
    }

    #[test]
    fn a_save_that_cannot_be_written_is_an_error_and_a_lost_backup_is_not() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path();
        std::fs::create_dir(root.join(BACKUP_FILE)).unwrap();
        let saved = save_to(root, 0, sample()).unwrap();
        assert!(saved.saved);
        assert_eq!(load_from(root).unwrap().layout, saved.layout);
        assert!(save_to(&root.join("gone"), 0, sample()).is_err());
    }
}
