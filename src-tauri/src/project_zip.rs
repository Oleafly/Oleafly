use crate::app_error::AppError;
use crate::linked_copy::{foreign_manifest_name, not_cancelled};
use crate::project::MAX_WALK_DEPTH;
use crate::project_location::MANIFEST_FILE;
use oleafly_core::portable::{fold, shortened_name, windows_name};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, ErrorKind, Read as _, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use unicode_normalization::UnicodeNormalization as _;
use zip::write::SimpleFileOptions;

pub(crate) const MAX_IMPORT_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub(crate) const MAX_ARCHIVE_ENTRIES: usize = 500_000;
const MAX_GROWTH: u64 = 100;
const MAX_LISTING_BYTES: u64 = 512 * 1024 * 1024;
const LISTING_HEAD_BYTES: u64 = 512 * 1024;
const MAX_NAME_ATTEMPTS: usize = 1_000;
const MAX_NAME_LENGTH: usize = 255;
const CUT_NAME_LENGTH: usize = 240;
const NAME_UNIT: fn(char) -> usize = if cfg!(any(target_os = "macos", windows)) {
    char::len_utf16
} else {
    char::len_utf8
};
const LARGE_FILE_BYTES: u64 = 0xF000_0000;
const COMPRESSED_EXTENSIONS: [&str; 22] = [
    "7z", "avif", "bz2", "docx", "epub", "gif", "gz", "heic", "jpeg", "jpg", "m4a", "mov", "mp3",
    "mp4", "pdf", "png", "pptx", "webm", "webp", "xlsx", "xz", "zip",
];

pub(crate) fn too_deep() -> String {
    AppError::new("project.too_deep")
        .param("limit", MAX_WALK_DEPTH)
        .into()
}

fn split_path(path: &str) -> (&str, &str) {
    path.rsplit_once('/').unwrap_or(("", path))
}

fn joined(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        name.to_string()
    } else {
        format!("{parent}/{name}")
    }
}

enum Item {
    Folder(String),
    File {
        path: PathBuf,
        name: String,
        bytes: u64,
    },
}

#[derive(Default)]
pub(crate) struct ProjectFiles {
    items: Vec<Item>,
    pub(crate) skipped_links: usize,
}

impl ProjectFiles {
    pub(crate) fn scan(root: &Path, cancel: &AtomicBool) -> Result<Self, String> {
        let mut files = Self::default();
        files.add_folder(root, "", 0, cancel)?;
        Ok(files)
    }

    pub(crate) fn count(&self) -> usize {
        self.items.len()
    }

    pub(crate) fn set_manifest_aside(&mut self) -> Result<(), String> {
        let mut taken = self
            .items
            .iter()
            .map(|item| match item {
                Item::Folder(name) | Item::File { name, .. } => name.to_ascii_lowercase(),
            })
            .collect::<HashSet<_>>();
        for item in &mut self.items {
            if let Item::File { name, .. } = item {
                if name.eq_ignore_ascii_case(MANIFEST_FILE) {
                    *name = foreign_manifest_name(|name| taken.contains(name))?;
                    taken.insert(name.clone());
                }
            }
        }
        Ok(())
    }

    fn add_folder(
        &mut self,
        folder: &Path,
        prefix: &str,
        depth: usize,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        if depth >= MAX_WALK_DEPTH {
            return Err(too_deep());
        }
        let unreadable = |path: &Path, error: std::io::Error| {
            format!("could not read {}: {error}", path.display())
        };
        let mut entries = std::fs::read_dir(folder)
            .and_then(Iterator::collect::<Result<Vec<_>, _>>)
            .map_err(|error| unreadable(folder, error))?;
        entries.sort_by_key(std::fs::DirEntry::file_name);
        for entry in entries {
            not_cancelled(cancel)?;
            let file_name = entry.file_name();
            let file_name = file_name.to_string_lossy();
            if is_left_out(&file_name) || oleafly_core::exclude::is_calepin_entry_name(&file_name) {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                self.skipped_links += 1;
                continue;
            }
            let path = entry.path();
            let name = joined(prefix, &file_name.replace('\\', "/"));
            if kind.is_dir() {
                self.items.push(Item::Folder(name.clone()));
                self.add_folder(&path, &name, depth + 1, cancel)?;
            } else if kind.is_file() {
                let bytes = File::open(&path)
                    .and_then(|file| file.metadata())
                    .map_err(|error| unreadable(&path, error))?
                    .len();
                self.items.push(Item::File { path, name, bytes });
            }
        }
        Ok(())
    }

    pub(crate) fn write<W: Write + Seek>(
        &self,
        writer: &mut zip::ZipWriter<W>,
        folder: &str,
        manifest: Option<&[u8]>,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        if !folder.is_empty() {
            writer
                .add_directory(folder, options(folder, 0))
                .map_err(|error| error.to_string())?;
        }
        for item in &self.items {
            not_cancelled(cancel)?;
            match item {
                Item::Folder(name) => writer
                    .add_directory(joined(folder, name), options(name, 0))
                    .map_err(|error| error.to_string())?,
                Item::File { name, .. } if manifest.is_some() && name == MANIFEST_FILE => {}
                Item::File { path, name, bytes } => {
                    writer
                        .start_file(joined(folder, name), options(name, *bytes))
                        .map_err(|error| error.to_string())?;
                    let mut file = File::open(path)
                        .map_err(|error| format!("could not read {}: {error}", path.display()))?;
                    std::io::copy(&mut file, writer).map_err(|error| error.to_string())?;
                }
            }
        }
        if let Some(manifest) = manifest {
            let name = joined(folder, MANIFEST_FILE);
            write_entry(writer, &name, manifest)?;
        }
        Ok(())
    }
}

fn options(name: &str, bytes: u64) -> SimpleFileOptions {
    let extension = name.rsplit_once('.').map(|(_, extension)| extension);
    let packed = extension.is_some_and(|extension| {
        COMPRESSED_EXTENSIONS
            .iter()
            .any(|known| extension.eq_ignore_ascii_case(known))
    });
    SimpleFileOptions::default()
        .compression_method(if packed {
            zip::CompressionMethod::Stored
        } else {
            zip::CompressionMethod::Deflated
        })
        .large_file(bytes >= LARGE_FILE_BYTES)
}

pub(crate) fn finish<W: Write + Seek>(writer: zip::ZipWriter<W>) -> Result<(), String> {
    writer
        .finish()
        .map_err(|error| error.to_string())?
        .flush()
        .map_err(|error| error.to_string())
}

pub(crate) fn write_entry<W: Write + Seek>(
    writer: &mut zip::ZipWriter<W>,
    name: &str,
    contents: &[u8],
) -> Result<(), String> {
    writer
        .start_file(name, options(name, contents.len() as u64))
        .map_err(|error| error.to_string())?;
    writer
        .write_all(contents)
        .map_err(|error| error.to_string())
}

pub(crate) fn entry_path(name: &str) -> Option<String> {
    if name.contains('\0') || name.starts_with(['/', '\\']) {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in name.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

pub(crate) fn is_left_out(path: &str) -> bool {
    path.split('/').any(|segment| {
        ["__MACOSX", ".DS_Store", ".git", ".oleafly", "Thumbs.db"]
            .iter()
            .any(|reserved| segment.eq_ignore_ascii_case(reserved))
    })
}

fn local_name(name: &str, windows: bool) -> String {
    let name: String = name.nfc().collect();
    let allowed = |name: String| if windows { windows_name(&name) } else { name };
    let name = allowed(name);
    if name.chars().map(NAME_UNIT).sum::<usize>() <= MAX_NAME_LENGTH {
        return name;
    }
    allowed(shortened_name(&name, CUT_NAME_LENGTH, NAME_UNIT))
}

#[derive(Debug, Default)]
pub(crate) struct Extracted {
    placed: HashMap<String, String>,
    pub(crate) renamed: usize,
}

impl Extracted {
    pub(crate) fn path_of(&self, path: &str) -> Option<String> {
        let path = entry_path(path)?;
        let placed = self.placed.get(&path.nfc().collect::<String>()).cloned();
        Some(placed.unwrap_or(path))
    }
}

struct Extraction<'a> {
    destination: &'a Path,
    windows: bool,
    merges_folders: bool,
    folders: HashMap<String, String>,
    numbered: HashMap<String, usize>,
    result: Extracted,
}

impl<'a> Extraction<'a> {
    fn new(destination: &'a Path, windows: bool) -> Self {
        Self {
            destination,
            windows,
            merges_folders: true,
            folders: HashMap::new(),
            numbered: HashMap::new(),
            result: Extracted::default(),
        }
    }

    fn first_free<T>(
        &mut self,
        parent: &str,
        name: &str,
        mut make: impl FnMut(&Path) -> std::io::Result<Option<T>>,
    ) -> Result<(String, T), String> {
        let name = local_name(name, self.windows);
        let short = shortened_name(&name, CUT_NAME_LENGTH, NAME_UNIT);
        let last = self
            .numbered
            .entry(fold(&joined(parent, &name)))
            .or_insert(1);
        for attempt in *last..*last + MAX_NAME_ATTEMPTS {
            let candidate = match attempt {
                1 => joined(parent, &name),
                _ => joined(parent, &crate::buffer_copy::numbered_name(&short, attempt)),
            };
            let made = make(&self.destination.join(&candidate))
                .map_err(|error| format!("could not write {candidate}: {error}"))?;
            if let Some(made) = made {
                *last = attempt;
                return Ok((candidate, made));
            }
        }
        Err(format!("could not find a free name for {name}"))
    }

    fn folder(&mut self, path: &str) -> Result<String, String> {
        if path.is_empty() {
            return Ok(String::new());
        }
        if let Some(known) = self.folders.get(path) {
            return Ok(known.clone());
        }
        let (parent, name) = split_path(path);
        let parent = self.folder(parent)?;
        let merges = self.merges_folders;
        let (placed, ()) =
            self.first_free(&parent, name, |path| match std::fs::create_dir(path) {
                Ok(()) => Ok(Some(())),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                    Ok((merges && path.is_dir()).then_some(()))
                }
                Err(error) => Err(error),
            })?;
        self.folders.insert(path.to_string(), placed.clone());
        Ok(placed)
    }

    fn file(&mut self, path: &str) -> Result<File, String> {
        let (parent, name) = split_path(path);
        let folder = self.folder(parent)?;
        let (placed, file) =
            self.first_free(&folder, name, |path| {
                match std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(path)
                {
                    Ok(file) => Ok(Some(file)),
                    Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(None),
                    Err(_) if path.is_dir() => Ok(None),
                    Err(error) => Err(error),
                }
            })?;
        self.result.renamed += usize::from(placed != path);
        self.result.placed.entry(path.to_string()).or_insert(placed);
        Ok(file)
    }
}

pub(crate) type ZipEntry = (usize, String, bool);

struct Contents {
    entries: Vec<ZipEntry>,
    left: AtomicU64,
}

struct Budgeted<'a> {
    file: File,
    left: &'a AtomicU64,
}

impl Write for Budgeted<'_> {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        let written = self.file.write(buffer)?;
        self.left
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |left| {
                left.checked_sub(written as u64)
            })
            .map_err(|_| {
                std::io::Error::other(AppError::new("project.archive_too_large").to_string())
            })?;
        Ok(written)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.file.flush()
    }
}

pub(crate) struct ProjectArchive {
    zip: zip::ZipArchive<BufReader<File>>,
    contents: Arc<Contents>,
}

fn open_zip(path: &Path) -> Result<zip::ZipArchive<BufReader<File>>, String> {
    let file = File::open(path).map_err(|error| format!("failed to open archive: {error}"))?;
    zip::ZipArchive::new(BufReader::new(file))
        .map_err(|error| format!("not a readable ZIP: {error}"))
}

impl ProjectArchive {
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        Self::open_within(path, MAX_ARCHIVE_ENTRIES)
    }

    fn open_within(path: &Path, max_entries: usize) -> Result<Self, String> {
        let zip = open_zip(path)?;
        if zip.len() > max_entries {
            return Err(AppError::new("project.archive_too_many_files").into());
        }
        let entries = (0..zip.len())
            .filter_map(|index| {
                let name = zip.name_for_index(index)?.ok()?;
                let folder = name.ends_with(['/', '\\']);
                let path = entry_path(&name).filter(|path| !is_left_out(path))?;
                Some((index, path.nfc().collect(), folder))
            })
            .collect();
        let packed = std::fs::metadata(path).map_or(0, |metadata| metadata.len());
        let left = MAX_IMPORT_BYTES.saturating_add(packed.saturating_mul(MAX_GROWTH));
        Ok(Self {
            zip,
            contents: Arc::new(Contents {
                entries,
                left: AtomicU64::new(left),
            }),
        })
    }

    pub(crate) fn another_reader(&self, path: &Path) -> Result<Self, String> {
        Ok(Self {
            zip: open_zip(path)?,
            contents: Arc::clone(&self.contents),
        })
    }

    pub(crate) fn len(&self) -> usize {
        self.zip.len()
    }

    pub(crate) fn paths(&self) -> impl Iterator<Item = &str> {
        self.contents
            .entries
            .iter()
            .filter(|(_, _, folder)| !folder)
            .map(|(_, path, _)| path.as_str())
    }

    pub(crate) fn read(&mut self, wanted: &str, limit: u64) -> Result<Option<Vec<u8>>, String> {
        let Some(index) = self
            .contents
            .entries
            .iter()
            .find_map(|(index, path, folder)| (!folder && path == wanted).then_some(*index))
        else {
            return Ok(None);
        };
        self.read_entry(index, wanted, limit).map(Some)
    }

    pub(crate) fn read_left_out(
        &mut self,
        name: &str,
        limit: u64,
    ) -> Result<Option<Vec<u8>>, String> {
        let decomposed = name.nfd().collect::<String>();
        let Some(index) = [name, &decomposed]
            .into_iter()
            .find_map(|name| self.zip.index_for_name(name))
        else {
            return Ok(None);
        };
        self.read_entry(index, name, limit).map(Some)
    }

    fn read_entry(&mut self, index: usize, name: &str, limit: u64) -> Result<Vec<u8>, String> {
        let mut contents = Vec::new();
        self.zip
            .by_index(index)
            .map_err(|error| error.to_string())?
            .take(limit + 1)
            .read_to_end(&mut contents)
            .map_err(|error| error.to_string())?;
        if contents.len() as u64 > limit {
            return Err(format!("{name} is too large"));
        }
        Ok(contents)
    }

    fn write_entry_to(&mut self, index: usize, file: File, limit: u64) -> Result<(), String> {
        let entry = self
            .zip
            .by_index(index)
            .map_err(|error| error.to_string())?;
        let mut output = Budgeted {
            file,
            left: &self.contents.left,
        };
        std::io::copy(&mut entry.take(limit), &mut output)
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    pub(crate) fn extract_entries(
        &mut self,
        destination: &Path,
        wanted: &[ZipEntry],
        windows: bool,
    ) -> Result<Extracted, String> {
        let mut extraction = Extraction::new(destination, windows);
        for (index, path, folder) in wanted {
            if path.split('/').count() > MAX_WALK_DEPTH {
                return Err(too_deep());
            }
            if *folder {
                extraction.folder(path)?;
            } else {
                self.write_entry_to(*index, extraction.file(path)?, u64::MAX)?;
            }
        }
        Ok(extraction.result)
    }

    pub(crate) fn extract_heads(
        &mut self,
        destination: &Path,
        wanted: impl Fn(&str) -> bool,
    ) -> Result<Vec<(String, PathBuf)>, String> {
        let contents = Arc::clone(&self.contents);
        contents.left.fetch_min(MAX_LISTING_BYTES, Ordering::SeqCst);
        let mut extraction = Extraction {
            merges_folders: false,
            ..Extraction::new(destination, cfg!(windows))
        };
        for (index, path, folder) in &contents.entries {
            if !folder && wanted(path) && path.split('/').count() <= MAX_WALK_DEPTH {
                self.write_entry_to(*index, extraction.file(path)?, LISTING_HEAD_BYTES)?;
            }
        }
        let mut folders = extraction
            .folders
            .into_iter()
            .map(|(path, placed)| (path, destination.join(placed)))
            .collect::<Vec<_>>();
        folders.sort_by(|(one, _), (other, _)| one.split('/').cmp(other.split('/')));
        Ok(folders)
    }

    pub(crate) fn split(&self, folders: &[String]) -> Vec<Vec<ZipEntry>> {
        let wanted = folders
            .iter()
            .enumerate()
            .map(|(index, folder)| (folder.as_str(), index))
            .collect::<HashMap<_, _>>();
        let mut parts = vec![Vec::new(); folders.len()];
        for (index, path, folder) in &self.contents.entries {
            let inside = path
                .match_indices('/')
                .find_map(|(at, _)| Some((*wanted.get(&path[..at])?, &path[at + 1..])));
            if let Some((part, inner)) = inside {
                parts[part].push((*index, inner.to_string(), *folder));
            }
        }
        parts
    }

    fn single_root(&self) -> Option<&str> {
        let mut roots = self.contents.entries.iter().map(|(_, path, folder)| {
            path.split_once('/')
                .map_or((path.as_str(), *folder), |(root, _)| (root, true))
        });
        let first = roots.next().filter(|(_, folder)| *folder)?;
        roots.all(|next| next == first).then_some(first.0)
    }

    fn unwrapped(&self) -> Vec<ZipEntry> {
        match self.single_root() {
            Some(root) => self.split(&[root.to_string()]).remove(0),
            None => self.contents.entries.clone(),
        }
    }
}

pub(crate) fn extract_all(archive: &Path, destination: &Path) -> Result<Extracted, String> {
    let mut archive = ProjectArchive::open(archive)?;
    let contents = Arc::clone(&archive.contents);
    archive.extract_entries(destination, &contents.entries, cfg!(windows))
}

pub(crate) fn extract_unwrapped(archive: &Path, destination: &Path) -> Result<Extracted, String> {
    let mut archive = ProjectArchive::open(archive)?;
    let entries = archive.unwrapped();
    archive.extract_entries(destination, &entries, cfg!(windows))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn packed(files: &[(&str, &str)]) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("in.zip");
        let mut writer = zip::ZipWriter::new(File::create(&path).unwrap());
        for (name, text) in files {
            if let Some(folder) = name.strip_suffix('/') {
                writer
                    .add_directory(folder, SimpleFileOptions::default())
                    .unwrap();
            } else {
                write_entry(&mut writer, name, text.as_bytes()).unwrap();
            }
        }
        finish(writer).unwrap();
        (dir, path)
    }

    fn archive(files: &[(&str, &str)]) -> (tempfile::TempDir, ProjectArchive) {
        let (dir, path) = packed(files);
        (dir, ProjectArchive::open(&path).unwrap())
    }

    fn extract(files: &[(&str, &str)], windows: bool) -> (Extracted, BTreeSet<(String, String)>) {
        let (_source, mut archive) = archive(files);
        let out = tempfile::tempdir().unwrap();
        let entries = archive.unwrapped();
        let extracted = archive
            .extract_entries(out.path(), &entries, windows)
            .unwrap();
        let mut found = BTreeSet::new();
        let mut open = vec![out.path().to_path_buf()];
        while let Some(next) = open.pop() {
            for entry in std::fs::read_dir(next).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    open.push(path);
                } else {
                    let name = path.strip_prefix(out.path()).unwrap();
                    found.insert((
                        name.to_string_lossy()
                            .nfc()
                            .collect::<String>()
                            .replace('\\', "/"),
                        std::fs::read_to_string(&path).unwrap(),
                    ));
                }
            }
        }
        (extracted, found)
    }

    fn pairs(files: &[(&str, &str)]) -> BTreeSet<(String, String)> {
        files
            .iter()
            .map(|(name, text)| ((*name).to_string(), (*text).to_string()))
            .collect()
    }

    #[test]
    fn names_that_windows_refuses_get_a_close_name_there_and_stay_as_they_are_elsewhere() {
        let files = [
            ("fig:1.pdf", "a"),
            ("aux.tex", "b"),
            ("CON .tex", "h"),
            ("notes./con", "c"),
            ("why?.txt", "d"),
            ("why*.txt", "e"),
            ("end ", "f"),
            ("fine.tex", "g"),
        ];
        let (extracted, found) = extract(&files, true);
        assert_eq!(
            found,
            pairs(&[
                ("fig_1.pdf", "a"),
                ("aux_.tex", "b"),
                ("CON_ .tex", "h"),
                ("notes_/con_", "c"),
                ("why_.txt", "d"),
                ("why_ 2.txt", "e"),
                ("end_", "f"),
                ("fine.tex", "g"),
            ])
        );
        assert_eq!(extracted.renamed, 7);
        let path_of = |path: &str| extracted.path_of(path);
        assert_eq!(path_of("aux.tex").as_deref(), Some("aux_.tex"));
        assert_eq!(path_of("notes.\\con").as_deref(), Some("notes_/con_"));
        assert_eq!(path_of("./fine.tex").as_deref(), Some("fine.tex"));
        assert_eq!(path_of("not there.tex").as_deref(), Some("not there.tex"));
        assert_eq!(path_of("/etc/passwd"), None);
        assert_eq!(path_of("../other/main.tex"), None);
        if cfg!(unix) {
            let (extracted, found) = extract(&files, false);
            assert_eq!((found, extracted.renamed), (pairs(&files), 0));
        }
    }

    #[test]
    fn a_renamed_chapter_never_takes_the_place_of_the_main_document() {
        for wrapper in ["", "paper/"] {
            let names = ["why?.tex", "why_.tex", "parts/why?.tex", "parts/why_.tex"]
                .map(|name| format!("{wrapper}{name}"));
            let files = names.each_ref().map(|name| (name.as_str(), name.as_str()));
            let (extracted, found) = extract(&files, true);
            for (name, text) in files {
                let inside = name.strip_prefix(wrapper).unwrap();
                let placed = extracted.path_of(inside).unwrap();
                assert!(found.contains(&(placed, text.to_string())), "{name}");
            }
            assert_eq!(extracted.path_of("why_.tex").unwrap(), "why_ 2.tex");
        }
    }

    #[test]
    fn only_one_folder_around_everything_is_taken_off() {
        for files in [
            &[("main.tex", "a")][..],
            &[("a/main.tex", "a"), ("b/main.tex", "b")],
            &[("a/main.tex", "a"), ("notes.txt", "b")],
        ] {
            assert_eq!(extract(files, false).1, pairs(files));
        }
        let wrapped = [
            ("a/", ""),
            ("a/a/main.tex", "a"),
            ("a/b.txt", "b"),
            ("__MACOSX/a/._b.txt", "junk"),
        ];
        assert_eq!(
            extract(&wrapped, false).1,
            pairs(&[("a/main.tex", "a"), ("b.txt", "b")])
        );
    }

    #[test]
    fn names_longer_than_a_disk_allows_are_cut_and_stay_apart() {
        let long = |end: &str| format!("{}{end}", "x".repeat(300));
        let names = [long("1.tex"), long("2.tex"), long("/a.txt")];
        let files = names.each_ref().map(|name| (name.as_str(), name.as_str()));
        for windows in [false, true] {
            let (extracted, found) = extract(&files, windows);
            assert_eq!((extracted.renamed, found.len()), (3, 3));
            for (name, text) in files {
                let placed = extracted.path_of(name).unwrap();
                assert!(found.contains(&(placed, text.to_string())), "{name}");
            }
        }
        let widest = format!("{}.tex", "x".repeat(251));
        let (extracted, found) =
            extract(&[(&widest, "one"), (&format!("./{widest}"), "two")], true);
        assert_eq!((extracted.renamed, found.len()), (1, 2));
        assert_eq!(extracted.path_of(&widest), Some(widest));
    }

    #[test]
    fn files_whose_names_differ_only_in_case_or_accents_all_survive() {
        let files = [
            ("Fig.png", "one"),
            ("fig.png", "two"),
            ("Data/a.txt", "three"),
            ("data/a.txt", "four"),
            ("caf\u{e9}.txt", "five"),
            ("cafe\u{301}.txt", "six"),
            ("plot", "seven"),
            ("Plot/x.txt", "eight"),
        ];
        let (extracted, found) = extract(&files, false);
        let texts = found
            .iter()
            .map(|(_, text)| text.as_str())
            .collect::<BTreeSet<_>>();
        assert_eq!(texts, files.iter().map(|(_, text)| *text).collect());
        assert!(found.contains(&("caf\u{e9}.txt".into(), "five".into())));
        assert!(found.contains(&("caf\u{e9} 2.txt".into(), "six".into())));
        assert!(extracted.renamed >= 1);
    }

    #[test]
    fn entries_never_leave_the_folder_and_windows_separators_are_understood() {
        assert_eq!(entry_path("a\\b\\c.tex").as_deref(), Some("a/b/c.tex"));
        assert_eq!(entry_path("./a//b/../c.tex").as_deref(), Some("a/c.tex"));
        for bad in [
            "../x",
            "a/../../x",
            "/etc/passwd",
            "\\\\server\\x",
            "",
            ".",
            "a\0b",
        ] {
            assert_eq!(entry_path(bad), None, "{bad:?}");
        }
        for junk in [
            "__MACOSX/main.tex",
            "figures/.DS_Store",
            ".GIT/config",
            ".oleafly/build/x.pdf",
        ] {
            assert!(is_left_out(junk), "{junk}");
        }
        assert!(!is_left_out("chapters/intro.tex"));
    }

    #[test]
    fn each_project_gets_only_its_own_entries() {
        let (_dir, archive) = archive(&[
            ("a/", ""),
            ("a/main.tex", "1"),
            ("a/sub/x.tex", "2"),
            ("ab/main.tex", "3"),
            ("deep/er/main.tex", "4"),
            ("README.md", "5"),
        ]);
        let split = archive.split(&["a".into(), "deep/er".into(), "missing".into()]);
        let names = split
            .iter()
            .map(|part| {
                part.iter()
                    .map(|(_, path, _)| path.as_str())
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        assert_eq!(
            names,
            [vec!["main.tex", "sub/x.tex"], vec!["main.tex"], vec![]]
        );
    }

    #[test]
    fn every_reader_of_an_archive_spends_the_same_budget() {
        let (_dir, path) = packed(&[
            ("a/big.csv", &"1".repeat(600)),
            ("b/big.csv", &"2".repeat(600)),
        ]);
        let mut first = ProjectArchive::open(&path).unwrap();
        let mut second = first.another_reader(&path).unwrap();
        let packed = std::fs::metadata(&path).unwrap().len();
        assert_eq!(
            first.contents.left.swap(1000, Ordering::SeqCst),
            MAX_IMPORT_BYTES + packed * MAX_GROWTH
        );
        let parts = first.split(&["a".into(), "b".into()]);
        let out = tempfile::tempdir().unwrap();
        assert!(first.extract_entries(out.path(), &parts[0], false).is_ok());
        let other = tempfile::tempdir().unwrap();
        let error = second
            .extract_entries(other.path(), &parts[1], false)
            .unwrap_err();
        assert!(error.contains("project.archive_too_large"), "{error}");
    }

    #[test]
    fn an_archive_with_too_many_entries_or_folders_in_folders_is_refused() {
        let (_dir, path) = packed(&[("a.txt", ""), ("b.txt", ""), ("c.txt", "")]);
        assert_eq!(ProjectArchive::open_within(&path, 3).unwrap().len(), 3);
        let error = ProjectArchive::open_within(&path, 2).err().unwrap();
        assert!(error.contains("project.archive_too_many_files"), "{error}");

        let nested = |depth: usize| format!("a/{}x.txt", "d/".repeat(depth - 1));
        extract(&[(&nested(MAX_WALK_DEPTH), "deep")], false);
        let (_dir, mut archive) =
            archive(&[(&nested(MAX_WALK_DEPTH + 1), "deeper"), ("b.txt", "")]);
        let out = tempfile::tempdir().unwrap();
        let entries = archive.unwrapped();
        let error = archive
            .extract_entries(out.path(), &entries, false)
            .unwrap_err();
        assert!(error.contains("project.too_deep"), "{error}");
    }

    #[test]
    fn listing_reads_only_the_start_of_a_document_and_keeps_every_folder_apart() {
        let long = "x".repeat(LISTING_HEAD_BYTES as usize + 10);
        let (_dir, mut archive) = archive(&[
            ("Notes/main.md", &long),
            ("notes/main.md", "b"),
            ("notes/data.bin", "c"),
        ]);
        let out = tempfile::tempdir().unwrap();
        let folders = archive
            .extract_heads(out.path(), |path| path.ends_with(".md"))
            .unwrap();
        let read = folders
            .iter()
            .map(|(path, folder)| {
                let text = std::fs::read_to_string(folder.join("main.md")).unwrap();
                (path.as_str(), text.len(), folder.join("data.bin").exists())
            })
            .collect::<Vec<_>>();
        assert_eq!(
            read,
            [
                ("Notes", LISTING_HEAD_BYTES as usize, false),
                ("notes", 1, false)
            ]
        );
    }
}
