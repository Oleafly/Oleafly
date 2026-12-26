use oleafly_core::{
    is_nullfont_missing_character, parse_latex_log, LogCategory, LogDiagnostic, LogSeverity,
    MissingCharacterPlaces, MAX_COMPILE_LOG_BYTES,
};
use std::path::{Path, PathBuf};
use std::time::Instant;

fn parse(lines: &[&str]) -> Vec<LogDiagnostic> {
    parse_latex_log(&lines.join("\n"), None)
}

fn placed(
    sources: &[(&str, &str)],
    log: &[&str],
    engine_output: &[&str],
) -> Vec<(Option<String>, Option<u32>, String)> {
    let project = tempfile::tempdir().unwrap();
    for (file, source) in sources {
        let path = project.path().join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, source).unwrap();
    }
    let mut diagnostics = parse(log);
    MissingCharacterPlaces::read(&engine_output.join("\n"))
        .apply(&mut diagnostics, &[project.path()]);
    diagnostics
        .into_iter()
        .filter(|diagnostic| diagnostic.category == LogCategory::MissingCharacter)
        .map(|diagnostic| (diagnostic.file, diagnostic.line, diagnostic.message))
        .collect()
}

fn file_only(file: &str, message: &str) -> (Option<String>, Option<u32>, String) {
    (Some(file.to_owned()), None, message.to_owned())
}

fn place(file: &str, line: u32, message: &str) -> (Option<String>, Option<u32>, String) {
    (Some(file.to_owned()), Some(line), message.to_owned())
}

#[test]
fn parses_a_bang_style_error_with_its_context_excerpt() {
    let diags = parse(&[
        "! Undefined control sequence.",
        "l.33 \\badmacro",
        "               ",
        "? ",
    ]);
    assert_eq!(diags.len(), 1);
    let d = &diags[0];
    assert_eq!(d.severity, LogSeverity::Error);
    assert_eq!(d.category, LogCategory::Error);
    assert_eq!(d.message, "Undefined control sequence.");
    assert_eq!(d.file, None);
    assert_eq!(d.line, Some(33));
    assert_eq!(
        d.error_context.as_deref(),
        Some("! Undefined control sequence.\nl.33 \\badmacro")
    );
}

#[test]
fn a_show_report_line_is_not_an_error_and_a_real_error_after_it_still_is() {
    let diagnostics = parse(&[
        "(./main.tex",
        "> \\box0=",
        "\\hbox(6.83331+0.0)x7.50002",
        "",
        "! OK.",
        "l.10 \\showbox0",
        "",
        "! OK (see the transcript file).",
        "l.11 \\showlists",
        "",
        "! Undefined control sequence.",
        "l.20 Text \\undefinedmacro",
        "",
        ")",
    ]);
    let rows: Vec<_> = diagnostics
        .iter()
        .map(|row| (row.severity, row.line, row.message.as_str()))
        .collect();
    assert_eq!(
        rows,
        [(LogSeverity::Error, Some(20), "Undefined control sequence.")]
    );
}

#[test]
fn attributes_file_and_line_for_file_line_style_errors() {
    let diags = parse(&[
        "./main.tex:12: Undefined control sequence.",
        "l.12 \\badmacro",
        "",
    ]);
    assert_eq!(diags.len(), 1);
    let d = &diags[0];
    assert_eq!(d.severity, LogSeverity::Error);
    assert_eq!(d.category, LogCategory::Error);
    assert_eq!(d.message, "Undefined control sequence.");
    assert_eq!(d.file.as_deref(), Some("./main.tex"));
    assert_eq!(d.line, Some(12));
    assert_eq!(
        d.error_context.as_deref(),
        Some("./main.tex:12: Undefined control sequence.\nl.12 \\badmacro")
    );
}

#[test]
fn attributes_diagnostics_to_the_innermost_file_on_the_stack() {
    let diags = parse(&[
        "(./main.tex [1] first page",
        "(./chapters/ch1.tex",
        "LaTeX Warning: Reference `fig:one' on page 1 undefined on input line 5.",
        ") back in the root file",
        "LaTeX Warning: Reference `fig:two' on page 2 undefined on input line 40.",
        ")",
    ]);
    assert_eq!(diags.len(), 2);
    assert_eq!(diags[0].file.as_deref(), Some("./chapters/ch1.tex"));
    assert_eq!(diags[0].line, Some(5));
    assert_eq!(diags[1].file.as_deref(), Some("./main.tex"));
    assert_eq!(diags[1].line, Some(40));
}

#[test]
fn parses_undefined_reference_and_citation_warnings() {
    let diags = parse(&[
        "LaTeX Warning: Reference `fig:x' on page 1 undefined on input line 10.",
        "LaTeX Warning: Citation `knuth1984' on page 2 undefined on input line 12.",
        "LaTeX Warning: There were undefined references.",
    ]);
    assert_eq!(diags.len(), 2);
    assert_eq!(diags[0].severity, LogSeverity::Warning);
    assert_eq!(diags[0].category, LogCategory::UndefinedReference);
    assert_eq!(diags[0].line, Some(10));
    assert_eq!(diags[0].message, "Cannot find reference `fig:x`.");
    assert_eq!(diags[1].severity, LogSeverity::Warning);
    assert_eq!(diags[1].category, LogCategory::UndefinedCitation);
    assert_eq!(diags[1].line, Some(12));
    assert_eq!(diags[1].message, "Cannot find citation `knuth1984`.");
}

#[test]
fn parses_overfull_and_underfull_box_warnings_as_typesetting_diagnostics() {
    let diags = parse(&[
        "Overfull \\hbox (15.36pt too wide) in paragraph at lines 21--22",
        "[]\\OT1/cmr/m/n/10 This line sticks out into the margin",
        "",
        "Underfull \\vbox (badness 10000) detected at line 19",
        " []",
        "",
    ]);
    assert_eq!(diags.len(), 2);
    assert_eq!(diags[0].severity, LogSeverity::Typesetting);
    assert_eq!(diags[0].category, LogCategory::OverfullBox);
    assert_eq!(diags[0].line, Some(21));
    assert_eq!(diags[0].message, "Overfull \\hbox (15.36pt too wide)");
    assert_eq!(diags[1].severity, LogSeverity::Typesetting);
    assert_eq!(diags[1].category, LogCategory::UnderfullBox);
    assert_eq!(diags[1].line, Some(19));
    assert_eq!(diags[1].message, "Underfull \\vbox (badness 10000)");
}

#[test]
fn merges_package_warning_continuation_lines_and_picks_up_the_input_line() {
    let diags = parse(&[
        "Package hyperref Warning: Token not allowed in a PDF string (Unicode):",
        "(hyperref)                removing `math shift' on input line 42.",
        "",
    ]);
    assert_eq!(diags.len(), 1);
    let d = &diags[0];
    assert_eq!(d.severity, LogSeverity::Warning);
    assert_eq!(d.category, LogCategory::PackageWarning);
    assert_eq!(d.line, Some(42));
    assert_eq!(
        d.message,
        "Package hyperref: Token not allowed in a PDF string (Unicode):\n(hyperref)\tremoving `math shift'."
    );
}

#[test]
fn shell_escape_notices_that_packages_print_on_load_are_info() {
    let diags = parse(&[
        "(./shellesc.sty",
        "Package shellesc Warning: Shell escape disabled on input line 73.",
        "",
        ") (./ifplatform.sty",
        "Package ifplatform Warning: ",
        "    shell escape is disabled, so I can only detect \\ifwindows.",
        "",
        ") (./svg.sty",
        "Package svg Warning: You didn't enable `shell escape' (or `write18')",
        "(svg)                so the export of `fig.svg' cannot be executed on input line 3.",
        "",
        ")",
    ]);
    let kinds: Vec<_> = diags
        .iter()
        .map(|diagnostic| (diagnostic.severity, diagnostic.category))
        .collect();
    assert_eq!(
        kinds,
        [
            (LogSeverity::Info, LogCategory::Info),
            (LogSeverity::Info, LogCategory::Info),
            (LogSeverity::Warning, LogCategory::PackageWarning),
        ]
    );
    assert_eq!(
        diags[1].message,
        "Package ifplatform: \n    shell escape is disabled, so I can only detect \\ifwindows."
    );
}

#[test]
fn parses_missing_character_warnings() {
    let diags = parse(&["Missing character: There is no ő in font nullfont!", ""]);
    assert_eq!(diags.len(), 1);
    let d = &diags[0];
    assert_eq!(d.severity, LogSeverity::Warning);
    assert_eq!(d.category, LogCategory::MissingCharacter);
    assert_eq!(
        d.message,
        "Missing character: There is no ő in font nullfont!"
    );
    assert_eq!(d.line, None);
}

#[test]
fn joins_missing_character_warnings_that_tex_wrapped_at_79_columns() {
    let diags = parse(&[
        "Missing character: There is no 大 (U+5927) in font [lmroman12-bold]:mapping=tex-",
        "text;!",
        "Missing character: There is no 綱 (U+7DB1) in font [lmroman12-bold]:mapping=tex-",
        "text;!",
        "Package hyperref Warning: Something else on input line 3.",
        "",
    ]);
    let characters: Vec<_> = diags
        .iter()
        .filter(|d| d.category == LogCategory::MissingCharacter)
        .map(|d| d.message.as_str())
        .collect();
    assert_eq!(
        characters,
        [
            "Missing character: There is no 大 (U+5927) in font [lmroman12-bold]:mapping=tex-text;!",
            "Missing character: There is no 綱 (U+7DB1) in font [lmroman12-bold]:mapping=tex-text;!",
        ]
    );
    assert!(diags.iter().any(|d| d.message.contains("Something else")));
}

#[test]
fn a_wrapped_missing_character_warning_stops_at_a_blank_line() {
    let diags = parse(&[
        "Missing character: There is no 大 (U+5927) in font [lmroman12-bold]:mapping=tex-",
        "",
        "LaTeX Warning: Something else on input line 3.",
        "",
    ]);
    assert_eq!(diags.len(), 2, "{diags:?}");
    assert!(diags[1].message.contains("Something else"));
}

#[test]
fn joins_a_missing_character_line_wrapped_twice() {
    let diags = parse(&[
        "Missing character: There is no 한 (U+D55C) in font [FandolSong-Regular.otf]/OT:s",
        "cript=hani;language=dflt;mapping=tex-text;fallback=somethingverylongthatrunspast",
        "the-line;!",
        "",
    ]);
    assert_eq!(diags.len(), 1, "{diags:?}");
    assert!(diags[0]
        .message
        .ends_with("somethingverylongthatrunspastthe-line;!"));
}

#[test]
fn keeps_the_tfm_and_luatex_forms_of_missing_characters() {
    let diags = parse(&[
        "Missing character: There is no “ (\"201C) in font ec-lmr10!",
        "Missing character: There is no ㄱ (U+3131) in font [lmroman12-regular]:+tlig;!",
        "{/usr/local/texlive/2025/texmf-var/fonts/map/pdftex/updmap/pdftex.map}",
        "Missing character: There is no ㅊ (U+314A) in font [lmroman12-regular]:+tlig;!",
        "",
    ]);
    let messages: Vec<&str> = diags
        .iter()
        .filter(|d| d.category == LogCategory::MissingCharacter)
        .map(|d| d.message.as_str())
        .collect();
    assert_eq!(
        messages,
        [
            "Missing character: There is no “ (\"201C) in font ec-lmr10!",
            "Missing character: There is no ㄱ (U+3131) in font [lmroman12-regular]:+tlig;!",
            "Missing character: There is no ㅊ (U+314A) in font [lmroman12-regular]:+tlig;!",
        ]
    );
}

#[test]
fn repeated_missing_characters_collapse_and_stay_bounded() {
    let wrapped: Vec<String> = (0..300)
        .flat_map(|index| {
            [
                format!(
                    "Missing character: There is no x (U+{:04X}) in font [lmroman10-regular]:mapping=t",
                    0x4E00 + index % 120
                ),
                "ex-text;!".to_string(),
            ]
        })
        .collect();
    let lines: Vec<&str> = wrapped.iter().map(String::as_str).collect();
    let diags = parse(&lines);
    assert_eq!(diags.len(), 50);
    assert!(diags
        .iter()
        .all(|d| d.category == LogCategory::MissingCharacter));
}

#[test]
fn nullfont_lines_do_not_use_up_the_missing_character_budget() {
    let noise: Vec<String> = (0..60)
        .map(|index| format!("Missing character: There is no x{index} in font nullfont!"))
        .collect();
    let mut lines: Vec<&str> = noise.iter().map(String::as_str).collect();
    lines.push("Missing character: There is no ㄱ (U+3131) in font [x]:y;!");
    let diags = parse(&lines);
    assert_eq!(diags.len(), 61);
    assert!(is_nullfont_missing_character(&diags[0].message));
    assert!(!is_nullfont_missing_character(&diags[60].message));
}

const LONG_VOWEL: &str =
    "Missing character: There is no \u{2d0} (U+02D0) in font [lmroman10-regular]:mapping=tex-text;!";
const OPEN_A: &str =
    "Missing character: There is no \u{251} (U+0251) in font [lmroman10-regular]:mapping=tex-text;!";
const MATH_I: &str = "Missing character: There is no \u{26a} (\"26A) in font cmmi10!";
const LONG_VOWEL_PLACE: &str = "Missing character: There is no \u{fffd}\u{fffd} (U+02D0) in font [lmroman10-regular]:mapping=tex-text;!";
const MAIN: &str = "one\ntwo\nthree\nfour\nfive\nsix\nseven\nA long vowel i\u{2d0} here.\nAnd again \u{2d0}.\nten\nMath: $\u{26a} + 1$.\n";

#[test]
fn tectonic_names_the_line_of_each_missing_character() {
    let rows = placed(
        &[("main.tex", MAIN), ("sections/phon.tex", "% phonetics\nHas \u{251} here.\n")],
        &[
            "(_oleafly_entry.tex (main.tex",
            "Missing character: There is no \u{2d0} (U+02D0) in font [lmroman10-regular]:mapping=t",
            "ex-text;!",
            "Missing character: There is no \u{2d0} (U+02D0) in font [lmroman10-regular]:mapping=t",
            "ex-text;!",
            "(sections/phon",
            OPEN_A,
            ")",
            MATH_I,
            "))",
        ],
        &[
            &format!("warning: main.tex:8: {LONG_VOWEL_PLACE}"),
            "warning: could not represent character \"\u{2d0}\" (0x2d0) in font \"[lmroman10-regular]:mapping=tex-text;\"",
            &format!("warning: main.tex:9: {LONG_VOWEL_PLACE}"),
            "warning: sections/phon:2: ",
            "Missing character: There is no \u{fffd}\u{fffd} (U+0251) in font [lmroman10-regular]:mapping=tex-text;!",
            "warning: main.tex:11: ",
            "Missing character: There is no \u{fffd}\u{fffd} (\"26A) in font cmmi10!",
        ],
    );
    assert_eq!(
        rows,
        [
            place("./main.tex", 8, LONG_VOWEL),
            place("./main.tex", 9, LONG_VOWEL),
            place("./sections/phon", 2, OPEN_A),
            place("./main.tex", 11, MATH_I),
        ]
    );
}

#[test]
fn a_line_that_does_not_hold_the_character_is_not_named() {
    let from_a_command = placed(
        &[(
            "main.tex",
            "\\newcommand{\\long}{\u{2d0}}\ntwo\nA vowel a\\long.\n",
        )],
        &["(main.tex", LONG_VOWEL, ")"],
        &[&format!("warning: main.tex:3: {LONG_VOWEL_PLACE}")],
    );
    assert_eq!(from_a_command, [file_only("./main.tex", LONG_VOWEL)]);

    let in_a_page_header = placed(
        &[("main.tex", "\\section{Vowel \u{2d0}}\ntwo\nthree\nfour\n")],
        &["(main.tex", LONG_VOWEL, ")"],
        &[
            &format!("warning: main.tex:1: {LONG_VOWEL_PLACE}"),
            &format!("warning: main.tex:3: {LONG_VOWEL_PLACE}"),
            &format!("warning: main.tex:4: {LONG_VOWEL_PLACE}"),
        ],
    );
    assert_eq!(in_a_page_header, [place("./main.tex", 1, LONG_VOWEL)]);

    let unreadable = placed(
        &[],
        &["(main.tex", LONG_VOWEL, ")"],
        &[&format!("warning: main.tex:8: {LONG_VOWEL_PLACE}")],
    );
    assert_eq!(unreadable, [file_only("./main.tex", LONG_VOWEL)]);
}

#[test]
fn a_second_pass_does_not_list_the_same_line_twice() {
    let pass = format!("warning: main.tex:8: {LONG_VOWEL_PLACE}");
    let rows = placed(
        &[("main.tex", MAIN)],
        &["(main.tex", LONG_VOWEL, ")"],
        &[&pass, &pass],
    );
    assert_eq!(rows, [place("./main.tex", 8, LONG_VOWEL)]);
}

#[test]
fn a_character_echoed_from_a_build_file_keeps_its_row() {
    let echoed =
        "Missing character: There is no \u{26a} (U+026A) in font [lmroman10-bold]:mapping=tex-text;!";
    let rows = placed(
        &[("_oleafly_entry.toc", "\\contentsline {section}{Vowel \u{26a}}{1}{}\n")],
        &["(_oleafly_entry.toc", echoed, ")"],
        &["warning: _oleafly_entry.toc:1: Missing character: There is no \u{fffd}\u{fffd} (U+026A) in font [lmroman10-bold]:mapping=tex-text;!"],
    );
    assert_eq!(rows, [file_only("./_oleafly_entry.toc", echoed)]);
}

#[test]
fn output_without_places_leaves_the_rows_alone() {
    let rows = placed(
        &[("main.tex", MAIN)],
        &["(./main.tex", LONG_VOWEL, ")"],
        &[
            "Latexmk: applying rule 'pdflatex'...",
            "warning: main.tex:9: Overfull \\hbox (709.58891pt too wide) in paragraph at lines 6--9",
            "warning: main.tex:7: Missing character: There is no x (U+0078) in font other!",
        ],
    );
    assert_eq!(rows, [file_only("./main.tex", LONG_VOWEL)]);
}

#[test]
fn located_rows_keep_every_character_inside_the_budget() {
    let character = |index: u32| char::from_u32(0x4E00 + index).unwrap();
    let source: String = (0..4000)
        .map(|line| format!("{}\n", character(line / 100)))
        .collect();
    let log: Vec<String> = (0..40)
        .map(|index| {
            format!(
                "Missing character: There is no x (U+{:04X}) in font [f]:m;!",
                0x4E00 + index
            )
        })
        .collect();
    let engine: Vec<String> = (0..40)
        .flat_map(|index| {
            (1..=30).map(move |line| {
                format!(
                    "warning: main.tex:{}: Missing character: There is no ? (U+{:04X}) in font [f]:m;!",
                    index * 100 + line,
                    0x4E00 + index
                )
            })
        })
        .collect();
    let log: Vec<&str> = log.iter().map(String::as_str).collect();
    let engine: Vec<&str> = engine.iter().map(String::as_str).collect();
    let rows = placed(&[("main.tex", &source)], &log, &engine);
    assert_eq!(rows.len(), 50);
    let characters: std::collections::BTreeSet<&str> = rows
        .iter()
        .map(|(_, _, message)| message.as_str())
        .collect();
    assert_eq!(characters.len(), 40);
    assert_eq!(rows[0].1, Some(1));
    assert_eq!(rows[10].1, Some(11));
    assert_eq!(rows[11].1, Some(101));
    assert!(rows.iter().all(|(_, line, _)| line.is_some()));
}

#[test]
fn stray_text_in_a_picture_gets_its_first_line_only() {
    let stray = "Missing character: There is no a (U+0061) in font nullfont!";
    let rows = placed(
        &[("main.tex", "one\ntwo\nthree\na\nfive\na\n")],
        &["(main.tex", stray, ")"],
        &[
            "warning: main.tex:4: Missing character: There is no a (U+0061) in font nullfont!",
            "warning: main.tex:6: Missing character: There is no a (U+0061) in font nullfont!",
        ],
    );
    assert_eq!(rows, [place("./main.tex", 4, stray)]);
}

#[test]
fn accumulates_multi_line_error_text_until_the_line_excerpt() {
    let diags = parse(&[
        "! Package amsmath Error: \\begin{split} won't work here.",
        "Try typing  <return>  to proceed.",
        "If that doesn't work, type  X <return>  to quit.",
        "l.5 \\begin{split}",
        "",
    ]);
    assert_eq!(diags.len(), 1);
    let d = &diags[0];
    assert_eq!(d.severity, LogSeverity::Error);
    assert_eq!(
        d.message,
        "Package amsmath: \\begin{split} won't work here.\nTry typing  <return>  to proceed.\nIf that doesn't work, type  X <return>  to quit."
    );
    assert_eq!(
        d.error_context.as_deref(),
        Some("! Package amsmath Error: \\begin{split} won't work here.\nTry typing  <return>  to proceed.\nIf that doesn't work, type  X <return>  to quit.\nl.5 \\begin{split}")
    );
}

#[test]
fn drops_the_redundant_latex_prefix_from_latex_error_messages() {
    let diags = parse(&[
        "! LaTeX Error: Environment itemize undefined.",
        "",
        "See the LaTeX manual or LaTeX Companion for explanation.",
    ]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].message, "Environment itemize undefined.");
    assert_eq!(
        diags[0].error_context.as_deref(),
        Some("! LaTeX Error: Environment itemize undefined.")
    );
}

#[test]
fn returns_nothing_for_empty_and_garbage_input() {
    assert!(parse_latex_log("", None).is_empty());
    let garbage = parse(&[
        "This is pdfTeX, Version 3.141592653-2.6-1.7.11 (TeX Live 2024) (preloaded format=pdflatex)",
        " restricted \\write18 enabled.",
        "entering extended mode",
        "**main.tex",
        "\u{0}\u{1} binary junk \u{2}",
    ]);
    assert!(garbage.is_empty());
}

#[test]
fn surfaces_oleafly_biber_mode_diagnostics_and_biblatex_rerun_warnings() {
    let diags = parse(&[
        "Package biblatex Warning: Please (re)run Biber on the file:",
        "(biblatex)                _oleafly_entry",
        "(biblatex)                and rerun LaTeX afterwards.",
        "[Oleafly] Bibliography needs Biber (biblatex), but a usable .bbl was not produced.",
        "[Oleafly] Biber was not found (mode A): GUI launches often have a minimal PATH",
    ]);
    assert!(diags.iter().any(
        |d| d.category == LogCategory::Biber && d.message.contains("Bibliography needs Biber")
    ));
    assert!(diags.iter().any(|d| d.category == LogCategory::Biber
        && d.severity == LogSeverity::Error
        && d.message.contains("mode A")));
}

#[test]
fn shows_what_to_install_when_biber_could_not_start() {
    let diags = parse(&[
        "[Oleafly] Bibliography needs Biber (biblatex), but a usable .bbl was not produced.",
        "[Oleafly] Biber could not start because this computer does not have libnsl.so.1. On Fedora, run: sudo dnf install libnsl libxcrypt-compat.",
    ]);
    assert!(diags.iter().any(|d| d.category == LogCategory::Biber
        && d.severity == LogSeverity::Error
        && d.message.contains("sudo dnf install libnsl")));
}

#[test]
fn surfaces_oleafly_image_notes_as_errors_even_after_an_open_warning() {
    let named = "The image figures/plot (1).png is damaged and cannot be read. Export the image again or replace the file.";
    let unnamed = "One of the PNG images in this document is damaged and stopped the compile. Oleafly could not tell which one. Export the document's PNG images again, or replace the damaged one.";
    for message in [named, unnamed] {
        let note = format!("[Oleafly] {message}");
        let diags = parse(&["Package graphics Warning: something odd", &note, ""]);
        assert_eq!(diags.len(), 2);
        assert_eq!(diags[0].severity, LogSeverity::Warning);
        assert_eq!(diags[0].message, "Package graphics: something odd");
        assert_eq!(diags[1].severity, LogSeverity::Error);
        assert_eq!(diags[1].category, LogCategory::Error);
        assert_eq!(diags[1].message, message);
        assert_eq!(diags[1].file, None);
        assert_eq!(diags[1].line, None);
    }
}

#[test]
fn only_parses_the_first_max_compile_log_bytes() {
    let filler = format!("{}\n", "x".repeat(1023)).repeat(MAX_COMPILE_LOG_BYTES / 1024);
    let log = format!("{filler}! Undefined control sequence.\nl.3 \\bad\n");
    assert!(parse_latex_log(&log, None).is_empty());
}

#[test]
fn attributes_diagnostics_before_any_paren_to_the_root_file() {
    let warning = "LaTeX Warning: Reference `fig:x' on page 1 undefined on input line 10.";
    let diags = parse_latex_log(warning, Some("/proj/main.tex"));
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].file.as_deref(), Some("/proj/main.tex"));

    let error = "! Undefined control sequence.\nl.3 \\bad\n";
    let diags = parse_latex_log(error, Some("/proj/main.tex"));
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].file.as_deref(), Some("/proj/main.tex"));
}

#[test]
fn reports_no_pages_of_output_with_the_log_line_as_its_message() {
    let diags = parse(&["No pages of output.", ""]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].severity, LogSeverity::Error);
    assert_eq!(diags[0].message, "No pages of output.");
    assert_eq!(diags[0].error_context, None);
}

#[test]
fn serializes_with_the_frontend_field_names() {
    let diags = parse(&["! Undefined control sequence.", "l.33 \\badmacro", ""]);
    let json = serde_json::to_value(&diags).unwrap();
    assert_eq!(
        json,
        serde_json::json!([{
            "severity": "error",
            "category": "error",
            "file": null,
            "line": 33,
            "message": "Undefined control sequence.",
            "errorContext": "! Undefined control sequence.\nl.33 \\badmacro"
        }])
    );
    let info = parse(&["Package graphics Info: Driver file: xetex", ""]);
    let json = serde_json::to_value(&info).unwrap();
    assert_eq!(json[0]["severity"], "info");
    assert_eq!(json[0]["category"], "info");
    assert_eq!(json[0].get("errorContext"), None);
    let boxes = parse(&[
        "Underfull \\vbox (badness 10000) detected at line 19",
        " []",
        "LaTeX Warning: Citation `k' on page 2 undefined on input line 12.",
    ]);
    let json = serde_json::to_value(&boxes).unwrap();
    assert_eq!(json[0]["severity"], "typesetting");
    assert_eq!(json[0]["category"], "underfull-box");
    assert_eq!(json[1]["category"], "undefined-citation");
}

#[test]
fn drops_an_error_line_split_by_a_unicode_line_separator_like_the_typescript_parser() {
    let plain = parse(&["! Undefined control sequence.", "l.3 \\bad", ""]);
    assert_eq!(plain.len(), 1);
    for separator in ['\u{2028}', '\u{2029}'] {
        let line = format!("! Undefined control{separator}sequence.");
        let diags = parse(&[line.as_str(), "l.3 \\bad", ""]);
        assert!(
            diags.is_empty(),
            "U+{:04X} should block the error pattern",
            separator as u32
        );
    }
}

#[test]
fn does_not_treat_next_line_as_whitespace_like_the_typescript_parser() {
    let diags = parse(&["! Undefined control sequence.", "\u{85}", "l.3 \\bad", ""]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].line, Some(3));
    assert_eq!(diags[0].message, "Undefined control sequence.\n\u{85}");
    assert_eq!(
        diags[0].error_context.as_deref(),
        Some("! Undefined control sequence.\n\u{85}\nl.3 \\bad")
    );
}

#[test]
fn treats_the_byte_order_mark_as_whitespace_like_the_typescript_parser() {
    let diags = parse(&["! Undefined control sequence.", "\u{feff}", "l.3 \\bad", ""]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].line, Some(3));
    assert_eq!(diags[0].message, "Undefined control sequence.");
    assert_eq!(
        diags[0].error_context.as_deref(),
        Some("! Undefined control sequence.\nl.3 \\bad")
    );
    let diags = parse(&["[Oleafly] Bibliography needs Biber (biblatex).\u{feff}", ""]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].message, "Bibliography needs Biber (biblatex).");
}

fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join("compile-log")
}

fn golden_pairs(dir: &Path) -> Vec<(PathBuf, PathBuf)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut pairs: Vec<(PathBuf, PathBuf)> = entries
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.extension().is_some_and(|ext| ext == "log"))
        .map(|log| {
            let expected = log.with_extension("expected.json");
            (log, expected)
        })
        .collect();
    pairs.sort();
    pairs
}

fn assert_golden(log_path: &Path, expected_path: &Path) {
    let log = std::fs::read_to_string(log_path)
        .unwrap_or_else(|error| panic!("read {}: {error}", log_path.display()));
    let expected: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(expected_path)
            .unwrap_or_else(|error| panic!("read {}: {error}", expected_path.display())),
    )
    .unwrap();
    let root_file = expected["rootFile"].as_str();
    let unix_log = log.replace("\r\n", "\n");
    let windows_log = unix_log.replace('\n', "\r\n");
    let started = Instant::now();
    let diagnostics = parse_latex_log(&log, root_file);
    assert_eq!(
        parse_latex_log(&unix_log, root_file),
        parse_latex_log(&windows_log, root_file),
        "{}: LF and CRLF diagnostics differ",
        log_path.display()
    );
    eprintln!(
        "{}: {} bytes, {} diagnostics in {:?}",
        log_path.display(),
        log.len(),
        diagnostics.len(),
        started.elapsed()
    );
    let actual = serde_json::to_value(diagnostics).unwrap();
    let expected_diagnostics = &expected["diagnostics"];
    let actual_list = actual.as_array().unwrap();
    let expected_list = expected_diagnostics.as_array().unwrap();
    for (index, (a, e)) in actual_list.iter().zip(expected_list.iter()).enumerate() {
        assert_eq!(a, e, "{}: diagnostic {index} differs", log_path.display());
    }
    assert_eq!(
        actual_list.len(),
        expected_list.len(),
        "{}: diagnostic count differs",
        log_path.display()
    );
}

#[test]
fn matches_the_typescript_parser_on_golden_logs() {
    let pairs = golden_pairs(&fixture_dir());
    assert!(!pairs.is_empty(), "no golden fixtures found");
    for (log, expected) in &pairs {
        assert_golden(log, expected);
    }
    if let Some(extra) = std::env::var_os("OLEAFLY_COMPILE_LOG_PARITY_DIR") {
        for (log, expected) in golden_pairs(Path::new(&extra)) {
            assert_golden(&log, &expected);
        }
    }
}

fn parse_on_a_two_megabyte_stack(log: String) -> Vec<LogDiagnostic> {
    let handle = std::thread::Builder::new()
        .stack_size(2 * 1024 * 1024)
        .spawn(move || parse_latex_log(&log, Some("main.tex")))
        .unwrap();
    let joined = handle.join();
    assert!(
        joined.is_ok(),
        "parse_latex_log panicked or overflowed the stack"
    );
    joined.unwrap()
}

#[test]
fn a_line_chaining_many_output_box_warnings_parses_on_a_small_stack() {
    let fragment = "Overfull \\hbox (1.0pt too wide) has occurred while \\output is active [3]";
    let diags = parse_on_a_two_megabyte_stack(fragment.repeat(100_000));
    assert_eq!(diags.len(), MAX_COMPILE_LOG_BYTES / fragment.len());
    assert!(diags.iter().all(|d| d.category == LogCategory::OverfullBox
        && d.severity == LogSeverity::Typesetting
        && d.message == "Overfull \\hbox (1.0pt too wide) in page 3"
        && d.file.as_deref() == Some("main.tex")));
}

#[test]
fn a_line_chaining_many_biber_warnings_parses_on_a_small_stack() {
    let fragment = "Biber warning: WARN - I didn't find a database entry for 'knuth'";
    let diags = parse_on_a_two_megabyte_stack(fragment.repeat(100_000));
    assert!(!diags.is_empty());
    assert!(
        diags
            .iter()
            .all(|d| d.category == LogCategory::Biber
                && d.message == "No bib entry found for 'knuth'")
    );
}

#[test]
fn parses_a_megabyte_log_quickly() {
    let mut corpus = String::new();
    for (log, _) in golden_pairs(&fixture_dir()) {
        corpus.push_str(&std::fs::read_to_string(log).unwrap());
        corpus.push('\n');
    }
    if corpus.is_empty() {
        corpus = "! Undefined control sequence.\nl.33 \\badmacro\n\n(./chapters/ch1.tex\nLaTeX Warning: Reference `fig:one' on page 1 undefined on input line 5.\n)\n".to_string();
    }
    let mut log = String::new();
    while log.len() < 1024 * 1024 {
        log.push_str(&corpus);
    }
    parse_latex_log(&log, Some("main.tex"));
    let started = Instant::now();
    let diagnostics = parse_latex_log(&log, Some("main.tex"));
    let elapsed = started.elapsed();
    eprintln!(
        "parse_latex_log: {} bytes, {} lines, {} diagnostics in {:?}",
        log.len(),
        log.lines().count(),
        diagnostics.len(),
        elapsed
    );
    assert!(!diagnostics.is_empty());
    let ceiling = if cfg!(debug_assertions) { 2000 } else { 200 };
    assert!(
        elapsed.as_millis() < ceiling,
        "parsing 1 MiB took {elapsed:?}, ceiling {ceiling} ms"
    );
}

#[test]
fn surfaces_biber_cannot_find_a_bibliography_file_as_an_error() {
    let diags = parse(&[
        "INFO - Reading '_oleafly_entry.bcf'",
        "ERROR - Cannot find 'references.bib'!",
        "INFO - ERRORS: 1",
    ]);
    assert_eq!(diags.len(), 1);
    let d = &diags[0];
    assert_eq!(d.severity, LogSeverity::Error);
    assert_eq!(d.category, LogCategory::Biber);
    assert_eq!(
        d.message,
        "Biber could not find references.bib. Check the file name in \\addbibresource and that the file is in the project."
    );
}

#[test]
fn surfaces_biber_biblatex_version_mismatch_as_an_error() {
    let diags = parse(&[
        "ERROR - Error: Found biblatex control file version 3.8, expected version 3.11.",
        "This means that your biber (2.20) and biblatex (3.17) versions are incompatible.",
    ]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].severity, LogSeverity::Error);
    assert_eq!(diags[0].category, LogCategory::Biber);
    assert!(diags[0].message.contains("control file 3.8"));
    assert!(diags[0].message.contains("expected 3.11"));
}

#[test]
fn surfaces_raw_biber_missing_entry_warnings_without_the_tectonic_prefix() {
    let diags =
        parse(&["WARN - I didn't find a database entry for 'miles2004laddering' (section 0)"]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].severity, LogSeverity::Warning);
    assert_eq!(diags[0].category, LogCategory::Biber);
    assert_eq!(
        diags[0].message,
        "No bib entry found for 'miles2004laddering'"
    );
}

#[test]
fn surfaces_biber_bibtex_syntax_errors_with_file_and_line() {
    let diags = parse(&[
        "ERROR - BibTeX subsystem: /tmp/p/references.bib, line 12, syntax error: found \"@\", expected end of entry",
    ]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].severity, LogSeverity::Error);
    assert_eq!(diags[0].category, LogCategory::Biber);
    assert_eq!(diags[0].file.as_deref(), Some("/tmp/p/references.bib"));
    assert_eq!(diags[0].line, Some(12));
    assert!(diags[0].message.starts_with("syntax error"));
}

const BAD_BIB_ENGINE_OUTPUT: [&str; 9] = [
    "Package biblatex Warning: Please (re)run Biber on the file:",
    "(biblatex)                _oleafly_entry",
    "(biblatex)                and rerun LaTeX afterwards.",
    "",
    "[Oleafly] Engine output:",
    "INFO - Looking for bibtex file 'sources/refs.bib' for section 0",
    "INFO - Found BibTeX data source 'sources/refs.bib'",
    "ERROR - BibTeX subsystem: /var/folders/hs/T/biber_tmp_c19Q/8fe4c98_63188.utf8, line 9, syntax error: at end of input, expected one of: number, name",
    "error: the external tool exited with error code 2",
];

#[test]
fn a_fatal_biber_syntax_error_in_engine_output_names_the_real_bib_file() {
    let diags = parse(&BAD_BIB_ENGINE_OUTPUT);
    let error = diags
        .iter()
        .find(|diagnostic| diagnostic.severity == LogSeverity::Error)
        .unwrap();
    assert_eq!(error.category, LogCategory::Biber);
    assert_eq!(error.file.as_deref(), Some("sources/refs.bib"));
    assert_eq!(error.line, Some(9));
    assert!(error.message.starts_with("syntax error: at end of input"));
    assert!(diags
        .iter()
        .all(|diagnostic| !diagnostic.message.contains("biber_tmp")));
}

#[test]
fn a_fatal_biber_error_drops_the_note_that_biber_should_rerun() {
    let diags = parse(&BAD_BIB_ENGINE_OUTPUT);
    assert!(diags
        .iter()
        .all(|diagnostic| !diagnostic.message.contains("needs Biber")));
    let rerun_only = parse(&BAD_BIB_ENGINE_OUTPUT[..4]);
    assert!(rerun_only
        .iter()
        .any(|diagnostic| diagnostic.message.contains("needs Biber")));
}

#[test]
fn other_fatal_biber_errors_are_shown_too() {
    let diags = parse(&[
        "[Oleafly] Engine output:",
        "ERROR - Cannot sort without a schema",
    ]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].severity, LogSeverity::Error);
    assert_eq!(diags[0].category, LogCategory::Biber);
    assert_eq!(diags[0].message, "Cannot sort without a schema");
}

#[test]
fn surfaces_tectonic_missing_input_files_as_errors() {
    let diags = parse(&[
        "note: Running external tool /app/tectonic-biber ...",
        "error: can't open path `missing.bib`",
    ]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].severity, LogSeverity::Error);
    assert_eq!(
        diags[0].message,
        "The compile could not open missing.bib. Check the file name and that the file is in the project."
    );
}

#[test]
fn attributes_errors_to_an_extensionless_input_but_not_to_dates_or_words() {
    let diags = parse(&[
        "(./main.tex",
        "Package: foo 2021/01/01 (v1.0)",
        "(2021/01/01) (Font) (see chapters/intro)",
        "(kapitoly/úvod",
        "! Undefined control sequence.",
        "l.3 \\bad",
        "",
        ")",
        "! Undefined control sequence.",
        "l.9 \\bad",
        "",
        "(01-uvod/text (2021-01/01)",
        "! Undefined control sequence.",
        "l.4 \\bad",
        "",
        ")",
    ]);
    let located: Vec<_> = diags.iter().map(|d| (d.file.as_deref(), d.line)).collect();
    assert_eq!(
        located,
        [
            (Some("./kapitoly/úvod"), Some(3)),
            (Some("./main.tex"), Some(9)),
            (Some("./01-uvod/text"), Some(4))
        ]
    );
}

#[test]
fn reads_the_line_of_a_latex_error_through_its_help_block() {
    let diags = parse(&[
        "(./main.tex",
        "! LaTeX Error: \\begin{itemize} on input line 2 ended by \\end{enumerate}.",
        "",
        "See the LaTeX manual or LaTeX Companion for explanation.",
        "Type  H <return>  for immediate help.",
        " ...                                              ",
        "                                                  ",
        "l.4 \\end{enumerate}",
        "",
        ")",
    ]);
    assert_eq!(diags.len(), 1);
    assert_eq!(diags[0].line, Some(4));
    assert_eq!(
        diags[0].message,
        "\\begin{itemize} on input line 2 ended by \\end{enumerate}."
    );
    assert_eq!(
        diags[0].error_context.as_deref(),
        Some("! LaTeX Error: \\begin{itemize} on input line 2 ended by \\end{enumerate}.\nl.4 \\end{enumerate}")
    );
}

#[test]
fn keeps_the_input_file_opened_right_after_an_info_line() {
    let diags = parse(&[
        "(./m.tex",
        "LaTeX Font Info:    ... okay on input line 3.",
        " (./ch/one.tex",
        "LaTeX Warning: Reference `nope' on page 1 undefined on input line 1.",
        ")",
        "LaTeX Font Info:    ... okay on input line 3.",
        "! Undefined control sequence.",
        "l.5 \\bad",
        "",
    ]);
    let located: Vec<_> = diags
        .iter()
        .filter(|d| d.severity != LogSeverity::Info)
        .map(|d| (d.category, d.file.as_deref(), d.line))
        .collect();
    assert_eq!(
        located,
        [
            (
                LogCategory::UndefinedReference,
                Some("./ch/one.tex"),
                Some(1)
            ),
            (LogCategory::Error, Some("./m.tex"), Some(5)),
        ]
    );
}

#[test]
fn recovers_warnings_hard_wrapped_at_79_columns() {
    let diags = parse(&[
        "LaTeX Warning: Citation `knuth:the-art-of-computer-programming' on page 1 undefi",
        "ned on input line 12.",
        "",
        "LaTeX Font Info:    Trying to load font information for TU+ptm on input line 50",
        "3.",
        "",
    ]);
    assert_eq!(diags[0].category, LogCategory::UndefinedCitation);
    assert_eq!(diags[0].line, Some(12));
    assert_eq!(
        diags[0].message,
        "Cannot find citation `knuth:the-art-of-computer-programming`."
    );
    assert_eq!(diags[1].line, Some(503));
}

#[test]
fn ignores_the_engine_output_tail_but_keeps_missing_file_errors() {
    let diags = parse(&[
        "(main.tex",
        "! Undefined control sequence.",
        "l.2 \\bad",
        "",
        ")",
        "[Oleafly] Engine output:",
        "(main.tex",
        "error: main.tex:2: Undefined control sequence",
        "! Undefined control sequence.",
        "l.2 \\bad",
        "error: can't open path `missing.bib`",
        "[Oleafly] Bibliography needs Biber (biblatex), but a usable .bbl was not produced.",
    ]);
    let summary: Vec<_> = diags
        .iter()
        .map(|d| (d.category, d.file.as_deref(), d.line))
        .collect();
    assert_eq!(
        summary,
        [
            (LogCategory::Error, Some("./main.tex"), Some(2)),
            (LogCategory::Error, None, None),
            (LogCategory::Biber, None, None),
        ]
    );
}

#[test]
fn a_bare_warning_counts_only_in_the_shape_generic_warning_writes() {
    let rows = parse(&[
        "(./main.tex",
        "",
        "Warning: could not patch \\section on input line 71.",
        "",
        "Warning:   on input line 9.",
        "",
        "Warning: Indentation ends at level 1 in codebox on page 3.",
        "! Undefined control sequence.",
        "l.20 \\undefinedmacro",
        "",
        "Warning: more than one edge given for a single child (./chapter2.tex",
        "! Undefined control sequence.",
        "l.5 \\inchapter",
        "",
        ")",
        ")",
    ]);
    let found: Vec<_> = rows
        .iter()
        .map(|row| {
            (
                row.severity,
                row.file.as_deref(),
                row.line,
                row.message.as_str(),
            )
        })
        .collect();
    assert_eq!(
        found[0],
        (
            LogSeverity::Warning,
            Some("./main.tex"),
            Some(71),
            "could not patch \\section."
        )
    );
    assert_eq!(
        found[1..]
            .iter()
            .map(|(severity, file, line, _)| (*severity, *file, *line))
            .collect::<Vec<_>>(),
        [
            (LogSeverity::Error, Some("./main.tex"), Some(20)),
            (LogSeverity::Error, Some("./chapter2.tex"), Some(5)),
        ]
    );
}
