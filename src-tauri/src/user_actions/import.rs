//! Reads the settings other editors keep commands in, from the places those
//! editors use. Only when the user opens the import page.

use std::path::{Path, PathBuf};

use serde::Serialize;

const MAX_SETTINGS_BYTES: u64 = 4 * 1024 * 1024;
const MAX_MACRO_BYTES: u64 = 256 * 1024;
const MAX_MACROS: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSource {
    pub(super) id: &'static str,
    path: String,
    text: String,
    pub(super) macros: Vec<String>,
}

/// Where programs keep their settings on this system.
pub(super) struct Homes {
    /// Qt programs, such as Texmaker and TeXstudio.
    pub qt: Option<PathBuf>,
    pub vscode: Option<PathBuf>,
}

impl Homes {
    pub(super) fn current() -> Self {
        let home = crate::paths::home_dir().ok();
        let set = |name: &str| {
            std::env::var_os(name)
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
        };
        if cfg!(windows) {
            let roaming = set("APPDATA");
            return Self {
                qt: roaming.clone(),
                vscode: roaming,
            };
        }
        let config =
            set("XDG_CONFIG_HOME").or_else(|| home.as_ref().map(|home| home.join(".config")));
        let vscode = if cfg!(target_os = "macos") {
            home.map(|home| home.join("Library/Application Support"))
        } else {
            config.clone()
        };
        Self { qt: config, vscode }
    }
}

fn read(path: &Path, limit: u64) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > limit {
        return None;
    }
    std::fs::read(path)
        .ok()
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

fn macros(folder: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("txsMacro"))
        })
        .collect();
    // Macro_2 comes before Macro_10.
    files.sort_by_key(|path| (path.as_os_str().len(), path.clone()));
    files
        .iter()
        .take(MAX_MACROS)
        .filter_map(|path| read(path, MAX_MACRO_BYTES))
        .collect()
}

pub(super) fn sources(homes: &Homes) -> Vec<ImportSource> {
    let files = [
        (
            "texmaker",
            homes
                .qt
                .as_ref()
                .map(|dir| dir.join("xm1").join("texmaker.ini")),
        ),
        (
            "texstudio",
            homes
                .qt
                .as_ref()
                .map(|dir| dir.join("texstudio").join("texstudio.ini")),
        ),
        (
            "vscode",
            homes
                .vscode
                .as_ref()
                .map(|dir| dir.join("Code").join("User").join("settings.json")),
        ),
    ];
    files
        .into_iter()
        .filter_map(|(id, path)| {
            let path = path?;
            let text = read(&path, MAX_SETTINGS_BYTES)?;
            let macros = match path.parent() {
                Some(folder) if id == "texstudio" => macros(&folder.join("macro")),
                _ => Vec::new(),
            };
            Some(ImportSource {
                id,
                path: path.to_string_lossy().into_owned(),
                text,
                macros,
            })
        })
        .collect()
}
