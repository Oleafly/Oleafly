use super::memory::MemoryStore;
use crate::cloud::engine::RoundError;
use crate::cloud::layout::{rebased, settle, Clouds, Settled, SharedLayout, LAYOUT_REMOTE};
use crate::library_layout::{parse, Folder, Layout, Parsed, Placement, Workspace};
use oleafly_core::ids::ProjectId;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use std::collections::BTreeMap;

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(future)
}

fn workspace(id: &str, name: &str) -> Workspace {
    Workspace {
        id: id.into(),
        name: name.into(),
    }
}

fn folder(id: &str, workspace: &str, parent: Option<&str>, name: &str) -> Folder {
    Folder {
        id: id.into(),
        workspace: workspace.into(),
        parent: parent.map(Into::into),
        name: name.into(),
        color: "#cfbaf0".into(),
    }
}

fn place(workspace: &str, folder: Option<&str>) -> Placement {
    Placement {
        workspace: workspace.into(),
        folder: folder.map(Into::into),
    }
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum Crash {
    Never,
    BeforeSaving,
    BeforeRemembering,
}

struct Computer {
    layout: Layout,
    before: Layout,
    shared: SharedLayout,
    clouds: Clouds,
}

impl Computer {
    fn new() -> Self {
        Self {
            layout: Layout::plain(),
            before: Layout::plain(),
            shared: SharedLayout::default(),
            clouds: BTreeMap::new(),
        }
    }

    fn edit(&mut self, change: impl FnOnce(&mut Layout)) {
        let mut next = self.layout.clone();
        change(&mut next);
        self.save(next);
    }

    fn save(&mut self, next: Layout) {
        let bytes = serde_json::to_vec(&next).unwrap();
        let Parsed::Current(next) = parse(&bytes) else {
            panic!("a layout must be readable");
        };
        if next.same_content(&self.layout) {
            return;
        }
        let origin = if self.layout.origin.is_empty() {
            oleafly_core::ids::random_uuid()
        } else {
            self.layout.origin.clone()
        };
        let next = Layout {
            revision: self.layout.revision + 1,
            origin,
            ..next
        };
        self.before = std::mem::replace(&mut self.layout, next);
    }

    fn restore_old_backup(&mut self) {
        self.layout = Layout {
            revision: self.layout.revision + 1,
            origin: oleafly_core::ids::random_uuid(),
            ..self.before.clone()
        };
    }

    fn settled(&self, store: &MemoryStore) -> Result<Option<Settled>, RoundError> {
        let projects = self.clouds.keys().cloned().collect::<Vec<_>>();
        block_on(settle(
            store,
            &self.shared,
            &self.layout,
            &self.clouds,
            &projects,
        ))
    }

    fn sync_with(
        &mut self,
        store: &MemoryStore,
        crash: Crash,
        meanwhile: impl FnOnce(&mut Self),
    ) -> Result<bool, RoundError> {
        let from = self.layout.clone();
        let settled = self.settled(store)?;
        meanwhile(self);
        let Some(Settled { layout, mut shared }) = settled else {
            return Ok(false);
        };
        if crash == Crash::BeforeSaving {
            return Ok(true);
        }
        let next = rebased(&from, &self.layout, &layout).unwrap();
        self.save(next);
        if crash == Crash::BeforeRemembering {
            return Ok(true);
        }
        shared.origin.clone_from(&self.layout.origin);
        shared.revision = if self.layout.same_content(&layout) {
            self.layout.revision
        } else {
            from.revision
        };
        self.shared = shared;
        Ok(true)
    }

    fn sync(&mut self, store: &MemoryStore) -> bool {
        self.shared.changes += 1;
        self.sync_with(store, Crash::Never, |_| {}).unwrap()
    }

    fn add(&mut self, local: &str, cloud: ProjectId) {
        self.clouds.insert(local.into(), cloud.to_string());
    }

    fn folder_of(&self, local: &str) -> Option<String> {
        let id = self.layout.place_of(local).folder?;
        let found = self.layout.folders.iter().find(|folder| folder.id == id);
        found.map(|folder| folder.name.clone())
    }

    fn workspace_of(&self, local: &str) -> String {
        let id = self.layout.place_of(local).workspace;
        let found = self.layout.workspaces.iter().find(|one| one.id == id);
        found.unwrap().name.clone()
    }

    fn folder_names(&self) -> Vec<String> {
        let mut names = self
            .layout
            .folders
            .iter()
            .map(|folder| folder.name.clone())
            .collect::<Vec<_>>();
        names.sort();
        names
    }
}

fn thesis_computer(project: ProjectId) -> Computer {
    let mut desk = Computer::new();
    desk.add("desk-one", project);
    desk.edit(|layout| {
        layout
            .folders
            .push(folder("thesis", "main", None, "Thesis"));
        layout
            .folders
            .push(folder("chapters", "main", Some("thesis"), "Chapters"));
        layout
            .projects
            .insert("desk-one".into(), place("main", Some("chapters")));
    });
    desk
}

fn cloud_calls(store: &MemoryStore) -> usize {
    store.with(|inner| inner.calls)
}

#[test]
fn a_library_without_folders_puts_nothing_in_the_cloud() {
    let store = MemoryStore::default();
    let mut desk = Computer::new();
    desk.add("one", ProjectId::new());
    desk.sync(&store);
    assert!(store.read(LAYOUT_REMOTE).is_none());
    assert_eq!(desk.layout, Layout::plain());
}

#[test]
fn a_downloaded_project_lands_in_its_folder_and_an_idle_sync_makes_no_request() {
    let store = MemoryStore::default();
    let project = ProjectId::new();
    let mut desk = thesis_computer(project);
    desk.sync(&store);

    let mut laptop = Computer::new();
    laptop.sync(&store);
    assert_eq!(laptop.folder_names(), ["Chapters", "Thesis"]);
    assert!(laptop.layout.projects.is_empty());

    laptop.add("laptop-one", project);
    let before = cloud_calls(&store);
    assert!(laptop.sync_with(&store, Crash::Never, |_| {}).unwrap());
    assert_eq!(laptop.folder_of("laptop-one").as_deref(), Some("Chapters"));
    assert!(!laptop.sync_with(&store, Crash::Never, |_| {}).unwrap());
    assert_eq!(cloud_calls(&store), before);
}

#[test]
fn a_project_deleted_and_downloaded_again_goes_back_to_its_folder() {
    let store = MemoryStore::default();
    let project = ProjectId::new();
    let mut desk = thesis_computer(project);
    desk.sync(&store);
    let mut laptop = Computer::new();
    laptop.add("laptop-one", project);
    laptop.sync(&store);

    laptop.clouds.remove("laptop-one");
    laptop.add("laptop-again", project);
    laptop.sync_with(&store, Crash::Never, |_| {}).unwrap();
    assert_eq!(
        laptop.folder_of("laptop-again").as_deref(),
        Some("Chapters")
    );
    laptop.edit(|layout| layout.workspaces[0].name = "PhD".into());
    laptop.sync(&store);
    desk.sync(&store);
    assert_eq!(desk.folder_of("desk-one").as_deref(), Some("Chapters"));
}

#[test]
fn a_folder_made_on_one_computer_follows_a_parent_the_other_one_moved() {
    let store = MemoryStore::default();
    let mut desk = thesis_computer(ProjectId::new());
    desk.sync(&store);
    let mut laptop = Computer::new();
    laptop.sync(&store);
    desk.edit(|layout| {
        layout.workspaces.push(workspace("own", "Personal"));
        for folder in &mut layout.folders {
            folder.workspace = "own".into();
        }
    });
    laptop.edit(|layout| {
        layout
            .folders
            .push(folder("drafts", "main", Some("thesis"), "Drafts"));
    });
    for _ in 0..2 {
        desk.sync(&store);
        laptop.sync(&store);
    }
    for computer in [&desk, &laptop] {
        let drafts = computer
            .layout
            .folders
            .iter()
            .find(|one| one.id == "drafts");
        assert_eq!(
            drafts,
            Some(&folder("drafts", "own", Some("thesis"), "Drafts"))
        );
    }
}

#[test]
fn a_layout_too_large_to_read_back_is_never_uploaded() {
    let store = MemoryStore::default();
    let mut desk = Computer::new();
    desk.edit(|layout| {
        for number in 0..9 {
            let id = format!("{number}{}", "x".repeat(1024 * 1024));
            layout.folders.push(folder(&id, "main", None, "Large"));
        }
    });
    let result = desk.sync_with(&store, Crash::Never, |_| {});
    assert!(matches!(result, Err(RoundError::Local(_))));
    assert!(store.read(LAYOUT_REMOTE).is_none());
}

#[test]
fn a_layout_restored_during_a_sync_is_never_merged_as_if_it_was_edited() {
    let store = MemoryStore::default();
    let mut desk = thesis_computer(ProjectId::new());
    desk.sync(&store);
    let synced = desk.layout.clone();
    desk.restore_old_backup();
    assert!(rebased(&synced, &desk.layout, &synced).is_err());
}

#[test]
fn a_project_this_computer_does_not_have_keeps_its_folder() {
    let store = MemoryStore::default();
    let project = ProjectId::new();
    let mut desk = thesis_computer(project);
    desk.sync(&store);
    let mut laptop = Computer::new();
    laptop.sync(&store);
    laptop.edit(|layout| layout.folders[0].name = "PhD thesis".into());
    laptop.sync(&store);
    desk.sync(&store);
    assert_eq!(desk.folder_of("desk-one").as_deref(), Some("Chapters"));
    assert_eq!(desk.folder_names(), ["Chapters", "PhD thesis"]);
}

#[test]
fn two_computers_that_were_already_organised_are_joined_without_repeating_folders() {
    let store = MemoryStore::default();
    let (shared, own) = (ProjectId::new(), ProjectId::new());
    let mut desk = thesis_computer(shared);
    desk.sync(&store);

    let mut laptop = Computer::new();
    laptop.add("laptop-one", shared);
    laptop.add("laptop-own", own);
    laptop.edit(|layout| {
        layout.folders.push(folder("t2", "main", None, "thesis"));
        layout
            .folders
            .push(folder("g2", "main", Some("t2"), "Grants"));
        layout
            .projects
            .insert("laptop-own".into(), place("main", Some("g2")));
        layout
            .projects
            .insert("a-linked-folder".into(), place("main", Some("t2")));
    });
    laptop.sync(&store);
    assert_eq!(laptop.folder_names(), ["Chapters", "Grants", "Thesis"]);
    assert_eq!(laptop.folder_of("laptop-one").as_deref(), Some("Chapters"));
    assert_eq!(laptop.folder_of("laptop-own").as_deref(), Some("Grants"));
    assert_eq!(
        laptop.folder_of("a-linked-folder").as_deref(),
        Some("Thesis")
    );
    desk.sync(&store);
    assert_eq!(desk.folder_names(), laptop.folder_names());
    let text = String::from_utf8(store.read(LAYOUT_REMOTE).unwrap()).unwrap();
    assert!(!text.contains("a-linked-folder") && !text.contains("laptop-own"));
}

#[test]
fn first_workspaces_with_different_names_stay_apart_and_keep_their_projects() {
    let store = MemoryStore::default();
    let (one, two) = (ProjectId::new(), ProjectId::new());
    let mut desk = Computer::new();
    desk.add("desk-one", one);
    desk.edit(|layout| layout.workspaces[0].name = "PhD".into());
    desk.sync(&store);
    let mut laptop = Computer::new();
    laptop.add("laptop-two", two);
    laptop.edit(|layout| layout.workspaces[0].name = "Teaching".into());
    laptop.sync(&store);
    assert_eq!(laptop.layout.workspaces.len(), 2);
    assert_eq!(laptop.workspace_of("laptop-two"), "Teaching");
    desk.sync(&store);
    assert_eq!(desk.workspace_of("desk-one"), "PhD");
    desk.add("desk-two", two);
    desk.sync(&store);
    assert_eq!(desk.workspace_of("desk-two"), "Teaching");
}

#[test]
fn a_lost_layout_is_rebuilt_from_the_cloud_and_never_empties_it() {
    let store = MemoryStore::default();
    let mut desk = thesis_computer(ProjectId::new());
    desk.sync(&store);
    let in_cloud = store.read(LAYOUT_REMOTE);
    for edits in [0, 1, 6] {
        desk.layout = Layout::plain();
        for edit in 0..edits {
            desk.edit(|layout| layout.workspaces[0].name = format!("Again {edit}"));
        }
        desk.sync(&store);
        assert_eq!(desk.folder_of("desk-one").as_deref(), Some("Chapters"));
        assert_eq!(desk.folder_names(), ["Chapters", "Thesis"]);
        if edits == 0 {
            assert_eq!(store.read(LAYOUT_REMOTE), in_cloud);
        }
    }
}

#[test]
fn a_newer_cloud_layout_is_left_alone_and_a_damaged_one_is_replaced() {
    let store = MemoryStore::default();
    let mut desk = thesis_computer(ProjectId::new());
    let mut laptop = Computer::new();
    desk.sync(&store);
    laptop.sync(&store);
    let newer = br#"{"version":9,"spaces":{}}"#;
    store.overwrite(LAYOUT_REMOTE, newer);
    laptop.shared.changes += 1;
    laptop.edit(|layout| layout.folders[0].name = "Changed".into());
    let result = laptop.sync_with(&store, Crash::Never, |_| {});
    assert!(matches!(result, Err(RoundError::NewerVersion)));
    assert_eq!(store.read(LAYOUT_REMOTE).unwrap(), newer);

    for damaged in [&b"{\"version\":1,\"folders\":7"[..], b"", b"[]"] {
        store.overwrite(LAYOUT_REMOTE, damaged);
        laptop.sync(&store);
        desk.sync(&store);
        assert_eq!(desk.folder_of("desk-one").as_deref(), Some("Chapters"));
        assert_eq!(desk.folder_names(), ["Changed", "Chapters"]);
    }
    store.remove(LAYOUT_REMOTE);
    laptop.sync(&store);
    desk.sync(&store);
    assert_eq!(desk.folder_of("desk-one").as_deref(), Some("Chapters"));
}

#[test]
fn a_change_made_while_a_sync_runs_is_kept_and_sent_next() {
    let store = MemoryStore::default();
    let mut desk = thesis_computer(ProjectId::new());
    desk.sync(&store);
    let mut laptop = Computer::new();
    laptop
        .sync_with(&store, Crash::Never, |laptop| {
            laptop.edit(|layout| {
                layout
                    .folders
                    .push(folder("quick", "main", None, "Quick idea"));
            });
        })
        .unwrap();
    assert_eq!(laptop.folder_names(), ["Chapters", "Quick idea", "Thesis"]);
    laptop.sync_with(&store, Crash::Never, |_| {}).unwrap();
    desk.sync(&store);
    assert_eq!(desk.folder_names(), laptop.folder_names());
}

#[test]
fn folders_moved_into_each_other_and_removed_folders_never_lose_anything() {
    let store = MemoryStore::default();
    let project = ProjectId::new();
    let mut desk = Computer::new();
    desk.add("one", project);
    desk.edit(|layout| {
        layout.folders.push(folder("a", "main", None, "A"));
        layout.folders.push(folder("b", "main", None, "B"));
    });
    desk.sync(&store);
    let mut laptop = Computer::new();
    laptop.add("uno", project);
    laptop.sync(&store);
    desk.edit(|layout| layout.folders[0].parent = Some("b".into()));
    laptop.edit(|layout| layout.folders[1].parent = Some("a".into()));
    for _ in 0..2 {
        desk.sync(&store);
        laptop.sync(&store);
    }
    assert_eq!(desk.layout.folders, laptop.layout.folders);
    assert!(desk
        .layout
        .folders
        .iter()
        .any(|folder| folder.parent.is_none()));

    desk.edit(|layout| layout.folders.clear());
    laptop.edit(|layout| {
        layout
            .projects
            .insert("uno".into(), place("main", Some("b")));
    });
    for _ in 0..2 {
        desk.sync(&store);
        laptop.sync(&store);
    }
    assert_eq!(laptop.layout.place_of("uno"), place("main", None));
    assert_eq!(desk.layout.folders, laptop.layout.folders);
}

fn pick<T: Clone>(random: &mut StdRng, items: &[T]) -> Option<T> {
    (!items.is_empty()).then(|| items[random.gen_range(0..items.len())].clone())
}

fn any_place(random: &mut StdRng, layout: &Layout) -> Placement {
    let folders = layout.folders.clone();
    match pick(random, &folders) {
        Some(folder) if random.gen_bool(0.7) => place(&folder.workspace, Some(&folder.id)),
        _ => place(&pick(random, &layout.workspaces).unwrap().id, None),
    }
}

fn random_edit(random: &mut StdRng, computer: &mut Computer, step: usize) {
    let mut next = computer.layout.clone();
    let spot = any_place(random, &next);
    let chosen = pick(random, &next.folders).map(|folder| folder.id);
    match random.gen_range(0..10) {
        0 => next
            .workspaces
            .push(workspace(&format!("w{step}"), &format!("Space {step}"))),
        1 if next.workspaces.len() > 1 => {
            let gone = random.gen_range(0..next.workspaces.len());
            next.workspaces.remove(gone);
        }
        2 => {
            let index = random.gen_range(0..next.workspaces.len());
            next.workspaces[index].name = format!("Renamed {step}");
        }
        3 | 4 => next.folders.push(folder(
            &format!("f{step}"),
            &spot.workspace,
            spot.folder.as_deref(),
            &format!("Folder {}", step % 7),
        )),
        5 => {
            for folder in &mut next.folders {
                if Some(&folder.id) == chosen.as_ref() {
                    folder.workspace.clone_from(&spot.workspace);
                    folder.parent.clone_from(&spot.folder);
                }
            }
        }
        6 => next
            .folders
            .retain(|folder| Some(&folder.id) != chosen.as_ref()),
        _ => {
            let projects = computer.clouds.keys().cloned().collect::<Vec<_>>();
            if let Some(project) = pick(random, &projects) {
                next.projects.insert(project, spot);
            }
        }
    }
    computer.save(next);
}

fn chaos(seed: u64) {
    let mut random = StdRng::seed_from_u64(seed);
    let store = MemoryStore::default();
    let projects = (0..12).map(|_| ProjectId::new()).collect::<Vec<_>>();
    let mut computers = (0..3).map(|_| Computer::new()).collect::<Vec<_>>();
    for step in 0..120 {
        let at = random.gen_range(0..computers.len());
        let which = random.gen_range(0..projects.len());
        match random.gen_range(0..20) {
            0 if random.gen_bool(0.5) => computers[at].restore_old_backup(),
            0 => computers[at].layout = Layout::plain(),
            1 => store.overwrite(LAYOUT_REMOTE, b"{\"version\":1,\"fold"),
            2 => store.remove(LAYOUT_REMOTE),
            3 | 4 => {
                let local = format!("c{at}-p{which}-{step}");
                let cloud = projects[which].to_string();
                if !computers[at].clouds.values().any(|known| *known == cloud) {
                    computers[at].add(&local, projects[which]);
                }
            }
            5 => {
                let locals = computers[at].clouds.keys().cloned().collect::<Vec<_>>();
                let gone =
                    pick(&mut random, &locals).and_then(|gone| computers[at].clouds.remove(&gone));
                if let Some(cloud) = gone.filter(|_| random.gen_bool(0.5)) {
                    let again = format!("c{at}-again-{step}");
                    computers[at].clouds.insert(again, cloud);
                }
            }
            6..=12 => random_edit(&mut random, &mut computers[at], step),
            _ => {
                let offline = random.gen_bool(0.15);
                store.with(|inner| inner.offline = offline);
                let crash = match random.gen_range(0..6) {
                    0 => Crash::BeforeSaving,
                    1 => Crash::BeforeRemembering,
                    _ => Crash::Never,
                };
                let busy = random.gen_bool(0.2);
                computers[at].shared.changes += 1;
                let result = computers[at].sync_with(&store, crash, |computer| {
                    if busy {
                        random_edit(&mut random, computer, 1_000 + step);
                    }
                });
                store.with(|inner| inner.offline = false);
                assert_eq!(result.is_err(), offline, "seed {seed} step {step}");
            }
        }
    }
    for _ in 0..3 {
        for computer in &mut computers {
            computer.sync(&store);
        }
    }
    let calls = cloud_calls(&store);
    let Parsed::Current(in_cloud) = parse(&store.read(LAYOUT_REMOTE).unwrap()) else {
        panic!("seed {seed}: the cloud layout must be readable");
    };
    for computer in &mut computers {
        let synced = computer.sync_with(&store, Crash::Never, |_| {}).unwrap();
        assert!(!synced, "seed {seed}: an idle computer had work to do");
        assert_eq!(
            computer.layout.workspaces, in_cloud.workspaces,
            "seed {seed}"
        );
        assert_eq!(computer.layout.folders, in_cloud.folders, "seed {seed}");
        for (local, cloud) in &computer.clouds {
            assert_eq!(
                computer.layout.place_of(local),
                in_cloud.place_of(cloud),
                "seed {seed}: {local}"
            );
        }
    }
    assert_eq!(cloud_calls(&store), calls, "seed {seed}");
}

#[test]
fn three_computers_agree_after_lost_files_crashes_outages_and_edits_during_a_sync() {
    for seed in 0..100 {
        chaos(seed);
    }
}
