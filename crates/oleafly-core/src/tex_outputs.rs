use std::collections::BTreeMap;
use std::path::{Component, Path};

use crate::engine_spec::{discover_bibliographies, validate_latex_main_document, ENTRY_STEM};
use crate::source_places::{BuildBefore, BuildFolders};
use crate::tex_errors::CompileError;
use crate::tex_flavor::uncommented_preamble;
use crate::{LogCategory, LogDiagnostic, LogSeverity, TexFlavor};

const SOURCE_SNIFF_BYTES: u64 = 512 * 1024;
const LOG_FILE_OPEN: &str = "File `";
const LOG_FILE_CLOSE: &str = "' not found";

#[derive(Clone, Copy, PartialEq, Eq)]
enum IndexKind {
    Index,
    Glossary,
}

const INDEX_OUTPUTS: [(&str, &str, IndexKind); 5] = [
    ("ind", "idx", IndexKind::Index),
    ("nls", "nlo", IndexKind::Index),
    ("gls", "glo", IndexKind::Glossary),
    ("acr", "acn", IndexKind::Glossary),
    ("sls", "slo", IndexKind::Glossary),
];

const AUX_NEW_GLOSSARY: &str = "\\@newglossary{";
const AUX_GLOSSARY_RESOURCE: &str = "\\glsxtr@resource{";
const JAVA_MISSING_LINES: [&str; 4] = [
    "java: not found",
    "java: command not found",
    "Unable to locate a Java Runtime",
    "program not found (not part of TeX Live): java",
];
const BLG_OPEN_FAILED: &str = "I couldn't open database file ";
const PARENT_FOLDER: &str = "../";
const BIBTEX_RUN: &str = "Running BibTeX on ";
const NO_DATABASE: &str = "I found no \\bibdata command";
const ONE_LIST_PER_CHAPTER: &str = "Package: chapterbib ";
const SEVERAL_LISTS: [&str; 3] = [
    ONE_LIST_PER_CHAPTER,
    "Package: bibunits ",
    "Package: multibib ",
];

const UNICODE_ENGINE_LOG_LINES: [(&str, TexFlavor); 5] = [
    ("fontspec package requires either XeTeX", TexFlavor::Xelatex),
    (
        "Package unicode-math Error: Cannot be run with pdftex",
        TexFlavor::Xelatex,
    ),
    ("xeCJK package requires XeTeX", TexFlavor::Xelatex),
    ("LuaTeX is required for this package", TexFlavor::Lualatex),
    ("This package requires Lua(HB)(La)TeX", TexFlavor::Lualatex),
];

pub fn source_head(path: &Path) -> Option<String> {
    use std::io::Read;
    let file = std::fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(SOURCE_SNIFF_BYTES).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

pub fn shipped_bibliography(project_root: &Path, main_document: &str) -> Option<String> {
    let bbl = crate::slash_path(&Path::new(main_document).with_extension("bbl"));
    validate_latex_main_document(&bbl).ok()?;
    let metadata = std::fs::symlink_metadata(project_root.join(&bbl)).ok()?;
    if !metadata.is_file() || crate::is_cloud_placeholder(&metadata) {
        return None;
    }
    let preamble = uncommented_preamble(&source_head(&project_root.join(main_document))?);
    if preamble.contains("biblatex") || preamble.contains("\\addbibresource") {
        return None;
    }
    discover_bibliographies(project_root)
        .ok()?
        .is_empty()
        .then_some(bbl)
}

pub fn seed_shipped_bibliography(
    project_root: &Path,
    bbl: &str,
    out_dir: &Path,
) -> std::io::Result<()> {
    let bytes = std::fs::read(project_root.join(bbl))?;
    std::fs::create_dir_all(out_dir)?;
    crate::atomic::write_atomic(&out_dir.join(format!("{ENTRY_STEM}.bbl")), &bytes)
}

pub fn shipped_bibliography_note(bbl: &str) -> String {
    format!("\n[Oleafly] This project has no .bib files, so the bibliography comes from {bbl}.\n")
}

pub fn jobname_bibliography_warning(source: &str) -> Option<CompileError> {
    let code: String = source
        .lines()
        .map(crate::tex_flavor::strip_comment)
        .collect();
    let uses_jobname = ["\\bibliography{\\jobname", "\\addbibresource{\\jobname"]
        .iter()
        .any(|command| code.contains(command));
    uses_jobname.then(|| CompileError {
        message: "\\jobname doesn't name your main file in this build".into(),
        kind: "warning".into(),
        explanation: Some(format!(
            "Oleafly compiles this document under the job name {ENTRY_STEM}, so a bibliography named with \\jobname isn't found. Write the .bib file's name instead."
        )),
        code: Some("tex.jobname_bibliography".into()),
        ..Default::default()
    })
}

fn non_empty_file(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0)
}

fn empty_file(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file() && metadata.len() == 0)
}

fn list_unbuilt(log: &str, out_dir: &Path, stem: &str, output: &str, source: &str) -> bool {
    let built = out_dir.join(format!("{stem}.{output}"));
    non_empty_file(&out_dir.join(format!("{stem}.{source}")))
        && !non_empty_file(&built)
        && (empty_file(&built) || log.contains(&format!("No file {stem}.{output}.")))
}

fn unbuilt_kind(log: &str, out_dir: &Path, stem: &str, kind: IndexKind) -> bool {
    INDEX_OUTPUTS
        .iter()
        .filter(|(_, _, candidate)| *candidate == kind)
        .any(|(output, source, _)| list_unbuilt(log, out_dir, stem, output, source))
}

fn new_glossary_files(line: &str) -> Option<(&str, &str)> {
    let fields = line
        .trim_end()
        .strip_prefix(AUX_NEW_GLOSSARY)?
        .strip_suffix('}')?;
    let mut fields = fields.split("}{").skip(2);
    let (output, source) = (fields.next()?, fields.next()?);
    let plain =
        |name: &str| !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_alphanumeric());
    (fields.next().is_none() && plain(output) && plain(source)).then_some((output, source))
}

fn unbuilt_custom_glossary(log: &str, out_dir: &Path, stem: &str) -> bool {
    let Some(aux) = source_head(&out_dir.join(format!("{stem}.aux"))) else {
        return false;
    };
    aux.lines()
        .filter_map(new_glossary_files)
        .filter(|(output, _)| !INDEX_OUTPUTS.iter().any(|(known, ..)| known == output))
        .any(|(output, source)| list_unbuilt(log, out_dir, stem, output, source))
}

fn glossary_resource<'a>(line: &'a str, stem: &str) -> Option<&'a str> {
    let fields = line
        .trim_end()
        .strip_prefix(AUX_GLOSSARY_RESOURCE)?
        .strip_suffix('}')?;
    let (_, name) = fields.rsplit_once("}{")?;
    let suffix = name.strip_prefix(stem)?;
    let numbered = suffix.strip_prefix('-').is_some_and(|number| {
        !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())
    });
    (suffix.is_empty() || numbered).then_some(name)
}

fn unbuilt_glossary_resources(out_dir: &Path, stem: &str) -> bool {
    let Some(aux) = source_head(&out_dir.join(format!("{stem}.aux"))) else {
        return false;
    };
    aux.lines()
        .filter_map(|line| glossary_resource(line, stem))
        .any(|name| !non_empty_file(&out_dir.join(format!("{name}.glstex"))))
}

pub fn bib2gls_java_error(log: &str) -> Option<CompileError> {
    let runs_bib2gls = log.contains("bib2gls");
    let line = log.lines().find(|line| {
        runs_bib2gls
            && JAVA_MISSING_LINES
                .iter()
                .any(|missing| line.contains(missing))
    })?;
    Some(CompileError {
        message: line.trim().to_owned(),
        kind: "error".into(),
        explanation: Some("bib2gls builds this document's glossary and needs Java, which isn't installed. Install Java 8 or newer, then compile again.".into()),
        code: Some("tex.bib2gls_needs_java".into()),
        ..Default::default()
    })
}

fn index_warning(code: &str, message: &str, explanation: &str) -> CompileError {
    CompileError {
        message: message.into(),
        kind: "warning".into(),
        explanation: Some(explanation.into()),
        code: Some(code.into()),
        ..Default::default()
    }
}

fn glossary_not_built_warning() -> CompileError {
    index_warning(
        "tex.glossary_not_built",
        "An index or glossary wasn't built",
        "The index or glossary is missing from the PDF because makeindex didn't build it. Oleafly doesn't run xindy or build lists added with \\newglossary. Remove the xindy option if the document sets it, or use \\makenoidxglossaries, which needs no external tool. Any makeindex messages are in the log.",
    )
}

pub fn unbuilt_index_warnings(
    log: &str,
    out_dir: &Path,
    stem: &str,
    bundled: bool,
) -> Vec<CompileError> {
    let index = unbuilt_kind(log, out_dir, stem, IndexKind::Index);
    let glossary = unbuilt_kind(log, out_dir, stem, IndexKind::Glossary);
    let custom = unbuilt_custom_glossary(log, out_dir, stem);
    let resources = unbuilt_glossary_resources(out_dir, stem);
    let mut warnings = Vec::new();
    if resources && !bundled {
        warnings.push(index_warning(
            "tex.glossary_resources_not_built",
            "The glossary wasn't built",
            "bib2gls didn't build this glossary, so its entries show as ?? in the PDF. Check that bib2gls and Java are installed, then compile again. Any bib2gls messages are in the log.",
        ));
    }
    if resources && bundled {
        warnings.push(index_warning(
            "tex.glossary_resources_need_latexmk",
            "The glossary wasn't built",
            "Tectonic can't run bib2gls, so the glossary entries show as ?? in the PDF. Switch this project to latexmk to build them.",
        ));
    }
    if !bundled {
        warnings.extend((index || glossary || custom).then(glossary_not_built_warning));
        return warnings;
    }
    if index {
        warnings.push(index_warning(
            "tex.index_needs_latexmk",
            "The index wasn't built",
            "Tectonic can't run makeindex, so the index or nomenclature is missing from the PDF. Switch this project to latexmk to build it.",
        ));
    }
    if glossary {
        warnings.push(index_warning(
            "tex.glossary_needs_latexmk",
            "The glossary wasn't built",
            "Tectonic can't run makeindex, so the glossary or acronym list is missing from the PDF. Switch this project to latexmk to build it, or use \\makenoidxglossaries, which needs no external tool.",
        ));
    }
    if custom {
        warnings.push(glossary_not_built_warning());
    }
    warnings
}

pub fn pinned_compiler_warning(
    project_root: &Path,
    main_document: &Path,
    pinned: TexFlavor,
) -> Option<CompileError> {
    let (declared, source) = crate::declared_tex_flavor(project_root, main_document)?;
    if declared == pinned {
        return None;
    }
    let (code, asks) = match source {
        crate::DeclaredFlavorSource::MagicComment => (
            "tex.compiler_differs_from_magic_comment",
            "The document's % !TEX program line asks",
        ),
        crate::DeclaredFlavorSource::Latexmkrc => (
            "tex.compiler_differs_from_latexmkrc",
            "This project's latexmkrc asks",
        ),
    };
    Some(CompileError {
        message: format!(
            "The compiler is set to {}, but this project asks for {}",
            pinned.label(),
            declared.label()
        ),
        kind: "warning".into(),
        explanation: Some(format!(
            "{asks} for {declared}, but the compiler is set to {pinned}. If the document needs {declared}, switch the compiler to {declared} and compile again.",
            declared = declared.label(),
            pinned = pinned.label()
        )),
        code: Some(code.into()),
        params: BTreeMap::from([
            ("compiler".to_owned(), pinned.label().to_owned()),
            ("declared".to_owned(), declared.label().to_owned()),
            ("flavor".to_owned(), declared.as_str().to_owned()),
        ]),
        ..Default::default()
    })
}

pub fn unicode_engine_error(log: &str) -> Option<CompileError> {
    let flavor = UNICODE_ENGINE_LOG_LINES
        .iter()
        .find(|(line, _)| log.contains(line))
        .map(|(_, flavor)| *flavor)?;
    Some(CompileError {
        message: format!("This document needs {}", flavor.label()),
        kind: "error".into(),
        explanation: Some(format!(
            "A package in this document needs {label}, and Auto picked another compiler. Switch to {label} and compile again.",
            label = flavor.label()
        )),
        code: Some("tex.needs_unicode_engine".into()),
        params: BTreeMap::from([
            ("compiler".to_owned(), flavor.as_str().to_owned()),
            ("label".to_owned(), flavor.label().to_owned()),
        ]),
        ..Default::default()
    })
}

pub fn latexmk_biber_mismatch_error(log: &str) -> Option<CompileError> {
    (log.contains("versions are incompatible") || log.contains("control file version")).then(|| {
        CompileError {
            message: "Biber and biblatex come from different releases".into(),
            kind: "error".into(),
            explanation: Some(
                "This TeX distribution has a Biber and a biblatex that don't match, so the bibliography can't be built. Update both with the distribution's package manager, or install TinyTeX from Settings > Engines > LaTeX. The log shows both versions.".into(),
            ),
            code: Some("tex.latexmk_biber_mismatch".into()),
            ..Default::default()
        }
    })
}

fn missing_files(log: &str) -> impl Iterator<Item = &str> {
    log.lines().filter_map(|line| {
        let at = line.find(LOG_FILE_OPEN)? + LOG_FILE_OPEN.len();
        let (name, _) = line[at..].split_once(LOG_FILE_CLOSE)?;
        Some(name)
    })
}

pub fn nested_input_error(
    project_root: &Path,
    main_document: &str,
    log: &str,
) -> Option<CompileError> {
    let (folder, _) = main_document.rsplit_once('/')?;
    let file = missing_files(log).find(|name| {
        !name.is_empty()
            && !Path::new(name).is_absolute()
            && project_root.join(folder).join(name).is_file()
            && !project_root.join(name).is_file()
    })?;
    let suggestion = format!("{folder}/{file}");
    Some(CompileError {
        message: format!("{file} is in {folder}, not in the folder this compile reads from"),
        kind: "error".into(),
        explanation: Some(format!(
            "This compile reads paths from the project folder. Write the path as {suggestion}, or set compile_dir to {folder} in project.json so paths start from that folder."
        )),
        code: Some("tex.input_relative_to_main".into()),
        params: BTreeMap::from([
            ("file".to_owned(), file.to_owned()),
            ("folder".to_owned(), folder.to_owned()),
            ("suggestion".to_owned(), suggestion),
        ]),
        ..Default::default()
    })
}

pub fn bibliography_above_main_error(out_dir: &Path, stem: &str) -> Option<CompileError> {
    let blg = source_head(&out_dir.join(format!("{stem}.blg")))?;
    let file = blg.lines().find_map(|line| {
        let (_, file) = line.split_once(BLG_OPEN_FAILED)?;
        Some(file.trim_end()).filter(|file| file.starts_with(PARENT_FOLDER))
    })?;
    let name = file.trim_start_matches(PARENT_FOLDER);
    let command = format!(
        "\\bibliography{{{}}}",
        name.strip_suffix(".bib").unwrap_or(name)
    );
    Some(CompileError {
        message: format!("BibTeX can't open {file}"),
        kind: "error".into(),
        explanation: Some(format!(
            "BibTeX runs from the build folder, so a path that starts with ../ doesn't reach {file}. Write {command} instead. If BibTeX still can't find the file, copy it next to the main file."
        )),
        code: Some("tex.bibliography_above_main".into()),
        params: BTreeMap::from([
            ("file".to_owned(), file.to_owned()),
            ("command".to_owned(), command),
        ]),
        ..Default::default()
    })
}

#[derive(Debug, Default)]
pub struct BibtexFindings {
    pub errors: Vec<CompileError>,
    pub diagnostics: Vec<LogDiagnostic>,
}

/// latexmk stops the build for a BibTeX error. Tectonic carries on and still
/// writes the PDF.
#[derive(Clone, Copy)]
pub struct BibtexRun<'a> {
    pub folders: BuildFolders<'a>,
    pub before: &'a BuildBefore,
    pub stem: &'a str,
    pub fails_build: bool,
    pub engine_output: &'a str,
}

fn is_relative_aux_stem(name: &str) -> bool {
    if name.is_empty() {
        return false;
    }
    let normalized = name.replace('\\', "/");
    let mut has_normal = false;
    for component in Path::new(&normalized).components() {
        match component {
            Component::Normal(_) => has_normal = true,
            Component::CurDir => {}
            Component::Prefix(_) | Component::RootDir | Component::ParentDir => return false,
        }
    }
    has_normal
}

// Biber writes its log under the same `.blg` name, without this banner.
fn bibtex_log_of(run: BibtexRun<'_>, name: &str) -> Option<String> {
    if !is_relative_aux_stem(name) {
        return None;
    }
    let out_root = run.folders.out_dir.canonicalize().ok()?;
    let written = run.folders.out_dir.join(format!("{name}.blg"));
    let canonical = written.canonicalize().ok()?;
    if !canonical.starts_with(&out_root) {
        return None;
    }
    if run.before.left_untouched(&canonical) {
        return None;
    }
    let blg = source_head(&canonical)?;
    let banner = blg.lines().next()?;
    (banner.starts_with("This is ") && banner.contains("BibTeX")).then_some(blg)
}

// Tectonic runs BibTeX on every .aux file; with one reference list per chapter
// or unit, the main log either has no \bibdata or complains about later lists.
fn bibtex_logs(run: BibtexRun<'_>, log: &str) -> Vec<String> {
    let loaded = |package: &str| log.lines().any(|line| line.starts_with(package));
    let several = !run.fails_build && SEVERAL_LISTS.into_iter().any(loaded);
    let main = log
        .contains(&format!("{}.bbl", run.stem))
        .then(|| bibtex_log_of(run, run.stem))
        .flatten();
    if !several {
        return main.into_iter().collect();
    }
    let mut parts: Vec<&str> = Vec::new();
    for line in run.engine_output.lines().chain(log.lines()) {
        let Some((_, file)) = line.split_once(BIBTEX_RUN) else {
            continue;
        };
        let Some((name, _)) = file.split_once(".aux") else {
            continue;
        };
        if name != run.stem && !parts.contains(&name) {
            parts.push(name);
        }
    }
    main.filter(|_| !loaded(ONE_LIST_PER_CHAPTER))
        .into_iter()
        .chain(
            parts
                .into_iter()
                .filter_map(|name| bibtex_log_of(run, name)),
        )
        .filter(|blg| !blg.contains(NO_DATABASE))
        .collect()
}

fn project_file(run: BibtexRun<'_>, printed: &str) -> Option<String> {
    let folders = run.folders;
    let root = folders.project_dir.canonicalize().ok()?;
    let path = [folders.compile_dir, folders.project_dir, folders.out_dir]
        .iter()
        .filter_map(|folder| folder.join(printed).canonicalize().ok())
        .find(|path| path.is_file())?;
    let built = folders
        .out_dir
        .canonicalize()
        .is_ok_and(|build| path.starts_with(build));
    if built {
        return None;
    }
    path.strip_prefix(&root)
        .ok()
        .map(|relative| relative.to_string_lossy().replace('\\', "/"))
        .filter(|relative| relative.split('/').next() != Some(crate::workspace::INTERNAL_DIR))
}

fn entry_skipped_card(message: &str, file: &str, line: u32, fails_build: bool) -> CompileError {
    CompileError {
        line: Some(line),
        file: Some(file.to_owned()),
        message: message.to_owned(),
        kind: if fails_build { "error" } else { "warning" }.into(),
        explanation: Some(format!(
            "BibTeX stopped reading this entry: {message}. It skipped the rest, so the reference may be incomplete or missing in the PDF. Check this line and the one before it."
        )),
        code: Some("tex.bibtex_entry_skipped".into()),
        params: BTreeMap::from([("message".to_owned(), message.to_owned())]),
        ..Default::default()
    }
}

pub fn bibtex_findings(run: BibtexRun<'_>, log: &str) -> BibtexFindings {
    let mut findings = BibtexFindings::default();
    let logs = bibtex_logs(run, log);
    let messages = logs
        .iter()
        .flat_map(|blg| crate::bibtex_log::parse_bibtex_log(blg));
    for found in messages {
        let reported = found
            .missing_entry
            .as_deref()
            .is_some_and(|key| log.contains(&format!("Citation `{key}'")));
        if reported {
            continue;
        }
        let place = found
            .place
            .as_ref()
            .and_then(|(file, line)| Some((project_file(run, file)?, *line)));
        if let Some((file, line)) = place
            .as_ref()
            .filter(|(file, _)| found.error && file.ends_with(".bib"))
        {
            findings.errors.push(entry_skipped_card(
                &found.message,
                file,
                *line,
                run.fails_build,
            ));
        }
        let (category, message) = match found.missing_entry.as_deref() {
            Some(key) => (
                LogCategory::UndefinedCitation,
                crate::compile_log::missing_bib_entry_note(key),
            ),
            None => (LogCategory::Bibtex, found.message),
        };
        let (file, line) = place.unzip();
        findings.diagnostics.push(LogDiagnostic {
            severity: if found.error && run.fails_build {
                LogSeverity::Error
            } else {
                LogSeverity::Warning
            },
            message,
            file,
            line,
            category,
            error_context: None,
        });
    }
    findings
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(files: &[(&str, &str)]) -> tempfile::TempDir {
        let directory = tempfile::tempdir().unwrap();
        for (path, content) in files {
            let file = directory.path().join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, content).unwrap();
        }
        directory
    }

    const PLAIN: &str = "\\documentclass{article}\n\\begin{document}\n\\cite{k}\n\\bibliography{refs}\n\\end{document}\n";

    #[test]
    fn a_shipped_bbl_counts_only_when_no_bib_file_exists() {
        let shipped = project(&[("main.tex", PLAIN), ("main.bbl", "list")]);
        assert_eq!(
            shipped_bibliography(shipped.path(), "main.tex").as_deref(),
            Some("main.bbl")
        );
        let nested = project(&[("paper/ms.tex", PLAIN), ("paper/ms.bbl", "list")]);
        assert_eq!(
            shipped_bibliography(nested.path(), "paper/ms.tex").as_deref(),
            Some("paper/ms.bbl")
        );
        let with_bib = project(&[
            ("main.tex", PLAIN),
            ("main.bbl", "list"),
            ("refs/refs.bib", ""),
        ]);
        assert_eq!(shipped_bibliography(with_bib.path(), "main.tex"), None);
        let without_bbl = project(&[("main.tex", PLAIN), ("other.bbl", "list")]);
        assert_eq!(shipped_bibliography(without_bbl.path(), "main.tex"), None);
    }

    #[test]
    fn biblatex_keeps_its_own_control_files() {
        for source in [
            "\\documentclass{article}\n\\usepackage[backend=biber]{biblatex}\n\\begin{document}\n\\end{document}\n",
            "\\documentclass{article}\n\\addbibresource{refs.bib}\n\\begin{document}\n\\end{document}\n",
        ] {
            let directory = project(&[("main.tex", source), ("main.bbl", "list")]);
            assert_eq!(shipped_bibliography(directory.path(), "main.tex"), None);
        }
        let commented = project(&[
            (
                "main.tex",
                "\\documentclass{article}\n% \\usepackage{biblatex}\n\\begin{document}\n\\end{document}\n",
            ),
            ("main.bbl", "list"),
        ]);
        assert_eq!(
            shipped_bibliography(commented.path(), "main.tex").as_deref(),
            Some("main.bbl")
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_bbl_is_not_trusted() {
        let elsewhere = project(&[("secret.txt", "private")]);
        let directory = project(&[("main.tex", PLAIN)]);
        std::os::unix::fs::symlink(
            elsewhere.path().join("secret.txt"),
            directory.path().join("main.bbl"),
        )
        .unwrap();
        assert_eq!(shipped_bibliography(directory.path(), "main.tex"), None);
    }

    #[test]
    fn seeding_writes_the_list_under_the_job_name_every_time() {
        let directory = project(&[("main.bbl", "first")]);
        let out = directory.path().join(".oleafly").join("build");
        seed_shipped_bibliography(directory.path(), "main.bbl", &out).unwrap();
        let seeded = out.join(format!("{ENTRY_STEM}.bbl"));
        assert_eq!(std::fs::read_to_string(&seeded).unwrap(), "first");
        std::fs::write(directory.path().join("main.bbl"), "second").unwrap();
        seed_shipped_bibliography(directory.path(), "main.bbl", &out).unwrap();
        assert_eq!(std::fs::read_to_string(&seeded).unwrap(), "second");
    }

    #[test]
    fn jobname_in_a_bibliography_command_gets_a_warning() {
        for source in [
            "\\bibliography{\\jobname}\n",
            "\\addbibresource{\\jobname.bib}\n",
        ] {
            let warning = jobname_bibliography_warning(source).unwrap();
            assert_eq!(warning.kind, "warning");
            assert_eq!(warning.code.as_deref(), Some("tex.jobname_bibliography"));
        }
        assert!(jobname_bibliography_warning("\\bibliography{refs}\n").is_none());
        assert!(jobname_bibliography_warning("% \\bibliography{\\jobname}\n").is_none());
    }

    fn codes(warnings: &[CompileError]) -> Vec<&str> {
        warnings
            .iter()
            .map(|warning| warning.code.as_deref().unwrap_or_default())
            .collect()
    }

    #[test]
    fn tectonic_names_each_list_it_could_not_build() {
        let out = project(&[("job.idx", "\\indexentry{a}{1}"), ("job.glo", "entry")]);
        let log = "No file job.ind.\nNo file job.gls.\n";
        assert_eq!(
            codes(&unbuilt_index_warnings(log, out.path(), "job", true)),
            ["tex.index_needs_latexmk", "tex.glossary_needs_latexmk"]
        );
        for warning in unbuilt_index_warnings(log, out.path(), "job", true) {
            assert_eq!(warning.kind, "warning");
        }
    }

    #[test]
    fn nomencl_and_acronyms_count_as_their_list() {
        let out = project(&[("job.nlo", "entry"), ("job.acn", "entry")]);
        assert_eq!(
            codes(&unbuilt_index_warnings(
                "No file job.nls.\nNo file job.acr.\n",
                out.path(),
                "job",
                true
            )),
            ["tex.index_needs_latexmk", "tex.glossary_needs_latexmk"]
        );
    }

    #[test]
    fn no_warning_without_entries_or_without_the_log_line() {
        let empty = project(&[("job.idx", ""), ("job.glo", "")]);
        assert!(unbuilt_index_warnings(
            "No file job.ind.\nNo file job.gls.\n",
            empty.path(),
            "job",
            true
        )
        .is_empty());
        let built = project(&[("job.idx", "entry"), ("job.ind", "built")]);
        assert!(unbuilt_index_warnings("all good\n", built.path(), "job", true).is_empty());
        let noidx = project(&[]);
        assert!(unbuilt_index_warnings("all good\n", noidx.path(), "job", true).is_empty());
    }

    #[test]
    fn latexmk_gets_one_warning_for_any_list_that_stayed_missing() {
        let out = project(&[("job.idx", "entry"), ("job.glo", "entry")]);
        assert_eq!(
            codes(&unbuilt_index_warnings(
                "No file job.ind.\nNo file job.gls.\n",
                out.path(),
                "job",
                false
            )),
            ["tex.glossary_not_built"]
        );
    }

    #[test]
    fn a_bib2gls_glossary_that_was_never_built_gets_its_own_warning() {
        let aux = "\\relax\n\\glsxtr@resource{src={entries}}{job}\n\\glsxtr@resource{src={abbrevs},type=abbreviations}{job-1}\n\\glsxtr@resource{src={x}}{../escape}\n";
        let missing = project(&[("job.aux", aux), ("job.glstex", "\\providecommand")]);
        assert_eq!(
            codes(&unbuilt_index_warnings("", missing.path(), "job", false)),
            ["tex.glossary_resources_not_built"]
        );
        assert_eq!(
            codes(&unbuilt_index_warnings("", missing.path(), "job", true)),
            ["tex.glossary_resources_need_latexmk"]
        );
        let built = project(&[
            ("job.aux", aux),
            ("job.glstex", "\\providecommand"),
            ("job-1.glstex", "\\providecommand"),
        ]);
        assert!(unbuilt_index_warnings("", built.path(), "job", false).is_empty());
        for line in [
            "\\glsxtr@resource{src={x}}{job-a}",
            "\\glsxtr@resource{src={x}}{other}",
        ] {
            assert_eq!(glossary_resource(line, "job"), None, "{line}");
        }
    }

    #[test]
    fn a_missing_java_names_java_on_every_system() {
        for log in [
            "Running 'bib2gls --group job'\n/Library/TeX/texbin/bib2gls: line 15: exec: java: not found\n",
            "Running 'bib2gls --group job'\n/usr/bin/bib2gls: line 15: java: command not found\n",
            "Running 'bib2gls --group job'\nThe operation couldn't be completed. Unable to locate a Java Runtime.\n",
            "Running 'bib2gls --group job'\nC:\\texlive\\2026\\bin\\windows\\runscript.tlu:920: program not found (not part of TeX Live): java.exe\n",
            "Running 'bib2gls --group job'\nprogram not found (not part of TeX Live): javaw.exe java.exe\n",
        ] {
            let error = bib2gls_java_error(log).unwrap();
            assert_eq!(error.kind, "error");
            assert_eq!(error.code.as_deref(), Some("tex.bib2gls_needs_java"));
        }
        assert!(bib2gls_java_error("sh: java: not found\n").is_none());
        assert!(bib2gls_java_error("Running 'bib2gls job'\nWriting job.glstex\n").is_none());
    }

    #[test]
    fn the_new_glossary_and_compiler_cards_match_the_catalog_word_for_word() {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/i18n/locales/en/errors.json")).unwrap();
        let english = |error: &CompileError| {
            let key = error.code.as_deref().unwrap().strip_prefix("tex.").unwrap();
            let mut text = catalog["tex"][key].as_str().unwrap().to_owned();
            for (name, value) in &error.params {
                text = text.replace(&format!("{{{{{name}}}}}"), value);
            }
            text
        };
        let java = bib2gls_java_error("Running 'bib2gls x'\nexec: java: not found\n").unwrap();
        let stopped =
            crate::tex_errors::parse_tex_log_errors("Latexmk: RC file [./x] does not exist\n")
                .remove(0);
        let rc = project(&[
            ("main.tex", "\\documentclass{novathesis}\n"),
            ("latexmkrc", "$pdf_mode = 4;\n"),
            ("job.aux", "\\glsxtr@resource{src={x}}{job}\n"),
        ]);
        let latexmkrc =
            pinned_compiler_warning(rc.path(), &rc.path().join("main.tex"), TexFlavor::Pdflatex)
                .unwrap();
        let magic = project(&[("main.tex", "% !TEX program = xelatex\n")]);
        let comment = pinned_compiler_warning(
            magic.path(),
            &magic.path().join("main.tex"),
            TexFlavor::Pdflatex,
        )
        .unwrap();
        let mut cards = vec![java, stopped, latexmkrc, comment];
        cards.extend(unbuilt_index_warnings("", rc.path(), "job", false));
        cards.extend(unbuilt_index_warnings("", rc.path(), "job", true));
        assert_eq!(cards.len(), 6);
        for card in cards {
            assert_eq!(
                card.explanation.as_deref(),
                Some(english(&card).as_str()),
                "{:?}",
                card.code
            );
        }
    }

    #[test]
    fn a_pinned_compiler_that_contradicts_the_project_gets_a_warning() {
        let rc = project(&[
            ("main.tex", "\\documentclass{novathesis}\n"),
            ("latexmkrc", "$pdf_mode = 4;\n"),
        ]);
        let main = rc.path().join("main.tex");
        let warning = pinned_compiler_warning(rc.path(), &main, TexFlavor::Pdflatex).unwrap();
        assert_eq!(warning.kind, "warning");
        assert_eq!(
            warning.code.as_deref(),
            Some("tex.compiler_differs_from_latexmkrc")
        );
        assert_eq!(warning.params["declared"], "LuaLaTeX");
        assert_eq!(warning.params["compiler"], "pdfLaTeX");
        assert_eq!(warning.params["flavor"], "lualatex");
        assert!(pinned_compiler_warning(rc.path(), &main, TexFlavor::Lualatex).is_none());
        let magic = project(&[(
            "main.tex",
            "% !TEX program = xelatex\n\\documentclass{article}\n",
        )]);
        let main = magic.path().join("main.tex");
        assert_eq!(
            pinned_compiler_warning(magic.path(), &main, TexFlavor::Pdflatex)
                .unwrap()
                .code
                .as_deref(),
            Some("tex.compiler_differs_from_magic_comment")
        );
        let plain = project(&[("main.tex", "\\documentclass{article}\n")]);
        let main = plain.path().join("main.tex");
        assert!(pinned_compiler_warning(plain.path(), &main, TexFlavor::Xelatex).is_none());
    }

    #[test]
    fn a_skipped_xindy_glossary_is_reported_under_latexmk() {
        let out = project(&[("job.glo", "entry"), ("job.xdy", "style"), ("job.gls", "")]);
        assert_eq!(
            codes(&unbuilt_index_warnings(
                "all good\n",
                out.path(),
                "job",
                false
            )),
            ["tex.glossary_not_built"]
        );
    }

    #[test]
    fn a_list_with_entries_and_an_empty_output_is_reported_without_an_xdy_file() {
        let glossary = project(&[("job.glo", "entry"), ("job.gls", "")]);
        assert_eq!(
            codes(&unbuilt_index_warnings(
                "all good\n",
                glossary.path(),
                "job",
                false
            )),
            ["tex.glossary_not_built"]
        );
        let numbers = project(&[("job.nlo", "entry"), ("job.nls", "")]);
        assert_eq!(
            codes(&unbuilt_index_warnings(
                "all good\n",
                numbers.path(),
                "job",
                false
            )),
            ["tex.glossary_not_built"]
        );
    }

    #[test]
    fn a_list_that_was_built_never_counts_as_missing() {
        for (source, output) in [
            ("job.idx", "job.ind"),
            ("job.glo", "job.gls"),
            ("job.acn", "job.acr"),
            ("job.slo", "job.sls"),
        ] {
            let out = project(&[(source, "entry"), (output, "built")]);
            let log = format!("No file {output}.\n");
            assert!(
                unbuilt_index_warnings(&log, out.path(), "job", false).is_empty(),
                "{output}"
            );
        }
    }

    #[test]
    fn the_symbols_list_counts_as_a_glossary() {
        let out = project(&[("job.slo", "entry")]);
        assert_eq!(
            codes(&unbuilt_index_warnings(
                "No file job.sls.\n",
                out.path(),
                "job",
                true
            )),
            ["tex.glossary_needs_latexmk"]
        );
    }

    #[test]
    fn a_list_from_newglossary_is_read_from_the_aux_file() {
        let aux =
            "\\relax\n\\@newglossary{main}{glg}{gls}{glo}\n\\@newglossary{terms}{tlg}{tls}{tlo}\n";
        let out = project(&[("job.aux", aux), ("job.tlo", "entry")]);
        let log = "No file job.tls.\n";
        assert_eq!(
            codes(&unbuilt_index_warnings(log, out.path(), "job", false)),
            ["tex.glossary_not_built"]
        );
        assert_eq!(
            codes(&unbuilt_index_warnings(log, out.path(), "job", true)),
            ["tex.glossary_not_built"]
        );
        let built = project(&[("job.aux", aux), ("job.tlo", "entry"), ("job.tls", "built")]);
        assert!(unbuilt_index_warnings(log, built.path(), "job", false).is_empty());
        let unused = project(&[("job.aux", aux), ("job.tlo", "entry")]);
        assert!(unbuilt_index_warnings("all good\n", unused.path(), "job", false).is_empty());
    }

    #[test]
    fn a_standard_list_named_in_the_aux_file_gets_one_warning() {
        let aux =
            "\\@newglossary{numbers}{nlg}{nls}{nlo}\n\\@newglossary{symbols}{slg}{sls}{slo}\n";
        let out = project(&[("job.aux", aux), ("job.nlo", "entry"), ("job.slo", "entry")]);
        let log = "No file job.nls.\nNo file job.sls.\n";
        assert_eq!(
            codes(&unbuilt_index_warnings(log, out.path(), "job", true)),
            ["tex.index_needs_latexmk", "tex.glossary_needs_latexmk"]
        );
    }

    #[test]
    fn only_plain_extensions_are_read_from_the_aux_file() {
        assert_eq!(
            new_glossary_files("\\@newglossary{terms}{tlg}{tls}{tlo}\r"),
            Some(("tls", "tlo"))
        );
        for line in [
            "\\@newglossary{terms}{tlg}{../../secret}{tlo}",
            "\\@newglossary{terms}{tlg}{tls}",
            "\\@newglossary{terms}{tlg}{tls}{tlo}{extra}",
            "\\@newglossary{terms}{tlg}{}{tlo}",
            "\\relax",
        ] {
            assert_eq!(new_glossary_files(line), None, "{line}");
        }
    }

    #[test]
    fn a_failed_bibtex_path_above_the_build_folder_gets_its_own_error() {
        let out = project(&[(
            "job.blg",
            "The style file: plain.bst\nI couldn't open database file ../shared/refs.bib\n---line 3 of file job.aux\n",
        )]);
        let error = bibliography_above_main_error(out.path(), "job").unwrap();
        assert_eq!(error.kind, "error");
        assert_eq!(error.code.as_deref(), Some("tex.bibliography_above_main"));
        assert_eq!(error.params["file"], "../shared/refs.bib");
        assert_eq!(error.params["command"], "\\bibliography{shared/refs}");
    }

    #[test]
    fn other_bibtex_failures_keep_their_own_message() {
        let nested = project(&[("job.blg", "I couldn't open database file refs.bib\n")]);
        assert!(bibliography_above_main_error(nested.path(), "job").is_none());
        let clean = project(&[("job.blg", "Database file #1: refs.bib\n")]);
        assert!(bibliography_above_main_error(clean.path(), "job").is_none());
        let missing = project(&[]);
        assert!(bibliography_above_main_error(missing.path(), "job").is_none());
    }

    #[test]
    fn a_refused_package_names_the_compiler_the_document_needs() {
        for (log, compiler) in [
            ("! Fatal Package fontspec Error: The fontspec package requires either XeTeX or\n(fontspec)                   LuaTeX.\n", "xelatex"),
            ("! Package unicode-math Error: Cannot be run with pdftex!\n", "xelatex"),
            ("! Critical Package xeCJK Error: The xeCJK package requires XeTeX to function.\n", "xelatex"),
            ("! Package luacode Error: LuaTeX is required for this package. Aborting..\n", "lualatex"),
            ("! Package luatexja-core Error: This package requires Lua(HB)(La)TeX.\n", "lualatex"),
        ] {
            let error = unicode_engine_error(log).unwrap();
            assert_eq!(error.kind, "error");
            assert_eq!(error.code.as_deref(), Some("tex.needs_unicode_engine"));
            assert_eq!(error.params["compiler"], compiler);
        }
        assert!(unicode_engine_error("! Undefined control sequence.\n").is_none());
    }

    #[test]
    fn a_biber_version_clash_gets_its_own_error() {
        for log in [
            "ERROR - Error: Found biblatex control file version 3.11, expected version 3.10.\n",
            "This means that your biber (2.20) and biblatex (3.21) versions are incompatible.\n",
        ] {
            let error = latexmk_biber_mismatch_error(log).unwrap();
            assert_eq!(error.code.as_deref(), Some("tex.latexmk_biber_mismatch"));
        }
        assert!(latexmk_biber_mismatch_error("WARN - Duplicate entry\n").is_none());
    }

    #[test]
    fn a_file_beside_a_nested_main_is_named_with_the_working_spelling() {
        let directory = project(&[("paper/main.tex", ""), ("paper/sections/intro.tex", "")]);
        let error = nested_input_error(
            directory.path(),
            "paper/main.tex",
            "! LaTeX Error: File `sections/intro.tex' not found.\n",
        )
        .unwrap();
        assert_eq!(error.code.as_deref(), Some("tex.input_relative_to_main"));
        assert_eq!(error.params["suggestion"], "paper/sections/intro.tex");
        assert_eq!(error.params["folder"], "paper");
    }

    #[test]
    fn only_a_file_that_really_sits_beside_the_main_gets_the_note() {
        let directory = project(&[
            ("paper/main.tex", ""),
            ("paper/both.tex", ""),
            ("both.tex", ""),
            ("main.tex", ""),
            ("sections/intro.tex", ""),
        ]);
        let log = |file: &str| format!("! LaTeX Error: File `{file}' not found.\n");
        assert!(
            nested_input_error(directory.path(), "paper/main.tex", &log("nothing.tex")).is_none()
        );
        assert!(nested_input_error(directory.path(), "paper/main.tex", &log("both.tex")).is_none());
        assert!(
            nested_input_error(directory.path(), "main.tex", &log("sections/intro.tex")).is_none()
        );
    }

    const BROKEN_ENTRY_BLG: &str = concat!(
        "This is BibTeX, Version 0.99d\n",
        "Capacity: max_strings=35307, hash_size=35307, hash_prime=30011\n",
        "The top-level auxiliary file: job.aux\n",
        "The style file: plainnat.bst\n",
        "Database file #1: refs.bib\n",
        "I was expecting a `,' or a `}'---line 3 of file refs.bib\n",
        " :   \n",
        " :   title = {Literate Programming},\n",
        "(Error may have been on previous line)\n",
        "I'm skipping whatever remains of this entry\n",
        "Warning--empty title in knuth84\n",
        "(There was 1 error message)\n",
    );
    const READS_BBL: &str = "(./main.tex (./build/job.bbl))\n";

    fn bibtex_run(project: &Path, fails_build: bool) -> BibtexFindings {
        bibtex_findings(
            BibtexRun {
                folders: BuildFolders {
                    project_dir: project,
                    compile_dir: project,
                    out_dir: &project.join("build"),
                },
                before: &BuildBefore::default(),
                stem: "job",
                fails_build,
                engine_output: "",
            },
            READS_BBL,
        )
    }

    fn rows(findings: &BibtexFindings) -> Vec<(LogSeverity, Option<&str>, Option<u32>, &str)> {
        findings
            .diagnostics
            .iter()
            .map(|row| {
                (
                    row.severity,
                    row.file.as_deref(),
                    row.line,
                    row.message.as_str(),
                )
            })
            .collect()
    }

    #[test]
    fn a_broken_bib_entry_is_reported_on_its_own_line() {
        let project = project(&[
            ("refs.bib", "@article{knuth84,\n"),
            ("build/job.blg", BROKEN_ENTRY_BLG),
        ]);
        let ignored = bibtex_run(project.path(), false);
        assert_eq!(
            rows(&ignored),
            [(
                LogSeverity::Warning,
                Some("refs.bib"),
                Some(3),
                "I was expecting a `,' or a `}'"
            )]
        );
        assert_eq!(ignored.errors.len(), 1);
        let card = &ignored.errors[0];
        assert_eq!(
            (
                card.kind.as_str(),
                card.file.as_deref(),
                card.line,
                card.message.as_str()
            ),
            (
                "warning",
                Some("refs.bib"),
                Some(3),
                "I was expecting a `,' or a `}'"
            )
        );
        let stopped = bibtex_run(project.path(), true);
        assert_eq!(stopped.errors[0].kind, "error");
        assert_eq!(stopped.diagnostics[0].severity, LogSeverity::Error);
    }

    #[test]
    fn the_bibtex_card_matches_the_catalog_word_for_word() {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/i18n/locales/en/errors.json")).unwrap();
        let card = entry_skipped_card("Repeated entry", "refs.bib", 9, true);
        let english = catalog["tex"]["bibtex_entry_skipped"]
            .as_str()
            .unwrap()
            .replace("{{message}}", "Repeated entry");
        assert_eq!(card.code.as_deref(), Some("tex.bibtex_entry_skipped"));
        assert_eq!(card.explanation.as_deref(), Some(english.as_str()));
    }

    #[test]
    fn a_log_that_is_not_from_this_bibtex_run_is_left_alone() {
        let biber = project(&[
            ("refs.bib", ""),
            (
                "build/job.blg",
                "[0] Config.pm:310> INFO - Logfile is 'job.blg'\nRepeated entry---line 3 of file refs.bib\n",
            ),
        ]);
        assert!(bibtex_run(biber.path(), true).diagnostics.is_empty());

        let stale = project(&[("refs.bib", ""), ("build/job.blg", BROKEN_ENTRY_BLG)]);
        let findings = bibtex_findings(
            BibtexRun {
                folders: BuildFolders {
                    project_dir: stale.path(),
                    compile_dir: stale.path(),
                    out_dir: &stale.path().join("build"),
                },
                before: &BuildBefore::default(),
                stem: "job",
                fails_build: true,
                engine_output: "",
            },
            "(./main.tex)\n",
        );
        assert!(findings.diagnostics.is_empty() && findings.errors.is_empty());

        let before = BuildBefore::take(&stale.path().join("build"));
        let read = || {
            bibtex_findings(
                BibtexRun {
                    folders: BuildFolders {
                        project_dir: stale.path(),
                        compile_dir: stale.path(),
                        out_dir: &stale.path().join("build"),
                    },
                    before: &before,
                    stem: "job",
                    fails_build: true,
                    engine_output: "",
                },
                READS_BBL,
            )
        };
        assert!(read().errors.is_empty());
        let rewritten = format!("{BROKEN_ENTRY_BLG}\n");
        std::fs::write(stale.path().join("build/job.blg"), rewritten).unwrap();
        assert_eq!(read().errors.len(), 1);
    }

    #[test]
    fn a_build_file_is_never_given_as_the_place() {
        let blg = concat!(
            "This is BibTeX, Version 0.99d (TeX Live 2025)\n",
            "I couldn't open database file refs.bib\n",
            "---line 3 of file build/job.aux\n",
            " : \\bibdata{refs\n",
            " :              }\n",
            "I'm skipping whatever remains of this command\n",
            "Repeated entry---line 2 of file .oleafly/build/copy.bib\n",
            "I found no \\bibstyle command---while reading file build/job.aux\n",
        );
        let project = project(&[
            ("build/job.aux", "\\relax\n"),
            (".oleafly/build/copy.bib", ""),
            ("build/job.blg", blg),
        ]);
        let findings = bibtex_run(project.path(), true);
        assert!(findings.errors.is_empty());
        assert_eq!(
            rows(&findings),
            [
                (
                    LogSeverity::Error,
                    None,
                    None,
                    "I couldn't open database file refs.bib"
                ),
                (LogSeverity::Error, None, None, "Repeated entry"),
                (
                    LogSeverity::Error,
                    None,
                    None,
                    "I found no \\bibstyle command"
                ),
            ]
        );
    }

    const RUN_ON_PARTS: &str = "note: Running BibTeX on job.aux ...\nnote: Running BibTeX on one.aux ...\nnote: Running BibTeX on parts/two.aux ...\n";

    fn run_with_parts(project: &Path, package: &str, fails_build: bool) -> Vec<String> {
        // On a successful Tectonic compile the `.log` file does not include
        // Tectonic's stdout/stderr ("Running BibTeX on ..."), so pass them separately.
        let log = format!("Package: {package} 2010/09/18 x\n{READS_BBL}");
        let findings = bibtex_findings(
            BibtexRun {
                folders: BuildFolders {
                    project_dir: project,
                    compile_dir: project,
                    out_dir: &project.join("build"),
                },
                before: &BuildBefore::default(),
                stem: "job",
                fails_build,
                engine_output: RUN_ON_PARTS,
            },
            &log,
        );
        findings
            .diagnostics
            .into_iter()
            .map(|row| row.message)
            .collect()
    }

    #[test]
    fn a_list_per_chapter_reports_the_logs_of_the_chapters() {
        let main = concat!(
            "This is BibTeX, Version 0.99d\n",
            "Illegal, another \\bibdata command---line 4 of file parts/two.aux\n",
        );
        let two = concat!(
            "This is BibTeX, Version 0.99d\n",
            "Warning--I didn't find a database entry for \"lost\"\n",
        );
        let project = project(&[
            ("build/job.blg", main),
            ("build/one.blg", "This is BibTeX, Version 0.99d\n"),
            ("build/parts/two.blg", two),
        ]);
        assert_eq!(
            run_with_parts(project.path(), "chapterbib", false),
            ["No bib entry found for 'lost'"]
        );
        let twice = ["Illegal, another \\bibdata command"];
        assert_eq!(run_with_parts(project.path(), "chapterbib", true), twice);
        assert_eq!(run_with_parts(project.path(), "natbib", false), twice);
    }

    #[test]
    fn a_run_without_a_list_of_its_own_says_nothing() {
        let none = concat!(
            "This is BibTeX, Version 0.99d\n",
            "I found no \\citation commands---while reading file job.aux\n",
            "I found no \\bibdata command---while reading file job.aux\n",
        );
        let unit = concat!(
            "This is BibTeX, Version 0.99d\n",
            "Warning--I didn't find a database entry for \"lost\"\n",
        );
        let project = project(&[("build/job.blg", none), ("build/one.blg", unit)]);
        for package in ["bibunits", "multibib"] {
            assert_eq!(
                run_with_parts(project.path(), package, false),
                ["No bib entry found for 'lost'"]
            );
        }
    }

    #[test]
    fn part_names_outside_the_build_folder_are_ignored() {
        let outside = concat!(
            "This is BibTeX, Version 0.99d\n",
            "Warning--I didn't find a database entry for \"leaked\"\n",
        );
        let project = project(&[("outside.blg", outside), ("build/job.blg", "")]);
        let absolute = project.path().join("outside");
        let engine_output = format!(
            "note: Running BibTeX on ../outside.aux ...\nnote: Running BibTeX on {}.aux ...\n",
            absolute.display()
        );
        let log = format!("Package: multibib 2010/09/18 x\n{READS_BBL}");
        let findings = bibtex_findings(
            BibtexRun {
                folders: BuildFolders {
                    project_dir: project.path(),
                    compile_dir: project.path(),
                    out_dir: &project.path().join("build"),
                },
                before: &BuildBefore::default(),
                stem: "job",
                fails_build: false,
                engine_output: &engine_output,
            },
            &log,
        );
        assert!(findings.diagnostics.is_empty());
        assert!(findings.errors.is_empty());
    }

    #[test]
    fn a_path_printed_from_the_build_folder_becomes_the_project_path() {
        let blg = concat!(
            "This is BibTeX, Version 0.99d (TeX Live 2025)\n",
            "Warning--I'm ignoring knuth84's extra \"year\" field\n",
            "--line 4 of file ../bib/refs.bib\n",
        );
        let project = project(&[("bib/refs.bib", ""), ("build/job.blg", blg)]);
        let findings = bibtex_findings(
            BibtexRun {
                folders: BuildFolders {
                    project_dir: project.path(),
                    compile_dir: &project.path().join("build"),
                    out_dir: &project.path().join("build"),
                },
                before: &BuildBefore::default(),
                stem: "job",
                fails_build: true,
                engine_output: "",
            },
            READS_BBL,
        );
        assert!(findings.errors.is_empty());
        assert_eq!(
            rows(&findings),
            [(
                LogSeverity::Warning,
                Some("bib/refs.bib"),
                Some(4),
                "I'm ignoring knuth84's extra \"year\" field"
            )]
        );
    }

    #[test]
    fn a_citation_with_no_entry_is_listed_only_when_latex_did_not_report_it() {
        let blg = concat!(
            "This is BibTeX, Version 0.99d (TeX Live 2025)\n",
            "Warning--I didn't find a database entry for \"cited\"\n",
            "Warning--I didn't find a database entry for \"listed\"\n",
        );
        let project = project(&[("build/job.blg", blg)]);
        let findings = bibtex_findings(
            BibtexRun {
                folders: BuildFolders {
                    project_dir: project.path(),
                    compile_dir: project.path(),
                    out_dir: &project.path().join("build"),
                },
                before: &BuildBefore::default(),
                stem: "job",
                fails_build: false,
                engine_output: "",
            },
            "(./build/job.bbl)\nLaTeX Warning: Citation `cited' on page 1 undefined on input line 5.\n",
        );
        assert_eq!(findings.diagnostics.len(), 1);
        assert_eq!(
            findings.diagnostics[0].category,
            LogCategory::UndefinedCitation
        );
        assert_eq!(
            findings.diagnostics[0].message,
            "No bib entry found for 'listed'"
        );
    }
}
