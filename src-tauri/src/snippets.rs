use crate::json_folder::{JsonFileEntry, JsonFolder};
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
