use super::*;
use oleafly_core::compiler_options::{Compiler, CompilerOptions};
use oleafly_core::latex_build::{build_changed, record_build};

use crate::document_engine::{
    engine_for, prepare_compile_spec, with_latex_recipe, CompileOptions, CompileTarget,
    DocumentEngineId, EngineInput,
};

fn recipe(name: &str) -> LatexRecipe {
    LatexRecipe {
        name: name.into(),
        ..LatexRecipe::default()
    }
}

fn meta(engine: &str, allowed: bool, recipe: LatexRecipe) -> ProjectMeta {
    ProjectMeta {
        engine: engine.into(),
        main_doc: "main.tex".into(),
        allow_shell_escape: allowed,
        latex_build: Some(LatexBuild {
            active: Some(recipe.name.clone()),
            recipes: vec![recipe],
            ..LatexBuild::default()
        }),
        ..ProjectMeta::default()
    }
}

fn code(error: &str) -> String {
    crate::app_error::code(error).unwrap_or_else(|| error.to_owned())
}

fn steps(lines: &[&str]) -> LatexRecipe {
    LatexRecipe {
        use_steps: true,
        steps: lines.iter().map(|line| (*line).to_owned()).collect(),
        ..recipe("Mine")
    }
}

#[test]
fn a_recipe_that_runs_programs_needs_system_tex_and_permission_here() {
    let programs = || LatexRecipe {
        arguments: "-file-line-error".into(),
        ..recipe("Mine")
    };
    let refused = |meta: &ProjectMeta| code(&for_compile(meta).unwrap_err());
    assert_eq!(
        refused(&meta("latex", true, programs())),
        "tex.recipe_needs_system_tex"
    );
    assert_eq!(
        refused(&meta("latexmk", false, programs())),
        "tex.recipe_needs_permission"
    );
    assert!(for_compile(&meta("latexmk", true, programs()))
        .unwrap()
        .is_some());
    let draft = LatexRecipe {
        run_first: r"\def\draft{1}".into(),
        ..recipe("Draft")
    };
    for engine in ["latex", "latexmk"] {
        assert!(for_compile(&meta(engine, false, draft.clone()))
            .unwrap()
            .is_some());
    }
    assert!(for_compile(&meta("latex", false, recipe("Plain")))
        .unwrap()
        .is_none());
}

#[test]
fn a_folder_that_is_not_trusted_goes_back_to_the_standard_build() {
    let mut risky = meta("latexmk", false, steps(&["biber main"]));
    drop_programs(&mut risky);
    assert!(for_compile(&risky).unwrap().is_none());
    assert_eq!(risky.latex_build.unwrap().recipes.len(), 1);
    let mut safe = meta(
        "latex",
        false,
        LatexRecipe {
            run_first: "x".into(),
            ..recipe("Draft")
        },
    );
    drop_programs(&mut safe);
    assert!(for_compile(&safe).unwrap().is_some());
}

#[test]
fn a_review_keeps_only_the_code_that_tex_reads() {
    let both = Arc::new(LatexRecipe {
        run_first: "x".into(),
        use_latexmkrc: true,
        arguments: "-shell-escape".into(),
        ..recipe("Mine")
    });
    let kept = code_only(Some(&both)).unwrap();
    assert_eq!(kept.first_code(), Some("x"));
    assert!(!kept.runs_programs());
    assert!(code_only(Some(&Arc::new(steps(&["biber"])))).is_none());
}

fn args(out: &str, main: &str) -> Vec<String> {
    vec![format!("-outdir={out}"), "-f".into(), main.into()]
}

#[test]
fn latexmk_compiles_a_wrapper_when_code_runs_first() {
    let project = tempfile::tempdir().unwrap();
    let mut args = args(".oleafly/build", "main.tex");
    let content = latexmk_with(
        LatexmkJob {
            args: &mut args,
            working_dir: project.path(),
            project_dir: project.path(),
            flavor: LatexmkFlavor::Pdflatex,
        },
        &LatexRecipe {
            run_first: "\\def\\draft{1} % on".into(),
            ..recipe("Draft")
        },
    )
    .unwrap()
    .unwrap();
    assert_eq!(
        content,
        "\\def\\draft{1} % on\n\\input{\\detokenize{main.tex}}\n"
    );
    assert_eq!(args.last().unwrap(), ".oleafly/build/_oleafly_entry.tex");
}

#[test]
fn the_projects_latexmkrc_is_read_from_the_folder_latexmk_starts_in_first() {
    let project = tempfile::tempdir().unwrap();
    let paper = project.path().join("paper");
    std::fs::create_dir(&paper).unwrap();
    let rc = LatexRecipe {
        use_latexmkrc: true,
        ..recipe("Mine")
    };
    let run = |args: &mut Vec<String>| {
        latexmk_with(
            LatexmkJob {
                args,
                working_dir: &paper,
                project_dir: project.path(),
                flavor: LatexmkFlavor::Lualatex,
            },
            &rc,
        )
    };
    let missing = run(&mut args("out", "main.tex")).unwrap_err();
    assert_eq!(code(&missing), "tex.recipe_no_latexmkrc");

    std::fs::write(project.path().join("latexmkrc"), "").unwrap();
    let mut from_root = args("out", "main.tex");
    run(&mut from_root).unwrap();
    assert_eq!(from_root[0], "-r");
    assert!(from_root[1].ends_with("/latexmkrc"));

    std::fs::write(paper.join(".latexmkrc"), "").unwrap();
    let mut from_paper = args("out", "main.tex");
    run(&mut from_paper).unwrap();
    assert_eq!(from_paper[..3], ["-r", ".latexmkrc", "-lualatex"]);
}

#[test]
fn switching_the_recipe_is_noticed_by_the_next_build() {
    let out = tempfile::tempdir().unwrap();
    let draft = LatexRecipe {
        run_first: "x".into(),
        ..recipe("Draft")
    };
    assert!(!build_changed(out.path(), None, &[]));
    assert!(build_changed(out.path(), Some(&draft), &[]));
    record_build(out.path(), Some(&draft), &[]);
    assert!(!build_changed(out.path(), Some(&draft), &[]));
    assert!(build_changed(out.path(), None, &[]));
    record_build(out.path(), None, &[]);
    assert!(!build_changed(out.path(), None, &[]));

    let options = ["-latexoption=-8bit".to_owned()];
    assert!(build_changed(out.path(), None, &options));
    record_build(out.path(), None, &options);
    assert!(!build_changed(out.path(), None, &options));
    assert!(build_changed(out.path(), Some(&draft), &options));
    assert!(build_changed(out.path(), None, &[]));
}

fn placed(project: &Path, out: &Path, recipe: &LatexRecipe) -> RecipeSteps {
    steps_for(
        recipe,
        BuildPlaces {
            main: project.join("main.tex"),
            out_dir: out.to_owned(),
            project: project.to_owned(),
        },
    )
    .unwrap()
    .unwrap()
}

#[test]
fn the_pdf_is_found_where_the_steps_or_the_recipe_say() {
    let folder = tempfile::tempdir().unwrap();
    let out = folder.path().join("build");
    std::fs::create_dir(&out).unwrap();
    let pdf = out.join("_oleafly_entry.pdf");
    let started = std::time::SystemTime::now();
    let mine = placed(folder.path(), &out, &steps(&["make"]));
    let adopt = |steps: &RecipeSteps, started| {
        adopt_step_output(steps, folder.path(), &pdf, started, false).unwrap()
    };
    assert!(!adopt(&mine, started));

    std::fs::write(folder.path().join("main.pdf"), "beside").unwrap();
    let later = started + std::time::Duration::from_secs(3600);
    assert!(!adopt(&mine, later));
    assert!(adopt(&mine, started));
    assert_eq!(std::fs::read(&pdf).unwrap(), b"beside");

    std::fs::write(out.join("main.pdf"), "built").unwrap();
    std::fs::write(out.join("main.log"), "log").unwrap();
    std::fs::write(out.join("main.synctex.gz"), "sync").unwrap();
    assert!(adopt(&mine, later));
    assert_eq!(std::fs::read(&pdf).unwrap(), b"built");
    assert_eq!(std::fs::read(pdf.with_extension("log")).unwrap(), b"log");
    assert_eq!(
        std::fs::read(pdf.with_extension("synctex.gz")).unwrap(),
        b"sync"
    );

    std::fs::create_dir(folder.path().join("dist")).unwrap();
    std::fs::write(folder.path().join("dist/paper.pdf"), "named").unwrap();
    let named = placed(
        folder.path(),
        &out,
        &LatexRecipe {
            pdf: Some("dist/paper.pdf".into()),
            ..steps(&["make"])
        },
    );
    assert!(adopt(&named, later));
    assert_eq!(std::fs::read(&pdf).unwrap(), b"named");

    let adopt_failed = |steps: &RecipeSteps, started| {
        adopt_step_output(steps, folder.path(), &pdf, started, true).unwrap()
    };
    for recipe in [&mine, &named] {
        assert!(!adopt_failed(recipe, later));
        assert!(adopt_failed(recipe, started));
    }
}

#[test]
fn a_step_program_comes_from_the_project_or_the_search_path() {
    let folder = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let tool = crate::tex_distro::exe("pretend-tool");
    std::fs::write(outside.path().join(&tool), "").unwrap();
    std::fs::write(folder.path().join("build.sh"), "").unwrap();
    let places = BuildPlaces {
        main: folder.path().join("main.tex"),
        out_dir: folder.path().join("build"),
        project: folder.path().to_owned(),
    };
    let find = |line: &str| {
        step_program(
            &BuildStep::parse(line, &places).unwrap(),
            folder.path(),
            folder.path(),
            &outside.path().join("latexmk"),
        )
    };
    assert_eq!(find("pretend-tool x").unwrap(), outside.path().join(&tool));
    assert!(find("./build.sh").unwrap().ends_with("build.sh"));
    assert_eq!(
        code(&find("no-such-tool-here").unwrap_err()),
        "tex.recipe_program_missing"
    );
}

async fn built(
    project: &Path,
    out: &Path,
    recipe: Option<LatexRecipe>,
) -> crate::document_engine::EngineCompileSpec {
    let options = CompileOptions {
        latex_flavor: Some(LatexmkFlavor::Pdflatex),
        allow_shell_escape: true,
        latex_recipe: recipe.map(Arc::new),
        ..CompileOptions::default()
    };
    let spec = prepare_compile_spec(
        DocumentEngineId::Latexmk,
        out.to_owned(),
        project.to_owned(),
        CompileTarget::Main {
            main_document: "main.tex",
        },
        options.clone(),
    )
    .await
    .unwrap();
    with_latex_recipe(spec, "main.tex", project, &options).unwrap()
}

#[ignore = "runs the installed TeX distribution"]
#[tokio::test]
async fn real_latexmk_runs_code_first_reads_the_projects_rc_and_takes_arguments() {
    let folder = tempfile::tempdir().unwrap();
    let project = folder.path();
    let out = project.join("build");
    std::fs::create_dir(&out).unwrap();
    std::fs::write(
        project.join("main.tex"),
        "\\documentclass{article}\\begin{document}\\typeout{MARK \\ifdefined\\draft draft\\else final\\fi}Text\\end{document}\n",
    )
    .unwrap();
    std::fs::write(project.join("latexmkrc"), "print \"RC WAS READ\\n\";\n").unwrap();
    let run = |spec: crate::document_engine::EngineCompileSpec| {
        let out = out.clone();
        async move {
            if let EngineInput::Generated { path, content } = &spec.input {
                std::fs::write(path, content).unwrap();
            }
            let crate::document_engine::EngineExecutable::ExternalPath(latexmk) = &spec.executable
            else {
                unreachable!()
            };
            let (output, code) = crate::document_engine::run_supervised_external(
                latexmk,
                &spec.args,
                &spec.working_dir,
            )
            .await
            .unwrap();
            assert_eq!(code, Some(0), "{output}");
            let log = std::fs::read_to_string(out.join("_oleafly_entry.log")).unwrap();
            (output, log)
        }
    };
    let draft = LatexRecipe {
        run_first: "\\def\\draft{1}".into(),
        use_latexmkrc: true,
        arguments: "-latexoption=-file-line-error".into(),
        ..recipe("Draft")
    };
    let (output, log) = run(built(project, &out, Some(draft.clone())).await).await;
    assert!(output.contains("RC WAS READ"), "{output}");
    assert!(output.contains("-file-line-error"), "{output}");
    assert!(log.contains("MARK draft"), "{log}");
    assert!(out.join("_oleafly_entry.pdf").is_file());
    record_build(&out, Some(&draft), &[]);
    let (output, log) = run(built(project, &out, None).await).await;
    assert!(!output.contains("RC WAS READ"), "{output}");
    assert!(log.contains("MARK final"), "{log}");
    assert!(engine_for("latexmk", "main.tex").is_ok());
}

#[tokio::test]
async fn tectonic_gets_its_own_compiler_options_before_the_document() {
    let folder = tempfile::tempdir().unwrap();
    let mut compiler_options = CompilerOptions::default();
    for (compiler, line) in [
        (Compiler::Tectonic, "-Z paper-size=a4 --untrusted"),
        (Compiler::Latexmk, "-time"),
    ] {
        compiler_options.set(compiler, line).unwrap();
    }
    let spec = prepare_compile_spec(
        DocumentEngineId::Latex,
        folder.path().join("build"),
        folder.path().to_owned(),
        CompileTarget::Main {
            main_document: "main.tex",
        },
        CompileOptions {
            compiler_options: Arc::new(compiler_options),
            ..CompileOptions::default()
        },
    )
    .await
    .unwrap();
    let end = spec.args.len() - 1;
    assert!(spec.args[end].ends_with(".tex"), "{:?}", spec.args);
    assert!(
        spec.args.iter().any(|arg| arg == "-Zpaper-size=a4"),
        "{:?}",
        spec.args
    );
    assert!(!spec.args.iter().any(|arg| arg == "-time"));
}

#[test]
fn a_bibliography_program_that_is_not_installed_is_named() {
    let program = "oleafly-test-bibtex";
    let folder = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let latexmk = folder.path().join(crate::tex_distro::exe("latexmk"));
    std::fs::write(&latexmk, "").unwrap();
    let missing = require_bibliography_program(program, project.path(), &latexmk).unwrap_err();
    assert_eq!(code(&missing), "tex.bib_program_missing");
    assert!(missing.contains(program), "{missing}");
    let installed = folder.path().join(crate::tex_distro::exe(program));
    std::fs::write(&installed, "").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&installed, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    assert!(require_bibliography_program(program, project.path(), &latexmk).is_ok());
}
