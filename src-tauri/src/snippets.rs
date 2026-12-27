use crate::json_folder::{read_entry, JsonFileEntry, JsonFolder};
use std::path::{Path, PathBuf};

const FOLDER: JsonFolder = JsonFolder {
    what: "snippet",
    own_files: &["_state.json"],
};

fn snippets_root() -> Result<PathBuf, String> {
    Ok(crate::paths::oleafly_root()?.join("snippets"))
}

pub(crate) fn list_in(root: &Path) -> Result<Vec<JsonFileEntry>, String> {
    FOLDER.list(root)
}

pub(crate) fn write_in(root: &Path, name: &str, text: &str) -> Result<(), String> {
    FOLDER.write(root, name, text)
}

const PROJECT_EXTENSION: &str = ".code-snippets";
const PROJECT_FOLDERS: [&str; 3] = ["", ".vscode", "snippets"];
const MAX_PROJECT_FILES: usize = 40;

pub(crate) fn project_files_in(root: &Path) -> Vec<JsonFileEntry> {
    let Ok(root) = root.canonicalize() else {
        return Vec::new();
    };
    let mut files = Vec::new();
    for folder in PROJECT_FOLDERS {
        let Ok(entries) = std::fs::read_dir(root.join(folder)) else {
            continue;
        };
        for entry in entries.filter_map(Result::ok) {
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let inside = entry
                .path()
                .canonicalize()
                .is_ok_and(|path| path.starts_with(&root) && path.is_file());
            if name.len() <= PROJECT_EXTENSION.len()
                || !name.ends_with(PROJECT_EXTENSION)
                || !inside
                || crate::cloud_files::path_is_placeholder(&entry.path())
            {
                continue;
            }
            let path = if folder.is_empty() {
                name
            } else {
                format!("{folder}/{name}")
            };
            files.push(read_entry(&entry.path(), path));
        }
    }
    files.sort_by(|left, right| left.name.cmp(&right.name));
    files.truncate(MAX_PROJECT_FILES);
    files
}

#[tauri::command]
pub async fn project_snippets_list(project_id: String) -> Result<Vec<JsonFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project_id)?;
        Ok(project_files_in(&crate::paths::project_dir(&project_id)?))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn snippets_list() -> Result<Vec<JsonFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(|| list_in(&snippets_root()?))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn snippets_write(name: String, text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_in(&snippets_root()?, &name, &text))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json_folder::MAX_FILE_BYTES;

    const STATE_FILE: &str = "_state.json";

    #[test]
    fn a_projects_snippet_files_come_from_the_three_places_people_share_them() {
        let project = tempfile::tempdir().unwrap();
        let write = |path: &str, text: &str| {
            let path = project.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write("project.code-snippets", "{}");
        write(".vscode/latex.code-snippets", "{\"a\": 1}");
        write(".vscode/settings.json", "{}");
        write("snippets/b.code-snippets", "{}");
        write("chapters/deep.code-snippets", "{}");
        write(".code-snippets", "{}");
        let files = project_files_in(project.path());
        assert_eq!(
            files
                .iter()
                .map(|file| file.name.as_str())
                .collect::<Vec<_>>(),
            [
                ".vscode/latex.code-snippets",
                "project.code-snippets",
                "snippets/b.code-snippets"
            ]
        );
        assert_eq!(files[0].text.as_deref(), Some("{\"a\": 1}"));
        assert!(project_files_in(&project.path().join("gone")).is_empty());
    }

    fn root() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("snippets");
        (dir, root)
    }

    #[test]
    fn the_commands_write_and_list_the_data_folder_as_async_tasks() {
        let _env_guard = crate::paths::data_dir_env_lock();
        let dir = tempfile::tempdir().unwrap();
        std::env::set_var("OLEAFLY_DATA_DIR", dir.path());
        let written = tauri::async_runtime::block_on(snippets_write("a.json".into(), "{}".into()));
        let listed = tauri::async_runtime::block_on(snippets_list());
        std::env::remove_var("OLEAFLY_DATA_DIR");
        written.unwrap();
        let names: Vec<String> = listed.unwrap().into_iter().map(|file| file.name).collect();
        assert_eq!(names, ["a.json"]);
        assert!(dir.path().join("snippets").join("a.json").is_file());
    }

    #[test]
    fn listing_a_missing_folder_creates_it() {
        let (_dir, root) = root();
        assert!(list_in(&root).unwrap().is_empty());
        assert!(root.is_dir());
    }

    #[test]
    fn written_files_are_listed_in_name_order() {
        let (_dir, root) = root();
        write_in(&root, "zeta.json", "{}").unwrap();
        write_in(&root, "My snippets.json", "{\"a\":{}}").unwrap();
        let files = list_in(&root).unwrap();
        let names: Vec<&str> = files.iter().map(|file| file.name.as_str()).collect();
        assert_eq!(names, ["My snippets.json", "zeta.json"]);
        assert_eq!(files[0].text.as_deref(), Some("{\"a\":{}}"));
        assert!(files[0].modified_ms > 0);
    }

    #[test]
    fn writes_replace_existing_files_without_leaving_staging_files() {
        let (_dir, root) = root();
        write_in(&root, "a.json", "one").unwrap();
        write_in(&root, "a.json", "two").unwrap();
        let names: Vec<String> = std::fs::read_dir(&root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["a.json"]);
        assert_eq!(std::fs::read_to_string(root.join("a.json")).unwrap(), "two");
    }

    #[test]
    fn unsafe_names_are_rejected() {
        let (_dir, root) = root();
        for name in [
            "../x.json",
            "a/b.json",
            "a\\b.json",
            "x.txt",
            ".json",
            "-x.json",
            "CON.json",
            "nul.json",
            "com1.json",
            "LPT\u{b9}.json",
            "trailing .json",
        ] {
            assert!(
                write_in(&root, name, "{}").is_err(),
                "{name} should be rejected"
            );
        }
    }

    #[test]
    fn the_state_file_is_the_one_name_allowed_to_start_with_an_underscore() {
        let (_dir, root) = root();
        write_in(&root, STATE_FILE, "{}").unwrap();
        assert!(write_in(&root, "_other.json", "{}").is_err());
        assert!(write_in(&root, "_STATE.json", "{}").is_err());
        let names: Vec<String> = list_in(&root)
            .unwrap()
            .into_iter()
            .map(|file| file.name)
            .collect();
        assert_eq!(names, [STATE_FILE]);
    }

    #[test]
    fn a_name_differing_only_in_case_is_rejected_for_new_files() {
        let (_dir, root) = root();
        write_in(&root, "Math.json", "{}").unwrap();
        assert!(write_in(&root, "math.json", "{}").is_err());
        write_in(&root, "Math.json", "{\"b\":{}}").unwrap();
    }

    #[test]
    fn oversized_files_are_reported_without_their_text() {
        let (_dir, root) = root();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join("big.json"),
            vec![b' '; (MAX_FILE_BYTES + 1) as usize],
        )
        .unwrap();
        let files = list_in(&root).unwrap();
        assert_eq!(files.len(), 1);
        assert!(files[0].text.is_none());
        assert!(files[0]
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("MiB"));
        assert!(write_in(
            &root,
            "big2.json",
            &" ".repeat((MAX_FILE_BYTES + 1) as usize)
        )
        .is_err());
    }

    #[test]
    fn foreign_and_invalid_names_in_the_folder_are_ignored() {
        let (_dir, root) = root();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("notes.txt"), "x").unwrap();
        std::fs::create_dir(root.join("folder.json")).unwrap();
        write_in(&root, "ok.json", "{}").unwrap();
        let names: Vec<String> = list_in(&root)
            .unwrap()
            .into_iter()
            .map(|file| file.name)
            .collect();
        assert_eq!(names, ["ok.json"]);
    }
}
