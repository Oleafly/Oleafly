use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;

use crate::manifest::read_project_json;

const TITLE_READ_BYTES: u64 = 256 * 1024;
const TITLE_MAX_CHARS: usize = 120;

pub fn imported_project_title(dir: &Path, main_doc: Option<&str>, fallback: &str) -> String {
    found_title(dir, main_doc).unwrap_or_else(|| cleaned_name(fallback))
}

pub fn found_title(dir: &Path, main_doc: Option<&str>) -> Option<String> {
    project_json_name(dir).or_else(|| main_doc.and_then(|main| document_title(&dir.join(main))))
}

pub fn project_json_name(dir: &Path) -> Option<String> {
    let value: serde_json::Value = read_project_json(dir)?;
    usable(value.get("name")?.as_str()?)
}

pub fn document_title(path: &Path) -> Option<String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(TITLE_READ_BYTES)
        .read_to_end(&mut bytes)
        .ok()?;
    let text = leading_text(&bytes)?;
    let extension = path
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "tex" | "ltx" | "latex" => latex_title(text),
        "typ" => typst_title(text),
        "md" | "markdown" | "qmd" | "rmd" => front_matter_title(text),
        _ => None,
    }
}

/// The text, without the character that the size limit cut in half at the end.
fn leading_text(bytes: &[u8]) -> Option<&str> {
    match std::str::from_utf8(bytes) {
        Ok(text) => Some(text),
        Err(error) if error.error_len().is_none() => {
            std::str::from_utf8(&bytes[..error.valid_up_to()]).ok()
        }
        Err(_) => None,
    }
}

fn usable(title: &str) -> Option<String> {
    let collapsed = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    Some(collapsed.chars().take(TITLE_MAX_CHARS).collect())
}

fn without_latex_comments(text: &str) -> String {
    text.lines()
        .map(|line| {
            let mut escaped = false;
            for (at, character) in line.char_indices() {
                match character {
                    '\\' => escaped = !escaped,
                    '%' if !escaped => return &line[..at],
                    _ => escaped = false,
                }
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn group_end(text: &str, open: usize) -> Option<usize> {
    let mut depth = 0_usize;
    let mut chars = text[open..].char_indices();
    while let Some((offset, character)) = chars.next() {
        match character {
            '\\' => {
                chars.next();
            }
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(open + offset);
                }
            }
            _ => {}
        }
    }
    None
}

static TITLE_COMMAND: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\\title\s*(?:\[[^\]]*\]\s*)?\{").unwrap());
static NOTE_COMMAND: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\\(?:thanks|footnote)\s*\{").unwrap());
static LINE_BREAK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\\\\(?:\s*\[[^\]]*\])?|\\newline\b").unwrap());
static COMMAND: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\[A-Za-z@]+\*?").unwrap());

fn latex_title(text: &str) -> Option<String> {
    let text = without_latex_comments(text);
    let found = TITLE_COMMAND.find_iter(&text).find(|found| {
        let before = text[..found.start()].chars().last();
        !before.is_some_and(|character| character.is_ascii_alphabetic() || character == '@')
    })?;
    let open = found.end() - 1;
    let close = group_end(&text, open)?;
    let mut title = text[open + 1..close].to_string();
    while let Some(note) = NOTE_COMMAND.find(&title) {
        let open = note.end() - 1;
        let close = group_end(&title, open).unwrap_or(title.len() - 1);
        title.replace_range(note.start()..=close, "");
    }
    let title = LINE_BREAK.replace_all(&title, " ");
    let title = title
        .replace("\\&", "&")
        .replace("\\%", "%")
        .replace("\\_", "_")
        .replace("\\#", "#")
        .replace('~', " ");
    let title = COMMAND.replace_all(&title, "");
    usable(&title.replace(['{', '}'], ""))
}

// Pandoc's Typst files also set `abstract-title: [Abstract]`, which is not the title.
static TYPST_TITLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?:^|[^\w-])title\s*:\s*(?:"((?:[^"\\]|\\.)*)"|\[([^\]]*)\])"#).unwrap()
});

fn typst_title(text: &str) -> Option<String> {
    let found = TYPST_TITLE.captures(text)?;
    let raw = found.get(1).or_else(|| found.get(2))?.as_str();
    usable(&raw.replace("\\\"", "\"").replace(['*', '_'], ""))
}

fn front_matter_title(text: &str) -> Option<String> {
    usable(&crate::front_matter::split(text)?.scalar("title")?)
}

const NAME_EXTENSIONS: &[&str] = &[
    "zip", "docx", "odt", "md", "markdown", "qmd", "rmd", "tex", "typ", "html", "htm", "tgz", "gz",
    "tar",
];

fn without_extension(name: &str) -> &str {
    match name.rsplit_once('.') {
        Some((stem, extension))
            if !stem.is_empty()
                && NAME_EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str()) =>
        {
            without_extension(stem)
        }
        _ => name,
    }
}

pub fn cleaned_name(raw: &str) -> String {
    let stem = without_extension(raw.trim());
    let joined = stem.contains(['-', '_']);
    let words: Vec<String> = stem
        .split(|character: char| character == '-' || character == '_' || character.is_whitespace())
        .filter(|word| !word.is_empty())
        .enumerate()
        .map(|(index, word)| match index {
            0 => sentence_case_word(word, true),
            _ if joined => sentence_case_word(word, false),
            _ => word.to_string(),
        })
        .collect();
    usable(&words.join(" ")).unwrap_or_else(|| "Imported project".to_string())
}

fn sentence_case_word(word: &str, first: bool) -> String {
    let mut characters = word.chars();
    let Some(head) = characters.next() else {
        return String::new();
    };
    let tail: String = characters.collect();
    let capitalized =
        head.is_uppercase() && tail.chars().all(|character| !character.is_uppercase());
    if first {
        if tail.chars().any(char::is_uppercase) {
            return word.to_string();
        }
        return head.to_uppercase().chain(tail.chars()).collect();
    }
    if capitalized {
        return head.to_lowercase().chain(tail.chars()).collect();
    }
    word.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_and_folder_names_become_sentence_case_titles() {
        assert_eq!(cleaned_name("coastal-paper"), "Coastal paper");
        assert_eq!(cleaned_name("Rainfall_Report.docx"), "Rainfall report");
        assert_eq!(cleaned_name("heat-island-notes.md"), "Heat island notes");
        assert_eq!(cleaned_name("barrier-islands"), "Barrier islands");
        assert_eq!(cleaned_name("sample-files"), "Sample files");
        assert_eq!(cleaned_name("NASA_GISS-data"), "NASA GISS data");
        assert_eq!(cleaned_name("arXiv:1810.04805"), "arXiv:1810.04805");
        assert_eq!(cleaned_name("paper.v2"), "Paper.v2");
        assert_eq!(cleaned_name("lesson-01.tar.gz"), "Lesson 01");
        assert_eq!(cleaned_name("  "), "Imported project");
        assert_eq!(cleaned_name("Root Paper"), "Root Paper");
        assert_eq!(cleaned_name("thesis draft"), "Thesis draft");
    }

    #[test]
    fn a_huge_project_file_is_not_read_into_memory() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("project.json");
        std::fs::write(&file, r#"{"name":"Paper"}"#).unwrap();
        assert_eq!(project_json_name(dir.path()).as_deref(), Some("Paper"));
        let padding = " ".repeat(crate::MAX_MANIFEST_BYTES as usize);
        std::fs::write(&file, format!(r#"{{"name":"Paper"}}{padding}"#)).unwrap();
        assert_eq!(project_json_name(dir.path()), None);
    }

    #[test]
    fn latex_titles_lose_markup_notes_and_line_breaks() {
        let text = "% \\title{Old}\n\\documentclass{article}\n\\newcommand\\subtitle{x}\n\\title[Short]{Coastal \\textbf{Erosion}\\\\ and\n Sea~Level\\thanks{Funded by \\emph{X}.}}\n\\maketitle";
        assert_eq!(
            latex_title(text).as_deref(),
            Some("Coastal Erosion and Sea Level")
        );
        assert_eq!(latex_title("\\maketitle\n\\subtitle{No}"), None);
        assert_eq!(latex_title("\\title{  }"), None);
    }

    #[test]
    fn typst_and_markdown_titles_come_from_the_document_settings() {
        assert_eq!(
            typst_title("#set document(title: \"Heat islands\", author: \"A\")").as_deref(),
            Some("Heat islands")
        );
        assert_eq!(
            typst_title("#show: conf.with(\n  title: [Field *diary*],\n)").as_deref(),
            Some("Field diary")
        );
        let pandoc =
            "#show: doc => conf(\n  abstract-title: [Abstract],\n  subtitle: [Part one],\n";
        assert_eq!(typst_title(pandoc), None);
        assert_eq!(
            typst_title(&format!("{pandoc}  title: [Rainfall],\n)")).as_deref(),
            Some("Rainfall")
        );
        assert_eq!(
            front_matter_title("---\ntitle: \"Rainfall report\"\nauthor: Me\n---\n# Body\n")
                .as_deref(),
            Some("Rainfall report")
        );
        assert_eq!(front_matter_title("# Just a heading\n"), None);
    }

    #[test]
    fn a_long_document_cut_inside_a_character_still_has_its_title() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("main.tex");
        let head = "\\title{Coastal erosion}\n";
        let fill = "x".repeat(TITLE_READ_BYTES as usize - head.len() - 1);
        std::fs::write(&main, format!("{head}{fill}é and more")).unwrap();
        assert_eq!(document_title(&main).as_deref(), Some("Coastal erosion"));
        std::fs::write(&main, b"\\title{Caf\xe9}").unwrap();
        assert_eq!(document_title(&main), None);
    }

    #[test]
    fn a_project_file_name_wins_then_the_main_document_then_the_cleaned_name() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("main.tex"),
            "\\documentclass{article}\n\\title{Coastal erosion}\n",
        )
        .unwrap();
        assert_eq!(
            imported_project_title(dir.path(), Some("main.tex"), "coastal-paper"),
            "Coastal erosion"
        );
        assert_eq!(
            imported_project_title(dir.path(), None, "coastal-paper"),
            "Coastal paper"
        );
        std::fs::write(
            dir.path().join("project.json"),
            r#"{"name": "Erosion study", "main_doc": "main.tex"}"#,
        )
        .unwrap();
        assert_eq!(
            imported_project_title(dir.path(), Some("main.tex"), "coastal-paper"),
            "Erosion study"
        );
        std::fs::write(
            dir.path().join("project.json"),
            r#"{"name": " ", "main_doc": "main.tex"}"#,
        )
        .unwrap();
        assert_eq!(
            imported_project_title(dir.path(), Some("main.tex"), "coastal-paper"),
            "Coastal erosion"
        );
        assert_eq!(
            imported_project_title(dir.path(), Some("missing.tex"), "coastal-paper"),
            "Coastal paper"
        );
    }
}
