use std::path::{Path, PathBuf};

use oleafly_core::weave::{
    code_failure, has_code, printed_errors, with_source_lines, without_running, woven_dir,
    woven_tex, LineMap, Weaver, WOVEN_TEX,
};
use oleafly_core::LogDiagnostic;

use super::{
    append_bounded, coded_compile_card, quarto, run_external_with_environment, CompileError,
    CompileOptions, CompileRequest, EngineCompileSpec, EngineEnvironment,
};

const MAX_SOURCE_BYTES: u64 = 16 * 1024 * 1024;
const FAILED_CODE: &str = "notebook.weave_failed";
const PRINTED_CODE: &str = "notebook.weave_error_printed";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct WeaveJob {
    weaver: Weaver,
    source: PathBuf,
    main_document: String,
    run: bool,
}

pub(super) struct Woven {
    pub log: String,
    pub failure: Option<(CompileError, Option<i32>)>,
    pub notes: Vec<CompileError>,
    pub places: WovenPlaces,
}

#[derive(Debug, Clone, Default)]
pub(super) struct WovenPlaces {
    main_document: String,
    source: PathBuf,
    map: LineMap,
}

pub(super) fn job_for(
    main_document: &str,
    project_dir: &Path,
    options: &CompileOptions,
) -> Option<WeaveJob> {
    let weaver = Weaver::of(main_document)?;
    let own_steps = options
        .latex_recipe
        .as_ref()
        .is_some_and(|recipe| recipe.runs_steps());
    (!own_steps).then(|| WeaveJob {
        weaver,
        source: project_dir.join(main_document),
        main_document: main_document.to_owned(),
        run: options.allow_shell_escape,
    })
}

/// Lets TeX find the figures the code drew, which sit beside the woven file.
pub(super) fn find_figures(mut spec: EngineCompileSpec) -> EngineCompileSpec {
    if spec.environment.weave.is_none() {
        return spec;
    }
    let folder = woven_dir(&spec.artifacts.output_dir);
    if let Some(entry) = oleafly_core::tex_search_folder(&folder, &spec.working_dir) {
        spec.environment.search_first("TEXINPUTS", &entry);
    }
    spec
}

/// What the code printed goes in front, and only here: R marks its messages with
/// `!`, which reads like a TeX error.
pub(super) fn log_after_code(code_log: String, log: String) -> String {
    if code_log.is_empty() {
        return log;
    }
    let mut whole = code_log;
    append_bounded(&mut whole, log.as_bytes());
    whole
}

fn missing_program(weaver: Weaver) -> CompileError {
    let (code, program) = match weaver {
        Weaver::Knitr => ("notebook.weave_r_missing", "R"),
        Weaver::Julia => ("notebook.weave_julia_missing", "Julia"),
    };
    coded_compile_card(
        code,
        format!("This document has {program} code, and Oleafly can't find {program}."),
        &[],
    )
}

fn failed(job: &WeaveJob, request: &CompileRequest<'_>, log: &str) -> CompileError {
    let found = code_failure(log);
    let message = found
        .as_ref()
        .map(|failure| failure.message.clone())
        .filter(|message| !message.is_empty())
        .unwrap_or_else(|| "The code in this document stopped before the PDF was built.".into());
    let mut card = match quarto::missing_r_package(&message) {
        Some(package) if job.weaver == Weaver::Knitr => coded_compile_card(
            "notebook.r_package_missing",
            message,
            &[("package", package)],
        ),
        _ => coded_compile_card(FAILED_CODE, message, &[]),
    };
    if let Some(line) = found.as_ref().and_then(|failure| failure.line) {
        let named = found.and_then(|failure| failure.file);
        card.file = Some(place_of(job, request.project_dir, named.as_deref()));
        card.line = Some(line);
    }
    card
}

fn place_of(job: &WeaveJob, project_dir: &Path, named: Option<&str>) -> String {
    let folder = job.source.parent().unwrap_or(project_dir);
    named
        .map(|name| folder.join(name))
        .filter(|path| path.is_file())
        .and_then(|path| {
            let root = oleafly_core::plain_path(project_dir);
            let path = oleafly_core::plain_path(&path);
            path.strip_prefix(root).map(oleafly_core::slash_path).ok()
        })
        .unwrap_or_else(|| job.main_document.clone())
}

fn printed(places: &WovenPlaces, woven: &str) -> Vec<CompileError> {
    printed_errors(woven)
        .into_iter()
        .take(20)
        .map(|(line, message)| {
            let mut card = coded_compile_card(PRINTED_CODE, message, &[]);
            card.kind = "warning".into();
            card.file = Some(places.main_document.clone());
            card.line = Some(places.map.source_line(line));
            card
        })
        .collect()
}

fn skipped() -> CompileError {
    CompileError {
        message: "Code chunks were shown but not run, because code is off for this project.".into(),
        kind: "warning".into(),
        code: Some(quarto::CODE_SKIPPED_CODE.into()),
        ..CompileError::default()
    }
}

fn read_text(path: &Path) -> Result<String, String> {
    let length = std::fs::metadata(path)
        .map_err(|error| format!("failed to read {}: {error}", path.display()))?
        .len();
    if length > MAX_SOURCE_BYTES {
        return Err(format!("{} is too large to build.", path.display()));
    }
    let bytes = std::fs::read(path)
        .map_err(|error| format!("failed to read {}: {error}", path.display()))?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).to_owned())
}

fn write_text(path: &Path, text: &str) -> Result<(), String> {
    oleafly_core::atomic::write_owned_file(path, text.as_bytes())
        .map_err(|error| format!("failed to write {}: {error}", path.display()))
}

fn argument(path: &Path) -> String {
    let text = oleafly_core::plain_path(path)
        .to_string_lossy()
        .into_owned();
    if cfg!(windows) {
        text.replace('\\', "/")
    } else {
        text
    }
}

fn program_for(weaver: Weaver) -> Option<PathBuf> {
    match weaver {
        Weaver::Knitr => crate::notebook_toolchain::rscript(),
        Weaver::Julia => crate::notebook_toolchain::julia(),
    }
}

pub(super) async fn weave(
    request: &CompileRequest<'_>,
    spec: &EngineCompileSpec,
    job: &WeaveJob,
) -> Result<Woven, String> {
    let out_dir = spec.artifacts.output_dir.clone();
    let folder = woven_dir(&out_dir);
    let output = woven_tex(&out_dir);
    tokio::fs::create_dir_all(&folder)
        .await
        .map_err(|error| format!("failed to create {}: {error}", folder.display()))?;
    let source = read_text(&job.source)?;
    let mut woven = Woven {
        log: String::new(),
        failure: None,
        notes: Vec::new(),
        places: WovenPlaces {
            main_document: job.main_document.clone(),
            source: job.source.clone(),
            map: LineMap::same(source.lines().count()),
        },
    };
    if !job.run || !has_code(&source) {
        if has_code(&source) {
            woven.notes.push(skipped());
        }
        write_text(&output, &without_running(&source))?;
        return Ok(woven);
    }
    let Some(program) = program_for(job.weaver) else {
        woven.failure = Some((missing_program(job.weaver), None));
        return Ok(woven);
    };
    let script = folder.join(job.weaver.script_name());
    write_text(&script, job.weaver.script())?;
    match tokio::fs::remove_file(&output).await {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("failed to clear {}: {error}", output.display()))
        }
        _ => {}
    }
    let heading = format!("[Oleafly] Running the code in {}\n", job.main_document);
    request.log.emit(&heading);
    append_bounded(&mut woven.log, heading.as_bytes());
    let arguments = [&script, &job.source, &output, &folder].map(|path| argument(path));
    let environment = EngineEnvironment::default()
        .with_time_limit(oleafly_core::compile_limit::NOTEBOOK_TIME_LIMIT)
        .with_project_root(request.project_dir);
    let (log, exit_code) = run_external_with_environment(
        &request.log,
        &program,
        &arguments,
        job.source.parent().unwrap_or(request.project_dir),
        request.cancel,
        &environment,
    )
    .await?;
    append_bounded(&mut woven.log, log.as_bytes());
    append_bounded(&mut woven.log, b"\n");
    if exit_code != Some(0) || !output.is_file() {
        woven.failure = Some((failed(job, request, &log), exit_code));
        return Ok(woven);
    }
    let made = read_text(&output)?;
    woven.places.map = LineMap::between(&source, &made);
    woven.notes = printed(&woven.places, &made);
    Ok(woven)
}

impl WovenPlaces {
    pub(super) fn move_synctex(&self, spec: &EngineCompileSpec) -> Result<(), String> {
        use std::io::Write;
        let Some(path) = &spec.artifacts.synctex else {
            return Ok(());
        };
        let Ok(text) = oleafly_doctools::synctex::read_synctex(&spec.artifacts.output_dir) else {
            return Ok(());
        };
        let Some(moved) = with_source_lines(&text, &self.source.to_string_lossy(), &self.map)
        else {
            return Ok(());
        };
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        let zipped = encoder
            .write_all(moved.as_bytes())
            .and_then(|()| encoder.finish())
            .map_err(|error| format!("failed to pack SyncTeX data: {error}"))?;
        oleafly_core::atomic::write_owned_file(path, &zipped)
            .map_err(|error| format!("failed to update {}: {error}", path.display()))
    }

    fn source_place(&self, file: Option<&str>, line: Option<u32>) -> Option<Option<u32>> {
        let name = file?.trim_matches('"').rsplit(['/', '\\']).next()?;
        (name == WOVEN_TEX || Some(name) == WOVEN_TEX.strip_suffix(".tex"))
            .then(|| line.map(|line| self.map.source_line(line)))
    }

    pub(super) fn move_places(
        &self,
        errors: &mut [CompileError],
        diagnostics: &mut [LogDiagnostic],
    ) {
        for error in errors {
            if let Some(line) = self.source_place(error.file.as_deref(), error.line) {
                error.file = Some(self.main_document.clone());
                error.line = line;
            }
        }
        for row in diagnostics {
            if let Some(line) = self.source_place(row.file.as_deref(), row.line) {
                row.file = Some(format!("./{}", self.main_document));
                row.line = line;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn places() -> WovenPlaces {
        WovenPlaces {
            main_document: "paper/main.Rnw".into(),
            source: PathBuf::from("/p/paper/main.Rnw"),
            map: LineMap::between("a\nb\n", "% added\na\nb\n"),
        }
    }

    #[test]
    fn places_in_the_woven_file_move_to_the_document() {
        let mut errors = vec![
            CompileError {
                file: Some("/out/woven/oleafly-woven.tex".into()),
                line: Some(3),
                ..CompileError::default()
            },
            CompileError {
                file: Some("chapters/one.tex".into()),
                line: Some(3),
                ..CompileError::default()
            },
        ];
        places().move_places(&mut errors, &mut []);
        assert_eq!(errors[0].file.as_deref(), Some("paper/main.Rnw"));
        assert_eq!(errors[0].line, Some(2));
        assert_eq!(errors[1].file.as_deref(), Some("chapters/one.tex"));
        assert_eq!(errors[1].line, Some(3));
    }

    async fn spec(
        engine: super::super::DocumentEngineId,
        project: &Path,
        out: &Path,
        main_document: &str,
        options: CompileOptions,
    ) -> EngineCompileSpec {
        let target = super::super::CompileTarget::Main { main_document };
        let spec = super::super::prepare_compile_spec(
            engine,
            out.to_owned(),
            project.to_owned(),
            target,
            options.clone(),
        )
        .await
        .unwrap();
        super::super::with_latex_recipe(spec, main_document, project, &options).unwrap()
    }

    #[tokio::test]
    async fn tectonic_reads_the_woven_file_and_finds_its_figures() {
        let project = tempfile::tempdir().unwrap();
        std::fs::write(project.path().join("main.Rnw"), "x").unwrap();
        let out = project.path().join(".oleafly/build");
        std::fs::create_dir_all(&out).unwrap();
        let engine = super::super::DocumentEngineId::Latex;
        let options = CompileOptions::default();
        let woven = spec(engine, project.path(), &out, "main.Rnw", options.clone()).await;
        let super::super::EngineInput::Generated { content, .. } = &woven.input else {
            panic!("no entry file");
        };
        assert!(content.contains("oleafly-woven.tex"), "{content}");
        assert!(!content.contains("main.Rnw"), "{content}");
        let folder = format!("search-path={}", out.join("woven").to_string_lossy());
        let first = woven
            .args
            .iter()
            .find(|argument| argument.starts_with("search-path="));
        assert_eq!(first, Some(&folder));
        assert!(!woven.environment.weave.as_ref().unwrap().run);
        std::fs::write(project.path().join("main.tex"), "x").unwrap();
        let plain = spec(engine, project.path(), &out, "main.tex", options).await;
        assert!(plain.environment.weave.is_none());
        assert!(!plain.args.contains(&folder));
    }

    #[test]
    fn only_a_document_with_code_makes_a_job() {
        let project = Path::new("project");
        let options = CompileOptions {
            allow_shell_escape: true,
            ..CompileOptions::default()
        };
        let job = job_for("paper.Rnw", project, &options).unwrap();
        assert_eq!((job.weaver, job.run), (Weaver::Knitr, true));
        assert_eq!(
            job_for("paper.jnw", project, &options).unwrap().weaver,
            Weaver::Julia
        );
        assert_eq!(job_for("paper.tex", project, &options), None);
        let steps = CompileOptions {
            latex_recipe: Some(std::sync::Arc::new(
                oleafly_core::latex_build::LatexRecipe {
                    use_steps: true,
                    steps: vec!["make".into()],
                    ..Default::default()
                },
            )),
            ..options
        };
        assert_eq!(job_for("paper.Rnw", project, &steps), None);
    }

    #[test]
    fn a_failure_is_placed_in_the_file_that_holds_the_code() {
        let project = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(project.path().join("paper/parts")).unwrap();
        std::fs::write(project.path().join("paper/main.Rnw"), "").unwrap();
        std::fs::write(project.path().join("paper/parts/one.Rnw"), "").unwrap();
        let job = WeaveJob {
            weaver: Weaver::Knitr,
            source: project.path().join("paper/main.Rnw"),
            main_document: "paper/main.Rnw".into(),
            run: true,
        };
        let place = |named| place_of(&job, project.path(), named);
        assert_eq!(place(Some("parts/one.Rnw")), "paper/parts/one.Rnw");
        assert_eq!(place(Some("main.Rnw")), "paper/main.Rnw");
        assert_eq!(place(Some("gone.Rnw")), "paper/main.Rnw");
        assert_eq!(place(None), "paper/main.Rnw");
        let absolute = project.path().join("paper/parts/one.Rnw");
        assert_eq!(
            place(Some(&absolute.to_string_lossy())),
            "paper/parts/one.Rnw"
        );
    }
}
