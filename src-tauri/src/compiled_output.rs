use std::collections::HashMap;
use std::fs::{File, Metadata};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::SystemTime;

use crate::document_engine::fingerprint_compile_output;

const REMEMBERED_FILES: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq)]
struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
    file: Option<u64>,
}

impl Stamp {
    fn of(metadata: &Metadata) -> Self {
        Self {
            len: metadata.len(),
            modified: metadata.modified().ok(),
            file: file_number(metadata),
        }
    }
}

#[cfg(unix)]
fn file_number(metadata: &Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    Some(metadata.ino())
}

#[cfg(not(unix))]
fn file_number(_metadata: &Metadata) -> Option<u64> {
    None
}

static KNOWN: LazyLock<Mutex<HashMap<PathBuf, (Stamp, String)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn note(path: &Path, stamp: Stamp, fingerprint: &str) {
    let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
    if known.len() >= REMEMBERED_FILES && !known.contains_key(path) {
        known.clear();
    }
    known.insert(path.to_owned(), (stamp, fingerprint.to_owned()));
}

fn noted(path: &Path, stamp: &Stamp) -> Option<String> {
    KNOWN
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(path)
        .filter(|(seen, _)| seen == stamp)
        .map(|(_, fingerprint)| fingerprint.clone())
}

pub(crate) fn remember(path: &Path, fingerprint: &str) {
    if let Ok(metadata) = std::fs::metadata(path) {
        note(path, Stamp::of(&metadata), fingerprint);
    }
}

pub(crate) fn remembered(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    noted(path, &Stamp::of(&metadata))
}

pub(crate) fn fingerprint(path: &Path, bytes: &[u8]) -> String {
    let fingerprint = fingerprint_compile_output(bytes);
    remember(path, &fingerprint);
    fingerprint
}

pub(crate) fn read(path: &Path) -> std::io::Result<(Vec<u8>, String)> {
    let mut file = File::open(path)?;
    let stamp = Stamp::of(&file.metadata()?);
    let mut bytes = Vec::with_capacity(usize::try_from(stamp.len).unwrap_or(0));
    file.read_to_end(&mut bytes)?;
    let whole = bytes.len() as u64 == stamp.len;
    if let Some(fingerprint) = noted(path, &stamp).filter(|_| whole) {
        return Ok((bytes, fingerprint));
    }
    let fingerprint = fingerprint_compile_output(&bytes);
    if whole {
        note(path, stamp, &fingerprint);
    }
    Ok((bytes, fingerprint))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_remembered_file_is_read_with_its_fingerprint_until_it_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("main.pdf");
        std::fs::write(&path, b"%PDF-1.7 one").unwrap();
        remember(&path, "told");
        assert_eq!(remembered(&path).as_deref(), Some("told"));
        assert_eq!(read(&path).unwrap().1, "told");

        let replacement = dir.path().join("next.pdf");
        std::fs::write(&replacement, b"%PDF-1.7 two, longer").unwrap();
        std::fs::rename(&replacement, &path).unwrap();
        assert_eq!(remembered(&path), None);
        let (bytes, found) = read(&path).unwrap();
        assert_eq!(bytes, b"%PDF-1.7 two, longer");
        assert_eq!(found, fingerprint_compile_output(&bytes));
        assert_eq!(remembered(&path), Some(found));
    }

    #[test]
    fn an_unknown_file_is_fingerprinted_from_its_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("main.pdf");
        std::fs::write(&path, b"%PDF-1.7").unwrap();
        assert_eq!(remembered(&path), None);
        let (bytes, found) = read(&path).unwrap();
        assert_eq!(found, fingerprint_compile_output(&bytes));
        assert_eq!(fingerprint(&path, b"%PDF-1.7"), found);
        assert!(read(&dir.path().join("gone.pdf")).is_err());
    }
}
