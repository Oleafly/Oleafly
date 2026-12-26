use std::path::{Path, PathBuf};

use oleafly_core::engine_spec::{
    MarkdownKind, MarkdownLayout, CITATION_MARKS_FILTER_NAME, DEFAULT_FONTS_FILTER,
    DEFAULT_FONTS_FILTER_NAME, DOCUMENT_KIND_FILTER_NAME, MARKDOWN_MARKS_FILTER_NAME,
    MERMAID_FIGURES_FILTER_NAME,
};
use oleafly_core::PandocResourcePath;

pub struct ImportPlan {
    pub source_name: &'static str,
    pub args: Vec<String>,
    pub main_doc: &'static str,
    pub engine: &'static str,
}

pub struct AdHocPlan {
    pub source_name: &'static str,
    pub output_name: &'static str,
    pub args: Vec<String>,
    pub binary_output: bool,
    pub media_type: &'static str,
    pub references_filter: bool,
    pub local_bibliography: bool,
    pub ocr_filter: bool,
}

impl AdHocPlan {
    pub fn add_bibliographies(&mut self, names: &[String]) {
        add_bibliography_args(&mut self.args, names);
    }
}

pub const NO_BIBLIOGRAPHY: &str = "--metadata=bibliography=false";

/// The filter that turns HTML tables and LaTeX blocks in OCR Markdown into
/// pandoc elements. Staged in the conversion folder and passed by bare file
/// name, so a temporary folder outside the ANSI code page (a Windows profile
/// such as `C:\Users\Zoë Müller`) never reaches pandoc's argv.
pub const OCR_FILTER_NAME: &str = "oleafly-ocr.lua";
const OCR_FILTER: &str = include_str!("../../../src-tauri/resources/pandoc/oleafly-ocr.lua");
/// Markdown as OCR models write it: HTML blocks stay whole (the filter reads
/// them as HTML) and `\(x\)` / `\[x\]` count as math.
const OCR_READER: &str = "--from=markdown-markdown_in_html_blocks+tex_math_single_backslash";
const OCR_FRAGMENT_METADATA: &str = "--metadata=oleafly-fragment=true";
const NOTE_FRAGMENT_READER: &str = "--from=markdown";

pub fn stage_ocr_filter(dir: &Path) -> Result<(), String> {
    std::fs::write(dir.join(OCR_FILTER_NAME), OCR_FILTER)
        .map_err(|error| format!("Could not prepare the OCR filter: {error}"))
}

fn ocr_args(source: &str, writer: &str, output_name: &str, source_name: &str) -> Vec<String> {
    let reader = if source == "markdown-fragment" {
        NOTE_FRAGMENT_READER
    } else {
        OCR_READER
    };
    let mut args = vec![reader.to_string(), format!("--to={writer}")];
    if source == "ocr-markdown" && matches!(writer, "latex" | "typst") {
        args.push("--standalone".into());
    }
    if matches!(source, "ocr-fragment" | "markdown-fragment") {
        args.push(OCR_FRAGMENT_METADATA.into());
    }
    args.extend([
        "--wrap=preserve".to_string(),
        "--sandbox".to_string(),
        format!("--lua-filter={OCR_FILTER_NAME}"),
        "-o".to_string(),
        output_name.to_string(),
        "--".to_string(),
        source_name.to_string(),
    ]);
    args
}

fn add_bibliography_args(args: &mut Vec<String>, names: &[String]) {
    let separator = args
        .iter()
        .position(|argument| argument == "--")
        .unwrap_or(args.len());
    let extra: Vec<String> = if names.is_empty() {
        vec![NO_BIBLIOGRAPHY.into()]
    } else {
        names
            .iter()
            .map(|name| format!("--bibliography={name}"))
            .collect()
    };
    args.splice(separator..separator, extra);
}

/// LaTeX output from Markdown or Typst keeps citations as natbib commands
/// (`\citep`, `\citet`) and writes `\bibliography`. Without this pandoc
/// prints `[@key]` as literal text.
fn writes_natbib(reader: &str, writer: &str) -> bool {
    writer == "latex" && matches!(reader, "markdown" | "typst")
}

fn writes_source_bibliography(reader: &str, writer: &str) -> bool {
    matches!(reader, "markdown" | "typst") && matches!(writer, "latex" | "typst")
}

pub fn drop_false_bibliography(markdown: &str) -> String {
    let mut lines = markdown.split_inclusive('\n');
    let Some(opening) = lines.next().filter(|line| line.trim_end() == "---") else {
        return markdown.to_string();
    };
    let mut kept = Vec::new();
    let mut closing = None;
    for line in lines.by_ref() {
        if matches!(line.trim_end(), "---" | "...") {
            closing = Some(line);
            break;
        }
        if line.trim_end() != "bibliography: false" {
            kept.push(line);
        }
    }
    let Some(closing) = closing else {
        return markdown.to_string();
    };
    let body: String = lines.collect();
    if kept.is_empty() {
        return body.trim_start_matches(['\r', '\n']).to_string();
    }
    format!("{opening}{}{closing}{body}", kept.concat())
}

pub fn ad_hoc_plan(source: &str, target: &str) -> Option<AdHocPlan> {
    let (reader, source_name) = match source {
        "latex" | "equation" => ("latex", "source.tex"),
        "markdown" | "markdown-note" => ("markdown", "source.md"),
        "typst" => ("typst", "source.typ"),
        "html" => ("html", "source.html"),
        "docx" => ("docx", "source.docx"),
        "ocr-markdown" | "ocr-fragment" | "markdown-fragment" => ("markdown", "source.md"),
        _ => return None,
    };
    let (writer, output_name, binary_output, media_type) = match target {
        "latex" => ("latex", "converted.tex", false, "application/x-tex"),
        "markdown" => ("markdown", "converted.md", false, "text/markdown"),
        "typst" => ("typst", "converted.typ", false, "text/x-typst"),
        "html" => ("html5", "converted.html", false, "text/html"),
        "docx" => (
            "docx",
            "converted.docx",
            true,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
        _ => return None,
    };
    if matches!(
        source,
        "ocr-markdown" | "ocr-fragment" | "markdown-fragment"
    ) {
        if !matches!(target, "latex" | "typst" | "markdown") {
            return None;
        }
        return Some(AdHocPlan {
            source_name,
            output_name,
            args: ocr_args(source, writer, output_name, source_name),
            binary_output,
            media_type,
            references_filter: false,
            local_bibliography: false,
            ocr_filter: true,
        });
    }
    if reader == writer {
        return None;
    }
    let supported = matches!(
        (source, target),
        ("latex", "html")
            | ("latex", "markdown")
            | ("latex", "typst")
            | ("latex", "docx")
            | ("markdown", "latex")
            | ("markdown", "typst")
            | ("markdown-note", "latex" | "typst" | "docx" | "html")
            | ("typst", "latex")
            | ("typst", "docx")
            | ("typst", "html")
            | ("typst", "markdown")
            | ("html", "latex")
            | ("html", "typst")
            | ("docx", "latex")
            | ("docx", "typst")
            | ("equation", "typst")
    );
    if !supported {
        return None;
    }

    let mut args = vec![format!("--from={reader}"), format!("--to={writer}")];
    if source != "equation" {
        args.push("--standalone".into());
    }
    if source == "latex" && target == "typst" {
        args.push("--number-sections".into());
    }
    if source != "html" {
        args.push("--sandbox".into());
    }
    if target == "html" {
        args.push("--mathml".into());
    }
    if source == "docx" || source == "html" {
        args.push("--extract-media=assets".into());
    }
    if writes_natbib(reader, writer) {
        args.push("--natbib".into());
    }
    // LaTeX into Word or HTML: citations and \ref numbers become text.
    let references_filter = source == "latex" && matches!(target, "docx" | "html");
    if references_filter {
        args.extend([
            format!("--lua-filter={}", crate::pandoc_citations::FILTER_NAME),
            "--citeproc".into(),
        ]);
    }
    args.extend([
        "-o".into(),
        output_name.into(),
        "--".into(),
        source_name.into(),
    ]);
    Some(AdHocPlan {
        source_name,
        output_name,
        args,
        binary_output,
        media_type,
        references_filter,
        local_bibliography: writes_source_bibliography(reader, writer),
        ocr_filter: false,
    })
}

pub const MAX_REPORT_LINES: usize = 200;
const MAX_REPORT_LINE_CHARS: usize = 240;

fn report_line(text: &str) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(MAX_REPORT_LINE_CHARS).collect()
}

fn skipped_location(text: &str) -> Option<(&str, &str)> {
    let (head, location) = text.rsplit_once(" at ")?;
    let (_, position) = location.split_once(" line ")?;
    let (line, column) = position.split_once(" column ")?;
    let numeric =
        |value: &str| !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit());
    (numeric(line) && numeric(column.trim_end())).then_some((head, position.trim_end()))
}

fn skipped_report(head: &str, position: Option<&str>) -> String {
    match position {
        Some(position) => report_line(&format!("Skipped {head} at line {position}")),
        None => report_line(&format!("Skipped {head}")),
    }
}

fn push_report_entry(entry: String, entries: &mut Vec<String>) {
    if !entry.is_empty() && !entries.contains(&entry) && entries.len() < MAX_REPORT_LINES {
        entries.push(entry);
    }
}

pub fn pandoc_report(log: &str) -> Vec<String> {
    let mut entries: Vec<String> = Vec::new();
    let mut warning: Option<String> = None;
    let mut warning_closed = false;
    let mut skipped: Option<String> = None;
    for line in log.lines() {
        if let Some(head) = skipped.as_ref() {
            if !line.starts_with('[') {
                if let Some((_, position)) = skipped_location(line) {
                    let head = format!("{head} ...'");
                    push_report_entry(skipped_report(&head, Some(position)), &mut entries);
                    skipped = None;
                }
                continue;
            }
            let head = format!("{head} ...'");
            push_report_entry(skipped_report(&head, None), &mut entries);
            skipped = None;
        }
        let continuation = line.starts_with(char::is_whitespace) && !line.trim().is_empty();
        if continuation {
            if let Some(current) = warning.as_mut().filter(|_| !warning_closed) {
                current.push(' ');
                current.push_str(line.trim());
                warning_closed = line.trim_end().ends_with(':');
            }
            continue;
        }
        if let Some(done) = warning.take() {
            push_report_entry(report_line(&done), &mut entries);
        }
        if let Some(rest) = line.strip_prefix("[WARNING] ") {
            warning_closed = rest.trim_end().ends_with(':');
            warning = Some(rest.trim().to_string());
        } else if let Some(rest) = line.strip_prefix("[INFO] Skipped ") {
            match skipped_location(rest.trim_end()) {
                Some((head, position)) => {
                    push_report_entry(skipped_report(head, Some(position)), &mut entries)
                }
                None => skipped = Some(rest.trim_end().to_string()),
            }
        }
    }
    if let Some(done) = warning.take() {
        push_report_entry(report_line(&done), &mut entries);
    }
    if let Some(head) = skipped.take() {
        push_report_entry(skipped_report(&format!("{head} ...'"), None), &mut entries);
    }
    entries
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TypstCheckDiagnostic {
    pub severity: &'static str,
    pub message: String,
    pub line: Option<u32>,
}

const MAX_CHECK_DIAGNOSTICS: usize = 50;

fn typst_check_location(location: &str, file: &str) -> Option<u32> {
    let span = oleafly_core::typst_log::parse_typst_location(location)?;
    oleafly_core::typst_log::typst_paths_match(&span.file, file).then_some(span.line)
}

pub fn typst_check_diagnostics(log: &str, file: &str) -> Vec<TypstCheckDiagnostic> {
    log.lines()
        .filter_map(|line| {
            let line = line.trim_end();
            [("error", "error: "), ("warning", "warning: ")]
                .into_iter()
                .find_map(|(severity, label)| {
                    let (line_number, message) = match line.strip_prefix(label) {
                        Some(message) => (None, message),
                        None => {
                            let (location, message) = line.split_once(&format!(": {label}"))?;
                            (typst_check_location(location, file), message)
                        }
                    };
                    Some(TypstCheckDiagnostic {
                        severity,
                        message: report_line(message),
                        line: line_number,
                    })
                })
        })
        .take(MAX_CHECK_DIAGNOSTICS)
        .collect()
}

fn pandoc_reader(extension: &str) -> Option<&'static str> {
    match extension {
        "docx" => Some("docx"),
        "md" | "markdown" => Some("markdown"),
        "html" | "htm" => Some("html"),
        "typ" => Some("typst"),
        _ => None,
    }
}

fn import_writer(target: &str) -> Option<(&'static str, &'static str, &'static str)> {
    match target {
        "latex" => Some(("latex", "main.tex", "xetex")),
        "markdown" => Some(("markdown", "main.md", "markdown")),
        "typst" => Some(("typst", "main.typ", "typst")),
        _ => None,
    }
}

pub fn import_plan(extension: &str, target: &str) -> Option<ImportPlan> {
    let reader = pandoc_reader(extension)?;
    let (writer, main_doc, engine) = import_writer(target)?;
    if reader == writer {
        return None;
    }
    let mut args = vec![
        format!("--from={reader}"),
        format!("--to={writer}"),
        "--standalone".into(),
    ];
    if extension == "docx" || extension == "html" || extension == "htm" {
        args.push("--extract-media=assets".into());
    }
    if writes_natbib(reader, writer) {
        args.push("--natbib".into());
    }
    if writer == "latex" {
        args.push(format!("--lua-filter={DEFAULT_FONTS_FILTER_NAME}"));
    }
    args.extend(["-o".into(), main_doc.to_string()]);
    args.extend(["--".into(), source_name_for(extension).to_string()]);
    Some(ImportPlan {
        source_name: source_name_for(extension),
        args,
        main_doc,
        engine,
    })
}

impl ImportPlan {
    pub fn add_bibliographies(&mut self, names: &[String]) {
        add_bibliography_args(&mut self.args, names);
    }
}

pub fn stage_import_filter(dir: &Path) -> Result<(), String> {
    std::fs::write(dir.join(DEFAULT_FONTS_FILTER_NAME), DEFAULT_FONTS_FILTER)
        .map_err(|error| format!("Could not prepare the font filter: {error}"))
}

fn source_name_for(extension: &str) -> &'static str {
    match extension {
        "docx" => "source.docx",
        "md" | "markdown" => "source.md",
        "html" | "htm" => "source.html",
        "typ" => "source.typ",
        _ => "source.bin",
    }
}

pub fn export_writer(format: &str) -> Option<(&'static str, &'static str)> {
    match format {
        "docx" => Some(("docx", "docx")),
        "html" => Some(("html5", "html")),
        "md" => Some(("markdown", "md")),
        "txt" => Some(("plain", "txt")),
        "pptx" => Some(("pptx", "pptx")),
        "epub" => Some(("epub", "epub")),
        "typst" => Some(("typst", "typ")),
        "tex" => Some(("latex", "tex")),
        _ => None,
    }
}

/// Whether an export format needs `--standalone` to produce a usable file.
/// Typst and LaTeX writers emit fragments without it.
pub fn export_needs_standalone(format: &str, reader: &str) -> bool {
    match format {
        "typst" | "tex" => true,
        "md" | "txt" => reader != "html",
        _ => false,
    }
}

/// Formats whose writers turn citations and cross-references into text.
/// The Markdown, Typst and LaTeX writers keep `[@key]`, `@key` and `\cite`
/// as markup, so they skip citeproc.
pub fn export_renders_citations(format: &str) -> bool {
    matches!(format, "docx" | "html" | "epub" | "pptx" | "txt")
}

pub struct ExportSource {
    pub file_name: String,
    pub resources: PandocResourcePath,
}

impl ExportSource {
    pub fn variables(&self) -> Vec<(String, String)> {
        self.resources
            .variable
            .iter()
            .map(|(name, value)| ((*name).to_string(), value.to_string_lossy().into_owned()))
            .collect()
    }
}

pub struct ExportCitations<'a> {
    pub filter: Option<&'a Path>,
    pub bibliographies: &'a [PathBuf],
}

fn export_reader(file_name: &str) -> &'static str {
    let extension = Path::new(file_name)
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    pandoc_reader(&extension).unwrap_or("latex")
}

fn shows_saved_figures(format: &str, file_name: &str) -> bool {
    export_reader(file_name) == "markdown" && matches!(format, "docx" | "html" | "epub" | "pptx")
}

pub fn export_settles_source_images(format: &str, file_name: &str) -> bool {
    export_reader(file_name) == "latex" && matches!(format, "md" | "typst")
}

pub fn export_pairs_marks(format: &str, file_name: &str) -> bool {
    export_reader(file_name) == "markdown" && matches!(format, "docx" | "pptx" | "typst" | "tex")
}

pub fn export_uses_filter(format: &str, file_name: &str) -> bool {
    export_renders_citations(format)
        || export_settles_source_images(format, file_name)
        || export_pairs_marks(format, file_name)
}

fn without_comment(line: &str) -> &str {
    let mut escaped = false;
    for (at, character) in line.char_indices() {
        match character {
            '%' if !escaped => return &line[..at],
            '\\' => escaped = !escaped,
            _ => escaped = false,
        }
    }
    line
}

fn is_beamer_source(source: &str) -> bool {
    source.lines().map(without_comment).any(|line| {
        line.split_once("\\documentclass")
            .and_then(|(_, rest)| rest.split_once('{'))
            .and_then(|(_, rest)| rest.split_once('}'))
            .is_some_and(|(class, _)| class.trim() == "beamer")
    })
}

fn has_frame_shorthand(source: &str) -> bool {
    source.lines().map(without_comment).any(|line| {
        line.match_indices("\\frame").any(|(at, command)| {
            let rest = line[at + command.len()..].trim_start();
            rest.starts_with(['{', '[', '<']) && !rest.starts_with("{\\titlepage}")
        })
    })
}

pub fn export_reads_raw_frames(format: &str, file_name: &str, source: &str) -> bool {
    format == "pptx"
        && export_reader(file_name) == "latex"
        && is_beamer_source(source)
        && has_frame_shorthand(source)
}

pub fn apply_markdown_layout(
    args: &mut Vec<String>,
    format: &str,
    layout: MarkdownLayout,
    filter: Option<&Path>,
) {
    match format {
        "tex" => {
            let Some(filter) = filter.filter(|_| layout.kind != MarkdownKind::Article) else {
                return;
            };
            if let Some(writer) = args.iter_mut().find(|arg| arg.starts_with("--to=")) {
                *writer = format!("--to={}", layout.kind.writer());
            }
            let at = args
                .iter()
                .rposition(|arg| arg == "--")
                .unwrap_or(args.len());
            let kind_filter = filter.with_file_name(DOCUMENT_KIND_FILTER_NAME);
            let added = layout
                .args(kind_filter.as_os_str())
                .into_iter()
                .map(|arg| arg.to_string_lossy().into_owned());
            args.splice(at..at, added);
        }
        "pptx" => {
            let level = layout
                .slide_level
                .filter(|_| layout.kind == MarkdownKind::Slides);
            let at = args.iter().position(|arg| arg == "--slide-level");
            if let (Some(level), Some(at)) = (level, at) {
                args[at + 1] = level.to_string();
            }
        }
        _ => {}
    }
}

pub fn export_args(
    format: &str,
    source: &ExportSource,
    output: &str,
    citations: Option<&ExportCitations<'_>>,
) -> Option<Vec<String>> {
    let (writer, _) = export_writer(format)?;
    let reader = export_reader(&source.file_name);
    let mut args = vec![
        format!("--to={writer}"),
        "-o".into(),
        output.into(),
        source.resources.argument.to_string_lossy().into_owned(),
    ];
    if export_needs_standalone(format, reader) {
        args.push("--standalone".into());
    }
    match format {
        "pptx" => args.extend(["--slide-level".into(), "2".into()]),
        "html" => args.extend([
            "--standalone".into(),
            "--embed-resources".into(),
            "--mathml".into(),
        ]),
        "epub" => args.extend(["--toc".into(), "--mathml".into()]),
        _ => {}
    }
    let renders = export_renders_citations(format);
    let natbib = writes_natbib(reader, writer);
    if natbib {
        args.push("--natbib".into());
    }
    let keeps_bibliography = natbib || writes_source_bibliography(reader, writer);
    if let Some(filter) = citations
        .and_then(|citations| citations.filter)
        .filter(|_| export_pairs_marks(format, &source.file_name))
    {
        let marks = filter.with_file_name(MARKDOWN_MARKS_FILTER_NAME);
        args.push(format!("--lua-filter={}", marks.to_string_lossy()));
    }
    if let Some(citations) = citations.filter(|_| renders || keeps_bibliography) {
        args.extend(
            citations
                .bibliographies
                .iter()
                .map(|path| format!("--bibliography={}", path.to_string_lossy())),
        );
        // Filters and citeproc run in command-line order: the filter settles
        // the bibliography first.
        if let Some(filter) = citations.filter.filter(|_| renders) {
            if shows_saved_figures(format, &source.file_name) {
                let figures = filter.with_file_name(MERMAID_FIGURES_FILTER_NAME);
                args.push(format!("--lua-filter={}", figures.to_string_lossy()));
            }
            args.push(format!("--lua-filter={}", filter.to_string_lossy()));
            args.push("--citeproc".into());
            if export_pairs_marks(format, &source.file_name) {
                let marks = filter.with_file_name(CITATION_MARKS_FILTER_NAME);
                args.push(format!("--lua-filter={}", marks.to_string_lossy()));
            }
        }
        if let Some(filter) = citations
            .filter
            .filter(|_| format == "tex" && export_reader(&source.file_name) == "markdown")
        {
            let fonts = filter.with_file_name(DEFAULT_FONTS_FILTER_NAME);
            args.push(format!("--lua-filter={}", fonts.to_string_lossy()));
        }
    }
    args.extend(["--".into(), source.file_name.clone()]);
    Some(args)
}

/// Pandoc's Typst writer emits `font: (),`, which current Typst rejects.
/// Substitute a real font stack until upstream stops emitting the empty list.
/// A References heading right before `#bibliography(...)` becomes the
/// bibliography's title, since Typst adds its own heading.
pub fn fixup_typst_source(source: &str) -> String {
    let fixed = source.replace("font: (),", "font: (\"New Computer Modern\",),");
    let titled = title_bibliography_from_heading(&fixed).unwrap_or(fixed);
    unlink_missing_labels(&titled)
}

const LINK_TO_LABEL: &str = "#link(<";

fn label_name_end(text: &str, start: usize) -> Option<usize> {
    let end = start + text[start..].find('>')?;
    let name = &text[start..end];
    let valid = !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | ':' | '.'));
    valid.then_some(end)
}

fn defined_labels(source: &str) -> std::collections::HashSet<&str> {
    let bytes = source.as_bytes();
    let mut labels = std::collections::HashSet::new();
    let mut at = 0;
    while let Some(offset) = source[at..].find('<') {
        let open = at + offset;
        at = open + 1;
        if open > 0 && matches!(bytes[open - 1], b'(' | b'\\') {
            continue;
        }
        if let Some(end) = label_name_end(source, open + 1) {
            labels.insert(&source[open + 1..end]);
        }
    }
    labels
}

fn bracket_end(text: &str, open: usize) -> Option<usize> {
    let mut depth = 0_usize;
    let mut chars = text[open..].char_indices();
    while let Some((offset, character)) = chars.next() {
        match character {
            '\\' => {
                chars.next();
            }
            '[' => depth += 1,
            ']' => {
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

/// Pandoc's Word reader drops the bookmarks of figures, tables, equations and
/// headings but keeps the links to them, so `#link(<name>)` points at a label
/// Typst refuses to compile without. Such a link keeps only its text.
fn unlink_missing_labels(source: &str) -> String {
    let defined = defined_labels(source);
    let mut out = String::with_capacity(source.len());
    let mut at = 0;
    while let Some(offset) = source[at..].find(LINK_TO_LABEL) {
        let start = at + offset;
        let name_start = start + LINK_TO_LABEL.len();
        let Some(name_end) = label_name_end(source, name_start) else {
            out.push_str(&source[at..name_start]);
            at = name_start;
            continue;
        };
        let close = name_end + 1;
        if defined.contains(&source[name_start..name_end]) || !source[close..].starts_with(')') {
            out.push_str(&source[at..close]);
            at = close;
            continue;
        }
        out.push_str(&source[at..start]);
        let after = close + 1;
        match source[after..]
            .starts_with('[')
            .then(|| bracket_end(source, after))
            .flatten()
        {
            Some(end) => {
                out.push_str(&source[after + 1..end]);
                at = end + 1;
            }
            None => at = after,
        }
    }
    out.push_str(&source[at..]);
    out
}

fn typst_call_end(text: &str, open: usize) -> Option<usize> {
    let mut depth = 1_usize;
    let mut in_string = false;
    let mut escaped = false;
    for (offset, character) in text[open..].char_indices() {
        if in_string {
            match character {
                _ if escaped => escaped = false,
                '\\' => escaped = true,
                '"' => in_string = false,
                _ => {}
            }
            continue;
        }
        match character {
            '"' => in_string = true,
            '(' => depth += 1,
            ')' => {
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

fn title_bibliography_from_heading(source: &str) -> Option<String> {
    let call = source.find("#bibliography(")?;
    let open = call + "#bibliography(".len();
    let close = typst_call_end(source, open)?;
    if source[open..close].contains("title:") {
        return None;
    }
    let mut before = source[..call].trim_end();
    // pandoc labels the heading: `= References` then `<references>`.
    if let Some(line_start) = before.rfind('\n') {
        let last = before[line_start + 1..].trim();
        if last.starts_with('<') && last.ends_with('>') {
            before = before[..line_start].trim_end();
        }
    }
    let line_start = before.rfind('\n').map_or(0, |at| at + 1);
    let heading = before[line_start..].trim();
    let title = heading.trim_start_matches('=');
    if title.len() == heading.len() || !title.starts_with(' ') || title.trim().is_empty() {
        return None;
    }
    Some(format!(
        "{}{}, title: [{}]{}",
        &source[..line_start],
        &source[call..close],
        title.trim(),
        &source[close..]
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn export_source(file_name: &str) -> ExportSource {
        ExportSource {
            file_name: file_name.into(),
            resources: PandocResourcePath {
                argument: "--resource-path=.".into(),
                variable: None,
            },
        }
    }

    #[test]
    fn docx_to_latex_keeps_the_historical_flags() {
        let plan = import_plan("docx", "latex").unwrap();
        assert_eq!(plan.source_name, "source.docx");
        assert_eq!(plan.main_doc, "main.tex");
        assert_eq!(plan.engine, "xetex");
        assert!(plan.args.contains(&"--extract-media=assets".to_string()));
        assert!(plan.args.contains(&"--from=docx".to_string()));
        assert!(plan.args.contains(&"--to=latex".to_string()));
    }

    #[test]
    fn every_reader_pairs_with_every_foreign_writer() {
        let extensions = ["docx", "md", "html", "typ"];
        let targets = ["latex", "markdown", "typst"];
        for ext in &extensions {
            for target in &targets {
                let plan = import_plan(ext, target);
                let reader = pandoc_reader(ext).unwrap();
                let (writer, _, _) = import_writer(target).unwrap();
                if reader == writer {
                    assert!(plan.is_none(), "{ext} -> {target} should be identity");
                } else {
                    let plan = plan.unwrap_or_else(|| panic!("{ext} -> {target} missing"));
                    assert!(plan.main_doc.ends_with(writer_ext(writer)));
                }
            }
        }
    }

    fn writer_ext(writer: &str) -> &'static str {
        match writer {
            "latex" => "tex",
            "markdown" => "md",
            "typst" => "typ",
            _ => "docx",
        }
    }

    #[test]
    fn identity_routes_are_rejected() {
        assert!(import_plan("md", "markdown").is_none());
        assert!(import_plan("typ", "typst").is_none());
        assert!(import_plan("docx", "latex").is_some());
    }

    #[test]
    fn unknown_extensions_and_targets_are_rejected() {
        assert!(import_plan("pdf", "latex").is_none());
        assert!(import_plan("docx", "docx").is_none());
        assert!(import_plan("html", "bibtex").is_none());
    }

    #[test]
    fn typst_fixup_replaces_the_empty_font_list() {
        let source = "// Document setup\n#set text(font: (),)\n= Title\n";
        let fixed = fixup_typst_source(source);
        assert!(fixed.contains("font: (\"New Computer Modern\",),"));
        assert!(!fixed.contains("font: (),"));
        assert_eq!(fixed, fixup_typst_source(&fixed));
    }

    #[test]
    fn latex_from_markdown_or_word_picks_fonts_for_the_scripts_it_finds() {
        for (extension, target, fonts) in [
            ("docx", "latex", true),
            ("md", "latex", true),
            ("html", "latex", true),
            ("md", "typst", false),
            ("docx", "markdown", false),
        ] {
            let plan = import_plan(extension, target).unwrap();
            assert_eq!(
                plan.args
                    .contains(&format!("--lua-filter={DEFAULT_FONTS_FILTER_NAME}")),
                fonts,
                "{extension} -> {target}"
            );
        }
        let directory = tempfile::tempdir().unwrap();
        stage_import_filter(directory.path()).unwrap();
        assert_eq!(
            std::fs::read_to_string(directory.path().join(DEFAULT_FONTS_FILTER_NAME)).unwrap(),
            DEFAULT_FONTS_FILTER
        );

        let filter = Path::new("/tmp/stage/export-references.lua");
        let citations = ExportCitations {
            filter: Some(filter),
            bibliographies: &[],
        };
        let args_for = |format: &str, file_name: &str| {
            let source = export_source(file_name);
            export_args(format, &source, "out", Some(&citations)).unwrap()
        };
        let fonts = format!(
            "--lua-filter={}",
            filter.with_file_name(DEFAULT_FONTS_FILTER_NAME).display()
        );
        assert!(args_for("tex", "main.md").contains(&fonts));
        assert!(!args_for("tex", "main.typ").contains(&fonts));
        assert!(!args_for("docx", "main.md").contains(&fonts));
    }

    #[test]
    fn markdown_exports_swap_saved_diagrams_in_before_the_references_filter() {
        let filter = Path::new("/tmp/stage/export-references.lua");
        let figures = format!(
            "--lua-filter={}",
            filter
                .with_file_name("oleafly-mermaid-figures.lua")
                .display()
        );
        let citations = ExportCitations {
            filter: Some(filter),
            bibliographies: &[],
        };
        let args_for = |format: &str, file_name: &str| {
            let source = export_source(file_name);
            export_args(format, &source, "out", Some(&citations)).unwrap()
        };
        for format in ["docx", "html", "epub", "pptx"] {
            let args = args_for(format, "notes/main.md");
            let figures_at = args.iter().position(|arg| *arg == figures).unwrap();
            let references_at = args
                .iter()
                .position(|arg| arg.ends_with("export-references.lua"))
                .unwrap();
            assert!(figures_at < references_at, "{format}");
        }
        assert!(!args_for("txt", "main.md").contains(&figures));
        assert!(!args_for("docx", "main.tex").contains(&figures));
    }

    #[test]
    fn markdown_exports_pair_toolbar_tags_before_citations_and_fonts() {
        let filter = Path::new("/tmp/stage/export-references.lua");
        let marks = format!(
            "--lua-filter={}",
            filter.with_file_name(MARKDOWN_MARKS_FILTER_NAME).display()
        );
        let citations = ExportCitations {
            filter: Some(filter),
            bibliographies: &[],
        };
        for format in ["docx", "pptx", "typst", "tex"] {
            assert!(export_uses_filter(format, "notes/main.md"), "{format}");
            let args = args_for(format, "notes/main.md", Some(&citations));
            let marks_at = args
                .iter()
                .position(|arg| *arg == marks)
                .unwrap_or_else(|| panic!("{format}: {args:?}"));
            for later in [
                "export-references.lua",
                DEFAULT_FONTS_FILTER_NAME,
                "--citeproc",
            ] {
                if let Some(at) = args.iter().position(|arg| arg.ends_with(later)) {
                    assert!(marks_at < at, "{format}: {later} in {args:?}");
                }
            }
            let citation_marks = format!(
                "--lua-filter={}",
                filter.with_file_name(CITATION_MARKS_FILTER_NAME).display()
            );
            let citeproc_at = args.iter().position(|arg| arg == "--citeproc");
            let citation_marks_at = args.iter().position(|arg| *arg == citation_marks);
            assert_eq!(
                citation_marks_at,
                citeproc_at.map(|at| at + 1),
                "{format}: {args:?}"
            );
        }
        for (format, file_name) in [
            ("html", "main.md"),
            ("epub", "main.md"),
            ("md", "main.md"),
            ("txt", "main.md"),
            ("docx", "main.tex"),
            ("typst", "main.typ"),
        ] {
            assert!(
                !args_for(format, file_name, Some(&citations)).contains(&marks),
                "{format} {file_name}"
            );
        }
    }

    fn args_for(format: &str, file_name: &str, citations: Option<&ExportCitations>) -> Vec<String> {
        let source = export_source(file_name);
        export_args(format, &source, "out", citations).unwrap()
    }

    #[test]
    fn html_and_epub_write_math_as_mathml() {
        for format in ["html", "epub"] {
            let args = args_for(format, "main.tex", None);
            assert!(args.contains(&"--mathml".to_string()), "{format}: {args:?}");
        }
        assert!(args_for("epub", "main.tex", None).contains(&"--toc".to_string()));
        assert!(!args_for("docx", "main.tex", None).contains(&"--mathml".to_string()));
    }

    #[test]
    fn text_exports_keep_the_front_matter_unless_they_read_typst_html() {
        let standalone = "--standalone".to_string();
        for format in ["md", "txt"] {
            for file_name in ["main.tex", "main.md", "main.typ"] {
                assert!(
                    args_for(format, file_name, None).contains(&standalone),
                    "{format} {file_name}"
                );
            }
            assert!(!args_for(format, "document.html", None).contains(&standalone));
        }
        for format in ["typst", "tex"] {
            for file_name in ["main.tex", "main.md", "document.html"] {
                assert!(
                    args_for(format, file_name, None).contains(&standalone),
                    "{format} {file_name}"
                );
            }
        }
        assert!(!args_for("docx", "main.tex", None).contains(&standalone));
    }

    #[test]
    fn markdown_to_typst_keeps_the_discovered_bibliography() {
        let bibliographies = [PathBuf::from("refs.bib")];
        let citations = ExportCitations {
            filter: None,
            bibliographies: &bibliographies,
        };
        let listed = "--bibliography=refs.bib".to_string();
        assert!(args_for("typst", "main.md", Some(&citations)).contains(&listed));
        assert!(args_for("tex", "main.md", Some(&citations)).contains(&listed));
    }

    #[test]
    fn source_exports_from_latex_settle_their_images() {
        for format in ["md", "typst"] {
            assert!(
                export_settles_source_images(format, "paper/main.tex"),
                "{format}"
            );
            assert!(export_uses_filter(format, "paper/main.tex"), "{format}");
        }
        assert!(!export_settles_source_images("docx", "main.tex"));
        assert!(!export_settles_source_images("typst", "main.md"));
        assert!(!export_uses_filter("typst", "main.typ"));
        assert!(export_uses_filter("tex", "main.md"));
        assert!(export_uses_filter("docx", "main.tex"));
    }

    #[test]
    fn only_beamer_decks_with_the_frame_shorthand_read_raw_frames() {
        let deck = "\\documentclass[aspectratio=169]{beamer}\n\\frame{\\frametitle{A} body}\n";
        assert!(export_reads_raw_frames("pptx", "main.tex", deck));
        assert!(export_reads_raw_frames(
            "pptx",
            "main.tex",
            "\\documentclass{beamer}\n\\frame<1->[plain]{body}\n"
        ));
        assert!(!export_reads_raw_frames("docx", "main.tex", deck));
        assert!(!export_reads_raw_frames("pptx", "main.md", deck));
        assert!(!export_reads_raw_frames(
            "pptx",
            "main.tex",
            "\\documentclass{article}\n\\frame{body}\n"
        ));
        assert!(!export_reads_raw_frames(
            "pptx",
            "main.tex",
            "%\\documentclass{beamer}\n\\documentclass{article}\n\\frame{body}\n"
        ));
        for body in [
            "\\frame{\\titlepage}",
            "\\begin{frame}\\frametitle{A} b\\end{frame}",
            "% \\frame{body}",
        ] {
            let source = format!("\\documentclass{{beamer}}\n{body}\n");
            assert!(
                !export_reads_raw_frames("pptx", "main.tex", &source),
                "{body}"
            );
        }
    }

    #[test]
    fn rendered_exports_resolve_citations_and_cross_references() {
        let source = export_source("main.tex");
        let filter = Path::new("/tmp/export-references.lua");
        let bibliographies = [PathBuf::from("/p/refs.bib")];
        let citations = ExportCitations {
            filter: Some(filter),
            bibliographies: &bibliographies,
        };
        for format in ["docx", "html", "epub", "pptx", "txt"] {
            let args = export_args(format, &source, "out", Some(&citations)).unwrap();
            let filter_at = args
                .iter()
                .position(|arg| arg == "--lua-filter=/tmp/export-references.lua")
                .unwrap_or_else(|| panic!("{format} export has no references filter"));
            let citeproc_at = args
                .iter()
                .position(|arg| arg == "--citeproc")
                .unwrap_or_else(|| panic!("{format} export does not run citeproc"));
            assert!(
                filter_at < citeproc_at,
                "the filter settles the bibliography before citeproc reads it"
            );
            assert!(args.contains(&"--bibliography=/p/refs.bib".to_string()));
            assert!(args.contains(&"--resource-path=.".to_string()));
            assert_eq!(args.last().unwrap(), "main.tex");
        }
        for format in ["md", "typst", "tex"] {
            let args = export_args(format, &source, "out", Some(&citations)).unwrap();
            assert!(
                !args.iter().any(|arg| arg == "--citeproc"
                    || arg == "--natbib"
                    || arg.starts_with("--lua-filter")
                    || arg.starts_with("--bibliography")),
                "{format} keeps citations as markup"
            );
        }
        for main in ["main.md", "notes/main.markdown", "main.typ"] {
            let source = export_source(main);
            let relative = [PathBuf::from("refs.bib")];
            let args = export_args(
                "tex",
                &source,
                "out.tex",
                Some(&ExportCitations {
                    filter: None,
                    bibliographies: &relative,
                }),
            )
            .unwrap();
            assert!(args.contains(&"--natbib".to_string()), "{main}");
            assert!(
                args.contains(&"--bibliography=refs.bib".to_string()),
                "{main}"
            );
            assert!(!args.contains(&"--citeproc".to_string()), "{main}");
            let word = export_args("docx", &source, "out.docx", None).unwrap();
            assert!(!word.contains(&"--natbib".to_string()), "{main}");
        }
    }

    #[test]
    fn markdown_and_typst_to_latex_write_natbib_citations() {
        for (extension, target, natbib) in [
            ("md", "latex", true),
            ("markdown", "latex", true),
            ("typ", "latex", true),
            ("md", "typst", false),
            ("typ", "markdown", false),
            ("docx", "latex", false),
            ("html", "latex", false),
        ] {
            let plan = import_plan(extension, target).unwrap();
            let separator = plan.args.iter().position(|arg| arg == "--").unwrap();
            assert_eq!(
                plan.args[..separator].contains(&"--natbib".to_string()),
                natbib,
                "{extension} -> {target}"
            );
        }
        for (source, target, natbib) in [
            ("markdown", "latex", true),
            ("typst", "latex", true),
            ("markdown", "typst", false),
            ("html", "latex", false),
            ("docx", "latex", false),
        ] {
            let plan = ad_hoc_plan(source, target).unwrap();
            let separator = plan.args.iter().position(|arg| arg == "--").unwrap();
            assert_eq!(
                plan.args[..separator].contains(&"--natbib".to_string()),
                natbib,
                "ad-hoc {source} -> {target}"
            );
        }
    }

    #[test]
    fn ad_hoc_rendered_targets_keep_citations_and_references_readable() {
        for target in ["docx", "html"] {
            let plan = ad_hoc_plan("latex", target).unwrap();
            let filter_at = plan
                .args
                .iter()
                .position(|arg| arg == "--lua-filter=export-references.lua")
                .unwrap_or_else(|| panic!("latex -> {target} has no references filter"));
            let citeproc_at = plan
                .args
                .iter()
                .position(|arg| arg == "--citeproc")
                .unwrap_or_else(|| panic!("latex -> {target} does not run citeproc"));
            assert!(filter_at < citeproc_at);
            assert!(plan.references_filter);
        }
        let markdown = ad_hoc_plan("latex", "markdown").unwrap();
        assert!(!markdown.args.contains(&"--citeproc".to_string()));
        assert!(!markdown.references_filter);
    }

    #[test]
    fn imports_point_the_bibliography_at_local_files() {
        let mut plan = import_plan("md", "latex").unwrap();
        plan.add_bibliographies(&["My-Library.bib".into(), "refs.bib".into()]);
        let separator = plan.args.iter().position(|arg| arg == "--").unwrap();
        assert_eq!(
            plan.args[separator - 2..separator],
            ["--bibliography=My-Library.bib", "--bibliography=refs.bib"]
        );
        let mut none = import_plan("md", "latex").unwrap();
        none.add_bibliographies(&[]);
        assert!(none
            .args
            .contains(&"--metadata=bibliography=false".to_string()));
        assert_eq!(none.args.last().unwrap(), "source.md");
    }

    #[test]
    fn ad_hoc_markdown_and_typst_outputs_pin_the_bibliography() {
        for (source, target, pinned) in [
            ("markdown", "latex", true),
            ("markdown", "typst", true),
            ("typst", "latex", true),
            ("latex", "markdown", false),
            ("latex", "docx", false),
            ("docx", "latex", false),
        ] {
            assert_eq!(
                ad_hoc_plan(source, target).unwrap().local_bibliography,
                pinned,
                "{source} -> {target}"
            );
        }
    }

    #[test]
    fn a_dropped_bibliography_leaves_no_front_matter_entry() {
        assert_eq!(
            drop_false_bibliography("---\nbibliography: false\n---\n\n# Method\n"),
            "# Method\n"
        );
        assert_eq!(
            drop_false_bibliography(
                "---\r\nbibliography: false\r\ntitle: Paper\r\n---\r\n\r\nText\r\n"
            ),
            "---\r\ntitle: Paper\r\n---\r\n\r\nText\r\n"
        );
        for untouched in [
            "# Method\n\nbibliography: false\n",
            "---\nbibliography: refs.bib\n---\n\nText\n",
            "---\nbibliography: false\n",
        ] {
            assert_eq!(drop_false_bibliography(untouched), untouched);
        }
    }

    #[test]
    fn typst_links_to_labels_a_word_file_lost_keep_their_text() {
        let source = "=== 1.1 Site\n<site>\nThe gauge is in #link(<fig-gauge>)[Figure~1] and #link(<tab-read>)[Table~1].\nSee #link(<site>)[Section~1.1] and #link(<loc-1>)[\\[1\\]], #link(<eq-flow>) or \\<kept>.\n";
        let fixed = fixup_typst_source(source);
        assert_eq!(
            fixed,
            "=== 1.1 Site\n<site>\nThe gauge is in Figure~1 and Table~1.\nSee #link(<site>)[Section~1.1] and \\[1\\],  or \\<kept>.\n"
        );
        assert_eq!(fixup_typst_source(&fixed), fixed);
        let nested = "#link(<gone>)[see [the] part]\n#figure([x]) <fig>\n#link(<fig>)[Fig]\n";
        assert_eq!(
            fixup_typst_source(nested),
            "see [the] part\n#figure([x]) <fig>\n#link(<fig>)[Fig]\n"
        );
    }

    #[test]
    fn typst_bibliography_keeps_one_heading() {
        let source =
            "See @smith2020.\n\n= References\n<references>\n\n\n#bibliography((\"refs.bib\"))\n";
        let fixed = fixup_typst_source(source);
        assert!(
            fixed.contains("#bibliography((\"refs.bib\"), title: [References])"),
            "{fixed}"
        );
        assert!(!fixed.contains("= References"), "{fixed}");
        assert_eq!(fixed, fixup_typst_source(&fixed));
        let kept = "= References\n\nSome text.\n\n#bibliography(\"refs.bib\")\n";
        assert_eq!(fixup_typst_source(kept), kept);
    }

    #[test]
    fn ad_hoc_routes_are_exactly_whitelisted() {
        for (source, target) in [
            ("latex", "html"),
            ("latex", "markdown"),
            ("latex", "typst"),
            ("latex", "docx"),
            ("markdown", "latex"),
            ("markdown", "typst"),
            ("typst", "latex"),
            ("html", "latex"),
            ("docx", "latex"),
            ("html", "typst"),
            ("docx", "typst"),
            ("typst", "docx"),
            ("typst", "html"),
            ("typst", "markdown"),
        ] {
            let plan = ad_hoc_plan(source, target)
                .unwrap_or_else(|| panic!("missing ad-hoc route {source} -> {target}"));
            assert_eq!(
                plan.args.contains(&"--sandbox".to_string()),
                source != "html",
                "sandbox flag mismatch for {source} -> {target}"
            );
            assert!(plan.args.contains(&format!("--from={source}")) || source == "docx");
        }
        for target in ["latex", "typst", "docx", "html"] {
            let note = ad_hoc_plan("markdown-note", target).unwrap();
            assert!(note.args.contains(&"--from=markdown".to_string()));
            assert!(note.args.contains(&"--standalone".to_string()));
            assert!(note.args.contains(&"--sandbox".to_string()));
        }
        assert!(ad_hoc_plan("markdown", "docx").is_none());
        assert!(ad_hoc_plan("markdown-note", "markdown").is_none());
        assert!(ad_hoc_plan("latex", "latex").is_none());
        assert!(ad_hoc_plan("pdf", "latex").is_none());
        assert!(ad_hoc_plan("docx", "markdown").is_none());
        assert!(ad_hoc_plan("unknown", "html").is_none());
    }

    #[test]
    fn typst_tools_routes_read_and_write_typst() {
        for (source, target, reader, writer) in [
            ("html", "typst", "html", "typst"),
            ("docx", "typst", "docx", "typst"),
            ("typst", "docx", "typst", "docx"),
            ("typst", "html", "typst", "html5"),
            ("typst", "markdown", "typst", "markdown"),
        ] {
            let plan = ad_hoc_plan(source, target)
                .unwrap_or_else(|| panic!("missing ad-hoc route {source} -> {target}"));
            assert!(plan.args.contains(&format!("--from={reader}")));
            assert!(plan.args.contains(&format!("--to={writer}")));
            assert!(plan.args.contains(&"--standalone".to_string()));
            assert!(!plan.references_filter, "{source} -> {target}");
            assert!(!plan.local_bibliography, "{source} -> {target}");
        }
        assert!(ad_hoc_plan("typst", "html")
            .unwrap()
            .args
            .contains(&"--mathml".to_string()));
        for source in ["html", "docx"] {
            assert!(ad_hoc_plan(source, "typst")
                .unwrap()
                .args
                .contains(&"--extract-media=assets".to_string()));
        }
        assert!(ad_hoc_plan("latex", "typst")
            .unwrap()
            .args
            .contains(&"--number-sections".to_string()));
        for (source, target) in [
            ("markdown", "typst"),
            ("latex", "markdown"),
            ("html", "typst"),
        ] {
            assert!(
                !ad_hoc_plan(source, target)
                    .unwrap()
                    .args
                    .contains(&"--number-sections".to_string()),
                "{source} -> {target}"
            );
        }
        let word = ad_hoc_plan("typst", "docx").unwrap();
        assert!(word.binary_output);
        assert_eq!(word.output_name, "converted.docx");
        assert_eq!(
            ad_hoc_plan("docx", "typst").unwrap().output_name,
            "converted.typ"
        );
    }

    #[test]
    fn equation_route_writes_a_bare_typst_fragment() {
        let plan = ad_hoc_plan("equation", "typst").unwrap();
        assert_eq!(plan.source_name, "source.tex");
        assert_eq!(plan.output_name, "converted.typ");
        assert!(plan.args.contains(&"--from=latex".to_string()));
        assert!(plan.args.contains(&"--to=typst".to_string()));
        assert!(plan.args.contains(&"--sandbox".to_string()));
        assert!(!plan.args.contains(&"--standalone".to_string()));
        assert!(!plan.args.contains(&"--number-sections".to_string()));
        assert!(!plan.local_bibliography);
        for target in ["latex", "html", "markdown", "docx"] {
            assert!(ad_hoc_plan("equation", target).is_none(), "{target}");
        }
    }

    #[test]
    fn ocr_routes_read_math_and_html_blocks_and_stage_the_filter_by_bare_name() {
        for (source, target, writer, standalone) in [
            ("ocr-markdown", "latex", "latex", true),
            ("ocr-markdown", "typst", "typst", true),
            ("ocr-markdown", "markdown", "markdown", false),
            ("ocr-fragment", "latex", "latex", false),
            ("ocr-fragment", "typst", "typst", false),
            ("ocr-fragment", "markdown", "markdown", false),
        ] {
            let plan = ad_hoc_plan(source, target).unwrap();
            assert!(plan.args.contains(
                &"--from=markdown-markdown_in_html_blocks+tex_math_single_backslash".to_string()
            ));
            assert!(plan.args.contains(&format!("--to={writer}")));
            assert_eq!(
                plan.args.contains(&"--standalone".to_string()),
                standalone,
                "{source} -> {target}"
            );
            assert_eq!(
                plan.args
                    .contains(&"--metadata=oleafly-fragment=true".to_string()),
                source == "ocr-fragment"
            );
            assert!(plan
                .args
                .contains(&"--lua-filter=oleafly-ocr.lua".to_string()));
            assert!(plan.args.contains(&"--wrap=preserve".to_string()));
            assert!(plan.args.contains(&"--sandbox".to_string()));
            assert!(!plan.args.contains(&"--natbib".to_string()));
            assert!(!plan
                .args
                .iter()
                .any(|arg| arg.starts_with("--bibliography")));
            assert!(plan.ocr_filter && !plan.references_filter && !plan.local_bibliography);
            assert!(plan
                .args
                .iter()
                .all(|arg| !arg.contains('\\') && !arg.starts_with('/')));
            assert_eq!(plan.source_name, "source.md");
            assert_ne!(plan.output_name, plan.source_name);
            let separator = plan.args.iter().position(|arg| arg == "--").unwrap();
            assert_eq!(plan.args[separator + 1], "source.md");
            assert!(!plan.binary_output);
        }
        for target in ["html", "docx"] {
            assert!(ad_hoc_plan("ocr-markdown", target).is_none());
            assert!(ad_hoc_plan("ocr-fragment", target).is_none());
        }
        for target in ["latex", "typst"] {
            let note = ad_hoc_plan("markdown-fragment", target).unwrap();
            assert!(note.args.contains(&"--from=markdown".to_string()));
            assert!(note
                .args
                .contains(&"--metadata=oleafly-fragment=true".to_string()));
            assert!(!note.args.contains(&"--standalone".to_string()));
            assert!(note.ocr_filter && note.args.contains(&"--sandbox".to_string()));
        }
        assert!(ad_hoc_plan("markdown-fragment", "docx").is_none());
        assert!(!ad_hoc_plan("markdown", "latex").unwrap().ocr_filter);
        assert!(ad_hoc_plan("markdown", "markdown").is_none());
        assert!(ad_hoc_plan("ocr", "latex").is_none());
    }

    #[test]
    fn the_ocr_filter_is_staged_under_its_bare_name() {
        let directory = tempfile::tempdir().unwrap();
        stage_ocr_filter(directory.path()).unwrap();
        let staged = std::fs::read_to_string(directory.path().join(OCR_FILTER_NAME)).unwrap();
        assert!(staged.contains("oleafly-fragment"));
        assert!(staged.contains("RawBlock"));
        assert!(!OCR_FILTER_NAME.contains(['/', '\\']));
    }

    #[test]
    fn pandoc_report_keeps_skipped_markup_and_warnings_once() {
        let log = "[INFO] Could not load include file amsmath.sty at source.tex line 2 column 50\n\
                   [INFO] Skipped '\\maketitle' at source.tex line 7 column 11\n\
                   [INFO] Skipped '\\centering' at source.tex line 10 column 28\n\
                   [INFO] Skipped '\\centering' at source.tex line 10 column 28\n\
                   [INFO] Loaded some resource\n\
                   [WARNING] Could not convert TeX math \\begin{equation}\n\
                   \x20  \\int_0^1 f(x)\\,dx \\label{eq:1}\n\
                   \x20 \\end{equation}, rendering as TeX:\n\
                   \x20 0^1 f(x)\\,dx \\label{eq:1}\n\
                   \x20                    ^\n\
                   \x20 unexpected control sequence \\label\n\
                   [WARNING] Citeproc: citation knuth not found\n\
                   [INFO] Skipped '\\begin{tikzpicture}[\n\
                   \x20       node distance=7mm,\n\
                   \x20     ]\n\
                   \\end{tikzpicture}' at source.tex line 120 column 3\n";
        assert_eq!(
            pandoc_report(log),
            vec![
                "Skipped '\\maketitle' at line 7 column 11".to_string(),
                "Skipped '\\centering' at line 10 column 28".to_string(),
                "Could not convert TeX math \\begin{equation} \\int_0^1 f(x)\\,dx \\label{eq:1} \\end{equation}, rendering as TeX:".to_string(),
                "Citeproc: citation knuth not found".to_string(),
                "Skipped '\\begin{tikzpicture}[ ...' at line 120 column 3".to_string(),
            ]
        );
        assert!(pandoc_report("").is_empty());
        let many: String = (0..400)
            .map(|line| format!("[INFO] Skipped '\\x{line}' at source.tex line {line} column 1\n"))
            .collect();
        assert_eq!(pandoc_report(&many).len(), MAX_REPORT_LINES);
    }

    #[test]
    fn typst_check_diagnostics_locate_lines_in_the_converted_file() {
        let log = "converted.typ:12:5: error: unknown variable: foo\n\
                   converted.typ:3:1: warning: unknown font family: bar\n\
                   ./converted.typ:20:2: error: file not found (searched at figs/plot.pdf)\n\
                   lib.typ:4:2: error: deep failure\n\
                   error: failed to load file\n\
                   compiled with errors\n";
        let diagnostics = typst_check_diagnostics(log, "converted.typ");
        assert_eq!(
            diagnostics,
            vec![
                TypstCheckDiagnostic {
                    severity: "error",
                    message: "unknown variable: foo".into(),
                    line: Some(12),
                },
                TypstCheckDiagnostic {
                    severity: "warning",
                    message: "unknown font family: bar".into(),
                    line: Some(3),
                },
                TypstCheckDiagnostic {
                    severity: "error",
                    message: "file not found (searched at figs/plot.pdf)".into(),
                    line: Some(20),
                },
                TypstCheckDiagnostic {
                    severity: "error",
                    message: "deep failure".into(),
                    line: None,
                },
                TypstCheckDiagnostic {
                    severity: "error",
                    message: "failed to load file".into(),
                    line: None,
                },
            ]
        );
    }

    #[test]
    fn typst_check_diagnostics_accept_windows_paths_to_the_converted_file() {
        let log = "C:\\Users\\me\\AppData\\Local\\Temp\\convert\\converted.typ:12:5: error: unknown variable: foo\n\
                   .\\converted.typ:3:1: warning: unknown font family: bar\n\
                   C:\\Users\\me\\lib.typ:4:2: error: deep failure\n";
        let lines: Vec<_> = typst_check_diagnostics(log, "converted.typ")
            .into_iter()
            .map(|diagnostic| diagnostic.line)
            .collect();
        assert_eq!(lines, [Some(12), Some(3), None]);
    }

    #[test]
    fn html_reader_extracts_media_outside_the_sandbox() {
        let html = ad_hoc_plan("html", "latex").unwrap();
        assert!(html.args.contains(&"--extract-media=assets".to_string()));
        assert!(!html.args.contains(&"--sandbox".to_string()));

        let docx = ad_hoc_plan("docx", "latex").unwrap();
        assert!(docx.args.contains(&"--extract-media=assets".to_string()));
        assert!(docx.args.contains(&"--sandbox".to_string()));
    }

    #[test]
    fn conversion_routes_cover_the_registry_matrix() {
        let expected: &[(&str, &str)] = &[
            ("docx", "latex"),
            ("docx", "markdown"),
            ("docx", "typst"),
            ("md", "latex"),
            ("md", "typst"),
            ("html", "latex"),
            ("html", "markdown"),
            ("html", "typst"),
            ("typ", "latex"),
            ("typ", "markdown"),
        ];
        for (ext, target) in expected {
            assert!(
                import_plan(ext, target).is_some(),
                "registry route {ext} -> {target} has no backend plan"
            );
        }
        for format in ["docx", "html", "md", "txt", "pptx", "epub", "typst", "tex"] {
            assert!(export_writer(format).is_some(), "no writer for {format}");
        }
        assert!(export_writer("bibtex").is_none());
    }
}
