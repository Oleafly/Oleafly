use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use oleafly_collab::suggestions::{EditMode, SuggestionKind, MAX_DELETED_CHARS};
use oleafly_collab_protocol::ids::AccountId;
use oleafly_collab_protocol::projects::ProjectRole;
use oleafly_live::live::AssistantWrite;
use oleafly_online::live::doc::Origin;
use oleafly_ot::TextOperation;

use super::session::guard;
use super::write::rig::{LiveNow, LiveRig};
use super::write::{write_text, SharedText};
use super::{editor, LiveHost};
use crate::agent_writes;
use crate::collab::disk::sha256_hex;
use crate::collab::suggesting::{
    file_at, SuggestionRefusedPayload, SuggestionsChangedPayload, NOT_SUGGESTED,
};

const MAIN: &str = "main.tex";
const TEXT: &str = "The results are good.\nSecond line.\n";

#[derive(Default)]
struct Agent {
    disk_edits: Mutex<Option<AssistantWrite>>,
    plain: AtomicBool,
    told: Mutex<Vec<SuggestionsChangedPayload>>,
    refused: Mutex<Vec<SuggestionRefusedPayload>>,
}

impl Agent {
    fn writes(&self, write: Option<AssistantWrite>) {
        *guard(&self.disk_edits) = write;
    }

    fn told_paths(&self) -> BTreeSet<String> {
        guard(&self.told)
            .drain(..)
            .flat_map(|payload| {
                assert!(payload.local);
                payload.paths
            })
            .collect()
    }
}

impl oleafly_live::DiskHost for Agent {
    fn by_assistant(&self, _: &str, _: &str, _: &str) -> Option<AssistantWrite> {
        *guard(&self.disk_edits)
    }

    fn assistant_suggests(&self, _: &str) -> bool {
        !self.plain.load(Ordering::SeqCst)
    }
}

impl LiveHost for Agent {
    fn suggestions_changed(&self, payload: SuggestionsChangedPayload) {
        guard(&self.told).push(payload);
    }

    fn suggestion_refused(&self, payload: SuggestionRefusedPayload) {
        guard(&self.refused).push(payload);
    }
}

struct Paper {
    rig: LiveRig,
    host: Arc<Agent>,
    root: PathBuf,
    _dir: tempfile::TempDir,
}

fn paper(project_id: &str, files: &[(&str, &str)]) -> Paper {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("project");
    std::fs::create_dir_all(&root).unwrap();
    let host = Arc::new(Agent::default());
    let heard = Arc::clone(&host) as Arc<dyn LiveHost>;
    let rig = LiveRig::heard_by(project_id, &root, files, heard);
    rig.shared_live()
        .lock()
        .unwrap()
        .doc_mut()
        .set_author(&AccountId::new_v7().to_string(), "Ada");
    Paper {
        rig,
        host,
        root,
        _dir: dir,
    }
}

impl Paper {
    fn edited_on_disk(&self, path: &str, text: &str) {
        std::fs::write(self.root.join(path), text).unwrap();
        self.rig.import(&[path]);
    }

    fn suggested(&self, path: &str) -> Vec<(SuggestionKind, String)> {
        let shared = self.rig.shared_live();
        let live = shared.lock().unwrap();
        let file = file_at(live.doc(), path).unwrap();
        let listed = live.doc().suggestions(&file).unwrap();
        listed
            .into_iter()
            .map(|found| (found.kind, found.text))
            .collect()
    }

    fn set_mode(&self, mode: EditMode) {
        self.rig.shared_live().lock().unwrap().set_edit_mode(mode);
    }

    fn live(&self) -> LiveNow {
        self.rig.go_live()
    }
}

fn replaced(old: &str, new: &str) -> Vec<(SuggestionKind, String)> {
    let mut parts = vec![
        (SuggestionKind::Insert, new.to_owned()),
        (SuggestionKind::Delete, old.to_owned()),
    ];
    parts.sort_by_key(|(_, text)| text.clone());
    parts
}

fn sorted(mut parts: Vec<(SuggestionKind, String)>) -> Vec<(SuggestionKind, String)> {
    parts.sort_by_key(|(_, text)| text.clone());
    parts
}

#[test]
fn an_agents_change_on_disk_is_a_suggestion_and_the_persons_own_is_an_edit() {
    let paper = paper("agent-disk", &[(MAIN, TEXT)]);
    paper.edited_on_disk(MAIN, "The results are good.\nSecond line, mine.\n");
    assert!(paper.suggested(MAIN).is_empty());
    assert!(paper.host.told_paths().is_empty());
    paper.host.writes(Some(AssistantWrite::Change));
    paper.edited_on_disk(MAIN, "The findings are good.\nSecond line, mine.\n");
    assert_eq!(
        paper.rig.text(MAIN).unwrap(),
        "The findings are good.\nSecond line, mine.\n"
    );
    assert_eq!(
        sorted(paper.suggested(MAIN)),
        replaced("results", "findings")
    );
    assert_eq!(paper.host.told_paths(), BTreeSet::from([MAIN.to_owned()]));
    assert!(guard(&paper.host.refused).is_empty());
    paper.host.writes(Some(AssistantWrite::Undo));
    paper.edited_on_disk(MAIN, "The results are good.\nSecond line, mine.\n");
    assert!(paper.suggested(MAIN).is_empty());
    assert_eq!(
        paper.rig.text(MAIN).unwrap(),
        "The results are good.\nSecond line, mine.\n"
    );
}

#[test]
fn with_the_switch_off_an_agents_change_is_a_normal_edit() {
    let paper = paper("agent-plain", &[(MAIN, TEXT)]);
    paper.host.writes(Some(AssistantWrite::Change));
    paper.host.plain.store(true, Ordering::SeqCst);
    paper.edited_on_disk(MAIN, "The findings are good.\nSecond line.\n");
    assert!(paper.suggested(MAIN).is_empty());
    let _live = paper.live();
    let (file, rev) = paper.rig.open(MAIN);
    let mut typed = TextOperation::new();
    let length = paper.rig.text(MAIN).unwrap().encode_utf16().count();
    typed.insert("% ").retain(length);
    editor::doc_change("agent-plain", &file, rev, typed, Some(Origin::Assistant)).unwrap();
    let written = tauri::async_runtime::block_on(write_text(
        "agent-plain",
        MAIN,
        None,
        "% The findings are great.\nSecond line.\n",
        true,
    ));
    assert!(written.unwrap().handled);
    assert!(paper.suggested(MAIN).is_empty());
    assert!(paper.host.told_paths().is_empty());
}

#[test]
fn a_reviewers_agent_suggests_in_files_that_exist_and_adds_none() {
    let paper = paper("agent-reviewer", &[(MAIN, TEXT)]);
    paper.rig.set_role(ProjectRole::Reviewer);
    paper.edited_on_disk(MAIN, "The findings are good.\nSecond line.\n");
    assert_eq!(paper.rig.text(MAIN).unwrap(), TEXT);
    paper.host.writes(Some(AssistantWrite::Change));
    std::fs::write(paper.root.join("new.tex"), "new").unwrap();
    paper.edited_on_disk(MAIN, "The findings are good.\nSecond line.\n");
    paper.rig.import(&["new.tex"]);
    assert_eq!(paper.rig.paths(), vec![MAIN.to_owned()]);
    assert_eq!(
        sorted(paper.suggested(MAIN)),
        replaced("results", "findings")
    );
}

#[test]
fn an_agents_rewrite_too_long_to_suggest_goes_in_as_an_edit_and_says_so() {
    let long = format!("{}\n", "x".repeat(MAX_DELETED_CHARS + 5));
    for mode in [EditMode::Editing, EditMode::Suggesting] {
        let paper = paper("agent-long", &[(MAIN, long.as_str())]);
        paper.set_mode(mode);
        paper.host.writes(Some(AssistantWrite::Change));
        paper.edited_on_disk(MAIN, "short\n");
        assert_eq!(paper.rig.text(MAIN).unwrap(), "short\n");
        assert!(paper.suggested(MAIN).is_empty());
        assert_eq!(
            guard(&paper.host.refused).clone(),
            vec![SuggestionRefusedPayload {
                project_id: "agent-long".to_owned(),
                path: MAIN.to_owned(),
                code: NOT_SUGGESTED,
            }]
        );
    }
}

#[test]
fn a_reviewers_agent_cannot_push_a_rewrite_that_is_too_long_to_suggest() {
    let long = format!("{}\n", "x".repeat(MAX_DELETED_CHARS + 5));
    let paper = paper("agent-long-reviewer", &[(MAIN, long.as_str())]);
    paper.rig.set_role(ProjectRole::Reviewer);
    paper.host.writes(Some(AssistantWrite::Change));
    paper.edited_on_disk(MAIN, "short\n");
    assert_eq!(paper.rig.text(MAIN).unwrap(), long);
    assert!(paper.suggested(MAIN).is_empty());
}

#[test]
fn the_assistants_tools_and_editor_changes_are_suggestions_that_undo_takes_back() {
    let paper = paper("agent-tools", &[(MAIN, TEXT)]);
    let _live = paper.live();
    let written = tauri::async_runtime::block_on(write_text(
        "agent-tools",
        MAIN,
        Some(TEXT),
        "The findings are good.\nSecond line.\n",
        true,
    ));
    assert!(written.unwrap().handled);
    assert_eq!(
        sorted(paper.suggested(MAIN)),
        replaced("results", "findings")
    );
    assert_eq!(paper.host.told_paths(), BTreeSet::from([MAIN.to_owned()]));
    let (file, rev) = paper.rig.open(MAIN);
    let length = paper.rig.text(MAIN).unwrap().encode_utf16().count();
    let mut typed = TextOperation::new();
    typed.insert("% note\n").retain(length);
    editor::doc_change("agent-tools", &file, rev, typed, Some(Origin::Assistant)).unwrap();
    assert_eq!(paper.suggested(MAIN).len(), 3);
    assert_eq!(paper.host.told_paths(), BTreeSet::from([MAIN.to_owned()]));
    let mut undone = TextOperation::new();
    undone.delete(7).retain(length);
    editor::doc_change("agent-tools", &file, rev + 1, undone, Some(Origin::Undo)).unwrap();
    assert_eq!(
        sorted(paper.suggested(MAIN)),
        replaced("results", "findings")
    );
    let mut own = TextOperation::new();
    own.retain(length).insert("Typed.\n");
    editor::doc_change("agent-tools", &file, rev + 2, own, None).unwrap();
    assert_eq!(paper.suggested(MAIN).len(), 2);
}

#[test]
fn putting_the_old_words_back_takes_the_suggestion_away_even_with_the_switch_off() {
    let before = "The results are good.\nSecond line.\n";
    let after = "The findings are good.\nSecond line.\n";
    let undo_in_editor = |paper: &Paper| {
        let (file, rev) = paper.rig.open(MAIN);
        let mut back = TextOperation::new();
        back.retain(4).insert("results").delete(8).retain(24);
        editor::doc_change("agent-back", &file, rev, back, Some(Origin::Undo)).unwrap();
    };
    let undo_on_disk = |paper: &Paper| {
        paper.host.writes(Some(AssistantWrite::Undo));
        paper.edited_on_disk(MAIN, before);
    };
    let discard = |paper: &Paper| {
        paper.host.writes(None);
        paper.edited_on_disk(MAIN, before);
    };
    let ways: [&dyn Fn(&Paper); 3] = [&undo_in_editor, &undo_on_disk, &discard];
    for (way, plain) in ways.into_iter().flat_map(|way| [(way, false), (way, true)]) {
        let paper = paper("agent-back", &[(MAIN, TEXT)]);
        let _live = paper.live();
        paper.host.writes(Some(AssistantWrite::Change));
        paper.edited_on_disk(MAIN, after);
        assert_eq!(
            sorted(paper.suggested(MAIN)),
            replaced("results", "findings")
        );
        paper.host.plain.store(plain, Ordering::SeqCst);
        way(&paper);
        assert_eq!(paper.rig.text(MAIN).unwrap(), before);
        assert!(paper.suggested(MAIN).is_empty());
    }
}

#[test]
fn undoing_a_change_that_went_in_as_an_edit_suggests_nothing() {
    let paper = paper("agent-unsuggested", &[(MAIN, TEXT)]);
    paper.host.writes(Some(AssistantWrite::Change));
    paper.host.plain.store(true, Ordering::SeqCst);
    paper.edited_on_disk(MAIN, "The findings are good.\nSecond line.\n");
    paper.host.plain.store(false, Ordering::SeqCst);
    paper.host.writes(Some(AssistantWrite::Undo));
    paper.edited_on_disk(MAIN, TEXT);
    assert_eq!(paper.rig.text(MAIN).unwrap(), TEXT);
    assert!(paper.suggested(MAIN).is_empty());
}

#[test]
fn a_reviewers_undo_of_an_agents_turn_takes_the_suggestion_back() {
    let paper = paper("agent-reviewer-undo", &[(MAIN, TEXT)]);
    paper.rig.set_role(ProjectRole::Reviewer);
    paper.host.writes(Some(AssistantWrite::Change));
    paper.edited_on_disk(MAIN, "The findings are good.\nSecond line.\n");
    assert_eq!(paper.suggested(MAIN).len(), 2);
    paper.host.writes(Some(AssistantWrite::Undo));
    paper.edited_on_disk(MAIN, TEXT);
    assert_eq!(paper.rig.text(MAIN).unwrap(), TEXT);
    assert!(paper.suggested(MAIN).is_empty());
}

#[test]
fn what_git_or_a_restore_changes_during_a_turn_is_not_the_agents() {
    let project = "agent-git";
    let paper = paper(project, &[(MAIN, TEXT), ("b.tex", "Beta text.\n")]);
    let _live = paper.live();
    let _turn = agent_writes::working(project);
    let wrote = |path: &str, text: &str| {
        agent_writes::by_assistant(project, path, &sha256_hex(text.as_bytes()))
    };
    agent_writes::by_the_app(project, &paper.root, || {
        std::fs::write(paper.root.join(MAIN), "Pulled.\n").unwrap();
        assert_eq!(wrote(MAIN, "Pulled.\n"), None);
    });
    std::fs::write(paper.root.join("b.tex"), "Beta words.\n").unwrap();
    assert_eq!(wrote(MAIN, "Pulled.\n"), None);
    assert_eq!(
        wrote("b.tex", "Beta words.\n"),
        Some(AssistantWrite::Change)
    );
    assert_eq!(wrote(MAIN, "Agent.\n"), Some(AssistantWrite::Change));
}

#[test]
fn an_accepted_revision_is_suggested_whole_or_put_back_whole() {
    let paper = paper("agent-revision", &[(MAIN, TEXT), ("b.tex", "Beta text.\n")]);
    let shared = |path, before, text| SharedText {
        path,
        before: Some(before),
        text,
    };
    let refused = paper
        .rig
        .document()
        .write(&[
            shared(MAIN, TEXT, "The findings are good.\nSecond line.\n"),
            shared("gone.tex", "x", "y"),
        ])
        .unwrap();
    assert_eq!(refused.as_deref(), Some("gone.tex"));
    assert_eq!(paper.rig.text(MAIN).unwrap(), TEXT);
    assert!(paper.suggested(MAIN).is_empty());
    let done = paper
        .rig
        .document()
        .write(&[
            shared(MAIN, TEXT, "The findings are good.\nSecond line.\n"),
            shared("b.tex", "Beta text.\n", "Beta words.\n"),
        ])
        .unwrap();
    assert_eq!(done, None);
    assert_eq!(
        sorted(paper.suggested(MAIN)),
        replaced("results", "findings")
    );
    assert_eq!(sorted(paper.suggested("b.tex")), replaced("text", "words"));
}
