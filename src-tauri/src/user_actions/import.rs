use std::io::Read;
use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};
use tauri_plugin_dialog::DialogExt;

const MAX_IMPORT_BYTES: u64 = 4 * 1024 * 1024;
const WORKSHOP_PREFIX: &str = "latex-workshop.latex.";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedImportFile {
    pub kind: &'static str,
    pub name: String,
    pub text: String,
}

fn read_limited_utf8(path: &Path) -> Result<String, String> {
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("The chosen item is not a file.".into());
    }
    if metadata.len() > MAX_IMPORT_BYTES {
        return Err("The file is larger than 4 MB.".into());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_IMPORT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_IMPORT_BYTES {
        return Err("The file is larger than 4 MB.".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

pub(crate) fn strip_jsonc(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut no_comments = Vec::with_capacity(len);
    let mut i = 0;
    let mut in_string = false;
    while i < len {
        if in_string {
            no_comments.push(bytes[i]);
            if bytes[i] == b'\\' && i + 1 < len {
                i += 1;
                no_comments.push(bytes[i]);
            } else if bytes[i] == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if bytes[i] == b'"' {
            in_string = true;
            no_comments.push(bytes[i]);
            i += 1;
        } else if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'/' {
            i += 2;
            while i < len && bytes[i] != b'\n' && bytes[i] != b'\r' {
                i += 1;
            }
        } else if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = if i + 1 < len { i + 2 } else { len };
        } else {
            no_comments.push(bytes[i]);
            i += 1;
        }
    }

    let cleaned = no_comments;
    let clen = cleaned.len();
    let mut out = Vec::with_capacity(clen);
    i = 0;
    in_string = false;
    while i < clen {
        if in_string {
            out.push(cleaned[i]);
            if cleaned[i] == b'\\' && i + 1 < clen {
                i += 1;
                out.push(cleaned[i]);
            } else if cleaned[i] == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if cleaned[i] == b'"' {
            in_string = true;
            out.push(cleaned[i]);
            i += 1;
        } else if cleaned[i] == b',' {
            let mut look = i + 1;
            while look < clen && matches!(cleaned[look], b' ' | b'\t' | b'\r' | b'\n') {
                look += 1;
            }
            if look < clen && matches!(cleaned[look], b'}' | b']') {
                i += 1;
            } else {
                out.push(cleaned[i]);
                i += 1;
            }
        } else {
            out.push(cleaned[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(crate) fn filter_vscode_settings(input: &str) -> Result<String, String> {
    let trimmed = input.strip_prefix('\u{feff}').unwrap_or(input);
    let normalized = strip_jsonc(trimmed);
    let Value::Object(map) = serde_json::from_str::<Value>(&normalized)
        .map_err(|_| "The chosen JSON file could not be parsed.".to_string())?
    else {
        return Err("The chosen JSON file is not a settings object.".into());
    };
    let filtered: Map<String, Value> = map
        .into_iter()
        .filter(|(key, _)| key.starts_with(WORKSHOP_PREFIX))
        .collect();
    serde_json::to_string(&Value::Object(filtered)).map_err(|error| error.to_string())
}

pub(crate) fn read_import_file(path: &Path) -> Result<PickedImportFile, String> {
    let text = read_limited_utf8(path)?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".txsmacro") {
        return Ok(PickedImportFile {
            kind: "txsMacro",
            name,
            text,
        });
    }
    if lower.ends_with(".ini") {
        return Ok(PickedImportFile {
            kind: "ini",
            name,
            text,
        });
    }
    if lower.ends_with(".json") {
        let trimmed = text.strip_prefix('\u{feff}').unwrap_or(&text);
        let normalized = strip_jsonc(trimmed);
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&normalized) {
            if map.get("actions").is_some_and(Value::is_array) {
                return Ok(PickedImportFile {
                    kind: "actions",
                    name,
                    text,
                });
            }
        }
        let filtered_text = filter_vscode_settings(&text).unwrap_or_else(|_| "{}".into());
        return Ok(PickedImportFile {
            kind: "vscode",
            name,
            text: filtered_text,
        });
    }
    Err(format!(
        "Oleafly can't read {name}. Choose a .json, .ini or .txsMacro file."
    ))
}

pub(super) async fn pick_file(
    app: tauri::AppHandle,
    title: String,
    filter: String,
) -> Result<Option<PickedImportFile>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(title)
        .add_filter(filter, &["json", "ini", "txsMacro"])
        .pick_file(move |selection| {
            let _ = sender.send(selection);
        });
    let Some(selection) = receiver
        .await
        .map_err(|_| "The file picker closed unexpectedly.".to_string())?
    else {
        return Ok(None);
    };
    let path = selection
        .into_path()
        .map_err(|_| "That location is not a file Oleafly can read.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || read_import_file(&path))
        .await
        .map_err(|error| error.to_string())?
        .map(Some)
}
