pub(crate) mod lines;
mod store;
mod walk;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod accepted_tests;

use crate::agent_writes;
use crate::collab::disk::sha256_hex;
use oleafly_core::changes::{self, UnitState};
use oleafly_live::live::AssistantWrite;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use store::{
    BeforeEntry, Budget, FinishRecord, Index, IndexEntry, LockError, Side, Snapshot, Store,
    StoredChange,
};
use walk::{Entry, FileStat, WalkStop};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnUnavailable {
    TooLarge,
    TooManyFiles,
    Timeout,
    Error,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnSkipReason {
    TooLarge,
    Symlink,
    Unreadable,
    CloudPlaceholder,
    StoreFull,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnSkipped {
    pub path: String,
    pub reason: TurnSkipReason,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnChangeKind {
    Added,
    Modified,
    Deleted,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnChange {
    pub index: u32,
    pub path: String,
    pub change: TurnChangeKind,
    pub before_size: Option<u64>,
    pub after_size: Option<u64>,
    pub added: Option<u32>,
    pub removed: Option<u32>,
    pub also_edited_here: bool,
    pub build: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnChanges {
    pub snapshot_id: Option<String>,
    pub files: Vec<TurnChange>,
    pub more_files: u32,
    pub skipped: Vec<TurnSkipped>,
    pub overlapped: bool,
    pub unavailable: Option<TurnUnavailable>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnBegin {
    pub snapshot_id: Option<String>,
    pub unavailable: Option<TurnUnavailable>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnFileState {
    Applied,
    Undone,
    Partial,
    Edited,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnFileStatus {
    pub index: u32,
    pub state: TurnFileState,
    pub accepted: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnStatus {
    pub expired: bool,
    pub files: Vec<TurnFileStatus>,
}

pub type TurnUnit = changes::ReviewUnit;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnFilePreview {
    pub index: u32,
    pub path: String,
    pub change: TurnChangeKind,
    pub before: Option<String>,
    pub after: Option<String>,
    pub binary: bool,
    pub too_large: bool,
    pub state: TurnFileState,
    pub units: Vec<TurnUnit>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnRevertSkipReason {
    Edited,
    Expired,
    WriteFailed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRevertSkipped {
    pub index: u32,
    pub reason: TurnRevertSkipReason,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRevertResult {
    pub reverted: Vec<u32>,
    pub skipped: Vec<TurnRevertSkipped>,
    pub project_state: crate::project::ProjectStateChanged,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnUnitSkipped {
    pub id: String,
    pub reason: TurnRevertSkipReason,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnUnitsResult {
    pub done: Vec<String>,
    pub skipped: Vec<TurnUnitSkipped>,
    pub project_state: crate::project::ProjectStateChanged,
}

const MIB: u64 = 1024 * 1024;
const RACY_NS: i64 = 3_000_000_000;
const STORE_WAIT: Duration = Duration::from_secs(30);
const PREVIEW_CHARS: usize = 400_000;
const MAX_UNIT_BYTES: u64 = 4 * MIB;
const MAX_PAYLOAD_SKIPPED: usize = 100;
const ABANDONED_TURN: Duration = Duration::from_secs(24 * 60 * 60);
const EXPIRED: &str = "Undo is no longer available for this turn.";
const NOT_IN_TURN: &str = "This file is not part of the turn.";
const STORE_BUSY: &str = "Oleafly is still saving another turn. Try again in a moment.";

#[derive(Clone, Copy, Debug)]
pub(crate) struct Limits {
    pub(crate) max_files: usize,
    pub(crate) max_file_bytes: u64,
    pub(crate) max_total_bytes: u64,
    pub(crate) budget: Duration,
    pub(crate) store_bytes: u64,
    pub(crate) keep_newest: usize,
    pub(crate) keep_age: Duration,
    pub(crate) max_payload_files: usize,
    pub(crate) max_payload_bytes: usize,
}

impl Limits {
    pub(crate) const DEFAULT: Self = Self {
        max_files: 20_000,
        max_file_bytes: 25 * MIB,
        max_total_bytes: 512 * MIB,
        budget: Duration::from_secs(5),
        store_bytes: 1024 * MIB,
        keep_newest: 100,
        keep_age: Duration::from_secs(14 * 24 * 60 * 60),
        max_payload_files: 500,
        max_payload_bytes: 128 * 1024,
    };
}

impl From<WalkStop> for TurnUnavailable {
    fn from(stop: WalkStop) -> Self {
        match stop {
            WalkStop::TooManyFiles => Self::TooManyFiles,
            WalkStop::Timeout => Self::Timeout,
            WalkStop::RootUnreadable => Self::Error,
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn now_ns() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_nanos()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

fn log(message: String) {
    let _ = crate::project::append_app_log(message);
}

pub(crate) fn valid_snapshot_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte.is_ascii_lowercase() || byte == b'-')
}

pub(crate) fn normalize_relative(path: &str) -> String {
    let path = if cfg!(windows) {
        path.replace('\\', "/")
    } else {
        path.to_owned()
    };
    path.split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect::<Vec<_>>()
        .join("/")
}

fn ancestors(path: &str) -> impl Iterator<Item = &str> {
    std::iter::successors(path.rsplit_once('/').map(|(parent, _)| parent), |parent| {
        parent.rsplit_once('/').map(|(parent, _)| parent)
    })
}

struct OpenTurn {
    snapshot_id: String,
    window: Option<String>,
    opened: Instant,
    app_writes: BTreeSet<String>,
    overlapped: bool,
    _working: agent_writes::Working,
}

static OPEN_TURNS: Mutex<BTreeMap<String, Vec<OpenTurn>>> = Mutex::new(BTreeMap::new());

fn open_turns() -> MutexGuard<'static, BTreeMap<String, Vec<OpenTurn>>> {
    OPEN_TURNS.lock().unwrap_or_else(PoisonError::into_inner)
}

fn open_turn(project_id: &str, snapshot_id: &str, window: Option<&str>) {
    let mut open = open_turns();
    let turns = open.entry(project_id.to_owned()).or_default();
    turns.retain(|turn| turn.opened.elapsed() < ABANDONED_TURN);
    let overlapped = !turns.is_empty();
    for turn in turns.iter_mut() {
        turn.overlapped = true;
    }
    turns.push(OpenTurn {
        snapshot_id: snapshot_id.to_owned(),
        window: window.map(str::to_owned),
        opened: Instant::now(),
        app_writes: BTreeSet::new(),
        overlapped,
        _working: agent_writes::working(project_id),
    });
}

fn close_turn(project_id: &str, snapshot_id: &str) -> Option<(BTreeSet<String>, bool)> {
    let mut open = open_turns();
    let turns = open.get_mut(project_id)?;
    let position = turns
        .iter()
        .position(|turn| turn.snapshot_id == snapshot_id)?;
    let turn = turns.remove(position);
    if turns.is_empty() {
        open.remove(project_id);
    }
    Some((turn.app_writes, turn.overlapped))
}

pub(crate) fn release_window(label: &str) {
    open_turns().retain(|_, turns| {
        turns.retain(|turn| turn.window.as_deref() != Some(label));
        !turns.is_empty()
    });
}

#[derive(Default)]
pub(crate) struct BeginTicket {
    state: Mutex<TicketState>,
    window: Option<String>,
}

#[derive(Default)]
enum TicketState {
    #[default]
    Waiting,
    Opened {
        project_id: String,
        snapshot_id: String,
    },
    Abandoned,
}

impl BeginTicket {
    fn state(&self) -> MutexGuard<'_, TicketState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn open(&self, project_id: &str, snapshot_id: &str) -> bool {
        let mut state = self.state();
        if matches!(*state, TicketState::Abandoned) {
            return false;
        }
        open_turn(project_id, snapshot_id, self.window.as_deref());
        *state = TicketState::Opened {
            project_id: project_id.to_owned(),
            snapshot_id: snapshot_id.to_owned(),
        };
        true
    }

    pub(crate) fn abandon(&self) {
        let mut state = self.state();
        if let TicketState::Opened {
            project_id,
            snapshot_id,
        } = std::mem::replace(&mut *state, TicketState::Abandoned)
        {
            close_turn(&project_id, &snapshot_id);
        }
    }
}

fn open_snapshot_ids(project_id: &str) -> BTreeSet<String> {
    open_turns()
        .get(project_id)
        .map(|turns| turns.iter().map(|turn| turn.snapshot_id.clone()).collect())
        .unwrap_or_default()
}

pub(crate) fn note_app_write(project_id: &str, relative_path: &str) {
    let mut open = open_turns();
    let Some(turns) = open.get_mut(project_id) else {
        return;
    };
    let path = normalize_relative(relative_path);
    if path.is_empty() {
        return;
    }
    for turn in turns.iter_mut() {
        turn.app_writes.insert(path.clone());
    }
}

fn worktree_shared(
    project_id: &str,
    deadline: Instant,
) -> Result<crate::worktree_lock::ProjectWorktreeLock, TurnUnavailable> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    crate::worktree_lock::ProjectWorktreeLock::shared_bounded(project_id, remaining).map_err(
        |error| {
            if Instant::now() >= deadline {
                TurnUnavailable::Timeout
            } else {
                log(format!("Could not read a project for Undo: {error}"));
                TurnUnavailable::Error
            }
        },
    )
}

fn lock_store_for_turn(
    project_id: &str,
    deadline: Instant,
    create: bool,
) -> Result<Option<Store>, TurnUnavailable> {
    Store::lock(project_id, deadline, create).map_err(|error| match error {
        LockError::Busy => TurnUnavailable::Timeout,
        LockError::Failed(error) => {
            log(format!("Could not open the Undo store: {error}"));
            TurnUnavailable::Error
        }
    })
}

fn lock_store(project_id: &str) -> Result<Option<Store>, String> {
    Store::lock(project_id, Instant::now() + STORE_WAIT, false).map_err(|error| match error {
        LockError::Busy => STORE_BUSY.to_owned(),
        LockError::Failed(error) => error,
    })
}

fn read_limited(path: &Path, limit: u64) -> Result<Vec<u8>, TurnSkipReason> {
    use std::io::Read as _;
    let file = std::fs::File::open(path).map_err(|_| TurnSkipReason::Unreadable)?;
    let mut bytes = Vec::new();
    file.take(limit.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|_| TurnSkipReason::Unreadable)?;
    if bytes.len() as u64 > limit {
        return Err(TurnSkipReason::TooLarge);
    }
    Ok(bytes)
}

fn same_stat(size: u64, mtime: Option<i64>, stat: &FileStat) -> bool {
    size == stat.size && mtime.is_some() && mtime == stat.mtime
}

fn is_manifest_name(name: &str) -> bool {
    name.eq_ignore_ascii_case(crate::project_location::MANIFEST_FILE)
}

fn manifest_is_managed(location: &crate::project_location::ProjectLocation) -> bool {
    crate::project_manifest::location_root_file_is_managed(
        location,
        crate::project_location::MANIFEST_FILE,
    )
}

#[cfg(test)]
pub(crate) fn begin(project_id: &str, label: &str) -> TurnBegin {
    begin_for(project_id, label, &BeginTicket::default())
}

pub(crate) fn begin_for(project_id: &str, label: &str, ticket: &BeginTicket) -> TurnBegin {
    turn_begin(take_before(
        project_id,
        label,
        &Limits::DEFAULT,
        now_ms(),
        ticket,
    ))
}

#[cfg(test)]
pub(crate) fn begin_with(project_id: &str, label: &str, limits: &Limits, now_ms: u64) -> TurnBegin {
    turn_begin(take_before(
        project_id,
        label,
        limits,
        now_ms,
        &BeginTicket::default(),
    ))
}

fn turn_begin(taken: Result<String, TurnUnavailable>) -> TurnBegin {
    match taken {
        Ok(snapshot_id) => TurnBegin {
            snapshot_id: Some(snapshot_id),
            unavailable: None,
        },
        Err(unavailable) => TurnBegin {
            snapshot_id: None,
            unavailable: Some(unavailable),
        },
    }
}

fn take_before(
    project_id: &str,
    label: &str,
    limits: &Limits,
    now_ms: u64,
    ticket: &BeginTicket,
) -> Result<String, TurnUnavailable> {
    let deadline = Instant::now() + limits.budget;
    let location = crate::project_location::locate(project_id).map_err(|error| {
        log(format!(
            "Could not find a project for Undo: {}",
            String::from(error)
        ));
        TurnUnavailable::Error
    })?;
    let _worktree = worktree_shared(project_id, deadline)?;
    let store = lock_store_for_turn(project_id, deadline, true)?.ok_or(TurnUnavailable::Error)?;
    let keep_age_ms = u64::try_from(limits.keep_age.as_millis()).unwrap_or(u64::MAX);
    let used = store.retain(
        limits.keep_newest,
        keep_age_ms,
        now_ms,
        &open_snapshot_ids(project_id),
    );
    let started_ns = now_ns();
    let manifest_managed = manifest_is_managed(&location);
    let managed = |name: &str| manifest_managed && is_manifest_name(name);
    let walk::Walked { tree, folders } =
        walk::walk(&location.root, &managed, limits.max_files, deadline)?;
    let has_file = |path: &str| matches!(tree.get(path), Some(Entry::File(_)));

    let mut before = BTreeMap::new();
    let mut to_keep = Vec::new();
    let mut total = 0_u64;
    for (path, entry) in &tree {
        let stat = match entry {
            Entry::Symlink => {
                before.insert(
                    path.clone(),
                    store::skipped_entry(TurnSkipReason::Symlink, 0, None),
                );
                continue;
            }
            Entry::Unreadable => {
                before.insert(
                    path.clone(),
                    store::skipped_entry(TurnSkipReason::Unreadable, 0, None),
                );
                continue;
            }
            Entry::File(stat) => stat,
        };
        let skip = if crate::build_hygiene::is_build_artifact(path, has_file) {
            before.insert(
                path.clone(),
                BeforeEntry {
                    size: stat.size,
                    mtime: stat.mtime,
                    build: true,
                    ..BeforeEntry::default()
                },
            );
            continue;
        } else if stat.placeholder {
            TurnSkipReason::CloudPlaceholder
        } else if stat.size > limits.max_file_bytes {
            TurnSkipReason::TooLarge
        } else {
            total = total.saturating_add(stat.size);
            to_keep.push((path.clone(), *stat));
            continue;
        };
        before.insert(
            path.clone(),
            store::skipped_entry(skip, stat.size, stat.mtime),
        );
    }
    if total > limits.max_total_bytes {
        return Err(TurnUnavailable::TooLarge);
    }

    let cache = store.load_index();
    let mut index = Index::default();
    let mut budget = Budget::known(used, limits.store_bytes);
    let trusted_before = started_ns.saturating_sub(RACY_NS);
    for (path, stat) in to_keep {
        if Instant::now() >= deadline {
            save_partial_index(&store, &mut index, cache.files);
            return Err(TurnUnavailable::Timeout);
        }
        let cached = cache
            .lookup(&path, stat.size, stat.mtime)
            .filter(|sha| store.has_blob(sha))
            .map(str::to_owned);
        let (sha, size) = match cached {
            Some(sha) => {
                if let Some(entry) = cache.files.get(&path) {
                    index.files.insert(path.clone(), entry.clone());
                }
                (sha, stat.size)
            }
            None => {
                let file = location.root.join(&path);
                let (sha, bytes) =
                    match keep_file(&store, &file, limits.max_file_bytes, &mut budget) {
                        Ok(kept) => kept,
                        Err(reason) => {
                            before
                                .insert(path, store::skipped_entry(reason, stat.size, stat.mtime));
                            continue;
                        }
                    };
                if let Some(mtime) = stat.mtime.filter(|mtime| *mtime < trusted_before) {
                    index.files.insert(
                        path.clone(),
                        IndexEntry {
                            size: bytes.len() as u64,
                            mtime,
                            sha256: sha.clone(),
                        },
                    );
                }
                (sha, bytes.len() as u64)
            }
        };
        before.insert(
            path,
            BeforeEntry {
                size,
                mtime: stat.mtime,
                sha256: Some(sha),
                ..BeforeEntry::default()
            },
        );
    }
    if let Err(error) = store.save_index(&index) {
        log(format!("Could not save the Undo file index: {error}"));
    }
    let snapshot = Snapshot {
        version: store::SNAPSHOT_VERSION,
        id: store::new_snapshot_id(now_ms),
        label: label.chars().take(200).collect(),
        created_ms: now_ms,
        started_ns,
        before,
        folders,
        manifest_managed: Some(manifest_managed),
        finish: None,
    };
    store.save_snapshot(&snapshot).map_err(|error| {
        log(format!("Could not save a turn for Undo: {error}"));
        TurnUnavailable::Error
    })?;
    if !ticket.open(project_id, &snapshot.id) {
        store.remove_snapshot(&snapshot.id);
        return Err(TurnUnavailable::Timeout);
    }
    if crate::pdf_review::enabled() {
        let newest = snapshot
            .before
            .values()
            .filter(|entry| !entry.build)
            .try_fold(i64::MIN, |newest, entry| {
                entry.mtime.map(|mtime| newest.max(mtime))
            });
        crate::pdf_review::pin_turn(project_id, &store.review_dir(&snapshot.id), newest);
    }
    store.trim_reviews(limits.store_bytes, &snapshot.id);
    Ok(snapshot.id)
}

pub(crate) fn review_dir(
    project_id: &str,
    snapshot_id: &str,
) -> Result<std::path::PathBuf, String> {
    if !valid_snapshot_id(snapshot_id) {
        return Err(EXPIRED.into());
    }
    Ok(store::store_dir(project_id)?
        .join(store::REVIEWS)
        .join(snapshot_id))
}

pub(crate) fn live_review_dir(
    project_id: &str,
    snapshot_id: &str,
) -> Result<std::path::PathBuf, String> {
    let dir = review_dir(project_id, snapshot_id)?;
    if !store::snapshot_file(project_id, snapshot_id)?.is_file() {
        return Err(EXPIRED.into());
    }
    Ok(dir)
}

pub(crate) fn before_overrides(
    project_id: &str,
    snapshot_id: &str,
) -> Result<BTreeMap<String, crate::pdf_review::Override>, String> {
    use crate::pdf_review::Override;
    if !valid_snapshot_id(snapshot_id) {
        return Err(EXPIRED.into());
    }
    let root = crate::paths::project_dir(project_id)?;
    let store = lock_store(project_id)?.ok_or(EXPIRED)?;
    let record = finished_record(&store, snapshot_id).ok_or(EXPIRED)?;
    let before_bytes = |change: &StoredChange| {
        let side = change.before.as_ref()?;
        store.read_blob(side.sha256.as_deref()?, side.size)
    };
    let mut overrides = BTreeMap::new();
    for change in &record.changes {
        if change.build {
            continue;
        }
        let value = match change.change {
            TurnChangeKind::Added => Some(Override::Remove),
            TurnChangeKind::Deleted => before_bytes(change).map(Override::Bytes),
            TurnChangeKind::Modified => match turn_texts(&store, change) {
                Some(texts) => Some(Override::Text(
                    match current_file(&root, change).map(|(_, text)| text) {
                        Some(current) => {
                            let split = changes::split(&change.path, &texts.before, &texts.after);
                            let every: Vec<usize> = (0..split.units.len()).collect();
                            changes::rewrite(
                                &texts.before,
                                &texts.after,
                                &split.units,
                                &current,
                                &every,
                                UnitState::Undone,
                            )
                            .text
                        }
                        None => texts.before,
                    },
                )),
                None => before_bytes(change).map(Override::Bytes),
            },
        };
        if let Some(value) = value {
            overrides.insert(change.path.clone(), value);
        }
    }
    Ok(overrides)
}

fn keep_file(
    store: &Store,
    path: &Path,
    limit: u64,
    budget: &mut Budget,
) -> Result<(String, Vec<u8>), TurnSkipReason> {
    let bytes = read_limited(path, limit)?;
    let sha = store::sha256_hex(&bytes);
    match store.put_blob(&sha, &bytes, budget) {
        Ok(true) => Ok((sha, bytes)),
        Ok(false) => Err(TurnSkipReason::StoreFull),
        Err(error) => {
            log(format!("Could not keep a file for Undo: {error}"));
            Err(TurnSkipReason::StoreFull)
        }
    }
}

fn save_partial_index(store: &Store, index: &mut Index, cached: BTreeMap<String, IndexEntry>) {
    for (path, entry) in cached {
        index.files.entry(path).or_insert(entry);
    }
    let _ = store.save_index(index);
}

pub(crate) fn finish(
    project_id: &str,
    snapshot_id: &str,
    tool_paths: Option<&[String]>,
) -> TurnChanges {
    finish_with(project_id, snapshot_id, tool_paths, &Limits::DEFAULT)
}

pub(crate) fn finish_with(
    project_id: &str,
    snapshot_id: &str,
    tool_paths: Option<&[String]>,
    limits: &Limits,
) -> TurnChanges {
    let unavailable = |code| TurnChanges {
        snapshot_id: Some(snapshot_id.to_owned()),
        unavailable: Some(code),
        ..TurnChanges::default()
    };
    match compare_turn(project_id, snapshot_id, tool_paths, limits) {
        Ok(changes) => changes,
        Err(code) => {
            close_turn(project_id, snapshot_id);
            unavailable(code)
        }
    }
}

fn compare_turn(
    project_id: &str,
    snapshot_id: &str,
    tool_paths: Option<&[String]>,
    limits: &Limits,
) -> Result<TurnChanges, TurnUnavailable> {
    if !valid_snapshot_id(snapshot_id) {
        return Err(TurnUnavailable::Error);
    }
    let deadline = Instant::now() + limits.budget;
    let location = crate::project_location::locate(project_id).map_err(|error| {
        log(format!(
            "Could not find a project for Undo: {}",
            String::from(error)
        ));
        TurnUnavailable::Error
    })?;
    let working = agent_writes::working(project_id);
    let _worktree = worktree_shared(project_id, deadline)?;
    let (app_writes, overlapped) = close_turn(project_id, snapshot_id).unwrap_or_default();
    let store = lock_store_for_turn(project_id, deadline, false)?.ok_or(TurnUnavailable::Error)?;
    let mut snapshot = store
        .load_snapshot(snapshot_id)
        .ok_or(TurnUnavailable::Error)?;
    if let Some(record) = &snapshot.finish {
        return Ok(payload(snapshot_id, record));
    }
    let tool_paths: BTreeSet<String> = tool_paths
        .unwrap_or_default()
        .iter()
        .map(|path| normalize_relative(path))
        .collect();
    let also_edited: BTreeSet<String> = app_writes.difference(&tool_paths).cloned().collect();
    let result = Comparison {
        store: &store,
        root: &location.root,
        snapshot: &snapshot,
        limits,
        deadline,
        finished_ns: now_ns(),
    }
    .run(&location, &also_edited, overlapped);
    let (record, index) = match result {
        Ok(done) => done,
        Err(code) => {
            working.settle();
            snapshot.before.clear();
            snapshot.folders.clear();
            snapshot.finish = Some(FinishRecord {
                unavailable: Some(code),
                ..FinishRecord::default()
            });
            let _ = store.save_snapshot(&snapshot);
            return Err(code);
        }
    };
    if let Err(error) = store.save_index(&index) {
        log(format!("Could not save the Undo file index: {error}"));
    }
    for change in record.changes.iter().filter(|change| !change.build) {
        if let Some(hash) = change
            .after
            .as_ref()
            .and_then(|side| side.sha256.as_deref())
        {
            agent_writes::turn_changed(project_id, &change.path, hash);
        }
    }
    let changes = payload(snapshot_id, &record);
    snapshot.before.clear();
    snapshot.folders.clear();
    snapshot.finish = Some(record);
    store.save_snapshot(&snapshot).map_err(|error| {
        log(format!("Could not save a turn for Undo: {error}"));
        TurnUnavailable::Error
    })?;
    Ok(changes)
}

struct Comparison<'a> {
    store: &'a Store,
    root: &'a Path,
    snapshot: &'a Snapshot,
    limits: &'a Limits,
    deadline: Instant,
    finished_ns: i64,
}

struct Found {
    change: StoredChange,
    before_bytes: Option<Vec<u8>>,
    after_bytes: Option<Vec<u8>>,
}

impl Comparison<'_> {
    fn run(
        &self,
        location: &crate::project_location::ProjectLocation,
        also_edited: &BTreeSet<String>,
        overlapped: bool,
    ) -> Result<(FinishRecord, Index), TurnUnavailable> {
        let before = &self.snapshot.before;
        let manifest_left_out = match self.snapshot.manifest_managed {
            Some(true) => true,
            Some(false) => {
                !before.keys().any(|path| is_manifest_name(path)) && manifest_is_managed(location)
            }
            None => manifest_is_managed(location),
        };
        let managed = |name: &str| manifest_left_out && is_manifest_name(name);
        let tree = walk::walk(self.root, &managed, self.limits.max_files, self.deadline)?.tree;
        let unreadable_before: BTreeSet<&str> = before
            .iter()
            .filter(|(_, entry)| entry.skip == Some(TurnSkipReason::Unreadable))
            .map(|(path, _)| path.as_str())
            .collect();
        let unreadable_after: BTreeSet<&str> = tree
            .iter()
            .filter(|(_, entry)| matches!(entry, Entry::Unreadable))
            .map(|(path, _)| path.as_str())
            .collect();
        let has_file = |path: &str| {
            before.get(path).is_some_and(|entry| entry.skip.is_none())
                || matches!(tree.get(path), Some(Entry::File(_)))
        };
        let paths: BTreeSet<&String> = before.keys().chain(tree.keys()).collect();
        let mut index = Index::default();
        let mut budget = Budget::lazy(self.limits.store_bytes);
        let mut found = Vec::new();
        let mut skipped = Vec::new();
        let mut skip = |path: &str, reason| {
            skipped.push(TurnSkipped {
                path: path.to_owned(),
                reason,
            })
        };
        for path in paths {
            if Instant::now() >= self.deadline {
                return Err(TurnUnavailable::Timeout);
            }
            let old = before.get(path.as_str());
            let new = tree.get(path.as_str());
            if old.is_some()
                && new.is_none()
                && ancestors(path).any(|folder| unreadable_after.contains(folder))
            {
                skip(path, TurnSkipReason::Unreadable);
                continue;
            }
            let build = match old {
                Some(entry) => entry.build,
                None => {
                    matches!(new, Some(Entry::File(_)))
                        && crate::build_hygiene::is_build_artifact(path, has_file)
                }
            };
            if build {
                if let Some(change) = build_change(path, old, new) {
                    found.push(Found {
                        change,
                        before_bytes: None,
                        after_bytes: None,
                    });
                }
                continue;
            }
            match self.compare(path, old, new, &unreadable_before, &mut index, &mut budget) {
                Ok(Some(change)) => found.push(change),
                Ok(None) => {}
                Err(reason) => skip(path, reason),
            }
        }
        let mut changes: Vec<StoredChange> = found
            .into_iter()
            .map(|found| {
                let mut change = found.change;
                if let (Some(old), Some(new)) = (&found.before_bytes, &found.after_bytes) {
                    if let Some((added, removed)) = lines::line_counts(old, new) {
                        change.added = Some(added);
                        change.removed = Some(removed);
                    }
                }
                change.also_edited_here = also_edited.contains(&change.path);
                change
            })
            .collect();
        changes.sort_by(|left, right| (left.build, &left.path).cmp(&(right.build, &right.path)));
        for (position, change) in changes.iter_mut().enumerate() {
            change.index = u32::try_from(position).unwrap_or(u32::MAX);
        }
        let before_dirs: BTreeSet<&str> = (self.snapshot.folders.iter().map(String::as_str))
            .chain(before.keys().flat_map(|path| ancestors(path)))
            .collect();
        let created_dirs = changes
            .iter()
            .filter(|change| change.change == TurnChangeKind::Added && !change.build)
            .flat_map(|change| ancestors(&change.path))
            .filter(|folder| !before_dirs.contains(folder))
            .map(str::to_owned)
            .collect();
        skipped.truncate(MAX_PAYLOAD_SKIPPED);
        let shown = shown_count(&changes, &skipped, self.limits);
        Ok((
            FinishRecord {
                changes,
                skipped,
                overlapped,
                shown,
                created_dirs,
                unavailable: None,
            },
            index,
        ))
    }

    fn compare(
        &self,
        path: &str,
        old: Option<&BeforeEntry>,
        new: Option<&Entry>,
        unreadable_before: &BTreeSet<&str>,
        index: &mut Index,
        budget: &mut Budget,
    ) -> Result<Option<Found>, TurnSkipReason> {
        let kept = old.and_then(|entry| entry.sha256.as_deref().map(|sha| (entry, sha)));
        match (old, kept, new) {
            (None, _, None) => Ok(None),
            (Some(entry), None, new) => {
                if skipped_unchanged(entry, new) {
                    Ok(None)
                } else {
                    Err(new
                        .and_then(|new| self.after_skip_reason(new))
                        .or(entry.skip)
                        .unwrap_or(TurnSkipReason::Unreadable))
                }
            }
            (Some(entry), Some((_, sha)), None) => Ok(Some(Found {
                before_bytes: self.counted_blob(sha, entry.size),
                after_bytes: Some(Vec::new()),
                change: stored_change(
                    path,
                    TurnChangeKind::Deleted,
                    Some(kept_side(entry, sha)),
                    None,
                ),
            })),
            (Some(_), Some(_), Some(Entry::Symlink)) => Err(TurnSkipReason::Symlink),
            (Some(_), Some(_), Some(Entry::Unreadable)) => Err(TurnSkipReason::Unreadable),
            (Some(entry), Some((_, sha)), Some(Entry::File(stat))) => {
                self.compare_kept(path, entry, sha, stat, index, budget)
            }
            (None, _, Some(Entry::Symlink)) => Err(TurnSkipReason::Symlink),
            (None, _, Some(Entry::Unreadable)) => Err(TurnSkipReason::Unreadable),
            (None, _, Some(Entry::File(stat))) => self
                .compare_added(path, stat, unreadable_before, index, budget)
                .map(Some),
        }
    }

    fn compare_kept(
        &self,
        path: &str,
        entry: &BeforeEntry,
        sha: &str,
        stat: &FileStat,
        index: &mut Index,
        budget: &mut Budget,
    ) -> Result<Option<Found>, TurnSkipReason> {
        let trusted_after = self.finished_ns.saturating_sub(RACY_NS);
        let trusted_before = self.snapshot.started_ns.saturating_sub(RACY_NS);
        let untouched = same_stat(entry.size, entry.mtime, stat)
            && entry.mtime.is_some_and(|mtime| mtime < trusted_before);
        if untouched {
            remember(index, path, stat, sha, trusted_after);
            return Ok(None);
        }
        if stat.placeholder {
            if !same_stat(entry.size, entry.mtime, stat) {
                return Err(TurnSkipReason::CloudPlaceholder);
            }
            return Ok(None);
        }
        let bytes = self.read(path, stat)?;
        let after_sha = store::sha256_hex(&bytes);
        if after_sha == sha {
            remember(index, path, stat, sha, trusted_after);
            return Ok(None);
        }
        self.keep(&after_sha, &bytes, budget)?;
        remember(index, path, stat, &after_sha, trusted_after);
        Ok(Some(Found {
            before_bytes: self.counted_blob(sha, entry.size),
            change: stored_change(
                path,
                TurnChangeKind::Modified,
                Some(kept_side(entry, sha)),
                Some(Side {
                    size: bytes.len() as u64,
                    mtime: stat.mtime,
                    sha256: Some(after_sha),
                }),
            ),
            after_bytes: Some(bytes),
        }))
    }

    fn compare_added(
        &self,
        path: &str,
        stat: &FileStat,
        unreadable_before: &BTreeSet<&str>,
        index: &mut Index,
        budget: &mut Budget,
    ) -> Result<Found, TurnSkipReason> {
        if ancestors(path).any(|folder| unreadable_before.contains(folder)) {
            return Err(TurnSkipReason::Unreadable);
        }
        if stat.placeholder {
            return Err(TurnSkipReason::CloudPlaceholder);
        }
        let bytes = self.read(path, stat)?;
        let after_sha = store::sha256_hex(&bytes);
        self.keep(&after_sha, &bytes, budget)?;
        let trusted_after = self.finished_ns.saturating_sub(RACY_NS);
        remember(index, path, stat, &after_sha, trusted_after);
        Ok(Found {
            change: stored_change(
                path,
                TurnChangeKind::Added,
                None,
                Some(Side {
                    size: bytes.len() as u64,
                    mtime: stat.mtime,
                    sha256: Some(after_sha),
                }),
            ),
            before_bytes: Some(Vec::new()),
            after_bytes: Some(bytes),
        })
    }

    fn read(&self, path: &str, stat: &FileStat) -> Result<Vec<u8>, TurnSkipReason> {
        if stat.size > self.limits.max_file_bytes {
            return Err(TurnSkipReason::TooLarge);
        }
        read_limited(&self.root.join(path), self.limits.max_file_bytes)
    }

    fn keep(&self, sha: &str, bytes: &[u8], budget: &mut Budget) -> Result<(), TurnSkipReason> {
        match self.store.put_blob(sha, bytes, budget) {
            Ok(true) => Ok(()),
            Ok(false) => Err(TurnSkipReason::StoreFull),
            Err(error) => {
                log(format!("Could not keep a file for Undo: {error}"));
                Err(TurnSkipReason::StoreFull)
            }
        }
    }

    fn counted_blob(&self, sha: &str, size: u64) -> Option<Vec<u8>> {
        (size <= lines::MAX_COUNTED_BYTES)
            .then(|| self.store.read_blob(sha, size))
            .flatten()
    }

    fn after_skip_reason(&self, entry: &Entry) -> Option<TurnSkipReason> {
        match entry {
            Entry::Symlink => Some(TurnSkipReason::Symlink),
            Entry::Unreadable => Some(TurnSkipReason::Unreadable),
            Entry::File(stat) if stat.placeholder => Some(TurnSkipReason::CloudPlaceholder),
            Entry::File(stat) if stat.size > self.limits.max_file_bytes => {
                Some(TurnSkipReason::TooLarge)
            }
            Entry::File(_) => None,
        }
    }
}

fn remember(index: &mut Index, path: &str, stat: &FileStat, sha: &str, trusted_before: i64) {
    if let Some(mtime) = stat.mtime.filter(|mtime| *mtime < trusted_before) {
        index.files.insert(
            path.to_owned(),
            IndexEntry {
                size: stat.size,
                mtime,
                sha256: sha.to_owned(),
            },
        );
    }
}

fn kept_side(entry: &BeforeEntry, sha: &str) -> Side {
    Side {
        size: entry.size,
        mtime: entry.mtime,
        sha256: Some(sha.to_owned()),
    }
}

fn stored_change(
    path: &str,
    change: TurnChangeKind,
    before: Option<Side>,
    after: Option<Side>,
) -> StoredChange {
    StoredChange {
        index: 0,
        path: path.to_owned(),
        change,
        before,
        after,
        added: None,
        removed: None,
        also_edited_here: false,
        build: false,
    }
}

fn build_change(
    path: &str,
    old: Option<&BeforeEntry>,
    new: Option<&Entry>,
) -> Option<StoredChange> {
    let before = old.filter(|entry| entry.build).map(|entry| Side {
        size: entry.size,
        mtime: entry.mtime,
        sha256: None,
    });
    let after = match new {
        Some(Entry::File(stat)) => Some(Side {
            size: stat.size,
            mtime: stat.mtime,
            sha256: None,
        }),
        _ => None,
    };
    let kind = match (&before, &after) {
        (None, None) => return None,
        (Some(old), Some(new))
            if old.size == new.size && old.mtime.is_some() && old.mtime == new.mtime =>
        {
            return None
        }
        (Some(_), Some(_)) => TurnChangeKind::Modified,
        (None, Some(_)) => TurnChangeKind::Added,
        (Some(_), None) => TurnChangeKind::Deleted,
    };
    Some(StoredChange {
        build: true,
        ..stored_change(path, kind, before, after)
    })
}

fn skipped_unchanged(entry: &BeforeEntry, new: Option<&Entry>) -> bool {
    match (entry.skip, new) {
        (Some(TurnSkipReason::Symlink), Some(Entry::Symlink)) => true,
        (Some(TurnSkipReason::Unreadable), Some(Entry::Unreadable)) => true,
        (_, Some(Entry::File(stat))) => same_stat(entry.size, entry.mtime, stat),
        _ => false,
    }
}

fn to_turn_change(change: &StoredChange) -> TurnChange {
    TurnChange {
        index: change.index,
        path: change.path.clone(),
        change: change.change,
        before_size: change.before.as_ref().map(|side| side.size),
        after_size: change.after.as_ref().map(|side| side.size),
        added: change.added,
        removed: change.removed,
        also_edited_here: change.also_edited_here,
        build: change.build,
    }
}

fn json_len<T: Serialize>(value: &T) -> usize {
    serde_json::to_vec(value).map_or(256, |bytes| bytes.len() + 1)
}

fn shown_count(changes: &[StoredChange], skipped: &[TurnSkipped], limits: &Limits) -> u32 {
    let mut used = 256 + skipped.iter().map(json_len).sum::<usize>();
    let mut shown = 0_u32;
    for change in changes.iter().take(limits.max_payload_files) {
        used += json_len(&to_turn_change(change));
        if used > limits.max_payload_bytes {
            break;
        }
        shown += 1;
    }
    shown
}

fn payload(snapshot_id: &str, record: &FinishRecord) -> TurnChanges {
    let shown = (record.shown as usize).min(record.changes.len());
    TurnChanges {
        snapshot_id: Some(snapshot_id.to_owned()),
        files: record.changes[..shown].iter().map(to_turn_change).collect(),
        more_files: u32::try_from(record.changes.len() - shown).unwrap_or(u32::MAX),
        skipped: record.skipped.clone(),
        overlapped: record.overlapped,
        unavailable: record.unavailable,
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Disk {
    Absent,
    File { size: u64, mtime: Option<i64> },
    OtherName,
    Other,
}

fn disk_at(target: &Path, relative: &str) -> Disk {
    let metadata = match std::fs::symlink_metadata(target) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Disk::Absent,
        Err(_) => return Disk::Other,
    };
    if metadata.file_type().is_symlink() {
        Disk::Other
    } else if spelled_in_other_case(target, relative) {
        Disk::OtherName
    } else if metadata.is_file() {
        Disk::File {
            size: metadata.len(),
            mtime: walk::mtime_ns(&metadata),
        }
    } else {
        Disk::Other
    }
}

fn spelled_in_other_case(target: &Path, relative: &str) -> bool {
    let Ok(real) = std::fs::canonicalize(target) else {
        return false;
    };
    let found: Vec<_> = real.components().collect();
    let wanted: Vec<&str> = relative.split('/').collect();
    let Some(first) = found.len().checked_sub(wanted.len()) else {
        return false;
    };
    let mut other_case = false;
    for (found, wanted) in found[first..].iter().zip(&wanted) {
        let Some(found) = found.as_os_str().to_str() else {
            return false;
        };
        if found == *wanted {
            continue;
        }
        if found.to_lowercase() != wanted.to_lowercase() {
            return false;
        }
        other_case = true;
    }
    other_case
}

fn holds(disk: &Disk, target: &Path, relative: &str, side: Option<&Side>, index: &Index) -> bool {
    let Some(side) = side else {
        return matches!(disk, Disk::Absent | Disk::OtherName);
    };
    let Disk::File { size, mtime } = *disk else {
        return false;
    };
    if size != side.size {
        return false;
    }
    match &side.sha256 {
        Some(sha) => {
            if index.lookup(relative, size, mtime) == Some(sha.as_str()) {
                return true;
            }
            std::fs::read(target).is_ok_and(|bytes| store::sha256_hex(&bytes) == *sha)
        }
        None => side.mtime.is_some() && side.mtime == mtime,
    }
}

fn file_state(root: &Path, change: &StoredChange, index: &Index) -> TurnFileState {
    let Ok(target) = crate::sandbox::resolve_within(root, &change.path) else {
        return TurnFileState::Edited;
    };
    let disk = disk_at(&target, &change.path);
    if holds(&disk, &target, &change.path, change.after.as_ref(), index) {
        TurnFileState::Applied
    } else if !change.build && holds(&disk, &target, &change.path, change.before.as_ref(), index) {
        TurnFileState::Undone
    } else {
        TurnFileState::Edited
    }
}

fn finished_record(store: &Store, snapshot_id: &str) -> Option<FinishRecord> {
    store
        .load_snapshot(snapshot_id)?
        .finish
        .filter(|record| record.unavailable.is_none())
}

pub(crate) fn status(project_id: &str, snapshot_id: &str) -> Result<TurnStatus, String> {
    let expired = TurnStatus {
        expired: true,
        files: Vec::new(),
    };
    if !valid_snapshot_id(snapshot_id) {
        return Ok(expired);
    }
    let (record, index) = {
        let Some(store) = lock_store(project_id)? else {
            return Ok(expired);
        };
        let Some(snapshot) = store.load_snapshot(snapshot_id) else {
            return Ok(expired);
        };
        let Some(record) = snapshot
            .finish
            .filter(|record| record.unavailable.is_none())
        else {
            return Ok(TurnStatus::default());
        };
        (record, store.load_index())
    };
    let root = crate::paths::project_dir(project_id)?;
    let shown = &record.changes[..(record.shown as usize).min(record.changes.len())];
    let mut files: Vec<TurnFileStatus> = shown
        .iter()
        .map(|change| TurnFileStatus {
            index: change.index,
            state: file_state(&root, change, &index),
            accepted: false,
        })
        .collect();
    let unsure: Vec<usize> = (0..files.len())
        .filter(|position| files[*position].state == TurnFileState::Edited)
        .collect();
    if !unsure.is_empty() {
        let texts: Vec<(usize, TurnTexts)> = match lock_store(project_id)? {
            Some(store) => unsure
                .into_iter()
                .filter_map(|position| {
                    turn_texts(&store, &shown[position]).map(|texts| (position, texts))
                })
                .collect(),
            None => Vec::new(),
        };
        for (position, texts) in texts {
            if partly_undone(&root, &shown[position], &texts) {
                files[position].state = TurnFileState::Partial;
            }
        }
    }
    Ok(TurnStatus {
        expired: false,
        files,
    })
}

struct TurnTexts {
    before: String,
    after: String,
}

fn whole_file_decision(index: u32) -> String {
    format!("file:{index}")
}

fn accepted_ids(decisions: crate::pdf_review::ReviewDecisions) -> BTreeSet<String> {
    decisions
        .decisions
        .into_iter()
        .filter(|(_, entry)| entry.decision == crate::pdf_review::ReviewDecision::Accept)
        .map(|(id, _)| id)
        .collect()
}

fn file_accepted(
    change: &StoredChange,
    texts: Option<&TurnTexts>,
    accepted: &BTreeSet<String>,
) -> bool {
    if change.build {
        return false;
    }
    if accepted.contains(&whole_file_decision(change.index)) {
        return true;
    }
    texts.is_some_and(|texts| {
        let units = changes::split(&change.path, &texts.before, &texts.after).units;
        !units.is_empty() && units.iter().all(|unit| accepted.contains(&unit.id))
    })
}

const ACCEPTED_FILES_KEPT: usize = 16;

struct AcceptedFiles {
    project_id: String,
    snapshot_id: String,
    accepted: BTreeSet<String>,
    files: BTreeSet<u32>,
}

static ACCEPTED_FILES: Mutex<Vec<AcceptedFiles>> = Mutex::new(Vec::new());

fn accepted_files(
    project_id: &str,
    snapshot_id: &str,
    accepted: &BTreeSet<String>,
) -> BTreeSet<u32> {
    if accepted.is_empty() {
        return BTreeSet::new();
    }
    let same =
        |entry: &AcceptedFiles| entry.project_id == project_id && entry.snapshot_id == snapshot_id;
    if let Some(entry) = ACCEPTED_FILES
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .iter()
        .find(|entry| same(entry) && entry.accepted == *accepted)
    {
        return entry.files.clone();
    }
    let Some(files) = read_accepted_files(project_id, snapshot_id, accepted) else {
        return BTreeSet::new();
    };
    let mut kept = ACCEPTED_FILES
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    kept.retain(|entry| !same(entry));
    if kept.len() >= ACCEPTED_FILES_KEPT {
        kept.remove(0);
    }
    kept.push(AcceptedFiles {
        project_id: project_id.to_owned(),
        snapshot_id: snapshot_id.to_owned(),
        accepted: accepted.clone(),
        files: files.clone(),
    });
    files
}

fn read_accepted_files(
    project_id: &str,
    snapshot_id: &str,
    accepted: &BTreeSet<String>,
) -> Option<BTreeSet<u32>> {
    let read: Vec<(StoredChange, Option<TurnTexts>)> = {
        let store = lock_store(project_id).ok()??;
        let record = finished_record(&store, snapshot_id)?;
        let shown = (record.shown as usize).min(record.changes.len());
        record
            .changes
            .into_iter()
            .take(shown)
            .filter(|change| !change.build)
            .map(|change| {
                let texts = if accepted.contains(&whole_file_decision(change.index)) {
                    None
                } else {
                    turn_texts(&store, &change)
                };
                (change, texts)
            })
            .collect()
    };
    Some(
        read.iter()
            .filter(|(change, texts)| file_accepted(change, texts.as_ref(), accepted))
            .map(|(change, _)| change.index)
            .collect(),
    )
}

fn turn_texts(store: &Store, change: &StoredChange) -> Option<TurnTexts> {
    if change.build || change.change != TurnChangeKind::Modified {
        return None;
    }
    let read = |side: &Option<Side>| -> Option<String> {
        let side = side.as_ref().filter(|side| side.size <= MAX_UNIT_BYTES)?;
        let bytes = store.read_blob(side.sha256.as_deref()?, side.size)?;
        preview_text(Some(bytes)).ok().flatten()
    };
    Some(TurnTexts {
        before: read(&change.before)?,
        after: read(&change.after)?,
    })
}

fn current_file(root: &Path, change: &StoredChange) -> Option<(std::path::PathBuf, String)> {
    let target = crate::sandbox::resolve_within(root, &change.path).ok()?;
    if !matches!(disk_at(&target, &change.path), Disk::File { .. }) {
        return None;
    }
    let bytes = read_limited(&target, MAX_UNIT_BYTES).ok()?;
    let text = preview_text(Some(bytes)).ok().flatten()?;
    Some((target, text))
}

fn partly_undone(root: &Path, change: &StoredChange, texts: &TurnTexts) -> bool {
    current_file(root, change).is_some_and(|(_, current)| {
        changes::partly_undone(&change.path, &texts.before, &texts.after, &current)
    })
}

fn preview_text(bytes: Option<Vec<u8>>) -> Result<Option<String>, ()> {
    match bytes {
        None => Ok(None),
        Some(bytes) => match String::from_utf8(bytes) {
            Ok(text) if !text.contains('\0') => Ok(Some(text)),
            _ => Err(()),
        },
    }
}

pub(crate) fn preview(
    project_id: &str,
    snapshot_id: &str,
    index: u32,
) -> Result<TurnFilePreview, String> {
    if !valid_snapshot_id(snapshot_id) {
        return Err(EXPIRED.into());
    }
    let read = |store: &Store, side: &Option<Side>| -> Result<Option<Vec<u8>>, String> {
        match side {
            None => Ok(None),
            Some(side) => {
                let sha = side.sha256.as_deref().ok_or(EXPIRED)?;
                store
                    .read_blob(sha, side.size)
                    .map(Some)
                    .ok_or_else(|| EXPIRED.to_owned())
            }
        }
    };
    let (change, before, after, index) = {
        let store = lock_store(project_id)?.ok_or(EXPIRED)?;
        let record = finished_record(&store, snapshot_id).ok_or(EXPIRED)?;
        let change = record
            .changes
            .into_iter()
            .nth(index as usize)
            .ok_or(NOT_IN_TURN)?;
        let (before, after) = if change.build {
            (None, None)
        } else {
            (read(&store, &change.before)?, read(&store, &change.after)?)
        };
        (change, before, after, store.load_index())
    };
    let root = crate::paths::project_dir(project_id)?;
    let state = file_state(&root, &change, &index);
    let mut preview = TurnFilePreview {
        index: change.index,
        path: change.path.clone(),
        change: change.change,
        before: None,
        after: None,
        binary: false,
        too_large: false,
        state,
        units: Vec::new(),
    };
    if change.build {
        preview.binary = true;
        return Ok(preview);
    }
    match (preview_text(before), preview_text(after)) {
        (Ok(before), Ok(after)) => {
            let too_long = |text: &Option<String>| {
                text.as_ref().is_some_and(|text| {
                    text.len() > PREVIEW_CHARS && text.chars().count() > PREVIEW_CHARS
                })
            };
            if too_long(&before) || too_long(&after) {
                preview.too_large = true;
            } else {
                preview.before = before;
                preview.after = after;
            }
        }
        _ => preview.binary = true,
    }
    if let (TurnChangeKind::Modified, Some(before), Some(after)) =
        (change.change, &preview.before, &preview.after)
    {
        let current = current_file(&root, &change).map(|(_, text)| text);
        let changes::ReviewUnits { units, mixed } =
            changes::review_units(&change.path, before, after, current.as_deref());
        preview.units = units;
        if mixed && preview.state == TurnFileState::Edited {
            preview.state = TurnFileState::Partial;
        }
    }
    Ok(preview)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Direction {
    Undo,
    Redo,
}

struct Applied {
    reverted: Vec<u32>,
    skipped: Vec<TurnRevertSkipped>,
    changed: bool,
}

fn expired_for(indices: Option<&[u32]>) -> Applied {
    Applied {
        reverted: Vec::new(),
        skipped: indices
            .unwrap_or_default()
            .iter()
            .map(|index| TurnRevertSkipped {
                index: *index,
                reason: TurnRevertSkipReason::Expired,
            })
            .collect(),
        changed: false,
    }
}

pub(crate) async fn apply_turn<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &crate::state::AppState,
    project_id: String,
    snapshot_id: String,
    indices: Option<Vec<u32>>,
    expected_generation: u64,
    direction: Direction,
) -> Result<TurnRevertResult, String> {
    let operation_project = project_id.clone();
    let mutation = crate::project::mutate_project_worktree(
        state,
        project_id.clone(),
        Some(expected_generation),
        move |root| {
            let applied = apply_changes(
                &operation_project,
                root,
                &snapshot_id,
                indices.as_deref(),
                direction,
            )?;
            let changed = applied.changed;
            Ok((applied, changed))
        },
    )
    .await?;
    let applied = mutation.value?;
    let reason = match direction {
        Direction::Undo => "agent-turn-revert",
        Direction::Redo => "agent-turn-redo",
    };
    let project_state = crate::project::publish_project_state_changed(
        app,
        state,
        &project_id,
        mutation.project,
        reason,
        !applied.reverted.is_empty(),
        Some(mutation.generation),
    )?;
    Ok(TurnRevertResult {
        reverted: applied.reverted,
        skipped: applied.skipped,
        project_state,
    })
}

fn apply_changes(
    project_id: &str,
    root: &Path,
    snapshot_id: &str,
    indices: Option<&[u32]>,
    direction: Direction,
) -> Result<Applied, String> {
    if !valid_snapshot_id(snapshot_id) {
        return Ok(expired_for(indices));
    }
    let Some(store) = lock_store(project_id)? else {
        return Ok(expired_for(indices));
    };
    let Some(record) = finished_record(&store, snapshot_id) else {
        return Ok(expired_for(indices));
    };
    let mut applied = Applied {
        reverted: Vec::new(),
        skipped: Vec::new(),
        changed: false,
    };
    let mut targets: Vec<&StoredChange> = Vec::new();
    match indices {
        None => targets.extend(
            record
                .changes
                .iter()
                .filter(|change| !change.build && !change.also_edited_here),
        ),
        Some(indices) => {
            let mut seen = BTreeSet::new();
            for index in indices.iter().filter(|index| seen.insert(**index)) {
                match record.changes.get(*index as usize) {
                    Some(change) if !change.build => targets.push(change),
                    _ => applied.skipped.push(TurnRevertSkipped {
                        index: *index,
                        reason: TurnRevertSkipReason::Expired,
                    }),
                }
            }
        }
    }
    let removes_file = |change: &StoredChange| match direction {
        Direction::Undo => change.change == TurnChangeKind::Added,
        Direction::Redo => change.change == TurnChangeKind::Deleted,
    };
    let creates_file = |change: &StoredChange| match direction {
        Direction::Undo => change.change == TurnChangeKind::Deleted,
        Direction::Redo => change.change == TurnChangeKind::Added,
    };
    targets.sort_by_key(|change| {
        (
            !removes_file(change),
            creates_file(change),
            change.path.clone(),
        )
    });
    let index = store.load_index();
    for change in targets {
        let (from, to) = match direction {
            Direction::Undo => (change.after.as_ref(), change.before.as_ref()),
            Direction::Redo => (change.before.as_ref(), change.after.as_ref()),
        };
        let skip = |reason| TurnRevertSkipped {
            index: change.index,
            reason,
        };
        let Ok(target) = crate::sandbox::resolve_within(root, &change.path) else {
            applied.skipped.push(skip(TurnRevertSkipReason::Edited));
            continue;
        };
        let disk = disk_at(&target, &change.path);
        if holds(&disk, &target, &change.path, to, &index) {
            applied.reverted.push(change.index);
            continue;
        }
        let movable = disk != Disk::OtherName
            && (holds(&disk, &target, &change.path, from, &index)
                || turn_texts(&store, change)
                    .is_some_and(|texts| partly_undone(root, change, &texts)));
        if !movable {
            applied.skipped.push(skip(TurnRevertSkipReason::Edited));
            continue;
        }
        let outcome = match to {
            None => remove_file(&target).map(|()| {
                if direction == Direction::Undo {
                    prune_created_dirs(root, &change.path, &record.created_dirs);
                }
            }),
            Some(side) => {
                let Some(bytes) = side
                    .sha256
                    .as_deref()
                    .and_then(|sha| store.read_blob(sha, side.size))
                else {
                    applied.skipped.push(skip(TurnRevertSkipReason::Expired));
                    continue;
                };
                write_file(project_id, &target, &change.path, &bytes, direction)
            }
        };
        match outcome {
            Ok(()) => {
                applied.changed = true;
                applied.reverted.push(change.index);
            }
            Err(error) => {
                log(format!("Could not undo a file change: {error}"));
                applied
                    .skipped
                    .push(skip(TurnRevertSkipReason::WriteFailed));
            }
        }
    }
    applied.reverted.sort_unstable();
    applied.skipped.sort_by_key(|skipped| skipped.index);
    Ok(applied)
}

struct UnitsApplied {
    done: Vec<String>,
    skipped: Vec<TurnUnitSkipped>,
    changed: bool,
}

fn unit_skipped(id: &str, reason: TurnRevertSkipReason) -> TurnUnitSkipped {
    TurnUnitSkipped {
        id: id.to_owned(),
        reason,
    }
}

pub(crate) struct UnitSelection {
    pub(crate) snapshot_id: String,
    pub(crate) index: u32,
    pub(crate) ids: Vec<String>,
}

pub(crate) async fn apply_turn_units<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &crate::state::AppState,
    project_id: String,
    selection: UnitSelection,
    expected_generation: u64,
    direction: Direction,
) -> Result<TurnUnitsResult, String> {
    let operation_project = project_id.clone();
    let mutation = crate::project::mutate_project_worktree(
        state,
        project_id.clone(),
        Some(expected_generation),
        move |root| {
            let applied = apply_units(&operation_project, root, &selection, direction)?;
            let changed = applied.changed;
            Ok((applied, changed))
        },
    )
    .await?;
    let applied = mutation.value?;
    let reason = match direction {
        Direction::Undo => "agent-turn-revert",
        Direction::Redo => "agent-turn-redo",
    };
    let project_state = crate::project::publish_project_state_changed(
        app,
        state,
        &project_id,
        mutation.project,
        reason,
        applied.changed,
        Some(mutation.generation),
    )?;
    Ok(TurnUnitsResult {
        done: applied.done,
        skipped: applied.skipped,
        project_state,
    })
}

struct UnitTurn {
    path: String,
    texts: TurnTexts,
    target: std::path::PathBuf,
    current: String,
}

fn unit_turn(
    project_id: &str,
    root: &Path,
    snapshot_id: &str,
    index: u32,
) -> Result<Result<UnitTurn, TurnRevertSkipReason>, String> {
    if !valid_snapshot_id(snapshot_id) {
        return Ok(Err(TurnRevertSkipReason::Expired));
    }
    let Some(store) = lock_store(project_id)? else {
        return Ok(Err(TurnRevertSkipReason::Expired));
    };
    let found = finished_record(&store, snapshot_id).and_then(|record| {
        let change = record.changes.into_iter().nth(index as usize)?;
        let texts = turn_texts(&store, &change)?;
        Some((change, texts))
    });
    let Some((change, texts)) = found else {
        return Ok(Err(TurnRevertSkipReason::Expired));
    };
    Ok(match current_file(root, &change) {
        Some((target, current)) => Ok(UnitTurn {
            path: change.path,
            texts,
            target,
            current,
        }),
        None => Err(TurnRevertSkipReason::Edited),
    })
}

fn apply_units(
    project_id: &str,
    root: &Path,
    selection: &UnitSelection,
    direction: Direction,
) -> Result<UnitsApplied, String> {
    let mut wanted: Vec<&str> = Vec::new();
    for id in &selection.ids {
        if !wanted.contains(&id.as_str()) {
            wanted.push(id);
        }
    }
    let turn = match unit_turn(project_id, root, &selection.snapshot_id, selection.index)? {
        Ok(turn) => turn,
        Err(reason) => {
            return Ok(UnitsApplied {
                done: Vec::new(),
                skipped: wanted.iter().map(|id| unit_skipped(id, reason)).collect(),
                changed: false,
            })
        }
    };
    let (before, after) = (&turn.texts.before, &turn.texts.after);
    let split = changes::split(&turn.path, before, after);
    let mut skipped = Vec::new();
    let mut selected = Vec::new();
    for id in wanted {
        match split.units.iter().position(|unit| unit.id == id) {
            Some(position) => selected.push(position),
            None => skipped.push(unit_skipped(id, TurnRevertSkipReason::Expired)),
        }
    }
    let goal = match direction {
        Direction::Undo => UnitState::Undone,
        Direction::Redo => UnitState::Applied,
    };
    let rewritten = changes::rewrite(before, after, &split.units, &turn.current, &selected, goal);
    let units = &split.units;
    let ids = |positions: &[usize], reason: TurnRevertSkipReason| -> Vec<TurnUnitSkipped> {
        positions
            .iter()
            .map(|position| unit_skipped(&units[*position].id, reason))
            .collect()
    };
    skipped.extend(ids(&rewritten.skipped, TurnRevertSkipReason::Edited));
    let changed = rewritten.text != turn.current;
    if changed {
        if let Err(error) = write_file(
            project_id,
            &turn.target,
            &turn.path,
            rewritten.text.as_bytes(),
            direction,
        ) {
            log(format!("Could not undo a change inside a file: {error}"));
            skipped.extend(ids(&rewritten.done, TurnRevertSkipReason::WriteFailed));
            return Ok(UnitsApplied {
                done: Vec::new(),
                skipped,
                changed: false,
            });
        }
    }
    Ok(UnitsApplied {
        done: rewritten
            .done
            .iter()
            .map(|position| units[*position].id.clone())
            .collect(),
        skipped,
        changed,
    })
}

fn write_file(
    project_id: &str,
    target: &Path,
    relative: &str,
    bytes: &[u8],
    direction: Direction,
) -> Result<(), String> {
    let write = match direction {
        Direction::Undo => AssistantWrite::Undo,
        Direction::Redo => AssistantWrite::Change,
    };
    agent_writes::assistant_wrote(project_id, relative, &sha256_hex(bytes), write);
    let _writable = WritableWhileSaving::new(target);
    crate::project::write_project_bytes(project_id, target, relative, bytes).map(|_| ())
}

/// Windows refuses to replace a read-only file; clear the flag while the
/// file is written and put it back afterwards.
struct WritableWhileSaving<'a> {
    #[cfg_attr(not(windows), allow(dead_code))]
    target: &'a Path,
    #[cfg_attr(not(windows), allow(dead_code))]
    restore: bool,
}

impl<'a> WritableWhileSaving<'a> {
    #[cfg(windows)]
    fn new(target: &'a Path) -> Self {
        let restore = std::fs::symlink_metadata(target).is_ok_and(|metadata| {
            let mut permissions = metadata.permissions();
            if !metadata.is_file() || !permissions.readonly() {
                return false;
            }
            // NOSONAR: only the file Undo is restoring, only while it is
            #[allow(clippy::permissions_set_readonly_false)]
            permissions.set_readonly(false); // NOSONAR
            std::fs::set_permissions(target, permissions).is_ok()
        });
        Self { target, restore }
    }

    #[cfg(not(windows))]
    fn new(target: &'a Path) -> Self {
        Self {
            target,
            restore: false,
        }
    }
}

impl Drop for WritableWhileSaving<'_> {
    fn drop(&mut self) {
        #[cfg(windows)]
        if self.restore {
            if let Ok(metadata) = std::fs::metadata(self.target) {
                let mut permissions = metadata.permissions();
                permissions.set_readonly(true);
                let _ = std::fs::set_permissions(self.target, permissions);
            }
        }
    }
}

fn remove_file(target: &Path) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(if cfg!(windows) { 2 } else { 0 });
    let mut delay = Duration::from_millis(20);
    loop {
        match std::fs::remove_file(target) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) if Instant::now() >= deadline => {
                return Err(format!("could not delete a file: {error}"))
            }
            Err(_) => {
                std::thread::sleep(delay);
                delay = (delay * 2).min(Duration::from_millis(250));
            }
        }
    }
}

fn prune_created_dirs(root: &Path, path: &str, created: &BTreeSet<String>) {
    for folder in ancestors(path) {
        if !created.contains(folder) || std::fs::remove_dir(root.join(folder)).is_err() {
            break;
        }
    }
}

pub(crate) fn remove_project(project_id: &str) {
    if let Err(error) = remove_project_store(project_id) {
        log(format!(
            "Could not remove the Undo data of a project: {error}"
        ));
    }
}

fn remove_project_store(project_id: &str) -> Result<(), String> {
    let dir = store::store_dir(project_id)?;
    open_turns().remove(project_id);
    agent_writes::forget(project_id);
    let _guard =
        store::StoreGuard::acquire(project_id, Instant::now() + STORE_WAIT).ok_or(STORE_BUSY)?;
    match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("turn task failed: {error}"))
}

#[tauri::command]
pub async fn agent_turn_begin(
    window: tauri::Window,
    project_id: String,
    label: String,
) -> Result<TurnBegin, String> {
    let ticket = BeginTicket {
        window: Some(window.label().to_owned()),
        ..BeginTicket::default()
    };
    blocking(move || begin_for(&project_id, &label, &ticket)).await
}

#[tauri::command]
pub async fn agent_turn_finish(
    project_id: String,
    snapshot_id: String,
    tool_paths: Option<Vec<String>>,
) -> Result<TurnChanges, String> {
    blocking(move || finish(&project_id, &snapshot_id, tool_paths.as_deref())).await
}

#[tauri::command]
pub async fn agent_turn_status(
    project_id: String,
    snapshot_id: String,
) -> Result<TurnStatus, String> {
    let review = crate::pdf_review::ReviewRef::Turn {
        snapshot_id: snapshot_id.clone(),
    };
    let accepted = crate::pdf_review::pdf_review_decisions(project_id.clone(), review)
        .await
        .map(accepted_ids)
        .unwrap_or_default();
    blocking(move || {
        let mut current = status(&project_id, &snapshot_id)?;
        let files = accepted_files(&project_id, &snapshot_id, &accepted);
        for file in &mut current.files {
            file.accepted = files.contains(&file.index);
        }
        Ok(current)
    })
    .await?
}

#[tauri::command]
pub async fn agent_turn_preview(
    project_id: String,
    snapshot_id: String,
    index: u32,
) -> Result<TurnFilePreview, String> {
    blocking(move || preview(&project_id, &snapshot_id, index)).await?
}

#[tauri::command]
pub async fn agent_turn_revert(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    snapshot_id: String,
    indices: Option<Vec<u32>>,
    expected_generation: u64,
) -> Result<TurnRevertResult, String> {
    apply_turn(
        &app,
        &state,
        project_id,
        snapshot_id,
        indices,
        expected_generation,
        Direction::Undo,
    )
    .await
}

#[tauri::command]
pub async fn agent_turn_revert_units(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    snapshot_id: String,
    index: u32,
    ids: Vec<String>,
    expected_generation: u64,
) -> Result<TurnUnitsResult, String> {
    apply_turn_units(
        &app,
        &state,
        project_id,
        UnitSelection {
            snapshot_id,
            index,
            ids,
        },
        expected_generation,
        Direction::Undo,
    )
    .await
}

#[tauri::command]
pub async fn agent_turn_redo_units(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    snapshot_id: String,
    index: u32,
    ids: Vec<String>,
    expected_generation: u64,
) -> Result<TurnUnitsResult, String> {
    apply_turn_units(
        &app,
        &state,
        project_id,
        UnitSelection {
            snapshot_id,
            index,
            ids,
        },
        expected_generation,
        Direction::Redo,
    )
    .await
}

#[tauri::command]
pub async fn agent_turn_redo(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    project_id: String,
    snapshot_id: String,
    indices: Option<Vec<u32>>,
    expected_generation: u64,
) -> Result<TurnRevertResult, String> {
    apply_turn(
        &app,
        &state,
        project_id,
        snapshot_id,
        indices,
        expected_generation,
        Direction::Redo,
    )
    .await
}
