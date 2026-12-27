//! Runs LaTeX projects through the live preview and through Tectonic, and
//! writes one JSON line for each. It drives the same session the app does.
//!
//! check_templates ENGINE PACK TECTONIC WORK OUT JOBS < list of project folders
//!
//! KEEP_PROJECTS leaves the built copies in WORK with both PDFs,
//! LIVE_LOG_DIR keeps the live TeX log of each project in that folder,
//! LIVE_ONLY leaves Tectonic out, and LATE_BIBLIOGRAPHY hands the bibliography
//! over after the first run, as for a project that was never built.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use oleafly_core::engine_spec::{
    latex_entry_source_with, tectonic_args, tex_bundle_url, write_tex_defaults, EngineFlags,
    ENTRY_STEM, ENTRY_TEX, TEX_DEFAULTS_DIR,
};
use oleafly_latex_live::{
    built_bibliographies, live_entry, EngineCommand, LiveError, LiveSession, SessionSpec, Severity,
    SourceEdit, Sources, Timeouts, View,
};
use serde_json::{json, Value};

const FULL_LIMIT: Duration = Duration::from_secs(150);

struct Tools {
    engine: PathBuf,
    pack: PathBuf,
    tectonic: PathBuf,
    work: PathBuf,
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn main_document(project: &Path) -> Option<String> {
    let named = std::fs::read_to_string(project.join("template.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| {
            ["main_doc", "mainDoc", "main", "entry"]
                .iter()
                .find_map(|key| value.get(key)?.as_str().map(str::to_owned))
        });
    named
        .into_iter()
        .chain(["main.tex".to_owned()])
        .find(|name| name.ends_with(".tex") && project.join(name).is_file())
}

fn pages_in(log: &str) -> Option<usize> {
    let joined = log.replace(['\r', '\n'], "");
    let tail = joined.rsplit("Output written on ").next()?;
    let open = tail.find('(')?;
    tail[open + 1..].split(' ').next()?.parse().ok()
}

/// Runs file work away from the workers that talk to the engines.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

fn prepare_build(out: &Path, main: &str) -> Result<(), Box<dyn std::error::Error>> {
    std::fs::create_dir_all(out)?;
    write_tex_defaults(&out.join(TEX_DEFAULTS_DIR))?;
    std::fs::write(
        out.join(ENTRY_TEX),
        latex_entry_source_with(main, None, true)?,
    )?;
    Ok(())
}

/// Copies a project to a folder of its own and finds its main document.
fn copy_project(source: &Path, project: &Path) -> Result<String, String> {
    let _ = std::fs::remove_dir_all(project);
    copy_tree(source, project).map_err(|error| error.to_string())?;
    main_document(project).ok_or_else(|| "no main .tex".to_owned())
}

async fn text_of(path: &Path) -> String {
    tokio::fs::read(path)
        .await
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default()
}

async fn full(tools: &Tools, project: &Path, main: &str) -> Value {
    let out = project.join(".oleafly/build");
    let (folder, document) = (out.clone(), main.to_owned());
    let prepared =
        blocking(move || prepare_build(&folder, &document).map_err(|error| error.to_string()));
    if let Err(error) = prepared.await {
        return json!({ "ok": false, "error": error });
    }
    let defaults = out.join(TEX_DEFAULTS_DIR);
    let flags = EngineFlags::default();
    let bundle = tex_bundle_url();
    let args = tectonic_args(
        &out,
        &[project, &defaults],
        &out.join(ENTRY_TEX),
        Some(&bundle),
        flags,
    );
    let started = Instant::now();
    let mut command = tokio::process::Command::new(&tools.tectonic);
    command
        .args(args)
        .current_dir(&tools.work)
        .kill_on_drop(true);
    let output = match tokio::time::timeout(FULL_LIMIT, command.output()).await {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => return json!({ "ok": false, "error": error.to_string() }),
        Err(_) => return json!({ "ok": false, "error": "timeout" }),
    };
    let log = text_of(&out.join(format!("{ENTRY_STEM}.log"))).await;
    let text = String::from_utf8_lossy(&output.stderr);
    let errors: Vec<&str> = text
        .lines()
        .filter(|line| line.starts_with("error:"))
        .take(3)
        .collect();
    json!({
        "ok": output.status.success() && out.join(format!("{ENTRY_STEM}.pdf")).is_file(),
        "ms": started.elapsed().as_millis() as u64,
        "pages": pages_in(&log),
        "tex_errors": log.lines().filter(|line| line.starts_with("! ")).count(),
        "error": errors.join(" | "),
    })
}

/// A place in running text, so a typed letter lands in words and not in a command.
fn typing_place(text: &str) -> Option<usize> {
    let body = text.find("\\begin{document}")? + "\\begin{document}".len();
    let end = text
        .rfind("\\end{document}")
        .unwrap_or(text.len())
        .max(body);
    let mut offset = body;
    let mut found: Vec<usize> = Vec::new();
    let mut verbatim = 0_i32;
    for line in text[body..end].split_inclusive('\n') {
        let trimmed = line.trim_start();
        for (tag, step) in [("\\begin{", 1), ("\\end{", -1)] {
            for name in [
                "verbatim",
                "lstlisting",
                "minted",
                "tikzpicture",
                "tabular",
                "comment",
                "axis",
                "filecontents",
                "align",
                "equation",
            ] {
                if trimmed.starts_with(&format!("{tag}{name}")) {
                    verbatim += step;
                }
            }
        }
        let words = trimmed.split_whitespace().take(6).collect::<Vec<_>>();
        let plain = words.len() == 6
            && words.iter().all(|word| {
                word.chars()
                    .all(|c| c.is_alphabetic() || ",.'-".contains(c))
            });
        if plain && verbatim <= 0 {
            let lead = line.len() - trimmed.len();
            found.push(offset + lead + words[0].len());
        }
        offset += line.len();
    }
    found.get(found.len() / 2).copied().or(Some(end))
}

fn utf16(text: &str) -> usize {
    text.encode_utf16().count()
}

async fn live(tools: &Tools, project: &Path, main: &str) -> Result<Value, LiveError> {
    let entry = latex_entry_source_with(main, None, true)
        .map(|entry| live_entry(&entry, ""))
        .map_err(|error| LiveError::Start(error.to_string()))?;
    let mut supplied: BTreeMap<String, String> = oleafly_core::engine_spec::tex_default_files()
        .into_iter()
        .collect();
    supplied.insert(ENTRY_TEX.into(), entry);
    let bibliographies = built_bibliographies(&project.join(".oleafly/build"));
    let late = std::env::var_os("LATE_BIBLIOGRAPHY").is_some();
    if !late {
        supplied.extend(bibliographies.clone());
    }
    let cache = tools.work.join("cache-live");
    let spec = SessionSpec {
        command: EngineCommand {
            program: tools.engine.clone(),
            pack: Some(tools.pack.clone()),
            working_dir: tools.work.clone(),
            offline: false,
            environment: vec![("TEXYON_CACHE_DIR".into(), Some(OsString::from(cache)))],
        },
        root: project.to_owned(),
        entry: ENTRY_TEX.into(),
        supplied,
        build_date: 1_767_225_600,
        timeouts: Timeouts {
            compile: Duration::from_secs(120),
            ..Timeouts::default()
        },
    };
    let session = LiveSession::open(spec).await?;
    let mut text = text_of(&project.join(main)).await;
    let mut revision = 1;
    let mut view = View {
        first: 0,
        last: 0,
        scale: 1.5,
    };
    let mut sources = Sources::default();
    sources.revisions.insert(main.into(), revision);
    sources.texts.insert(main.into(), text.clone());
    let started = Instant::now();
    let first = session.compile(&sources, view).await?;
    let first_ms = started.elapsed().as_millis() as u64;
    let mut tail = first.tail_pending;
    while tail {
        tail = session
            .finish()
            .await?
            .is_some_and(|frame| frame.tail_pending);
    }
    let whole_ms = started.elapsed().as_millis() as u64;
    if late {
        for (name, text) in bibliographies {
            session.supply(&name, text).await;
        }
    }
    let mut passes = 0;
    let mut last = first;
    for _ in 0..4 {
        let pass = session.pass().await?;
        passes += 1;
        last = pass.frame;
        if !pass.rerun {
            break;
        }
    }
    let settled_pages = last.page_count;
    let errors = |diagnostics: Vec<oleafly_latex_live::Diagnostic>| {
        diagnostics
            .into_iter()
            .filter(|diagnostic| diagnostic.severity == Severity::Error)
            .map(|diagnostic| {
                format!(
                    "{}:{}: {}",
                    diagnostic.path.unwrap_or_default(),
                    diagnostic.line.unwrap_or(0),
                    diagnostic.message
                )
            })
            .take(4)
            .collect::<Vec<_>>()
    };
    let settled_errors = errors(session.diagnostics().await);
    let undefined = session
        .diagnostics()
        .await
        .iter()
        .filter(|diagnostic| {
            diagnostic.message.contains("Citation") && diagnostic.message.contains("undefined")
        })
        .count();
    let place = typing_place(&text);
    let mut typed: Vec<u64> = Vec::new();
    let mut typed_wrong = Value::Null;
    if let (Some(at), true) = (place, last.published && settled_pages > 0) {
        let line = text[..at].matches('\n').count() + 1;
        if let Some(rect) = session.page_of(main, line).await? {
            view.first = rect.page_index;
            view.last = rect.page_index;
        }
        for step in 0..6 {
            let (insert, end) = if step < 5 {
                ("x", at + step)
            } else {
                ("", at + 5)
            };
            let from = if step < 5 { at + step } else { at };
            let edit = SourceEdit {
                base: revision,
                from: utf16(&text[..from]),
                to: utf16(&text[..end]),
                insert: insert.into(),
            };
            text.replace_range(from..end, insert);
            revision += 1;
            sources.revisions.insert(main.into(), revision);
            sources.texts.clear();
            sources.edits = BTreeMap::from([(main.to_owned(), edit)]);
            let started = Instant::now();
            let frame = session.compile(&sources, view).await?;
            typed.push(started.elapsed().as_millis() as u64);
            if !frame.published {
                typed_wrong = json!(format!("step {step}: {:?}", frame.aborted));
            }
            let mut tail = frame.tail_pending;
            let mut count = frame.page_count;
            while tail {
                let next = session.finish().await?;
                tail = next.as_ref().is_some_and(|frame| frame.tail_pending);
                count = next.map_or(count, |frame| frame.page_count);
            }
            if step == 5 && count != settled_pages && typed_wrong.is_null() {
                typed_wrong = json!(format!(
                    "{count} pages after undoing, {settled_pages} before"
                ));
            }
        }
    }
    let after = errors(session.diagnostics().await);
    let started = Instant::now();
    let export = match session.export(1_767_225_600).await {
        Ok(pdf) => {
            if std::env::var_os("KEEP_PROJECTS").is_some() {
                let _ = tokio::fs::write(project.join("_live.pdf"), &pdf).await;
            }
            json!({ "ok": pdf.starts_with(b"%PDF"), "kb": pdf.len() / 1024, "ms": started.elapsed().as_millis() as u64 })
        }
        Err(error) if error.recoverable() => json!({ "ok": false, "error": error.to_string() }),
        Err(error) => return Err(error),
    };
    typed.sort_unstable();
    let result = json!({
        "ok": last.published && settled_pages > 0,
        "first_ms": first_ms,
        "whole_ms": whole_ms,
        "passes": passes,
        "pages": settled_pages,
        "aborted": last.aborted,
        "errors": settled_errors,
        "new_errors": after.iter().filter(|error| !settled_errors.contains(error)).collect::<Vec<_>>(),
        "undefined_citations": undefined,
        "unsupported_pages": last.unsupported_pages,
        "typed_ms": typed.get(typed.len() / 2),
        "typed_max_ms": typed.last(),
        "typed_wrong": typed_wrong,
        "messages": last.messages,
        "export": export,
    });
    if let Some(folder) = std::env::var_os("LIVE_LOG_DIR") {
        let name = project.file_name().unwrap_or_default().to_string_lossy();
        let log = session.log().await;
        let _ = tokio::fs::write(Path::new(&folder).join(format!("{name}.log")), log).await;
    }
    session.shutdown().await;
    Ok(result)
}

async fn check(tools: &Tools, source: &Path) -> Value {
    let id = source
        .components()
        .rev()
        .take(2)
        .map(|part| part.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>();
    let id = format!("{}/{}", id[1], id[0]);
    let project = tools.work.join("projects").join(id.replace('/', "__"));
    let (from, to) = (source.to_owned(), project.clone());
    let main = match blocking(move || copy_project(&from, &to)).await {
        Ok(main) => main,
        Err(reason) => return json!({ "id": id, "skipped": reason }),
    };
    let full = if std::env::var_os("LIVE_ONLY").is_some() {
        Value::Null
    } else {
        full(tools, &project, &main).await
    };
    let live = match live(tools, &project, &main).await {
        Ok(value) => value,
        Err(error) => json!({ "ok": false, "error": error.to_string() }),
    };
    if std::env::var_os("KEEP_PROJECTS").is_none() {
        let _ = tokio::fs::remove_dir_all(&project).await;
    }
    json!({ "id": id, "main": main, "full": full, "live": live })
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [engine, pack, tectonic, work, out, jobs] = args.as_slice() else {
        eprintln!("usage: check_templates ENGINE PACK TECTONIC WORK OUT JOBS < folders");
        std::process::exit(2);
    };
    let tools = Arc::new(Tools {
        engine: engine.into(),
        pack: pack.into(),
        tectonic: tectonic.into(),
        work: work.into(),
    });
    let queue: Arc<Mutex<Vec<PathBuf>>> = Arc::new(Mutex::new(
        std::io::stdin()
            .lock()
            .lines()
            .map_while(Result::ok)
            .filter(|line| !line.trim().is_empty())
            .map(PathBuf::from)
            .collect(),
    ));
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(out)
        .expect("the results file opens");
    let file = Arc::new(Mutex::new(file));
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("a runtime starts");
    runtime.block_on(async {
        let mut workers = Vec::new();
        for _ in 0..jobs.parse::<usize>().unwrap_or(1) {
            let (tools, queue, file) = (tools.clone(), queue.clone(), file.clone());
            workers.push(tokio::spawn(async move {
                loop {
                    let Some(source) = queue.lock().ok().and_then(|mut queue| queue.pop()) else {
                        return;
                    };
                    let line = check(&tools, &source).await.to_string();
                    if let Ok(mut file) = file.lock() {
                        let _ = writeln!(file, "{line}");
                    }
                }
            }));
        }
        for worker in workers {
            let _ = worker.await;
        }
    });
}
