use super::*;
use oleafly_latex_live::{PageInfo, PageOverlay, PixelRect};

#[test]
fn only_plain_paths_inside_the_documents_folder_reach_the_engine() {
    assert_eq!(inside("", "main.tex").as_deref(), Some("main.tex"));
    assert_eq!(
        inside("v2/", "v2/parts/a.tex").as_deref(),
        Some("parts/a.tex")
    );
    for path in [
        "main.tex",
        "v2/",
        "v2/../secret.tex",
        "v2/./a.tex",
        "v2//a.tex",
        "v2/C:/a.tex",
        "v2/a\\b.tex",
    ] {
        assert_eq!(inside("v2/", path), None, "{path}");
    }
    assert_eq!(inside("", ENTRY_TEX), None);
}

#[test]
fn the_engines_file_names_become_project_paths() {
    assert_eq!(project_path("v2/", "./a.tex").as_deref(), Some("v2/a.tex"));
    assert_eq!(project_path("", "a.tex").as_deref(), Some("a.tex"));
    assert_eq!(project_path("", ENTRY_TEX), None);
    assert_eq!(project_path("", "../a.tex"), None);
    let absolute = if cfg!(windows) {
        "C:/tex/article.cls"
    } else {
        "/tex/article.cls"
    };
    assert_eq!(project_path("", absolute), None);
}

#[test]
fn the_documents_folder_is_named_from_the_project() {
    let root = Path::new("project");
    assert_eq!(folder_prefix(root, Some(&root.join("a").join("b"))), "a/b/");
    assert_eq!(folder_prefix(root, Some(root)), "");
    assert_eq!(folder_prefix(root, None), "");
}

#[test]
fn problems_leave_out_chatter_and_put_errors_first() {
    let said = |severity, message: &str| Diagnostic {
        severity,
        path: Some("main.tex".into()),
        line: Some(3),
        message: message.into(),
        help: Vec::new(),
        source: None,
    };
    let problems = problems_of(
        "",
        vec![
            said(Severity::Info, "Checking defaults"),
            said(Severity::Warning, "No file _oleafly_entry.aux"),
            said(Severity::Warning, "Reference `a' undefined"),
            said(Severity::Error, "Undefined control sequence"),
            Diagnostic {
                path: Some(REST_TEX.into()),
                ..said(Severity::Error, "Missing $ inserted")
            },
        ],
    );
    let messages: Vec<&str> = problems
        .iter()
        .map(|problem| problem.message.as_str())
        .collect();
    assert_eq!(
        messages,
        ["Undefined control sequence", "Reference `a' undefined"]
    );
}

fn head_of(body: &[u8]) -> (serde_json::Value, &[u8]) {
    let length = u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    (
        serde_json::from_slice(&body[4..4 + length]).unwrap(),
        &body[4 + length..],
    )
}

#[test]
fn a_reply_is_a_length_its_json_and_the_pixels_in_order() {
    let raster = |index, region, pixel: [u8; 4]| RasterPage {
        index,
        region,
        data: [
            &1_u32.to_le_bytes()[..],
            &1_u32.to_le_bytes()[..],
            &pixel[..],
        ]
        .concat(),
    };
    let frame = Frame {
        published: true,
        page_count: 2,
        changed: vec![0, 1],
        page_info: vec![PageInfo {
            index: 0,
            size: [612.0, 792.0],
            overlay: PageOverlay::default(),
        }],
        rasters: vec![
            raster(0, None, [1, 2, 3, 4]),
            raster(
                1,
                Some(PixelRect {
                    x: 7,
                    y: 9,
                    width: 1,
                    height: 1,
                }),
                [5, 6, 7, 8],
            ),
        ],
        outcome: Outcome::Spotless,
        aborted: None,
        tail_pending: true,
        messages: Vec::new(),
        tex_ms: 1.5,
        render_ms: 0.5,
        unsupported_pages: 0,
    };
    let body = encode_frame(&frame, Some(false), None).unwrap();
    let (head, pixels) = head_of(&body);
    assert_eq!(head["pageCount"], 2);
    assert_eq!(head["pages"][0]["width"], 612.0);
    assert_eq!(head["rasters"][0]["at"], serde_json::Value::Null);
    assert_eq!(head["rasters"][1]["at"], serde_json::json!([7, 9]));
    assert_eq!(head["rasters"][1]["bytes"], 4);
    assert_eq!(head["rerun"], false);
    assert_eq!(head["problems"], serde_json::Value::Null);
    assert_eq!(pixels, [1, 2, 3, 4, 5, 6, 7, 8]);
}

#[test]
fn a_strange_scale_is_brought_into_range() {
    assert_eq!(usable_scale(f32::NAN), 1.0);
    assert_eq!(usable_scale(1000.0), MAX_SCALE);
    assert_eq!(usable_scale(0.0), MIN_SCALE);
    assert_eq!(usable_scale(1.5), 1.5);
}

#[test]
fn a_session_that_ended_is_reported_as_stopped() {
    let error = open_session("no-such-project", 1).err().unwrap();
    assert_eq!(
        crate::app_error::code(&error).as_deref(),
        Some("live_pages.stopped")
    );
}

fn code_of<T>(answer: Result<T, String>) -> Option<String> {
    crate::app_error::code(&answer.err()?)
}

#[tokio::test]
async fn requests_for_a_session_that_ended_say_so_and_stopping_it_again_is_fine() {
    let id = || "no-such-project".to_owned();
    let view = LiveView {
        first: 0,
        last: 0,
        scale: 1.0,
    };
    let answers = [
        code_of(latex_live_compile(id(), 1, LiveSources::default(), view).await),
        code_of(latex_live_finish(id(), 1).await),
        code_of(latex_live_pass(id(), 1).await),
        code_of(latex_live_draw(id(), 1, vec![0], 1.0).await),
        code_of(latex_live_text(id(), 1).await),
        code_of(latex_live_page_of(id(), 1, "main.tex".into(), 1).await),
        code_of(latex_live_source_of(id(), 1, 0, 1.0, 1.0).await),
    ];
    for answer in answers {
        assert_eq!(answer.as_deref(), Some("live_pages.stopped"));
    }
    assert!(latex_live_source_of(id(), 1, 0, f64::NAN, 1.0)
        .await
        .unwrap()
        .is_none());
    latex_live_cancel(id(), 1).await.unwrap();
    latex_live_stop(id(), None).await.unwrap();
}

#[test]
fn what_went_wrong_with_the_engine_has_words_of_its_own() {
    for (error, code) in [
        (LiveError::Stopped, "live_pages.stopped"),
        (LiveError::TimedOut, "live_pages.timed_out"),
        (LiveError::Start("no pack".into()), "live_pages.not_started"),
        (LiveError::Refused("no base".into()), "live_pages.failed"),
    ] {
        assert_eq!(
            crate::app_error::code(&explain(error)).as_deref(),
            Some(code)
        );
    }
}

/// The live commands against a program that stands in for the engine. It is a
/// copy of the shell, which runs the file named after the engine's first
/// argument, and that file sends prepared replies.
#[cfg(target_os = "linux")]
mod with_an_engine {
    use super::*;
    use serde_json::{json, Value};
    use tauri::ipc::{InvokeResponseBody, IpcResponse};

    const PROJECT: &str = "live-pages";
    const MAIN: &str = "paper/main.tex";

    struct App {
        _directory: tempfile::TempDir,
        _env: MutexGuard<'static, ()>,
    }

    impl App {
        fn new() -> Self {
            let env = crate::paths::data_dir_env_lock();
            let directory = tempfile::tempdir().unwrap();
            std::env::set_var("OLEAFLY_DATA_DIR", directory.path());
            let root = crate::paths::create_project_dir(PROJECT).unwrap();
            std::fs::create_dir(root.join("paper")).unwrap();
            std::fs::write(
                root.join(MAIN),
                "\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n",
            )
            .unwrap();
            let meta = crate::project::ProjectMeta {
                name: PROJECT.into(),
                main_doc: MAIN.into(),
                engine: "latex".into(),
                ..crate::project::ProjectMeta::default()
            };
            crate::project::write_meta_at(&root.join("project.json"), &meta).unwrap();
            Self {
                _directory: directory,
                _env: env,
            }
        }

        /// Returns false where there is no engine to stand in for.
        fn install_engine(&self, replies: &[Value], ending: &str) -> bool {
            let Some(program) = toolchain::tests::set_up_program() else {
                return false;
            };
            std::fs::copy("/bin/sh", program).unwrap();
            let folder = toolchain::cache_dir().unwrap();
            std::fs::create_dir_all(&folder).unwrap();
            let replies: Vec<u8> = replies
                .iter()
                .flat_map(oleafly_latex_live::engine_reply)
                .collect();
            std::fs::write(folder.join("replies"), replies).unwrap();
            std::fs::write(folder.join("preview"), format!("cat replies\n{ending}\n")).unwrap();
            true
        }
    }

    impl Drop for App {
        fn drop(&mut self) {
            std::env::remove_var("OLEAFLY_DATA_DIR");
        }
    }

    const READS_ON: &str = "exec cat > /dev/null";

    async fn start() -> Result<LatexLiveStarted, String> {
        latex_live_start(PROJECT.into(), MAIN.into(), Some(false), 1_767_225_600).await
    }

    fn bytes(response: Response) -> Vec<u8> {
        match response.body().unwrap() {
            InvokeResponseBody::Raw(bytes) => bytes,
            InvokeResponseBody::Json(text) => text.into_bytes(),
        }
    }

    fn compiled(status: &str, part: &Value) -> Value {
        let mut reply = json!({ "status": status, "published": true, "pageCount": 1 });
        reply
            .as_object_mut()
            .unwrap()
            .extend(part.as_object().unwrap().clone());
        reply
    }

    fn sources() -> LiveSources {
        serde_json::from_value(json!({
            "revisions": { MAIN: 1, "notes/outside.tex": 1 },
            "texts": { MAIN: "typed" },
        }))
        .unwrap()
    }

    const VIEW: LiveView = LiveView {
        first: 0,
        last: 0,
        scale: 2.0,
    };

    #[tokio::test]
    async fn a_document_is_typeset_drawn_searched_and_stopped() {
        let app = App::new();
        let pixel = json!([1, 0, 0, 0, 1, 0, 0, 0, 9, 8, 7, 6]);
        let ready = app.install_engine(
            &[
                json!({ "status": "ok" }),
                compiled(
                    "compiled",
                    &json!({
                        "pageInfo": [{ "index": 0, "size": [612.0, 792.0], "overlay": {
                            "links": [], "destinations": [{ "name": "sec.1", "xBp": 72.0, "yBp": 90.0 }],
                        } }],
                        "rasters": [{ "index": 0, "data": pixel }],
                        "diagnostics": { "keep": 0, "append": [
                            { "severity": "warning", "path": "main.tex", "line": 3, "message": "Overfull" },
                        ] },
                    }),
                ),
                compiled(
                    "compiled",
                    &json!({ "diagnostics": { "keep": 1, "append": [] } }),
                ),
                json!({ "status": "idle" }),
                compiled("passed", &json!({ "rerun": false })),
                json!({ "status": "rastered", "pages": [{ "index": 0, "data": pixel }] }),
                json!({ "status": "exported", "data": [37, 80, 68, 70] }),
                json!({ "status": "located", "rect": {
                    "pageIndex": 0, "hBp": 10.0, "vBp": 100.0, "widthBp": 50.0, "heightBp": 8.0, "depthBp": 2.0,
                } }),
                json!({ "status": "located", "rect": null, "source": { "path": "main.tex", "line": 3 } }),
                json!({ "status": "error", "message": "nothing there" }),
            ],
            READS_ON,
        );
        if !ready {
            return;
        }
        let started = start().await.unwrap();
        assert!(!started.bibliography);
        let session = started.session;
        let id = || PROJECT.to_owned();

        let body = bytes(
            latex_live_compile(id(), session, sources(), VIEW)
                .await
                .unwrap(),
        );
        let (head, pixels) = head_of(&body);
        assert_eq!(head["pages"][0]["destinations"][0]["name"], "sec.1");
        assert_eq!(
            head["problems"],
            json!([{ "severity": "warning", "path": MAIN, "line": 3, "message": "Overfull" }])
        );
        assert_eq!(pixels, [9, 8, 7, 6]);

        let body = bytes(latex_live_finish(id(), session).await.unwrap());
        assert_eq!(head_of(&body).0["problems"], Value::Null);
        assert!(bytes(latex_live_finish(id(), session).await.unwrap()).is_empty());
        let body = bytes(latex_live_pass(id(), session).await.unwrap());
        assert_eq!(head_of(&body).0["rerun"], false);

        let body = bytes(latex_live_draw(id(), session, vec![0], 1.5).await.unwrap());
        let (head, pixels) = head_of(&body);
        assert_eq!(head["rasters"][0]["width"], 1);
        assert_eq!(pixels, [9, 8, 7, 6]);
        assert_eq!(
            bytes(latex_live_text(id(), session).await.unwrap()),
            b"%PDF"
        );

        let place = latex_live_page_of(id(), session, MAIN.into(), 3)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((place.page, place.y, place.height), (0, 92.0, 10.0));
        assert!(
            latex_live_page_of(id(), session, "notes/outside.tex".into(), 1)
                .await
                .unwrap()
                .is_none()
        );
        let source = latex_live_source_of(id(), session, 0, 12.0, 95.0)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((source.path.as_str(), source.line), (MAIN, 3));
        let refused = latex_live_source_of(id(), session, 0, 1.0, 1.0).await;
        assert_eq!(code_of(refused).as_deref(), Some("live_pages.failed"));

        latex_live_cancel(id(), session).await.unwrap();
        latex_live_stop(id(), Some(session + 1)).await.unwrap();
        assert!(open_session(PROJECT, session).is_ok());
        latex_live_stop(id(), Some(session)).await.unwrap();
        assert!(open_session(PROJECT, session).is_err());
    }

    #[tokio::test]
    async fn an_engine_that_dies_is_forgotten_so_the_next_request_can_start_another() {
        let app = App::new();
        if !app.install_engine(&[json!({ "status": "ok" })], "") {
            return;
        }
        let session = start().await.unwrap().session;
        let answer = latex_live_compile(PROJECT.into(), session, sources(), VIEW).await;
        assert_eq!(code_of(answer).as_deref(), Some("live_pages.stopped"));
        assert!(open_session(PROJECT, session).is_err());
    }

    #[tokio::test]
    async fn a_new_start_replaces_the_projects_engine_and_leaving_ends_it() {
        let app = App::new();
        if !app.install_engine(&[json!({ "status": "ok" })], READS_ON) {
            return;
        }
        let first = start().await.unwrap().session;
        let old = open_session(PROJECT, first).unwrap();
        let second = start().await.unwrap().session;
        assert!(open_session(PROJECT, first).is_err());
        let new = open_session(PROJECT, second).unwrap();
        stop_all().await;
        assert!(!new.session.running());
        tokio::time::timeout(Duration::from_secs(5), async {
            while old.session.running() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert!(open_session(PROJECT, second).is_err());
    }

    #[tokio::test]
    async fn an_engine_that_cant_start_says_why_and_a_missing_one_asks_for_the_download() {
        let app = App::new();
        assert_eq!(
            code_of(start().await).as_deref(),
            Some("live_pages.not_installed")
        );
        if !app.install_engine(&[], "echo 'the pack is broken' >&2; sleep 0.3") {
            return;
        }
        let error = start().await.err().unwrap();
        assert_eq!(
            crate::app_error::code(&error).as_deref(),
            Some("live_pages.not_started")
        );
        let (_, detail) = crate::app_error::parts(&error).unwrap();
        assert_eq!(detail.as_deref(), Some("the pack is broken"));
    }
}
