use super::*;
use OptionUse::*;

const PDFLATEX: Compiler = Compiler::Tex(TexFlavor::Pdflatex);
const XELATEX: Compiler = Compiler::Tex(TexFlavor::Xelatex);
const LUALATEX: Compiler = Compiler::Tex(TexFlavor::Lualatex);

fn uses(compiler: Compiler, line: &str) -> Vec<(String, OptionUse)> {
    check(compiler, line, "texlive")
        .unwrap()
        .into_iter()
        .map(|option| (option.text, option.outcome))
        .collect()
}

fn only_use(compiler: Compiler, line: &str) -> OptionUse {
    let checked = uses(compiler, line);
    assert_eq!(checked.len(), 1, "{line}: {checked:?}");
    checked[0].1
}

fn options(lines: &[(Compiler, &str)]) -> CompilerOptions {
    let mut options = CompilerOptions::default();
    for (compiler, line) in lines {
        options.set(*compiler, line).unwrap();
    }
    options
}

#[test]
fn a_command_copied_from_another_editor_keeps_only_what_oleafly_does_not_do() {
    let line = "xelatex -synctex=1 -interaction=nonstopmode --shell-escape -8bit %.tex";
    assert_eq!(
        uses(XELATEX, line),
        [
            ("xelatex".into(), NotAnOption),
            ("-synctex=1".into(), AlreadyOn),
            ("-interaction=nonstopmode".into(), AlreadyOn),
            ("--shell-escape".into(), RunsPrograms),
            ("-8bit".into(), Added),
            ("%.tex".into(), NotAnOption),
        ]
    );
    assert_eq!(
        options(&[(XELATEX, line)]).for_latexmk(TexFlavor::Xelatex, "texlive"),
        ["-latexoption=-8bit"]
    );
}

#[test]
fn a_latexmk_line_with_nested_commands_never_reaches_a_shell() {
    let line = r#"latexmk -e "$pdflatex =~ s/ / -synctex=1 /" -r other.rc -pdflatex="sh -c x" -silent -dF "rm %S" "%.tex""#;
    assert_eq!(
        uses(Compiler::Latexmk, line)
            .into_iter()
            .map(|(_, outcome)| outcome)
            .collect::<Vec<_>>(),
        [
            NotAnOption,
            RunsPrograms,
            RunsPrograms,
            RunsPrograms,
            Added,
            RunsPrograms,
            NotAnOption
        ]
    );
    assert_eq!(
        options(&[(Compiler::Latexmk, line)]).for_latexmk(TexFlavor::Pdflatex, "texlive"),
        ["-silent"]
    );
}

#[test]
fn options_that_run_programs_stay_out_in_every_spelling() {
    for word in [
        "-shell-escape",
        "--shell-escape",
        "-shell-esc",
        "--sh",
        "-shell-escape=1",
        "-enable-write18",
        "-enable-pipes",
        "-cnf-line=shell_escape=t",
        "-cnf-line=openout_any=a",
        "-cnf=shell_escape=1",
        "-cnf-line=TEXINPUTS=/tmp",
        "-output-driver=sh",
        "--lua=evil.lua",
        "--lua evil.lua",
        "--luaonly",
        "--socket",
        "-ipc-start",
    ] {
        for flavor in TexFlavor::ALL {
            assert_eq!(
                only_use(Compiler::Tex(flavor), word),
                RunsPrograms,
                "{word}"
            );
        }
        assert_eq!(only_use(Compiler::Latexmk, word), RunsPrograms, "{word}");
        let through = format!("-latexoption={word}");
        if !word.contains(' ') {
            assert_eq!(
                only_use(Compiler::Latexmk, &through),
                RunsPrograms,
                "{through}"
            );
        }
    }
    for line in [
        "-e system(1)",
        "--e system(1)",
        "-r rc",
        "-latex=sh",
        "--pdflatex=sh",
        "-xelatex=sh",
        "-pdfxelatex=sh",
        "-lualatex=sh",
        "-pdflualatex=sh",
        "-dvilualatex=sh",
        "-pretex=x",
        "-usepretex",
        "-usepretex=x",
        "-use-make",
        "-pvc",
        "-pF cat",
    ] {
        assert_eq!(only_use(Compiler::Latexmk, line), RunsPrograms, "{line}");
    }
    for line in [
        "-Z shell-escape",
        "-Zshell-escape",
        "-Z=shell-escape",
        "-Z shell-escape-cwd=/tmp",
        "-Zshell-escape-cwd=/tmp",
    ] {
        assert_eq!(only_use(Compiler::Tectonic, line), RunsPrograms, "{line}");
    }
    for cluster in ["-kZshell-escape", "-pk", "-kp"] {
        assert_eq!(only_use(Compiler::Tectonic, cluster), AlreadyOn);
    }
}

#[test]
fn a_value_can_follow_its_option_as_the_next_word() {
    assert_eq!(
        uses(XELATEX, "-output-comment hi -8bit"),
        [
            ("-output-comment hi".into(), Added),
            ("-8bit".into(), Added)
        ]
    );
    assert_eq!(
        options(&[(XELATEX, "-output-comment hi")]).for_latexmk(TexFlavor::Xelatex, "texlive"),
        ["-latexoption=-output-comment=hi"]
    );
    assert_eq!(only_use(PDFLATEX, "-interaction nonstopmode"), AlreadyOn);
    assert_eq!(only_use(PDFLATEX, "-interaction batchmode"), SetByOleafly);
    assert_eq!(only_use(PDFLATEX, "-cnf-line"), NeedsValue);
    assert_eq!(
        uses(PDFLATEX, "-fmt -8bit"),
        [("-fmt".into(), NeedsValue), ("-8bit".into(), Added)]
    );
    for line in ["--reruns", "--reruns=", "--hide=", "-Z paper-size="] {
        assert_eq!(only_use(Compiler::Tectonic, line), NeedsValue, "{line}");
    }
    assert_eq!(only_use(Compiler::Tectonic, "--outdir out"), SetByOleafly);
    assert_eq!(only_use(Compiler::Tectonic, "-X compile"), SetByOleafly);
}

#[test]
fn what_oleafly_decides_is_named_and_left_out() {
    for (compiler, line, expected) in [
        (PDFLATEX, "-halt-on-error", ErrorSetting),
        (Compiler::Latexmk, "-f", ErrorSetting),
        (Compiler::Latexmk, "-halt-on-error", ErrorSetting),
        (Compiler::Tectonic, "-Z continue-on-errors", ErrorSetting),
        (PDFLATEX, "-output-directory=out", SetByOleafly),
        (PDFLATEX, "-jobname=paper", SetByOleafly),
        (PDFLATEX, "-interaction=batchmode", SetByOleafly),
        (PDFLATEX, "-synctex=0", SetByOleafly),
        (Compiler::Latexmk, "-outdir=out", SetByOleafly),
        (Compiler::Latexmk, "-pdf", SetByOleafly),
        (Compiler::Latexmk, "-pdflatex", SetByOleafly),
        (Compiler::Latexmk, "-norc", AlreadyOn),
        (Compiler::Latexmk, "-synctex=1", AlreadyOn),
        (Compiler::Tectonic, "--synctex", AlreadyOn),
        (Compiler::Tectonic, "-k", AlreadyOn),
        (Compiler::Tectonic, "--untrusted", SetByOleafly),
        (PDFLATEX, "-draftmode", OtherTask),
        (XELATEX, "-no-pdf", OtherTask),
        (XELATEX, "-papersize=a4", OtherTask),
        (LUALATEX, "--safer", OtherTask),
        (Compiler::Latexmk, "-C", OtherTask),
        (Compiler::Latexmk, "-bm DRAFT", OtherTask),
        (Compiler::Latexmk, "-version", OtherTask),
        (Compiler::Tectonic, "--nope", NotHere),
        (Compiler::Tectonic, "main.tex", NotAnOption),
        (PDFLATEX, "-", NotAnOption),
        (PDFLATEX, "--", NotAnOption),
    ] {
        assert_eq!(only_use(compiler, line), expected, "{line}");
        let set = options(&[(compiler, line)]);
        assert_eq!(
            set.for_latexmk(TexFlavor::Pdflatex, "texlive"),
            Vec::<String>::new()
        );
        assert_eq!(
            set.for_tectonic(EngineFlags::default()),
            Vec::<OsString>::new()
        );
    }
}

#[test]
fn tex_options_typed_for_latexmk_go_to_the_compiler() {
    let set = options(&[
        (
            Compiler::Latexmk,
            "-g --file-line-error -cnf-line=extra_mem_top=12000000 -latexoption=-8bit --new-in-2030",
        ),
        (PDFLATEX, "-enc -max-print-line=200 -made-up=1"),
        (LUALATEX, "--utc"),
    ]);
    assert_eq!(
        set.for_latexmk(TexFlavor::Pdflatex, "texlive"),
        [
            "-g",
            "-latexoption=--file-line-error",
            "-latexoption=-cnf-line=extra_mem_top=12000000",
            "-latexoption=-8bit",
            "--new-in-2030",
            "-latexoption=-enc",
            "-latexoption=-made-up=1",
        ]
    );
    assert_eq!(only_use(PDFLATEX, "-made-up"), Unknown);
    assert_eq!(only_use(Compiler::Latexmk, "--new-in-2030"), Unknown);
    assert!(set
        .for_latexmk(TexFlavor::Lualatex, "texlive")
        .contains(&"-latexoption=--utc".to_owned()));
}

#[test]
fn characters_a_shell_reads_are_refused_and_windows_folders_are_not() {
    for value in [
        "a;b", "a b", "$(x)", "`x`", "a|b", "a&b", "a%b", "a\"b", "a>b", "a!b", "ü",
    ] {
        for name in ["-output-comment", "-made-up"] {
            let line = format!("'{name}={value}'");
            assert_eq!(only_use(PDFLATEX, &line), Characters, "{line}");
            assert_eq!(only_use(Compiler::Latexmk, &line), Characters, "{line}");
        }
    }
    assert_eq!(
        options(&[(PDFLATEX, r"-include-directory=C:\tex\styles")])
            .for_latexmk(TexFlavor::Pdflatex, "miktex"),
        ["-latexoption=-include-directory=C:/tex/styles"]
    );
    assert_eq!(
        options(&[(Compiler::Tectonic, "-Z 'search-path=/my styles'")])
            .for_tectonic(EngineFlags::default()),
        [OsString::from("-Zsearch-path=/my styles")]
    );
}

#[test]
fn tectonic_options_are_spelled_out_once() {
    let set = options(&[(
        Compiler::Tectonic,
        "-r 3 -Z paper-size=a4 -Zdeterministic-mode --print",
    )]);
    let spelled = ["--reruns=3", "-Zpaper-size=a4", "-Zdeterministic-mode"].map(OsString::from);
    assert_eq!(set.for_tectonic(EngineFlags::default()), spelled);
    assert_eq!(
        set.for_tectonic(EngineFlags {
            fast: true,
            ..EngineFlags::default()
        }),
        spelled[1..]
    );
}

#[test]
fn a_value_tectonic_would_refuse_is_not_passed() {
    for line in [
        "--reruns=abc",
        "--reruns=-1",
        "-r x",
        "-Z min-crossrefs=x",
        "-Zmin-crossrefs=1.5",
    ] {
        assert_eq!(only_use(Compiler::Tectonic, line), NeedsNumber, "{line}");
    }
    assert_eq!(
        uses(Compiler::Tectonic, "-reruns 3"),
        [("-reruns".into(), NeedsNumber), ("3".into(), NotAnOption)]
    );
    let set = options(&[(
        Compiler::Tectonic,
        "-r 2 -Z min-crossrefs=3 --reruns 4 --reruns=x",
    )]);
    assert_eq!(
        set.for_tectonic(EngineFlags::default()),
        ["-Zmin-crossrefs=3", "--reruns=4"].map(OsString::from)
    );
}

#[test]
fn an_option_that_breaks_jumps_is_passed_and_named() {
    assert_eq!(
        only_use(Compiler::Tectonic, "-Z deterministic-mode"),
        LosesSync
    );
}

#[test]
fn a_line_is_saved_as_typed_and_a_blank_one_is_forgotten() {
    let mut set = options(&[(PDFLATEX, "  -8bit   -made-up \n")]);
    assert_eq!(
        serde_json::to_value(&set).unwrap(),
        serde_json::json!({"pdflatex": "-8bit   -made-up"})
    );
    assert_eq!(
        set.set(PDFLATEX, "-8bit \"open"),
        Err(OptionsError::OpenQuote)
    );
    assert_eq!(
        set.set(PDFLATEX, &"-8bit ".repeat(1000)),
        Err(OptionsError::TooLong)
    );
    assert!(!set.is_empty());
    set.set(PDFLATEX, "   ").unwrap();
    assert!(set.is_empty());

    let kept: CompilerOptions =
        serde_json::from_str(r#"{"later-engine":"-x","pdflatex":"\"open"}"#).unwrap();
    assert_eq!(
        kept.for_latexmk(TexFlavor::Pdflatex, "texlive"),
        Vec::<String>::new()
    );
    assert_eq!(
        serde_json::to_value(&kept).unwrap()["later-engine"],
        serde_json::json!("-x")
    );
    for (stored, expected) in [
        (
            serde_json::json!({"pdflatex": "-8bit", "xelatex": 3, "latexmk": null}),
            serde_json::json!({"pdflatex": "-8bit"}),
        ),
        (serde_json::json!(["-8bit"]), serde_json::json!({})),
        (serde_json::json!("-8bit"), serde_json::json!({})),
    ] {
        let read: CompilerOptions = serde_json::from_value(stored).unwrap();
        assert_eq!(serde_json::to_value(read).unwrap(), expected);
    }
}

#[test]
fn the_shown_command_marks_what_the_user_added() {
    let set = options(&[(Compiler::Latexmk, "-silent"), (LUALATEX, "--utc")]);
    let halt = EngineFlags {
        halt_on_error: true,
        ..EngineFlags::default()
    };
    let command = set.command(LUALATEX, halt, "texlive");
    let yours: Vec<_> = command
        .iter()
        .filter(|word| word.yours)
        .map(|word| word.text.as_str())
        .collect();
    assert_eq!(yours, ["-silent", "-latexoption=--utc"]);
    assert_eq!(command.first().unwrap().text, "latexmk");
    assert_eq!(command.last().unwrap().text, "main.tex");
    assert!(command.iter().any(|word| word.text == "-halt-on-error"));

    let tectonic = options(&[(Compiler::Tectonic, "-Z 'search-path=my styles'")]).command(
        Compiler::Tectonic,
        EngineFlags::default(),
        "texlive",
    );
    assert_eq!(tectonic.first().unwrap().text, "tectonic");
    assert_eq!(
        tectonic.iter().rev().nth(1).unwrap(),
        &CommandWord {
            text: "\"-Zsearch-path=my styles\"".into(),
            yours: true
        }
    );
}

#[test]
fn every_compiler_has_its_own_name() {
    for compiler in Compiler::ALL {
        assert_eq!(Compiler::parse(compiler.id()), Some(compiler));
    }
    assert_eq!(Compiler::parse("pdftex"), None);
}

#[test]
fn an_option_only_another_distribution_knows_cannot_break_a_build() {
    let line = "-cnf-line=extra_mem_top=12000000 -max-print-line=200 -8bit -enc";
    let set = options(&[
        (PDFLATEX, line),
        (LUALATEX, line),
        (Compiler::Latexmk, line),
    ]);
    let own = |arguments: Vec<String>| {
        let half = arguments.len() / 2;
        assert_eq!(arguments[..half], arguments[half..]);
        arguments[half..]
            .iter()
            .map(|argument| argument.trim_start_matches("-latexoption=").to_owned())
            .collect::<Vec<_>>()
    };
    let memory = "-cnf-line=extra_mem_top=12000000";
    assert_eq!(
        own(set.for_latexmk(TexFlavor::Pdflatex, "texlive")),
        [memory, "-8bit", "-enc"]
    );
    assert_eq!(
        own(set.for_latexmk(TexFlavor::Pdflatex, "miktex")),
        ["-max-print-line=200", "-8bit", "-enc"]
    );
    for kind in ["texlive", "miktex"] {
        assert_eq!(
            own(set.for_latexmk(TexFlavor::Lualatex, kind)),
            [memory, "-8bit"]
        );
    }
    let outcomes: Vec<_> = check(PDFLATEX, line, "miktex")
        .unwrap()
        .into_iter()
        .map(|option| option.outcome)
        .collect();
    assert_eq!(outcomes, [NotHere, Added, Added, Added]);
}

#[test]
fn each_distribution_gets_the_options_its_programs_know() {
    const UPLATEX: Compiler = Compiler::Tex(TexFlavor::Uplatex);
    let use_in = |compiler, line: &str, kind| {
        let checked = check(compiler, line, kind).unwrap();
        assert_eq!(checked.len(), 1, "{line}: {checked:?}");
        checked[0].outcome
    };
    for (compiler, line, texlive, miktex) in [
        (PDFLATEX, "-debug-format", Added, NotHere),
        (UPLATEX, "-debug-format", Added, NotHere),
        (LUALATEX, "-debug-format", Added, Added),
        (PDFLATEX, "-file-line-error-style", Added, Added),
        (XELATEX, "-fmt=mylatex", Added, Added),
        (PDFLATEX, "-src-specials", Added, Added),
        (LUALATEX, "-src-specials", NotHere, NotHere),
        (PDFLATEX, "-translate-file=cp1250", Added, Added),
        (UPLATEX, "-translate-file=cp1250", Added, Added),
        (XELATEX, "-translate-file=cp1250", Added, NotHere),
        (PDFLATEX, "-trace=error", NotHere, Added),
        (PDFLATEX, "-trace", NotHere, NeedsValue),
        (PDFLATEX, "-max-print-line=wide", NotHere, NeedsNumber),
        (PDFLATEX, "-synctex=1", AlreadyOn, AlreadyOn),
        (UPLATEX, "-synctex=1", AlreadyOn, NotHere),
        (PDFLATEX, "-job-name=paper", SetByOleafly, SetByOleafly),
        (
            PDFLATEX,
            "-record-package-usages=/tmp/x",
            OtherTask,
            OtherTask,
        ),
        (
            Compiler::Latexmk,
            "-record-package-usages=/tmp/x",
            OtherTask,
            OtherTask,
        ),
    ] {
        assert_eq!(use_in(compiler, line, "texlive"), texlive, "{line}");
        assert_eq!(use_in(compiler, line, "miktex"), miktex, "{line} on MiKTeX");
    }
}

#[test]
fn a_refused_option_is_named_only_when_the_user_added_it() {
    let latexmk = "Latexmk: -made-up unknown option\nLatexmk: Bad options specified\n";
    let stopped = crate::tex_errors::parse_tex_log_errors(latexmk);
    let explain = |output: &str, arguments: &[&str], kind: &str| {
        let mut errors = crate::tex_errors::parse_tex_log_errors(output);
        let arguments: Vec<String> = arguments.iter().map(|text| (*text).to_owned()).collect();
        explain_refused_options(&mut errors, output, &arguments, kind);
        errors
    };
    let named = explain(latexmk, &["-silent", "--made-up"], "texlive");
    assert_eq!(named.len(), 1);
    assert_eq!(
        named[0].code.as_deref(),
        Some("tex.compiler_option_refused")
    );
    assert_eq!(named[0].params["options"], "-made-up");
    assert_eq!(explain(latexmk, &["-silent"], "texlive"), stopped);

    let miktex = "Running 'pdflatex -made-up'\n\nSorry, but pdflatex did not succeed.\n";
    let options = ["-silent", "-latexoption=-made-up", "-latexoption=-8bit"];
    let refused = explain(miktex, &options, "miktex");
    assert_eq!(refused[0].params["options"], "-made-up");
    assert!(explain(miktex, &options, "texlive").is_empty());
    assert!(explain(miktex, &["-latexoption=-8bit"], "miktex").is_empty());
    assert!(explain("Running 'pdflatex'\n", &options, "miktex").is_empty());
}

#[test]
fn memory_that_only_counts_while_formats_are_built_is_not_passed() {
    let kept = "-cnf-line=main_memory=12000000";
    for compiler in [PDFLATEX, Compiler::Latexmk] {
        assert_eq!(only_use(compiler, kept), NoEffect);
        let miktex = check(compiler, "-main-memory=12000000", "miktex").unwrap();
        assert_eq!(miktex[0].outcome, NoEffect);
    }
    assert!(options(&[(PDFLATEX, kept)])
        .for_latexmk(TexFlavor::Pdflatex, "texlive")
        .is_empty());
}
