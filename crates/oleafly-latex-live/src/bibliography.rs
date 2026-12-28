//! The bibliographies of the last PDF build, since the live engine doesn't
//! run BibTeX or Biber.

use std::collections::BTreeMap;
use std::path::Path;

const MAX_FOLDERS: usize = 4;
const MAX_FILES: usize = 100;

/// Every `.bbl` file a build left in its folder, by the name the document
/// opens it with. Packages for several bibliographies write one for each, and
/// some do so for every chapter.
pub fn built_bibliographies(build_dir: &Path) -> BTreeMap<String, String> {
    let mut found = BTreeMap::new();
    collect(build_dir, "", MAX_FOLDERS, &mut found);
    found
}

fn collect(folder: &Path, prefix: &str, deeper: usize, found: &mut BTreeMap<String, String>) {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let (Ok(kind), Ok(name)) = (entry.file_type(), entry.file_name().into_string()) else {
            continue;
        };
        if kind.is_dir() && deeper > 0 {
            collect(
                &entry.path(),
                &format!("{prefix}{name}/"),
                deeper - 1,
                found,
            );
        } else if kind.is_file() && name.ends_with(".bbl") && found.len() < MAX_FILES {
            if let Ok(bytes) = std::fs::read(entry.path()) {
                let text = live_bibliography(&String::from_utf8_lossy(&bytes));
                found.insert(format!("{prefix}{name}"), text);
            }
        }
    }
}

const BUILT_BBL: &str = "% $ biblatex bbl format version 3.2 $";
const LIVE_BBL: &str = "% $ biblatex bbl format version 3.3 $";

/// A bibliography as TeXyoN's newer biblatex reads it. Format
/// 3.3 names each list with one more part and gives each entry one more
/// argument, and refuses a file that says 3.2. BibTeX's own files have no
/// version and stay as they are.
fn live_bibliography(bbl: &str) -> String {
    if !bbl.contains(BUILT_BBL) {
        return bbl.to_owned();
    }
    let mut live = String::with_capacity(bbl.len() + 1024);
    let mut rest = bbl;
    while let Some(at) = rest.find('\\') {
        let (before, command) = rest.split_at(at);
        live.push_str(before);
        let (arguments, missing) = if command.starts_with("\\datalist[") {
            (1, "/global")
        } else if command.starts_with("\\entry{") {
            (3, "{}")
        } else {
            (0, "")
        };
        let end = match end_of_arguments(command, arguments) {
            Some(end) if arguments == 1 => end - 1,
            Some(end) if arguments > 1 => end,
            _ => {
                live.push('\\');
                rest = &command[1..];
                continue;
            }
        };
        live.push_str(&command[..end]);
        live.push_str(missing);
        rest = &command[end..];
    }
    live.push_str(rest);
    live.replacen(BUILT_BBL, LIVE_BBL, 1)
}

/// Where a command's last braced argument ends. BibTeX breaks long lines, so
/// there can be spaces and new lines anywhere between them.
fn end_of_arguments(command: &str, arguments: usize) -> Option<usize> {
    let (mut depth, mut left, mut escaped) = (0_usize, arguments, false);
    for (at, character) in command.char_indices() {
        match character {
            _ if left == 0 => return None,
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            '{' => depth += 1,
            '}' if depth == 1 => {
                (depth, left) = (0, left - 1);
                if left == 0 {
                    return Some(at + 1);
                }
            }
            '}' => depth = depth.checked_sub(1)?,
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_biblatex_bibliography_is_brought_to_the_format_the_live_engine_reads() {
        let built = concat!(
            "% $ biblatex auxiliary file $\n% $ biblatex bbl format version 3.2 $\n",
            "\\datalist[entry]{nty/global//global/global}\n",
            "  \\entry{a}{book}{}\n    \\field{title}{{The \\{ Book}}\n  \\endentry\n",
            "  \\entry{b}{online}{labelnumber={1},\n  uniquename=false}\n  \\endentry\n",
        );
        let live = concat!(
            "% $ biblatex auxiliary file $\n% $ biblatex bbl format version 3.3 $\n",
            "\\datalist[entry]{nty/global//global/global/global}\n",
            "  \\entry{a}{book}{}{}\n    \\field{title}{{The \\{ Book}}\n  \\endentry\n",
            "  \\entry{b}{online}{labelnumber={1},\n  uniquename=false}{}\n  \\endentry\n",
        );
        assert_eq!(live_bibliography(built), live);
        for kept in [
            "\\begin{thebibliography}{1}\n\\end{thebibliography}\n",
            "",
            "% $ biblatex bbl format version 3.3 $\n\\datalist[entry]{a}\n",
        ] {
            assert_eq!(live_bibliography(kept), kept);
        }
    }

    #[test]
    fn a_bibliography_that_was_cut_short_is_left_as_it_is() {
        let cut = "% $ biblatex bbl format version 3.2 $\n\\entry{a}{book";
        assert_eq!(
            live_bibliography(cut),
            "% $ biblatex bbl format version 3.3 $\n\\entry{a}{book"
        );
    }

    #[test]
    fn every_bibliography_of_a_build_is_found_by_the_name_the_document_uses() {
        let build = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(build.path().join("chapters")).unwrap();
        for (name, text) in [
            (
                "main.bbl",
                "% $ biblatex bbl format version 3.2 $\n\\entry{a}{book}{}\n",
            ),
            ("personal.bbl", "mine"),
            ("chapters/one.bbl", "one"),
            ("main.aux", "no"),
        ] {
            std::fs::write(build.path().join(name), text).unwrap();
        }
        let found = built_bibliographies(build.path());
        assert_eq!(
            found.keys().map(String::as_str).collect::<Vec<_>>(),
            ["chapters/one.bbl", "main.bbl", "personal.bbl"]
        );
        assert!(found["main.bbl"].ends_with("\\entry{a}{book}{}{}\n"));
        assert!(built_bibliographies(&build.path().join("gone")).is_empty());
    }
}
