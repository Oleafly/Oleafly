use super::*;

fn words(launch: &Launch) -> Vec<String> {
    launch
        .args
        .iter()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect()
}

fn target<'a>(pdf: &'a Path, source: &'a Path) -> Target<'a> {
    Target {
        pdf,
        source: Some((source, 12, 3)),
    }
}

#[test]
fn every_viewer_gets_its_own_way_to_name_a_line() {
    let pdf = Path::new("/b/my paper.pdf");
    let source = Path::new("/p/main.tex");
    let at = target(pdf, source);
    let args = |kind| words(&launch_for(kind, PathBuf::from("viewer"), &at));
    let sumatra = args(ViewerKind::Sumatra);
    assert_eq!(sumatra[0], "-reuse-instance");
    assert_eq!(sumatra[1], "-inverse-search");
    assert!(sumatra[2].ends_with("--goto \"%f:%l\""), "{}", sumatra[2]);
    assert_eq!(
        sumatra[3..],
        ["-forward-search", "/p/main.tex", "12", "/b/my paper.pdf"]
    );
    assert_eq!(
        args(ViewerKind::Skim),
        ["-r", "-b", "12", "/b/my paper.pdf", "/p/main.tex"]
    );
    assert_eq!(
        args(ViewerKind::Okular),
        ["--unique", "/b/my paper.pdf#src:12/p/main.tex"]
    );
    let zathura = args(ViewerKind::Zathura);
    assert!(zathura[1].ends_with("--goto \"%{input}:%{line}\""));
    assert_eq!(
        zathura[2..],
        ["--synctex-forward", "12:3:/p/main.tex", "/b/my paper.pdf"]
    );
    let plain = Target { pdf, source: None };
    assert_eq!(
        words(&launch_for(ViewerKind::Okular, PathBuf::from("v"), &plain)),
        ["--unique", "/b/my paper.pdf"]
    );
}

#[test]
fn a_custom_command_fills_its_places_and_always_gets_the_pdf() {
    let folder = tempfile::tempdir().unwrap();
    let tool = folder.path().join(if cfg!(windows) {
        "view it.exe"
    } else {
        "view it"
    });
    std::fs::write(&tool, "").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let pdf = Path::new("/b/my paper.pdf");
    let source = Path::new("/p/main.tex");
    let at = target(pdf, source);
    let program = tool.display();
    let launch = custom_launch(
        &format!("\"{program}\" --at %LINE%:%COLUMN% \"%TEX%\" %PDF%"),
        &at,
    )
    .unwrap();
    assert!(launch.program.ends_with(tool.file_name().unwrap()));
    assert_eq!(
        words(&launch),
        ["--at", "12:3", "/p/main.tex", "/b/my paper.pdf"]
    );
    let bare = custom_launch(&format!("\"{program}\""), &at).unwrap();
    assert_eq!(words(&bare), ["/b/my paper.pdf"]);
    let code =
        |command: &str| crate::app_error::code(&custom_launch(command, &at).unwrap_err()).unwrap();
    assert_eq!(code("  "), "pdf_viewer.no_command");
    assert_eq!(code("no-such-viewer-here %PDF%"), "pdf_viewer.missing");
    assert_eq!(code("\"open"), "tex.recipe_open_quote");
}

#[test]
fn the_copy_has_the_documents_name_and_paths_a_viewer_understands() {
    use flate2::write::GzEncoder;
    let folder = tempfile::tempdir().unwrap();
    let build = folder.path().join("build");
    std::fs::create_dir(&build).unwrap();
    let pdf = build.join("_oleafly_entry.pdf");
    std::fs::write(&pdf, "%PDF one").unwrap();
    let mut encoder = GzEncoder::new(Vec::new(), flate2::Compression::fast());
    encoder
        .write_all(b"SyncTeX Version:1\nInput:1:./main.tex\nContent:\nInput:2:parts/a.tex\n")
        .unwrap();
    std::fs::write(
        build.join("_oleafly_entry.synctex.gz"),
        encoder.finish().unwrap(),
    )
    .unwrap();
    let out = build.join(COPY_DIR);
    let base = folder.path().join("paper");
    let copy = write_copy(&build, &out, &pdf, &copy_name("paper/thesis.tex"), &base).unwrap();
    assert!(copy.ends_with("thesis.pdf"));
    assert_eq!(std::fs::read(&copy).unwrap(), b"%PDF one");
    let packed = std::fs::read(out.join("thesis.synctex.gz")).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(
        &mut flate2::read::GzDecoder::new(packed.as_slice()),
        &mut text,
    )
    .unwrap();
    let base = base.to_string_lossy().replace('\\', "/");
    assert!(
        text.contains(&format!("Input:1:{base}/main.tex\n")),
        "{text}"
    );
    assert!(
        text.contains(&format!("Input:2:{base}/parts/a.tex\n")),
        "{text}"
    );

    std::fs::remove_file(build.join("_oleafly_entry.synctex.gz")).unwrap();
    std::fs::write(&pdf, "%PDF two").unwrap();
    write_copy(&build, &out, &pdf, "thesis", folder.path()).unwrap();
    assert_eq!(std::fs::read(&copy).unwrap(), b"%PDF two");
    assert!(!out.join("thesis.synctex.gz").exists());
}
