use super::{accepted_ids, file_accepted, StoredChange, TurnChangeKind, TurnTexts};
use oleafly_core::changes;
use std::collections::BTreeSet;

const BEFORE: &str = "alpha beta\n\ngamma delta\n\nepsilon zeta\n";
const AFTER: &str = "alpha BETA\n\ngamma DELTA\n\nepsilon ZETA\n";

fn change(index: u32, kind: TurnChangeKind, build: bool) -> StoredChange {
    StoredChange {
        index,
        path: "a.tex".into(),
        change: kind,
        before: None,
        after: None,
        added: None,
        removed: None,
        also_edited_here: false,
        build,
    }
}

fn texts() -> TurnTexts {
    TurnTexts {
        before: BEFORE.into(),
        after: AFTER.into(),
    }
}

fn ids(list: &[&str]) -> BTreeSet<String> {
    list.iter().map(|id| (*id).to_owned()).collect()
}

#[test]
fn a_file_counts_as_accepted_once_every_change_in_it_is() {
    let modified = change(0, TurnChangeKind::Modified, false);
    let texts = texts();
    let units: Vec<String> = changes::split("a.tex", BEFORE, AFTER)
        .units
        .into_iter()
        .map(|unit| unit.id)
        .collect();
    assert_eq!(units.len(), 3);
    let every: BTreeSet<String> = units.iter().cloned().collect();
    let two: BTreeSet<String> = units.iter().take(2).cloned().collect();

    assert!(file_accepted(&modified, Some(&texts), &every));
    assert!(!file_accepted(&modified, Some(&texts), &two));
    assert!(!file_accepted(&modified, None, &every));
    assert!(!file_accepted(&modified, Some(&texts), &BTreeSet::new()));
}

#[test]
fn a_whole_file_decision_accepts_the_file_but_never_a_build_file() {
    let whole = ids(&["file:3"]);
    assert!(file_accepted(
        &change(3, TurnChangeKind::Added, false),
        None,
        &whole
    ));
    assert!(file_accepted(
        &change(3, TurnChangeKind::Modified, false),
        Some(&texts()),
        &whole
    ));
    assert!(!file_accepted(
        &change(4, TurnChangeKind::Deleted, false),
        None,
        &whole
    ));
    assert!(!file_accepted(
        &change(3, TurnChangeKind::Modified, true),
        None,
        &whole
    ));
}

#[test]
fn only_accept_decisions_count_old_keep_ones_included() {
    let decisions: crate::pdf_review::ReviewDecisions = serde_json::from_value(serde_json::json!({
        "version": 1,
        "decisions": {
            "a1": { "decision": "accept", "at": 1 },
            "b2": { "decision": "revert", "at": 2 },
            "c3": { "decision": "keep", "at": 3 },
            "d4": { "decision": "undo", "at": 4 },
            "file:5": { "decision": "accept", "at": 5 }
        }
    }))
    .unwrap();
    assert_eq!(accepted_ids(decisions), ids(&["a1", "c3", "file:5"]));
}
