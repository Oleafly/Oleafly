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
