//! Finds the program a step names and builds the environment it starts in.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::ScriptLanguage;
use crate::app_error::AppError;
use crate::program_locator::{self, Located, MatchRules, ProgramKind, RejectReason};
use crate::terminal::shell::{git_bash_path, SystemProbe};

const MAX_NAMES: usize = 200;

/// Where a program is looked up, best first: the user's own PATH, then the TeX
/// distributions Oleafly knows, then the tools Oleafly ships.
pub(super) fn search_dirs() -> Vec<PathBuf> {
    let mut dirs = program_locator::search_dirs();
    dirs.extend(crate::tex_distro::tex_bin_dirs());
    if let Some(own) = oleafly_core::sidecar::executable_dir() {
        dirs.extend(oleafly_core::sidecar::bundled_tool_dirs(&own));
    }
    program_locator::normalize_dirs(dirs, cfg!(windows), Path::is_dir)
}

fn is_path(name: &str) -> bool {
    name.contains('/') || (cfg!(windows) && name.contains('\\')) || name.starts_with('~')
}

fn not_found(name: &str, reason: RejectReason) -> AppError {
    let code = match reason {
        RejectReason::PowerShellScript => "actions.powershell_script",
        RejectReason::Directory | RejectReason::NotExecutable => "actions.not_a_program",
        _ => "actions.program_not_found",
    };
    AppError::new(code).param("program", name)
}

/// Looks a program up the way a terminal would. A relative path starts at the
/// project folder, whatever folder the step runs in.
pub(super) fn locate(name: &str, project: &Path, dirs: &[PathBuf]) -> Result<Located, AppError> {
    if is_path(name) {
        let home = crate::paths::home_dir().ok();
        let path = program_locator::expand_tilde(Path::new(name), home.as_deref());
        let path = if path.is_absolute() {
            path
        } else {
            project.join(path)
        };
        return program_locator::locate_path(&path).map_err(|reason| not_found(name, reason));
    }
    if !program_locator::valid_program_name(name) {
        return Err(not_found(name, RejectReason::NotFound));
    }
    let pathext = std::env::var("PATHEXT").ok();
    let mut rules = MatchRules::current(false);
    rules.pathext = pathext.as_deref();
    let (found, rejected) = program_locator::search_in(dirs, name, rules);
    found.ok_or_else(|| {
        let reason = rejected
            .first()
            .map_or(RejectReason::NotFound, |entry| entry.reason);
        not_found(name, reason)
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocatedProgram {
    name: String,
    path: Option<String>,
}

pub(super) fn locate_all(names: Vec<String>, project: &Path) -> Vec<LocatedProgram> {
    let dirs = search_dirs();
    names
        .into_iter()
        .take(MAX_NAMES)
        .map(|name| {
            let path = locate(&name, project, &dirs)
                .ok()
                .map(|found| found.path.to_string_lossy().into_owned());
            LocatedProgram { name, path }
        })
        .collect()
}

pub(super) struct Interpreter {
    pub program: Located,
    pub before_script: &'static [&'static str],
    pub extension: &'static str,
}

fn bash_on_windows() -> Option<Located> {
    git_bash_path(&SystemProbe).map(|path| Located {
        path: PathBuf::from(path),
        kind: ProgramKind::Native,
    })
}

pub(super) fn interpreter(
    language: ScriptLanguage,
    project: &Path,
    dirs: &[PathBuf],
) -> Result<Interpreter, AppError> {
    let (names, before_script, extension): (&[&str], &'static [&'static str], &str) = match language
    {
        ScriptLanguage::Python if cfg!(windows) => (&["python", "python3", "py"], &[], "py"),
        ScriptLanguage::Python => (&["python3", "python"], &[], "py"),
        ScriptLanguage::Shell => (&["bash", "sh"], &[], "sh"),
        ScriptLanguage::Powershell => (
            &["pwsh", "powershell"],
            &[
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ],
            "ps1",
        ),
        ScriptLanguage::Node => (&["node"], &[], "js"),
        ScriptLanguage::R => (&["Rscript"], &[], "R"),
    };
    let found = if cfg!(windows) && language == ScriptLanguage::Shell {
        // `bash.exe` in System32 starts WSL, where the project's paths don't exist.
        bash_on_windows()
    } else {
        names
            .iter()
            .filter_map(|name| locate(name, project, dirs).ok())
            .find(|found| program_locator::runnable(&found.path))
    };
    found
        .map(|program| Interpreter {
            program,
            before_script,
            extension,
        })
        .ok_or_else(|| {
            AppError::new("actions.interpreter_missing").param("program", language.label())
        })
}

/// The script as it is saved for its interpreter.
pub(super) fn script_file_text(language: ScriptLanguage, code: &str) -> String {
    let code = code.replace("\r\n", "\n");
    if language != ScriptLanguage::Powershell {
        return code;
    }
    // Windows PowerShell reads a file without a mark, and prints, in the old
    // system code page. One line keeps the line numbers in its errors right.
    let (declarations, rest) = code.split_at(after_declarations(&code));
    let end = if declarations.is_empty() { "" } else { ";" };
    format!(
        "\u{feff}{declarations}{end}[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false);{rest}"
    )
}

/// Where the first statement of a PowerShell script can go. `using`, `param`
/// and the attributes of `param` only work before everything else.
fn after_declarations(code: &str) -> usize {
    let mut end = 0;
    let mut at = 0;
    loop {
        at = skip_comments(code, at);
        let word: String = code[at..]
            .chars()
            .take_while(|letter| letter.is_ascii_alphanumeric() || *letter == '[')
            .collect::<String>()
            .to_ascii_lowercase();
        match word.as_str() {
            "using" => {
                at = code[at..].find('\n').map_or(code.len(), |line| at + line);
                end = at;
            }
            "[cmdletbinding" | "[outputtype" | "[diagnostics" => match closing(code, at) {
                Some(close) => at = close,
                None => return end,
            },
            "param" => return closing(code, at + word.len()).unwrap_or(end),
            _ => return end,
        }
    }
}

fn skip_comments(code: &str, from: usize) -> usize {
    let mut at = from;
    loop {
        let rest = &code[at..];
        let text = rest.trim_start();
        at += rest.len() - text.len();
        let length = if text.starts_with("<#") {
            text.find("#>").map(|end| end + 2)
        } else if text.starts_with('#') {
            text.find('\n')
        } else {
            return at;
        };
        at += length.unwrap_or(text.len());
    }
}

/// The place after the bracket that closes the first one from `from` on.
fn closing(code: &str, from: usize) -> Option<usize> {
    let mut depth = 0_usize;
    let mut quote = None;
    let mut letters = code[from..].char_indices();
    while let Some((at, letter)) = letters.next() {
        match (quote, letter) {
            (Some('"') | None, '`') => {
                letters.next();
            }
            (Some(open), _) if letter == open => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(letter),
            (None, '#') => {
                for (_, skipped) in letters.by_ref() {
                    if skipped == '\n' {
                        break;
                    }
                }
            }
            (None, '(' | '[' | '{') => depth += 1,
            (None, ')' | ']' | '}') => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(from + at + letter.len_utf8());
                }
            }
            (None, _) => {}
        }
    }
    None
}

fn joined(first: &Path, name: &str) -> OsString {
    let mut value = first.as_os_str().to_owned();
    value.push(if cfg!(windows) { ";" } else { ":" });
    // An empty last entry means TeX's own search path.
    value.push(std::env::var_os(name).unwrap_or_default());
    value
}

pub(super) fn environment(
    dirs: &[PathBuf],
    project: &Path,
    in_build_folder: bool,
) -> Vec<(&'static str, OsString)> {
    let mut env: Vec<(&'static str, OsString)> = vec![
        ("NoDefaultCurrentDirectoryInExePath", "1".into()),
        ("NO_COLOR", "1".into()),
        ("PYTHONUNBUFFERED", "1".into()),
        ("PYTHONIOENCODING", "utf-8".into()),
    ];
    if let Ok(path) = std::env::join_paths(dirs) {
        env.push(("PATH", path));
    }
    if let Some(locale) = crate::proc::fallback_utf8_locale() {
        env.push(("LC_CTYPE", locale.into()));
    }
    if in_build_folder {
        // Index and bibliography tools run beside the .aux file and still
        // need the project's .bib, .bst and .ist files.
        for name in ["TEXINPUTS", "BIBINPUTS", "BSTINPUTS", "INDEXSTYLE"] {
            env.push((name, joined(project, name)));
        }
    }
    env
}
