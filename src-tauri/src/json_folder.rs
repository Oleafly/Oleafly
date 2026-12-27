//! A folder of small JSON files in Oleafly's data folder that people may edit
//! by hand, such as their snippets and actions.

use oleafly_core::portable::{fold, is_windows_reserved_component};
use serde::Serialize;
use std::path::Path;
use std::time::UNIX_EPOCH;

pub(crate) const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_NAME_CHARS: usize = 69;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonFileEntry {
    pub name: String,
    pub text: Option<String>,
    pub error: Option<String>,
    pub modified_ms: u64,
}

/// What the files are called in messages, and the names Oleafly keeps for itself.
#[derive(Clone, Copy)]
pub(crate) struct JsonFolder {
    pub what: &'static str,
    pub own_files: &'static [&'static str],
}

impl JsonFolder {
    fn ensure(self, root: &Path) -> Result<(), String> {
        std::fs::create_dir_all(root).map_err(|error| {
            format!(
                "failed to create the {}s folder {root:?}: {error}",
                self.what
            )
        })
    }

    fn valid_name(self, name: &str) -> Result<(), String> {
        if self.own_files.contains(&name) {
            return Ok(());
        }
        let Some(stem) = name.strip_suffix(".json") else {
            return Err(format!("{name} is not a .json file name"));
        };
        let mut characters = stem.chars();
        let first_ok = characters.next().is_some_and(|c| c.is_ascii_alphanumeric());
        let rest_ok =
            characters.all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-'));
        if !first_ok
            || !rest_ok
            || name.chars().count() > MAX_NAME_CHARS
            || stem.ends_with('.')
            || stem.ends_with(' ')
        {
            return Err(format!("{name} is not a valid {} file name", self.what));
        }
        if is_windows_reserved_component(name) {
            return Err(format!("{name} is a name Windows reserves"));
        }
        Ok(())
    }

    fn names(self, root: &Path) -> Result<std::fs::ReadDir, String> {
        std::fs::read_dir(root)
            .map_err(|error| format!("failed to read the {}s folder {root:?}: {error}", self.what))
    }

    pub(crate) fn list(self, root: &Path) -> Result<Vec<JsonFileEntry>, String> {
        self.ensure(root)?;
        let mut files: Vec<JsonFileEntry> = self
            .names(root)?
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
            .filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                self.valid_name(&name)
                    .ok()
                    .map(|()| read_entry(&entry.path(), name))
            })
            .collect();
        files.sort_by(|left, right| left.name.cmp(&right.name));
        Ok(files)
    }

    pub(crate) fn write(self, root: &Path, name: &str, text: &str) -> Result<(), String> {
        self.valid_name(name)?;
        if text.len() as u64 > MAX_FILE_BYTES {
            return Err(format!(
                "{name} is larger than {} MiB",
                MAX_FILE_BYTES / (1024 * 1024)
            ));
        }
        self.ensure(root)?;
        let wanted = fold(name);
        let clash = self
            .names(root)?
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .any(|existing| existing != name && fold(&existing) == wanted);
        if clash {
            return Err(format!(
                "a {} file named like {name} already exists",
                self.what
            ));
        }
        crate::sandbox::atomic_write(&root.join(name), text.as_bytes())
    }
}

fn modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| {
            u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
        })
}

pub(crate) fn read_entry(path: &Path, name: String) -> JsonFileEntry {
    let modified_ms = modified_ms(path);
    let size = std::fs::metadata(path).map_or(0, |metadata| metadata.len());
    let read = if size > MAX_FILE_BYTES {
        Err(format!(
            "larger than {} MiB, not loaded",
            MAX_FILE_BYTES / (1024 * 1024)
        ))
    } else {
        std::fs::read_to_string(path).map_err(|error| error.to_string())
    };
    let (text, error) = match read {
        Ok(text) => (Some(text), None),
        Err(error) => (None, Some(error)),
    };
    JsonFileEntry {
        name,
        text,
        error,
        modified_ms,
    }
}
