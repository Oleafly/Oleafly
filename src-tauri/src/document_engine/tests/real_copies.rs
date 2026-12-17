use super::*;

#[ignore = "runs the installed TeX distribution and the Tectonic sidecar"]
#[tokio::test]
async fn real_latex_engines_read_a_copied_paper_from_its_own_folder() {
    let scratch = tempfile::Builder::new()
        .prefix("oleafly-real-copy-")
        .tempdir()
        .unwrap();
    let base = scratch.path().canonicalize().unwrap();
    let tectonic = crate::biber_toolchain::host_triple_guess().map(|triple| {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!("tectonic-{triple}"))
    });
    let latexmk = crate::tex_distro::find_tex_tool("latexmk").is_some();
    let biber = match crate::tex_distro::find_tex_tool("biber") {
        Some(biber) if latexmk => tokio::process::Command::new(biber)
            .arg("--version")
            .output()
            .await
            .is_ok_and(|output| output.status.success()),
        _ => false,
    };
    for (engine, biblatex, available) in [
        (DocumentEngineId::Latexmk, false, latexmk),
        (DocumentEngineId::Latexmk, true, biber),
        (
            DocumentEngineId::Latex,
            false,
            tectonic.as_ref().is_some_and(|tool| tool.is_file()),
        ),
    ] {
        if !available {
            continue;
        }
        for (name, linked) in [
            ("linked", true),
            ("Smith, Jones", true),
            ("library", false),
            ("co$t", false),
        ] {
            let case = format!("{engine:?} biblatex={biblatex} {name}");
            let home = base.join(format!("{engine:?}-{biblatex}"));
            let project = home.join(name);
            let copy = project.join("v2");
            let out = if linked {
                home.join("builds").join(name)
            } else {
                project.join(".oleafly/build")
            };
            std::fs::create_dir_all(&out).unwrap();
            for (folder, owner) in [(&project, "ORIGINAL"), (&copy, "COPY")] {
                std::fs::create_dir_all(folder.join("sections")).unwrap();
                std::fs::write(
                    folder.join("sections/intro.tex"),
                    format!("\\typeout{{INTRO-{owner}}}{owner} \\cite{{own,shared}}\n"),
                )
                .unwrap();
                std::fs::write(
                    folder.join("refs.bib"),
                    format!("@book{{own, author={{A}}, title={{{{{owner}}}}}, publisher={{P}}, year={{2000}}}}\n"),
                )
                .unwrap();
            }
            std::fs::write(project.join("house.sty"), "\\typeout{HOUSE-STYLE}\n").unwrap();
            std::fs::write(
                project.join("shared.bib"),
                "@book{shared, author={B}, title={{SHARED}}, publisher={P}, year={2001}}\n",
            )
            .unwrap();
            let (setup, list) = if biblatex {
                (
                    "\\usepackage{biblatex}\n\\addbibresource{refs.bib}\n\\addbibresource{shared.bib}\n",
                    "\\printbibliography\n",
                )
            } else {
                (
                    "",
                    "\\bibliographystyle{plain}\n\\bibliography{refs,shared}\n",
                )
            };
            std::fs::write(
                copy.join("main.tex"),
                format!("\\documentclass{{article}}\n\\usepackage{{house}}\n{setup}\\begin{{document}}\n\\input{{sections/intro}}\n{list}\\end{{document}}\n"),
            )
            .unwrap();
            let target = CompileTarget::Main {
                main_document: "v2/main.tex",
            };
            let options = CompileOptions {
                latex_flavor: Some(LatexmkFlavor::Pdflatex),
                external_build: linked,
                ..Default::default()
            };
            let spec = if engine == DocumentEngineId::Latexmk {
                LATEXMK_ENGINE.compile_spec(&out, &project, target, options)
            } else {
                LATEX_ENGINE.compile_spec(&out, &project, target, options)
            }
            .unwrap();
            let spec = place_in_compile_directory(engine, spec, &project, &copy).unwrap();
            if let EngineInput::Generated { path, content } = &spec.input {
                std::fs::write(path, content).unwrap();
            }
            let program = match &spec.executable {
                EngineExecutable::ExternalPath(path) => path.clone(),
                EngineExecutable::BundledSidecar(_) => tectonic.clone().unwrap(),
            };
            let (output, code) = run_supervised_process_with_environment(
                &program,
                &spec.args,
                &spec.working_dir,
                None,
                COMPILE_TIMEOUT,
                None,
                &spec.environment,
            )
            .await
            .unwrap();
            assert_eq!(code, Some(0), "{case}\n{output}");
            let log = String::from_utf8_lossy(
                &std::fs::read(spec.artifacts.log.as_ref().unwrap()).unwrap(),
            )
            .into_owned();
            let bbl = std::fs::read_to_string(out.join("_oleafly_entry.bbl"))
                .unwrap_or_else(|_| panic!("{case} has no bibliography\n{output}"));
            assert!(log.contains("INTRO-COPY"), "{case}\n{log}");
            assert!(!log.contains("INTRO-ORIGINAL"), "{case}\n{log}");
            assert!(log.contains("HOUSE-STYLE"), "{case}\n{log}");
            assert!(
                bbl.contains("COPY") && bbl.contains("SHARED"),
                "{case}\n{bbl}"
            );
            assert!(!bbl.contains("ORIGINAL"), "{case}\n{bbl}");
        }
    }
}
