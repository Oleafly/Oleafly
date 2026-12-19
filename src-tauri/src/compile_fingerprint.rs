use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, UNIX_EPOCH};

pub const FINGERPRINT_VERSION: u32 = 1;

pub const PERSIST_QUIET: Duration = Duration::from_millis(1_500);

const MAX_SOURCE_FILES: usize = 10_000;
const MAX_SOURCE_BYTES: u64 = 256 * 1024 * 1024;

const SUPERSEDED: &str = "a newer compile replaced this output";
const TOO_LARGE: &str = "the project is too large to fingerprint";
const CHANGED: &str = "a source changed while the project compiled";
const DIFFERENT: &str = "a source differs from the fingerprint";

static PENDING_PERSISTS: LazyLock<Mutex<HashMap<String, u64>>> = LazyLock::new(Default::default);
static PERSIST_TICKETS: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompileFingerprint {
    pub version: u32,
    pub main_document: String,
    pub engine_id: String,
    pub output_id: String,
    pub output_revision: u64,
    pub compiled_at_ms: u64,
    pub sources: BTreeMap<String, String>,
}

pub fn fingerprint_path(project_root: &Path) -> PathBuf {
    project_root
        .join(".oleafly")
        .join("build")
        .join("fingerprint.json")
}

fn pending_persists() -> MutexGuard<'static, HashMap<String, u64>> {
    PENDING_PERSISTS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

pub fn claim_persist(project_id: &str) -> u64 {
    let ticket = PERSIST_TICKETS.fetch_add(1, Ordering::SeqCst) + 1;
    pending_persists().insert(project_id.to_owned(), ticket);
    ticket
}

pub fn persist_is_current(project_id: &str, ticket: u64) -> bool {
    pending_persists().get(project_id) == Some(&ticket)
}

pub fn release_persist(project_id: &str, ticket: u64) {
    let mut pending = pending_persists();
    if pending.get(project_id) == Some(&ticket) {
        pending.remove(project_id);
    }
}

pub fn cancel_persist(project_id: &str) {
    pending_persists().remove(project_id);
}

struct SourceWalk<'a> {
    files: usize,
    bytes: u64,
    compiled_from_ns: Option<i64>,
    current: &'a dyn Fn() -> bool,
}

impl<'a> SourceWalk<'a> {
    fn new(compiled_from_ns: Option<i64>, current: &'a dyn Fn() -> bool) -> Self {
        SourceWalk {
            files: 0,
            bytes: 0,
            compiled_from_ns,
            current,
        }
    }

    fn admit(&mut self, metadata: &std::fs::Metadata, read: bool) -> Result<(), String> {
        if !(self.current)() {
            return Err(SUPERSEDED.into());
        }
        self.files += 1;
        if read {
            self.bytes = self.bytes.saturating_add(metadata.len());
        }
        if self.files > MAX_SOURCE_FILES || self.bytes > MAX_SOURCE_BYTES {
            return Err(TOO_LARGE.into());
        }
        Ok(())
    }

    fn settled(&self, metadata: &std::fs::Metadata) -> Result<(), String> {
        match self.compiled_from_ns {
            Some(started) if written_at_or_after(metadata, started) => Err(CHANGED.into()),
            _ => Ok(()),
        }
    }
}

fn written_at_or_after(metadata: &std::fs::Metadata, started_ns: i64) -> bool {
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .and_then(|elapsed| i64::try_from(elapsed.as_nanos()).ok());
    modified.is_none_or(|modified| modified.saturating_add(timestamp_step(modified)) >= started_ns)
}

fn timestamp_step(modified_ns: i64) -> i64 {
    if modified_ns % 1_000_000_000 == 0 {
        2_000_000_000
    } else if modified_ns % 10_000_000 == 0 {
        10_000_000
    } else {
        0
    }
}

fn walk_sources(
    root: &Path,
    dir: &Path,
    walk: &mut SourceWalk,
    visit: &mut dyn FnMut(String, String) -> Result<(), String>,
) -> Result<(), String> {
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name == ".oleafly" || name == ".git" {
            continue;
        }
        let path = entry.path();
        let meta = std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            walk_sources(root, &path, walk, visit)?;
            continue;
        }
        let placeholder = crate::cloud_files::is_placeholder(&path, &meta);
        walk.admit(&meta, !placeholder)?;
        let hash = if placeholder {
            walk.settled(&meta)?;
            placeholder_hash(&meta)
        } else {
            let hash = stream_sha256(&path)?;
            if walk.compiled_from_ns.is_some() {
                walk.settled(&std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?)?;
            }
            hash
        };
        visit(relative_slash(root, &path)?, hash)?;
    }
    Ok(())
}

fn hashes_within(root: &Path, walk: &mut SourceWalk) -> Result<BTreeMap<String, String>, String> {
    let mut hashes = BTreeMap::new();
    walk_sources(root, root, walk, &mut |path, hash| {
        hashes.insert(path, hash);
        Ok(())
    })?;
    Ok(hashes)
}

fn sources_match(root: &Path, expected: &BTreeMap<String, String>) -> bool {
    let always = || true;
    let mut walk = SourceWalk::new(None, &always);
    let mut seen = 0usize;
    let matched = walk_sources(root, root, &mut walk, &mut |path, hash| {
        if expected.get(&path) != Some(&hash) {
            return Err(DIFFERENT.into());
        }
        seen += 1;
        Ok(())
    });
    matched.is_ok() && seen == expected.len()
}

fn relative_slash(root: &Path, path: &Path) -> Result<String, String> {
    Ok(path
        .strip_prefix(root)
        .map_err(|e| e.to_string())?
        .components()
        .map(|component| component.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/"))
}

fn placeholder_hash(metadata: &std::fs::Metadata) -> String {
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |elapsed| elapsed.as_millis());
    format!("placeholder:{}:{modified}", metadata.len())
}

pub fn write_fingerprint(
    project_root: &Path,
    fingerprint: &CompileFingerprint,
) -> Result<(), String> {
    let path = fingerprint_path(project_root);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(fingerprint).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

pub fn validate_fingerprint(
    project_root: &Path,
    current_main_document: &str,
    current_engine_id: &str,
) -> Option<CompileFingerprint> {
    let bytes = std::fs::read(fingerprint_path(project_root)).ok()?;
    let fingerprint: CompileFingerprint = serde_json::from_slice(&bytes).ok()?;
    if fingerprint.version != FINGERPRINT_VERSION
        || fingerprint.main_document != current_main_document
        || fingerprint.engine_id != current_engine_id
    {
        return None;
    }
    sources_match(project_root, &fingerprint.sources).then_some(fingerprint)
}

fn stream_sha256(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

pub fn write_compile_log(project_root: &Path, log: &str) -> Result<(), String> {
    let path = compile_log_path(project_root);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, log).map_err(|e| e.to_string())
}

pub fn read_compile_log(project_root: &Path) -> String {
    std::fs::read_to_string(compile_log_path(project_root)).unwrap_or_default()
}

pub struct CompiledOutput<'a> {
    pub main_document: &'a str,
    pub engine_id: &'a str,
    pub output_id: &'a str,
    pub output_revision: u64,
    pub compiled_at_ms: u64,
    pub started_ns: i64,
    pub log: &'a str,
}

pub fn persist_after_compile(
    project_root: &Path,
    compiled: &CompiledOutput,
    current: &dyn Fn() -> bool,
) -> Result<(), String> {
    let mut walk = SourceWalk::new(Some(compiled.started_ns), current);
    let sources = match hashes_within(project_root, &mut walk) {
        Ok(sources) if current() => sources,
        Ok(_) => return Err(SUPERSEDED.into()),
        Err(error) => {
            if error != SUPERSEDED && current() {
                let _ = std::fs::remove_file(fingerprint_path(project_root));
            }
            return Err(error);
        }
    };
    write_compile_log(project_root, compiled.log)?;
    write_fingerprint(
        project_root,
        &CompileFingerprint {
            version: FINGERPRINT_VERSION,
            main_document: compiled.main_document.to_string(),
            engine_id: compiled.engine_id.to_string(),
            output_id: compiled.output_id.to_string(),
            output_revision: compiled.output_revision,
            compiled_at_ms: compiled.compiled_at_ms,
            sources,
        },
    )
}

pub fn validated_with_log(
    project_root: &Path,
    current_main_document: &str,
    current_engine_id: &str,
) -> Option<(String, CompileFingerprint)> {
    validate_fingerprint(project_root, current_main_document, current_engine_id)
        .map(|record| (read_compile_log(project_root), record))
}

fn compile_log_path(project_root: &Path) -> PathBuf {
    project_root
        .join(".oleafly")
        .join("build")
        .join("compile-log.txt")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn compiled(started_ns: i64) -> CompiledOutput<'static> {
        CompiledOutput {
            main_document: "main.tex",
            engine_id: "latex",
            output_id: "pdf-v1:9:aa",
            output_revision: 7,
            compiled_at_ms: 1_234,
            started_ns,
            log: "the log",
        }
    }

    fn after_every_write() -> i64 {
        let later = std::time::SystemTime::now() + Duration::from_secs(3);
        i64::try_from(later.duration_since(UNIX_EPOCH).unwrap().as_nanos()).unwrap()
    }

    fn source_hashes(root: &Path) -> BTreeMap<String, String> {
        let always = || true;
        hashes_within(root, &mut SourceWalk::new(None, &always)).unwrap()
    }

    #[test]
    fn persist_after_compile_round_trips_through_validated_with_log() {
        let root = test_root("persist-roundtrip");

        persist_after_compile(&root, &compiled(after_every_write()), &|| true).unwrap();

        let (log, record) = validated_with_log(&root, "main.tex", "latex")
            .expect("unchanged sources must validate");
        assert_eq!(log, "the log");
        assert_eq!(record.output_revision, 7);
        assert_eq!(record.output_id, "pdf-v1:9:aa");

        std::fs::write(root.join("main.tex"), "edited").unwrap();
        assert!(
            validated_with_log(&root, "main.tex", "latex").is_none(),
            "an edit after persisting must invalidate"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_compile_log_round_trips_beside_the_fingerprint() {
        let root = test_root("log-roundtrip");

        assert_eq!(read_compile_log(&root), "", "missing log must read empty");
        write_compile_log(&root, "This is pdfTeX\nOutput written on main.pdf").unwrap();
        assert_eq!(
            read_compile_log(&root),
            "This is pdfTeX\nOutput written on main.pdf"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_cloud_placeholder_is_fingerprinted_by_size_without_reading_it() {
        let root = test_root("placeholder");
        let evicted = root.join("sections/intro.tex");
        crate::cloud_files::test_support::mark(&evicted);

        let hashes = source_hashes(&root);
        std::fs::remove_dir_all(&root).unwrap();

        assert!(
            hashes["sections/intro.tex"].starts_with("placeholder:5:"),
            "{}",
            hashes["sections/intro.tex"]
        );
        assert_eq!(hashes["main.tex"].len(), 64);
    }

    fn test_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("oleafly-fp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("sections")).unwrap();
        std::fs::write(root.join("main.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(root.join("sections/intro.tex"), "intro").unwrap();
        root
    }

    fn record(root: &Path) -> CompileFingerprint {
        CompileFingerprint {
            version: FINGERPRINT_VERSION,
            main_document: "main.tex".into(),
            engine_id: "latex".into(),
            output_id: "pdf-v1:10:abc".into(),
            output_revision: 4,
            compiled_at_ms: 1_000,
            sources: source_hashes(root),
        }
    }

    #[test]
    fn a_written_fingerprint_validates_while_sources_are_unchanged() {
        let root = test_root("roundtrip");
        write_fingerprint(&root, &record(&root)).unwrap();

        let validated = validate_fingerprint(&root, "main.tex", "latex").unwrap();

        assert_eq!(validated.output_id, "pdf-v1:10:abc");
        assert_eq!(validated.output_revision, 4);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_edited_source_invalidates_the_fingerprint() {
        let root = test_root("edited");
        write_fingerprint(&root, &record(&root)).unwrap();

        std::fs::write(root.join("sections/intro.tex"), "intro edited").unwrap();

        assert!(validate_fingerprint(&root, "main.tex", "latex").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_added_source_invalidates_the_fingerprint() {
        let root = test_root("added");
        write_fingerprint(&root, &record(&root)).unwrap();

        std::fs::write(root.join("new.tex"), "new file").unwrap();

        assert!(validate_fingerprint(&root, "main.tex", "latex").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_removed_source_invalidates_the_fingerprint() {
        let root = test_root("removed");
        write_fingerprint(&root, &record(&root)).unwrap();

        std::fs::remove_file(root.join("sections/intro.tex")).unwrap();

        assert!(validate_fingerprint(&root, "main.tex", "latex").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_different_main_document_or_engine_invalidates_the_fingerprint() {
        let root = test_root("identity");
        write_fingerprint(&root, &record(&root)).unwrap();

        assert!(validate_fingerprint(&root, "other.tex", "latex").is_none());
        assert!(validate_fingerprint(&root, "main.tex", "typst").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn build_artifacts_and_git_internals_do_not_affect_the_fingerprint() {
        let root = test_root("internals");
        write_fingerprint(&root, &record(&root)).unwrap();

        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join(".git/HEAD"), "ref").unwrap();
        std::fs::write(
            root.join(".oleafly").join("build").join("document.pdf"),
            "pdf bytes",
        )
        .unwrap();

        assert!(validate_fingerprint(&root, "main.tex", "latex").is_some());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_source_written_after_the_compile_started_keeps_the_output_unfingerprinted() {
        let root = test_root("changed-while-compiling");
        write_fingerprint(&root, &record(&root)).unwrap();

        let persisted = persist_after_compile(&root, &compiled(1), &|| true);

        assert_eq!(persisted.unwrap_err(), CHANGED);
        assert!(!fingerprint_path(&root).exists());
        assert!(validate_fingerprint(&root, "main.tex", "latex").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_superseded_compile_writes_nothing_and_keeps_the_last_fingerprint() {
        let root = test_root("superseded");
        write_fingerprint(&root, &record(&root)).unwrap();

        let persisted = persist_after_compile(&root, &compiled(after_every_write()), &|| false);

        assert_eq!(persisted.unwrap_err(), SUPERSEDED);
        let kept = validate_fingerprint(&root, "main.tex", "latex").unwrap();
        assert_eq!(kept.output_id, "pdf-v1:10:abc");
        assert_eq!(read_compile_log(&root), "");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_the_newest_claim_for_a_project_may_persist() {
        let first = claim_persist("fp-claims");
        let second = claim_persist("fp-claims");
        let other = claim_persist("fp-claims-other");

        assert!(!persist_is_current("fp-claims", first));
        assert!(persist_is_current("fp-claims", second));
        release_persist("fp-claims", first);
        assert!(persist_is_current("fp-claims", second));
        cancel_persist("fp-claims");
        assert!(!persist_is_current("fp-claims", second));
        assert!(persist_is_current("fp-claims-other", other));
        release_persist("fp-claims-other", other);
        assert!(!persist_is_current("fp-claims-other", other));
    }

    #[test]
    fn whole_second_and_ten_millisecond_times_allow_for_coarse_file_clocks() {
        assert_eq!(timestamp_step(1_700_000_000_000_000_000), 2_000_000_000);
        assert_eq!(timestamp_step(1_700_000_000_120_000_000), 10_000_000);
        assert_eq!(timestamp_step(1_700_000_000_123_456_789), 0);
    }

    #[test]
    fn a_missing_record_validates_as_none() {
        let root = test_root("missing");

        assert!(validate_fingerprint(&root, "main.tex", "latex").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
