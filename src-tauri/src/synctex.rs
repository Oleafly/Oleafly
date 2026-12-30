use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use oleafly_doctools::synctex::{forward_hit, inverse, map_source_line, parse, Doc};
pub use oleafly_doctools::synctex::{SynctexForwardHit, SynctexHit, SynctexRect};

use crate::paths;

struct ParsedSynctex {
    path: PathBuf,
    stamp: (SystemTime, u64),
    doc: Arc<Doc>,
}

static PARSED: Mutex<Option<ParsedSynctex>> = Mutex::new(None);

const SHOWN_PDF_DIR: &str = "shown-pdf";

fn synctex_file(dir: &Path) -> PathBuf {
    dir.join(format!(
        "{}.synctex.gz",
        oleafly_core::engine_spec::ENTRY_STEM
    ))
}

fn kept_for_shown_pdf(synctex: &Path) -> Option<PathBuf> {
    let build = synctex.parent()?;
    (synctex == synctex_file(build)).then(|| synctex_file(&build.join(SHOWN_PDF_DIR)))
}

pub(crate) fn keep_for_shown_pdf(synctex: &Path) -> Result<(), String> {
    let Some(kept) = kept_for_shown_pdf(synctex) else {
        return Ok(());
    };
    if kept.is_file() || !synctex.is_file() {
        return Ok(());
    }
    if let Some(folder) = kept.parent() {
        paths::ensure_real_directory(folder, "shown PDF")?;
    }
    std::fs::rename(synctex, kept)
        .map_err(|error| format!("failed to keep the synctex of the shown PDF: {error}"))
}

pub(crate) fn new_pdf_is_shown(synctex: &Path) {
    if let Some(kept) = kept_for_shown_pdf(synctex) {
        let _ = std::fs::remove_file(kept);
    }
}

fn synctex_dir(project_id: &str) -> Result<Option<PathBuf>, String> {
    let build = paths::existing_build_dir(project_id)?;
    Ok(build.map(|build| {
        let shown = build.join(SHOWN_PDF_DIR);
        if synctex_file(&shown).is_file() {
            shown
        } else {
            build
        }
    }))
}

fn read_synctex_text(project_id: &str, _main_doc: &str) -> Result<String, String> {
    let build = synctex_dir(project_id)?
        .ok_or_else(|| "failed to read synctex: this project has not been compiled".to_string())?;
    oleafly_doctools::synctex::read_synctex(&build).map_err(|error| match error.code {
        "synctex.not_compiled" => format!(
            "failed to read synctex in {}: this project has not been compiled",
            build.display()
        ),
        _ => error.message,
    })
}

fn synctex_stamp(project_id: &str) -> Option<(PathBuf, (SystemTime, u64))> {
    let path = synctex_file(&synctex_dir(project_id).ok()??);
    let metadata = std::fs::symlink_metadata(&path).ok()?;
    Some((path, (metadata.modified().ok()?, metadata.len())))
}

fn parsed_synctex(project_id: &str, main_doc: &str) -> Result<Arc<Doc>, String> {
    let stamp = synctex_stamp(project_id);
    if let Some((path, stamp)) = &stamp {
        let cached = PARSED
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(parsed) = cached
            .as_ref()
            .filter(|parsed| &parsed.path == path && &parsed.stamp == stamp)
        {
            return Ok(Arc::clone(&parsed.doc));
        }
    }
    let doc = Arc::new(parse(&read_synctex_text(project_id, main_doc)?));
    if let Some((path, stamp)) = stamp {
        *PARSED
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(ParsedSynctex {
            path,
            stamp,
            doc: Arc::clone(&doc),
        });
    }
    Ok(doc)
}

fn project_roots(project_id: &str) -> Vec<String> {
    let Ok(dir) = paths::project_dir(project_id) else {
        return Vec::new();
    };
    oleafly_doctools::synctex::project_roots(&dir)
}

#[tauri::command]
pub async fn synctex_forward(
    project_id: String,
    main_doc: String,
    file: String,
    line: i32,
) -> Result<Option<SynctexForwardHit>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<SynctexForwardHit>, String> {
        let doc = parsed_synctex(&project_id, &main_doc)?;
        Ok(forward_hit(&doc, &file, line, &project_roots(&project_id)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn synctex_forward_lines(
    project_id: String,
    main_doc: String,
    file: String,
    lines: Vec<i32>,
) -> Result<Vec<Option<SynctexForwardHit>>, String> {
    tauri::async_runtime::spawn_blocking(
        move || -> Result<Vec<Option<SynctexForwardHit>>, String> {
            let doc = parsed_synctex(&project_id, &main_doc)?;
            Ok(crate::pdf_review::forward_lines(
                &doc,
                &file,
                &lines,
                &project_roots(&project_id),
            ))
        },
    )
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn synctex_inverse(
    project_id: String,
    main_doc: String,
    page: i32,
    x: f64,
    y: f64,
) -> Result<Option<SynctexHit>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<SynctexHit>, String> {
        let doc = parsed_synctex(&project_id, &main_doc)?;
        Ok(inverse(&doc, page, x, y, &project_roots(&project_id)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn synctex_map_line(
    compiled_source: String,
    current_source: String,
    line: usize,
    current_to_compiled: bool,
) -> Result<Option<usize>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        map_source_line(&compiled_source, &current_source, line, current_to_compiled)
            .map(|mapped| mapped.line)
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use oleafly_doctools::synctex::{tag_for_file, SP_TO_BP};
    use unicode_normalization::UnicodeNormalization;
    #[test]
    fn reading_synctex_for_an_uncompiled_project_creates_nothing() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let directory = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
        let project = crate::paths::create_project_dir("fresh").unwrap();

        assert!(read_synctex_text("fresh", "main.tex").is_err());
        assert!(!project.join(".oleafly").exists());

        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    fn write_synctex(path: &Path, text: &str) {
        use std::io::Write as _;
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(text.as_bytes()).unwrap();
        std::fs::write(path, encoder.finish().unwrap()).unwrap();
    }

    #[test]
    fn a_click_follows_the_pdf_on_screen_while_the_next_compile_runs_or_fails() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let root = crate::paths::create_project_dir("paper").unwrap();
        let build = crate::paths::build_dir("paper").unwrap();
        let synctex = synctex_file(&build);
        let compiled_with_text_on = |line: i32| {
            write_synctex(
                &synctex,
                &format!(
                    "SyncTeX Version:1\nInput:1:{}/main.tex\nContent:\n{{1\n[1,{line}:4736286,9736286:22609920,655360,0\n}}1\n",
                    root.display()
                ),
            );
        };
        let clicked_line = || {
            let doc = parsed_synctex("paper", "main.tex")?;
            let y = 9_736_286.0 * SP_TO_BP - 5.0;
            Ok::<_, String>(inverse(&doc, 1, 100.0, y, &project_roots("paper")).map(|hit| hit.line))
        };

        compiled_with_text_on(5);
        assert_eq!(clicked_line(), Ok(Some(5)));
        keep_for_shown_pdf(&synctex).unwrap();
        assert!(!synctex.exists());
        assert_eq!(clicked_line(), Ok(Some(5)));

        compiled_with_text_on(9);
        assert_eq!(clicked_line(), Ok(Some(5)));
        keep_for_shown_pdf(&synctex).unwrap();
        assert_eq!(clicked_line(), Ok(Some(5)));

        compiled_with_text_on(7);
        new_pdf_is_shown(&synctex);
        assert_eq!(clicked_line(), Ok(Some(7)));
        std::fs::remove_file(&synctex).unwrap();
        assert!(clicked_line()
            .unwrap_err()
            .contains("has not been compiled"));

        let figure = build.join("figure.synctex.gz");
        std::fs::write(&figure, b"figure").unwrap();
        keep_for_shown_pdf(&figure).unwrap();
        assert!(figure.is_file());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }

    #[test]
    fn linked_folders_map_synctex_inputs_from_the_central_build() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let folders = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        let decomposed = String::from_utf8(vec![b'T', b'h', b'e', 0xcc, 0x80, b's', b'e']).unwrap();
        let folder = folders.path().join(format!("Bob's {decomposed}, v2"));
        std::fs::create_dir_all(folder.join("chapters")).unwrap();
        let record = crate::linked_registry::register_folder_for_test(&folder);
        let root = crate::paths::project_dir(&record.id).unwrap();
        let build = crate::paths::build_dir(&record.id).unwrap();
        let composed_root: String = root.display().to_string().nfc().collect();
        let text = format!(
            "SyncTeX Version:1\nInput:1:{}/_oleafly_entry.tex\nInput:2:{}/./main.tex\nInput:3:{composed_root}/chapters/one.tex\nContent:\n{{1\n[3,5:4736286,9736286:22609920,655360,0\n}}1\n",
            build.display(),
            root.display(),
        );
        write_synctex(&synctex_file(&build), &text);
        let doc = parse(&read_synctex_text(&record.id, "main.tex").unwrap());
        let roots = project_roots(&record.id);
        let hit = inverse(&doc, 1, 100.0, 9_736_286.0 * SP_TO_BP - 5.0, &roots).unwrap();
        assert_eq!(hit.file, "chapters/one.tex");
        assert_eq!(hit.line, 5);
        assert_eq!(tag_for_file(&doc, "main.tex", &roots), Some(2));
        assert!(!folder.join(".oleafly").exists());
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }
}
