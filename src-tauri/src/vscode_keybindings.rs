//! Finds the `keybindings.json` files that VS Code and the editors built on it
//! keep for each user, so Settings can turn one into a keyboard profile. The
//! files are only read. What they contain is parsed in the webview.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::settings_file::read_settings_file;

const FILE_NAME: &str = "keybindings.json";
const MAX_PROFILES: usize = 32;

/// The name to show, the folder under the platform's config folder, and the
/// Flatpak id on Linux.
const EDITORS: [(&str, &str, Option<&str>); 5] = [
    ("VS Code", "Code", Some("com.visualstudio.code")),
    (
        "VS Code Insiders",
        "Code - Insiders",
        Some("com.visualstudio.code.insiders"),
    ),
    ("VSCodium", "VSCodium", Some("com.vscodium.codium")),
    ("Cursor", "Cursor", None),
    ("Windsurf", "Windsurf", None),
];

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VscodeKeybindingsFile {
    /// The VS Code profile the file belongs to, or `None` for the default one.
    pub profile: Option<String>,
    pub text: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VscodeEditor {
    pub name: String,
    pub files: Vec<VscodeKeybindingsFile>,
}

fn absolute(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

fn config_folder(home: &Path) -> PathBuf {
    if cfg!(windows) {
        absolute("APPDATA").unwrap_or_else(|| home.join("AppData").join("Roaming"))
    } else if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support")
    } else {
        absolute("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config"))
    }
}

/// VS Code names a profile's folder with a hash and keeps the name people
/// gave it in its own storage file.
fn profile_names(user: &Path) -> HashMap<String, String> {
    let Ok(file) = read_settings_file(&user.join("globalStorage").join("storage.json")) else {
        return HashMap::new();
    };
    let Ok(root) = serde_json::from_str::<Value>(&file.text) else {
        return HashMap::new();
    };
    let Some(profiles) = root.get("userDataProfiles").and_then(Value::as_array) else {
        return HashMap::new();
    };
    profiles
        .iter()
        .filter_map(|profile| {
            let location = profile.get("location")?.as_str()?;
            let name = profile.get("name")?.as_str()?.trim();
            (!name.is_empty()).then(|| (location.to_string(), name.to_string()))
        })
        .collect()
}

fn keybindings_in(user: &Path) -> Vec<VscodeKeybindingsFile> {
    let mut files = Vec::new();
    if let Ok(file) = read_settings_file(&user.join(FILE_NAME)) {
        files.push(VscodeKeybindingsFile {
            profile: None,
            text: file.text,
        });
    }
    let Ok(entries) = std::fs::read_dir(user.join("profiles")) else {
        return files;
    };
    let names = profile_names(user);
    let mut profiles: Vec<VscodeKeybindingsFile> = entries
        .flatten()
        .take(MAX_PROFILES)
        .filter_map(|entry| {
            let file = read_settings_file(&entry.path().join(FILE_NAME)).ok()?;
            let folder = entry.file_name().to_string_lossy().into_owned();
            Some(VscodeKeybindingsFile {
                profile: Some(names.get(&folder).cloned().unwrap_or(folder)),
                text: file.text,
            })
        })
        .collect();
    profiles.sort_by(|a, b| a.profile.cmp(&b.profile));
    files.extend(profiles);
    files
}

/// Every editor that has a user folder, even one without a keybindings file, so
/// the app can tell "no custom keys" from "not installed".
fn editors_at(config: &Path, flatpak: Option<&Path>) -> Vec<VscodeEditor> {
    EDITORS
        .iter()
        .filter_map(|(name, folder, flatpak_id)| {
            let sandboxed = flatpak
                .zip(*flatpak_id)
                .map(|(root, id)| root.join(id).join("config").join(folder).join("User"));
            let users: Vec<PathBuf> = std::iter::once(config.join(folder).join("User"))
                .chain(sandboxed)
                .filter(|user| user.is_dir())
                .collect();
            (!users.is_empty()).then(|| VscodeEditor {
                name: (*name).to_string(),
                files: users.iter().flat_map(|user| keybindings_in(user)).collect(),
            })
        })
        .collect()
}

#[tauri::command]
pub async fn find_vscode_keybindings() -> Result<Vec<VscodeEditor>, String> {
    let home = crate::paths::home_dir()?;
    tauri::async_runtime::spawn_blocking(move || {
        let flatpak = cfg!(target_os = "linux").then(|| home.join(".var").join("app"));
        editors_at(&config_folder(&home), flatpak.as_deref())
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn lists_each_editor_with_its_default_and_named_profiles() {
        let dir = tempfile::tempdir().unwrap();
        let user = dir.path().join("Code").join("User");
        write(&user.join(FILE_NAME), "[]");
        write(
            &user.join("globalStorage").join("storage.json"),
            r#"{"userDataProfiles":[{"location":"-7ab","name":"LaTeX"},{"location":"x"}]}"#,
        );
        write(
            &user.join("profiles").join("-7ab").join(FILE_NAME),
            "[ /* thesis */ ]",
        );
        write(&user.join("profiles").join("raw").join(FILE_NAME), "[1]");
        std::fs::create_dir_all(user.join("profiles").join("empty")).unwrap();
        std::fs::create_dir_all(dir.path().join("Cursor").join("User")).unwrap();

        let found = editors_at(dir.path(), None);

        let named = |profile: Option<&str>, text: &str| VscodeKeybindingsFile {
            profile: profile.map(str::to_string),
            text: text.to_string(),
        };
        assert_eq!(
            found,
            vec![
                VscodeEditor {
                    name: "VS Code".into(),
                    files: vec![
                        named(None, "[]"),
                        named(Some("LaTeX"), "[ /* thesis */ ]"),
                        named(Some("raw"), "[1]"),
                    ],
                },
                VscodeEditor {
                    name: "Cursor".into(),
                    files: vec![],
                },
            ]
        );
    }

    #[test]
    fn reads_the_flatpak_folder_beside_the_usual_one() {
        let dir = tempfile::tempdir().unwrap();
        let sandboxed = dir
            .path()
            .join("flatpak")
            .join("com.vscodium.codium")
            .join("config")
            .join("VSCodium")
            .join("User");
        write(&sandboxed.join(FILE_NAME), "[2]");

        let found = editors_at(
            &dir.path().join("config"),
            Some(&dir.path().join("flatpak")),
        );

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "VSCodium");
        assert_eq!(found[0].files[0].text, "[2]");
    }

    #[test]
    fn skips_a_file_that_is_too_large_or_not_text() {
        let dir = tempfile::tempdir().unwrap();
        let user = dir.path().join("Code").join("User");
        std::fs::create_dir_all(&user).unwrap();
        std::fs::write(user.join(FILE_NAME), [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(editors_at(dir.path(), None)[0].files, vec![]);

        std::fs::write(user.join(FILE_NAME), vec![b' '; 1024 * 1024 + 1]).unwrap();
        assert_eq!(editors_at(dir.path(), None)[0].files, vec![]);
    }
}
