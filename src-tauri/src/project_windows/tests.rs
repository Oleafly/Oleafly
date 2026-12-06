use super::*;

fn registry_with(labels: &[&str]) -> Registry {
    let mut registry = Registry::default();
    for label in labels {
        registry.open(label, None);
    }
    registry
}

fn placement(x: f64) -> Placement {
    serde_json::from_value(serde_json::json!({
        "x": x, "y": 40.0, "width": 1000.0, "height": 700.0, "maximized": false
    }))
    .unwrap()
}

#[test]
fn only_main_and_numbered_project_windows_are_project_windows() {
    assert!(is_project_window("main"));
    assert!(is_project_window("project-2"));
    assert!(is_project_window("project-17"));
    for other in [
        "preview",
        "update",
        "project-",
        "project-x",
        "project-2b",
        "quick-capture",
        "presentation",
    ] {
        assert!(!is_project_window(other), "{other}");
    }
}

#[test]
fn the_first_window_is_main_and_later_ones_count_up_without_reusing_labels() {
    let mut registry = Registry::default();
    assert_eq!(registry.next_label(), "main");
    registry.open("main", None);
    assert_eq!(registry.next_label(), "project-2");
    registry.open("project-2", None);
    assert_eq!(registry.next_label(), "project-3");
    registry.forget("project-2");
    assert_eq!(registry.next_label(), "project-4");
    registry.forget("main");
    assert_eq!(registry.next_label(), "main");
}

#[test]
fn a_project_open_in_one_window_is_refused_to_every_other_window() {
    let mut registry = registry_with(&["main", "project-2"]);
    assert_eq!(registry.claim("main", "paper"), Claim::Granted);
    registry.settle("main", Some("paper".into()));
    assert_eq!(
        registry.claim("project-2", "paper"),
        Claim::OpenIn("main".into())
    );
    assert_eq!(registry.claim("main", "paper"), Claim::Granted);
    assert_eq!(registry.owner("paper"), Some("main"));
}

#[test]
fn a_claim_in_flight_already_holds_the_project() {
    let mut registry = registry_with(&["main", "project-2"]);
    assert_eq!(registry.claim("main", "paper"), Claim::Granted);
    assert_eq!(
        registry.claim("project-2", "paper"),
        Claim::OpenIn("main".into())
    );
    registry.settle("main", None);
    assert_eq!(registry.claim("project-2", "paper"), Claim::Granted);
}

#[test]
fn a_window_keeps_its_old_project_until_the_switch_settles() {
    let mut registry = registry_with(&["main", "project-2"]);
    registry.claim("main", "paper");
    registry.settle("main", Some("paper".into()));
    assert_eq!(registry.claim("main", "thesis"), Claim::Granted);
    assert_eq!(
        registry.claim("project-2", "paper"),
        Claim::OpenIn("main".into())
    );
    registry.settle("main", Some("thesis".into()));
    assert_eq!(registry.claim("project-2", "paper"), Claim::Granted);
}

#[test]
fn a_window_opened_for_a_project_holds_it_before_its_page_loads() {
    let mut registry = registry_with(&["main"]);
    registry.open(
        "project-2",
        Some(Launch::Project {
            project_id: "paper".into(),
        }),
    );
    assert_eq!(
        registry.claim("main", "paper"),
        Claim::OpenIn("project-2".into())
    );
    assert_eq!(
        registry.take_launch("project-2"),
        Some(Launch::Project {
            project_id: "paper".into()
        })
    );
    assert_eq!(registry.take_launch("project-2"), None);
}

#[test]
fn closing_a_window_frees_its_project() {
    let mut registry = registry_with(&["main", "project-2"]);
    registry.claim("project-2", "paper");
    registry.settle("project-2", Some("paper".into()));
    assert!(registry.forget("project-2"));
    assert_eq!(registry.owner("paper"), None);
    assert_eq!(registry.claim("main", "paper"), Claim::Granted);
}

#[test]
fn the_current_window_is_the_one_focused_last() {
    let mut registry = registry_with(&["main", "project-2", "project-3"]);
    assert_eq!(registry.current(), Some("project-3"));
    registry.focus("main");
    assert_eq!(registry.current(), Some("main"));
    registry.focus("project-2");
    assert_eq!(registry.labels(), ["project-2", "main", "project-3"]);
}

#[test]
fn an_outside_open_of_an_open_project_focuses_its_window() {
    let mut registry = registry_with(&["main", "project-2"]);
    registry.claim("project-2", "paper");
    registry.settle("project-2", Some("paper".into()));
    assert_eq!(
        registry.route(Some("paper"), &[]),
        Route::Focus("project-2".into())
    );
    assert_eq!(
        registry.route(Some("paper"), &["project-2".into()]),
        Route::Focus("project-2".into())
    );
}

#[test]
fn an_outside_open_reuses_a_window_that_shows_only_the_library() {
    let mut registry = registry_with(&["main", "project-2"]);
    registry.claim("main", "paper");
    registry.settle("main", Some("paper".into()));
    registry.focus("main");
    assert_eq!(
        registry.route(Some("thesis"), &[]),
        Route::Here("project-2".into())
    );
    assert_eq!(registry.route(None, &[]), Route::Here("project-2".into()));
}

#[test]
fn an_outside_open_gets_a_new_window_when_every_window_shows_a_project() {
    let mut registry = registry_with(&["main"]);
    registry.claim("main", "paper");
    registry.settle("main", Some("paper".into()));
    assert_eq!(registry.route(Some("thesis"), &[]), Route::NewWindow);
    assert_eq!(registry.route(None, &[]), Route::NewWindow);
}

#[test]
fn a_library_window_already_handed_a_folder_is_not_reused_for_another() {
    let registry = registry_with(&["main"]);
    assert_eq!(
        registry.route(Some("thesis"), &["main".into()]),
        Route::NewWindow
    );
}

#[test]
fn with_no_window_at_all_an_outside_open_goes_to_the_first_window() {
    let registry = Registry::default();
    assert_eq!(
        registry.route(Some("thesis"), &[]),
        Route::Here("main".into())
    );
}

#[test]
fn the_lead_window_stays_put_while_it_shows_a_project() {
    let mut registry = registry_with(&["main"]);
    assert!(registry.elect_lead());
    assert_eq!(registry.lead(), Some("main"));
    registry.claim("main", "paper");
    registry.settle("main", Some("paper".into()));
    registry.open("project-2", None);
    registry.claim("project-2", "thesis");
    registry.settle("project-2", Some("thesis".into()));
    registry.focus("project-2");
    assert!(!registry.elect_lead());
    assert_eq!(registry.lead(), Some("main"));
}

#[test]
fn the_lead_window_moves_when_its_window_closes_or_leaves_its_project() {
    let mut registry = registry_with(&["main", "project-2"]);
    registry.claim("main", "paper");
    registry.settle("main", Some("paper".into()));
    registry.claim("project-2", "thesis");
    registry.settle("project-2", Some("thesis".into()));
    registry.focus("main");
    registry.elect_lead();
    assert_eq!(registry.lead(), Some("main"));

    registry.settle("main", None);
    assert!(registry.elect_lead());
    assert_eq!(registry.lead(), Some("project-2"));

    registry.forget("project-2");
    assert!(registry.elect_lead());
    assert_eq!(registry.lead(), Some("main"));
}

#[test]
fn the_session_lists_windows_most_recent_first_with_their_projects() {
    let mut registry = registry_with(&["main", "project-2"]);
    registry.claim("main", "paper");
    registry.settle("main", Some("paper".into()));
    registry.remember_placement("project-2", placement(300.0));
    registry.focus("main");
    let session = registry.session();
    assert_eq!(session.version, SESSION_VERSION);
    assert_eq!(
        session.windows,
        vec![
            SessionWindow {
                main: true,
                project: Some("paper".into()),
                placement: None
            },
            SessionWindow {
                main: false,
                project: None,
                placement: Some(placement(300.0))
            },
        ]
    );
}

fn session(windows: Vec<SessionWindow>) -> Session {
    Session {
        version: SESSION_VERSION,
        windows,
    }
}

fn window(main: bool, project: Option<&str>) -> SessionWindow {
    SessionWindow {
        main,
        project: project.map(str::to_owned),
        placement: None,
    }
}

#[test]
fn a_single_window_session_restores_nothing() {
    assert_eq!(
        plan_restore(&session(vec![window(true, Some("paper"))])),
        RestorePlan::default()
    );
    assert_eq!(plan_restore(&session(Vec::new())), RestorePlan::default());
}

#[test]
fn every_window_comes_back_with_main_keeping_its_project() {
    let plan = plan_restore(&session(vec![
        window(false, Some("thesis")),
        window(true, Some("paper")),
        window(false, None),
    ]));
    assert_eq!(plan.main.as_deref(), Some("paper"));
    assert_eq!(
        plan.extra,
        vec![window(false, Some("thesis")), window(false, None)]
    );
    assert!(!plan.focus_main);
}

#[test]
fn a_session_without_main_gives_main_the_most_recent_window() {
    let plan = plan_restore(&session(vec![
        window(false, Some("thesis")),
        window(false, Some("paper")),
    ]));
    assert_eq!(plan.main.as_deref(), Some("thesis"));
    assert_eq!(plan.extra, vec![window(false, Some("paper"))]);
    assert!(plan.focus_main);
}

#[test]
fn a_restored_session_never_opens_one_project_twice_or_an_unsafe_id() {
    let plan = plan_restore(&session(vec![
        window(true, Some("paper")),
        window(false, Some("paper")),
        window(false, Some("../escape")),
        window(false, Some("thesis")),
    ]));
    assert_eq!(plan.main.as_deref(), Some("paper"));
    assert_eq!(plan.extra, vec![window(false, Some("thesis"))]);
}

#[test]
fn an_unknown_session_version_is_ignored() {
    let mut old = session(vec![
        window(true, Some("paper")),
        window(false, Some("thesis")),
    ]);
    old.version = 99;
    assert_eq!(plan_restore(&old), RestorePlan::default());
}

#[test]
fn a_session_round_trips_through_its_file_and_damage_reads_as_none() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join(SESSION_FILE);
    let saved = session(vec![window(true, Some("paper")), window(false, None)]);
    write_session(&path, &saved).unwrap();
    assert_eq!(read_session(&path), Some(saved));
    std::fs::write(&path, b"{not json").unwrap();
    assert_eq!(read_session(&path), None);
    assert_eq!(read_session(&directory.path().join("missing.json")), None);
}

mod running_app {
    use super::*;
    use std::ffi::OsString;
    use std::time::{Duration, Instant};
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::{App, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

    struct Scene {
        app: App<MockRuntime>,
        _dir: tempfile::TempDir,
        previous: Option<OsString>,
        _env: MutexGuard<'static, ()>,
    }

    impl Scene {
        fn new() -> Self {
            let env = crate::paths::data_dir_env_lock();
            let dir = tempfile::tempdir().unwrap();
            let previous = std::env::var_os("OLEAFLY_DATA_DIR");
            std::env::set_var("OLEAFLY_DATA_DIR", dir.path());
            std::env::remove_var("OLEAFLY_E2E_WINDOW");
            *registry() = Registry::default();
            let app = mock_builder().build(mock_context(noop_assets())).unwrap();
            Self {
                app,
                _dir: dir,
                previous,
                _env: env,
            }
        }

        fn handle(&self) -> &AppHandle<MockRuntime> {
            self.app.handle()
        }

        fn window(&self, label: &str) -> WebviewWindow<MockRuntime> {
            let window = WebviewWindowBuilder::new(&self.app, label, WebviewUrl::default())
                .build()
                .unwrap();
            register_existing(self.handle(), label);
            window
        }

        fn stray(&self, label: &str) -> WebviewWindow<MockRuntime> {
            WebviewWindowBuilder::new(&self.app, label, WebviewUrl::default())
                .build()
                .unwrap()
        }
    }

    impl Drop for Scene {
        fn drop(&mut self) {
            *registry() = Registry::default();
            match self.previous.take() {
                Some(previous) => std::env::set_var("OLEAFLY_DATA_DIR", previous),
                None => std::env::remove_var("OLEAFLY_DATA_DIR"),
            }
        }
    }

    fn webview(window: &WebviewWindow<MockRuntime>) -> Webview<MockRuntime> {
        window.as_ref().clone()
    }

    fn sorted(mut labels: Vec<String>) -> Vec<String> {
        labels.sort();
        labels
    }

    fn wait_until(what: &str, mut ready: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !ready() {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn saved() -> Option<Session> {
        read_session(&session_file().unwrap())
    }

    #[test]
    fn saving_writes_the_open_windows_and_a_frozen_registry_leaves_the_file_alone() {
        let _scene = Scene::new();
        let _main = _scene.window(MAIN_WINDOW);
        registry().settle(MAIN_WINDOW, Some("alpha-one".into()));
        save_now();
        let session = saved().unwrap();
        assert_eq!(session.windows.len(), 1);
        assert!(session.windows[0].main);
        assert_eq!(session.windows[0].project.as_deref(), Some("alpha-one"));

        freeze();
        assert!(registry().frozen);
        assert_eq!(saved().unwrap().windows.len(), 1);
        let path = session_file().unwrap();
        std::fs::write(&path, b"{\"version\":1}").unwrap();
        save_now();
        freeze();
        assert!(saved().unwrap().windows.is_empty());

        thaw();
        save_now();
        assert_eq!(saved().unwrap().windows.len(), 1);
    }

    #[test]
    fn a_save_asked_for_soon_lands_after_the_delay() {
        let scene = Scene::new();
        let _main = scene.window(MAIN_WINDOW);
        registry().settle(MAIN_WINDOW, Some("beta-two".into()));
        save_soon();
        save_soon();
        wait_until("the delayed save", || {
            saved().is_some_and(|session| {
                session
                    .windows
                    .first()
                    .and_then(|window| window.project.as_deref())
                    == Some("beta-two")
            })
        });
    }

    #[test]
    fn the_current_window_follows_focus_and_events_reach_the_open_windows() {
        let scene = Scene::new();
        let _main = scene.window(MAIN_WINDOW);
        let _other = scene.window("project-2");
        registry().focus("project-2");
        assert_eq!(current_label(scene.handle()).as_deref(), Some("project-2"));
        assert_eq!(
            current_window(scene.handle()).map(|window| window.label().to_owned()),
            Some("project-2".to_owned())
        );
        assert_eq!(
            sorted(open_labels(scene.handle())),
            vec!["main".to_owned(), "project-2".to_owned()]
        );
        assert_eq!(
            emit_to_current(scene.handle(), "menu://test", ()).as_deref(),
            Some("project-2")
        );
        assert_eq!(
            sorted(emit_to_all(scene.handle(), "menu://test", ())),
            vec!["main".to_owned(), "project-2".to_owned()]
        );
        assert!(reveal_label(scene.handle(), "project-2"));
        assert!(!reveal_label(scene.handle(), "project-9"));
        assert_eq!(reveal_current(scene.handle()).as_deref(), Some("project-2"));
        assert_eq!(lead().as_deref(), Some(MAIN_WINDOW));
        assert_eq!(window_lead().as_deref(), Some(MAIN_WINDOW));
    }

    #[test]
    fn a_window_the_registry_never_saw_still_counts_as_open() {
        let scene = Scene::new();
        let _stray = scene.stray("project-4");
        assert_eq!(current_label(scene.handle()).as_deref(), Some("project-4"));
        assert_eq!(open_labels(scene.handle()), vec!["project-4".to_owned()]);
        let _main = scene.stray(MAIN_WINDOW);
        *registry() = Registry::default();
        assert_eq!(current_label(scene.handle()).as_deref(), Some(MAIN_WINDOW));
    }

    #[test]
    fn opening_a_window_builds_the_next_label_and_keeps_its_launch_and_placement() {
        let scene = Scene::new();
        let _main = scene.window(MAIN_WINDOW);
        let label = open_window(
            scene.handle(),
            Some(Launch::Project {
                project_id: "gamma-three".into(),
            }),
            None,
        )
        .unwrap();
        assert_eq!(label, "project-2");
        assert!(scene.app.get_webview_window(&label).is_some());
        assert_eq!(
            registry().take_launch(&label),
            Some(Launch::Project {
                project_id: "gamma-three".into()
            })
        );
        let placed = tauri::async_runtime::block_on(open_window_async(
            scene.handle().clone(),
            None,
            Some(placement(300.0)),
        ))
        .unwrap();
        assert_eq!(placed, "project-3");
        assert!(registry().placement_of(&placed).is_some());
        spawn_open_window(scene.handle(), None);
        wait_until("the spawned window", || {
            scene.app.get_webview_window("project-4").is_some()
        });
        assert_eq!(open_labels(scene.handle()).len(), 4);
    }

    #[test]
    fn a_window_that_cannot_be_built_is_forgotten_and_reported() {
        let scene = Scene::new();
        let _main = scene.window(MAIN_WINDOW);
        let _taken = scene.stray("project-2");
        let failed = open_window(scene.handle(), None, None);
        assert_eq!(failed, Err(crate::i18n::t("errors.windowOpenFailed")));
        assert!(!registry().contains("project-2"));
    }

    #[test]
    fn window_events_track_focus_moves_and_closing() {
        let scene = Scene::new();
        let main = scene.window(MAIN_WINDOW);
        let other = scene.window("project-2");
        let frame = other.as_ref().window();
        on_window_event(&frame, &WindowEvent::Focused(true));
        assert_eq!(labels().first().map(String::as_str), Some("project-2"));
        on_window_event(
            &frame,
            &WindowEvent::Moved(tauri::PhysicalPosition::new(120, 80)),
        );
        on_window_event(
            &frame,
            &WindowEvent::Resized(tauri::PhysicalSize::new(900, 700)),
        );
        let preview = scene.stray("preview");
        on_window_event(&preview.as_ref().window(), &WindowEvent::Destroyed);
        assert!(registry().contains("project-2"));

        on_window_event(&frame, &WindowEvent::Destroyed);
        assert!(!registry().contains("project-2"));
        assert!(!registry().frozen);
        assert_eq!(lead().as_deref(), Some(MAIN_WINDOW));
        on_window_event(&main.as_ref().window(), &WindowEvent::Focused(false));
        assert!(registry().contains(MAIN_WINDOW));
    }

    #[test]
    fn closing_the_last_window_freezes_the_session_before_it_forgets_the_window() {
        let scene = Scene::new();
        let main = scene.window(MAIN_WINDOW);
        registry().settle(MAIN_WINDOW, Some("alpha-one".into()));
        on_window_event(&main.as_ref().window(), &WindowEvent::Destroyed);
        assert!(registry().frozen);
        assert!(!registry().contains(MAIN_WINDOW));
        assert_eq!(
            saved().unwrap().windows[0].project.as_deref(),
            Some("alpha-one")
        );
    }

    #[test]
    fn claiming_a_project_gives_it_to_one_window_and_points_others_there() {
        let scene = Scene::new();
        let main = scene.window(MAIN_WINDOW);
        let other = scene.window("project-2");
        let app = scene.handle().clone();
        let granted =
            window_claim_project(app.clone(), webview(&main), "alpha-one".into()).unwrap();
        assert_eq!(
            granted,
            ClaimReply {
                granted: true,
                window: Some(MAIN_WINDOW.to_owned())
            }
        );
        window_settle_project(app.clone(), webview(&main), Some("alpha-one".into())).unwrap();
        assert_eq!(owner_of("alpha-one").as_deref(), Some(MAIN_WINDOW));
        assert_eq!(project_of(MAIN_WINDOW).as_deref(), Some("alpha-one"));
        let refused =
            window_claim_project(app.clone(), webview(&other), "alpha-one".into()).unwrap();
        assert_eq!(
            refused,
            ClaimReply {
                granted: false,
                window: Some(MAIN_WINDOW.to_owned())
            }
        );
        assert!(window_claim_project(app.clone(), webview(&other), "../up".into()).is_err());
        assert!(window_settle_project(app.clone(), webview(&other), Some("a b".into())).is_err());

        registry().open("project-7", None);
        registry().settle("project-7", Some("ghost-one".into()));
        let regained =
            window_claim_project(app.clone(), webview(&other), "ghost-one".into()).unwrap();
        assert!(regained.granted);
        assert!(!registry().contains("project-7"));

        window_settle_project(app.clone(), webview(&main), None).unwrap();
        assert_eq!(project_of(MAIN_WINDOW), None);
        assert_eq!(window_take_launch(webview(&other)).unwrap(), None);

        let preview = scene.stray("preview");
        assert_eq!(
            window_take_launch(webview(&preview)),
            Err(crate::i18n::t("errors.notProjectWindow"))
        );
        assert!(window_settle_project(app, webview(&preview), None).is_err());
    }

    #[test]
    fn settling_from_a_window_the_registry_lost_puts_it_back() {
        let scene = Scene::new();
        let main = scene.window(MAIN_WINDOW);
        registry().forget(MAIN_WINDOW);
        window_settle_project(
            scene.handle().clone(),
            webview(&main),
            Some("delta-four".into()),
        )
        .unwrap();
        assert_eq!(project_of(MAIN_WINDOW).as_deref(), Some("delta-four"));
    }

    #[test]
    fn a_new_window_for_an_open_project_brings_its_window_forward_instead() {
        let scene = Scene::new();
        let main = scene.window(MAIN_WINDOW);
        let app = scene.handle().clone();
        registry().settle(MAIN_WINDOW, Some("alpha-one".into()));
        let focused = tauri::async_runtime::block_on(window_open_new(
            app.clone(),
            webview(&main),
            Some("alpha-one".into()),
            None,
            None,
        ))
        .unwrap();
        assert_eq!(
            focused,
            OpenedWindow {
                window: MAIN_WINDOW.to_owned(),
                focused: true
            }
        );

        let opened = tauri::async_runtime::block_on(window_open_new(
            app.clone(),
            webview(&main),
            Some("echo-five".into()),
            None,
            None,
        ))
        .unwrap();
        assert!(!opened.focused);
        assert!(scene.app.get_webview_window(&opened.window).is_some());
        assert_eq!(
            registry().take_launch(&opened.window),
            Some(Launch::Project {
                project_id: "echo-five".into()
            })
        );

        registry().open("project-9", None);
        registry().settle("project-9", Some("ghost-two".into()));
        let reopened = tauri::async_runtime::block_on(window_open_new(
            app.clone(),
            webview(&main),
            Some("ghost-two".into()),
            None,
            None,
        ))
        .unwrap();
        assert!(!reopened.focused);
        assert!(!registry().contains("project-9"));

        let library = tauri::async_runtime::block_on(window_open_new(
            app.clone(),
            webview(&main),
            None,
            None,
            None,
        ))
        .unwrap();
        assert!(!library.focused);
        assert_eq!(registry().take_launch(&library.window), None);

        assert!(tauri::async_runtime::block_on(window_open_new(
            app.clone(),
            webview(&main),
            Some("bad id".into()),
            None,
            None,
        ))
        .is_err());
        let preview = scene.stray("preview");
        assert!(tauri::async_runtime::block_on(window_open_new(
            app,
            webview(&preview),
            None,
            None,
            None,
        ))
        .is_err());
    }

    #[test]
    fn the_other_windows_hear_when_a_project_window_closes() {
        use tauri::Listener as _;
        let scene = Scene::new();
        let main = scene.window(MAIN_WINDOW);
        let second = scene.window("project-2");
        let heard = std::sync::Arc::new(Mutex::new(Vec::new()));
        let sink = heard.clone();
        main.listen_any(CLOSED_EVENT, move |event| {
            sink.lock().unwrap().push(event.payload().to_owned());
        });

        on_window_event(&second.as_ref().window(), &WindowEvent::Destroyed);
        on_window_event(
            &scene.stray("preview").as_ref().window(),
            &WindowEvent::Destroyed,
        );

        wait_until("the closed window is announced", || {
            !heard.lock().unwrap().is_empty()
        });
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(*heard.lock().unwrap(), vec!["\"project-2\"".to_owned()]);
    }

    #[test]
    fn a_file_is_handed_to_the_window_that_shows_its_project() {
        use tauri::Listener as _;
        let scene = Scene::new();
        let owner = scene.window("project-2");
        scene.window(MAIN_WINDOW);
        let heard = std::sync::Arc::new(Mutex::new(Vec::new()));
        let sink = heard.clone();
        owner.listen(OPEN_FILE_EVENT, move |event| {
            sink.lock().unwrap().push(event.payload().to_owned());
        });
        registry().settle("project-2", Some("alpha-one".into()));

        assert_eq!(
            window_open_file(
                scene.handle().clone(),
                "alpha-one".into(),
                "chapters/intro.tex".into(),
                Some(12)
            ),
            Ok(true)
        );
        assert_eq!(
            window_open_file(
                scene.handle().clone(),
                "beta-two".into(),
                "main.tex".into(),
                None
            ),
            Ok(false)
        );
        assert!(window_open_file(
            scene.handle().clone(),
            "../escape".into(),
            "main.tex".into(),
            None
        )
        .is_err());
        wait_until("the owner hears the request", || {
            !heard.lock().unwrap().is_empty()
        });
        assert_eq!(
            heard.lock().unwrap().as_slice(),
            [r#"{"projectId":"alpha-one","path":"chapters/intro.tex","line":12}"#]
        );
    }

    #[test]
    fn a_project_open_in_another_window_cannot_be_removed_from_this_one() {
        let scene = Scene::new();
        let main = scene.window(MAIN_WINDOW);
        let other = scene.window("project-2");
        let preview = scene.stray("preview");
        registry().settle("project-2", Some("alpha-one".into()));
        let refused = Err(crate::app_error::AppError::new("project.open_in_another_window").into());
        assert_eq!(
            refuse_if_open_elsewhere(&webview(&main), "alpha-one"),
            refused
        );
        assert_eq!(
            refuse_if_open_elsewhere(&webview(&preview), "alpha-one"),
            refused
        );
        assert_eq!(
            refuse_if_open_elsewhere(&webview(&other), "alpha-one"),
            Ok(())
        );
        assert_eq!(
            refuse_if_open_elsewhere(&webview(&main), "beta-two"),
            Ok(())
        );
    }

    #[test]
    fn a_saved_session_of_several_windows_comes_back_on_launch() {
        let scene = Scene::new();
        let _main = scene.window(MAIN_WINDOW);
        let session = serde_json::json!({
            "version": 1,
            "windows": [
                { "main": false, "project": "beta-two", "placement": null },
                { "main": false, "project": null, "placement": null },
                { "main": true, "project": "alpha-one", "placement": null }
            ]
        });
        let path = session_file().unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, serde_json::to_vec(&session).unwrap()).unwrap();
        restore_session(scene.handle());
        assert_eq!(
            registry().take_launch(MAIN_WINDOW),
            Some(Launch::Project {
                project_id: "alpha-one".into()
            })
        );
        wait_until("the restored windows", || {
            open_labels(scene.handle()).len() == 3
        });
        let launches: Vec<Option<Launch>> = ["project-2", "project-3"]
            .iter()
            .map(|label| registry().take_launch(label))
            .collect();
        assert!(launches.contains(&Some(Launch::Project {
            project_id: "beta-two".into()
        })));
        assert!(launches.contains(&None));
    }

    #[test]
    fn a_session_of_one_window_or_none_restores_nothing() {
        let scene = Scene::new();
        let _main = scene.window(MAIN_WINDOW);
        restore_session(scene.handle());
        let path = session_file().unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            &path,
            br#"{"version":1,"windows":[{"main":true,"project":"alpha-one"}]}"#,
        )
        .unwrap();
        restore_session(scene.handle());
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(open_labels(scene.handle()), vec![MAIN_WINDOW.to_owned()]);
        assert_eq!(registry().take_launch(MAIN_WINDOW), None);
    }
}
