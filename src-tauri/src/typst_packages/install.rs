//! Puts Typst packages in the cache whole.
//!
//! Tinymist unpacks a package where every other program looks for it, and so
//! does Typst before 0.14. A program that opens the package meanwhile finds
//! half of it, and stopping the download leaves that half there for good. So
//! the packages a document imports are fetched here before those programs
//! start, and a build that fails inside a package has that package checked,
//! completed if needed, and runs once more.

use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use futures_util::StreamExt;

use super::{fetch_bytes, package_dir, string_literals, PackageSpec, TypstPackageDirs};
use super::{MAX_SCANNED_BYTES, MAX_SCANNED_FILES};

const REGISTRY: &str = "https://packages.typst.org";
/// The one namespace Typst downloads from.
const NAMESPACE: &str = "preview";
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);
const AT_ONCE: usize = 6;
const MAX_ARCHIVE_BYTES: usize = 128 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 512 * 1024 * 1024;
/// A package that couldn't be fetched is left to Typst for this long, so that
/// each build doesn't wait for the same failure.
const FAILURE_LASTS: Duration = Duration::from_secs(60);
/// How long a failed build waits for the packages it has checked.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// Another program still unpacks a package while its folder changes this often.
const QUIET: Duration = Duration::from_millis(1500);
const QUIET_LIMIT: Duration = Duration::from_secs(20);
const QUIET_STEP: Duration = Duration::from_millis(100);
/// Virus scanners hold new files for a moment, and Windows refuses to move the
/// folder meanwhile.
const MOVE_ATTEMPTS: u32 = 20;
const MOVE_PAUSE: Duration = Duration::from_millis(100);

/// What Typst says about a package folder with missing or cut off files. A
/// folder named in the error itself needs none of these.
const DAMAGE: [&str; 7] = [
    "failed to load package",
    "failed to decompress package",
    "failed to load file",
    "unresolved import",
    "unclosed ",
    "unexpected end",
    "expected expression",
];

type Files = Vec<(PathBuf, Vec<u8>)>;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What this run of the app knows about each package folder.
#[derive(Default)]
struct Memory {
    /// Files a build missed that were there a moment later.
    late: Mutex<HashSet<PathBuf>>,
    needs: Mutex<HashMap<PathBuf, BTreeSet<PackageSpec>>>,
    failed: Mutex<HashMap<PathBuf, Instant>>,
    checked: Mutex<HashSet<PathBuf>>,
    turns: Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>,
}

static MEMORY: LazyLock<Arc<Memory>> = LazyLock::new(Arc::default);

#[derive(Clone)]
pub(crate) struct Installer {
    registry: String,
    dirs: TypstPackageDirs,
    memory: Arc<Memory>,
}

fn read_disk(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    (metadata.is_file() && metadata.len() <= MAX_SCANNED_BYTES)
        .then(|| std::fs::read_to_string(path).ok())
        .flatten()
}

/// The file `literal` names when it is a Typst file, seen from `file`.
fn typst_file(literal: &str, file: &Path, root: &Path) -> Option<PathBuf> {
    if !literal.to_ascii_lowercase().ends_with(".typ") {
        return None;
    }
    let mut path = match literal.strip_prefix('/') {
        Some(_) => root.to_path_buf(),
        None => file.parent()?.to_path_buf(),
    };
    for part in literal.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                path.pop();
            }
            part => path.push(part),
        }
    }
    path.starts_with(root).then_some(path)
}

/// The packages `entry` imports, itself or through the files it includes.
fn imports(
    entry: &Path,
    root: &Path,
    read: &dyn Fn(&Path) -> Option<String>,
) -> BTreeSet<PackageSpec> {
    let mut found = BTreeSet::new();
    let mut visited = HashSet::new();
    let mut queue = VecDeque::from([entry.to_path_buf()]);
    while let Some(file) = queue.pop_front() {
        if visited.len() >= MAX_SCANNED_FILES {
            break;
        }
        if !visited.insert(file.clone()) {
            continue;
        }
        let Some(source) = read(&file) else {
            continue;
        };
        for literal in string_literals(&source) {
            match PackageSpec::parse(&literal) {
                Some(spec) => {
                    found.insert(spec);
                }
                None => queue.extend(typst_file(&literal, &file, root)),
            }
        }
    }
    found
}

fn entrypoint(package: &Path) -> Option<PathBuf> {
    let manifest: toml::Table = read_disk(&package.join("typst.toml"))?.parse().ok()?;
    let entry = manifest.get("package")?.get("entrypoint")?.as_str()?;
    typst_file(entry, &package.join("typst.toml"), package)
}

fn unpack(archive: &[u8]) -> Result<Files, String> {
    let unreadable = |error: std::io::Error| format!("the package can't be unpacked: {error}");
    let bytes = flate2::read::GzDecoder::new(archive).take(MAX_UNPACKED_BYTES);
    let mut files = Files::new();
    for entry in tar::Archive::new(bytes).entries().map_err(unreadable)? {
        let mut entry = entry.map_err(unreadable)?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let mut path = PathBuf::new();
        for component in entry.path().map_err(unreadable)?.components() {
            match component {
                Component::Normal(part) => path.push(part),
                Component::CurDir => {}
                _ => return Err("the package holds a file outside its folder".into()),
            }
        }
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).map_err(unreadable)?;
        files.push((path, bytes));
    }
    if files.is_empty() {
        return Err("the package is empty".into());
    }
    Ok(files)
}

/// The files that a cut off download left out of `directory` or stopped
/// partway through, with how much of them is there. A file that says something
/// else was changed on purpose.
fn unfinished(files: &Files, directory: &Path) -> Vec<(usize, usize)> {
    files
        .iter()
        .enumerate()
        .filter_map(|(index, (path, bytes))| {
            let found = std::fs::read(directory.join(path)).unwrap_or_default();
            (found.len() < bytes.len() && bytes.starts_with(&found)).then_some((index, found.len()))
        })
        .collect()
}

/// Waits while another program unpacks into `directory`, then adds what it
/// left out.
fn complete(files: &Files, directory: &Path) -> Result<(), String> {
    let started = Instant::now();
    let mut changed = started;
    let mut left = unfinished(files, directory);
    while !left.is_empty() && changed.elapsed() < QUIET && started.elapsed() < QUIET_LIMIT {
        std::thread::sleep(QUIET_STEP);
        let now = unfinished(files, directory);
        if now != left {
            changed = Instant::now();
            left = now;
        }
    }
    for (index, _) in left {
        let (path, bytes) = &files[index];
        let path = directory.join(path);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        crate::sandbox::atomic_write(&path, bytes)?;
    }
    Ok(())
}

/// Writes the package beside `directory` and moves it there in one step.
fn install(files: &Files, directory: &Path) -> Result<(), String> {
    let failed = |error: std::io::Error| format!("{}: {error}", directory.display());
    let parent = directory.parent().ok_or("a package folder has no parent")?;
    std::fs::create_dir_all(parent).map_err(failed)?;
    let staging = tempfile::Builder::new()
        .prefix(".fetching-")
        .tempdir_in(parent)
        .map_err(failed)?;
    let whole = staging.path().join("package");
    for (path, bytes) in files {
        let path = whole.join(path);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(failed)?;
        }
        std::fs::write(path, bytes).map_err(failed)?;
    }
    let mut attempt = 1;
    loop {
        match std::fs::rename(&whole, directory) {
            Ok(()) => return Ok(()),
            Err(_) if directory.is_dir() => return complete(files, directory),
            Err(error) if attempt >= MOVE_ATTEMPTS => return Err(failed(error)),
            Err(_) => {
                attempt += 1;
                std::thread::sleep(MOVE_PAUSE);
            }
        }
    }
}

fn version_at_start(text: &str) -> &str {
    let end = text.find(|character: char| !character.is_ascii_digit() && character != '.');
    &text[..end.unwrap_or(text.len())]
}

/// The packages named as `@preview/cetz:0.4.2` in `line`.
fn named(line: &str) -> impl Iterator<Item = PackageSpec> + '_ {
    line.match_indices('@').filter_map(|(at, _)| {
        let (namespace, rest) = line[at + 1..].split_once('/')?;
        let (name, rest) = rest.split_once(':')?;
        PackageSpec::from_components(namespace, name, version_at_start(rest))
    })
}

/// The files in the cache that a failed build looked for in vain.
fn files_not_found(log: &str, cache: &Path) -> Vec<PathBuf> {
    log.lines()
        .filter_map(|line| line.strip_prefix("error: file not found (searched at "))
        .filter_map(|rest| Some(PathBuf::from(rest.trim_end().strip_suffix(')')?)))
        .filter(|path| path.starts_with(cache))
        .collect()
}

/// The packages in `line` that are named by their folder in the cache.
fn located(line: &str, cache: &str) -> Vec<PackageSpec> {
    line.replace('\\', "/")
        .split(cache)
        .skip(1)
        .filter_map(|rest| {
            let mut parts = rest.split('/');
            PackageSpec::from_components(
                parts.next()?,
                parts.next()?,
                version_at_start(parts.next()?),
            )
        })
        .collect()
}

/// The packages whose folders may explain why a build failed.
fn suspects(log: &str, cache: &Path) -> BTreeSet<PackageSpec> {
    let cache = format!("{}/", cache.to_string_lossy().replace('\\', "/"));
    let mut found = BTreeSet::new();
    let mut damaged = false;
    for line in log.lines() {
        if let Some(message) = line.strip_prefix("error: ") {
            damaged = DAMAGE.iter().any(|start| message.starts_with(start));
        }
        found.extend(located(line, &cache));
        if damaged {
            found.extend(named(line));
        }
    }
    found.retain(|spec| spec.namespace == NAMESPACE);
    found
}

impl Installer {
    pub(crate) fn new(dirs: TypstPackageDirs) -> Self {
        Self {
            registry: REGISTRY.into(),
            dirs,
            memory: MEMORY.clone(),
        }
    }

    fn folder(&self, spec: &PackageSpec) -> PathBuf {
        self.dirs.cache_path.join(spec.relative_dir())
    }

    fn turn(&self, folder: &Path) -> Arc<tokio::sync::Mutex<()>> {
        lock(&self.memory.turns)
            .entry(folder.to_owned())
            .or_default()
            .clone()
    }

    fn failed_lately(&self, folder: &Path) -> bool {
        lock(&self.memory.failed)
            .get(folder)
            .is_some_and(|failed| failed.elapsed() < FAILURE_LASTS)
    }

    /// The packages that `directory` imports. Those of a downloaded package
    /// never change.
    fn needs(&self, directory: &Path) -> BTreeSet<PackageSpec> {
        let downloaded = directory.starts_with(&self.dirs.cache_path);
        if downloaded {
            if let Some(needs) = lock(&self.memory.needs).get(directory) {
                return needs.clone();
            }
        }
        let Some(entry) = entrypoint(directory) else {
            return BTreeSet::new();
        };
        let needs = imports(&entry, directory, &read_disk);
        if downloaded {
            lock(&self.memory.needs).insert(directory.to_owned(), needs.clone());
        }
        needs
    }

    /// The packages `main` needs that aren't on this computer yet, as far as
    /// the imports that are there tell. Typst finds the ones a document puts
    /// together itself.
    pub(crate) fn missing(
        &self,
        main: &Path,
        root: &Path,
        read: &dyn Fn(&Path) -> Option<String>,
    ) -> BTreeSet<PackageSpec> {
        let mut missing = BTreeSet::new();
        let mut seen = BTreeSet::new();
        let mut queue: VecDeque<_> = imports(main, root, read).into_iter().collect();
        while let Some(spec) = queue.pop_front() {
            if !seen.insert(spec.clone()) {
                continue;
            }
            match package_dir(&self.dirs, &spec) {
                Some(directory) => queue.extend(self.needs(&directory)),
                None if spec.namespace == NAMESPACE => {
                    missing.insert(spec);
                }
                None => {}
            }
        }
        missing
    }

    async fn missing_on_disk(&self, main: &Path, root: &Path) -> BTreeSet<PackageSpec> {
        let installer = self.clone();
        let (main, root) = (main.to_owned(), root.to_owned());
        tokio::task::spawn_blocking(move || installer.missing(&main, &root, &read_disk))
            .await
            .unwrap_or_default()
    }

    async fn download(&self, spec: &PackageSpec) -> Result<Files, String> {
        let url = format!(
            "{}/{}/{}-{}.tar.gz",
            self.registry, spec.namespace, spec.name, spec.version
        );
        let archive = fetch_bytes(&url, "package", MAX_ARCHIVE_BYTES, DOWNLOAD_TIMEOUT).await?;
        super::blocking(move || unpack(&archive)).await
    }

    async fn fetch(&self, spec: &PackageSpec) -> Result<(), String> {
        let folder = self.folder(spec);
        let turn = self.turn(&folder);
        let _turn = turn.lock().await;
        if folder.is_dir() {
            return Ok(());
        }
        if self.failed_lately(&folder) {
            return Err(format!("{spec} could not be downloaded a moment ago"));
        }
        let destination = folder.clone();
        let installed = match self.download(spec).await {
            Ok(files) => super::blocking(move || install(&files, &destination)).await,
            Err(error) => Err(error),
        };
        if installed.is_err() {
            lock(&self.memory.failed).insert(folder, Instant::now());
        }
        installed
    }

    /// Fetches the packages `main` needs and doesn't have. A package that
    /// can't be fetched is left to Typst, which tells the user why.
    pub(crate) async fn fetch_missing(
        &self,
        main: &Path,
        root: &Path,
        fetching: &(dyn Fn(&PackageSpec) + Send + Sync),
    ) {
        let mut tried = BTreeSet::new();
        loop {
            let mut wanted = self.missing_on_disk(main, root).await;
            wanted.retain(|spec| {
                !self.failed_lately(&self.folder(spec)) && tried.insert(spec.clone())
            });
            if wanted.is_empty() {
                return;
            }
            futures_util::stream::iter(wanted)
                .for_each_concurrent(AT_ONCE, |spec| async move {
                    fetching(&spec);
                    if let Err(error) = self.fetch(&spec).await {
                        eprintln!("typst packages: {spec}: {error}");
                    }
                })
                .await;
        }
    }

    async fn check(&self, spec: &PackageSpec) -> Result<(), String> {
        let folder = self.folder(spec);
        if !folder.is_dir() {
            return self.fetch(spec).await;
        }
        let turn = self.turn(&folder);
        let _turn = turn.lock().await;
        let files = self.download(spec).await?;
        let directory = folder.clone();
        super::blocking(move || complete(&files, &directory)).await?;
        lock(&self.memory.needs).remove(&folder);
        Ok(())
    }

    /// Whether each file that `log` misses is there by now, because another
    /// program was still unpacking it. A file is late only once.
    fn only_late(&self, log: &str) -> bool {
        let files = files_not_found(log, &self.dirs.cache_path);
        let mut late = lock(&self.memory.late);
        !files.is_empty()
            && files.iter().all(|file| file.is_file())
            && files.into_iter().any(|file| late.insert(file))
    }

    /// Checks the packages a failed build points at and completes the ones
    /// with missing or damaged files. Returns whether to build again. Each
    /// package is checked once, so an error in the document isn't held up a
    /// second time.
    pub(crate) async fn mend(&self, log: &str) -> bool {
        let suspects: Vec<_> = suspects(log, &self.dirs.cache_path)
            .into_iter()
            .filter(|spec| {
                let folder = self.folder(spec);
                package_dir(&self.dirs, spec).is_none_or(|used| used == folder)
                    && !self.failed_lately(&folder)
                    && lock(&self.memory.checked).insert(folder)
            })
            .collect();
        let checks = futures_util::stream::iter(suspects)
            .map(|spec| async move {
                let checked = tokio::time::timeout(CHECK_TIMEOUT, self.check(&spec)).await;
                let whole = matches!(checked, Ok(Ok(())));
                if !whole {
                    let folder = self.folder(&spec);
                    lock(&self.memory.checked).remove(&folder);
                    lock(&self.memory.failed).insert(folder, Instant::now());
                }
                whole
            })
            .buffer_unordered(AT_ONCE)
            .collect::<Vec<_>>()
            .await;
        checks.contains(&true) || self.only_late(log)
    }
}

#[cfg(test)]
mod tests;
