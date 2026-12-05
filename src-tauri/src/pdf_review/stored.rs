use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use crate::document_engine::{CompileLog, CompileOptions, CompileRequest, CompileTarget};

use super::{
    read_state, review_dir, write_state, ReviewRef, StoredBuild, StoredOrigin, StoredPdf,
    STORED_PDF, STORED_SYNCTEX,
};

const SOURCE_DIR: &str = "source";
const BUILD_DIR: &str = "build";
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

struct Copy<'a> {
    overrides: &'a BTreeMap<String, Override>,
    written: BTreeSet<String>,
    files: usize,
    bytes: u64,
}

fn join(prefix: &str, name: &str) -> String {
    if prefix.is_empty() {
        name.to_owned()
    } else {
        format!("{prefix}/{name}")
    }
}

impl Copy<'_> {
    fn count(&mut self, size: u64) -> Result<(), String> {
        self.files += 1;
        self.bytes = self.bytes.saturating_add(size);
        if self.files > MAX_FILES {
            return Err("the project has too many files to build a second copy".into());
        }
        if self.bytes > MAX_BYTES {
            return Err("the project is too large to build a second copy".into());
        }
        Ok(())
    }

    fn write_override(&mut self, target: &Path, relative: &str) -> Result<(), String> {
        let Some(change) = self.overrides.get(relative) else {
            return Ok(());
        };
        self.written.insert(relative.to_owned());
        let bytes = match change {
            Override::Remove => return Ok(()),
            Override::Text(text) => text.as_bytes(),
            Override::Bytes(bytes) => bytes.as_slice(),
        };
        self.count(bytes.len() as u64)?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        std::fs::write(target, bytes).map_err(|error| error.to_string())
    }

    fn visit(&mut self, from: &Path, to: &Path, prefix: &str, depth: usize) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Ok(());
        }
        let mut names = Vec::new();
        for entry in std::fs::read_dir(from).map_err(|error| error.to_string())? {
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
            if kind.is_symlink() {
                continue;
            }
            names.push((name, kind.is_dir()));
        }
        let files: BTreeSet<&str> = names
            .iter()
            .filter(|(_, folder)| !folder)
            .map(|(name, _)| name.as_str())
            .collect();
        std::fs::create_dir_all(to).map_err(|error| error.to_string())?;
        for (name, folder) in &names {
            let relative = join(prefix, name);
            let source = from.join(name);
            let target = to.join(name);
            if *folder {
                self.visit(&source, &target, &relative, depth + 1)?;
                continue;
            }
            if self.overrides.contains_key(&relative) {
                self.write_override(&target, &relative)?;
                continue;
            }
            let sibling =
                |path: &str| files.contains(path.rsplit_once('/').map_or(path, |(_, name)| name));
            if crate::build_hygiene::is_build_artifact(&relative, sibling) {
                continue;
            }
            let metadata = std::fs::metadata(&source).map_err(|error| error.to_string())?;
            self.count(metadata.len())?;
            std::fs::copy(&source, &target).map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

pub(crate) fn materialize(
    root: &Path,
    into: &Path,
    overrides: &BTreeMap<String, Override>,
) -> Result<(), String> {
    match std::fs::remove_dir_all(into) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    let mut copy = Copy {
        overrides,
        written: BTreeSet::new(),
        files: 0,
        bytes: 0,
    };
    copy.visit(root, into, "", 0)?;
    let missing: Vec<String> = overrides
        .keys()
        .filter(|path| !copy.written.contains(*path))
        .cloned()
        .collect();
    for relative in missing {
        if relative
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
        {
            continue;
        }
        copy.write_override(&into.join(&relative), &relative)?;
    }
    Ok(())
}

fn tail(log: &str) -> String {
    let mut start = log.len().saturating_sub(LOG_TAIL);
    while !log.is_char_boundary(start) {
        start += 1;
    }
    log[start..].to_owned()
}

fn overrides_for(
    tasks: &crate::research_tasks::ResearchTaskState,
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

fn discard(source: &Path, out: &Path) {
    let _ = std::fs::remove_dir_all(source);
    let _ = std::fs::remove_dir_all(out);
}

async fn discard_later(source: PathBuf, out: PathBuf) {
    let _ = tauri::async_runtime::spawn_blocking(move || discard(&source, &out)).await;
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
    };
    write_state(dir, &stored)?;
    Ok(Some(stored))
}

pub(super) async fn build(
    app: &tauri::AppHandle,
    window: Option<String>,
    state: &crate::state::AppState,
    project_id: &str,
    review: &ReviewRef,
    main_document: &str,
) -> Result<StoredBuild, String> {
    let dir = review_dir(project_id, review)?;
    if let Some(existing) =
        read_state(&dir).filter(|existing| existing.main_document == main_document)
    {
        return Ok(StoredBuild {
            ok: true,
            stored: Some(existing),
            log: String::new(),
        });
    }
    let _guard = state.compile_lock.lock().await;
    if let Some(existing) =
        read_state(&dir).filter(|existing| existing.main_document == main_document)
    {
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
    let source = dir.join(SOURCE_DIR);
    let out = dir.join(BUILD_DIR);
    let prepared = {
        let tasks = tauri::Manager::state::<crate::research_tasks::ResearchTaskState>(app)
            .inner()
            .clone();
        let project_id = project_id.to_owned();
        let review = review.clone();
        let root = main.project_dir.clone();
        let source = source.clone();
        let out = out.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
            let overrides = overrides_for(&tasks, &project_id, &review)?;
            materialize(&root, &source, &overrides)?;
            match std::fs::remove_dir_all(&out) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string()),
            }
            std::fs::create_dir_all(&out).map_err(|error| error.to_string())
        })
        .await
        .map_err(|error| error.to_string())?
    };
    if let Err(error) = prepared {
        discard_later(source, out).await;
        return Ok(failed(error));
    }
    let options = CompileOptions {
        external_build: true,
        ..main.options.clone()
    };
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
    .await;
    let result = match result {
        Ok(result) => result,
        Err(error) => {
            discard_later(source, out).await;
            return Ok(failed(error));
        }
    };
    let pdf = main
        .engine
        .artifacts(&out, CompileTarget::Main { main_document })
        .pdf;
    let finished = {
        let dir = dir.clone();
        let main_document = main_document.to_owned();
        let side = review.stored_side();
        tauri::async_runtime::spawn_blocking(move || -> Result<Option<StoredPdf>, String> {
            let kept = keep_built(&dir, pdf.as_deref(), &source, side, main_document);
            discard(&source, &out);
            kept
        })
        .await
        .map_err(|error| error.to_string())?
    };
    match finished {
        Ok(Some(stored)) => Ok(StoredBuild {
            ok: true,
            stored: Some(stored),
            log: String::new(),
        }),
        Ok(None) => Ok(failed(tail(&result.log))),
        Err(error) => Ok(failed(error)),
    }
}
