use std::collections::BTreeMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use super::decisions::{self, DecisionChange, ReviewDecision};
use super::stored::{fingerprint, materialize, review_options};
use super::*;
use crate::collab::testing::TempLibrary;

const PDF: &[u8] = b"%PDF-1.5\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n";

fn gzip(text: &str) -> Vec<u8> {
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(text.as_bytes()).unwrap();
    encoder.finish().unwrap()
}

fn project(library: &TempLibrary, id: &str) -> PathBuf {
    library.project(
        id,
        &[
            (
                "project.json",
                r#"{"name":"Thesis","main_doc":"main.tex","engine":"latexmk"}"#,
            ),
            (
                "main.tex",
                "\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n",
            ),
        ],
    )
}

fn synctex_for(root: &Path) -> String {
    format!(
        "SyncTeX Version:1\nInput:1:{}/main.tex\nContent:\n{{1\n[1,3:4736286,9736286:22609920,655360,0\n(1,3:4736286,9736286:1000000,655360,0\n]\n}}1\n",
        root.display()
    )
}

fn compiled(root: &Path) {
    let build = root.join(".oleafly").join("build");
    std::fs::create_dir_all(&build).unwrap();
    std::fs::write(build.join("_oleafly_entry.pdf"), PDF).unwrap();
    std::fs::write(
        build.join("_oleafly_entry.synctex.gz"),
        gzip(&synctex_for(root)),
    )
    .unwrap();
}

struct Enabled;

impl Enabled {
    fn on() -> Self {
        pdf_review_enable(true);
        Self
    }
}

impl Drop for Enabled {
    fn drop(&mut self) {
        pdf_review_enable(false);
    }
}

#[test]
fn a_turn_keeps_the_pdf_only_when_the_last_compile_saw_every_source() {
    let library = TempLibrary::new();
    let root = project(&library, "pinned");
    let started = now_ns();
    compiled(&root);
    let review = root.join("review-a");

    pin_turn("pinned", &review, Some(started - 1));
    assert!(!review.exists(), "nothing is kept while PDF review is off");

    let _enabled = Enabled::on();
    pin_turn("pinned", &review, Some(started - 1));
    assert!(
        !review.exists(),
        "nothing is kept before any compile was seen"
    );

    note_compile("pinned", "main.tex", started, true);
    pin_turn("pinned", &review, Some(started));
    assert!(
        !review.exists(),
        "a source saved after the compile started makes the PDF stale"
    );

    pin_turn("pinned", &review, None);
    assert!(!review.exists(), "an unknown source time keeps nothing");

    pin_turn("pinned", &review, Some(started - 1));
    let state = read_state(&review).expect("the PDF is kept");
    assert_eq!(state.side, Side::Before);
    assert_eq!(state.origin, StoredOrigin::Pinned);
    assert_eq!(state.main_document, "main.tex");
    assert!(state.synctex);
    assert_eq!(std::fs::read(review.join(STORED_PDF)).unwrap(), PDF);

    note_compile("pinned", "main.tex", started, false);
    let other = root.join("review-b");
    pin_turn("pinned", &other, Some(started - 1));
    assert!(!other.exists(), "a failed compile forgets the last output");
}

#[test]
fn a_file_written_after_the_compile_start_is_never_stamped_before_it() {
    let dir = tempfile::tempdir().unwrap();
    for index in 0..300 {
        let started = now_ns();
        let path = dir.path().join(format!("{index}.pdf"));
        std::fs::write(&path, PDF).unwrap();
        assert!(
            written_since(&path, started),
            "write {index} looks older than the compile that made it"
        );
    }
}

#[test]
fn a_pdf_older_than_the_compile_start_is_not_kept() {
    let library = TempLibrary::new();
    let root = project(&library, "old-pdf");
    compiled(&root);
    let _enabled = Enabled::on();
    note_compile("old-pdf", "main.tex", now_ns() + 60_000_000_000, true);
    let review = root.join("review");
    pin_turn("old-pdf", &review, Some(0));
    assert!(!review.exists());
}

#[test]
fn the_kept_synctex_maps_lines_with_the_project_roots() {
    let library = TempLibrary::new();
    let root = project(&library, "mapped");
    let started = now_ns();
    compiled(&root);
    let _enabled = Enabled::on();
    note_compile("mapped", "main.tex", started, true);
    let review = root.join("review");
    pin_turn("mapped", &review, Some(started - 1));
    let state = read_state(&review).unwrap();
    let doc = parsed_stored(&review).unwrap();
    let hits = forward_lines(&doc, "main.tex", &[3, 3], &state.roots);
    assert_eq!(hits.len(), 2);
    let hit = hits[0].as_ref().expect("line 3 is typeset");
    assert_eq!(hit.rect.page, 1);
}

#[test]
fn the_forward_lookup_is_capped() {
    let doc = oleafly_doctools::synctex::parse("SyncTeX Version:1\nContent:\n");
    let lines: Vec<i32> = (1..=(MAX_FORWARD_LINES as i32 + 50)).collect();
    assert_eq!(
        forward_lines(&doc, "main.tex", &lines, &[]).len(),
        MAX_FORWARD_LINES
    );
}

#[test]
fn materializing_copies_sources_applies_overrides_and_skips_build_output() {
    let from = tempfile::tempdir().unwrap();
    let root = from.path();
    for (path, text) in [
        ("main.tex", "after"),
        ("main.pdf", "%PDF"),
        ("main.aux", "aux"),
        ("chapters/one.tex", "one after"),
        ("chapters/new.tex", "added by the turn"),
        ("figures/plot.png", "png"),
        (".git/HEAD", "ref"),
        (".oleafly/build/x.pdf", "%PDF"),
    ] {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    let overrides = BTreeMap::from([
        ("main.tex".to_owned(), Override::Text("before".into())),
        ("chapters/new.tex".to_owned(), Override::Remove),
        (
            "chapters/gone.tex".to_owned(),
            Override::Bytes(b"deleted by the turn".to_vec()),
        ),
        ("../escape.tex".to_owned(), Override::Text("no".into())),
    ]);
    let into = tempfile::tempdir().unwrap();
    let copy = into.path().join("source");
    materialize(root, &copy, &overrides).unwrap();
    let read = |path: &str| std::fs::read_to_string(copy.join(path)).ok();
    assert_eq!(read("main.tex").as_deref(), Some("before"));
    assert_eq!(read("chapters/one.tex").as_deref(), Some("one after"));
    assert_eq!(
        read("chapters/gone.tex").as_deref(),
        Some("deleted by the turn")
    );
    assert_eq!(read("figures/plot.png").as_deref(), Some("png"));
    assert_eq!(read("chapters/new.tex"), None);
    assert_eq!(read("main.pdf"), None);
    assert_eq!(read("main.aux"), None);
    assert!(!copy.join(".git").exists());
    assert!(!copy.join(".oleafly").exists());
    assert!(!into.path().join("escape.tex").exists());

    std::fs::write(root.join("main.tex"), "changed again").unwrap();
    materialize(root, &copy, &BTreeMap::new()).unwrap();
    assert_eq!(read("main.tex").as_deref(), Some("changed again"));
    assert_eq!(
        read("chapters/gone.tex"),
        None,
        "a second copy starts clean"
    );
}

#[cfg(unix)]
#[test]
fn materializing_copies_what_a_link_inside_the_project_points_at() {
    use std::os::unix::fs::symlink;
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("private.bib"), "secret").unwrap();
    let from = tempfile::tempdir().unwrap();
    let root = from.path();
    for (path, text) in [
        ("main.tex", "main"),
        ("shared/refs.bib", "refs"),
        ("shared/figures/plot.png", "png"),
        ("shared/figures/old.png", "old"),
        (".git/config", "git"),
    ] {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    std::fs::create_dir(root.join("chapter")).unwrap();
    for (target, link) in [
        (root.join("shared/refs.bib"), "refs.bib"),
        (root.join("shared/figures"), "figures"),
        (root.join("shared"), "shared/figures/loop"),
        (root.join("chapter"), "shared/figures/chapter"),
        (root.join("shared/figures"), "chapter/figures"),
        (root.to_path_buf(), "chapter/project"),
        (root.join(".git"), "history"),
        (root.join("missing"), "broken"),
        (outside.path().join("private.bib"), "private.bib"),
        (outside.path().to_path_buf(), "elsewhere"),
    ] {
        symlink(target, root.join(link)).unwrap();
    }
    let overrides = BTreeMap::from([
        (
            "shared/figures/plot.png".to_owned(),
            Override::Bytes(b"redrawn".to_vec()),
        ),
        ("shared/figures/old.png".to_owned(), Override::Remove),
        (
            "shared/figures/new.png".to_owned(),
            Override::Bytes(b"new".to_vec()),
        ),
    ]);
    let into = tempfile::tempdir().unwrap();
    let copy = into.path().join("source");
    materialize(root, &copy, &overrides).unwrap();
    let read = |path: &str| std::fs::read_to_string(copy.join(path)).ok();
    assert_eq!(read("refs.bib").as_deref(), Some("refs"));
    for folder in ["figures", "shared/figures"] {
        assert_eq!(
            read(&format!("{folder}/plot.png")).as_deref(),
            Some("redrawn"),
            "{folder}"
        );
        assert_eq!(
            read(&format!("{folder}/new.png")).as_deref(),
            Some("new"),
            "{folder}"
        );
        assert_eq!(read(&format!("{folder}/old.png")), None, "{folder}");
    }
    for left_out in [
        "shared/figures/loop",
        "chapter/project",
        "history",
        "broken",
        "private.bib",
        "elsewhere",
    ] {
        assert!(!copy.join(left_out).exists(), "{left_out}");
    }
    assert!(!std::fs::symlink_metadata(copy.join("figures"))
        .unwrap()
        .is_symlink());
    assert_eq!(
        std::fs::read_to_string(root.join("shared/figures/plot.png")).unwrap(),
        "png"
    );
}

#[test]
fn a_task_review_is_out_of_date_once_the_project_or_the_proposal_changes() {
    let project = tempfile::tempdir().unwrap();
    let root = project.path();
    std::fs::write(root.join("main.tex"), "one").unwrap();
    std::fs::write(root.join("project.json"), "{}").unwrap();
    std::fs::write(root.join("main.log"), "log").unwrap();
    let proposal =
        |text: &str| BTreeMap::from([("main.tex".to_owned(), Override::Bytes(text.into()))]);
    let marked = |text: &str| fingerprint(root, "project.json", &proposal(text)).unwrap();
    let first = marked("two");
    std::fs::write(root.join("project.json"), "{\"name\":\"Thesis\"}").unwrap();
    std::fs::write(root.join("main.log"), "a longer log").unwrap();
    assert_eq!(marked("two"), first);
    assert_ne!(marked("six"), first);
    std::fs::write(root.join("refs.bib"), "@book{a}").unwrap();
    let with_refs = marked("two");
    assert_ne!(with_refs, first);
    std::fs::write(root.join("refs.bib"), "@book{b, year}").unwrap();
    assert_ne!(marked("two"), with_refs);
}

#[test]
fn a_task_proposal_never_compiles_with_shell_escape() {
    let allowed = crate::document_engine::CompileOptions {
        allow_shell_escape: true,
        ..Default::default()
    };
    let task = ReviewRef::Task {
        task_id: "task-1".into(),
        generation: 1,
    };
    let turn = ReviewRef::Turn {
        snapshot_id: "0001-ab".into(),
    };
    assert!(!review_options(&task, &allowed).allow_shell_escape);
    assert!(review_options(&turn, &allowed).allow_shell_escape);
    assert!(!review_options(&turn, &Default::default()).allow_shell_escape);
}

#[test]
fn decisions_are_saved_cleared_and_checked() {
    let dir = tempfile::tempdir().unwrap();
    let review = dir.path().join("review");
    assert!(decisions::load(&review).unwrap().decisions.is_empty());
    let saved = decisions::apply(
        &review,
        &[
            DecisionChange {
                id: "a1b2".into(),
                decision: Some(ReviewDecision::Accept),
            },
            DecisionChange {
                id: "file:3".into(),
                decision: Some(ReviewDecision::Revert),
            },
        ],
    )
    .unwrap();
    assert_eq!(saved.decisions.len(), 2);
    let cleared = decisions::apply(
        &review,
        &[DecisionChange {
            id: "a1b2".into(),
            decision: None,
        }],
    )
    .unwrap();
    assert_eq!(cleared.decisions.len(), 1);
    assert_eq!(
        decisions::load(&review).unwrap().decisions["file:3"].decision,
        ReviewDecision::Revert
    );
    assert!(decisions::apply(
        &review,
        &[DecisionChange {
            id: "../x".into(),
            decision: Some(ReviewDecision::Accept),
        }],
    )
    .is_err());
}

#[test]
fn a_whole_file_decision_is_saved_under_the_files_own_path() {
    let dir = tempfile::tempdir().unwrap();
    let review = dir.path().join("review");
    let deep = format!("file:{}/plot.pdf", "chapters and figures/".repeat(20));
    let ids = [
        "file:main.tex",
        "file:figures/Übersicht 1.pdf",
        "file:../x",
        &deep,
    ];
    let revert = |id: &str| DecisionChange {
        id: id.to_owned(),
        decision: Some(ReviewDecision::Revert),
    };
    for id in ids {
        decisions::apply(&review, &[revert(id)]).unwrap();
    }
    let saved = decisions::load(&review).unwrap().decisions;
    assert!(ids.iter().all(|id| saved.contains_key(*id)));
    let entries = std::fs::read_dir(dir.path()).unwrap().count();
    assert_eq!(entries, 1, "an id names an entry, never a file");
    for refused in [
        "figures/plot.pdf",
        "file:a\nb",
        &format!("file:{}", "x".repeat(2_000)),
    ] {
        assert!(
            decisions::apply(&review, &[revert(refused)]).is_err(),
            "{refused}"
        );
    }
}

#[test]
fn decisions_made_at_the_same_time_are_all_kept() {
    let dir = tempfile::tempdir().unwrap();
    let review = dir.path().join("review");
    let start = std::sync::Barrier::new(6);
    std::thread::scope(|scope| {
        for writer in 0..6 {
            let (review, start) = (&review, &start);
            scope.spawn(move || {
                start.wait();
                for change in 0..20 {
                    decisions::apply(
                        review,
                        &[DecisionChange {
                            id: format!("{writer}-{change}"),
                            decision: Some(ReviewDecision::Revert),
                        }],
                    )
                    .unwrap();
                }
            });
        }
    });
    assert_eq!(decisions::load(&review).unwrap().decisions.len(), 120);
}

#[test]
fn decisions_saved_under_the_earlier_names_still_load() {
    let saved: decisions::ReviewDecisions = serde_json::from_str(
        r#"{"version":1,"decisions":{"a":{"decision":"keep","at":1},"b":{"decision":"undo","at":2}}}"#,
    )
    .unwrap();
    assert_eq!(saved.decisions["a"].decision, ReviewDecision::Accept);
    assert_eq!(saved.decisions["b"].decision, ReviewDecision::Revert);
    assert_eq!(
        serde_json::to_string(&ReviewDecision::Revert).unwrap(),
        r#""revert""#
    );
}

#[test]
fn review_refs_name_their_stored_side() {
    let turn: ReviewRef =
        serde_json::from_str(r#"{"kind":"turn","snapshotId":"0001-ab"}"#).unwrap();
    let task: ReviewRef =
        serde_json::from_str(r#"{"kind":"task","taskId":"task-1","generation":2}"#).unwrap();
    assert_eq!(turn.stored_side(), Side::Before);
    assert_eq!(task.stored_side(), Side::After);
}

#[test]
fn the_earlier_pdf_kept_for_a_task_reads_back_for_every_window() {
    let dir = tempfile::tempdir().unwrap();
    let review = dir.path().join("review");
    assert!(read_before(&review).is_err());
    assert!(keep_before(&review, b"not a pdf").is_err());
    assert!(!review.join(KEPT_BEFORE).exists());
    keep_before(&review, PDF).unwrap();
    assert_eq!(read_before(&review).unwrap(), PDF);
    keep_before(&review, b"%PDF-1.7\nnewer").unwrap();
    assert_eq!(read_before(&review).unwrap(), b"%PDF-1.7\nnewer");
}

#[test]
fn the_kept_pdf_arrives_raw_or_as_linux_json_with_its_review_in_headers() {
    let mut headers = tauri::http::HeaderMap::new();
    let raw = tauri::ipc::InvokeBody::Raw(PDF.to_vec());
    assert!(kept_request(&headers, &raw).is_err());
    headers.insert(PROJECT_HEADER, "thesis".parse().unwrap());
    headers.insert(
        REVIEW_HEADER,
        r#"{"kind":"task","taskId":"t1","generation":3}"#.parse().unwrap(),
    );
    let (project, review, bytes) = kept_request(&headers, &raw).unwrap();
    assert_eq!(project, "thesis");
    assert!(matches!(review, ReviewRef::Task { ref task_id, generation: 3 } if task_id == "t1"));
    assert_eq!(bytes, PDF);
    let json = tauri::ipc::InvokeBody::Json(serde_json::json!([37, 80, 68, 70, 45]));
    assert_eq!(kept_request(&headers, &json).unwrap().2, b"%PDF-");
    headers.insert(REVIEW_HEADER, "{}".parse().unwrap());
    assert!(kept_request(&headers, &raw).is_err());
}
