use super::*;

struct Project {
    _directory: tempfile::TempDir,
    _env: std::sync::MutexGuard<'static, ()>,
    id: String,
    root: PathBuf,
}

impl Drop for Project {
    fn drop(&mut self) {
        std::env::remove_var("OLEAFLY_DATA_DIR");
    }
}

fn project(id: &str, files: &[(&str, &[u8])]) -> Project {
    let env = crate::paths::data_dir_env_lock();
    let directory = tempfile::tempdir().unwrap();
    std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
    let root = crate::paths::create_project_dir(id).unwrap();
    for (path, bytes) in files {
        let full = root.join(path);
        std::fs::create_dir_all(full.parent().unwrap()).unwrap();
        std::fs::write(full, bytes).unwrap();
    }
    Project {
        _directory: directory,
        _env: env,
        id: id.to_owned(),
        root,
    }
}

fn entries(project: &Project) -> Vec<FileEntry> {
    tauri::async_runtime::block_on(crate::project::list_files(project.id.clone())).unwrap()
}

const MAIN: &[u8] =
    b"\\documentclass{article}\n\\usepackage[latin1]{inputenc}\n\\begin{document}\nGr\xf6\xdfe\n\\input{kapitel}\n\\end{document}\n";
const CHAPTER: &[u8] = b"Stra\xdfe und caf\xe9.\n";

fn choice(path: &str, encoding: &str) -> LegacyChoice {
    LegacyChoice {
        path: path.to_owned(),
        encoding: encoding.to_owned(),
    }
}

#[test]
fn finds_every_file_that_is_not_utf8_with_the_opened_one_first() {
    let project = project(
        "legacy-scan",
        &[
            ("main.tex", MAIN),
            ("kapitel.tex", CHAPTER),
            ("modern.tex", "Größe".as_bytes()),
            ("plain.tex", b"ascii"),
            ("logo.png", b"\x89PNG\xff"),
        ],
    );
    let found = scan(
        &project.id,
        "kapitel.tex",
        Some("main.tex"),
        &entries(&project),
    )
    .unwrap();
    let paths: Vec<_> = found.files.iter().map(|file| file.path.as_str()).collect();
    assert_eq!(paths, ["kapitel.tex", "main.tex"]);
    assert_eq!(found.files[0].encoding, "windows-1252");
    assert_eq!(found.files[0].sample, ["Straße und café."]);
    assert!(found.choices.contains(&"ISO-8859-2".to_owned()));
}

#[test]
fn shows_how_another_encoding_would_read() {
    let project = project("legacy-preview", &[("kapitel.tex", CHAPTER)]);
    assert_eq!(
        preview(&project.id, "kapitel.tex", "macintosh").unwrap(),
        Some(vec!["Stra\u{fb02}e und caf\u{c8}.".to_owned()])
    );
    assert_eq!(
        preview(&project.id, "kapitel.tex", "Shift_JIS").unwrap(),
        None
    );
}

#[test]
fn converts_the_project_declares_utf8_and_keeps_the_originals() {
    let project = project(
        "legacy-convert",
        &[
            ("main.tex", MAIN),
            ("teile/kapitel.tex", CHAPTER),
            ("extra.tex", b"\\usepackage[ansinew]{inputenc}\n"),
        ],
    );
    let done = convert(
        &project.id,
        &[
            choice("main.tex", "windows-1252"),
            choice("teile/kapitel.tex", "windows-1252"),
        ],
        &entries(&project),
    )
    .unwrap();
    assert_eq!(done.converted, ["main.tex", "teile/kapitel.tex"]);
    assert_eq!(done.declared, ["extra.tex"]);
    assert!(done.failed.is_empty());

    let read = |path: &str| std::fs::read_to_string(project.root.join(path)).unwrap();
    assert!(read("main.tex").contains("\\usepackage[utf8]{inputenc}"));
    assert!(read("main.tex").contains("Größe"));
    assert_eq!(read("teile/kapitel.tex"), "Straße und café.\n");
    assert!(read("extra.tex").contains("[utf8]"));

    let originals = PathBuf::from(done.originals.unwrap());
    assert_eq!(std::fs::read(originals.join("main.tex")).unwrap(), MAIN);
    assert_eq!(
        std::fs::read(originals.join("teile/kapitel.tex")).unwrap(),
        CHAPTER
    );
    let again = scan(
        &project.id,
        "main.tex",
        Some("main.tex"),
        &entries(&project),
    )
    .unwrap();
    assert!(again.files.is_empty());
}

#[test]
fn leaves_a_file_alone_when_the_encoding_does_not_fit() {
    let project = project("legacy-refuse", &[("main.tex", MAIN), ("b.tex", CHAPTER)]);
    let done = convert(
        &project.id,
        &[choice("main.tex", "ISO-2022-JP"), choice("b.tex", "latin1")],
        &entries(&project),
    )
    .unwrap();
    assert_eq!(done.converted, ["b.tex"]);
    assert_eq!(done.failed.len(), 1);
    assert!(done.failed[0]
        .message
        .contains("legacy_files.wrong_encoding"));
    assert_eq!(std::fs::read(project.root.join("main.tex")).unwrap(), MAIN);
    assert!(done.declared.is_empty());
}

#[test]
fn never_leaves_the_project_folder() {
    let project = project("legacy-escape", &[("main.tex", MAIN)]);
    let outside = project.root.parent().unwrap().join("outside.tex");
    std::fs::write(&outside, CHAPTER).unwrap();
    let done = convert(
        &project.id,
        &[choice("../outside.tex", "windows-1252")],
        &entries(&project),
    )
    .unwrap();
    assert!(done.converted.is_empty());
    assert_eq!(std::fs::read(&outside).unwrap(), CHAPTER);
}
