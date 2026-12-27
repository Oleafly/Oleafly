use std::path::{Path, PathBuf};

use oleafly_core::legacy_text::{
    declare_utf8, declared_encoding, decode_legacy, guess_encoding, needs_conversion, sample_lines,
    CHOICES,
};
use serde::{Deserialize, Serialize};

use crate::app_error::AppError;
use crate::project::FileEntry;

const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_FILES: usize = 2_000;
const ORIGINALS: &str = "encoding-originals";
const TEXT_EXTENSIONS: [&str; 16] = [
    "tex", "ltx", "latex", "rnw", "jnw", "sty", "cls", "bib", "bst", "bbx", "cbx", "tikz", "typ",
    "md", "markdown", "txt",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyFile {
    pub path: String,
    pub encoding: String,
    pub sample: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyScan {
    pub files: Vec<LegacyFile>,
    pub choices: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LegacyChoice {
    pub path: String,
    pub encoding: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyConversion {
    pub converted: Vec<String>,
    pub declared: Vec<String>,
    pub failed: Vec<LegacyFailure>,
    pub originals: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyFailure {
    pub path: String,
    pub message: String,
}

fn is_text(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            TEXT_EXTENSIONS
                .iter()
                .any(|known| extension.eq_ignore_ascii_case(known))
        })
}

fn bytes_of(project_id: &str, path: &str) -> Result<Vec<u8>, String> {
    let resolved = crate::sandbox::resolve_readable(project_id, path)?;
    let size = std::fs::metadata(&resolved)
        .map_err(|error| format!("Could not read {path}: {error}"))?
        .len();
    if size > MAX_FILE_BYTES {
        return Err(AppError::new("legacy_files.too_large").into());
    }
    std::fs::read(&resolved).map_err(|error| format!("Could not read {path}: {error}"))
}

fn text_files(entries: &[FileEntry], wanted: &str) -> Vec<String> {
    let mut paths: Vec<String> = entries
        .iter()
        .filter(|entry| !entry.is_dir && is_text(&entry.path))
        .map(|entry| entry.path.clone())
        .take(MAX_FILES)
        .collect();
    if !paths.iter().any(|path| path == wanted) {
        paths.push(wanted.to_owned());
    }
    paths
}

fn scan(
    project_id: &str,
    path: &str,
    main: Option<&str>,
    entries: &[FileEntry],
) -> Result<LegacyScan, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let declared = main
        .and_then(|main| bytes_of(project_id, main).ok())
        .and_then(|bytes| declared_encoding(&bytes));
    let mut files = Vec::new();
    for candidate in text_files(entries, path) {
        let Ok(bytes) = bytes_of(project_id, &candidate) else {
            continue;
        };
        if !needs_conversion(&bytes) {
            continue;
        }
        let encoding = guess_encoding(&bytes, declared);
        files.push(LegacyFile {
            sample: decode_legacy(&bytes, encoding)
                .map(|text| sample_lines(&text))
                .unwrap_or_default(),
            path: candidate,
            encoding: encoding.to_owned(),
        });
    }
    files.sort_by_key(|file| file.path != path);
    Ok(LegacyScan {
        files,
        choices: CHOICES.iter().map(|name| (*name).to_owned()).collect(),
    })
}

fn preview(project_id: &str, path: &str, encoding: &str) -> Result<Option<Vec<String>>, String> {
    let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(project_id)?;
    let bytes = bytes_of(project_id, path)?;
    Ok(decode_legacy(&bytes, encoding).map(|text| sample_lines(&text)))
}

fn originals_folder(project_id: &str) -> Result<PathBuf, String> {
    let location = crate::project_location::locate(project_id).map_err(String::from)?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    Ok(location
        .private_state_dir()
        .join(ORIGINALS)
        .join(stamp.to_string()))
}

fn keep_original(folder: &Path, path: &str, bytes: &[u8]) -> Result<(), String> {
    let target = folder.join(path);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::write(&target, bytes).map_err(|error| error.to_string())
}

fn convert_one(project_id: &str, folder: &Path, choice: &LegacyChoice) -> Result<bool, String> {
    let bytes = bytes_of(project_id, &choice.path)?;
    if !needs_conversion(&bytes) {
        return Ok(false);
    }
    let text = decode_legacy(&bytes, &choice.encoding)
        .ok_or_else(|| String::from(AppError::new("legacy_files.wrong_encoding")))?;
    keep_original(folder, &choice.path, &bytes)?;
    crate::project::replace_project_text(
        project_id,
        &choice.path,
        &crate::project_sources::source_hash(&bytes),
        &declare_utf8(&text),
    )?;
    Ok(true)
}

fn declare_one(project_id: &str, folder: &Path, path: &str) -> Result<bool, String> {
    let bytes = bytes_of(project_id, path)?;
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return Ok(false);
    };
    let updated = declare_utf8(text);
    if updated == text {
        return Ok(false);
    }
    keep_original(folder, path, &bytes)?;
    crate::project::replace_project_text(
        project_id,
        path,
        &crate::project_sources::source_hash(&bytes),
        &updated,
    )?;
    Ok(true)
}

fn convert(
    project_id: &str,
    choices: &[LegacyChoice],
    entries: &[FileEntry],
) -> Result<LegacyConversion, String> {
    let folder = originals_folder(project_id)?;
    let mut done = LegacyConversion::default();
    for choice in choices {
        match convert_one(project_id, &folder, choice) {
            Ok(true) => done.converted.push(choice.path.clone()),
            Ok(false) => {}
            Err(message) => done.failed.push(LegacyFailure {
                path: choice.path.clone(),
                message,
            }),
        }
    }
    if done.failed.is_empty() && !done.converted.is_empty() {
        for path in text_files(entries, &choices[0].path) {
            if done.converted.contains(&path) {
                continue;
            }
            match declare_one(project_id, &folder, &path) {
                Ok(true) => done.declared.push(path),
                Ok(false) => {}
                Err(message) => done.failed.push(LegacyFailure { path, message }),
            }
        }
    }
    done.originals = folder
        .is_dir()
        .then(|| folder.to_string_lossy().into_owned());
    Ok(done)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn legacy_files_scan(
    project_id: String,
    path: String,
    main: Option<String>,
) -> Result<LegacyScan, String> {
    let entries = crate::project::list_files(project_id.clone()).await?;
    blocking(move || scan(&project_id, &path, main.as_deref(), &entries)).await
}

#[tauri::command]
pub async fn legacy_file_preview(
    project_id: String,
    path: String,
    encoding: String,
) -> Result<Option<Vec<String>>, String> {
    blocking(move || preview(&project_id, &path, &encoding)).await
}

#[tauri::command]
pub async fn legacy_files_convert(
    project_id: String,
    files: Vec<LegacyChoice>,
) -> Result<LegacyConversion, String> {
    if files.is_empty() {
        return Ok(LegacyConversion::default());
    }
    let entries = crate::project::list_files(project_id.clone()).await?;
    blocking(move || convert(&project_id, &files, &entries)).await
}

#[cfg(test)]
#[path = "legacy_files_tests.rs"]
mod tests;
