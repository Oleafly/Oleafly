use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use sha2::{Digest as _, Sha256};

use crate::document_engine::{CompileLog, CompileOptions, CompileRequest, CompileTarget};
use crate::research_tasks::ResearchTaskState;

use super::{
    live_review_dir, read_state, review_dir, write_state, ReviewRef, StoredBuild, StoredOrigin,
    StoredPdf, STORED_PDF, STORED_SYNCTEX,
};

pub(super) const SOURCE_DIR: &str = "source";
pub(super) const BUILD_DIR: &str = "build";
const MAX_FILES: usize = 20_000;
const MAX_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_DEPTH: usize = oleafly_core::MAX_DISCOVERY_DEPTH;
const LOG_TAIL: usize = 6_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Override {
    Text(String),
    Bytes(Vec<u8>),
    Remove,
}

fn join(prefix: &str, name: &str) -> String {
    if prefix.is_empty() {
        name.to_owned()
    } else {
        format!("{prefix}/{name}")
    }
}

struct Planned {
    source: PathBuf,
    len: u64,
    modified: Option<SystemTime>,
}

struct Plan {
    root: PathBuf,
    files: BTreeMap<String, Planned>,
    links: Vec<(String, String)>,
    open: Vec<PathBuf>,
    count: usize,
    bytes: u64,
}

impl Plan {
    fn of(root: &Path) -> Result<Self, String> {
        let root = root.canonicalize().map_err(|error| error.to_string())?;
        let mut plan = Self {
            open: vec![root.clone()],
            root,
            files: BTreeMap::new(),
            links: Vec::new(),
            count: 0,
            bytes: 0,
        };
        plan.visit("")?;
        Ok(plan)
    }

    fn count(&mut self, size: u64) -> Result<(), String> {
        self.count += 1;
        self.bytes = self.bytes.saturating_add(size);
        if self.count > MAX_FILES {
            return Err("the project has too many files to build a second copy".into());
        }
        if self.bytes > MAX_BYTES {
            return Err("the project is too large to build a second copy".into());
        }
        Ok(())
    }

    fn visit(&mut self, prefix: &str) -> Result<(), String> {
        let Some(from) = self.open.last().cloned() else {
            return Ok(());
        };
        if self.open.len() > MAX_DEPTH + 1 {
            return Ok(());
        }
        let mut found = Vec::new();
        for entry in std::fs::read_dir(&from).map_err(|error| error.to_string())? {
            let entry = entry.map_err(|error| error.to_string())?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if oleafly_core::exclude::is_capture_excluded_component(&name) {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let source = if kind.is_symlink() {
                let Some(target) = self.follow(&entry.path(), &join(prefix, &name)) else {
                    continue;
                };
                self.count(0)?;
                target
            } else {
                entry.path()
            };
            let metadata = std::fs::metadata(&source).map_err(|error| error.to_string())?;
            found.push((name, source, metadata));
        }
        let files: BTreeSet<&str> = found
            .iter()
            .filter(|(_, _, metadata)| metadata.is_file())
            .map(|(name, _, _)| name.as_str())
            .collect();
        let sibling =
            |path: &str| files.contains(path.rsplit_once('/').map_or(path, |(_, name)| name));
        for (name, source, metadata) in &found {
            let relative = join(prefix, name);
            if metadata.is_dir() {
                self.open.push(source.clone());
                self.visit(&relative)?;
                self.open.pop();
            } else if metadata.is_file()
                && !crate::build_hygiene::is_build_artifact(&relative, sibling)
            {
                self.count(metadata.len())?;
                self.files.insert(
                    relative,
                    Planned {
                        source: source.clone(),
                        len: metadata.len(),
                        modified: metadata.modified().ok(),
                    },
                );
            }
        }
        Ok(())
    }

    fn follow(&mut self, link: &Path, shown: &str) -> Option<PathBuf> {
        let target = link.canonicalize().ok()?;
        let mut real = String::new();
        for part in target.strip_prefix(&self.root).ok()? {
            let part = part.to_str()?;
            if oleafly_core::exclude::is_capture_excluded_component(part) {
                return None;
            }
            real = join(&real, part);
        }
        if self.open.contains(&target) {
            return None;
        }
        self.links.push((shown.to_owned(), real));
        Some(target)
    }

    fn places(&self, path: &str) -> Vec<String> {
        let linked = self.links.iter().filter_map(|(shown, real)| {
            let rest = path.strip_prefix(real.as_str())?;
            (rest.is_empty() || rest.starts_with('/')).then(|| format!("{shown}{rest}"))
        });
        std::iter::once(path.to_owned()).chain(linked).collect()
    }

    fn replace<'a>(
        &mut self,
        overrides: &'a BTreeMap<String, Override>,
    ) -> Result<Vec<(String, &'a [u8])>, String> {
        let mut written = Vec::new();
        for (path, change) in overrides {
            if path
                .split('/')
                .any(|part| part.is_empty() || part == "." || part == "..")
            {
                continue;
            }
            for place in self.places(path) {
                self.files.remove(&place);
                let bytes = match change {
                    Override::Remove => continue,
                    Override::Text(text) => text.as_bytes(),
                    Override::Bytes(bytes) => bytes.as_slice(),
                };
                self.count(bytes.len() as u64)?;
                written.push((place, bytes));
            }
        }
        Ok(written)
    }
}

fn placed(into: &Path, relative: &str) -> Result<PathBuf, String> {
    let target = into.join(relative);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    Ok(target)
}

pub(crate) fn materialize(
    root: &Path,
    into: &Path,
    overrides: &BTreeMap<String, Override>,
) -> Result<(), String> {
    clear(into)?;
    let mut plan = Plan::of(root)?;
    let written = plan.replace(overrides)?;
    for (relative, file) in &plan.files {
        std::fs::copy(&file.source, placed(into, relative)?).map_err(|error| error.to_string())?;
    }
    for (relative, bytes) in written {
        std::fs::write(placed(into, &relative)?, bytes).map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn clear(folder: &Path) -> Result<(), String> {
    match std::fs::remove_dir_all(folder) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    std::fs::create_dir_all(folder).map_err(|error| error.to_string())
}

pub(super) fn fingerprint(
    root: &Path,
    ignored: &str,
    overrides: &BTreeMap<String, Override>,
) -> Result<String, String> {
    let mut hash = Sha256::new();
    for (path, file) in Plan::of(root)?
        .files
        .iter()
        .filter(|(path, _)| path.as_str() != ignored)
    {
        let modified = file
            .modified
            .and_then(|modified| modified.duration_since(SystemTime::UNIX_EPOCH).ok())
            .unwrap_or_default();
        hash.update(format!("{path}\0{}\0{}\n", file.len, modified.as_nanos()));
    }
    for (path, change) in overrides {
        let (kind, bytes) = match change {
            Override::Remove => ("removed", [].as_slice()),
            Override::Text(text) => ("written", text.as_bytes()),
            Override::Bytes(bytes) => ("written", bytes.as_slice()),
        };
        hash.update(format!("{path}\0{kind}\0{}\n", bytes.len()));
        hash.update(bytes);
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn task_fingerprint(
    project_id: &str,
    overrides: &BTreeMap<String, Override>,
) -> Result<String, String> {
    let location = crate::project_location::locate(project_id)?;
    let manifest = crate::project_location::MANIFEST_FILE;
    let ignored = if crate::project_manifest::location_root_file_is_managed(&location, manifest) {
        manifest
    } else {
        ""
    };
    fingerprint(&location.root, ignored, overrides)
}

pub(super) fn current(
    tasks: &ResearchTaskState,
    project_id: &str,
    review: &ReviewRef,
) -> Result<Option<StoredPdf>, String> {
    let Some(stored) = read_state(&review_dir(project_id, review)?) else {
        return Ok(None);
    };
    let outdated = matches!(review, ReviewRef::Task { .. })
        && overrides_for(tasks, project_id, review)
            .and_then(|overrides| task_fingerprint(project_id, &overrides))
            .is_ok_and(|fingerprint| stored.fingerprint != Some(fingerprint));
    Ok((!outdated).then_some(stored))
}

fn tail(log: &str) -> String {
    let mut start = log.len().saturating_sub(LOG_TAIL);
    while !log.is_char_boundary(start) {
        start += 1;
    }
    log[start..].to_owned()
}

fn overrides_for(
    tasks: &ResearchTaskState,
    project_id: &str,
    review: &ReviewRef,
) -> Result<BTreeMap<String, Override>, String> {
    match review {
        ReviewRef::Turn { snapshot_id } => {
            crate::agent_turns::before_overrides(project_id, snapshot_id)
        }
        ReviewRef::Task {
            task_id,
            generation,
        } => crate::research_tasks::review::proposal_overrides(
            tasks,
            project_id,
            task_id,
            *generation,
        ),
    }
}

fn discard(dir: &Path) {
    for folder in [SOURCE_DIR, BUILD_DIR] {
        let _ = std::fs::remove_dir_all(dir.join(folder));
    }
    let _ = std::fs::remove_dir(dir);
}

pub(super) fn review_options(review: &ReviewRef, options: &CompileOptions) -> CompileOptions {
    CompileOptions {
        external_build: true,
        allow_shell_escape: options.allow_shell_escape && matches!(review, ReviewRef::Turn { .. }),
        latex_recipe: crate::latex_build::code_only(options.latex_recipe.as_ref()),
        ..options.clone()
    }
}

fn failed(log: impl Into<String>) -> StoredBuild {
    StoredBuild {
        ok: false,
        stored: None,
        log: log.into(),
    }
}

fn keep_built(
    dir: &Path,
    pdf: Option<&Path>,
    source: &Path,
    side: super::Side,
    main_document: String,
    fingerprint: Option<String>,
) -> Result<Option<StoredPdf>, String> {
    let Some(pdf) = pdf.filter(|pdf| crate::document_engine::complete_pdf_file(pdf)) else {
        return Ok(None);
    };
    super::copy_file(pdf, &dir.join(STORED_PDF))?;
    let synctex = pdf.with_file_name(format!(
        "{}.synctex.gz",
        oleafly_core::engine_spec::ENTRY_STEM
    ));
    let has_synctex =
        synctex.is_file() && super::copy_file(&synctex, &dir.join(STORED_SYNCTEX)).is_ok();
    let size = std::fs::metadata(dir.join(STORED_PDF))
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    let stored = StoredPdf {
        side,
        origin: StoredOrigin::Built,
        main_document,
        roots: oleafly_doctools::synctex::project_roots(source),
        synctex: has_synctex,
        size,
        fingerprint,
    };
    write_state(dir, &stored)?;
    Ok(Some(stored))
}

struct Built {
    pdf: Option<PathBuf>,
    log: String,
    fingerprint: Option<String>,
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    super::blocking(work).await?
}

async fn assemble(
    app: &tauri::AppHandle,
    window: Option<String>,
    project_id: &str,
    review: &ReviewRef,
    main_document: &str,
    main: crate::commands::MainCompile,
    dir: &Path,
) -> Result<Built, String> {
    let source = dir.join(SOURCE_DIR);
    let out = dir.join(BUILD_DIR);
    let fingerprint = {
        let tasks = tauri::Manager::state::<ResearchTaskState>(app)
            .inner()
            .clone();
        let project_id = project_id.to_owned();
        let review = review.clone();
        let root = main.project_dir.clone();
        let source = source.clone();
        let out = out.clone();
        blocking(move || {
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
            let overrides = overrides_for(&tasks, &project_id, &review)?;
            let fingerprint = match review {
                ReviewRef::Turn { .. } => None,
                ReviewRef::Task { .. } => Some(task_fingerprint(&project_id, &overrides)?),
            };
            materialize(&root, &source, &overrides)?;
            clear(&out)?;
            Ok(fingerprint)
        })
        .await?
    };
    let options = review_options(review, &main.options);
    let target = CompileTarget::Main { main_document };
    let mut spec = crate::document_engine::prepare_compile_spec(
        main.engine.id(),
        out.clone(),
        source.clone(),
        target,
        options.clone(),
    )
    .await?;
    if let Some(search) = main.location.compile_search_dir(main_document) {
        if let Ok(relative) = search.strip_prefix(&main.project_dir) {
            spec = crate::document_engine::place_in_compile_directory(
                main.engine.id(),
                spec,
                &source,
                &source.join(relative),
            )?;
        }
    }
    let spec = crate::document_engine::with_latex_recipe(spec, main_document, &source, &options)?;
    let result = crate::document_engine::compile(CompileRequest {
        log: CompileLog::new(app, "pdf-review:log", window),
        engine: main.engine,
        out_dir: &out,
        project_dir: &source,
        target,
        options,
        cancel: None,
        prepared_spec: Some(spec),
    })
    .await?;
    Ok(Built {
        pdf: main.engine.artifacts(&out, target).pdf,
        log: result.log,
        fingerprint,
    })
}

pub(super) async fn build(
    app: &tauri::AppHandle,
    window: Option<String>,
    state: &crate::state::AppState,
    project_id: &str,
    review: &ReviewRef,
    main_document: &str,
) -> Result<StoredBuild, String> {
    let dir = live_review_dir(project_id, review)?;
    let _guard = state.compile_lock.lock().await;
    let existing = {
        let tasks = tauri::Manager::state::<ResearchTaskState>(app)
            .inner()
            .clone();
        let (project_id, review) = (project_id.to_owned(), review.clone());
        blocking(move || current(&tasks, &project_id, &review)).await?
    };
    if let Some(existing) = existing.filter(|existing| existing.main_document == main_document) {
        return Ok(StoredBuild {
            ok: true,
            stored: Some(existing),
            log: String::new(),
        });
    }
    let main = crate::commands::MainCompile::prepare(
        project_id,
        main_document,
        None,
        CompileOptions::default(),
    )
    .await?;
    let built = assemble(app, window, project_id, review, main_document, main, &dir).await;
    let project_id = project_id.to_owned();
    let review = review.clone();
    let main_document = main_document.to_owned();
    blocking(move || {
        let kept = built.and_then(|built| {
            live_review_dir(&project_id, &review)?;
            let stored = keep_built(
                &dir,
                built.pdf.as_deref(),
                &dir.join(SOURCE_DIR),
                review.stored_side(),
                main_document,
                built.fingerprint,
            )?;
            Ok((stored, built.log))
        });
        discard(&dir);
        Ok(match kept {
            Ok((Some(stored), _)) => StoredBuild {
                ok: true,
                stored: Some(stored),
                log: String::new(),
            },
            Ok((None, log)) => failed(tail(&log)),
            Err(error) => failed(error),
        })
    })
    .await
}
