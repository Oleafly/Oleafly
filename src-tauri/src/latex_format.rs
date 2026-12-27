use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tex_fmt::args::{Args, OptionArgs};
use tex_fmt::format::format_file;

pub const MAX_LATEX_FORMAT_BYTES: usize = 8 * 1024 * 1024;
const MAX_PASSES: usize = 4;
const VERBATIM_ENVIRONMENTS: [&str; 18] = [
    "verbatim*",
    "Verbatim*",
    "BVerbatim",
    "BVerbatim*",
    "LVerbatim",
    "LVerbatim*",
    "SaveVerbatim",
    "VerbatimOut",
    "alltt",
    "tcblisting",
    "tcblisting*",
    "luacode",
    "luacode*",
    "pycode",
    "pyconsole",
    "sageblock",
    "asy",
    "rawhtml",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LatexFormatOptions {
    pub indent: u8,
    pub wrap_at: Option<usize>,
    pub align_tables: bool,
    pub align_math: bool,
    #[serde(default)]
    pub verbatim: Vec<String>,
}

impl Default for LatexFormatOptions {
    fn default() -> Self {
        Self {
            indent: 2,
            wrap_at: None,
            align_tables: true,
            align_math: true,
            verbatim: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LatexFormatError {
    TooLarge,
    Failed,
    TextChanged,
}

fn arguments(options: &LatexFormatOptions) -> Args {
    let mut chosen = OptionArgs {
        wrap: Some(options.wrap_at.is_some()),
        wraplen: options.wrap_at,
        tabsize: Some(options.indent.clamp(1, 8)),
        format_tables: Some(options.align_tables),
        format_math: Some(options.align_math),
        verbatims: VERBATIM_ENVIRONMENTS
            .iter()
            .map(|name| (*name).to_owned())
            .chain(options.verbatim.iter().cloned())
            .collect(),
        stdin: Some(true),
        noconfig: Some(true),
        ..OptionArgs::default()
    };
    chosen.merge(OptionArgs::defaults());
    let mut args = Args::from(chosen);
    args.resolve(&mut Vec::new());
    args
}

fn written(text: &str) -> impl Iterator<Item = char> + '_ {
    text.chars()
        .filter(|character| !character.is_whitespace() && *character != '%')
}

pub fn format_latex(
    text: &str,
    file: &Path,
    options: &LatexFormatOptions,
) -> Result<String, LatexFormatError> {
    if text.len() > MAX_LATEX_FORMAT_BYTES {
        return Err(LatexFormatError::TooLarge);
    }
    if text.trim().is_empty() {
        return Ok(text.to_owned());
    }
    let args = arguments(options);
    let formatted = catch_unwind(AssertUnwindSafe(|| {
        let mut current = format_file(text, file, &args, &mut Vec::new());
        for _ in 1..MAX_PASSES {
            let next = format_file(&current, file, &args, &mut Vec::new());
            if next == current {
                break;
            }
            current = next;
        }
        current
    }))
    .map_err(|_| LatexFormatError::Failed)?;
    if written(text).eq(written(&formatted)) {
        Ok(formatted)
    } else {
        Err(LatexFormatError::TextChanged)
    }
}

#[tauri::command]
pub async fn format_latex_source(
    path: String,
    text: String,
    options: LatexFormatOptions,
) -> Result<String, LatexFormatError> {
    tauri::async_runtime::spawn_blocking(move || {
        format_latex(&text, &PathBuf::from(path), &options)
    })
    .await
    .unwrap_or(Err(LatexFormatError::Failed))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn format(text: &str) -> String {
        format_latex(text, Path::new("main.tex"), &LatexFormatOptions::default()).unwrap()
    }

    #[test]
    fn indents_environments_and_aligns_tables() {
        let source = "\\begin{document}\n\\begin{itemize}\n\\item One\n\\item Two\n\\end{itemize}\n\\begin{tabular}{ll}\na & bbbb \\\\\naaaa & b \\\\\n\\end{tabular}\n\\end{document}\n";
        let formatted = format(source);
        assert!(formatted.contains("\n  \\item One\n"), "{formatted}");
        assert!(formatted.contains("a    & bbbb"), "{formatted}");
        assert_eq!(format(&formatted), formatted);
    }

    #[test]
    fn keeps_line_endings_verbatim_text_and_switched_off_regions() {
        let source = "\\begin{verbatim}\n   a   b\n\\end{verbatim}\n% tex-fmt: off\n\\begin{itemize}\n\\item x\n\\end{itemize}\n% tex-fmt: on\n";
        assert_eq!(format(source), source);
        let windows = source.replace('\n', "\r\n");
        assert_eq!(format(&windows), windows);
    }

    #[test]
    fn leaves_code_environments_alone() {
        for name in ["alltt", "tcblisting", "Verbatim*", "mycode"] {
            let source = format!("\\begin{{{name}}}\nif x:\n    y  =  1\n\\end{{{name}}}\n");
            let options = LatexFormatOptions {
                verbatim: vec!["mycode".to_owned()],
                ..LatexFormatOptions::default()
            };
            assert_eq!(
                format_latex(&source, Path::new("main.tex"), &options).unwrap(),
                source,
                "{name}"
            );
        }
    }

    #[test]
    fn wraps_only_when_asked() {
        let source = format!("{}\n", "word ".repeat(60).trim_end());
        assert_eq!(format(&source).lines().count(), 1);
        let wrapped = format_latex(
            &source,
            Path::new("main.tex"),
            &LatexFormatOptions {
                wrap_at: Some(80),
                ..LatexFormatOptions::default()
            },
        )
        .unwrap();
        assert!(wrapped.lines().count() > 3);
        assert!(wrapped.lines().all(|line| line.chars().count() <= 80));
    }

    #[test]
    fn leaves_unfinished_and_empty_text_readable() {
        assert_eq!(format(""), "");
        assert_eq!(format("  \n"), "  \n");
        let unfinished = "\\begin{itemize}\n\\item a {\n\\end{enumerate}\n}}}\n";
        assert!(written(&format(unfinished)).eq(written(unfinished)));
    }

    #[test]
    fn refuses_a_file_that_is_too_large() {
        let text = "a".repeat(MAX_LATEX_FORMAT_BYTES + 1);
        assert_eq!(
            format_latex(&text, Path::new("main.tex"), &LatexFormatOptions::default()),
            Err(LatexFormatError::TooLarge)
        );
    }
}
