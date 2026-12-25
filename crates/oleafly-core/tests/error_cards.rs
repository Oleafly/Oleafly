use std::path::Path;

use oleafly_core::source_places::{place_in_sources, BuildBefore, BuildFolders};
use oleafly_core::tex_errors::{parse_tex_log_errors, rebase_log_files, CompileError};

fn fixture(name: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/error-cards")
        .join(name);
    std::fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("read {}: {error}", path.display()))
}

fn placed_error_cards(log_name: &str) -> Vec<CompileError> {
    let log = fixture(log_name);
    let project = tempfile::tempdir().unwrap();
    std::fs::write(project.path().join("main.tex"), fixture("main.tex")).unwrap();
    let build = project.path().join("build");
    std::fs::create_dir_all(&build).unwrap();
    let mut errors = parse_tex_log_errors(&log);
    let mut rows = oleafly_core::parse_latex_log(&log, Some("main.tex"));
    rebase_log_files(
        project.path(),
        project.path(),
        Some("main.tex"),
        &mut errors,
        &mut rows,
    );
    let folders = BuildFolders {
        project_dir: project.path(),
        compile_dir: project.path(),
        out_dir: &build,
    };
    place_in_sources(
        folders,
        &BuildBefore::default(),
        &log,
        &mut errors,
        &mut rows,
    );
    errors.retain(|error| error.kind == "error");
    errors
}

fn reported_read(excerpt: &str) -> Option<(u32, &str)> {
    excerpt.lines().find_map(|line| {
        let (number, read) = line.strip_prefix("l.")?.split_once(' ')?;
        Some((number.parse().ok()?, read))
    })
}

fn marked_text(error: &CompileError) -> String {
    let text: Vec<u16> = error
        .source_line
        .as_deref()
        .unwrap_or_default()
        .encode_utf16()
        .collect();
    let start = error.column.unwrap_or_default() as usize;
    let end = error.end_column.unwrap_or_default() as usize;
    let marked = text
        .get(start.saturating_sub(1)..end.saturating_sub(1))
        .unwrap_or_default();
    String::from_utf16_lossy(marked)
}

#[test]
fn each_card_quotes_the_log_entry_of_what_it_marks() {
    for log in ["pdflatex.log", "xelatex.log"] {
        let errors = placed_error_cards(log);
        assert_eq!(errors.len(), 8, "{log}: {errors:#?}");
        for error in &errors {
            let excerpt = error.log_excerpt.as_deref().unwrap_or_default();
            let (line, read) = reported_read(excerpt)
                .unwrap_or_else(|| panic!("{log}: no l.N line in {excerpt:?}"));
            let marked = marked_text(error);
            assert_eq!(
                (error.file.as_deref(), error.line),
                (Some("main.tex"), Some(line)),
                "{log}: {excerpt}"
            );
            assert!(
                !marked.is_empty() && read.ends_with(&marked),
                "{log}: {marked:?} is not the end of {read:?}"
            );
        }
    }
}
