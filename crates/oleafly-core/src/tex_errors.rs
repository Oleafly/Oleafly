use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct CompileError {
    pub line: Option<u32>,
    pub file: Option<String>,
    pub message: String,
    pub kind: String,
    pub explanation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_column: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hints: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_line: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub log_excerpt: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub trace: Vec<CompileTrace>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct CompileTrace {
    pub label: String,
    pub file: String,
    pub line: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column: Option<u32>,
}

// A TeX log token after `(` looks like an input file if it carries a path
// separator or a file extension. Font/date/version parens ("(Font)", "(2021/01/01)")
// do not, so they never masquerade as the source file for an error.
fn looks_like_tex_path(token: &str) -> bool {
    token.starts_with('/')
        || token.starts_with("./")
        || (token.contains('.') && token.contains('/'))
        || is_bare_relative_path(token)
        || token.rsplit('.').next().is_some_and(|ext| {
            matches!(
                ext,
                "tex" | "sty" | "cls" | "def" | "ldf" | "bbl" | "bib" | "clo" | "fd" | "cfg"
            )
        })
}

fn is_bare_relative_path(token: &str) -> bool {
    let Some((head, tail)) = token.split_once('/') else {
        return false;
    };
    head.chars()
        .find(|c| !c.is_numeric() && *c != '-')
        .is_some_and(|first| first.is_alphabetic() || first == '_')
        && !head.contains(':')
        && !token.contains(char::is_whitespace)
        && !tail.is_empty()
        && !tail.ends_with('/')
}

fn tex_path_token_end(bytes: &[u8], start: usize) -> usize {
    let quoted = bytes.get(start) == Some(&b'"');
    let spaced = quoted || bytes[start..].starts_with(b"./") || bytes.get(start) == Some(&b'/');
    let mut end = start + usize::from(quoted);
    while end < bytes.len() {
        let stop = match bytes[end] {
            b'(' | b')' | b'[' | b']' => true,
            b'"' | b'{' | b'}' | b'<' | b'>' => spaced,
            b' ' | b'\t' => !spaced,
            _ => false,
        };
        if stop {
            break;
        }
        end += 1;
    }
    end
}

fn has_file_extension(path: &str) -> bool {
    path.rsplit('/')
        .next()
        .and_then(|name| name.rsplit_once('.'))
        .is_some_and(|(stem, extension)| {
            !stem.is_empty()
                && !extension.is_empty()
                && extension.chars().all(|c| c.is_ascii_alphanumeric())
        })
}

fn path_before_trailing_text(token: &str) -> &str {
    if !token.contains([' ', '\t']) || has_file_extension(token) {
        return token;
    }
    token
        .match_indices([' ', '\t'])
        .rev()
        .map(|(index, _)| &token[..index])
        .find(|prefix| has_file_extension(prefix))
        .unwrap_or_else(|| token.split([' ', '\t']).next().unwrap_or(token))
}

// TeX marks the file it is reading with balanced parens: `(path` on open, `)` on
// close. Track the nesting so an error can be attributed to the right file in a
// multi-file (\input/\include) project. Every `(` pushes and every `)` pops to
// keep the stack balanced; the current file is the innermost path-like entry.
fn update_tex_file_stack(line: &str, stack: &mut Vec<String>) {
    let bytes = line.as_bytes();
    let mut idx = 0;
    while idx < bytes.len() {
        match bytes[idx] {
            b'(' => {
                let start = idx + 1;
                let end = tex_path_token_end(bytes, start);
                let token = line[start..end].trim_start_matches('"').trim_end();
                let token = if bytes.get(start) == Some(&b'"') {
                    token
                } else {
                    path_before_trailing_text(token)
                };
                stack.push(token.trim_start_matches("./").to_owned());
                idx = end;
            }
            b')' => {
                stack.pop();
                idx += 1;
            }
            _ => idx += 1,
        }
    }
}

fn current_tex_file(stack: &[String]) -> Option<String> {
    stack
        .iter()
        .rev()
        .find(|token| looks_like_tex_path(token))
        .cloned()
}

pub(crate) const NATBIB_NOT_AUTHOR_YEAR: &str =
    "Bibliography not compatible with author-year citations";
const CAPACITY_EXCEEDED: &str = "TeX capacity exceeded, sorry [";
const CAPACITY_LOOPS: [&str; 4] = [
    "input stack size",
    "parameter stack size",
    "grouping levels",
    "expansion depth",
];
const CAPACITY_MEMORY: [&str; 3] = ["main memory size", "pool size", "save size"];

pub fn humanize_tex_error(message: &str) -> Option<(&'static str, &'static str)> {
    let m = message.trim().trim_start_matches("! ");
    if let Some(store) = m.strip_prefix(CAPACITY_EXCEEDED) {
        let store = store.split('=').next().unwrap_or_default();
        if CAPACITY_LOOPS.contains(&store) {
            return Some(("tex.explain.capacity_loop", "A command calls itself, so TeX kept expanding it until it ran out of room. This usually happens when a command's new definition uses its own name. Copy the old command first with \\NewCommandCopy and use the copy inside the new one. Another engine won't fix this."));
        }
        if CAPACITY_MEMORY.contains(&store) {
            return Some(("tex.explain.capacity_memory", "TeX ran out of memory. Its memory has a fixed size, and a very large plot or table can fill it. So can thousands of definitions inside one group. Make the data smaller before LaTeX reads it, or compile with LuaLaTeX, which takes more memory as it needs it."));
        }
    }
    if m.starts_with("Undefined control sequence") {
        return Some(("tex.explain.undefined_control_sequence", "LaTeX does not recognize this command. Check for a typo, or load the package that defines it."));
    }
    if m.starts_with("Missing $ inserted") {
        return Some(("tex.explain.missing_dollar", "A math-only symbol (such as _, ^, or a Greek letter) was used outside math mode. Wrap it in $...$."));
    }
    if m.starts_with("Missing } inserted") || m.starts_with("Missing { inserted") {
        return Some((
            "tex.explain.unbalanced_braces",
            "Unbalanced braces. Make sure every { has a matching }.",
        ));
    }
    if m.starts_with("Runaway argument") {
        return Some(("tex.explain.runaway_argument", "A command argument was never closed, usually a missing } or \\end{...} above this point."));
    }
    if m.starts_with("Double superscript") {
        return Some((
            "tex.explain.double_superscript",
            "Two ^ in a row. Group them, for example x^{a}^{b} becomes x^{ab}.",
        ));
    }
    if m.starts_with("Double subscript") {
        return Some((
            "tex.explain.double_subscript",
            "Two _ in a row. Group them, for example x_{a}_{b} becomes x_{ab}.",
        ));
    }
    if m.starts_with("Extra alignment tab") {
        return Some((
            "tex.explain.extra_alignment_tab",
            "A table row has more & separators than the table has columns. Remove the extra &, or add a column to the table's column specification.",
        ));
    }
    if m.starts_with("Misplaced alignment tab character &") {
        return Some((
            "tex.explain.misplaced_alignment_tab",
            "An & appeared outside a table or alignment. Write \\& for a literal ampersand.",
        ));
    }
    if m.trim_start_matches("LaTeX Error: ")
        .starts_with("There's no line here to end")
    {
        return Some(("tex.explain.no_line_to_end", "\\\\ was used where LaTeX did not expect a line break, for example in ordinary paragraph text. Remove it, or leave a blank line to start a new paragraph."));
    }
    if let Some(found) = m
        .strip_prefix("LaTeX Error: ")
        .and_then(latex_error_explanation)
    {
        return Some(found);
    }
    if m.strip_prefix("Package natbib Error: ")
        .is_some_and(|rest| rest.starts_with(NATBIB_NOT_AUTHOR_YEAR))
    {
        return Some(("tex.explain.natbib_numbered_style", "The bibliography style numbers its entries, but natbib is set up for author-year citations, so citations print as (author?). For numbered citations, add the numbers option to \\usepackage{natbib}, or put \\setcitestyle{numbers} in the preamble if the class loads natbib. For author-year citations, choose a style made for natbib, such as plainnat or IEEEtranN."));
    }
    if m.starts_with("Package ") && m.contains(" Error:") {
        return Some((
            "tex.explain.package_error",
            "A LaTeX package reported an error. The package name and detail follow in the log.",
        ));
    }
    None
}

fn latex_error_explanation(rest: &str) -> Option<(&'static str, &'static str)> {
    if rest.starts_with("Unicode character") {
        return Some(("tex.explain.unicode_character", "pdfLaTeX has no setup for this character. Switch this project to Tectonic or XeLaTeX, which read Unicode text as it is typed."));
    }
    if rest.starts_with("Too many unprocessed floats") {
        return Some(("tex.explain.too_many_floats", "LaTeX ran out of room to place figures and tables. Add a \\clearpage before continuing, shrink the floats, or use [htbp] placement so they can move."));
    }
    if rest.contains("not found") {
        return Some((FILE_NOT_FOUND_CODE, "A file or package could not be found. Check the name and path, or install the missing package."));
    }
    if rest.starts_with("Environment ") && rest.contains("undefined") {
        return Some(("tex.explain.environment_undefined", "This environment is not defined. Check the spelling, or load the package that provides it."));
    }
    if rest.starts_with("\\begin{") && rest.contains("ended by") {
        return Some((
            "tex.explain.environment_mismatch",
            "A \\begin{...} was closed by a different \\end{...}. Give the \\end the same name as its \\begin, or close the inner environment first.",
        ));
    }
    if rest.starts_with("\\verb illegal in argument") {
        return Some((
            VERB_IN_ARGUMENT_CODE,
            "\\verb doesn't work inside another command's argument, or in an environment that reads its whole body at once, such as one defined with a +b argument. Move the \\verb out, or write the text with \\texttt{...} instead.",
        ));
    }
    if rest.contains("missing \\item") {
        return Some((
            "tex.explain.missing_item",
            "A list (itemize, enumerate or description) has text before its first \\item. Move that text after the first \\item, or above the list.",
        ));
    }
    None
}

// Deterministic float placement warnings surfaced from the log (Float Advisor
// Milestone 1). These are LaTeX Warnings, not `!` errors, so they are matched
// separately and always carry an explanation.
fn float_warning(line: &str) -> Option<(&'static str, &'static str)> {
    let l = line.trim();
    if l.contains("float specifier changed to") {
        return Some(("tex.explain.float_moved", "LaTeX could not place this float where you asked and moved it. Use [htbp] to give it more placement options."));
    }
    if l.starts_with("LaTeX Warning: Float too large for page") {
        return Some(("tex.explain.float_too_large", "A figure or table is taller than the text area, so LaTeX cannot place it. Scale it down (for example width=\\linewidth) or make it a full-page float."));
    }
    None
}

const EMERGENCY_STOP: &str = "! Emergency stop";
const UNCLOSED_AT_DOCUMENT_END: &str = "ended by \\end{document}.";
const MAX_SOURCE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_LOST_SAMPLE: usize = 3;
const BANNER_LINES: usize = 64;

const TRADITIONAL_CHINESE_SETUP: &str =
    "% Traditional Chinese\n\\usepackage{xeCJK}\n\\setCJKmainfont[AutoFakeBold]{bsmi00lp.ttf}";
const SIMPLIFIED_CHINESE_SETUP: &str =
    "% Simplified Chinese\n\\usepackage{xeCJK}\n\\setCJKmainfont[AutoFakeBold]{gbsn00lp.ttf}";
const JAPANESE_SETUP: &str =
    "% Japanese\n\\usepackage{xeCJK}\n\\setCJKmainfont{ipaexm.ttf}[BoldFont=ipaexg.ttf]";
// Plain xeCJK drops the spaces between Hangul words.
const KOREAN_SETUP: &str =
    "% Korean\n\\usepackage[space]{xeCJK}\n\\setCJKmainfont[AutoFakeBold]{UnBatang.ttf}";
// The newcomputermodern package also swaps the math fonts through
// unicode-math, which stops documents that use bm.
const NEW_COMPUTER_MODERN_SETUP: &str = "% New Computer Modern\n\\usepackage{fontspec}\n\\setmainfont{NewCM10-Regular.otf}[ItalicFont=NewCM10-Italic.otf, BoldFont=NewCM10-Bold.otf, BoldItalicFont=NewCM10-BoldItalic.otf]";
const LATIN_MODERN_ROMAN: &str = "[lmroman";
const UPRIGHT_FACES: [&str; 2] = ["-regular]", "-bold]"];

pub(crate) fn code_point(glyph: &str) -> Option<char> {
    let (_, code) = glyph
        .split_once("(U+")
        .or_else(|| glyph.split_once("(\""))?;
    u32::from_str_radix(code.split(')').next()?, 16)
        .ok()
        .and_then(char::from_u32)
}

fn only_char(token: &str) -> Option<char> {
    let mut characters = token.chars();
    let first = characters.next()?;
    characters.next().is_none().then_some(first)
}

// TeX leaves out a character its font has no glyph for and still reports
// success, so a whole script can vanish from the PDF. The log repeats this for
// every character, and one warning covers them all. In `nullfont` it is stray
// text inside a TikZ picture, which is a different problem.
#[derive(Default)]
struct LostCharacters {
    count: usize,
    sample: Vec<String>,
    han: bool,
    kana: bool,
    hangul: bool,
    in_default_font: bool,
    beyond_new_computer_modern: bool,
    in_new_computer_modern: Vec<String>,
}

impl LostCharacters {
    fn observe(&mut self, line: &str) {
        let Some(rest) = line
            .trim_start()
            .strip_prefix(crate::compile_log::MISSING_CHARACTER)
        else {
            return;
        };
        if rest.contains("in font nullfont") {
            return;
        }
        self.count += 1;
        let token = rest.split_whitespace().next().unwrap_or_default();
        let found = code_point(rest).or_else(|| only_char(token));
        self.note_font(rest, found);
        let Some(character) = found else {
            self.remember(token);
            return;
        };
        match character as u32 {
            0x1100..=0x11FF | 0x3130..=0x318F | 0xA960..=0xA97F | 0xAC00..=0xD7FF => {
                self.hangul = true;
            }
            0x3040..=0x30FF | 0x31F0..=0x31FF | 0xFF65..=0xFF9F => self.kana = true,
            0x3000..=0x303F
            | 0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0xFF00..=0xFF64
            | 0x20000..=0x3FFFF => self.han = true,
            _ => {}
        }
        if !character.is_whitespace() && character != char::REPLACEMENT_CHARACTER {
            self.remember(&character.to_string());
        }
    }

    fn note_font(&mut self, rest: &str, character: Option<char>) {
        let font = rest.split_once(" in font ").map_or("", |(_, font)| font);
        let Some(face) = font.strip_prefix(LATIN_MODERN_ROMAN) else {
            return;
        };
        self.in_default_font = true;
        let face = face.trim_start_matches(|digit: char| digit.is_ascii_digit());
        let upright = UPRIGHT_FACES.iter().any(|name| face.starts_with(name));
        let covered = character.filter(|character| {
            upright && crate::font_coverage::new_computer_modern_upright_has(*character)
        });
        let Some(character) = covered else {
            self.beyond_new_computer_modern = true;
            return;
        };
        let glyph = character.to_string();
        let room = self.in_new_computer_modern.len() < MAX_LOST_SAMPLE;
        if room && !self.in_new_computer_modern.contains(&glyph) {
            self.in_new_computer_modern.push(glyph);
        }
    }

    fn remember(&mut self, glyph: &str) {
        let known = self.sample.iter().any(|seen| seen == glyph);
        if self.sample.len() < MAX_LOST_SAMPLE && !known && !glyph.is_empty() {
            self.sample.push(glyph.chars().take(8).collect());
        }
    }

    fn setups(&self) -> Vec<String> {
        let mut setups = Vec::new();
        if self.kana {
            setups.push(JAPANESE_SETUP);
        } else if self.han {
            setups.extend([TRADITIONAL_CHINESE_SETUP, SIMPLIFIED_CHINESE_SETUP]);
        }
        if self.hangul {
            setups.push(KOREAN_SETUP);
        }
        setups.into_iter().map(str::to_owned).collect()
    }

    fn warning(&self, lines: &[&str]) -> Option<CompileError> {
        if self.count == 0 {
            return None;
        }
        let mut hints = if log_runs_xetex(lines) {
            self.setups()
        } else {
            Vec::new()
        };
        let other_font = hints.is_empty()
            && self.in_default_font
            && !self.beyond_new_computer_modern
            && log_reads_unicode(lines);
        let glyphs = if other_font {
            &self.in_new_computer_modern
        } else {
            &self.sample
        };
        let sample = match glyphs.as_slice() {
            [] => "?".to_owned(),
            glyphs => glyphs.join(" "),
        };
        let (code, explanation) = if other_font {
            hints.push(NEW_COMPUTER_MODERN_SETUP.to_owned());
            (
                "tex.missing_characters_font",
                format!("Some characters, such as {sample}, are missing from the PDF because the default font, Latin Modern, has no glyphs for them. New Computer Modern looks nearly the same and has them. Add the setup below to the preamble."),
            )
        } else if hints.is_empty() {
            (
                "tex.missing_characters",
                format!("Some characters, such as {sample}, are missing from the PDF because the font has no glyphs for them. Switch to a font that covers them."),
            )
        } else if lines
            .iter()
            .any(|line| line.starts_with("Package: CJKutf8 ") || line.starts_with("Package: CJK "))
        {
            (
                "tex.missing_characters_cjk_package",
                format!("Text such as {sample} is missing from the PDF because CJKutf8 and CJK only work on pdfLaTeX. Switch this project to pdfLaTeX, or remove the package and its CJK environment and add one of the setups listed in the compile log."),
            )
        } else {
            (
                "tex.missing_characters_cjk",
                format!("Some characters, such as {sample}, are missing from the PDF because the font has no Chinese, Japanese or Korean glyphs. Add one of the setups listed in the compile log."),
            )
        };
        let message = match self.count {
            1 => "1 character is missing from the PDF".to_owned(),
            count => format!("{count} characters are missing from the PDF"),
        };
        Some(CompileError {
            message,
            kind: "warning".into(),
            explanation: Some(explanation),
            hints,
            code: Some(code.into()),
            params: BTreeMap::from([("sample".to_owned(), sample)]),
            ..Default::default()
        })
    }
}

/// Tectonic always runs XeTeX and writes no banner to its log.
fn log_runs_xetex(lines: &[&str]) -> bool {
    lines
        .iter()
        .take(BANNER_LINES)
        .find(|line| line.starts_with("This is "))
        .is_none_or(|line| line.starts_with("This is XeTeX"))
}

fn log_reads_unicode(lines: &[&str]) -> bool {
    lines
        .iter()
        .take(BANNER_LINES)
        .find(|line| line.starts_with("This is "))
        .is_none_or(|line| line.starts_with("This is XeTeX") || line.starts_with("This is Lua"))
}

pub const ENGINE_OUTPUT_MARKER: &str = "[Oleafly] Engine output:";
const LOG_EXCERPT_LINES: usize = 12;
const LOG_EXCERPT_REACH: usize = 20;
const TEX_LOG_LINE_WIDTH: usize = 79;
pub(crate) const VERB_IN_ARGUMENT_CODE: &str = "tex.explain.verb_in_argument";
const FILE_NOT_FOUND_CODE: &str = "tex.explain.file_not_found";
pub const SHOW_REPORT_CODE: &str = "tex.show_report";
const SHOW_REPORT: &str = "\\showbox, \\showlists, \\showgroups and \\showifs end their report with this line. The report itself is in Raw logs. Nothing is wrong with the document, but TeX still counts the line as an error. Once you have read the report, remove the command or switch it off.";
const FILE_NOT_FOUND_TECTONIC_CODE: &str = "tex.explain.file_not_found_tectonic";
const FILE_NOT_FOUND_TECTONIC_TEXT: &str = "A file or package could not be found. Check the name and path. Tectonic can't install packages, so add the file to the project or switch this project to latexmk.";

fn unwrapped(lines: &[&str], index: usize) -> String {
    let mut text = lines[index].to_owned();
    let mut last = index;
    while lines[last].len() == TEX_LOG_LINE_WIDTH && last - index < 3 {
        last += 1;
        let Some(next) = lines.get(last) else {
            break;
        };
        text.push_str(next);
    }
    text
}

fn missing_font_metrics(lines: &[&str], index: usize) -> Option<String> {
    let text = unwrapped(lines, index);
    let (font, reason) = text
        .strip_prefix("! Font ")?
        .split_once(" not loadable: ")?;
    if !reason.starts_with("Metric (TFM)") {
        return None;
    }
    let (_, spec) = font.split_once('=')?;
    let name = spec.split(" at ").next()?.split(" scaled ").next()?;
    let name = name.trim_start_matches(['[', '"']);
    let name = name.split([']', '"']).next()?;
    let name = name.split("/OT").next()?;
    (!name.is_empty() && name != "nullfont").then(|| name.to_owned())
}

const UNKNOWN_TIKZ_KEY: &str = "! Package pgfkeys Error: I do not know the key '/tikz/";
const UNKNOWN_OF: [&str; 2] = [
    "! Package PGF Math Error: Unknown function `of'",
    "! Package PGF Math Error: Unknown operator `o' or `of'",
];
const QUOTED_LABEL: &str = "\"...\"";
const TIKZ_LIBRARY_KEYS: [(&str, &[&str]); 15] = [
    ("fit", &["fit"]),
    (
        "positioning",
        &[
            "on grid",
            "base left",
            "base right",
            "mid left",
            "mid right",
        ],
    ),
    (
        "matrix",
        &[
            "matrix of nodes",
            "matrix of math nodes",
            "nodes in empty cells",
        ],
    ),
    (
        "backgrounds",
        &["on background layer", "show background rectangle", "framed"],
    ),
    (
        "shapes.geometric",
        &[
            "ellipse",
            "diamond",
            "trapezium",
            "regular polygon",
            "star",
            "cylinder",
            "isosceles triangle",
            "semicircle",
            "kite",
            "dart",
            "circular sector",
        ],
    ),
    (
        "shapes.misc",
        &[
            "rounded rectangle",
            "cross out",
            "strike out",
            "chamfered rectangle",
        ],
    ),
    ("shapes.symbols", &["cloud", "starburst", "signal", "tape"]),
    ("shapes.arrows", &["single arrow", "double arrow"]),
    ("shapes.multipart", &["rectangle split", "circle split"]),
    (
        "shadows",
        &[
            "drop shadow",
            "copy shadow",
            "double copy shadow",
            "circular drop shadow",
        ],
    ),
    (
        "trees",
        &[
            "grow cyclic",
            "grow via three points",
            "edge from parent fork down",
        ],
    ),
    ("through", &["circle through"]),
    ("intersections", &["name path", "name intersections"]),
    ("automata", &["state", "accepting"]),
    ("chains", &["start chain", "on chain"]),
];

fn tikz_library(lines: &[&str], index: usize) -> Option<(String, &'static str)> {
    if UNKNOWN_OF
        .iter()
        .any(|start| lines[index].starts_with(start))
    {
        return Some(("=of".to_owned(), "positioning"));
    }
    let text = unwrapped(lines, index);
    let key = text.strip_prefix(UNKNOWN_TIKZ_KEY)?.split('\'').next()?;
    if key.starts_with('"') {
        return Some((QUOTED_LABEL.to_owned(), "quotes"));
    }
    TIKZ_LIBRARY_KEYS
        .iter()
        .find(|(_, keys)| keys.contains(&key))
        .map(|(library, _)| (key.to_owned(), *library))
}

fn push_bib_syntax_error(out: &mut Vec<CompileError>, line: &str, source: Option<&str>) {
    let Some(found) = crate::compile_log::biber_bib_error(line, source) else {
        return;
    };
    let repeated = out.iter().any(|error| {
        error.message == found.message && error.file == found.file && error.line == found.line
    });
    if repeated {
        return;
    }
    out.push(CompileError {
        line: found.line,
        file: found.file,
        message: found.message,
        kind: "error".to_owned(),
        explanation: Some("Biber couldn't read this bibliography file, so the compile stopped. Look for a missing comma or closing brace at or just before this line, then compile again.".to_owned()),
        code: Some("tex.bib_syntax".to_owned()),
        ..Default::default()
    });
}

fn named_input_line(text: &str) -> Option<u32> {
    let (_, rest) = text.split_once("on input line ")?;
    rest.split(|character: char| !character.is_ascii_digit())
        .next()?
        .parse()
        .ok()
}

fn reported_line<S: AsRef<str>>(lines: &[S], index: usize) -> Option<(usize, u32)> {
    for (at, following) in lines
        .iter()
        .map(AsRef::as_ref)
        .enumerate()
        .skip(index + 1)
        .take(LOG_EXCERPT_REACH)
    {
        if following.starts_with(EMERGENCY_STOP) {
            continue;
        }
        if following.starts_with('!') {
            break;
        }
        if let Some(rest) = following.strip_prefix("l.") {
            let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
            if let Ok(number) = digits.parse::<u32>() {
                return Some((at, number));
            }
        }
    }
    None
}

pub fn log_excerpt<S: AsRef<str>>(lines: &[S], index: usize) -> Option<String> {
    let block: Vec<&str> = lines
        .get(index..)?
        .iter()
        .map(AsRef::as_ref)
        .take(LOG_EXCERPT_REACH)
        .take_while(|line| line.trim_end() != ENGINE_OUTPUT_MARKER)
        .collect();
    let mut end = 0;
    for line in block.iter().take(LOG_EXCERPT_LINES) {
        if end > 0 && line.starts_with('!') {
            break;
        }
        end += 1;
        if end > 2 && line.trim().is_empty() {
            break;
        }
    }
    if let Some((at, _)) = reported_line(&block, 0) {
        let continued = block.get(at + 1).is_some_and(|line| !line.starts_with('!'));
        end = end.max(at + 1 + usize::from(continued));
    }
    Some(block[..end].join("\n").trim_end().to_owned()).filter(|text| !text.is_empty())
}

/// Errors (`! ...` with their `l.NN` line), float warnings and lost characters
/// in a TeX log, attributed to the innermost open input file.
fn unopened_file_error(path: &str) -> CompileError {
    let note = crate::compile_log::unopened_file_note(path);
    CompileError {
        message: note.clone(),
        kind: "error".to_owned(),
        explanation: Some(note),
        code: Some("tex.explain.file_not_opened".to_owned()),
        params: BTreeMap::from([("file".to_owned(), path.to_owned())]),
        ..Default::default()
    }
}

pub fn parse_tex_log_errors(log: &str) -> Vec<CompileError> {
    let mut out = Vec::new();
    let lines: Vec<&str> = log.lines().collect();
    let mut stack: Vec<String> = Vec::new();
    let mut in_engine_output = false;
    let mut biber_source = None;
    let mut lost_characters = LostCharacters::default();
    for i in 0..lines.len() {
        crate::compile_log::note_biber_source(lines[i].trim_end(), &mut biber_source);
        push_bib_syntax_error(&mut out, lines[i].trim_end(), biber_source.as_deref());
        out.extend(
            crate::compile_log::tectonic_unopened_path(lines[i].trim_end())
                .map(unopened_file_error),
        );
        if lines[i].trim_end() == ENGINE_OUTPUT_MARKER {
            in_engine_output = true;
            continue;
        }
        if in_engine_output {
            if !lines[i].starts_with("[Oleafly]") {
                continue;
            }
            in_engine_output = false;
        }
        update_tex_file_stack(lines[i], &mut stack);
        lost_characters.observe(lines[i]);
        if let Some((code, explanation)) = float_warning(lines[i]) {
            out.push(CompileError {
                line: named_input_line(lines[i]),
                file: current_tex_file(&stack),
                message: lines[i].trim().to_owned(),
                kind: "warning".to_owned(),
                explanation: Some(explanation.to_owned()),
                code: Some(code.to_owned()),
                ..Default::default()
            });
            continue;
        }
        if crate::compile_log::is_show_report(lines[i]) {
            out.push(CompileError {
                message: lines[i][2..].to_owned(),
                kind: "warning".to_owned(),
                explanation: Some(SHOW_REPORT.to_owned()),
                code: Some(SHOW_REPORT_CODE.to_owned()),
                log_excerpt: log_excerpt(&lines, i),
                ..Default::default()
            });
            continue;
        }
        if let Some(message) = lines[i].strip_prefix("! ") {
            let explained = humanize_tex_error(message);
            let mut error = CompileError {
                line: reported_line(&lines, i).map(|(_, number)| number),
                file: current_tex_file(&stack),
                message: message.to_owned(),
                kind: "error".to_owned(),
                explanation: explained.map(|(_, text)| text.to_owned()),
                code: explained.map(|(code, _)| code.to_owned()),
                log_excerpt: log_excerpt(&lines, i),
                ..Default::default()
            };
            if let Some(font) = missing_font_metrics(&lines, i) {
                error.explanation = Some(format!("LaTeX can't find the font files for {font}. Install the package that provides them, or use a font your TeX distribution has."));
                error.code = Some("tex.explain.font_metrics_missing".to_owned());
                error.params = BTreeMap::from([("font".to_owned(), font)]);
            }
            if let Some((key, library)) = tikz_library(&lines, i) {
                error.explanation = Some(format!("{key} comes from TikZ's {library} library, which this document doesn't load. Add {library} to \\usetikzlibrary in the preamble."));
                error.code = Some("tex.explain.tikz_library".to_owned());
                error.params = BTreeMap::from([
                    ("key".to_owned(), key),
                    ("library".to_owned(), library.to_owned()),
                ]);
            }
            out.push(error);
        }
    }
    out.extend(lost_characters.warning(&lines));
    out.extend(compiler_crash_error(&lines));
    out.extend(script_engine_error(&lines));
    out.extend(latexmk_startup_error(&lines));
    out.extend(format_file_error(&lines));
    out.extend(crate::tex_engine_notices::font_download_error(&lines));
    crate::tex_engine_notices::point_to_bundled_fonts(&mut out, &lines);
    out.extend(crate::tex_engine_notices::t1_fontenc_warning(&lines));
    out
}

pub fn parse_tectonic_log_errors(log: &str) -> Vec<CompileError> {
    let mut errors = parse_tex_log_errors(log);
    for error in errors
        .iter_mut()
        .filter(|error| error.code.as_deref() == Some(FILE_NOT_FOUND_CODE))
    {
        error.code = Some(FILE_NOT_FOUND_TECTONIC_CODE.to_owned());
        error.explanation = Some(FILE_NOT_FOUND_TECTONIC_TEXT.to_owned());
    }
    errors
}

const LATEXMK_PROGRAMS: [&str; 17] = [
    "pdflatex",
    "xelatex",
    "lualatex",
    "latex",
    "uplatex",
    "platex",
    "biber",
    "bibtex",
    "upbibtex",
    "pbibtex",
    "makeindex",
    "upmendex",
    "mendex",
    "dvipdfmx",
    "xdvipdfmx",
    "makeglossaries",
    "bib2gls",
];

const LATEXMK_PREFIX: &str = "Latexmk: ";
const LATEXMK_QUIET_RUN: &str = "Latexmk: Run number ";
const LATEXMK_RC_FAILED: &str = "Initialization file '";
const LATEXMK_GAVE_ERROR: &str = "gave an error:";
const LATEXMK_RC_MISSING: &str = "RC file [";
const LATEXMK_UNKNOWN_OPTION: &str = " unknown option";
const WRAPPER_TRAILER: [&str; 2] = ["runscript.tlu:", ": command failed with exit code "];

pub(crate) fn is_wrapper_trailer(line: &str) -> bool {
    WRAPPER_TRAILER.iter().all(|part| line.contains(part))
}

pub fn compiler_output_lines(log: &str) -> Vec<&str> {
    let mut lines = Vec::new();
    let mut after_trailer = false;
    for line in log.lines() {
        if std::mem::take(&mut after_trailer) {
            continue;
        }
        if is_wrapper_trailer(line) {
            after_trailer = true;
            continue;
        }
        lines.push(line);
    }
    lines
}

fn latexmk_stop_message(lines: &[&str], header: usize) -> Option<String> {
    let message: Vec<&str> = lines[header + 1..]
        .iter()
        .map(|line| line.trim())
        .take_while(|line| {
            !line.is_empty() && !line.starts_with(LATEXMK_PREFIX) && !is_wrapper_trailer(line)
        })
        .collect();
    (!message.is_empty()).then(|| message.join(" "))
}

fn latexmk_startup_error(lines: &[&str]) -> Option<CompileError> {
    let message = lines.iter().enumerate().find_map(|(index, line)| {
        let rest = line.trim().strip_prefix(LATEXMK_PREFIX)?;
        if rest.starts_with(LATEXMK_RC_FAILED) && rest.ends_with(LATEXMK_GAVE_ERROR) {
            return latexmk_stop_message(lines, index);
        }
        (rest.starts_with(LATEXMK_RC_MISSING) || rest.ends_with(LATEXMK_UNKNOWN_OPTION))
            .then(|| rest.to_owned())
    })?;
    let message = if message.ends_with(['.', '!', '?']) {
        message
    } else {
        format!("{message}.")
    };
    Some(CompileError {
        message: message.clone(),
        kind: "error".into(),
        explanation: Some(format!("latexmk stopped before LaTeX started, so nothing was compiled. It said: {message} Your document didn't cause this. Oleafly passed latexmk a setting it couldn't use, so please report it and attach the log.")),
        code: Some("tex.latexmk_stopped".into()),
        params: BTreeMap::from([("line".to_owned(), message)]),
        ..Default::default()
    })
}

pub fn latexmk_programs_run(output: &str) -> Vec<String> {
    let run = programs_named(output, |line| line.strip_prefix("Running '"));
    if !run.is_empty() {
        return run;
    }
    programs_named(output, |line| {
        let (_, rule) = line
            .strip_prefix(LATEXMK_QUIET_RUN)?
            .split_once(" of rule '")?;
        Some(rule)
    })
}

fn programs_named<'a>(
    output: &'a str,
    command: impl Fn(&'a str) -> Option<&'a str>,
) -> Vec<String> {
    let mut programs: Vec<String> = Vec::new();
    for line in output.lines() {
        let Some(program) = command(line.trim_start())
            .and_then(|command| command.split_whitespace().next())
            .map(|program| program.trim_matches(['\'', '"']))
        else {
            continue;
        };
        if LATEXMK_PROGRAMS.contains(&program) && !programs.iter().any(|seen| seen == program) {
            programs.push(program.to_owned());
        }
    }
    programs
}

pub fn latexmk_tool_error(output: &str, path_env: &std::ffi::OsStr) -> Option<CompileError> {
    let tool = latexmk_programs_run(output)
        .into_iter()
        .find(|program| !crate::tex_distro::tool_on_path(path_env, program))?;
    Some(CompileError {
        message: format!("latexmk could not find {tool}"),
        kind: "error".into(),
        explanation: Some(format!("{tool} isn't installed in your TeX distribution, so the build stopped. Add it with the distribution's package manager, or pick another compiler.")),
        code: Some("tex.tool_missing".into()),
        params: BTreeMap::from([("tool".to_owned(), tool)]),
        ..Default::default()
    })
}

fn script_engine_error(lines: &[&str]) -> Option<CompileError> {
    let line = lines.iter().find(|line| {
        let lower = line.to_ascii_lowercase();
        lower.contains("could not find the script engine") && lower.contains("perl")
    })?;
    Some(CompileError {
        message: line.trim().to_owned(),
        kind: "error".into(),
        explanation: Some("MiKTeX needs Perl to run latexmk, and Perl isn't installed on this computer. Install TinyTeX, which brings its own Perl, or install Strawberry Perl.".into()),
        code: Some("tex.latexmk_needs_perl".into()),
        ..Default::default()
    })
}

fn format_file_error(lines: &[&str]) -> Option<CompileError> {
    const MISSING_FORMAT: &str = "I can't find the format file `";
    let (line, format) = lines
        .iter()
        .find_map(|line| Some((*line, line.split_once(MISSING_FORMAT)?.1)))?;
    let flavor = crate::TexFlavor::parse(format.split(['.', '\'']).next()?)?;
    let compiler = flavor.label();
    Some(CompileError {
        message: line.trim().to_owned(),
        kind: "error".into(),
        explanation: Some(format!("{compiler} isn't installed in your TeX distribution. Add it with the distribution's package manager, or pick another compiler.")),
        code: Some("tex.compiler_missing".into()),
        params: BTreeMap::from([("compiler".to_owned(), compiler.to_owned())]),
        ..Default::default()
    })
}

/// The crash note `engine_spec::compiler_crash_note` appends, as an error.
/// Tectonic 0.17 segfaults on some lookups of a font that isn't installed
/// (where XeTeX reports the missing font), and its last output is then the
/// "Requested font" trace for that font. When anything came after the trace,
/// the crash is reported without naming a font.
fn compiler_crash_error(lines: &[&str]) -> Option<CompileError> {
    let crash = lines
        .iter()
        .position(|line| line.starts_with(crate::engine_spec::COMPILER_CRASH_LINE))?;
    let last = lines[..crash]
        .iter()
        .rposition(|line| !line.trim().is_empty());
    let Some((font, file, line)) = last.and_then(|index| requested_font(lines, index)) else {
        let note = lines[crash].strip_prefix("error: ").unwrap_or(lines[crash]);
        return Some(CompileError {
            message: note.trim_end().to_owned(),
            kind: "error".into(),
            explanation: Some("The compiler crashed before it finished, so the log ends where it stopped. Try building again. If it crashes every time, build with another compiler.".into()),
            code: Some("tex.compiler_crashed".into()),
            ..Default::default()
        });
    };
    Some(CompileError {
        line,
        file,
        message: format!("Tectonic crashed while looking for the font \"{font}\""),
        kind: "error".into(),
        explanation: Some(format!("Tectonic crashed while looking for the font \"{font}\", which probably isn't installed on this computer. Install the font, or build with XeLaTeX or LuaLaTeX. They report a missing font instead of crashing.")),
        code: Some("tex.compiler_crashed_font".into()),
        params: BTreeMap::from([("font".to_owned(), font)]),
        ..Default::default()
    })
}

/// The font a `Requested font "…" at …pt` trace on `lines[index]` names, and
/// the `warning: file:line:` it was reported under. Tectonic sometimes breaks
/// the line after that prefix.
fn requested_font(lines: &[&str], index: usize) -> Option<(String, Option<String>, Option<u32>)> {
    const TRACE: &str = "Requested font \"";
    let text = lines[index];
    let at = text.find(TRACE)?;
    let request = &text[at + TRACE.len()..];
    let font = font_display_name(&request[..request.find('"')?])?;
    let prefix = match text[..at].trim() {
        "" => index.checked_sub(1).map_or("", |previous| lines[previous]),
        prefix => prefix,
    };
    let (file, line) = prefix
        .rfind("warning: ")
        .map(|start| prefix[start + "warning: ".len()..].trim())
        .and_then(|location| location.strip_suffix(':'))
        .and_then(|location| location.rsplit_once(':'))
        .and_then(|(file, line)| Some((file.to_owned(), line.parse::<u32>().ok()?)))
        .map_or((None, None), |(file, line)| (Some(file), Some(line)));
    Some((font, file, line))
}

fn font_display_name(request: &str) -> Option<String> {
    let name = match request.strip_prefix('[') {
        Some(file) => {
            let path = file.split(']').next().unwrap_or(file);
            let path = path
                .rsplit_once(':')
                .filter(|(_, index)| !index.is_empty() && index.bytes().all(|b| b.is_ascii_digit()))
                .map_or(path, |(path, _)| path);
            path.rsplit(['/', '\\']).next().unwrap_or(path)
        }
        None => request.split(['/', ':']).next().unwrap_or(request),
    };
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

pub use crate::pandoc_log::parse_pandoc_diagnostics;

fn with_tex_extension(project_dir: &Path, file: &str) -> Option<String> {
    let relative = file.strip_prefix("./").unwrap_or(file);
    let path = Path::new(relative);
    if relative.is_empty() || path.is_absolute() || path.extension().is_some() {
        return None;
    }
    project_dir
        .join(format!("{relative}.tex"))
        .is_file()
        .then(|| format!("{file}.tex"))
}

pub fn rebase_log_files(
    project_dir: &Path,
    log_dir: &Path,
    root_file: Option<&str>,
    errors: &mut [CompileError],
    diagnostics: &mut [crate::LogDiagnostic],
) {
    let Some(base) = log_dir
        .strip_prefix(project_dir)
        .ok()
        .map(|relative| relative.to_string_lossy().replace('\\', "/"))
        .filter(|base| !base.is_empty())
    else {
        return;
    };
    let rebase = |file: &mut Option<String>| {
        let Some(name) = file.as_deref() else {
            return;
        };
        if Some(name) == root_file || Path::new(name).is_absolute() {
            return;
        }
        let mut relative = name;
        while let Some(rest) = relative.strip_prefix("./") {
            relative = rest;
        }
        *file = Some(format!("{base}/{relative}"));
    };
    for error in errors.iter_mut() {
        rebase(&mut error.file);
    }
    for diagnostic in diagnostics.iter_mut() {
        rebase(&mut diagnostic.file);
    }
}

/// `\input{chapter}` shows up as `chapter` in the log; name the `.tex` file.
pub fn resolve_extensionless_inputs(
    project_dir: &Path,
    errors: &mut [CompileError],
    diagnostics: &mut [crate::LogDiagnostic],
) {
    let mut resolved: std::collections::HashMap<String, Option<String>> =
        std::collections::HashMap::new();
    let mut resolve = |file: &mut Option<String>| {
        let Some(name) = file.as_deref() else {
            return;
        };
        let replacement = resolved
            .entry(name.to_string())
            .or_insert_with(|| with_tex_extension(project_dir, name))
            .clone();
        if replacement.is_some() {
            *file = replacement;
        }
    };
    for error in errors.iter_mut() {
        resolve(&mut error.file);
    }
    for diagnostic in diagnostics.iter_mut() {
        resolve(&mut diagnostic.file);
    }
}

#[derive(Default)]
pub(crate) struct SourceLines {
    files: HashMap<PathBuf, Option<Vec<String>>>,
}

impl SourceLines {
    pub(crate) fn line(&mut self, folder: &Path, file: &str, line: u32) -> Option<&str> {
        let relative = Path::new(file.strip_prefix("./").unwrap_or(file));
        let inside = relative
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)));
        let index = usize::try_from(line).ok()?.checked_sub(1)?;
        if !inside {
            return None;
        }
        self.files
            .entry(folder.join(relative))
            .or_insert_with_key(|path| read_source_lines(path))
            .as_ref()?
            .get(index)
            .map(String::as_str)
    }
}

pub(crate) fn read_source_lines(path: &Path) -> Option<Vec<String>> {
    let read = crate::read_bounded(path, MAX_SOURCE_BYTES)?;
    Some(read.lossy_text().lines().map(str::to_owned).collect())
}

fn unclosed_environment(message: &str) -> Option<(&str, u32)> {
    let rest = message
        .strip_prefix("LaTeX Error: ")
        .unwrap_or(message)
        .strip_prefix("\\begin{")?;
    let (environment, rest) = rest.split_once("} on input line ")?;
    let (line, rest) = rest.split_once(' ')?;
    (rest.trim_end() == UNCLOSED_AT_DOCUMENT_END).then_some((environment, line.parse().ok()?))
}

fn opening_line(
    sources: &mut SourceLines,
    project_dir: &Path,
    file: Option<&str>,
    message: &str,
) -> Option<u32> {
    let (environment, line) = unclosed_environment(message)?;
    sources
        .line(project_dir, file?, line)?
        .contains(&format!("\\begin{{{environment}}}"))
        .then_some(line)
}

/// LaTeX notices an environment that is never closed at `\end{document}` and
/// names the line that opened it in the message, without its file.
pub fn point_at_unclosed_environments(
    project_dir: &Path,
    errors: &mut [CompileError],
    diagnostics: &mut [crate::LogDiagnostic],
) {
    let mut sources = SourceLines::default();
    for error in errors.iter_mut() {
        let file = error.file.as_deref();
        if let Some(line) = opening_line(&mut sources, project_dir, file, &error.message) {
            error.line = Some(line);
        }
    }
    for diagnostic in diagnostics.iter_mut() {
        let file = diagnostic.file.as_deref();
        if let Some(line) = opening_line(&mut sources, project_dir, file, &diagnostic.message) {
            diagnostic.line = Some(line);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WINDOWS_RC_FAILURE_LOG: &str = concat!(
        "Latexmk: Initialization file './.oleafly/build/.oleafly-latexmkrc' gave an error:\n",
        "     Unterminated \\g... pattern in regex; marked by <-- HERE in m/^\\g <-- HERE lossaryentry/ at (eval 14) line 41.\n",
        "\n",
        "Latexmk: Stopping because of problem with rc file\n",
        "C:\\texlive\\2026\\bin\\windows\\runscript.tlu:933: command failed with exit code 255:\n",
        "perl.exe c:\\texlive\\2026\\texmf-dist\\scripts\\latexmk\\latexmk.pl -norc -shell-restricted -lualatex -r ./.oleafly/build/.oleafly-latexmkrc -interaction=nonstopmode -synctex=1 -outdir=./.oleafly/build -jobname=_oleafly_entry -f ./template.tex\n",
    );

    #[test]
    fn a_windows_rc_failure_names_the_perl_error_and_not_the_wrapper() {
        let errors = parse_tex_log_errors(WINDOWS_RC_FAILURE_LOG);
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(errors[0].kind, "error");
        assert_eq!(errors[0].code.as_deref(), Some("tex.latexmk_stopped"));
        assert_eq!(
            errors[0].params["line"],
            "Unterminated \\g... pattern in regex; marked by <-- HERE in m/^\\g <-- HERE lossaryentry/ at (eval 14) line 41."
        );
        let lines = compiler_output_lines(WINDOWS_RC_FAILURE_LOG);
        assert!(lines
            .iter()
            .all(|line| !line.contains("runscript.tlu") && !line.starts_with("perl.exe")));
        assert_eq!(
            lines.last().unwrap().trim(),
            "Latexmk: Stopping because of problem with rc file"
        );
        assert!(
            crate::compile_log::parse_latex_log(WINDOWS_RC_FAILURE_LOG, None)
                .iter()
                .all(|diagnostic| !diagnostic
                    .file
                    .as_deref()
                    .is_some_and(|file| file.contains("runscript.tlu")))
        );
    }

    #[test]
    fn every_latexmk_startup_failure_gets_the_startup_card() {
        for (log, line) in [
            (
                "Latexmk: Initialization file './.oleafly/build/.oleafly-latexmkrc' gave an error:\n     syntax error at ./.oleafly/build/.oleafly-latexmkrc line 3, near \"}\"\n     Execution aborted.\n\nLatexmk: Stopping because of problem with rc file\n",
                "syntax error at ./.oleafly/build/.oleafly-latexmkrc line 3, near \"}\" Execution aborted.",
            ),
            (
                "Latexmk: RC file [./.oleafly/build/.oleafly-latexmkrc] does not exist\n",
                "RC file [./.oleafly/build/.oleafly-latexmkrc] does not exist.",
            ),
            (
                "Latexmk: -bogus unknown option\nLatexmk: Bad options specified\nUse\n   latexmk -help\nto get usage information\n",
                "-bogus unknown option.",
            ),
        ] {
            let errors = parse_tex_log_errors(log);
            assert_eq!(errors.len(), 1, "{log}");
            assert_eq!(errors[0].code.as_deref(), Some("tex.latexmk_stopped"));
            assert_eq!(errors[0].params["line"], line);
        }
        assert!(parse_tex_log_errors(
            "Latexmk: This is Latexmk, John Collins\nLatexmk: All targets () are up-to-date\n"
        )
        .is_empty());
    }

    #[test]
    fn a_tool_run_by_oleaflys_own_rules_is_seen_as_run_by_latexmk() {
        let output = "Running 'bib2gls --tex-encoding UTF-8 --group --dir .oleafly/build/ _oleafly_entry'\nRunning 'makeindex -s _oleafly_entry.ist -t _oleafly_entry.glg -o _oleafly_entry.gls _oleafly_entry.glo'\n";
        assert_eq!(latexmk_programs_run(output), ["bib2gls", "makeindex"]);
    }

    #[test]
    fn a_fatal_biber_syntax_error_in_engine_output_is_a_coded_error_on_the_bib_file() {
        let log = format!(
            "(main.tex)\n{ENGINE_OUTPUT_MARKER}\nINFO - Found BibTeX data source 'refs.bib'\nERROR - BibTeX subsystem: /tmp/biber_tmp/a.utf8, line 9, syntax error: at end of input\nerror: the external tool exited with error code 2\n"
        );
        let errors = parse_tex_log_errors(&log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].kind, "error");
        assert_eq!(errors[0].code.as_deref(), Some("tex.bib_syntax"));
        assert_eq!(errors[0].file.as_deref(), Some("refs.bib"));
        assert_eq!(errors[0].line, Some(9));
        assert_eq!(errors[0].message, "syntax error: at end of input");
    }

    #[test]
    fn a_path_tectonic_cannot_open_is_one_card_worded_like_its_log_entry() {
        let log = format!(
            "(main.tex)\n{ENGINE_OUTPUT_MARKER}\nnote: Running external tool tectonic-biber ...\nerror: can't open path `refs`\ncaused by: not found\n"
        );
        let errors = parse_tex_log_errors(&log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].kind, "error");
        assert_eq!(
            errors[0].code.as_deref(),
            Some("tex.explain.file_not_opened")
        );
        assert_eq!(
            errors[0].params.get("file").map(String::as_str),
            Some("refs")
        );
        let entries = crate::compile_log::parse_latex_log(&log, Some("main.tex"));
        assert_eq!(
            entries
                .iter()
                .map(|entry| entry.message.as_str())
                .collect::<Vec<_>>(),
            [errors[0].message.as_str()]
        );
    }

    #[test]
    fn biber_notes_after_the_engine_output_are_read_the_same_way() {
        let log = "[Oleafly] Biber messages (_oleafly_entry.blg):\nINFO - Found BibTeX data source 'refs.bib'\nERROR - BibTeX subsystem: /tmp/biber_tmp/a.utf8, line 3, syntax error: found \"}\"\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].file.as_deref(), Some("refs.bib"));
        assert_eq!(errors[0].line, Some(3));
    }

    #[test]
    fn the_same_biber_syntax_error_is_reported_once() {
        let error = "ERROR - BibTeX subsystem: /tmp/a.utf8, line 3, syntax error: found \"}\"";
        let log = format!("INFO - Found BibTeX data source 'refs.bib'\n{error}\n{error}\n");
        assert_eq!(parse_tex_log_errors(&log).len(), 1);
    }

    #[test]
    fn miktex_without_perl_becomes_a_coded_error() {
        let log = "Sorry, but latexmk did not succeed for the following reason:\n\n  MiKTeX could not find the script engine 'perl' which is required to execute 'latexmk'.\n\nRemedy:\n\n  Make sure 'perl' is installed on your system.\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].kind, "error");
        assert_eq!(errors[0].code.as_deref(), Some("tex.latexmk_needs_perl"));
    }

    #[test]
    fn the_script_engine_error_is_found_under_engine_output() {
        let log = "[Oleafly] Engine output:\nMiKTeX could not find the script engine 'perl.exe'.\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].code.as_deref(), Some("tex.latexmk_needs_perl"));
    }

    #[test]
    fn a_missing_format_file_names_the_compiler() {
        let log =
            "This is XeTeX, Version 3.141592653\nI can't find the format file `xelatex.fmt'!\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].code.as_deref(), Some("tex.compiler_missing"));
        assert_eq!(
            errors[0].params.get("compiler").map(String::as_str),
            Some("XeLaTeX")
        );
    }

    #[test]
    fn an_unknown_format_file_is_left_alone() {
        let errors = parse_tex_log_errors("I can't find the format file `mylatex.fmt'!\n");
        assert!(errors.is_empty());
    }

    #[test]
    fn a_program_latexmk_could_not_start_becomes_a_coded_error() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(crate::tex_distro::exe("pdflatex")), b"tool").unwrap();
        let path = std::env::join_paths([dir.path()]).unwrap();

        let output =
            "Running 'pdflatex  main.tex'\nRunning 'biber  main'\nsh: 1: biber: not found\n";
        let error = latexmk_tool_error(output, &path).unwrap();
        assert_eq!(error.code.as_deref(), Some("tex.tool_missing"));
        assert_eq!(error.params.get("tool").map(String::as_str), Some("biber"));

        assert!(latexmk_tool_error("Running 'pdflatex  main.tex'\n", &path).is_none());

        let quiet = "Latexmk: Run number 1 of rule 'pdflatex'\nLatexmk: Run number 1 of rule 'makeindex main.idx'\nsh: makeindex: command not found\n";
        let error = latexmk_tool_error(quiet, &path).unwrap();
        assert_eq!(
            error.params.get("tool").map(String::as_str),
            Some("makeindex")
        );
    }

    #[test]
    fn latexmk_programs_are_read_from_its_running_lines() {
        let output = "Rc files read:\n  NONE\nLatexmk: This is Latexmk\n------------\nRunning 'xelatex  -no-pdf -interaction=nonstopmode \"./main.tex\"'\n------------\nsh: 1: xelatex: not found\nRunning 'biber  \"_oleafly_entry.bcf\"'\nRunning 'xelatex  -no-pdf'\nRunning 'rm -f stale'\n";
        assert_eq!(latexmk_programs_run(output), vec!["xelatex", "biber"]);
        assert!(latexmk_programs_run("nothing ran\n").is_empty());
    }

    #[test]
    fn tex_errors_get_plain_english_explanations() {
        let log = "! Undefined control sequence.\nl.42 \\foo\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].line, Some(42));
        assert_eq!(errors[0].kind, "error");
        assert!(errors[0]
            .explanation
            .as_deref()
            .unwrap()
            .contains("does not recognize"));
    }

    const EXPLAINED_MESSAGES: [(&str, &str); 27] = [
        (
            "LaTeX Error: Unicode character \u{26a} (U+026A)",
            "unicode_character",
        ),
        ("Undefined control sequence.", "undefined_control_sequence"),
        ("Missing $ inserted.", "missing_dollar"),
        ("Missing } inserted.", "unbalanced_braces"),
        ("Missing { inserted.", "unbalanced_braces"),
        ("Runaway argument?", "runaway_argument"),
        ("Double superscript.", "double_superscript"),
        ("Double subscript.", "double_subscript"),
        (
            "Extra alignment tab has been changed to \\cr.",
            "extra_alignment_tab",
        ),
        (
            "Misplaced alignment tab character &.",
            "misplaced_alignment_tab",
        ),
        (
            "LaTeX Error: There's no line here to end.",
            "no_line_to_end",
        ),
        ("There's no line here to end.", "no_line_to_end"),
        (
            "LaTeX Error: Too many unprocessed floats.",
            "too_many_floats",
        ),
        ("LaTeX Error: File `x.sty' not found.", "file_not_found"),
        (
            "LaTeX Error: Environment foo undefined.",
            "environment_undefined",
        ),
        (
            "LaTeX Error: \\begin{a} on input line 3 ended by \\end{b}.",
            "environment_mismatch",
        ),
        (
            "LaTeX Error: Something's wrong--perhaps a missing \\item.",
            "missing_item",
        ),
        (
            "LaTeX Error: \\verb illegal in argument.",
            "verb_in_argument",
        ),
        ("Package babel Error: Unknown option.", "package_error"),
        (
            "Package natbib Error: Bibliography not compatible with author-year citations.",
            "natbib_numbered_style",
        ),
        (
            "TeX capacity exceeded, sorry [input stack size=5000].",
            "capacity_loop",
        ),
        (
            "TeX capacity exceeded, sorry [parameter stack size=10000].",
            "capacity_loop",
        ),
        (
            "TeX capacity exceeded, sorry [grouping levels=255].",
            "capacity_loop",
        ),
        (
            "TeX capacity exceeded, sorry [expansion depth=10000].",
            "capacity_loop",
        ),
        (
            "TeX capacity exceeded, sorry [main memory size=5000000].",
            "capacity_memory",
        ),
        (
            "TeX capacity exceeded, sorry [save size=80000].",
            "capacity_memory",
        ),
        (
            "TeX capacity exceeded, sorry [pool size=6250000].",
            "capacity_memory",
        ),
    ];

    fn english_catalog() -> serde_json::Value {
        serde_json::from_str(include_str!("../../../src/i18n/locales/en/errors.json")).unwrap()
    }

    #[test]
    fn every_tex_explanation_is_coded_and_matches_the_catalog_word_for_word() {
        let catalog = english_catalog();
        let mut checked = 0;
        for (message, key) in EXPLAINED_MESSAGES {
            let (code, text) = humanize_tex_error(message).unwrap();
            assert_eq!(code, format!("tex.explain.{key}"), "{message}");
            assert_eq!(catalog["tex"]["explain"][key].as_str(), Some(text), "{key}");
            checked += 1;
        }
        assert_eq!(checked, EXPLAINED_MESSAGES.len());
    }

    #[test]
    fn the_tikz_library_explanation_matches_the_catalog_word_for_word() {
        let catalog = english_catalog();
        let error = parse_tex_log_errors(
            "! Package pgfkeys Error: I do not know the key '/tikz/fit', to which you passed\n",
        )
        .remove(0);
        let expected = catalog["tex"]["explain"]["tikz_library"]
            .as_str()
            .unwrap()
            .replace("{{key}}", "fit")
            .replace("{{library}}", "fit");
        assert_eq!(error.explanation.as_deref(), Some(expected.as_str()));
    }

    #[test]
    fn a_parsed_error_carries_the_explanation_code_with_no_params() {
        let errors = parse_tex_log_errors("! Undefined control sequence.\nl.42 \\foo\n");
        assert_eq!(
            errors[0].code.as_deref(),
            Some("tex.explain.undefined_control_sequence")
        );
        assert!(errors[0].params.is_empty());
    }

    #[test]
    fn an_unexplained_error_stays_uncoded() {
        let errors = parse_tex_log_errors("! Some novel engine failure.\nl.3 x\n");
        assert_eq!(errors[0].code, None);
    }

    #[test]
    fn other_natbib_errors_and_other_capacity_limits_keep_what_they_had() {
        assert_eq!(
            humanize_tex_error(
                "Package natbib Error: The `citeref' package must be loaded after natbib."
            )
            .map(|(code, _)| code),
            Some("tex.explain.package_error")
        );
        assert_eq!(
            humanize_tex_error("TeX capacity exceeded, sorry [text input levels=15]."),
            None
        );
    }

    #[test]
    fn a_capacity_error_says_whether_the_document_loops_or_fills_the_memory() {
        let recursion = concat!(
            "(recursion.tex\n",
            "L3 programming layer <2022-02-24> (article.cls\n",
            "Document Class: article 2021/10/04 v1.4n Standard LaTeX document class\n",
            ") (shellesc.sty\n",
            "Package: shellesc 2019/11/08 v1.0c unified shell escape interface for LaTeX\n",
            "\n",
            "\n",
            "Package shellesc Warning: Shell escape disabled on input line 73.\n",
            "\n",
            ") (recursion.aux)\n",
            "\\openout1 = `recursion.aux'.\n",
            "\n",
            "! TeX capacity exceeded, sorry [input stack size=5000].\n",
            "\\station ->\\station \n",
            "                    \\ weather station\n",
            "l.6 ... anemometer on the church tower at \\station\n",
            "                                                  {} has fed a new logger.\n",
            "No pages of output.\n",
        );
        let parameters = concat!(
            "(stage2.tex\n",
            "LaTeX Font Info:    External font `cmex10' loaded for size\n",
            "(Font)              <6> on input line 18.\n",
            "! TeX capacity exceeded, sorry [parameter stack size=10000].\n",
            "\\XC@c@@cR #1#2#3#4#5#6:->\n",
            "                         #1#2#3#4#5\n",
            "l.24 ...ngest gust of the fortnight, \\textbf{23.6}\n",
            "                                                  ~m/s, came at 03:40 on 14 ...\n",
            "No pages of output.\n",
        );
        let memory = concat!(
            "(stage3.tex\n",
            "PGFPlots: reading {data/wind-by-minute.csv}\n",
            "Runaway definition?\n",
            "->\\pgfsyssoftpath@movetotoken {0.0pt}{23.98615pt}\\pgfsyssoftpath@linetotoken \\E\n",
            "TC.\n",
            "! TeX capacity exceeded, sorry [main memory size=5000000].\n",
            "\\pgfsyssoftpath@thepath ...etotoken {20.52492pt}{6\n",
            "                                                  2.78726pt}\\pgfsyssoftpath@...\n",
            "l.39     \\end{axis}\n",
            "                   \n",
            "No pages of output.\n",
        );
        for (log, file, line, code) in [
            (recursion, "recursion.tex", 6, "tex.explain.capacity_loop"),
            (parameters, "stage2.tex", 24, "tex.explain.capacity_loop"),
            (memory, "stage3.tex", 39, "tex.explain.capacity_memory"),
        ] {
            let errors = parse_tectonic_log_errors(log);
            assert_eq!(errors.len(), 1, "{errors:?}");
            assert_eq!(
                (
                    errors[0].file.as_deref(),
                    errors[0].line,
                    errors[0].code.as_deref()
                ),
                (Some(file), Some(line), Some(code))
            );
        }
    }

    #[test]
    fn float_warnings_are_coded_and_match_the_catalog_word_for_word() {
        let catalog = english_catalog();
        for (line, key) in [
            (
                "LaTeX Warning: `h' float specifier changed to `ht'.",
                "float_moved",
            ),
            (
                "LaTeX Warning: Float too large for page by 12.0pt on input line 3.",
                "float_too_large",
            ),
        ] {
            let errors = parse_tex_log_errors(&format!("(./main.tex\n{line}\n)\n"));
            assert_eq!(errors.len(), 1, "{errors:?}");
            assert_eq!(errors[0].kind, "warning");
            assert_eq!(
                errors[0].code.as_deref(),
                Some(format!("tex.explain.{key}").as_str())
            );
            assert_eq!(
                catalog["tex"]["explain"][key].as_str(),
                errors[0].explanation.as_deref(),
                "{key}"
            );
        }
    }

    #[test]
    fn a_missing_file_under_tectonic_does_not_say_to_install_a_package() {
        let log = "! LaTeX Error: File `acmart-extra.sty' not found.\nl.3 \\usepackage{x}\n";

        let distribution = parse_tex_log_errors(log);
        assert_eq!(
            distribution[0].code.as_deref(),
            Some("tex.explain.file_not_found")
        );
        assert!(distribution[0]
            .explanation
            .as_deref()
            .unwrap()
            .contains("install the missing package"));

        let tectonic = parse_tectonic_log_errors(log);
        assert_eq!(tectonic.len(), 1);
        assert_eq!(
            tectonic[0].code.as_deref(),
            Some("tex.explain.file_not_found_tectonic")
        );
        assert_eq!(tectonic[0].message, distribution[0].message);
        assert_eq!(tectonic[0].line, Some(3));
        assert_eq!(
            english_catalog()["tex"]["explain"]["file_not_found_tectonic"].as_str(),
            tectonic[0].explanation.as_deref()
        );
    }

    #[test]
    fn tectonics_doubled_marker_on_a_missing_file_still_gets_the_explanation() {
        let log = concat!(
            "! ! LaTeX Error: File `doesnotexistatall.sty' not found..\n",
            "\\@missingfileerror ...or: File `#1.#2' not found.}\n",
            "                                                  \n",
            "l.1 ...rticle}\\usepackage{doesnotexistatall}\\begin\n",
            "                                                  {document}x\\end{document}\n",
            "No pages of output.\n",
        );
        let errors = parse_tectonic_log_errors(log);
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(
            errors[0].code.as_deref(),
            Some("tex.explain.file_not_found_tectonic")
        );
        assert_eq!(errors[0].line, Some(1));
        assert_eq!(
            errors[0].message,
            "! LaTeX Error: File `doesnotexistatall.sty' not found.."
        );
    }

    #[test]
    fn tectonic_wording_leaves_other_errors_alone() {
        let log = "! Undefined control sequence.\nl.2 \\bad\n";
        assert_eq!(parse_tectonic_log_errors(log), parse_tex_log_errors(log));
    }

    #[test]
    fn tex_errors_find_line_number_past_tectonic_v2_cli_preamble() {
        // Real tectonic -X compile --print output interleaves several lines
        // (including a duplicated "error: file:line:" summary from the V2
        // CLI itself) between the "! " trigger and the "l.NN" reference,
        // well past a short lookahead window.
        let log = concat!(
            "! LaTeX Error: Environment align undefined.\n",
            "\n",
            "See the LaTeX manual or LaTeX Companion for explanation.\n",
            "Type  H <return>  for immediate help.\n",
            " ...                                              \n",
            "                                                  \n",
            "l.5 \\begin{align}\n",
            "                 \n",
            "No pages of output.\n",
        );
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].line, Some(5));
    }

    #[test]
    fn tex_errors_without_a_known_pattern_have_no_explanation() {
        let log = "! Some novel engine failure.\nl.3 x\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].explanation, None);
    }

    #[test]
    fn tex_errors_attribute_to_the_innermost_open_file() {
        let log = "(./main.tex (./chapters/intro.tex\n! Missing $ inserted.\nl.7 x_1\n))\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].file.as_deref(), Some("chapters/intro.tex"));
        assert_eq!(errors[0].line, Some(7));
        assert!(errors[0].explanation.as_deref().unwrap().contains("math"));
    }

    #[test]
    fn tex_file_stack_ignores_non_path_parens() {
        let log = "(./main.tex (Font) (2021/01/01)\n! Undefined control sequence.\nl.9 \\bad\n)\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors[0].file.as_deref(), Some("main.tex"));
    }

    #[test]
    fn tex_errors_attribute_to_tectonic_extensionless_inputs() {
        let log = "(_oleafly_entry.tex (main.tex (article.cls\n) (2021/01/01)\n(kapitoly/\u{fa}vod\n! Undefined control sequence.\nl.2 \\bad\n) (chapters/intro\n! Missing $ inserted.\nl.5 x_1\n)\n! Emergency stop.\n";
        let files: Vec<_> = parse_tex_log_errors(log)
            .into_iter()
            .map(|error| (error.file, error.line))
            .collect();
        assert_eq!(
            files,
            [
                (Some("kapitoly/\u{fa}vod".to_string()), Some(2)),
                (Some("chapters/intro".to_string()), Some(5)),
                (Some("main.tex".to_string()), None),
            ]
        );
    }

    #[test]
    fn tex_errors_keep_input_paths_with_spaces_or_quotes() {
        for log in [
            "(./main.tex (./kapitoly/\u{fa}vod pr\u{e1}ce.tex\n! Undefined control sequence.\nl.2 \\bad\n))\n",
            "(./main.tex (\"./kapitoly/\u{fa}vod pr\u{e1}ce.tex\"\n! Undefined control sequence.\nl.2 \\bad\n))\n",
        ] {
            let errors = parse_tex_log_errors(log);
            assert_eq!(
                errors[0].file.as_deref(),
                Some("kapitoly/\u{fa}vod pr\u{e1}ce.tex")
            );
        }
    }

    #[test]
    fn tex_errors_ignore_text_printed_after_an_input_path() {
        for (log, file) in [
            (
                "(./main.tex (./sec.tex Chapter 1.\n! Undefined control sequence.\nl.2 \\bad\n))\n",
                "sec.tex",
            ),
            (
                "(./main.tex (./kapitoly/\u{fa}vod pr\u{e1}ce.tex ABD: EveryShipout\n! Undefined control sequence.\nl.2 \\bad\n))\n",
                "kapitoly/\u{fa}vod pr\u{e1}ce.tex",
            ),
            (
                "(_oleafly_entry.tex (main.tex (01-uvod/text\n! Undefined control sequence.\nl.2 \\bad\n)))\n",
                "01-uvod/text",
            ),
        ] {
            let errors = parse_tex_log_errors(log);
            assert_eq!(errors[0].file.as_deref(), Some(file), "{log}");
        }
        let dated = parse_tex_log_errors(
            "(main.tex (2021-01/01)\n! Undefined control sequence.\nl.2 \\bad\n)\n",
        );
        assert_eq!(dated[0].file.as_deref(), Some("main.tex"));
    }

    #[test]
    fn tex_errors_skip_the_engine_output_tail() {
        let log = concat!(
            "(main.tex\n! Undefined control sequence.\nl.2 \\bad\n)\n",
            "\n[Oleafly] Engine output:\n",
            "(main.tex\nerror: main.tex:2: Undefined control sequence\n",
            "! Undefined control sequence.\nl.2 \\bad\n)\n",
            "[Oleafly] Running pinned Biber on _oleafly_entry...\n",
            "! Undefined control sequence.\nl.7 \\later\n",
        );
        let lines: Vec<_> = parse_tex_log_errors(log)
            .into_iter()
            .map(|error| error.line)
            .collect();
        assert_eq!(lines, [Some(2), Some(7)]);
    }

    #[test]
    fn float_placement_warnings_are_surfaced_and_explained() {
        let log = "(./main.tex\nLaTeX Warning: `h' float specifier changed to `ht'.\n)\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].kind, "warning");
        assert_eq!(errors[0].file.as_deref(), Some("main.tex"));
        assert!(errors[0].explanation.as_deref().unwrap().contains("htbp"));
    }

    #[test]
    fn too_many_floats_error_is_explained() {
        let log = "! LaTeX Error: Too many unprocessed floats.\nl.120 \\end{figure}\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].kind, "error");
        assert!(errors[0]
            .explanation
            .as_deref()
            .unwrap()
            .contains("clearpage"));
    }

    // What Tectonic 0.17 printed before it segfaulted looking up a font that
    // isn't installed: stdout, then stderr, then the supervisor's crash note.
    const FONT_CRASH: &str = concat!(
        "note: Running TeX ...\n",
        "(main.tex (FiraMono.sty (fontspec.sty (fontspec.cfg))))",
        "warning: FiraMono.sty:96: \n",
        "Requested font \"[FiraMono-Regular.otf]/OT\" at 9.99997pt\n",
        "warning: FiraMono.sty:96: Requested font \"[FiraMono-Bold.otf]/OT:script=latn;language=dflt;\" at 10.00003pt\n",
        "warning: main.tex:5: \n",
        "Requested font \"Fira Sans Light\" at 9.99997pt\n",
        "\nerror: the compiler crashed (SIGSEGV) before it finished, so this log ends early",
    );

    #[test]
    fn a_crash_during_a_font_lookup_names_the_font_and_its_line() {
        let errors = parse_tex_log_errors(FONT_CRASH);
        assert_eq!(errors.len(), 1, "{errors:?}");
        let crash = &errors[0];
        assert_eq!(crash.kind, "error");
        assert_eq!(crash.code.as_deref(), Some("tex.compiler_crashed_font"));
        assert_eq!(
            crash.params.get("font").map(String::as_str),
            Some("Fira Sans Light")
        );
        assert_eq!(crash.file.as_deref(), Some("main.tex"));
        assert_eq!(crash.line, Some(5));
        assert_eq!(
            crash.message,
            "Tectonic crashed while looking for the font \"Fira Sans Light\""
        );
        assert!(crash
            .explanation
            .as_deref()
            .unwrap()
            .contains("\"Fira Sans Light\""));
    }

    #[test]
    fn the_crash_note_the_supervisor_writes_is_recognized() {
        #[cfg(unix)]
        let status = {
            use std::os::unix::process::ExitStatusExt;
            std::process::ExitStatus::from_raw(libc::SIGSEGV)
        };
        #[cfg(windows)]
        let status = {
            use std::os::windows::process::ExitStatusExt;
            std::process::ExitStatus::from_raw(0xC000_0005)
        };
        let note = crate::engine_spec::compiler_crash_note(&status).unwrap();
        let log = format!(
            "(main.tex (fontspec.sty))warning: main.tex:5: Requested font \"Fira Sans Light\" at 10pt\n{note}"
        );
        let errors = parse_tex_log_errors(&log);
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(errors[0].code.as_deref(), Some("tex.compiler_crashed_font"));
        assert_eq!(errors[0].line, Some(5));
    }

    #[test]
    fn font_names_lose_xetex_style_and_feature_suffixes() {
        let crash = |request: &str| {
            let log = format!(
                "warning: a.tex:1: Requested font \"{request}\" at 10pt\nerror: the compiler crashed (SIGSEGV) before it finished, so this log ends early\n"
            );
            parse_tex_log_errors(&log)[0].params.get("font").cloned()
        };
        assert_eq!(crash("Helvetica/B/AAT").as_deref(), Some("Helvetica"));
        assert_eq!(
            crash("Source Sans Pro Light:mapping=tex-text;").as_deref(),
            Some("Source Sans Pro Light")
        );
        assert_eq!(
            crash("[fonts/Cochineal-Roman.otf:0]/OT").as_deref(),
            Some("Cochineal-Roman.otf")
        );
        assert_eq!(
            crash("[C:\\Fonts\\My Font.ttf]").as_deref(),
            Some("My Font.ttf")
        );
    }

    #[test]
    fn a_crash_after_other_output_does_not_blame_a_font() {
        let log = FONT_CRASH.replace(
            "\nerror: the compiler",
            "warning: main.tex:9: Overfull \\hbox in paragraph\n\nerror: the compiler",
        );
        let errors = parse_tex_log_errors(&log);
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(errors[0].code.as_deref(), Some("tex.compiler_crashed"));
        assert!(errors[0].params.is_empty());
        assert_eq!(errors[0].line, None);
        assert_eq!(
            errors[0].message,
            "the compiler crashed (SIGSEGV) before it finished, so this log ends early"
        );
        assert!(errors[0]
            .explanation
            .as_deref()
            .unwrap()
            .contains("crashed before it finished"));
    }

    #[test]
    fn a_crash_inside_appended_engine_output_is_still_reported() {
        let log =
            format!("This is the file log\n{ENGINE_OUTPUT_MARKER}\n{FONT_CRASH}\n[Oleafly] note\n");
        let errors = parse_tex_log_errors(&log);
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(errors[0].code.as_deref(), Some("tex.compiler_crashed_font"));
    }

    #[test]
    fn a_log_without_a_crash_note_has_no_crash_error() {
        let log = FONT_CRASH.replace("error: the compiler crashed", "the compiler crashed");
        assert!(parse_tex_log_errors(&log).is_empty());
        assert!(parse_tex_log_errors("Requested font \"X\" at 10pt\n").is_empty());
    }

    const TECTONIC_LOST_HAN: &str = "**\n(main.tex\nMissing character: There is no 大 (U+5927) in font [lmroman12-bold]:mapping=tex-\ntext;!\nMissing character: There is no 綱 (U+7DB1) in font [lmroman12-bold]:mapping=tex-\ntext;!\n";

    fn lost(glyphs: &[(&str, &str)]) -> String {
        glyphs
            .iter()
            .map(|(glyph, code)| {
                format!("Missing character: There is no {glyph} (U+{code}) in font [lmroman12-regular]:mapping=tex-\ntext;!\n")
            })
            .collect()
    }

    #[test]
    fn lost_han_text_gets_one_warning_with_traditional_and_simplified_setups() {
        let errors = parse_tex_log_errors(TECTONIC_LOST_HAN);
        assert_eq!(errors.len(), 1, "{errors:?}");
        let warning = &errors[0];
        assert_eq!(warning.kind, "warning");
        assert_eq!(warning.message, "2 characters are missing from the PDF");
        assert_eq!(warning.code.as_deref(), Some("tex.missing_characters_cjk"));
        assert_eq!(warning.params["sample"], "大 綱");
        assert_eq!(warning.hints.len(), 2);
        assert!(warning.hints[0].contains("bsmi00lp.ttf"));
        assert!(warning.hints[1].contains("gbsn00lp.ttf"));
        assert!(warning.explanation.as_deref().unwrap().contains("大 綱"));
    }

    #[test]
    fn the_cjk_package_on_xetex_names_pdflatex_as_the_way_out() {
        let log = format!("Package: CJKutf8 2021/10/16 4.8.5\n{TECTONIC_LOST_HAN}");
        let warning = parse_tex_log_errors(&log).remove(0);
        assert_eq!(
            warning.code.as_deref(),
            Some("tex.missing_characters_cjk_package")
        );
        assert!(warning.explanation.as_deref().unwrap().contains("pdfLaTeX"));
        assert_eq!(warning.hints.len(), 2);
        let log = format!("Package: CJK 2021/10/16 4.8.5\n{TECTONIC_LOST_HAN}");
        assert_eq!(
            parse_tex_log_errors(&log)[0].code.as_deref(),
            Some("tex.missing_characters_cjk_package")
        );
    }

    #[test]
    fn each_script_gets_a_setup_that_keeps_its_text() {
        let japanese = parse_tex_log_errors(&lost(&[("漢", "6F22"), ("か", "304B")]));
        assert_eq!(japanese[0].hints.len(), 1);
        assert!(japanese[0].hints[0].contains("ipaexm.ttf"));
        let korean = parse_tex_log_errors(&lost(&[("한", "D55C")]));
        assert_eq!(korean[0].message, "1 character is missing from the PDF");
        assert_eq!(korean[0].hints.len(), 1);
        assert!(korean[0].hints[0].contains("[space]{xeCJK}"));
        assert!(korean[0].hints[0].contains("UnBatang.ttf"));
        let mixed = parse_tex_log_errors(&lost(&[("中", "4E2D"), ("한", "D55C")]));
        assert_eq!(mixed[0].hints.len(), 3);
    }

    #[test]
    fn characters_outside_cjk_have_no_setup_to_offer() {
        let errors = parse_tex_log_errors(&lost(&[("😀", "1F600")]));
        assert_eq!(errors[0].code.as_deref(), Some("tex.missing_characters"));
        assert!(errors[0].hints.is_empty());
        assert_eq!(errors[0].params["sample"], "😀");
    }

    #[test]
    fn the_xecjk_setups_are_only_offered_on_xetex() {
        let pdftex = format!(
            "This is pdfTeX, Version 3.141592653-2.6-1.40.29\nPackage: CJKutf8 2021/10/16 4.8.5\n{}",
            lost(&[("大", "5927")])
        );
        let errors = parse_tex_log_errors(&pdftex);
        assert_eq!(errors[0].code.as_deref(), Some("tex.missing_characters"));
        assert!(errors[0].hints.is_empty());
        let xetex = format!(
            "This is XeTeX, Version 3.141592653-2.6-0.999995\n{}",
            lost(&[("大", "5927")])
        );
        assert_eq!(
            parse_tex_log_errors(&xetex)[0].code.as_deref(),
            Some("tex.missing_characters_cjk")
        );
    }

    #[test]
    fn stray_tikz_text_in_nullfont_is_not_lost_text() {
        let log = "Missing character: There is no x in font nullfont!\n";
        assert!(parse_tex_log_errors(log).is_empty());
    }

    #[test]
    fn engine_output_does_not_count_the_same_characters_twice() {
        let log = format!(
            "{TECTONIC_LOST_HAN}{ENGINE_OUTPUT_MARKER}\nwarning: main.tex:6: Missing character: There is no 大 (U+5927) in font x!\n"
        );
        assert_eq!(
            parse_tex_log_errors(&log)[0].message,
            "2 characters are missing from the PDF"
        );
    }

    #[test]
    fn eight_bit_glyph_names_stay_readable_in_the_sample() {
        let log = "Missing character: There is no ^^e5 in font ecrm1000!\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors[0].params["sample"], "^^e5");
        assert_eq!(errors[0].code.as_deref(), Some("tex.missing_characters"));
    }

    #[test]
    fn real_tectonic_logs_give_one_lost_text_warning() {
        let codes = |log: &str| -> Vec<String> {
            parse_tex_log_errors(log)
                .into_iter()
                .filter(|error| error.kind == "warning")
                .filter_map(|error| error.code)
                .collect()
        };
        assert_eq!(
            codes(include_str!(
                "../tests/fixtures/compile-log/tectonic-missing-characters.log"
            )),
            ["tex.missing_characters_cjk_package"]
        );
        assert_eq!(
            codes(include_str!(
                "../tests/fixtures/compile-log/tectonic-t1-font-missing-characters.log"
            )),
            [
                "tex.missing_characters_cjk",
                "tex.t1_fontenc_unicode_engine"
            ]
        );
    }

    #[test]
    fn a_show_report_is_an_unplaced_warning_and_a_real_error_after_it_still_counts() {
        let cards: Vec<_> = parse_tectonic_log_errors(include_str!(
            "../tests/fixtures/compile-log/tectonic-show-reports.log"
        ))
        .into_iter()
        .map(|error| {
            (
                error.kind,
                error.code,
                error.file,
                error.line,
                error.message,
            )
        })
        .collect();
        let report = (
            "warning".to_owned(),
            Some(SHOW_REPORT_CODE.to_owned()),
            None,
            None,
            "OK.".to_owned(),
        );
        assert_eq!(cards[..5], vec![report; 5]);
        assert_eq!(
            cards[5],
            (
                "error".to_owned(),
                Some("tex.explain.undefined_control_sequence".to_owned()),
                Some("main.tex".to_owned()),
                Some(20),
                "Undefined control sequence.".to_owned()
            )
        );
        assert_eq!(cards.len(), 6);
    }

    #[test]
    fn the_terminal_form_of_a_show_report_is_a_warning_too() {
        let errors =
            parse_tex_log_errors("(./main.tex\n! OK (see the transcript file).\nl.4 \\showlists\n");
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].kind, "warning");
        assert_eq!(errors[0].code.as_deref(), Some(SHOW_REPORT_CODE));
        assert_eq!(errors[0].message, "OK (see the transcript file).");
        let catalog = english_catalog();
        assert_eq!(
            catalog["tex"]["show_report"].as_str(),
            errors[0].explanation.as_deref()
        );
    }

    #[test]
    fn verb_in_an_argument_says_why_it_failed() {
        let log = "(./main.tex\n! LaTeX Error: \\verb illegal in argument.\n\nl.8 \\end\n          {boxednote}\n)\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(errors[0].code.as_deref(), Some(VERB_IN_ARGUMENT_CODE));
        assert!(errors[0]
            .explanation
            .as_deref()
            .unwrap()
            .contains("+b argument"));
    }

    #[test]
    fn a_tikz_key_from_an_unloaded_library_names_the_library() {
        let explained = |log: &str| {
            let error = parse_tex_log_errors(log).remove(0);
            (
                error.code,
                error.params.get("key").cloned(),
                error.params.get("library").cloned(),
            )
        };
        let library = |key: &str, library: &str| {
            (
                Some("tex.explain.tikz_library".to_owned()),
                Some(key.to_owned()),
                Some(library.to_owned()),
            )
        };
        assert_eq!(
            explained("! Package pgfkeys Error: I do not know the key '/tikz/fit', to which you passed\n'(vane) (hut)', and I am going to ignore it. Perhaps you misspelled it.\n"),
            library("fit", "fit")
        );
        assert_eq!(
            explained("! Package pgfkeys Error: I do not know the key '/tikz/edge from parent fork dow\nn' and I am going to ignore it. Perhaps you misspelled it.\n"),
            library("edge from parent fork down", "trees")
        );
        assert_eq!(
            explained("! Package PGF Math Error: Unknown function `of' (in 'of a').\n"),
            library("=of", "positioning")
        );
        assert_eq!(
            explained("! Package PGF Math Error: Unknown operator `o' or `of' (in '1cm of a').\n"),
            library("=of", "positioning")
        );
        assert_eq!(
            explained("! Package pgfkeys Error: I do not know the key '/tikz/\"it's here\"' and I am goi\nng to ignore it. Perhaps you misspelled it.\n"),
            library("\"...\"", "quotes")
        );
        let unknown = parse_tex_log_errors("! Package pgfkeys Error: I do not know the key '/tikz/colr', to which you passed\n'red', and I am going to ignore it. Perhaps you misspelled it.\n").remove(0);
        assert_eq!(unknown.code.as_deref(), Some("tex.explain.package_error"));
        assert!(unknown.params.is_empty());
    }

    #[test]
    fn missing_font_metrics_explain_themselves_even_when_the_log_wraps_the_line() {
        let log = "! Font C70/mj/m/n/10/31=uwmj31 at 10.0pt not loadable: Metric (TFM) file not fo\nund.\n<to be read again>\nl.6 x\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(
            errors[0].code.as_deref(),
            Some("tex.explain.font_metrics_missing")
        );
        assert_eq!(errors[0].line, Some(6));
        assert_eq!(
            errors[0].params.get("font").map(String::as_str),
            Some("uwmj31")
        );
        assert!(errors[0]
            .explanation
            .as_deref()
            .unwrap()
            .contains("font files for uwmj31"));

        let wrapped = "! Font \\TU/SourceSerifPro-Regular.otf(0)/m/n/10=[SourceSerifPro-Regular.otf]/OT\n at 10.0pt not loadable: Metric (TFM) file or installed font not found.\n";
        assert_eq!(
            parse_tex_log_errors(wrapped)[0]
                .params
                .get("font")
                .map(String::as_str),
            Some("SourceSerifPro-Regular.otf")
        );
    }

    #[test]
    fn the_nullfont_follow_up_never_names_a_font() {
        let log = "! Font OT1/pbk/m/n/10=pbkl7t at 10.0pt not loadable: Metric (TFM) file not found.\n<to be read again>\n                   relax\nl.3 x\n! Font \\OT1/pbk/l/n/10=nullfont not loadable: Metric (TFM) file not found.\n<to be read again>\n                   \\relax\nl.3 x\n";
        let errors = parse_tex_log_errors(log);
        assert_eq!(
            errors[0].params.get("font").map(String::as_str),
            Some("pbkl7t")
        );
        assert_eq!(errors[1].params.get("font"), None);
        assert_ne!(
            errors[1].code.as_deref(),
            Some("tex.explain.font_metrics_missing")
        );
    }

    #[test]
    fn a_family_name_loses_its_renderer_suffix() {
        for spec in [
            "IPAexMincho/OT",
            "\"IPAexMincho/OT:script=latn;language=dflt;\"",
        ] {
            let log = format!("! Font TU/IPAexMincho(0)/m/n/10={spec} at 10.0pt not loadable: Metric (TFM) file or installed font not found.\n");
            assert_eq!(
                parse_tex_log_errors(&log)[0]
                    .params
                    .get("font")
                    .map(String::as_str),
                Some("IPAexMincho")
            );
        }
    }

    #[test]
    fn other_font_errors_keep_their_usual_message() {
        let errors = parse_tex_log_errors("! Font x=cmr10 not loaded: Not enough room left.\n");
        assert_eq!(errors[0].code, None);
        assert!(errors[0].params.is_empty());
    }

    #[test]
    fn pandoc_diagnostics_keep_fontconfig_noise_as_warnings() {
        let diagnostics = parse_pandoc_diagnostics(
            "Fontconfig error: Cannot load default config file: No such file: (null)\npandoc: could not convert\n",
        );
        assert_eq!(diagnostics.len(), 2);
        assert_eq!(diagnostics[0].kind, "warning");
        assert_eq!(diagnostics[1].kind, "error");
    }

    fn lost_in(font: &str, characters: &str) -> String {
        characters
            .chars()
            .map(|character| {
                format!(
                    "Missing character: There is no {character} (U+{:04X}) in font {font}!\n",
                    character as u32
                )
            })
            .collect()
    }

    #[test]
    fn characters_the_default_font_lacks_get_a_font_that_has_them() {
        let regular = "[lmroman10-regular]:mapping=tex-text;";
        let log = format!(
            "(main.tex\n{}{})\n",
            lost_in(regular, "\u{2d0}\u{26a}"),
            lost_in("[lmroman12-bold]:mapping=tex-text;", "\u{251}")
        );
        let errors = parse_tex_log_errors(&log);
        assert_eq!(errors.len(), 1);
        let card = &errors[0];
        assert_eq!(card.code.as_deref(), Some("tex.missing_characters_font"));
        assert_eq!(card.kind, "warning");
        assert_eq!(card.hints, [NEW_COMPUTER_MODERN_SETUP]);
        let english = english_catalog()["tex"]["missing_characters_font"]
            .as_str()
            .unwrap()
            .replace("{{sample}}", &card.params["sample"]);
        assert_eq!(card.explanation.as_deref(), Some(english.as_str()));

        let lualatex = format!(
            "This is LuaHBTeX, Version 1.21.0 (TeX Live 2025)\n{}",
            lost_in("[lmroman10-regular]:+tlig;", "\u{2d0}")
        );
        assert_eq!(
            parse_tex_log_errors(&lualatex)[0].code.as_deref(),
            Some("tex.missing_characters_font")
        );
    }

    #[test]
    fn the_other_font_is_only_offered_when_it_has_every_missing_character() {
        let regular = "[lmroman10-regular]:mapping=tex-text;";
        for log in [
            lost_in("[lmroman10-italic]:mapping=tex-text;", "\u{2d0}"),
            lost_in("[lmromanslant10-regular]:mapping=tex-text;", "\u{2d0}"),
            format!(
                "{}{}",
                lost_in(regular, "\u{2d0}"),
                lost_in(regular, "\u{a7ae}")
            ),
            lost_in("[texgyretermes-regular]:mapping=tex-text;", "\u{2d0}"),
            lost_in("cmmi10", "\u{26a}"),
        ] {
            let errors = parse_tex_log_errors(&log);
            assert_eq!(
                errors[0].code.as_deref(),
                Some("tex.missing_characters"),
                "{log}"
            );
            assert!(errors[0].hints.is_empty(), "{log}");
        }
        let with_other_fonts = format!(
            "{}{}{}",
            lost_in("[lmmono10-regular]:", "\u{2192}"),
            lost_in("cmmi10", "\u{26a}"),
            lost_in(regular, "\u{2d0}")
        );
        let card = &parse_tex_log_errors(&with_other_fonts)[0];
        assert_eq!(card.code.as_deref(), Some("tex.missing_characters_font"));
        assert_eq!(card.params["sample"], "\u{2d0}");
        let chinese = lost_in(regular, "\u{4e2d}");
        assert_eq!(
            parse_tex_log_errors(&chinese)[0].code.as_deref(),
            Some("tex.missing_characters_cjk")
        );
    }

    #[test]
    fn a_float_card_carries_the_line_latex_names() {
        let large = parse_tex_log_errors(
            "(./main.tex\nLaTeX Warning: Float too large for page by 134.0583pt on input line 13.\n)\n",
        );
        assert_eq!(large[0].line, Some(13));
        let moved = parse_tex_log_errors(
            "(./main.tex\nLaTeX Warning: `h' float specifier changed to `ht'.\n)\n",
        );
        assert_eq!(moved[0].line, None);
    }

    #[test]
    fn a_file_that_is_not_found_takes_its_line_from_the_stop_it_causes() {
        let log = concat!(
            "(./main.tex\n",
            "! LaTeX Error: File `nofile.tex' not found.\n",
            "\n",
            "Type X to quit or <RETURN> to proceed,\n",
            "or enter new name. (Default extension: tex)\n",
            "\n",
            "Enter file name: \n",
            "! Emergency stop.\n",
            "<read *> \n",
            "         \n",
            "l.5 \\input{nofile}\n",
            "                  ^^M\n",
        );
        let errors = parse_tex_log_errors(log);
        assert_eq!(
            errors[0].message,
            "LaTeX Error: File `nofile.tex' not found."
        );
        assert_eq!(
            (errors[0].file.as_deref(), errors[0].line),
            (Some("main.tex"), Some(5))
        );
        assert_eq!(errors[1].line, Some(5));
        assert!(
            errors[0].log_excerpt.as_deref().is_some_and(
                |excerpt| excerpt.ends_with("l.5 \\input{nofile}\n                  ^^M")
            )
        );
    }

    const UNDEFINED_HELP: &str = concat!(
        "The control sequence at the end of the top line\n",
        "of your error message was never \\def'ed. If you have\n",
        "misspelled it (e.g., `\\hobx'), type `I' and the correct\n",
        "spelling (e.g., `I\\hbox'). Otherwise just continue,\n",
        "and I'll forget about whatever was undefined.\n",
        "\n",
    );

    fn excerpts(errors: &[CompileError]) -> Vec<&str> {
        errors
            .iter()
            .map(|error| error.log_excerpt.as_deref().unwrap_or_default())
            .collect()
    }

    #[test]
    fn each_error_quotes_its_own_lines_of_the_log() {
        let reads = [
            (
                "l.15 ...anemometer on the church tower logged \\qty",
                "                                                  {23.6}{\\metre\\per\\second} ...",
            ),
            (
                "l.15 ... the church tower logged \\qty{23.6}{\\metre",
                "                                                  \\per\\second} from the sout...",
            ),
            (
                "l.15 ... church tower logged \\qty{23.6}{\\metre\\per",
                "                                                  \\second} from the south-west.",
            ),
            (
                "l.15 ... tower logged \\qty{23.6}{\\metre\\per\\second",
                "                                                  } from the south-west.",
            ),
            (
                "l.17 The wind vane was \\textti",
                "                              {reset} the next morning, after the gale had t...",
            ),
        ];
        let log: String = reads
            .iter()
            .map(|(read, rest)| {
                format!("! Undefined control sequence.\n{read}\n{rest}\n{UNDEFINED_HELP}")
            })
            .collect();
        let errors = parse_tex_log_errors(&format!("(./main.tex\n{log})\n"));
        let quoted: Vec<_> = excerpts(&errors)
            .into_iter()
            .map(|excerpt| excerpt.lines().nth(1).unwrap_or_default())
            .collect();
        let expected: Vec<_> = reads.iter().map(|(read, _)| *read).collect();
        assert_eq!(quoted, expected);
        assert!(excerpts(&errors)
            .into_iter()
            .all(|excerpt| excerpt.ends_with("and I'll forget about whatever was undefined.")));
    }

    #[test]
    fn the_same_message_at_two_lines_keeps_two_excerpts() {
        let missing = "! Missing character: There is no \u{3bb} (U+03BB) in font [lmmono8-regular]:.\n\\leavevmode ->\\unhbox \n                      \\voidb@x \n";
        let log = format!(
            "(./main.tex\n{missing}l.63 \\end{{verbatim}}\n                   \n\n\nOverfull \\hbox (9.22261pt too wide) in paragraph at lines 63--63\n[1\n\n]\n\n{missing}l.101 \\end{{verbatim}}\n                    \n\n\nOverfull \\hbox (9.22261pt too wide) in paragraph at lines 101--101\n[]\\TU/lmtt/m/n/8 ! Missing character: There is no \u{3bb} (U+03BB) in font [lmroman10\n-regular]:mapping[] \n []\n\n{missing}l.101 \\end{{verbatim}}\n                    \n\n)\n"
        );
        let errors = parse_tex_log_errors(&log);
        let quoted = excerpts(&errors);
        assert_eq!(quoted.len(), 3, "{errors:?}");
        assert!(quoted[0].ends_with("l.63 \\end{verbatim}") && !quoted[0].contains("l.101"));
        assert!(
            quoted[1..]
                .iter()
                .all(|excerpt| excerpt.ends_with("l.101 \\end{verbatim}")
                    && !excerpt.contains("l.63"))
        );
    }

    #[test]
    fn an_excerpt_stops_at_a_blank_line_the_next_error_or_twelve_lines() {
        let errors = parse_tex_log_errors(
            "(./main.tex\n! Undefined control sequence.\nl.12 \\foo\n{bar}\n\nAfterwards.\n! Missing $ inserted.\nl.20 x^2\n! Emergency stop.\n",
        );
        assert_eq!(
            excerpts(&errors),
            [
                "! Undefined control sequence.\nl.12 \\foo\n{bar}",
                "! Missing $ inserted.\nl.20 x^2",
                "! Emergency stop.",
            ]
        );
        let long = format!(
            "! Undefined control sequence.\n{}",
            "<argument> \\bad\n".repeat(20)
        );
        let long = parse_tex_log_errors(&long);
        assert_eq!(
            long[0]
                .log_excerpt
                .as_deref()
                .map(|text| text.lines().count()),
            Some(12)
        );
        let float = "(./main.tex\nLaTeX Warning: `h' float specifier changed to `ht'.\n)\n";
        let quiet: Vec<_> = [float, TECTONIC_LOST_HAN]
            .into_iter()
            .flat_map(parse_tex_log_errors)
            .collect();
        assert!(!quiet.is_empty());
        assert!(
            quiet.iter().all(|card| card.log_excerpt.is_none()),
            "{quiet:?}"
        );
    }

    #[test]
    fn an_excerpt_reads_on_to_the_line_tex_names_but_not_into_engine_output() {
        let unicode = parse_tex_log_errors(concat!(
            "(./main.tex\n",
            "! LaTeX Error: Unicode character \u{200b} (U+200B)\n",
            "               not set up for use with LaTeX.\n",
            "\n",
            "See the LaTeX manual or LaTeX Companion for explanation.\n",
            "Type  H <return>  for immediate help.\n",
            " ...                                              \n",
            "                                                  \n",
            "l.21 ...ecords the wind every ten minutes.\\foot\u{200b}\n",
            "                                                  note{The logger stores the...\n",
            "You may provide a definition with\n",
            "\\DeclareUnicodeCharacter \n",
            "\n",
            ")\n",
        ));
        let excerpt = unicode[0].log_excerpt.as_deref().unwrap_or_default();
        assert!(excerpt.contains("\nl.21 ...ecords the wind every ten minutes.\\foot\u{200b}\n"));
        assert!(excerpt.ends_with("note{The logger stores the..."));
        let cut = parse_tex_log_errors(&format!(
            "(./main.tex\n! Undefined control sequence.\n<argument> \\bad\n{ENGINE_OUTPUT_MARKER}\nl.3 \\section{{\\bad}}\n"
        ));
        assert_eq!(
            excerpts(&cut),
            ["! Undefined control sequence.\n<argument> \\bad"]
        );
    }

    #[test]
    fn an_error_followed_by_another_error_does_not_borrow_its_line() {
        let errors = parse_tex_log_errors(
            "! LaTeX Error: Something without a line.\n\n! Undefined control sequence.\nl.9 \\bad\n",
        );
        assert_eq!(errors[0].line, None);
        assert_eq!(errors[1].line, Some(9));
    }

    fn left_open(
        file: &str,
        line: u32,
        ended_by: &str,
    ) -> (Vec<CompileError>, Vec<crate::LogDiagnostic>) {
        let message = format!("\\begin{{itemize}} on input line 5 ended by \\end{{{ended_by}}}.");
        let error = CompileError {
            line: Some(line),
            file: Some(file.to_owned()),
            message: format!("LaTeX Error: {message}"),
            kind: "error".to_owned(),
            ..Default::default()
        };
        let row = crate::LogDiagnostic {
            severity: crate::LogSeverity::Error,
            message,
            file: Some(format!("./{file}")),
            line: Some(line),
            category: crate::LogCategory::Error,
            error_context: None,
        };
        (vec![error], vec![row])
    }

    fn project_with(file: &str, fifth_line: &str) -> tempfile::TempDir {
        let project = tempfile::tempdir().unwrap();
        let path = project.path().join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("one\ntwo\nthree\nfour\n{fifth_line}\nsix\n")).unwrap();
        project
    }

    #[test]
    fn an_environment_left_open_points_at_the_line_that_opened_it() {
        let project = project_with("chapters/one.tex", "Intro. \\begin{itemize}");
        let (mut errors, mut rows) = left_open("chapters/one.tex", 10, "document");
        point_at_unclosed_environments(project.path(), &mut errors, &mut rows);
        assert_eq!((errors[0].line, rows[0].line), (Some(5), Some(5)));
    }

    #[test]
    fn the_reported_line_stays_when_the_named_line_cannot_be_confirmed() {
        let other_file = project_with("main.tex", "\\input{chapters/one}");
        let (mut errors, mut rows) = left_open("main.tex", 10, "document");
        point_at_unclosed_environments(other_file.path(), &mut errors, &mut rows);
        assert_eq!((errors[0].line, rows[0].line), (Some(10), Some(10)));

        let mismatched = project_with("main.tex", "\\begin{itemize}");
        let (mut errors, mut rows) = left_open("main.tex", 7, "enumerate");
        point_at_unclosed_environments(mismatched.path(), &mut errors, &mut rows);
        assert_eq!((errors[0].line, rows[0].line), (Some(7), Some(7)));

        let (mut errors, mut rows) = left_open("../main.tex", 10, "document");
        point_at_unclosed_environments(&mismatched.path().join("sub"), &mut errors, &mut rows);
        assert_eq!((errors[0].line, rows[0].line), (Some(10), Some(10)));
    }
}
