use std::io::Read;
use std::path::{Path, PathBuf};

use oleafly_core::thesaurus::{is_thesaurus, listed_synonyms, locale_of, meanings_in, Meaning};
use serde::Serialize;

use crate::app_error::AppError;

const ENGLISH: &[u8] = include_bytes!("../resources/thesaurus-en.gz");
const MAX_FILE_BYTES: u64 = 96 * 1024 * 1024;
const MAX_WORD_CHARS: usize = 80;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Synonyms {
    available: bool,
    meanings: Vec<Meaning>,
}

fn own_folder() -> Result<PathBuf, String> {
    Ok(crate::paths::assets_root()?.join("thesauri"))
}

fn children(folder: &Path, wanted: impl Fn(&str) -> bool) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut found: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| wanted(&entry.file_name().to_string_lossy()))
        .map(|entry| entry.path())
        .collect();
    found.sort();
    found
}

fn office_folders() -> Vec<PathBuf> {
    let mut extensions = Vec::new();
    let mut folders = Vec::new();
    if cfg!(windows) {
        for root in ["ProgramFiles", "ProgramFiles(x86)"]
            .into_iter()
            .filter_map(std::env::var_os)
        {
            for office in children(Path::new(&root), |name| name.starts_with("LibreOffice")) {
                extensions.push(office.join("share").join("extensions"));
            }
        }
    } else if cfg!(target_os = "macos") {
        extensions.push(PathBuf::from(
            "/Applications/LibreOffice.app/Contents/Resources/extensions",
        ));
    } else {
        folders.push(PathBuf::from("/usr/share/mythes"));
        folders.push(PathBuf::from("/usr/share/myspell/dicts"));
        for root in ["/usr/lib/libreoffice", "/usr/lib64/libreoffice"] {
            extensions.push(Path::new(root).join("share/extensions"));
        }
        for office in children(Path::new("/opt"), |name| name.starts_with("libreoffice")) {
            extensions.push(office.join("share/extensions"));
        }
    }
    for folder in extensions {
        folders.extend(children(&folder, |name| name.starts_with("dict-")));
        folders.push(folder);
    }
    folders
}

fn files_in(folder: &Path) -> Vec<(String, PathBuf)> {
    children(folder, |name| locale_of(name).is_some())
        .into_iter()
        .filter_map(|path| {
            let locale = locale_of(path.file_name()?.to_str()?)?;
            Some((locale, path))
        })
        .collect()
}

fn language_of(locale: &str) -> &str {
    locale.split(['_', '-']).next().unwrap_or(locale)
}

fn file_for(folders: &[PathBuf], locale: &str) -> Option<PathBuf> {
    let wanted = locale.replace('-', "_");
    for folder in folders {
        let files = files_in(folder);
        let exact = files
            .iter()
            .find(|(found, _)| found.eq_ignore_ascii_case(&wanted));
        let near = || {
            files
                .iter()
                .find(|(found, _)| language_of(found).eq_ignore_ascii_case(language_of(&wanted)))
        };
        if let Some((_, path)) = exact.or_else(near) {
            return Some(path.clone());
        }
    }
    None
}

fn english_list() -> &'static str {
    static LIST: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    LIST.get_or_init(|| {
        let mut text = String::new();
        let _ = flate2::read::GzDecoder::new(ENGLISH).read_to_string(&mut text);
        text
    })
}

fn read_limited(path: &Path) -> Option<Vec<u8>> {
    let metadata = std::fs::metadata(path).ok()?;
    (metadata.is_file() && metadata.len() <= MAX_FILE_BYTES)
        .then(|| std::fs::read(path).ok())
        .flatten()
}

fn synonyms_from(folders: &[PathBuf], locale: &str, word: &str) -> Synonyms {
    let from_file = file_for(folders, locale)
        .and_then(|path| read_limited(&path))
        .map(|bytes| meanings_in(&bytes, word));
    let english = language_of(locale).eq_ignore_ascii_case("en");
    let available = from_file.is_some() || english;
    let meanings = from_file
        .filter(|meanings| !meanings.is_empty())
        .unwrap_or_else(|| {
            if english {
                listed_synonyms(english_list(), word)
            } else {
                Vec::new()
            }
        });
    Synonyms {
        available,
        meanings,
    }
}

#[tauri::command]
pub async fn word_synonyms(locale: String, word: String) -> Result<Synonyms, String> {
    let word = word.trim().to_owned();
    if word.is_empty() || word.chars().count() > MAX_WORD_CHARS {
        return Ok(Synonyms {
            available: true,
            meanings: Vec::new(),
        });
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut folders = vec![own_folder()?];
        folders.extend(office_folders());
        Ok(synonyms_from(&folders, &locale, &word))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn thesauri_in_extension(path: &Path) -> Result<Vec<(String, Vec<u8>)>, String> {
    let unreadable = || String::from(AppError::new("thesaurus.unreadable"));
    let file = std::fs::File::open(path).map_err(|_| unreadable())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|_| unreadable())?;
    let mut found = Vec::new();
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|_| unreadable())?;
        let locale = entry
            .name()
            .ok()
            .and_then(|name| locale_of(name.rsplit(['/', '\\']).next()?));
        let Some(locale) = locale else {
            continue;
        };
        let mut bytes = Vec::new();
        entry
            .by_ref()
            .take(MAX_FILE_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| unreadable())?;
        if u64::try_from(bytes.len()).unwrap_or(u64::MAX) <= MAX_FILE_BYTES {
            found.push((locale, bytes));
        }
    }
    Ok(found)
}

fn add_from(path: &Path, locale: &str, folder: &Path) -> Result<Vec<String>, String> {
    let name = path
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or_default();
    let found = if name.to_ascii_lowercase().ends_with(".dat") {
        let bytes = read_limited(path)
            .ok_or_else(|| String::from(AppError::new("thesaurus.unreadable")))?;
        vec![(locale_of(name).unwrap_or_else(|| locale.to_owned()), bytes)]
    } else {
        thesauri_in_extension(path)?
    };
    let usable: Vec<_> = found
        .into_iter()
        .filter(|(_, bytes)| is_thesaurus(bytes))
        .collect();
    if usable.is_empty() {
        return Err(AppError::new("thesaurus.none_inside").into());
    }
    std::fs::create_dir_all(folder)
        .map_err(|error| format!("failed to create {}: {error}", folder.display()))?;
    let mut added = Vec::new();
    for (locale, bytes) in usable {
        let target = folder.join(format!("th_{locale}.dat"));
        if locale_of(&format!("th_{locale}.dat")).is_none() {
            return Err(AppError::new("thesaurus.none_inside").into());
        }
        oleafly_core::atomic::write_owned_file(&target, &bytes)
            .map_err(|error| format!("failed to write {}: {error}", target.display()))?;
        added.push(locale);
    }
    Ok(added)
}

#[tauri::command]
pub async fn add_thesaurus(path: String, locale: String) -> Result<Vec<String>, String> {
    crate::path_grants::require_open(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        add_from(Path::new(&path), &locale, &own_folder()?)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const GERMAN: &str = "UTF-8\nHaus|1\n-|Bude|Heim\n";

    fn write(folder: &Path, name: &str, text: &str) {
        std::fs::create_dir_all(folder).unwrap();
        std::fs::write(folder.join(name), text).unwrap();
    }

    fn first_words(found: &Synonyms) -> Vec<String> {
        found
            .meanings
            .first()
            .map(|meaning| meaning.words.clone())
            .unwrap_or_default()
    }

    #[test]
    fn english_works_without_any_file() {
        let found = synonyms_from(&[], "en_GB", "Method");
        assert!(found.available);
        assert!(first_words(&found).contains(&"procedure".to_owned()));
        let british = synonyms_from(&[], "en_GB", "analyse");
        assert!(!british.meanings.is_empty());
        assert!(synonyms_from(&[], "en_US", "zzxq").meanings.is_empty());
    }

    #[test]
    fn other_languages_need_a_file_and_take_a_close_one() {
        let root = tempfile::tempdir().unwrap();
        let folders = vec![root.path().join("own"), root.path().join("office")];
        assert!(!synonyms_from(&folders, "de_AT", "Haus").available);
        write(&folders[1], "th_de_DE_v2.dat", GERMAN);
        let found = synonyms_from(&folders, "de_AT", "haus");
        assert!(found.available);
        assert_eq!(first_words(&found), ["Bude", "Heim"]);
        write(&folders[0], "th_de_AT.dat", "UTF-8\nHaus|1\n-|Eigenes\n");
        assert_eq!(
            first_words(&synonyms_from(&folders, "de-AT", "Haus")),
            ["Eigenes"]
        );
        assert!(!synonyms_from(&folders, "fr_FR", "maison").available);
    }

    #[test]
    fn a_file_is_added_under_its_language() {
        let root = tempfile::tempdir().unwrap();
        let own = root.path().join("own");
        write(root.path(), "th_de_DE_v2.dat", GERMAN);
        let added = add_from(&root.path().join("th_de_DE_v2.dat"), "en_US", &own).unwrap();
        assert_eq!(added, ["de_DE"]);
        write(root.path(), "mine.dat", GERMAN);
        assert_eq!(
            add_from(&root.path().join("mine.dat"), "it_IT", &own).unwrap(),
            ["it_IT"]
        );
        assert!(own.join("th_it_IT.dat").is_file());
        write(root.path(), "notes.dat", "hello\nworld\n");
        let refused = add_from(&root.path().join("notes.dat"), "it_IT", &own).unwrap_err();
        assert_eq!(
            crate::app_error::code(&refused).as_deref(),
            Some("thesaurus.none_inside")
        );
        assert!(add_from(&root.path().join("mine.dat"), "../up", &own).is_err());
    }

    #[test]
    fn a_libreoffice_extension_is_opened_for_its_thesaurus() {
        use std::io::Write;
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("dict-de.oxt");
        let mut archive = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        for (name, text) in [
            ("description.xml", "<x/>"),
            ("de/th_de_DE_v2.dat", GERMAN),
            ("de/de_DE.dic", "1\nHaus\n"),
        ] {
            archive.start_file(name, options).unwrap();
            archive.write_all(text.as_bytes()).unwrap();
        }
        archive.finish().unwrap();
        let own = root.path().join("own");
        assert_eq!(add_from(&path, "de_DE", &own).unwrap(), ["de_DE"]);
        assert_eq!(
            first_words(&synonyms_from(&[own], "de_DE", "Haus")),
            ["Bude", "Heim"]
        );
        write(root.path(), "broken.oxt", "nope");
        let refused = add_from(&root.path().join("broken.oxt"), "de_DE", root.path()).unwrap_err();
        assert_eq!(
            crate::app_error::code(&refused).as_deref(),
            Some("thesaurus.unreadable")
        );
    }
}
