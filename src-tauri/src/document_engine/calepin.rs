use std::collections::BTreeMap;
use std::path::Path;

use super::quarto::{
    missing_python_module, missing_r_package, pip_name, reject_project_local, strip_ansi,
    PYTHON_MODULE_CODE, R_PACKAGE_CODE,
};
use super::{
    CompileError, CompileOptions, CompileTarget, CompilerPrerequisite, ConversionExport,
    DocumentEngine, DocumentEngineId, EngineArtifacts, EngineCapabilities, EngineCompileSpec,
    EngineEnvironment, EngineExecutable, EngineFeature, EngineInput, FormattingProfile,
    SourcePreflightProfile, TemplateKind, TYPST_ENGINE,
};
use crate::app_error::AppError;
use crate::notebook_toolchain::NotebookTool;

pub(super) struct CalepinEngine;
pub(super) static CALEPIN_ENGINE: CalepinEngine = CalepinEngine;

pub(crate) const STORED_RESULTS_CODE: &str = "notebook.stored_results";
pub(super) const SETUP_CODES: [&str; 4] = [
    NEEDS_TYPST_CODE,
    CHUNK_SKIPPED_CODE,
    NEEDS_JUPYTER_CODE,
    R_FIGURE_DEVICE_CODE,
];
const NEEDS_TYPST_CODE: &str = "notebook.calepin_needs_typst";
const CHUNK_SKIPPED_CODE: &str = "notebook.calepin_chunk_skipped";
const NEEDS_JUPYTER_CODE: &str = "notebook.calepin_needs_jupyter";
const R_FIGURE_DEVICE_CODE: &str = "notebook.calepin_r_figure_device";
const MISSING_RESULT_CODE: &str = "notebook.calepin_result_missing";
const MISSING_RESULT: &str = "calepin results do not contain label `";
const MISSING_RESULT_EXPLANATION: &str =
    "Calepin has no stored result for this chunk, because it was added or renamed after code last ran. Allow code in this project and compile once, or remove the chunk.";
const TRACEBACK: &str = "Traceback (most recent call last):";
const SOURCE_LIMIT: u64 = 8 * 1024 * 1024;
const MATCHING_CONTEXT: usize = 3;
const RUNTIME_DIRECTORY: &str = ".calepin";
const RUNTIME_FILE: &str = "calepin.typ";
const RESULTS_FILE: &str = "results.json";
const MAX_INPUT_ENTRIES: usize = 20_000;
const MAX_ERRORS: usize = 200;

impl DocumentEngine for CalepinEngine {
    fn id(&self) -> DocumentEngineId {
        DocumentEngineId::Calepin
    }

    fn capabilities(&self) -> EngineCapabilities {
        EngineCapabilities {
            produces_pdf: true,
            supports_synctex: false,
            supports_offline: false,
            supports_isolated_compile: false,
            formatting_profile: FormattingProfile::Typst,
            source_preflight_profile: SourcePreflightProfile::None,
            features: &[EngineFeature::Citations, EngineFeature::DocumentIndex],
            conversion_exports: &[ConversionExport::Html],
            template_kinds: &[TemplateKind::Document],
            compiler_prerequisite: Some(CompilerPrerequisite::Calepin),
        }
    }

    fn accepts_metadata_name(&self, name: &str) -> bool {
        name.trim().eq_ignore_ascii_case("calepin")
    }

    fn source_extensions(&self) -> &'static [&'static str] {
        &["typ"]
    }

    fn accepts_main_document(&self, main_document: &str) -> bool {
        Path::new(main_document)
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("typ"))
    }

    fn artifacts(&self, out_dir: &Path, _target: CompileTarget<'_>) -> EngineArtifacts {
        EngineArtifacts {
            output_dir: out_dir.to_owned(),
            pdf: Some(out_dir.join(format!("{}.pdf", crate::paths::ENTRY_STEM))),
            log: None,
            synctex: None,
            html: None,
        }
    }

    fn compile_spec(
        &self,
        out_dir: &Path,
        project_dir: &Path,
        target: CompileTarget<'_>,
        options: CompileOptions,
    ) -> Result<EngineCompileSpec, String> {
        let CompileTarget::Main { main_document } = target else {
            return Err("Calepin does not support isolated compilation".into());
        };
        if !options.allow_shell_escape {
            if has_stored_results(project_dir, main_document) {
                return TYPST_ENGINE.compile_spec(
                    out_dir,
                    project_dir,
                    target,
                    CompileOptions {
                        typst: None,
                        typst_packages: None,
                        typst_settings: None,
                        whole_project: false,
                        ..options
                    },
                );
            }
            return Err(AppError::new("notebook.code_needed")
                .param("engine", NotebookTool::Calepin.label())
                .into());
        }
        let artifacts = self.artifacts(out_dir, target);
        let output = artifacts
            .pdf
            .clone()
            .ok_or_else(|| "Calepin PDF artifact was not declared".to_string())?;
        calepin_spec(
            project_dir,
            main_document,
            &output,
            "pdf",
            artifacts,
            options.source_date_epoch,
        )
    }

    fn parse_errors(&self, log: &str) -> Vec<CompileError> {
        parse_calepin_log(log)
    }

    fn compile_notes(
        &self,
        spec: &EngineCompileSpec,
        options: &CompileOptions,
        _log: &str,
    ) -> Vec<CompileError> {
        if options.allow_shell_escape
            || !matches!(spec.executable, EngineExecutable::BundledSidecar("typst"))
        {
            return Vec::new();
        }
        vec![CompileError {
            message: "Code is off for this project, so the document shows the results Calepin stored the last time it ran.".into(),
            kind: "warning".into(),
            code: Some(STORED_RESULTS_CODE.into()),
            ..CompileError::default()
        }]
    }
}

pub(super) fn calepin_spec(
    project_dir: &Path,
    main_document: &str,
    output: &Path,
    format: &str,
    artifacts: EngineArtifacts,
    source_date_epoch: Option<u64>,
) -> Result<EngineCompileSpec, String> {
    let calepin = crate::notebook_toolchain::find_tool(NotebookTool::Calepin)
        .ok_or_else(|| String::from(AppError::new(NotebookTool::Calepin.missing_code())))?;
    reject_project_local(&calepin, project_dir)?;
    let input = project_dir.join(main_document);
    let typst = super::resolve_bundled_sidecar("typst").ok();
    let rscript = crate::notebook_toolchain::rscript();
    let mut args = calepin_args(&input, output, format, typst.as_deref(), rscript.as_deref());
    if chunk_inputs_changed(project_dir, main_document) {
        args.push("--force".to_owned());
    }
    let mut environment = EngineEnvironment::inherited(source_date_epoch)
        .with_time_limit(oleafly_core::compile_limit::NOTEBOOK_TIME_LIMIT)
        .with_variable("CALEPIN_PROGRESS", "plain".to_owned())
        .with_variable("NO_COLOR", "1".to_owned());
    for (name, value) in crate::notebook_toolchain::calepin_runtime_variables(project_dir) {
        environment = environment.with_variable(name, value);
    }
    Ok(EngineCompileSpec {
        executable: EngineExecutable::ExternalPath(calepin),
        args,
        input: EngineInput::Direct(input),
        artifacts,
        working_dir: project_dir.to_owned(),
        environment,
    })
}

fn notebook_state(project_dir: &Path, main_document: &str) -> std::path::PathBuf {
    Path::new(main_document)
        .with_extension("")
        .components()
        .fold(project_dir.join(RUNTIME_DIRECTORY), |path, component| {
            path.join(component)
        })
}

pub(crate) fn has_stored_results(project_dir: &Path, main_document: &str) -> bool {
    project_dir
        .join(RUNTIME_DIRECTORY)
        .join(RUNTIME_FILE)
        .is_file()
        || notebook_state(project_dir, main_document)
            .join(RUNTIME_FILE)
            .is_file()
}

fn may_feed_a_chunk(name: &std::ffi::OsStr) -> bool {
    let name = name.to_string_lossy();
    let extension = Path::new(name.as_ref())
        .extension()
        .and_then(std::ffi::OsStr::to_str)
        .unwrap_or_default();
    !name.starts_with('.')
        && name != crate::project_location::MANIFEST_FILE
        && !extension.eq_ignore_ascii_case("typ")
        && !extension.eq_ignore_ascii_case("pdf")
}

fn chunk_inputs_changed(project_dir: &Path, main_document: &str) -> bool {
    let Ok(ran) = std::fs::metadata(notebook_state(project_dir, main_document).join(RESULTS_FILE))
        .and_then(|metadata| metadata.modified())
    else {
        return false;
    };
    let mut pending = vec![project_dir.to_path_buf()];
    let mut seen = 0;
    while let Some(directory) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries.flatten() {
            seen += 1;
            if seen > MAX_INPUT_ENTRIES {
                return false;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let name = entry.file_name();
            if kind.is_dir() {
                if !oleafly_core::is_skipped_scan_directory(&name) {
                    pending.push(entry.path());
                }
            } else if kind.is_file()
                && may_feed_a_chunk(&name)
                && entry
                    .metadata()
                    .and_then(|metadata| metadata.modified())
                    .is_ok_and(|modified| modified > ran)
            {
                return true;
            }
        }
    }
    false
}

fn setting(key: &str, path: &Path) -> String {
    let text = oleafly_core::plain_path(path)
        .to_string_lossy()
        .into_owned();
    if text.contains('\'') {
        format!("{key}={text}")
    } else {
        format!("{key}='{text}'")
    }
}

pub(crate) fn calepin_args(
    input: &Path,
    output: &Path,
    format: &str,
    typst: Option<&Path>,
    rscript: Option<&Path>,
) -> Vec<String> {
    let mut args = vec![
        "compile".to_owned(),
        oleafly_core::plain_path(input)
            .to_string_lossy()
            .into_owned(),
        oleafly_core::plain_path(output)
            .to_string_lossy()
            .into_owned(),
        "--format".to_owned(),
        format.to_owned(),
    ];
    for (key, path) in [
        ("executables.typst", typst),
        ("executables.rscript", rscript),
    ] {
        if let Some(path) = path {
            args.push("--set".to_owned());
            args.push(setting(key, path));
        }
    }
    args
}

fn jupyter_client_install() -> &'static str {
    if cfg!(windows) {
        "python -m pip install jupyter_client"
    } else {
        "python3 -m pip install jupyter_client"
    }
}

fn calepin_explanation(message: &str) -> Option<(&'static str, String)> {
    let lower = message.to_ascii_lowercase();
    if lower.contains("requires typst") {
        return Some((NEEDS_TYPST_CODE, "Calepin needs Typst 0.15 or newer. Oleafly passes its own Typst to Calepin, so update Oleafly or install a newer Typst.".to_owned()));
    }
    if lower.contains("did not run") {
        return Some((CHUNK_SKIPPED_CODE, "The language for this chunk is not installed, or Calepin could not find it. Install R, Python or the Jupyter kernel the chunk names, then compile again.".to_owned()));
    }
    if lower.contains("called without an open graphics device") {
        return Some((R_FIGURE_DEVICE_CODE, "R couldn't open its figure device. On a Mac, R draws SVG figures through cairo, which needs XQuartz. Set fig-device-format: \"png\" in #calepin.setup(...), or install XQuartz, then compile again.".to_owned()));
    }
    if lower.contains("jupyter_client") {
        return Some((
            NEEDS_JUPYTER_CODE,
            format!(
                "Chunks in languages other than R and Python need Jupyter. Install it with {}.",
                jupyter_client_install()
            ),
        ));
    }
    None
}

fn package_need(message: &str) -> Option<(&'static str, BTreeMap<String, String>)> {
    if let Some(module) = missing_python_module(message) {
        let params = BTreeMap::from([
            ("package".to_owned(), pip_name(&module)),
            ("module".to_owned(), module),
        ]);
        return Some((PYTHON_MODULE_CODE, params));
    }
    missing_r_package(message).map(|package| {
        (
            R_PACKAGE_CODE,
            BTreeMap::from([("package".to_owned(), package)]),
        )
    })
}

fn chunk_error(message: String, kind: &str) -> CompileError {
    if let Some((code, explanation)) = calepin_explanation(&message) {
        let params = if code == NEEDS_JUPYTER_CODE {
            BTreeMap::from([("command".to_owned(), jupyter_client_install().to_owned())])
        } else {
            BTreeMap::new()
        };
        return CompileError {
            explanation: Some(explanation),
            code: Some(code.to_owned()),
            params,
            message,
            kind: kind.to_owned(),
            ..CompileError::default()
        };
    }
    let (code, params) = package_need(&message).unzip();
    CompileError {
        code: code.map(str::to_owned),
        params: params.unwrap_or_default(),
        message,
        kind: kind.to_owned(),
        ..CompileError::default()
    }
}

fn with_exception(message: &str, lines: &[&str], index: usize) -> String {
    let Some(head) = message.strip_suffix(TRACEBACK) else {
        return message.to_owned();
    };
    let exception = lines[index + 1..]
        .iter()
        .take_while(|line| {
            let trimmed = line.trim();
            !trimmed.is_empty()
                && !trimmed.starts_with("Error:")
                && !trimmed.starts_with("Warning:")
                && !trimmed.starts_with('[')
        })
        .filter(|line| !line.starts_with(char::is_whitespace))
        .last();
    match exception {
        Some(exception) => format!("{}{}", head, exception.trim()),
        None => message.to_owned(),
    }
}

pub(crate) fn parse_calepin_log(log: &str) -> Vec<CompileError> {
    let plain: String = log.lines().map(strip_ansi).collect::<Vec<_>>().join("\n");
    let mut errors = super::typst_diagnostics::parse_typst_errors(&plain);
    let lines: Vec<&str> = plain.lines().collect();
    for (index, line) in lines.iter().enumerate() {
        if errors.len() >= MAX_ERRORS {
            break;
        }
        let trimmed = line.trim();
        if let Some(message) = trimmed.strip_prefix("Error:") {
            let message = message.trim();
            if message.is_empty() || message.eq_ignore_ascii_case("typst compile failed:") {
                continue;
            }
            errors.push(chunk_error(with_exception(message, &lines, index), "error"));
        } else if let Some(message) = trimmed.strip_prefix("Warning:") {
            let message = message.trim();
            if !message.is_empty() {
                errors.push(chunk_error(message.to_owned(), "warning"));
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    errors.retain(|error| seen.insert((error.kind.clone(), error.message.clone(), error.line)));
    errors.sort_by_key(|error| error.kind != "error");
    errors
}

fn file_lines(path: &Path) -> Option<Vec<String>> {
    let read = oleafly_core::read_bounded(path, SOURCE_LIMIT).filter(|read| read.complete)?;
    Some(read.lossy_text().lines().map(str::to_owned).collect())
}

fn missing_result_label(message: &str) -> Option<&str> {
    let (_, rest) = message.split_once(MISSING_RESULT)?;
    rest.split_once('`').map(|(label, _)| label)
}

fn fence_ticks(line: &str) -> usize {
    line.trim_start()
        .chars()
        .take_while(|tick| *tick == '`')
        .count()
}

fn chunk_label(line: &str) -> Option<&str> {
    let label = line
        .trim_start()
        .strip_prefix("#|")?
        .trim_start()
        .strip_prefix("label")?
        .trim_start()
        .strip_prefix(':')?
        .trim()
        .trim_matches(['"', '\'']);
    (!label.is_empty()).then_some(label)
}

fn chunk_line(source: &[String], label: &str) -> Option<u32> {
    let number = label
        .strip_prefix("chunk-")
        .and_then(|number| number.parse::<usize>().ok());
    let mut counted = 0;
    let mut index = 0;
    while index < source.len() {
        let ticks = fence_ticks(&source[index]);
        if ticks < 3 {
            index += 1;
            continue;
        }
        let opening = index;
        let language = source[index].trim_start()[ticks..].trim().to_owned();
        let mut named = None;
        index += 1;
        while index < source.len()
            && !(fence_ticks(&source[index]) >= ticks
                && source[index].trim().chars().all(|tick| tick == '`'))
        {
            named = named.or_else(|| chunk_label(&source[index]).map(str::to_owned));
            index += 1;
        }
        index += 1;
        if language.is_empty() {
            continue;
        }
        let found = match (named.as_deref(), number) {
            (Some(name), _) => name == label,
            (None, Some(number)) => {
                counted += 1;
                counted == number
            }
            (None, None) => false,
        };
        if found {
            return u32::try_from(opening + 1).ok();
        }
    }
    None
}

fn matching_context(wrapper: &[String], at: usize, source: &[String], index: usize) -> usize {
    (1..=MATCHING_CONTEXT)
        .map(|distance| {
            let before = at
                .checked_sub(distance)
                .zip(index.checked_sub(distance))
                .is_some_and(|(from, to)| wrapper[from] == source[to]);
            let after = wrapper
                .get(at + distance)
                .zip(source.get(index + distance))
                .is_some_and(|(from, to)| from == to);
            usize::from(before) + usize::from(after)
        })
        .sum()
}

fn source_line_for(wrapper: &[String], source: &[String], line: u32) -> Option<u32> {
    let at = usize::try_from(line).ok()?.checked_sub(1)?;
    let text = wrapper.get(at)?;
    let mut best: Option<(usize, usize)> = None;
    let mut tied = false;
    for (index, candidate) in source.iter().enumerate() {
        if candidate != text {
            continue;
        }
        let score = matching_context(wrapper, at, source, index);
        match best {
            Some((_, top)) if top > score => {}
            Some((_, top)) if top == score => tied = true,
            _ => {
                best = Some((index, score));
                tied = false;
            }
        }
    }
    best.filter(|_| !tied)
        .and_then(|(index, _)| u32::try_from(index + 1).ok())
}

fn in_calepin_files(file: &str) -> bool {
    let file = file.trim_start_matches('/');
    file.starts_with(".calepin/")
        || Path::new(file)
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .is_some_and(oleafly_core::exclude::is_calepin_entry_name)
}

pub(super) fn place_errors(
    project_dir: &Path,
    main_document: Option<&str>,
    errors: &mut [CompileError],
) {
    let Some(main_document) = main_document else {
        return;
    };
    let mut source: Option<Option<Vec<String>>> = None;
    for error in errors.iter_mut() {
        let missing = missing_result_label(&error.message).map(str::to_owned);
        let wrapper = error.file.clone().filter(|file| in_calepin_files(file));
        if missing.is_none() && wrapper.is_none() {
            continue;
        }
        let lines = source
            .get_or_insert_with(|| file_lines(&project_dir.join(main_document)))
            .as_deref();
        let line = match (missing.as_deref(), wrapper.as_deref()) {
            (Some(label), _) => lines.and_then(|lines| chunk_line(lines, label)),
            (None, Some(file)) => error.line.and_then(|line| {
                let wrapper = file_lines(&project_dir.join(file.trim_start_matches('/')))?;
                source_line_for(&wrapper, lines?, line)
            }),
            (None, None) => None,
        };
        if missing.is_some() {
            error.code = Some(MISSING_RESULT_CODE.to_owned());
            error.explanation = Some(MISSING_RESULT_EXPLANATION.to_owned());
        }
        if missing.is_some() || line.is_none() {
            error.column = None;
            error.end_column = None;
        }
        error.file = line.map(|_| main_document.to_owned());
        error.line = line;
        error.source_line = None;
        error.trace.retain(|point| !in_calepin_files(&point.file));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_python_traceback_gives_its_exception_and_an_offer_to_install_the_module() {
        let errors = parse_calepin_log(
            "[run] main.typ: 1 chunk\nError: chunk `chunk-1` failed: Traceback (most recent call last):\n  File \"<chunk>\", line 1, in <module>\n    ~~~^^^\nModuleNotFoundError: No module named 'pandas'\n",
        );
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(
            errors[0].message,
            "chunk `chunk-1` failed: ModuleNotFoundError: No module named 'pandas'"
        );
        assert_eq!(errors[0].code.as_deref(), Some(PYTHON_MODULE_CODE));
        assert_eq!(errors[0].params["package"], "pandas");
        let r = parse_calepin_log(
            "Error: chunk `chunk-2` failed: Error in library(tidyr): there is no package called 'tidyr'\n",
        );
        assert_eq!(r[0].code.as_deref(), Some(R_PACKAGE_CODE));
        assert_eq!(r[0].params["package"], "tidyr");
    }

    #[test]
    fn errors_in_calepins_own_files_point_at_the_document() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        let main = [
            "#import \"/.calepin/calepin.typ\" as calepin",
            "#show: calepin.document",
            "= Peaks",
            "",
            "```python",
            "a = 1",
            "```",
            "",
            "```text",
            "not run",
            "```",
            "",
            "```python",
            "#| label: fig-peaks",
            "b = 2",
            "```",
            "",
            "```",
            "plain",
            "```",
            "",
            "```python",
            "c = 3",
            "```",
            "",
            "See @fig-missing.",
            "",
            "See @fig-missing.",
            "Again.",
        ];
        std::fs::write(root.join("main.typ"), main.join("\n")).unwrap();
        let wrapper: Vec<&str> = ["#let one = 1", "#let two = 2"]
            .into_iter()
            .chain(main[2..].iter().copied())
            .collect();
        std::fs::write(
            root.join(".calepin-entry.main.wrapper.typ"),
            wrapper.join("\n"),
        )
        .unwrap();
        let located = |line: u32| CompileError {
            message: "label `<fig-missing>` does not exist in the document".into(),
            kind: "error".into(),
            file: Some(".calepin-entry.main.wrapper.typ".into()),
            line: Some(line),
            column: Some(5),
            ..CompileError::default()
        };
        let missing = |label: &str| CompileError {
            message: format!("panicked with: calepin results do not contain label `{label}`"),
            kind: "error".into(),
            file: Some(".calepin/runtime/notebook/render.typ".into()),
            line: Some(1039),
            column: Some(5),
            ..CompileError::default()
        };
        let mut errors = vec![
            located(28),
            located(26),
            located(1),
            missing("chunk-3"),
            missing("fig-peaks"),
            missing("chunk-9"),
        ];
        place_errors(root, Some("main.typ"), &mut errors);
        let places: Vec<(Option<&str>, Option<u32>)> = errors
            .iter()
            .map(|error| (error.file.as_deref(), error.line))
            .collect();
        assert_eq!(
            places,
            [
                (Some("main.typ"), Some(28)),
                (Some("main.typ"), Some(26)),
                (None, None),
                (Some("main.typ"), Some(22)),
                (Some("main.typ"), Some(13)),
                (None, None),
            ]
        );
        assert_eq!(errors[0].column, Some(5));
        assert_eq!(errors[3].code.as_deref(), Some(MISSING_RESULT_CODE));
        assert!(errors[3].explanation.is_some());
    }

    #[test]
    fn chunks_run_again_when_a_file_they_may_read_is_newer_than_their_results() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        let at = |name: &str, seconds_ago: u64| {
            let path = root.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, name).unwrap();
            std::fs::File::options()
                .write(true)
                .open(&path)
                .unwrap()
                .set_modified(
                    std::time::SystemTime::now() - std::time::Duration::from_secs(seconds_ago),
                )
                .unwrap();
        };
        at("data/arden-peaks.csv", 600);
        at(".calepin/main/results.json", 300);
        for written_after in [
            "main.typ",
            "chapters/intro.typ",
            "main.pdf",
            ".DS_Store",
            "project.json",
            ".calepin/main/fingerprint.xxh3",
            ".oleafly/build/_oleafly_entry.pdf",
        ] {
            at(written_after, 0);
        }
        assert!(!chunk_inputs_changed(root, "main.typ"));
        assert!(!chunk_inputs_changed(root, "report.typ"));

        at("data/arden-peaks.csv", 0);
        assert!(chunk_inputs_changed(root, "main.typ"));
        at(".calepin/main/results.json", 0);
        assert!(!chunk_inputs_changed(root, "main.typ"));

        at(".calepin/chapters/report/results.json", 300);
        at("figures/gauge.png", 0);
        assert!(chunk_inputs_changed(root, "chapters/report.typ"));
    }

    #[test]
    fn arguments_compile_into_the_build_folder_with_oleaflys_typst() {
        let args = calepin_args(
            Path::new("/work/report.typ"),
            Path::new("/work/build/_oleafly_entry.pdf"),
            "pdf",
            Some(Path::new("/app/typst")),
            Some(Path::new("/usr/local/bin/Rscript")),
        );
        assert_eq!(
            args,
            [
                "compile",
                "/work/report.typ",
                "/work/build/_oleafly_entry.pdf",
                "--format",
                "pdf",
                "--set",
                "executables.typst='/app/typst'",
                "--set",
                "executables.rscript='/usr/local/bin/Rscript'",
            ]
        );
        let bare = calepin_args(
            Path::new("/work/report.typ"),
            Path::new("/work/out.html"),
            "html",
            None,
            None,
        );
        assert_eq!(bare.len(), 5);
        assert_eq!(
            setting("executables.typst", Path::new("/Users/o'neil/typst")),
            "executables.typst=/Users/o'neil/typst"
        );
    }

    #[test]
    fn stored_results_are_found_for_the_generic_and_the_notebook_facade() {
        let directory = tempfile::tempdir().unwrap();
        assert!(!has_stored_results(directory.path(), "report.typ"));
        let facade = directory.path().join(".calepin/chapters/intro");
        std::fs::create_dir_all(&facade).unwrap();
        std::fs::write(facade.join("calepin.typ"), "").unwrap();
        assert!(has_stored_results(directory.path(), "chapters/intro.typ"));
        assert!(!has_stored_results(directory.path(), "report.typ"));
        std::fs::write(directory.path().join(".calepin/calepin.typ"), "").unwrap();
        assert!(has_stored_results(directory.path(), "report.typ"));
    }

    #[test]
    fn calepin_errors_warnings_and_typst_diagnostics_are_parsed() {
        let log = "[render] report.typ -> build/_oleafly_entry.pdf\n\
                   \u{1b}[33mWarning:\u{1b}[0m chunk `chunk-2` using engine `julia` did not run: kernel not found\n\
                   Error: typst compile failed:\n\
                   error: unknown variable: totl\n  \
                   ┌─ report.typ:12:3\n   \
                   │\n\
                   12 │ #totl\n   \
                   │  ^^^^\n\
                   \n\
                   Error: chunk `summary` failed: NameError: name 'x' is not defined\n";
        let errors = parse_calepin_log(log);
        let messages: Vec<&str> = errors.iter().map(|error| error.message.as_str()).collect();
        assert!(messages.contains(&"unknown variable: totl"), "{messages:?}");
        assert!(messages.contains(&"chunk `summary` failed: NameError: name 'x' is not defined"));
        let skipped = errors
            .iter()
            .find(|error| error.message.contains("did not run"))
            .unwrap();
        assert_eq!(skipped.kind, "warning");
        assert!(skipped.explanation.is_some());
        assert_eq!(skipped.code.as_deref(), Some(CHUNK_SKIPPED_CODE));
        let typst = errors
            .iter()
            .find(|error| error.message == "unknown variable: totl")
            .unwrap();
        assert_eq!(typst.line, Some(12));

        let device = parse_calepin_log(
            "[run] main.typ: 5 chunks\nError: chunk `chunk-1` failed: Error in dev.control(displaylist = \"enable\"): dev.control() called without an open graphics device\n",
        );
        assert_eq!(device.len(), 1, "{device:?}");
        assert_eq!(device[0].kind, "error");
        assert_eq!(device[0].code.as_deref(), Some(R_FIGURE_DEVICE_CODE));
        assert!(device[0]
            .explanation
            .as_deref()
            .is_some_and(|text| text.contains("XQuartz") && text.contains("fig-device-format")));
        assert!(!messages.contains(&"typst compile failed:"));
        assert_eq!(errors.last().unwrap().kind, "warning");
    }

    #[test]
    fn setup_hints_carry_codes_and_the_install_command_for_this_system() {
        let errors = parse_calepin_log(
            "Error: this Calepin requires Typst 0.15\nError: jupyter_client is not installed\n",
        );
        let typst = &errors[0];
        assert_eq!(typst.code.as_deref(), Some(NEEDS_TYPST_CODE));
        assert!(typst.params.is_empty());
        let jupyter = &errors[1];
        assert_eq!(jupyter.code.as_deref(), Some(NEEDS_JUPYTER_CODE));
        assert_eq!(jupyter.params["command"], jupyter_client_install());
        assert!(jupyter
            .explanation
            .as_deref()
            .unwrap()
            .contains(jupyter_client_install()));
        assert!(SETUP_CODES.contains(&NEEDS_JUPYTER_CODE));
    }
}
