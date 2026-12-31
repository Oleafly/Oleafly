//! On Windows, Tectonic stops looking for a file when a folder has the name it
//! asks for ("Access is denied"), and a `LaTeX/` folder hides the `latex` format.
//! Tectonic's `--hide` option compares paths case-sensitively and skips them.

use std::collections::{HashSet, VecDeque};
use std::ffi::OsString;
use std::path::{Path, PathBuf};

const FORMAT_NAME: &str = "latex";
const BARE_NAME_EXTENSIONS: [&str; 10] = [
    "tex", "bib", "bst", "sty", "cls", "pdf", "png", "jpg", "jpeg", "eps",
];
const MAX_FOLDERS: usize = 1_000;
// Windows CreateProcessW allows 32,767 characters for the entire command line.
const MAX_ARGUMENT_CHARS: usize = 12_000;
const ARGUMENT_OVERHEAD: usize = 3;

#[derive(Default)]
struct Found {
    format: Vec<PathBuf>,
    beside_a_file: Vec<PathBuf>,
    at_the_top: Vec<PathBuf>,
}

fn same_name(left: &str, right: &str) -> bool {
    left == right || left.to_lowercase() == right.to_lowercase()
}

fn bare_name_stem(name: &str) -> Option<String> {
    let (stem, extension) = name.rsplit_once('.')?;
    BARE_NAME_EXTENSIONS
        .iter()
        .any(|known| extension.eq_ignore_ascii_case(known))
        .then(|| stem.to_owned())
}

fn scan_directory(
    dir: &Path,
    relative: &Path,
    queue: &mut VecDeque<PathBuf>,
) -> (Vec<String>, Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (Vec::new(), Vec::new());
    };
    let mut folders = Vec::new();
    let mut stems = Vec::new();
    for entry in entries.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let linked_folder = kind.is_symlink() && entry.path().is_dir();
        if kind.is_dir() || linked_folder {
            if name.starts_with('.') {
                continue;
            }
            if !linked_folder {
                queue.push_back(relative.join(&name));
            }
            folders.push(name);
        } else if let Some(stem) = bare_name_stem(&name) {
            stems.push(stem);
        }
    }
    (folders, stems)
}

fn record_folder(root: &Path, relative: &Path, name: String, stems: &[String], found: &mut Found) {
    let folder_path = root.join(relative);
    let mut has_twin = false;
    for stem in stems.iter().filter(|stem| same_name(stem, &name)) {
        has_twin = true;
        found.beside_a_file.push(folder_path.join(stem));
    }
    if has_twin {
        found.beside_a_file.push(folder_path.join(&name));
    }
    if relative.as_os_str().is_empty() {
        if same_name(&name, FORMAT_NAME) {
            found.format.push(root.join(FORMAT_NAME));
        }
        found.at_the_top.push(root.join(name.to_lowercase()));
        found.at_the_top.push(root.join(name));
    }
}

fn look_in(root: &Path, found: &mut Found) {
    let mut queue = VecDeque::from([PathBuf::new()]);
    let mut visited = 0;
    while let Some(relative) = queue.pop_front() {
        visited += 1;
        if visited > MAX_FOLDERS {
            return;
        }
        let (folders, stems) = scan_directory(&root.join(&relative), &relative, &mut queue);
        for name in folders {
            record_folder(root, &relative, name, &stems, found);
        }
    }
}

fn folders_to_hide(roots: &[&Path], prefix_len: usize) -> Vec<PathBuf> {
    let mut found = Found::default();
    for root in roots {
        look_in(root, &mut found);
    }
    let mut seen = HashSet::new();
    let mut length = 0;
    found
        .format
        .into_iter()
        .chain(found.beside_a_file)
        .chain(found.at_the_top)
        .filter(|path| seen.insert(path.clone()))
        .take_while(|path| {
            length += path.as_os_str().len() + prefix_len + ARGUMENT_OVERHEAD;
            length <= MAX_ARGUMENT_CHARS
        })
        .collect()
}

pub fn hide_arguments_with_prefix(roots: &[&Path], prefix: &str) -> Vec<OsString> {
    if !cfg!(windows) {
        return Vec::new();
    }
    folders_to_hide(roots, prefix.len())
        .into_iter()
        .map(|folder| {
            let mut argument = OsString::from(prefix);
            argument.push(folder);
            argument
        })
        .collect()
}

pub fn hide_arguments(roots: &[&Path]) -> Vec<OsString> {
    hide_arguments_with_prefix(roots, "--hide=")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(files: &[&str]) -> tempfile::TempDir {
        let directory = tempfile::tempdir().unwrap();
        for path in files {
            let file = directory.path().join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "x").unwrap();
        }
        directory
    }

    fn hidden(directory: &tempfile::TempDir) -> Vec<String> {
        folders_to_hide(&[directory.path()], "--hide=".len())
            .iter()
            .map(|path| {
                path.strip_prefix(directory.path())
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/")
            })
            .collect()
    }

    #[test]
    fn a_folder_called_latex_in_any_case_comes_first() {
        let directory = project(&["main.tex", "Art/a.png", "LaTeX/notes.txt"]);
        let hidden = hidden(&directory);
        assert_eq!(hidden[0], "latex");
        assert!(hidden.contains(&"LaTeX".to_owned()));
        assert!(hidden.contains(&"Art".to_owned()) && hidden.contains(&"art".to_owned()));
    }

    #[test]
    fn a_folder_beside_a_file_of_its_name_is_hidden_as_the_file_is_spelled() {
        let directory = project(&[
            "main.tex",
            "thesis.bib",
            "Thesis/one.tex",
            "chapters/intro.tex",
            "chapters/intro/figure.png",
            "chapters/method/plot.png",
            "figures/plot.pdf",
            "figures/plot/raw.csv",
            "styles/theme.sty",
            "styles/theme/logo.png",
        ]);
        let hidden = hidden(&directory);
        assert!(hidden.contains(&"thesis".to_owned()));
        assert!(hidden.contains(&"chapters/intro".to_owned()));
        assert!(hidden.contains(&"figures/plot".to_owned()));
        assert!(hidden.contains(&"styles/theme".to_owned()));
        assert!(!hidden.contains(&"chapters/method".to_owned()));
    }

    #[test]
    fn hidden_and_missing_folders_add_nothing() {
        let directory = project(&["main.tex", ".git/config", ".oleafly/build/x.aux"]);
        assert!(hidden(&directory).is_empty());
        assert!(folders_to_hide(&[Path::new("/no/such/project")], "--hide=".len()).is_empty());
    }

    #[test]
    fn a_project_with_very_many_folders_keeps_the_command_line_short() {
        let names: Vec<String> = (0..700)
            .map(|number| format!("folder-with-a-long-name-{number}/a.png"))
            .chain(["zz/a.png".to_owned(), "zz.tex".to_owned()])
            .collect();
        let directory = project(&names.iter().map(String::as_str).collect::<Vec<_>>());
        let prefix = "--pdf-engine-opt=--hide=";
        let paths = folders_to_hide(&[directory.path()], prefix.len());
        let length: usize = paths
            .iter()
            .map(|path| path.as_os_str().len() + prefix.len() + ARGUMENT_OVERHEAD)
            .sum();
        assert!(length <= MAX_ARGUMENT_CHARS && paths.len() > 20);
        assert_eq!(paths[0], directory.path().join("zz"));
    }

    #[test]
    fn overlapping_roots_are_deduplicated_within_one_budget() {
        let directory = project(&["paper/refs.bib", "paper/refs/a.pdf"]);
        let paper = directory.path().join("paper");
        let paths = folders_to_hide(&[&paper, directory.path()], "--hide=".len());
        let refs_count = paths
            .iter()
            .filter(|path| **path == paper.join("refs"))
            .count();
        assert_eq!(refs_count, 1);
    }

    #[test]
    fn only_windows_gets_the_arguments() {
        let directory = project(&["main.tex", "references.bib", "references/a.pdf"]);
        let arguments = hide_arguments(&[directory.path()]);
        assert_eq!(arguments.is_empty(), !cfg!(windows));
        assert!(arguments
            .iter()
            .all(|argument| argument.to_string_lossy().starts_with("--hide=")));
    }
}
