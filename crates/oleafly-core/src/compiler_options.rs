use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::engine_spec::{self, EngineFlags};
use crate::latex_build::{self, MAX_LINE_BYTES};
use crate::tex_errors::CompileError;
use crate::TexFlavor;

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Compiler {
    Tex(TexFlavor),
    Latexmk,
    Tectonic,
}

impl Compiler {
    pub const ALL: [Self; 7] = [
        Self::Tex(TexFlavor::Pdflatex),
        Self::Tex(TexFlavor::Xelatex),
        Self::Tex(TexFlavor::Lualatex),
        Self::Tex(TexFlavor::Uplatex),
        Self::Tex(TexFlavor::Platex),
        Self::Latexmk,
        Self::Tectonic,
    ];

    pub fn parse(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|compiler| compiler.id() == id)
    }

    pub const fn id(self) -> &'static str {
        match self {
            Self::Tex(flavor) => flavor.as_str(),
            Self::Latexmk => "latexmk",
            Self::Tectonic => "tectonic",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OptionUse {
    Added,
    Unknown,
    NotHere,
    AlreadyOn,
    SetByOleafly,
    ErrorSetting,
    RunsPrograms,
    NeedsValue,
    NeedsNumber,
    NoEffect,
    LosesSync,
    OtherTask,
    Characters,
    NotAnOption,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckedOption {
    pub text: String,
    #[serde(rename = "use")]
    pub outcome: OptionUse,
    #[serde(skip)]
    argument: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OptionsError {
    OpenQuote,
    TooLong,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CommandWord {
    pub text: String,
    pub yours: bool,
}

type OptionTable = &'static [(OptionUse, &'static str)];
type Entries<'a> = &'a [(OptionUse, &'static str)];

const TEX_KEPT_OUT: OptionTable = &[
    (
        OptionUse::RunsPrograms,
        "enable-pipes enable-write18 ipc-start lua= luaconly luaonly output-driver= shell-escape \
         socket",
    ),
    (OptionUse::AlreadyOn, "interaction=nonstopmode recorder"),
    (
        OptionUse::SetByOleafly,
        "aux-directory= disable-pipes disable-write18 interaction= job-name= jobname= \
         no-shell-escape no-socket nosocket output-directory= output-format= restrict-write18 \
         shell-restricted synctex=",
    ),
    (OptionUse::ErrorSetting, "halt-on-error"),
    (OptionUse::NoEffect, "main-memory="),
    (
        OptionUse::OtherTask,
        "credits draftmode help hhelp ini initialize no-pdf papersize= record-package-usages= \
         safer version",
    ),
];
const SYNCTEX: &str = "synctex=1";
const EVERY_TEX: &str = "8bit etex file-line-error file-line-error-style fmt= no-file-line-error \
                         progname=";
const NOT_LUATEX: &str = "mltex no-parse-first-line parse-first-line src-specials";
const WEB2C: &str = "cnf-line= debug-format default-translate-file= kpathsea-debug= mktex= \
                     no-file-line-error-style no-mktex= output-comment= translate-file=";
const TEXLIVE_NOT_LUATEX: &str = "ipc";
const PDFTEX: &str = "enc";
const LUATEX: &str = "check-dvi-total-pages luadebug luahashchars no-check-dvi-total-pages utc";
const PTEX: &str = "guess-input-enc kanji= kanji-internal= no-guess-input-enc";
const MIKTEX: &str = "c-style-errors disable-installer enable-installer include-directory= \
                      no-c-style-errors";
const MIKTEX_NOT_LUATEX: &str = "alias= buf-size=# dont-parse-first-line error-line=# \
                                 extra-mem-bot=# extra-mem-top=# font-max=# font-mem-size=# \
                                 half-error-line=# hash-extra=# job-time= max-in-open=# \
                                 max-print-line=# max-strings=# nest-size=# param-size=# \
                                 pool-free=# pool-size=# quiet save-size=# silent stack-size=# \
                                 string-vacancies=# time-statistics trace= trie-size=# undump=";
const MIKTEX_CHARACTER_TABLES: &str = "tcx= translate-file=";
const EVERY_TEX_LIST: [&str; 10] = [
    EVERY_TEX,
    NOT_LUATEX,
    WEB2C,
    TEXLIVE_NOT_LUATEX,
    PDFTEX,
    LUATEX,
    PTEX,
    MIKTEX,
    MIKTEX_NOT_LUATEX,
    MIKTEX_CHARACTER_TABLES,
];
const LATEXMK_OPTIONS: OptionTable = &[
    (
        OptionUse::RunsPrograms,
        "cc dF dvilualatex= e latex= lualatex= new-viewer pF pdflatex= pdflualatex= pdfxelatex= \
         pretex= pv pvc r use-make usepretex usepretex= xelatex=",
    ),
    (OptionUse::AlreadyOn, "norc recorder"),
    (
        OptionUse::SetByOleafly,
        "aux-directory= auxdir= cd cd- dvi dvi- dvilua emulate-aux-dir emulate-aux-dir- hnt \
         jobname= latex lualatex noemulate-aux-dir out2dir= outdir= output-directory= output-format= pdf \
         pdf- pdfdvi pdflatex pdflua pdflualatex pdfps pdfxe pdfxelatex ps ps- recorder- \
         stdtexcmds use-make- xdv xdv- xelatex",
    ),
    (OptionUse::ErrorSetting, "f f-"),
    (
        OptionUse::OtherTask,
        "C CA M MF MP bi bm bs c commands d dependents deps deps-escape= deps-out= \
         dir-report-only h help l new-viewer- p print= pvctimeout pvctimeout- pvctimeoutmins= \
         showextraoptions v version view=",
    ),
    (
        OptionUse::Added,
        "CF MSWinBackSlash MSWinBackSlash- bibfudge bibfudge- bibtex bibtex- bibtex-cond \
         bibtex-cond1 bibtexfudge bibtexfudge- dependents- deps- diagnostics dir-report \
         dir-report- g g- gg gt indexfudge indexfudge- l- logfilewarninglist logfilewarninglist- \
         logfilewarnings logfilewarnings- makeindexfudge makeindexfudge- nobibfudge nobibtex \
         nobibtexfudge nodependents noindexfudge nomakeindexfudge norules p- pv- pvc- quiet \
         rc-report rc-report- rules rules- silent time time- verbose Werror",
    ),
];
const LATEXMK_TAKES_NEXT_WORD: &str = "MF bi bm bs dF e pF r";
const TECTONIC_OPTIONS: OptionTable = &[
    (
        OptionUse::RunsPrograms,
        "Z:shell-escape Z:shell-escape-cwd=",
    ),
    (
        OptionUse::AlreadyOn,
        "keep-intermediates keep-logs print synctex",
    ),
    (
        OptionUse::SetByOleafly,
        "X= bundle= format= makefile-rules= only-cached outdir= outfmt= pass= untrusted",
    ),
    (OptionUse::ErrorSetting, "Z:continue-on-errors"),
    (OptionUse::OtherTask, "Z:help help"),
    (OptionUse::LosesSync, "Z:deterministic-mode"),
    (
        OptionUse::Added,
        "Z:min-crossrefs=# Z:paper-size= Z:search-path= hide= reruns=#",
    ),
];
const TECTONIC_SHORT: [(char, &str); 9] = [
    ('C', "only-cached"),
    ('X', "X"),
    ('b', "bundle"),
    ('f', "format"),
    ('h', "help"),
    ('k', "keep-intermediates"),
    ('o', "outdir"),
    ('p', "print"),
    ('r', "reruns"),
];
const UNSTABLE: &str = "--Z:";
const RERUNS: &str = "--reruns=";
const ANY_VALUE: &str = "";
const ANY_NUMBER: &str = "#";
const LATEX_OPTION: &str = "-latexoption=";
const SHOWN_OUTPUT: &str = "build";
const SHOWN_DOCUMENT: &str = "main.tex";

#[derive(Clone, Copy)]
struct Known {
    name: &'static str,
    value: Option<&'static str>,
    outcome: OptionUse,
}

struct Reading {
    known: Option<Known>,
    value: Option<String>,
    text: String,
    argument: String,
    used_next: bool,
}

fn known_options(entries: Entries<'_>) -> impl Iterator<Item = Known> + '_ {
    entries.iter().flat_map(|(outcome, names)| {
        names.split_whitespace().map(|entry| {
            let (name, value) = match entry.split_once('=') {
                Some((name, value)) => (name, Some(value)),
                None => (entry, None),
            };
            Known {
                name,
                value,
                outcome: *outcome,
            }
        })
    })
}

fn find(entries: Entries<'_>, name: &str, value: Option<&str>, abbreviated: bool) -> Option<Known> {
    let fits = |known: &Known| match known.value {
        None | Some(ANY_VALUE | ANY_NUMBER) => true,
        exact => exact == value,
    };
    let named = || known_options(entries).filter(|known| known.name == name && fits(known));
    named()
        .find(|known| known.value.is_some() == value.is_some())
        .or_else(|| named().next())
        .or_else(|| {
            known_options(entries)
                .filter(|_| abbreviated)
                .find(|known| known.name.starts_with(name) && fits(known))
        })
}

fn read_option(
    entries: Entries<'_>,
    abbreviated: bool,
    word: &str,
    next: Option<&String>,
) -> Option<Reading> {
    let option = word.strip_prefix("--").or_else(|| word.strip_prefix('-'))?;
    let (name, value) = match option.split_once('=') {
        Some((name, value)) => (name, Some(value)),
        None => (option, None),
    };
    if name.is_empty() || name.starts_with('-') {
        return None;
    }
    let known = find(entries, name, value, abbreviated);
    let wants_value = value.is_none() && known.is_some_and(|known| known.value.is_some());
    if let Some(next) = next.filter(|next| wants_value && !next.starts_with('-')) {
        return Some(Reading {
            known: find(entries, name, Some(next), abbreviated),
            value: Some(next.clone()),
            text: format!("{word} {next}"),
            argument: format!("{word}={next}"),
            used_next: true,
        });
    }
    Some(Reading {
        known,
        value: value.map(str::to_owned),
        text: word.to_owned(),
        argument: word.to_owned(),
        used_next: false,
    })
}

impl Reading {
    fn outcome(&self, unknown: OptionUse) -> OptionUse {
        let Some(known) = self.known else {
            return unknown;
        };
        if let Some(setting) = self.value.as_deref().filter(|_| known.name == "cnf-line") {
            if !is_plain_setting(setting) {
                return OptionUse::RunsPrograms;
            }
            if setting.starts_with("main_memory=") {
                return OptionUse::NoEffect;
            }
        }
        if known.outcome == OptionUse::Added && known.value.is_some() {
            let value = self.value.as_deref().unwrap_or_default();
            if value.is_empty() {
                return OptionUse::NeedsValue;
            }
            if known.value == Some(ANY_NUMBER) && value.parse::<u32>().is_err() {
                return OptionUse::NeedsNumber;
            }
        }
        known.outcome
    }

    fn through_a_shell(self, prefix: &str) -> CheckedOption {
        let outcome = self.outcome(OptionUse::Unknown);
        let argument = format!("{prefix}{}", self.argument.replace('\\', "/"));
        let outcome = if outcome.is_passed() && !is_shell_safe(&argument) {
            OptionUse::Characters
        } else {
            outcome
        };
        CheckedOption::new(self.text, outcome, argument)
    }
}

impl OptionUse {
    const fn is_passed(self) -> bool {
        matches!(self, Self::Added | Self::Unknown | Self::LosesSync)
    }
}

impl CheckedOption {
    fn new(text: String, outcome: OptionUse, argument: String) -> Self {
        Self {
            text,
            outcome,
            argument: outcome.is_passed().then_some(argument),
        }
    }

    fn not_an_option(word: &str) -> Self {
        Self::new(word.to_owned(), OptionUse::NotAnOption, String::new())
    }
}

fn is_plain_setting(setting: &str) -> bool {
    setting.split_once('=').is_some_and(|(name, number)| {
        !name.is_empty()
            && !name.contains("shell")
            && !name.contains("open")
            && name.chars().all(|c| c.is_ascii_lowercase() || c == '_')
            && !number.is_empty()
            && number.chars().all(|c| c.is_ascii_digit())
    })
}

fn is_shell_safe(text: &str) -> bool {
    text.chars()
        .all(|c| c.is_ascii_alphanumeric() || "_.,/:=+@-".contains(c))
}

#[derive(Clone, Copy)]
struct TexTarget {
    flavor: Option<TexFlavor>,
    miktex: bool,
}

impl TexTarget {
    fn new(flavor: Option<TexFlavor>, distribution_kind: &str) -> Self {
        Self {
            flavor,
            miktex: distribution_kind == "miktex",
        }
    }

    fn lists_for(self, flavor: TexFlavor) -> Vec<&'static str> {
        let luatex = flavor == TexFlavor::Lualatex;
        let mut lists = vec![EVERY_TEX];
        if luatex || !self.miktex {
            lists.push(WEB2C);
        } else if flavor != TexFlavor::Xelatex {
            lists.push(MIKTEX_CHARACTER_TABLES);
        }
        if self.miktex {
            lists.push(MIKTEX);
        }
        match (luatex, self.miktex) {
            (true, _) => {}
            (false, true) => lists.extend([NOT_LUATEX, MIKTEX_NOT_LUATEX]),
            (false, false) => lists.extend([NOT_LUATEX, TEXLIVE_NOT_LUATEX]),
        }
        lists.extend(match flavor {
            TexFlavor::Pdflatex => Some(PDFTEX),
            TexFlavor::Xelatex => None,
            TexFlavor::Lualatex => Some(LUATEX),
            TexFlavor::Uplatex | TexFlavor::Platex => Some(PTEX),
        });
        lists
    }

    fn entries(self) -> Vec<(OptionUse, &'static str)> {
        let here = TexFlavor::ALL
            .into_iter()
            .filter(|flavor| self.flavor.is_none_or(|only| only == *flavor))
            .flat_map(|flavor| self.lists_for(flavor))
            .map(|names| (OptionUse::Added, names));
        let synctex = if self
            .flavor
            .is_some_and(|flavor| !engine_spec::writes_synctex(flavor, self.miktex))
        {
            OptionUse::NotHere
        } else {
            OptionUse::AlreadyOn
        };
        std::iter::once((synctex, SYNCTEX))
            .chain(TEX_KEPT_OUT.iter().copied())
            .chain(here)
            .chain(EVERY_TEX_LIST.map(|names| (OptionUse::NotHere, names)))
            .collect()
    }
}

fn check_tex(target: TexTarget, word: &str, next: Option<&String>) -> (CheckedOption, bool) {
    match read_option(&target.entries(), true, word, next) {
        Some(reading) => {
            let used = reading.used_next;
            (reading.through_a_shell(LATEX_OPTION), used)
        }
        None => (CheckedOption::not_an_option(word), false),
    }
}

fn check_latexmk(target: TexTarget, word: &str, next: Option<&String>) -> (CheckedOption, bool) {
    let single = word.replacen("--", "-", 1);
    if let Some(inner) = single.strip_prefix(LATEX_OPTION) {
        let (inner, _) = check_tex(target, inner, None);
        return (
            CheckedOption {
                text: word.to_owned(),
                ..inner
            },
            false,
        );
    }
    let takes_next = single.strip_prefix('-').is_some_and(|name| {
        LATEXMK_TAKES_NEXT_WORD
            .split(' ')
            .any(|taker| taker == name)
    });
    let own = read_option(LATEXMK_OPTIONS, false, word, None);
    match own {
        Some(mut reading) if reading.known.is_some() => {
            let used = takes_next && next.is_some();
            if let Some(next) = next.filter(|_| used) {
                reading.text = format!("{word} {next}");
            }
            (reading.through_a_shell(""), used)
        }
        _ => match read_option(&target.entries(), true, word, next) {
            Some(reading) if reading.known.is_none() => (reading.through_a_shell(""), false),
            _ => check_tex(target, word, next),
        },
    }
}

fn check_tectonic(word: &str, next: Option<&String>) -> (CheckedOption, bool) {
    let (spelled, used) = spelled_out(word, next);
    let Some(reading) = read_option(TECTONIC_OPTIONS, false, &spelled, next.filter(|_| !used))
    else {
        return (CheckedOption::not_an_option(word), false);
    };
    let used = used || reading.used_next;
    let text = match next.filter(|_| used) {
        Some(next) => format!("{word} {next}"),
        None => word.to_owned(),
    };
    let outcome = reading.outcome(OptionUse::NotHere);
    let argument = reading.argument.replacen(UNSTABLE, "-Z", 1);
    (CheckedOption::new(text, outcome, argument), used)
}

fn spelled_out(word: &str, next: Option<&String>) -> (String, bool) {
    let short = word.strip_prefix('-').filter(|rest| !rest.starts_with('-'));
    let Some((letter, attached)) = short.and_then(|rest| {
        let mut characters = rest.chars();
        Some((characters.next()?, characters.as_str()))
    }) else {
        return (word.to_owned(), false);
    };
    if letter == 'Z' {
        return match (attached.strip_prefix('=').unwrap_or(attached), next) {
            ("", Some(next)) => (format!("{UNSTABLE}{next}"), true),
            (setting, _) => (format!("{UNSTABLE}{setting}"), false),
        };
    }
    let Some((_, name)) = TECTONIC_SHORT.iter().find(|(known, _)| *known == letter) else {
        return (word.to_owned(), false);
    };
    match attached.strip_prefix('=').unwrap_or(attached) {
        "" => (format!("--{name}"), false),
        value => (format!("--{name}={value}"), false),
    }
}

fn words(line: &str) -> Result<Vec<String>, OptionsError> {
    if line.len() > MAX_LINE_BYTES {
        return Err(OptionsError::TooLong);
    }
    latex_build::split_command(line).map_err(|_| OptionsError::OpenQuote)
}

fn check_for(compiler: Compiler, target: TexTarget, words: &[String]) -> Vec<CheckedOption> {
    let mut checked = Vec::new();
    let mut rest = words;
    while let Some((word, following)) = rest.split_first() {
        let next = following.first();
        let (option, used_next) = match compiler {
            Compiler::Tex(_) => check_tex(target, word, next),
            Compiler::Latexmk => check_latexmk(target, word, next),
            Compiler::Tectonic => check_tectonic(word, next),
        };
        checked.push(option);
        rest = &following[usize::from(used_next)..];
    }
    checked
}

pub fn check(
    compiler: Compiler,
    line: &str,
    distribution_kind: &str,
) -> Result<Vec<CheckedOption>, OptionsError> {
    let flavor = match compiler {
        Compiler::Tex(flavor) => Some(flavor),
        Compiler::Latexmk | Compiler::Tectonic => None,
    };
    let target = TexTarget::new(flavor, distribution_kind);
    Ok(check_for(compiler, target, &words(line)?))
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "Value")]
pub struct CompilerOptions(BTreeMap<String, String>);

impl From<Value> for CompilerOptions {
    fn from(stored: Value) -> Self {
        let Value::Object(lines) = stored else {
            return Self::default();
        };
        let text = |(id, line): (String, Value)| Some((id, line.as_str()?.to_owned()));
        Self(lines.into_iter().filter_map(text).collect())
    }
}

impl CompilerOptions {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn set(&mut self, compiler: Compiler, line: &str) -> Result<(), OptionsError> {
        let line = latex_build::one_line(line);
        words(&line)?;
        if line.is_empty() {
            self.0.remove(compiler.id());
        } else {
            self.0.insert(compiler.id().to_owned(), line);
        }
        Ok(())
    }

    fn passed(&self, compiler: Compiler, target: TexTarget) -> impl Iterator<Item = String> {
        let line = self.0.get(compiler.id()).map_or("", String::as_str);
        check_for(compiler, target, &words(line).unwrap_or_default())
            .into_iter()
            .filter_map(|option| option.argument)
    }

    pub fn for_latexmk(&self, flavor: TexFlavor, distribution_kind: &str) -> Vec<String> {
        let target = TexTarget::new(Some(flavor), distribution_kind);
        self.passed(Compiler::Latexmk, target)
            .chain(self.passed(Compiler::Tex(flavor), target))
            .collect()
    }

    pub fn for_tectonic(&self, flags: EngineFlags) -> Vec<OsString> {
        let arguments: Vec<String> = self
            .passed(Compiler::Tectonic, TexTarget::new(None, ""))
            .collect();
        let reruns = arguments
            .iter()
            .rposition(|argument| argument.starts_with(RERUNS))
            .filter(|_| !flags.fast);
        arguments
            .into_iter()
            .enumerate()
            .filter(|(index, argument)| !argument.starts_with(RERUNS) || Some(*index) == reruns)
            .map(|(_, argument)| argument.into())
            .collect()
    }

    pub fn command(
        &self,
        compiler: Compiler,
        flags: EngineFlags,
        distribution_kind: &str,
    ) -> Vec<CommandWord> {
        let (program, own, yours) = match compiler {
            Compiler::Tectonic => (
                "tectonic",
                shown_tectonic_arguments(flags),
                self.for_tectonic(flags)
                    .iter()
                    .map(|argument| argument.to_string_lossy().into_owned())
                    .collect(),
            ),
            Compiler::Latexmk | Compiler::Tex(_) => {
                let flavor = match compiler {
                    Compiler::Tex(flavor) => flavor,
                    _ => TexFlavor::Pdflatex,
                };
                (
                    "latexmk",
                    engine_spec::latexmk_args(
                        SHOWN_OUTPUT,
                        SHOWN_DOCUMENT,
                        engine_spec::ENTRY_STEM,
                        flavor,
                        flags,
                        false,
                        distribution_kind,
                    ),
                    self.for_latexmk(flavor, distribution_kind),
                )
            }
        };
        let mut words: Vec<CommandWord> = std::iter::once(program)
            .chain(own.iter().map(String::as_str))
            .map(|text| CommandWord::new(text, false))
            .collect();
        insert_before_document(
            &mut words,
            yours.iter().map(|text| CommandWord::new(text, true)),
        );
        words
    }
}

impl CommandWord {
    fn new(text: &str, yours: bool) -> Self {
        Self {
            text: latex_build::shown_word(text),
            yours,
        }
    }
}

fn shown_tectonic_arguments(flags: EngineFlags) -> Vec<String> {
    engine_spec::tectonic_args(
        Path::new(SHOWN_OUTPUT),
        &[Path::new(".")],
        Path::new(SHOWN_DOCUMENT),
        None,
        flags,
    )
    .iter()
    .map(|argument| argument.to_string_lossy().into_owned())
    .collect()
}

const MIKTEX_REFUSAL: (&str, &str) = ("Sorry, but ", " did not succeed.");

pub fn explain_refused_options(
    errors: &mut Vec<CompileError>,
    output: &str,
    arguments: &[String],
    distribution_kind: &str,
) {
    let typed = |option: &str| {
        let name = option.trim_start_matches('-');
        arguments
            .iter()
            .any(|argument| argument.trim_start_matches('-') == name)
    };
    let stopped = errors.iter_mut().find_map(|error| {
        let stopped = error.code.as_deref() == Some("tex.latexmk_stopped");
        let option = error.message.split_whitespace().next()?.to_owned();
        (stopped && typed(&option)).then_some((error, option))
    });
    if let Some((error, option)) = stopped {
        *error = refused(&option);
        return;
    }
    let (start, end) = MIKTEX_REFUSAL;
    let miktex_refused = distribution_kind == "miktex"
        && !errors.iter().any(|error| error.kind == "error")
        && output
            .lines()
            .any(|line| line.starts_with(start) && line.trim_end().ends_with(end));
    if !miktex_refused {
        return;
    }
    let target = TexTarget::new(None, distribution_kind);
    let unknown: Vec<String> = check_for(Compiler::Latexmk, target, arguments)
        .into_iter()
        .filter(|option| option.outcome == OptionUse::Unknown)
        .map(|option| option.text.replacen(LATEX_OPTION, "", 1))
        .collect();
    if !unknown.is_empty() {
        errors.push(refused(&unknown.join(" ")));
    }
}

fn refused(options: &str) -> CompileError {
    CompileError {
        message: format!("The compiler doesn't accept {options}"),
        kind: "error".into(),
        explanation: Some(format!("The compiler doesn't accept {options}, so it stopped before it read your document. Remove it from the compiler options in Settings > Engines > LaTeX, or from this project's build recipe.")),
        code: Some("tex.compiler_option_refused".into()),
        params: BTreeMap::from([("options".to_owned(), options.to_owned())]),
        ..CompileError::default()
    }
}

pub fn insert_before_document<T>(arguments: &mut Vec<T>, options: impl IntoIterator<Item = T>) {
    let document = arguments.len().saturating_sub(1);
    arguments.splice(document..document, options);
}
