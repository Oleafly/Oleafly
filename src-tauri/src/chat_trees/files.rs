use oleafly_core::exclude::{decide_with_siblings, Decision, EntryInfo, EntryKind, PolicyFields};
use std::collections::BTreeMap;
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::app_error::AppError;

const MAX_TREE_FILES: usize = 40_000;
const MAX_TREE_BYTES: u64 = 8 * 1024 * 1024 * 1024;
const MAX_IGNORED_FILES: usize = 500;
const MAX_IGNORED_BYTES: u64 = 512 * 1024 * 1024;
const COMPARE_CHUNK: usize = 64 * 1024;
const SETTLED_AFTER: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum IgnoreFiles {
    Honor,
    Skip,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Limits {
    Enforced,
    Unbounded,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
    #[cfg(unix)]
    changed: (i64, i64, u64),
}

impl Stamp {
    pub(super) fn of(metadata: &std::fs::Metadata) -> Self {
        Self {
            len: metadata.len(),
            modified: metadata.modified().ok(),
            #[cfg(unix)]
            changed: change_marks(metadata),
        }
    }

    pub(super) fn settled(&self, now: SystemTime) -> bool {
        self.modified
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= SETTLED_AFTER)
    }
}

#[cfg(unix)]
fn change_marks(metadata: &std::fs::Metadata) -> (i64, i64, u64) {
    use std::os::unix::fs::MetadataExt as _;
    (metadata.ctime(), metadata.ctime_nsec(), metadata.ino())
}

pub(super) type Listing = BTreeMap<String, Stamp>;

#[cfg(not(test))]
fn file_limit() -> usize {
    MAX_TREE_FILES
}

#[cfg(test)]
fn file_limit() -> usize {
    super::tests::FILE_LIMIT.get().unwrap_or(MAX_TREE_FILES)
}

pub(super) fn list(
    root: &Path,
    ignore_files: IgnoreFiles,
    main_doc: &str,
    limits: Limits,
) -> Result<Listing, String> {
    #[cfg(test)]
    super::tests::WALKS.set(super::tests::WALKS.get() + 1);
    let honor = ignore_files == IgnoreFiles::Honor;
    let filter_root = root.to_path_buf();
    let filter_main = main_doc.to_owned();
    let walker = ignore::WalkBuilder::new(root)
        .hidden(false)
        .parents(false)
        .ignore(honor)
        .git_ignore(honor)
        .git_exclude(honor)
        .git_global(false)
        .require_git(false)
        .follow_links(false)
        .max_depth(Some(crate::project::MAX_WALK_DEPTH))
        .filter_entry(move |entry| {
            entry.depth() == 0 || decision(&filter_root, entry, &filter_main) == Decision::Include
        })
        .build();
    let mut files = Listing::new();
    let mut total = 0_u64;
    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        let Some(path) = entry.path().strip_prefix(root).ok().and_then(portable) else {
            continue;
        };
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let stamp = Stamp::of(&metadata);
        total = total.saturating_add(stamp.len);
        if limits == Limits::Enforced && (files.len() >= file_limit() || total > MAX_TREE_BYTES) {
            return Err(AppError::new("chat_tree.too_large")
                .param("files", MAX_TREE_FILES)
                .param("gigabytes", MAX_TREE_BYTES / (1024 * 1024 * 1024))
                .into());
        }
        files.insert(path, stamp);
    }
    Ok(files)
}

pub(super) fn list_new(root: &Path, main_doc: &str, base: &Listing) -> Result<Listing, String> {
    let mut found = list(root, IgnoreFiles::Skip, main_doc, Limits::Unbounded)?;
    found.retain(|path, _| !base.contains_key(path));
    if found.is_empty() {
        return Ok(found);
    }
    let shown = list(root, IgnoreFiles::Honor, main_doc, Limits::Unbounded)?;
    let (mut new, ignored): (Listing, Listing) = found
        .into_iter()
        .partition(|(path, _)| shown.contains_key(path));
    new.extend(ignored_inputs(root, ignored));
    Ok(new)
}

fn ignored_inputs(root: &Path, ignored: Listing) -> impl Iterator<Item = (String, Stamp)> {
    let mut folders: BTreeMap<String, Vec<(String, Stamp)>> = BTreeMap::new();
    for (path, stamp) in ignored {
        let folder = path.rsplit_once('/').map_or("", |(folder, _)| folder);
        let output = folder
            .split('/')
            .any(oleafly_core::exclude::is_linked_skipped_directory)
            || made_from_a_source(root, &path);
        if !output {
            folders
                .entry(folder.to_owned())
                .or_default()
                .push((path, stamp));
        }
    }
    let mut folders: Vec<_> = folders.into_values().collect();
    folders.sort_by_key(Vec::len);
    let mut room = MAX_IGNORED_BYTES;
    folders
        .into_iter()
        .flatten()
        .filter(move |(_, stamp)| {
            let fits = stamp.len <= room;
            if fits {
                room -= stamp.len;
            }
            fits
        })
        .take(MAX_IGNORED_FILES)
}

fn made_from_a_source(root: &Path, path: &str) -> bool {
    let Some((stem, _)) = path.rsplit_once('.') else {
        return false;
    };
    ["tex", "typ"].into_iter().any(|extension| {
        let source = format!("{stem}.{extension}");
        source != path && join(root, &source).is_file()
    })
}

fn decision(root: &Path, entry: &ignore::DirEntry, main_doc: &str) -> Decision {
    let (Ok(relative), Some(file_type)) = (entry.path().strip_prefix(root), entry.file_type())
    else {
        return Decision::Ignore;
    };
    let kind = if file_type.is_symlink() {
        EntryKind::Symlink
    } else if file_type.is_dir() {
        EntryKind::Directory
    } else if file_type.is_file() {
        EntryKind::File
    } else {
        EntryKind::Other
    };
    let metadata = entry.metadata().ok();
    let info = EntryInfo {
        kind,
        len: metadata.as_ref().map_or(0, std::fs::Metadata::len),
        placeholder: metadata
            .as_ref()
            .is_some_and(oleafly_core::is_cloud_placeholder),
        git_tracked: false,
        git_pointer_inside: None,
    };
    let fields = PolicyFields {
        main_doc,
        sync_include: &[],
        sync_exclude: &[],
    };
    decide_with_siblings(relative, &info, &fields, |sibling| {
        root.join(sibling).is_file()
    })
}

pub(super) fn portable(relative: &Path) -> Option<String> {
    let mut parts = Vec::new();
    for component in relative.components() {
        let std::path::Component::Normal(part) = component else {
            return None;
        };
        parts.push(part.to_str()?);
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

pub(super) fn join(root: &Path, portable: &str) -> PathBuf {
    portable
        .split('/')
        .fold(root.to_path_buf(), |path, part| path.join(part))
}

pub(super) fn copy_listed(from: &Path, to: &Path, files: &Listing) -> Result<(), String> {
    let source_root = from
        .canonicalize()
        .map_err(|error| format!("could not read {}: {error}", from.display()))?;
    for path in files.keys() {
        let Ok(source) = join(from, path).canonicalize() else {
            continue;
        };
        if !source.starts_with(&source_root) || !source.is_file() {
            continue;
        }
        copy_file(&source, &join(to, path))?;
    }
    Ok(())
}

pub(super) fn copy_file(source: &Path, target: &Path) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    }
    std::fs::copy(source, target)
        .map(|_| ())
        .map_err(|error| format!("could not copy {}: {error}", source.display()))
}

pub(super) struct Staged {
    path: PathBuf,
    kept: bool,
}

impl Staged {
    pub(super) fn copy(source: &Path, staging: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(staging)
            .map_err(|error| format!("could not create {}: {error}", staging.display()))?;
        let staged = Self {
            path: staging.join(format!("{:016x}.tmp", rand::random::<u64>())),
            kept: false,
        };
        copy_file(source, &staged.path)?;
        Ok(staged)
    }

    pub(super) fn path(&self) -> &Path {
        &self.path
    }

    pub(super) fn persist(mut self, target: &Path) -> Result<(), String> {
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
        }
        oleafly_core::atomic::persist_with_retry(|| std::fs::rename(&self.path, target))
            .map_err(|error| format!("could not save {}: {error}", target.display()))?;
        self.kept = true;
        Ok(())
    }
}

impl Drop for Staged {
    fn drop(&mut self) {
        if !self.kept {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

pub(super) fn remove_file(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("could not remove {}: {error}", path.display())),
    }
}

pub(super) enum Entry {
    File(PathBuf, Stamp),
    Missing,
    Other,
}

pub(super) fn entry(root: &Path, portable: &str) -> Result<Entry, String> {
    let Ok(path) = crate::sandbox::resolve_within(root, portable) else {
        return Ok(Entry::Other);
    };
    match std::fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.is_file() => Ok(Entry::File(path, Stamp::of(&metadata))),
        Ok(_) => Ok(Entry::Other),
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ) =>
        {
            Ok(Entry::Missing)
        }
        Err(error) => Err(format!("could not inspect {portable}: {error}")),
    }
}

pub(super) fn same_contents(left: &Path, right: &Path) -> Result<bool, String> {
    let read_error =
        |path: &Path, error: std::io::Error| format!("could not read {}: {error}", path.display());
    let left_size = std::fs::metadata(left)
        .map_err(|error| read_error(left, error))?
        .len();
    let right_size = std::fs::metadata(right)
        .map_err(|error| read_error(right, error))?
        .len();
    if left_size != right_size {
        return Ok(false);
    }
    let mut left_file = std::fs::File::open(left).map_err(|error| read_error(left, error))?;
    let mut right_file = std::fs::File::open(right).map_err(|error| read_error(right, error))?;
    let mut left_chunk = vec![0_u8; COMPARE_CHUNK];
    let mut right_chunk = vec![0_u8; COMPARE_CHUNK];
    loop {
        let read =
            fill(&mut left_file, &mut left_chunk).map_err(|error| read_error(left, error))?;
        let other =
            fill(&mut right_file, &mut right_chunk).map_err(|error| read_error(right, error))?;
        if read != other || left_chunk[..read] != right_chunk[..other] {
            return Ok(false);
        }
        if read == 0 {
            return Ok(true);
        }
    }
}

fn fill(file: &mut std::fs::File, buffer: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buffer.len() {
        match file.read(&mut buffer[filled..])? {
            0 => break,
            read => filled += read,
        }
    }
    Ok(filled)
}

pub(super) fn read_limited(path: &Path, limit: u64) -> Result<Option<Vec<u8>>, String> {
    let size = std::fs::metadata(path)
        .map_err(|error| format!("could not read {}: {error}", path.display()))?
        .len();
    if size > limit {
        return Ok(None);
    }
    std::fs::read(path)
        .map(Some)
        .map_err(|error| format!("could not read {}: {error}", path.display()))
}

pub(super) fn text(bytes: &[u8]) -> Option<&str> {
    std::str::from_utf8(bytes)
        .ok()
        .filter(|text| !text.contains('\0'))
}
