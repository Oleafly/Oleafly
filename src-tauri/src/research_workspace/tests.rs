#[cfg(unix)]
use super::model::ResearchRootOperation;
use super::model::{
    AddResearchRootRequest, LinkedResearchRoot, ResearchDocumentEngine, ResearchProjectRequest,
    ResearchRootAccess, ResearchRootAvailability, ResearchRootConsumer, ResearchRootRole,
    ResearchStarter, ResearchWorkspace,
};
use super::{roots, setup};
use std::collections::{BTreeSet, HashSet};
use std::path::Path;

fn request(engine: ResearchDocumentEngine, starter: ResearchStarter) -> ResearchProjectRequest {
    ResearchProjectRequest {
        name: "Evidence and uncertainty".into(),
        engine,
        starter,
    }
}

#[test]
fn workspace_metadata_round_trips() {
    let temp = tempfile::tempdir().unwrap();
    let path = roots::workspace_path_for_test(temp.path(), "project-one");
    let workspace = ResearchWorkspace {
        version: 1,
        primary_project_id: "project-one".into(),
        roots: vec![LinkedResearchRoot {
            id: "root-a".into(),
            canonical_path: temp.path().to_string_lossy().into_owned(),
            identity: "test-identity".into(),
            label: "Dataset".into(),
            role: ResearchRootRole::Data,
            access: ResearchRootAccess::ReadOnly,
            created_at_ms: 5,
        }],
        updated_at_ms: 6,
    };
    roots::write_workspace_for_test(&path, &workspace).unwrap();
    assert_eq!(
        roots::read_workspace_for_test(&path, "project-one").unwrap(),
        workspace
    );
}

fn in_temporary_library(test: impl FnOnce(&Path)) {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path());
    test(&crate::paths::projects_root().unwrap());
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

const ENGINES: [ResearchDocumentEngine; 5] = [
    ResearchDocumentEngine::Latex,
    ResearchDocumentEngine::Typst,
    ResearchDocumentEngine::Markdown,
    ResearchDocumentEngine::Quarto,
    ResearchDocumentEngine::Calepin,
];

fn create(
    projects: &Path,
    engine: ResearchDocumentEngine,
) -> (String, crate::project::ProjectMeta) {
    let project_id = setup::create_at(projects, request(engine, ResearchStarter::Article)).unwrap();
    let bytes = std::fs::read(projects.join(&project_id).join("project.json")).unwrap();
    (
        project_id,
        crate::project::parse_project_meta(&bytes).unwrap(),
    )
}

fn tree_entries(root: &Path, relative: &str, entries: &mut BTreeSet<String>) {
    for entry in std::fs::read_dir(root.join(relative)).unwrap().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if relative.is_empty() && name == ".git" {
            continue;
        }
        let path = if relative.is_empty() {
            name
        } else {
            format!("{relative}/{name}")
        };
        if entry.file_type().unwrap().is_dir() {
            tree_entries(root, &path, entries);
        }
        entries.insert(path);
    }
}

fn main_source(name: &str, engine: ResearchDocumentEngine) -> String {
    let preview = setup::build_preview(ResearchProjectRequest {
        name: name.into(),
        engine,
        starter: ResearchStarter::Article,
    })
    .unwrap();
    setup::preview_files(&preview)
        .remove(&preview.main_document)
        .flatten()
        .unwrap()
}

#[test]
fn every_engine_preview_has_a_supported_main_document() {
    for (engine, expected_path, expected_engine) in [
        (ResearchDocumentEngine::Latex, "main.tex", "xetex"),
        (ResearchDocumentEngine::Typst, "main.typ", "typst"),
        (ResearchDocumentEngine::Markdown, "main.md", "markdown"),
        (ResearchDocumentEngine::Quarto, "main.qmd", "quarto"),
        (ResearchDocumentEngine::Calepin, "main.typ", "calepin"),
    ] {
        let preview = setup::build_preview(request(engine, ResearchStarter::Article)).unwrap();
        assert_eq!(preview.main_document, expected_path);
        assert!(preview
            .files
            .iter()
            .find(|file| file.path == expected_path)
            .and_then(|file| file.content.as_ref())
            .is_some());
        assert!(crate::document_engine::engine_for(expected_engine, expected_path).is_ok());
    }
}

#[test]
fn a_research_project_follows_the_pdf_sync_default() {
    in_temporary_library(|projects| {
        let synced = |engine| {
            let (_, meta) = create(projects, engine);
            meta.pdf_sync.is_some_and(|sync| sync.enabled)
        };
        assert!(synced(ResearchDocumentEngine::Latex));
        assert!(synced(ResearchDocumentEngine::Quarto));
        crate::config::set_pdf_sync_by_default(false).unwrap();
        assert!(!synced(ResearchDocumentEngine::Latex));
    });
}

#[test]
fn every_engine_creates_exactly_the_previewed_tree() {
    in_temporary_library(|projects| {
        for engine in ENGINES {
            let request = request(engine, ResearchStarter::ReproducibleAnalysis);
            let preview = setup::build_preview(request.clone()).unwrap();
            let project = projects.join(setup::create_at(projects, request).unwrap());
            let planned = setup::preview_files(&preview);
            let mut expected = planned.keys().cloned().collect::<BTreeSet<_>>();
            expected.insert("project.json".into());
            let mut created = BTreeSet::new();
            tree_entries(&project, "", &mut created);
            assert_eq!(created, expected, "{engine:?}");
            for (relative, content) in planned {
                let path = project.join(relative);
                match content {
                    Some(expected) => assert_eq!(std::fs::read_to_string(path).unwrap(), expected),
                    None => assert!(path.is_dir()),
                }
            }
        }
    });
}

#[test]
fn every_engine_records_its_engine_and_only_typst_pins_a_version() {
    in_temporary_library(|projects| {
        crate::config::set_latex_default_engine_choice("latexmk").unwrap();
        crate::config::set_typst_default_choice(Some("0.13.1".into())).unwrap();
        let recorded = ENGINES.map(|engine| {
            let meta = create(projects, engine).1;
            let pin = meta.typst_version_pin().map(str::to_owned);
            (meta.engine, pin)
        });
        assert_eq!(
            recorded,
            [
                ("latexmk".to_owned(), None),
                ("typst".to_owned(), Some("0.13.1".to_owned())),
                ("markdown".to_owned(), None),
                ("quarto".to_owned(), None),
                ("calepin".to_owned(), None),
            ]
        );
    });
}

#[test]
fn quarto_and_calepin_research_projects_open_with_their_engines() {
    in_temporary_library(|projects| {
        let (project_id, meta) = create(projects, ResearchDocumentEngine::Quarto);
        let quarto = crate::project::project_state_engine(&project_id, &meta).unwrap();
        assert_eq!(quarto.id, "quarto");
        assert_eq!(quarto.notebook_output.as_deref(), Some("pdf"));
        let (project_id, meta) = create(projects, ResearchDocumentEngine::Calepin);
        let calepin = crate::project::project_state_engine(&project_id, &meta).unwrap();
        assert_eq!(calepin.id, "calepin");
    });
}

#[test]
fn a_calepin_research_document_imports_the_calepin_runtime() {
    let source = main_source("Study", ResearchDocumentEngine::Calepin);
    assert!(source.starts_with(
        "#import \"/.calepin/calepin.typ\" as calepin\n#show: calepin.document\n\n#set document(title: \"Study\")\n"
    ));
    assert_eq!(
        source.split_once("\n\n").unwrap().1,
        main_source("Study", ResearchDocumentEngine::Typst)
    );
}

#[test]
fn project_names_reach_every_engine_as_literal_text() {
    let name = r#"Study of @handles {{< pagebreak >}} "q" it's"#;
    let markdown = r#"Study of \@handles [\{]{}[\{]{}\< pagebreak \>[\}]{}[\}]{} "q" it's"#;
    let yaml =
        r#"title: "Study of \\@handles [\\{]{}[\\{]{}\\< pagebreak \\>[\\}]{}[\\}]{} \"q\" it's""#;
    let quarto = main_source(name, ResearchDocumentEngine::Quarto);
    assert!(quarto.starts_with(&format!("---\n{yaml}\n")));
    assert!(quarto.contains("\nformat: typst\n---\n"));
    let markdown_source = main_source(name, ResearchDocumentEngine::Markdown);
    assert!(markdown_source.starts_with(&format!("---\n{yaml}\n")));
    assert!(markdown_source.contains(&format!("\n# {markdown}\n")));
    for engine in [
        ResearchDocumentEngine::Typst,
        ResearchDocumentEngine::Calepin,
    ] {
        assert!(main_source(name, engine)
            .contains(r#"#set document(title: "Study of @handles {{< pagebreak >}} \"q\" it's")"#));
    }
}

#[test]
fn invalid_names_do_not_create_a_destination() {
    let temp = tempfile::tempdir().unwrap();
    let result = setup::create_at(
        temp.path(),
        ResearchProjectRequest {
            name: "../paper".into(),
            engine: ResearchDocumentEngine::Latex,
            starter: ResearchStarter::Thesis,
        },
    );
    assert!(result.is_err());
    assert_eq!(std::fs::read_dir(temp.path()).unwrap().count(), 0);
}

#[test]
fn project_ids_do_not_collide_or_overwrite() {
    in_temporary_library(|projects| {
        let first = create(projects, ResearchDocumentEngine::Markdown).0;
        let second = create(projects, ResearchDocumentEngine::Markdown).0;
        assert_ne!(first, second);
        assert!(projects.join(first).join("project.json").is_file());
        assert!(projects.join(second).join("project.json").is_file());
    });
}

#[cfg(unix)]
#[test]
fn resolver_rejects_symlink_traversal_and_task_writes() {
    use std::os::unix::fs::symlink;

    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    let project_id = "root-safety";
    std::fs::create_dir(projects.join(project_id)).unwrap();
    std::fs::write(projects.join(project_id).join("project.json"), "{}").unwrap();
    let linked = temp.path().join("linked");
    let outside = temp.path().join("outside");
    std::fs::create_dir(&linked).unwrap();
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(outside.join("secret.txt"), "secret").unwrap();
    symlink(&outside, linked.join("escape")).unwrap();
    let store = crate::paths::oleafly_root()
        .unwrap()
        .join("research-workspaces");
    std::fs::create_dir_all(&store).unwrap();
    let workspace = ResearchWorkspace {
        version: 1,
        primary_project_id: project_id.into(),
        roots: vec![LinkedResearchRoot {
            id: "root-a".into(),
            canonical_path: linked
                .canonicalize()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            identity: {
                use std::os::unix::fs::MetadataExt as _;
                let metadata = std::fs::metadata(&linked).unwrap();
                format!("unix:{}:{}", metadata.dev(), metadata.ino())
            },
            label: "Data".into(),
            role: ResearchRootRole::Data,
            access: ResearchRootAccess::ReadWrite,
            created_at_ms: 1,
        }],
        updated_at_ms: 1,
    };
    roots::write_workspace_for_test(&store.join(format!("{project_id}.json")), &workspace).unwrap();
    let task_capability = roots::capabilities(project_id, ResearchRootConsumer::Task).unwrap();
    assert_eq!(
        task_capability[0].effective_access,
        ResearchRootAccess::ReadOnly
    );
    assert_eq!(task_capability[0].canonical_path, None);
    assert!(roots::resolve_root_path(
        project_id,
        "root-a",
        "escape/secret.txt",
        ResearchRootOperation::Read,
        ResearchRootConsumer::Native,
        false,
    )
    .is_err());
    assert!(roots::write_root_file(
        project_id,
        "root-a",
        "task-output.txt",
        b"blocked",
        ResearchRootConsumer::Task,
    )
    .is_err());
    assert!(!linked.join("task-output.txt").exists());
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn removing_metadata_never_removes_source_files() {
    let temp = tempfile::tempdir().unwrap();
    let linked = temp.path().join("linked");
    std::fs::create_dir(&linked).unwrap();
    std::fs::write(linked.join("source.csv"), "a,b\n1,2\n").unwrap();
    let workspace = ResearchWorkspace {
        version: 1,
        primary_project_id: "project-one".into(),
        roots: vec![LinkedResearchRoot {
            id: "root-a".into(),
            canonical_path: linked.to_string_lossy().into_owned(),
            identity: "test-identity".into(),
            label: "Data".into(),
            role: ResearchRootRole::Data,
            access: ResearchRootAccess::ReadOnly,
            created_at_ms: 1,
        }],
        updated_at_ms: 1,
    };
    let metadata = temp.path().join("project-one.json");
    roots::write_workspace_for_test(&metadata, &workspace).unwrap();
    let workspace = roots::remove_root_for_test(&metadata, "project-one", "root-a").unwrap();
    assert!(linked.join("source.csv").is_file());
    assert!(workspace.roots.is_empty());
}

#[cfg(unix)]
#[test]
fn a_replaced_linked_folder_is_stale_until_relinked() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    let project_id = "stale-root";
    std::fs::create_dir(projects.join(project_id)).unwrap();
    std::fs::write(projects.join(project_id).join("project.json"), "{}").unwrap();
    let linked = temp.path().join("linked");
    std::fs::create_dir(&linked).unwrap();
    let workspace = roots::add_root(AddResearchRootRequest {
        project_id: project_id.into(),
        path: linked.to_string_lossy().into_owned(),
        label: "Study data".into(),
        role: ResearchRootRole::Data,
        access: ResearchRootAccess::ReadOnly,
    })
    .unwrap();
    let root_id = workspace.roots[0].id.clone();
    std::fs::rename(&linked, temp.path().join("old-linked")).unwrap();
    std::fs::create_dir(&linked).unwrap();
    let capabilities = roots::capabilities(project_id, ResearchRootConsumer::Native).unwrap();
    assert_eq!(capabilities.len(), 1);
    assert_eq!(
        capabilities[0].availability,
        ResearchRootAvailability::Unreadable
    );
    assert!(capabilities[0].canonical_path.is_none());
    let health = roots::health(project_id).unwrap();
    assert_eq!(health.len(), 1);
    assert_eq!(health[0].availability, ResearchRootAvailability::Unreadable);
    assert!(health[0].detail.as_deref().unwrap().contains("replaced"));
    roots::remove_root(project_id, &root_id).unwrap();
    assert!(linked.is_dir());
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn native_writes_require_explicit_read_write_access() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    let project_id = "root-access";
    std::fs::create_dir(projects.join(project_id)).unwrap();
    std::fs::write(projects.join(project_id).join("project.json"), "{}").unwrap();
    let linked = temp.path().join("linked");
    std::fs::create_dir(&linked).unwrap();
    let workspace = roots::add_root(AddResearchRootRequest {
        project_id: project_id.into(),
        path: linked.to_string_lossy().into_owned(),
        label: "Analysis".into(),
        role: ResearchRootRole::Analysis,
        access: ResearchRootAccess::ReadOnly,
    })
    .unwrap();
    let root = workspace.roots[0].clone();
    let acp_capability = roots::capabilities(project_id, ResearchRootConsumer::Acp).unwrap();
    assert_eq!(acp_capability[0].canonical_path, None);
    assert_eq!(acp_capability[0].exposure, "context_only");
    assert!(roots::write_root_file(
        project_id,
        &root.id,
        "result.txt",
        b"first",
        ResearchRootConsumer::Native,
    )
    .is_err());
    roots::update_root(super::model::UpdateResearchRootRequest {
        project_id: project_id.into(),
        root_id: root.id.clone(),
        label: root.label,
        role: root.role,
        access: ResearchRootAccess::ReadWrite,
    })
    .unwrap();
    roots::write_root_file(
        project_id,
        &root.id,
        "result.txt",
        b"first",
        ResearchRootConsumer::Native,
    )
    .unwrap();
    assert_eq!(std::fs::read(linked.join("result.txt")).unwrap(), b"first");
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn an_empty_relative_path_never_stages_a_write_outside_the_linked_root() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    let project_id = "empty-write";
    std::fs::create_dir(projects.join(project_id)).unwrap();
    std::fs::write(projects.join(project_id).join("project.json"), "{}").unwrap();
    let parent = temp.path().join("outside");
    std::fs::create_dir(&parent).unwrap();
    let linked = parent.join("linked");
    std::fs::create_dir(&linked).unwrap();
    let workspace = roots::add_root(AddResearchRootRequest {
        project_id: project_id.into(),
        path: linked.to_string_lossy().into_owned(),
        label: "Writable".into(),
        role: ResearchRootRole::Analysis,
        access: ResearchRootAccess::ReadWrite,
    })
    .unwrap();
    let root_id = workspace.roots[0].id.clone();
    for empty in ["", "  "] {
        let error = roots::write_root_file(
            project_id,
            &root_id,
            empty,
            b"escaped",
            ResearchRootConsumer::Native,
        )
        .unwrap_err();
        assert!(error.contains("Choose a file inside the linked folder."));
    }
    let strays: Vec<_> = std::fs::read_dir(&parent)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name != "linked")
        .collect();
    assert!(strays.is_empty(), "unexpected staging files: {strays:?}");
    assert!(roots::list_root_files(project_id, &root_id, "", 1).is_ok());
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn a_missing_linked_folder_reports_as_missing_without_failing_its_neighbours() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    let project_id = "missing-root";
    std::fs::create_dir(projects.join(project_id)).unwrap();
    std::fs::write(projects.join(project_id).join("project.json"), "{}").unwrap();
    let gone = temp.path().join("gone");
    let kept = temp.path().join("kept");
    std::fs::create_dir(&gone).unwrap();
    std::fs::create_dir(&kept).unwrap();
    for (path, label) in [(&gone, "Unmounted"), (&kept, "Present")] {
        roots::add_root(AddResearchRootRequest {
            project_id: project_id.into(),
            path: path.to_string_lossy().into_owned(),
            label: label.into(),
            role: ResearchRootRole::Data,
            access: ResearchRootAccess::ReadOnly,
        })
        .unwrap();
    }
    std::fs::remove_dir_all(&gone).unwrap();

    let health = roots::health(project_id).unwrap();
    assert_eq!(health.len(), 2);
    assert_eq!(health[0].availability, ResearchRootAvailability::Missing);
    assert!(health[0].detail.as_deref().unwrap().contains("missing"));
    assert_eq!(health[1].availability, ResearchRootAvailability::Available);
    assert!(health[1].detail.is_none());

    let capabilities = roots::capabilities(project_id, ResearchRootConsumer::Native).unwrap();
    assert_eq!(capabilities.len(), 2);
    assert_eq!(
        capabilities[0].availability,
        ResearchRootAvailability::Missing
    );
    assert!(capabilities[0].canonical_path.is_none());
    assert_eq!(
        capabilities[1].availability,
        ResearchRootAvailability::Available
    );
    assert!(capabilities[1].canonical_path.is_some());
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn forgetting_a_project_removes_only_its_linked_folder_metadata() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    let linked = temp.path().join("shared");
    std::fs::create_dir(&linked).unwrap();
    for project_id in ["deleted-one", "kept-one"] {
        std::fs::create_dir(projects.join(project_id)).unwrap();
        std::fs::write(projects.join(project_id).join("project.json"), "{}").unwrap();
        roots::add_root(AddResearchRootRequest {
            project_id: project_id.into(),
            path: linked.to_string_lossy().into_owned(),
            label: "Shared".into(),
            role: ResearchRootRole::Data,
            access: ResearchRootAccess::ReadOnly,
        })
        .unwrap();
    }
    let store = crate::paths::oleafly_root()
        .unwrap()
        .join("research-workspaces");
    assert!(store.join("deleted-one.json").is_file());

    roots::forget_project("deleted-one");

    assert!(!store.join("deleted-one.json").exists());
    assert!(store.join("kept-one.json").is_file());
    assert_eq!(roots::get_workspace("kept-one").unwrap().roots.len(), 1);
    assert!(linked.is_dir());
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn strict_forget_unlinks_every_root_and_refuses_a_symlinked_record() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let data = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", data.path());
    let project_id = crate::project::create_blank_project("Linked roots".into()).unwrap();
    roots::add_root(AddResearchRootRequest {
        project_id: project_id.clone(),
        path: outside.path().to_string_lossy().into_owned(),
        label: "Data".into(),
        role: ResearchRootRole::Data,
        access: ResearchRootAccess::ReadWrite,
    })
    .unwrap();
    assert_eq!(roots::get_workspace(&project_id).unwrap().roots.len(), 1);

    roots::forget_project_strict(&project_id).unwrap();
    assert!(roots::get_workspace(&project_id).unwrap().roots.is_empty());
    roots::forget_project_strict(&project_id).unwrap();

    #[cfg(unix)]
    {
        let record = data
            .path()
            .canonicalize()
            .unwrap()
            .join("research-workspaces")
            .join(format!("{project_id}.json"));
        std::os::unix::fs::symlink(outside.path(), &record).unwrap();
        assert!(roots::forget_project_strict(&project_id).is_err());
        assert!(outside.path().exists());
    }
    assert!(roots::forget_project_strict("../escape").is_err());

    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn all_starters_have_distinct_section_sets_and_shared_workflow_files() {
    let mut mains = HashSet::new();
    for starter in [
        ResearchStarter::Article,
        ResearchStarter::LiteratureReview,
        ResearchStarter::Thesis,
        ResearchStarter::ReproducibleAnalysis,
    ] {
        let preview =
            setup::build_preview(request(ResearchDocumentEngine::Latex, starter)).unwrap();
        let files = setup::preview_files(&preview);
        assert!(files.contains_key("research/reading-list.md"));
        assert!(files.contains_key("research/claims.md"));
        assert!(files.contains_key("review/notes.md"));
        mains.insert(files.get("main.tex").unwrap().clone().unwrap());
    }
    assert_eq!(mains.len(), 4);
}

#[test]
fn a_folder_open_as_its_own_project_can_only_be_linked_read_only() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    std::fs::create_dir(projects.join("survey")).unwrap();
    std::fs::write(projects.join("survey").join("project.json"), "{}").unwrap();
    let folder = temp.path().join("outer").join("paper");
    std::fs::create_dir_all(folder.join("data")).unwrap();
    crate::linked_registry::register_folder_for_test(&folder);
    let request = |path: &std::path::Path, access| AddResearchRootRequest {
        project_id: "survey".into(),
        path: path.to_string_lossy().into_owned(),
        label: "Paper".into(),
        role: ResearchRootRole::Data,
        access,
    };
    for path in [
        folder.clone(),
        folder.join("data"),
        temp.path().join("outer"),
    ] {
        let error = roots::add_root(request(&path, ResearchRootAccess::ReadWrite)).unwrap_err();
        assert!(
            error.contains("\"code\":\"research.linked_project_folder\""),
            "{path:?}: {error}"
        );
    }
    let workspace = roots::add_root(request(&folder, ResearchRootAccess::ReadOnly)).unwrap();
    let error = roots::update_root(super::model::UpdateResearchRootRequest {
        project_id: "survey".into(),
        root_id: workspace.roots[0].id.clone(),
        label: "Paper".into(),
        role: ResearchRootRole::Data,
        access: ResearchRootAccess::ReadWrite,
    })
    .unwrap_err();
    assert!(
        error.contains("\"code\":\"research.linked_project_folder\""),
        "{error}"
    );
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn writes_stop_when_a_writable_folder_is_also_open_as_its_own_project() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    std::fs::create_dir(projects.join("survey")).unwrap();
    std::fs::write(projects.join("survey").join("project.json"), "{}").unwrap();
    let folder = temp.path().join("shared");
    std::fs::create_dir(&folder).unwrap();
    let workspace = roots::add_root(AddResearchRootRequest {
        project_id: "survey".into(),
        path: folder.to_string_lossy().into_owned(),
        label: "Shared".into(),
        role: ResearchRootRole::Data,
        access: ResearchRootAccess::ReadWrite,
    })
    .unwrap();
    let root_id = workspace.roots[0].id.clone();
    let write = || {
        roots::write_root_file(
            "survey",
            &root_id,
            "notes.txt",
            b"x",
            ResearchRootConsumer::Native,
        )
    };
    write().unwrap();
    let linked = crate::linked_registry::register_folder_for_test(&folder);
    let error = write().unwrap_err();
    assert!(
        error.contains("\"code\":\"research.linked_project_folder\""),
        "{error}"
    );
    crate::linked_registry::update(&linked.id, |record| {
        record.removed_at = Some(1);
        Ok(())
    })
    .unwrap();
    write().unwrap();
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}

#[test]
fn agents_are_offered_one_safe_folder_and_links_only_gain_access() {
    let _env_guard = crate::paths::data_dir_env_lock();
    let temp = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("OLEAFLY_DATA_DIR");
    std::env::set_var("OLEAFLY_DATA_DIR", temp.path().join("data"));
    let projects = crate::paths::projects_root().unwrap();
    let project_id = "agent-grant";
    std::fs::create_dir(projects.join(project_id)).unwrap();
    std::fs::write(projects.join(project_id).join("project.json"), "{}").unwrap();
    let drive = temp.path().join("outside").join("WorkDrive");
    std::fs::create_dir_all(&drive).unwrap();
    std::fs::write(drive.join("file.py"), "x\n").unwrap();
    let drive = drive.canonicalize().unwrap();
    let file = drive.join("file.py");
    let read = roots::agent_grant(project_id, &[&file], false).unwrap();
    assert_eq!(
        read,
        roots::AgentGrant {
            folder: drive.clone(),
            access: ResearchRootAccess::ReadOnly,
        }
    );
    for path in [drive.clone(), drive.join("new").join("deep.py")] {
        assert_eq!(
            roots::agent_grant(project_id, &[&path], true).map(|grant| grant.folder),
            Some(drive.clone()),
            "{path:?}"
        );
    }
    let mut parent_step = drive.clone().into_os_string();
    for part in [
        std::path::MAIN_SEPARATOR_STR,
        "..",
        std::path::MAIN_SEPARATOR_STR,
        "x.py",
    ] {
        parent_step.push(part);
    }
    let never: Vec<(&str, Vec<std::path::PathBuf>)> = vec![
        (
            "two folders",
            vec![file.clone(), temp.path().join("outside").join("x.py")],
        ),
        ("relative", vec![Path::new("file.py").to_path_buf()]),
        ("parent step", vec![parent_step.into()]),
        (
            "app data",
            vec![crate::paths::oleafly_root().unwrap().join("x.json")],
        ),
        ("holds app data", vec![temp.path().join("x.txt")]),
        (
            "the project",
            vec![projects.join(project_id).join("main.tex")],
        ),
    ];
    for (case, paths) in never {
        let paths: Vec<&Path> = paths.iter().map(|path| path.as_path()).collect();
        assert_eq!(roots::agent_grant(project_id, &paths, true), None, "{case}");
    }
    assert!(roots::agent_folders(project_id, false).is_empty());
    roots::link_for_agent(project_id, &read).unwrap();
    roots::link_for_agent(project_id, &read).unwrap();
    assert_eq!(roots::agent_folders(project_id, false), vec![drive.clone()]);
    assert!(roots::agent_folders(project_id, true).is_empty());
    let write = roots::agent_grant(project_id, &[&file], true).unwrap();
    roots::link_for_agent(project_id, &write).unwrap();
    roots::link_for_agent(project_id, &read).unwrap();
    assert_eq!(roots::agent_folders(project_id, true), vec![drive.clone()]);
    let twin = temp.path().join("twin").join("WorkDrive");
    std::fs::create_dir_all(&twin).unwrap();
    let twin_grant = roots::agent_grant(project_id, &[&twin.join("a.py")], false).unwrap();
    roots::link_for_agent(project_id, &twin_grant).unwrap();
    let linked: Vec<(String, ResearchRootAccess)> = roots::get_workspace(project_id)
        .unwrap()
        .roots
        .into_iter()
        .map(|root| (root.label, root.access))
        .collect();
    assert_eq!(
        linked,
        vec![
            ("WorkDrive".to_string(), ResearchRootAccess::ReadWrite),
            ("WorkDrive 2".to_string(), ResearchRootAccess::ReadOnly),
        ]
    );
    match previous {
        Some(value) => std::env::set_var("OLEAFLY_DATA_DIR", value),
        None => std::env::remove_var("OLEAFLY_DATA_DIR"),
    }
}
