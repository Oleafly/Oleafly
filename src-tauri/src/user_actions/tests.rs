use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::import::{filter_vscode_settings, read_import_file};
use super::*;
use crate::trust::testing::LinkedFixture;

static NEXT_RUN: AtomicUsize = AtomicUsize::new(0);

struct Bench {
    fixture: LinkedFixture,
    project_id: String,
    root: PathBuf,
}

impl Bench {
    fn new() -> Self {
        let fixture = LinkedFixture::new();
        let (project_id, root) = fixture.link("my paper");
        Self {
            fixture,
            project_id,
            root,
        }
    }

    fn node(&self, script: &str) -> StepRequest {
        self.program(&["node", "-e", script])
    }

    fn program(&self, argv: &[&str]) -> StepRequest {
        StepRequest {
            project_id: self.project_id.clone(),
            run_id: format!("test-{}", NEXT_RUN.fetch_add(1, Ordering::Relaxed)),
            start: StepStart::Program {
                argv: argv.iter().map(|argument| (*argument).to_owned()).collect(),
            },
            folder: StepFolder::Project,
            stdin: None,
            env: BTreeMap::new(),
            capture: true,
            detached: false,
            limit_seconds: Some(60),
        }
    }

    fn run(&self, request: StepRequest) -> (Result<StepResult, AppError>, Vec<StepEvent>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&events);
        let result = tauri::async_runtime::block_on(async move {
            let slot = RunSlot::open(&request.run_id, "main")?;
            run::step(request, slot, move |event| seen.lock().unwrap().push(event)).await
        });
        let events = events.lock().unwrap().clone();
        (result, events)
    }

    fn stdout(&self, request: StepRequest) -> String {
        let (result, events) = self.run(request);
        let result = result.unwrap();
        assert_eq!(result.code, Some(0), "{events:?}");
        result.stdout.unwrap()
    }
}

fn printed(events: &[StepEvent], wanted: OutputStream) -> String {
    events
        .iter()
        .filter_map(|event| match event {
            StepEvent::Output { stream, text } if *stream == wanted => Some(text.as_str()),
            _ => None,
        })
        .collect()
}

#[test]
fn arguments_reach_the_program_exactly_as_they_were_given() {
    let bench = Bench::new();
    let tricky = [
        "$(touch pwned)",
        "; echo pwned",
        "`id`",
        "a b",
        "a\"b",
        "%PATH%",
        "&& echo pwned",
        "| more",
        "[x]",
        "*.tex",
        "",
        "数学.tex",
        "back\\slash\\",
    ];
    let mut argv = vec![
        "node",
        "-e",
        "console.log(JSON.stringify(process.argv.slice(1)))",
    ];
    argv.extend(tricky);
    let printed = bench.stdout(bench.program(&argv));
    let arrived: Vec<String> = serde_json::from_str(printed.trim()).unwrap();
    assert_eq!(arrived, tricky);
    assert!(!bench.root.join("pwned").exists());
}

#[test]
fn both_streams_arrive_and_the_exit_code_is_kept() {
    let bench = Bench::new();
    let (result, events) = bench.run(bench.node(
        "process.stdout.write('héllo\\n');process.stderr.write('oops\\n');process.exitCode=3",
    ));
    let result = result.unwrap();
    assert_eq!(result.outcome, StepOutcome::Finished);
    assert_eq!(result.code, Some(3));
    assert_eq!(result.stdout.as_deref(), Some("héllo\n"));
    assert_eq!(printed(&events, OutputStream::Stdout), "héllo\n");
    assert_eq!(printed(&events, OutputStream::Stderr), "oops\n");
}

#[test]
fn a_program_reads_the_selection_and_sees_oleaflys_values() {
    let bench = Bench::new();
    let mut request = bench.node(
        "process.stdin.on('data',d=>process.stdout.write(d+'|'+process.env.OLEAFLY_LINE+'|'+require('path').basename(process.cwd())))",
    );
    request.stdin = Some("b\na".into());
    request.env.insert("OLEAFLY_LINE".into(), "7".into());
    assert_eq!(bench.stdout(request), "b\na|7|my paper");
}

#[test]
fn a_program_that_ignores_its_input_does_not_hang_the_step() {
    let bench = Bench::new();
    let mut request = bench.node("process.stdin.destroy();console.log('done')");
    request.stdin = Some("x".repeat(4 * 1024 * 1024));
    assert_eq!(bench.stdout(request).trim(), "done");
}

#[test]
fn a_flood_of_output_is_cut_to_its_start_and_end() {
    let bench = Bench::new();
    let mut request = bench.node(
        "const line='x'.repeat(99)+'\\n';let n=0;(function go(){while(n<300000){n++;if(!process.stdout.write(line)){process.stdout.once('drain',go);return}}process.stdout.write('the end')})()",
    );
    request.limit_seconds = Some(120);
    let (result, events) = bench.run(request);
    let result = result.unwrap();
    assert!(result.too_long);
    assert_eq!(result.stdout, None);
    let text = printed(&events, OutputStream::Stdout);
    assert!(text.len() < 5 * 1024 * 1024, "{} bytes", text.len());
    assert!(text.ends_with("the end"));
    assert!(events
        .iter()
        .any(|event| matches!(event, StepEvent::Skipped { bytes } if *bytes > 20_000_000)));
    assert!(events.len() < 4000, "{} messages", events.len());
}

#[test]
fn output_printed_just_before_the_end_is_complete() {
    let bench = Bench::new();
    let request = bench.node("require('fs').writeSync(1,'y'.repeat(60000));process.exit(0)");
    assert_eq!(bench.stdout(request).len(), 60000);
}

fn spawns_a_child(then: &str) -> String {
    format!(
        "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{{require(\"fs\").appendFileSync(\"beat\",\"x\")}},50)'],{{stdio:'inherit'}});{then}"
    )
}

fn beats(root: &Path) -> u64 {
    std::fs::metadata(root.join("beat")).map_or(0, |metadata| metadata.len())
}

fn assert_quiet(root: &Path) {
    std::thread::sleep(Duration::from_millis(300));
    let before = beats(root);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(beats(root), before, "a program kept running");
}

#[test]
fn stop_ends_the_program_and_everything_it_started() {
    let bench = Bench::new();
    let request = bench.node(&spawns_a_child("setInterval(()=>{},1000)"));
    let run_id = request.run_id.clone();
    let root = bench.root.clone();
    let stopper = std::thread::spawn(move || {
        let started = Instant::now();
        while beats(&root) == 0 && started.elapsed() < Duration::from_secs(30) {
            std::thread::sleep(Duration::from_millis(20));
        }
        stop_where(|id, _| id == run_id);
    });
    let (result, _) = bench.run(request);
    stopper.join().unwrap();
    assert_eq!(result.unwrap().outcome, StepOutcome::Stopped);
    assert!(beats(&bench.root) > 0);
    assert_quiet(&bench.root);
}

#[test]
fn a_time_limit_ends_the_whole_tree_too() {
    let bench = Bench::new();
    let mut request = bench.node(&spawns_a_child("setInterval(()=>{},1000)"));
    request.limit_seconds = Some(3);
    let (result, _) = bench.run(request);
    assert_eq!(result.unwrap().outcome, StepOutcome::TimedOut);
    assert_quiet(&bench.root);
}

#[test]
fn a_program_left_open_does_not_keep_the_step_waiting() {
    let bench = Bench::new();
    let request = bench.node(
        "const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{console.log(1);setTimeout(()=>require(\"fs\").writeFileSync(\"survived\",\"\"),300)},2300)'],{stdio:'inherit',detached:true});c.unref();console.log('opened')",
    );
    let started = Instant::now();
    assert_eq!(bench.stdout(request).trim(), "opened");
    assert!(started.elapsed() < Duration::from_millis(2300));
    std::thread::sleep(Duration::from_secs(4));
    assert!(bench.root.join("survived").exists());
}

#[test]
fn a_detached_program_goes_on_and_an_early_failure_is_reported() {
    let bench = Bench::new();
    let mut request = bench.node("setTimeout(()=>require('fs').writeFileSync('later',''),1500)");
    request.detached = true;
    assert_eq!(bench.run(request).0.unwrap().outcome, StepOutcome::Started);
    std::thread::sleep(Duration::from_secs(3));
    assert!(bench.root.join("later").exists());

    let mut request = bench.program(&["node", "--no-such-flag"]);
    request.detached = true;
    let failed = bench.run(request).0.unwrap();
    assert_eq!(failed.outcome, StepOutcome::Finished);
    assert_ne!(failed.code, Some(0));
}

#[test]
fn scripts_run_with_their_arguments_and_leave_no_file_behind() {
    let bench = Bench::new();
    let mut request = bench.program(&[]);
    request.start = StepStart::Script {
        language: ScriptLanguage::Node,
        code: "console.log(__filename);\r\nconsole.log(JSON.stringify(process.argv.slice(2)))"
            .into(),
        args: vec!["$HOME".into(), "two words".into()],
    };
    let printed = bench.stdout(request);
    let mut lines = printed.lines();
    let file = PathBuf::from(lines.next().unwrap());
    assert_eq!(lines.next(), Some(r#"["$HOME","two words"]"#));
    assert!(!file.exists());
}

#[test]
fn a_powershell_script_may_start_with_its_parameters() {
    let encoding = "[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false);";
    let text = |code: &str| programs::script_file_text(ScriptLanguage::Powershell, code);
    assert_eq!(text("echo 1"), format!("\u{feff}{encoding}echo 1"));
    let declared = "# Counts (words\n<# param( #>\nusing namespace System.IO\n[CmdletBinding()]\nparam(\n  [string]$File = \"a)`\"b\", # the (file\n  [int]$N = (1 + 2)\n)";
    assert_eq!(
        text(&format!("{declared}\necho $File")),
        format!("\u{feff}{declared};{encoding}\necho $File")
    );
    assert_eq!(
        text("using namespace System.IO\necho 1"),
        format!("\u{feff}using namespace System.IO;{encoding}\necho 1")
    );
    assert_eq!(
        text("$param = 1\nparam (1)"),
        format!("\u{feff}{encoding}$param = 1\nparam (1)")
    );

    let bench = Bench::new();
    if programs::interpreter(
        ScriptLanguage::Powershell,
        &bench.root,
        &programs::search_dirs(),
    )
    .is_err()
    {
        return;
    }
    let mut request = bench.program(&[]);
    request.start = StepStart::Script {
        language: ScriptLanguage::Powershell,
        code: "param([string]$Name, [int]$Times = 1)\nWrite-Output (\"$Name|\" * $Times)".into(),
        args: vec!["-Name".into(), "数学".into(), "-Times".into(), "2".into()],
    };
    assert_eq!(bench.stdout(request).trim(), "数学|数学|");
}

#[test]
fn a_python_script_does_not_load_modules_from_the_project() {
    let bench = Bench::new();
    if programs::interpreter(
        ScriptLanguage::Python,
        &bench.root,
        &programs::search_dirs(),
    )
    .is_err()
    {
        return;
    }
    for name in ["json.py", "sitecustomize.py"] {
        std::fs::write(bench.root.join(name), "print('from the project')").unwrap();
    }
    let mut request = bench.program(&[]);
    request.start = StepStart::Script {
        language: ScriptLanguage::Python,
        code: "import json\nprint(json.dumps([1]))".into(),
        args: Vec::new(),
    };
    assert_eq!(bench.stdout(request).trim(), "[1]");
}

#[test]
fn shell_and_powershell_scripts_keep_unicode() {
    let bench = Bench::new();
    let scripts = [
        (ScriptLanguage::Shell, "printf '%s|%s' \"$1\" \"$(cat)\""),
        (
            ScriptLanguage::Powershell,
            "Write-Output \"$($args[0])|$([Console]::In.ReadToEnd())\"",
        ),
        (
            ScriptLanguage::Python,
            "import sys\nprint(sys.argv[1] + '|' + sys.stdin.read())",
        ),
    ];
    for (language, code) in scripts {
        let dirs = programs::search_dirs();
        if programs::interpreter(language, &bench.root, &dirs).is_err() {
            eprintln!("{language:?} is not on this computer");
            continue;
        }
        let mut request = bench.program(&[]);
        request.start = StepStart::Script {
            language,
            code: code.into(),
            args: vec!["naïve 数学".into()],
        };
        if language != ScriptLanguage::Python {
            request.stdin = Some("été".into());
            assert_eq!(
                bench.stdout(request).trim(),
                "naïve 数学|été",
                "{language:?}"
            );
        } else {
            request.stdin = Some("ok".into());
            assert_eq!(bench.stdout(request).trim(), "naïve 数学|ok");
        }
    }
}

#[test]
fn steps_run_in_the_folder_they_ask_for() {
    let bench = Bench::new();
    std::fs::create_dir_all(bench.root.join("sections")).unwrap();
    std::fs::write(bench.root.join("sections/intro.tex"), "").unwrap();
    let cwd = "process.stdout.write(process.cwd().replace(/\\\\/g,'/'))";
    let mut request = bench.node(cwd);
    request.folder = StepFolder::File {
        path: "sections/intro.tex".into(),
    };
    assert!(bench.stdout(request).ends_with("/my paper/sections"));

    let folders = folders(&bench.project_id).unwrap();
    let mut request = bench.node("process.stdout.write(process.env.BIBINPUTS)");
    request.folder = StepFolder::Build;
    let search = bench.stdout(request).replace('\\', "/");
    assert!(search.starts_with(&folders.project), "{search}");
    assert_eq!(folders.build_name, "_oleafly_entry");

    let mut request = bench.node(cwd);
    request.folder = StepFolder::File {
        path: "../outside.tex".into(),
    };
    assert_eq!(
        bench.run(request).0.unwrap_err().code,
        "actions.folder_missing"
    );
}

#[test]
fn what_cannot_start_says_why() {
    let bench = Bench::new();
    std::fs::write(bench.root.join("notes.txt"), "").unwrap();
    std::fs::write(bench.root.join("tool.ps1"), "").unwrap();
    let code = |argv: &[&str]| bench.run(bench.program(argv)).0.unwrap_err().code;
    assert_eq!(code(&["no-such-program-here"]), "actions.program_not_found");
    assert_eq!(code(&["./missing"]), "actions.program_not_found");
    assert_eq!(code(&["./notes.txt"]), "actions.not_a_program");
    assert_eq!(code(&["bad;name"]), "actions.program_not_found");
    assert_eq!(code(&[]), "actions.invalid_step");
    if cfg!(windows) {
        assert_eq!(code(&["./tool.ps1"]), "actions.powershell_script");
    }
    let mut request = bench.node("0");
    request.env.insert("PATH".into(), "/evil".into());
    assert_eq!(
        bench.run(request).0.unwrap_err().code,
        "actions.invalid_step"
    );
    let mut request = bench.node("0");
    request.env.insert("OLEAFLY_X".into(), "a\0b".into());
    assert_eq!(
        bench.run(request).0.unwrap_err().code,
        "actions.invalid_step"
    );
}

#[test]
fn a_program_in_the_project_starts_by_its_path_and_not_by_its_name() {
    let bench = Bench::new();
    let name = if cfg!(windows) { "hello.cmd" } else { "hello" };
    let text = if cfg!(windows) {
        "@echo hi %1\r\n"
    } else {
        "#!/bin/sh\necho hi \"$1\"\n"
    };
    let file = bench.root.join(name);
    std::fs::write(&file, text).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    assert_eq!(
        bench
            .stdout(bench.program(&[&format!("./{name}"), "there"]))
            .trim(),
        "hi there"
    );
    assert_eq!(
        bench.run(bench.program(&["hello"])).0.unwrap_err().code,
        "actions.program_not_found"
    );
}

#[test]
fn a_run_holds_one_step_and_a_closed_window_stops_its_own_runs() {
    let first = RunSlot::open("run-a", "window-1").unwrap();
    assert!(RunSlot::open("run-a", "window-1").is_err());
    let second = RunSlot::open("run-b", "window-2").unwrap();
    release_window("window-1");
    assert!(*first.stop.borrow());
    assert!(!*second.stop.borrow());
    drop(first);
    assert!(RunSlot::open("run-a", "window-1").is_ok());
}

#[test]
fn a_restricted_folder_refuses_actions() {
    let bench = Bench::new();
    let refused =
        crate::trust::require_trusted(&bench.project_id, Capability::Actions).unwrap_err();
    assert_eq!(refused.code, "trust.actions");
    bench
        .fixture
        .trust(&bench.project_id, crate::trust::TrustScope::Folder);
    assert!(crate::trust::require_trusted(&bench.project_id, Capability::Actions).is_ok());
    assert!(crate::trust::write_needs_approval("oleafly-actions.json"));
}

#[test]
fn a_file_stamp_follows_the_content_and_stays_in_the_project() {
    let bench = Bench::new();
    std::fs::write(bench.root.join("a.txt"), "one").unwrap();
    let stamp = |path: &str| file_stamp(&bench.project_id, path);
    let first = stamp("a.txt").unwrap();
    assert!(first.is_some());
    std::thread::sleep(Duration::from_millis(20));
    std::fs::write(bench.root.join("a.txt"), "one").unwrap();
    assert_eq!(stamp("a.txt").unwrap(), first);
    std::fs::write(bench.root.join("a.txt"), "two").unwrap();
    assert_ne!(stamp("a.txt").unwrap(), first);
    assert_eq!(stamp("missing.txt").unwrap(), None);
    let outside = tempfile::NamedTempFile::new().unwrap();
    assert!(stamp(&outside.path().to_string_lossy()).is_err());
    let build = crate::paths::build_dir(&bench.project_id).unwrap();
    std::fs::write(build.join("x.glo"), "g").unwrap();
    assert!(stamp(&slashed(&build.join("x.glo"))).unwrap().is_some());
}

#[test]
fn vscode_settings_import_keeps_only_latex_workshop_keys() {
    let dir = tempfile::tempdir().unwrap();
    let settings = dir.path().join("settings.json");
    std::fs::write(
        &settings,
        r#"{
            // user comment
            "http.proxy": "http://secret:token@proxy.internal:8080",
            "anthropic.apiKey": "sk-ant-secret",
            /* block comment */
            "latex-workshop.latex.tools": [{"name": "gls", "command": "makeglossaries", "args": ["%DOCFILE%"]}],
            "latex-workshop.latex.recipes": [{"name": "Glossary", "tools": ["gls"]}],
            "editor.fontSize": 14,
        }"#,
    )
    .unwrap();
    let picked = read_import_file(&settings).unwrap();
    assert_eq!(picked.kind, "vscode");
    assert_eq!(picked.name, "settings.json");
    let parsed: serde_json::Value = serde_json::from_str(&picked.text).unwrap();
    let obj = parsed.as_object().unwrap();
    assert_eq!(obj.len(), 2);
    assert!(obj.contains_key("latex-workshop.latex.tools"));
    assert!(obj.contains_key("latex-workshop.latex.recipes"));
    assert!(!picked.text.contains("secret"));
    assert!(!picked.text.contains("sk-ant"));
    assert!(!picked.text.contains("fontSize"));

    let actions = dir.path().join("team.json");
    std::fs::write(
        &actions,
        r#"{"actions":[{"id":"a","name":"A","steps":[]}]}"#,
    )
    .unwrap();
    let picked_actions = read_import_file(&actions).unwrap();
    assert_eq!(picked_actions.kind, "actions");

    let ini = dir.path().join("texstudio.ini");
    std::fs::write(&ini, "[texmaker]\n").unwrap();
    assert_eq!(read_import_file(&ini).unwrap().kind, "ini");

    let mac = dir.path().join("Macro_1.txsMacro");
    std::fs::write(&mac, "{}").unwrap();
    assert_eq!(read_import_file(&mac).unwrap().kind, "txsMacro");

    let large = dir.path().join("huge.json");
    std::fs::write(&large, vec![b' '; 4 * 1024 * 1024 + 1]).unwrap();
    assert!(read_import_file(&large).unwrap_err().contains("4 MB"));

    assert!(filter_vscode_settings("[]").is_err());
}

#[test]
fn a_pdf_open_in_a_viewer_does_not_block_the_next_compile() {
    let dir = tempfile::tempdir().unwrap();
    let pdf = dir.path().join("_oleafly_entry.pdf");
    std::fs::write(&pdf, "one").unwrap();
    let copies = dir.path().join("copies");
    let first = super::pdf_to_open(&pdf, "My: thesis/ä", &copies).unwrap();
    if !cfg!(windows) {
        assert_eq!(first, pdf);
        return;
    }
    assert_eq!(first, copies.join("My thesisä preview.pdf"));
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let viewer = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&first)
            .unwrap();
        std::fs::write(&pdf, "two").unwrap();
        let second = super::pdf_to_open(&pdf, "My: thesis/ä", &copies).unwrap();
        assert_eq!(second, copies.join("My thesisä preview 2.pdf"));
        assert_eq!(std::fs::read_to_string(&second).unwrap(), "two");
        drop(viewer);
    }
}
