use crate::app_error::AppError;
use oleafly_core::portable::is_windows_reserved_component;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, ErrorKind, Read as _, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use unicode_normalization::UnicodeNormalization as _;
use zip::write::SimpleFileOptions;

pub(crate) const MAX_IMPORT_ENTRIES: usize = 5000;
pub(crate) const MAX_IMPORT_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub(crate) const MAX_IMPORT_DEPTH: usize = 16;
const MAX_NAME_ATTEMPTS: usize = 10_000;
const LARGE_FILE_BYTES: u64 = 0xF000_0000;
const COMPRESSED_EXTENSIONS: [&str; 22] = [
    "7z", "avif", "bz2", "docx", "epub", "gif", "gz", "heic", "jpeg", "jpg", "m4a", "mov", "mp3",
    "mp4", "pdf", "png", "pptx", "webm", "webp", "xlsx", "xz", "zip",
];

fn not_cancelled(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::new("project.copy_cancelled").into());
    }
    Ok(())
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

    fn add_folder(
        &mut self,
        folder: &Path,
        prefix: &str,
        depth: usize,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        if depth >= crate::project::MAX_WALK_DEPTH {
            return Err(format!(
                "project archive exceeds the maximum folder depth of {}",
                crate::project::MAX_WALK_DEPTH
            ));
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
            if file_name == ".oleafly"
                || file_name == ".git"
                || oleafly_core::exclude::is_calepin_entry_name(&file_name)
            {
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
                Item::File { name, .. }
                    if manifest.is_some() && name == crate::project_location::MANIFEST_FILE => {}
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
            let name = joined(folder, crate::project_location::MANIFEST_FILE);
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

fn entry_path(name: &str) -> Option<String> {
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
    if !windows {
        return name;
    }
    let mut local: String = name
        .chars()
        .map(|character| match character {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' => '_',
            character if character.is_control() => '_',
            character => character,
        })
        .collect();
    let kept = local.trim_end_matches(['.', ' ']).len();
    if kept < local.len() {
        local.truncate(kept);
        local.push('_');
    }
    if is_windows_reserved_component(&local) {
        let stem = local.find('.').unwrap_or(local.len());
        local.insert(stem, '_');
    }
    local
}

#[derive(Debug, Default)]
pub(crate) struct Extracted {
    placed: HashMap<String, String>,
    pub(crate) renamed: usize,
}

impl Extracted {
    pub(crate) fn new_path(&self, path: &str) -> Option<String> {
        self.placed.get(path).cloned()
    }

    pub(crate) fn path_of(&self, project: &Path, path: &str) -> String {
        let below = |path: &str| path.split_once('/').map(|(_, inner)| inner.to_string());
        self.new_path(path)
            .or_else(|| project.join(path).is_file().then(|| path.to_string()))
            .or_else(|| {
                self.placed
                    .iter()
                    .find(|(from, _)| below(from).as_deref() == Some(path))
                    .and_then(|(_, to)| below(to))
            })
            .unwrap_or_else(|| path.to_string())
    }
}

struct Extraction<'a> {
    destination: &'a Path,
    windows: bool,
    folders: HashMap<String, String>,
    result: Extracted,
}

impl Extraction<'_> {
    fn first_free<T>(
        &self,
        parent: &str,
        name: &str,
        mut make: impl FnMut(&Path) -> std::io::Result<Option<T>>,
    ) -> Result<(String, T), String> {
        let name = local_name(name, self.windows);
        for attempt in 1..=MAX_NAME_ATTEMPTS {
            let candidate = joined(parent, &crate::buffer_copy::numbered_name(&name, attempt));
            let made = make(&self.destination.join(&candidate))
                .map_err(|error| format!("could not write {candidate}: {error}"))?;
            if let Some(made) = made {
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
        let (placed, ()) =
            self.first_free(&parent, name, |path| match std::fs::create_dir(path) {
                Ok(()) => Ok(Some(())),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                    Ok(path.is_dir().then_some(()))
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
        if placed != path {
            self.result.renamed += usize::from(placed != path.nfc().collect::<String>());
            self.result.placed.insert(path.to_string(), placed);
        }
        Ok(file)
    }
}

pub(crate) type ZipEntry = (usize, String, bool);

pub(crate) struct ProjectArchive {
    zip: zip::ZipArchive<BufReader<File>>,
    entries: Vec<ZipEntry>,
}

impl ProjectArchive {
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|error| format!("failed to open archive: {error}"))?;
        let zip = zip::ZipArchive::new(BufReader::new(file))
            .map_err(|error| format!("not a readable ZIP: {error}"))?;
        let entries = (0..zip.len())
            .filter_map(|index| {
                let name = zip.name_for_index(index)?.ok()?;
                let folder = name.ends_with(['/', '\\']);
                let path = entry_path(&name).filter(|path| !is_left_out(path))?;
                Some((index, path, folder))
            })
            .collect();
        Ok(Self { zip, entries })
    }

    pub(crate) fn paths(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().map(|(_, path, _)| path.as_str())
    }

    pub(crate) fn read(&mut self, wanted: &str, limit: u64) -> Result<Option<Vec<u8>>, String> {
        let Some(index) = self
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
        let Some(index) = self.zip.index_for_name(name) else {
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

    pub(crate) fn extract(
        &mut self,
        destination: &Path,
        place: impl Fn(&str) -> Option<String>,
    ) -> Result<Extracted, String> {
        let wanted = self
            .entries
            .iter()
            .filter_map(|(index, path, folder)| Some((*index, place(path)?, *folder)))
            .collect::<Vec<_>>();
        self.extract_entries(destination, &wanted, cfg!(windows))
    }

    pub(crate) fn extract_entries(
        &mut self,
        destination: &Path,
        wanted: &[ZipEntry],
        windows: bool,
    ) -> Result<Extracted, String> {
        if wanted.len() > MAX_IMPORT_ENTRIES {
            return Err(format!(
                "archive has too many entries ({} > {MAX_IMPORT_ENTRIES})",
                wanted.len()
            ));
        }
        let mut extraction = Extraction {
            destination,
            windows,
            folders: HashMap::new(),
            result: Extracted::default(),
        };
        let mut left = MAX_IMPORT_BYTES;
        for (index, path, folder) in wanted {
            if path.split('/').count() > MAX_IMPORT_DEPTH {
                continue;
            }
            if *folder {
                extraction.folder(path)?;
                continue;
            }
            let entry = self
                .zip
                .by_index(*index)
                .map_err(|error| error.to_string())?;
            let mut output = extraction.file(path)?;
            let copied = std::io::copy(&mut entry.take(left + 1), &mut output)
                .map_err(|error| error.to_string())?;
            left = left
                .checked_sub(copied)
                .ok_or("archive is larger than the 2 GB import limit")?;
        }
        Ok(extraction.result)
    }

    pub(crate) fn split(&self, folders: &[String]) -> Vec<Vec<ZipEntry>> {
        let wanted = folders
            .iter()
            .enumerate()
            .map(|(index, folder)| (folder.as_str(), index))
            .collect::<HashMap<_, _>>();
        let mut parts = vec![Vec::new(); folders.len()];
        for (index, path, folder) in &self.entries {
            let inside = path
                .match_indices('/')
                .find_map(|(at, _)| Some((*wanted.get(&path[..at])?, &path[at + 1..])));
            if let Some((part, inner)) = inside {
                parts[part].push((*index, inner.to_string(), *folder));
            }
        }
        parts
    }
}

pub(crate) fn extract_all(archive: &Path, destination: &Path) -> Result<Extracted, String> {
    ProjectArchive::open(archive)?.extract(destination, |path| Some(path.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn archive(files: &[(&str, &str)]) -> (tempfile::TempDir, ProjectArchive) {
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
        let archive = ProjectArchive::open(&path).unwrap();
        (dir, archive)
    }

    fn extract(
        files: &[(&str, &str)],
        windows: bool,
    ) -> (tempfile::TempDir, Extracted, BTreeSet<(String, String)>) {
        let (_source, mut archive) = archive(files);
        let out = tempfile::tempdir().unwrap();
        let entries = archive.entries.clone();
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
        (out, extracted, found)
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
            ("notes./con", "c"),
            ("why?.txt", "d"),
            ("why*.txt", "e"),
            ("end ", "f"),
            ("fine.tex", "g"),
        ];
        let (out, extracted, found) = extract(&files, true);
        assert_eq!(
            found,
            pairs(&[
                ("fig_1.pdf", "a"),
                ("aux_.tex", "b"),
                ("notes_/con_", "c"),
                ("why_.txt", "d"),
                ("why_ 2.txt", "e"),
                ("end_", "f"),
                ("fine.tex", "g"),
            ])
        );
        assert_eq!(extracted.renamed, 6);
        let path_of = |path: &str| extracted.path_of(out.path(), path);
        assert_eq!(path_of("aux.tex"), "aux_.tex");
        assert_eq!(path_of("con"), "con_");
        assert_eq!(path_of("fine.tex"), "fine.tex");
        if cfg!(unix) {
            let (_out, extracted, found) = extract(&files, false);
            assert_eq!((found, extracted.renamed), (pairs(&files), 0));
        }
    }

    #[test]
    fn a_renamed_chapter_never_takes_the_place_of_the_main_document() {
        let files = [
            ("why_.tex", "a"),
            ("parts/why?.tex", "b"),
            ("parts/why_.tex", "c"),
        ];
        let (out, extracted, _) = extract(&files, true);
        assert_eq!(extracted.path_of(out.path(), "why_.tex"), "why_.tex");
        assert_eq!(
            extracted.new_path("parts/why_.tex").as_deref(),
            Some("parts/why_ 2.tex")
        );
        let files = [("wrap/aux.tex", "a")];
        let (out, extracted, _) = extract(&files, true);
        assert_eq!(extracted.path_of(out.path(), "aux.tex"), "aux_.tex");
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
        let (_out, extracted, found) = extract(&files, false);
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
        assert_eq!(local_name("C:", true), "C_");
        assert_eq!(local_name("...", true), "_");
        assert_eq!(local_name("COM1.foo.tex", true), "COM1_.foo.tex");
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
    fn a_project_with_too_many_files_is_refused_without_touching_the_limit_of_others() {
        let many = (0..=MAX_IMPORT_ENTRIES)
            .map(|index| (index, format!("{index}.txt"), false))
            .collect::<Vec<_>>();
        let (_dir, mut archive) = archive(&[("a.txt", "")]);
        let out = tempfile::tempdir().unwrap();
        let error = archive
            .extract_entries(out.path(), &many, false)
            .unwrap_err();
        assert!(error.contains("too many entries"), "{error}");
    }
}
