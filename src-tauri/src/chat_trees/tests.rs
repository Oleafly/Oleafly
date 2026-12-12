use super::*;
use crate::collab::testing::TempLibrary;
use std::cell::Cell;
use std::sync::mpsc;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, SystemTime};

const MANIFEST: &str = r#"{"name":"Paper","main_doc":"paper.tex","engine":"latexmk"}"#;
const WAIT: Duration = Duration::from_secs(60);

thread_local! {
    pub(super) static FILE_LIMIT: Cell<Option<usize>> = const { Cell::new(None) };
    pub(super) static WALKS: Cell<usize> = const { Cell::new(0) };
    pub(super) static COMPARED: Cell<usize> = const { Cell::new(0) };
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Moment {
    Creating,
    Written,
}

type Hook = Box<dyn FnOnce() + Send>;

static HOOKS: Mutex<Vec<(Moment, Hook)>> = Mutex::new(Vec::new());

pub(super) fn reached(moment: Moment) {
    let hook = {
        let mut hooks = HOOKS.lock().unwrap_or_else(PoisonError::into_inner);
        hooks
            .iter()
            .position(|(at, _)| *at == moment)
            .map(|index| hooks.remove(index).1)
    };
    if let Some(hook) = hook {
        hook();
    }
}

struct Armed;

impl Drop for Armed {
    fn drop(&mut self) {
        HOOKS.lock().unwrap_or_else(PoisonError::into_inner).clear();
    }
}

fn at(moment: Moment, hook: impl FnOnce() + Send + 'static) -> Armed {
    HOOKS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .push((moment, Box::new(hook)));
    Armed
}

fn crlf(text: &str) -> String {
    text.replace('\n', "\r\n")
}

fn age(path: &Path, seconds: u64) {
    let when = SystemTime::now() - Duration::from_secs(seconds);
    if path.is_dir() {
        for entry in std::fs::read_dir(path).unwrap().flatten() {
            age(&entry.path(), seconds);
        }
    } else if path.is_file() {
        std::fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(when)
            .unwrap();
    }
}

fn worktrees(repository: &Path) -> usize {
    git(repository, &["worktree", "list", "--porcelain"])
        .lines()
        .filter(|line| line.starts_with("worktree "))
        .count()
}

fn lines(count: usize) -> String {
    (1..=count).map(|line| format!("line {line}\n")).collect()
}

fn replace_line(text: &str, line: usize, with: &str) -> String {
    text.lines()
        .enumerate()
        .map(|(index, current)| {
            if index + 1 == line {
                format!("{with}\n")
            } else {
                format!("{current}\n")
            }
        })
        .collect()
}

fn paper(library: &TempLibrary, id: &str) -> PathBuf {
    library.project(
        id,
        &[
            ("project.json", MANIFEST),
            (
                "paper.tex",
                "\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n",
            ),
            ("sections/intro.tex", &lines(10)),
        ],
    )
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap()
}

fn read_lf(path: &Path) -> String {
    read(path).replace("\r\n", "\n")
}

fn lists_worktree(base: &Path, root: &Path) -> bool {
    let root = root.canonicalize().unwrap();
    git(base, &["worktree", "list", "--porcelain"])
        .lines()
        .filter_map(|line| line.strip_prefix("worktree "))
        .any(|listed| Path::new(listed.trim()).canonicalize().ok().as_ref() == Some(&root))
}

fn statuses(tree: &ChatTree) -> Vec<(String, ChatTreeFileStatus)> {
    changes(&tree.id)
        .unwrap()
        .files
        .into_iter()
        .map(|change| (change.path, change.status))
        .collect()
}

fn git(root: &Path, args: &[&str]) -> String {
    let output = crate::git::run_git_read_only(&root.to_path_buf(), args).unwrap();
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        crate::git::out_to_string(&output)
    );
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn git_project(library: &TempLibrary, id: &str) -> Option<PathBuf> {
    if !crate::git::git_available() {
        eprintln!("skipping: Git is not installed");
        return None;
    }
    let root = paper(library, id);
    crate::git::ensure_repository(&root).unwrap();
    assert_eq!(
        crate::git::commit_baseline(&root).unwrap(),
        crate::git::Baseline::Committed
    );
    Some(root)
}

#[test]
fn virtual_ids_are_strict() {
    let tree = "0123456789ab";
    let id = crate::paths::tree_project_id("paper", tree);
    assert_eq!(id, "paper~0123456789ab");
    assert!(crate::paths::validate_project_id(&id).is_ok());
    assert_eq!(
        crate::paths::split_tree_project_id(&id),
        Some(("paper", tree))
    );
    assert_eq!(crate::paths::base_project_id(&id), "paper");
    assert_eq!(crate::paths::base_project_id("paper"), "paper");
    assert!(crate::paths::validate_plain_project_id(&id).is_err());
    for bad in [
        "paper~",
        "~0123456789ab",
        "paper~0123456789AB",
        "paper~0123456789a",
        "paper~0123456789abc",
        "paper~0123456789ab~0123456789ab",
        "pa/per~0123456789ab",
        "pa\\per~0123456789ab",
        "../paper~0123456789ab",
        "paper~../escape0000",
        "paper~0123456789a/",
        "paper.x~0123456789ab",
    ] {
        assert!(crate::paths::validate_project_id(bad).is_err(), "{bad}");
        assert_eq!(crate::paths::split_tree_project_id(bad), None, "{bad}");
        assert_eq!(crate::paths::base_project_id(bad), bad, "{bad}");
    }
}

#[test]
fn a_tree_id_never_becomes_a_library_project() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    let fake = crate::paths::tree_project_id("paper", "0123456789ab");
    assert!(crate::paths::create_project_dir(&fake).is_err());
    assert!(matches!(
        crate::project_location::locate(&fake),
        Err(LocateError::NotFound(_))
    ));
    assert!(crate::project_location::LibraryProjectDir::resolve(&fake).is_err());
    let stray = crate::paths::projects_root().unwrap().join(&fake);
    std::fs::create_dir(&stray).unwrap();
    std::fs::write(stray.join("project.json"), MANIFEST).unwrap();
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let listed: Vec<String> = crate::project::list_projects_blocking()
        .unwrap()
        .into_iter()
        .map(|project| project.id)
        .collect();
    assert_eq!(listed, vec!["paper".to_string()]);
    assert!(!Path::new(&tree.root).starts_with(base.parent().unwrap()));
    crate::project_recents::record_project_opened(&tree.virtual_project_id, 1).unwrap();
    assert!(!crate::project_recents::library_opened_at().contains_key(&tree.virtual_project_id));
}

#[test]
fn a_copy_resolves_everywhere_a_project_id_does() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    let tree = create(
        "paper",
        "builtin:one",
        ChatTreeMode::Copy,
        Some("Fix intro"),
    )
    .unwrap();
    let root = PathBuf::from(&tree.root);
    assert_eq!(tree.mode, ChatTreeMode::Copy);
    assert_eq!(tree.branch, None);
    assert_eq!(tree.base_ref, None);
    assert_eq!(tree.virtual_project_id, format!("paper~{}", tree.id));
    let location = crate::project_location::locate(&tree.virtual_project_id).unwrap();
    assert_eq!(location.root, root.canonicalize().unwrap());
    assert_eq!(location.kind, ProjectKind::Library);
    assert_eq!(
        crate::paths::project_dir(&tree.virtual_project_id).unwrap(),
        location.root
    );
    assert_eq!(read(&root.join("sections/intro.tex")), lines(10));
    let meta = crate::project::read_meta(&tree.virtual_project_id).unwrap();
    assert_eq!(meta.main_doc, "paper.tex");
    assert_eq!(meta.engine, "latexmk");
    assert_eq!(meta.name, "Paper");
    assert!(
        crate::sandbox::resolve(&tree.virtual_project_id, "paper.tex")
            .unwrap()
            .starts_with(&location.root)
    );
    assert!(crate::sandbox::resolve(&tree.virtual_project_id, "../paper.tex").is_err());
    let build = crate::paths::build_dir(&tree.virtual_project_id).unwrap();
    assert!(build.starts_with(&location.root));
    assert!(!base.join(".oleafly").exists());
    std::fs::write(root.join("other.tex"), "\\documentclass{article}\n").unwrap();
    crate::project::set_main_doc_for_test(&tree.virtual_project_id, "other.tex");
    assert_eq!(
        crate::project::read_meta(&tree.virtual_project_id)
            .unwrap()
            .main_doc,
        "other.tex"
    );
    assert_eq!(
        crate::project::read_meta("paper").unwrap().main_doc,
        "paper.tex"
    );
    assert_eq!(read(&base.join("project.json")), MANIFEST);
    let begun = crate::agent_turns::begin(&tree.virtual_project_id, "Agent");
    let snapshot = begun.snapshot_id.expect("a turn snapshot inside the tree");
    std::fs::write(root.join("sections/intro.tex"), lines(11)).unwrap();
    let turn = crate::agent_turns::finish(&tree.virtual_project_id, &snapshot, None);
    assert_eq!(
        turn.files
            .iter()
            .map(|change| change.path.as_str())
            .collect::<Vec<_>>(),
        vec!["sections/intro.tex"]
    );
    assert_eq!(read(&base.join("sections/intro.tex")), lines(10));
}

#[test]
fn trust_and_approvals_of_a_tree_follow_its_project() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    assert!(crate::trust::is_trusted(&tree.virtual_project_id));
    let data = crate::paths::oleafly_root().unwrap();
    crate::approvals::set_mode(
        &data,
        "paper",
        crate::approvals::ApprovalMode::AskForApproval,
    )
    .unwrap();
    assert_eq!(
        crate::approvals::mode_for(&data, &tree.virtual_project_id),
        crate::approvals::ApprovalMode::AskForApproval
    );
    crate::approvals::set_decision(
        &data,
        &tree.virtual_project_id,
        "run_command",
        Some(crate::approvals::ToolDecision::Deny),
    )
    .unwrap();
    assert_eq!(
        crate::approvals::effective_decision_for(&data, "paper", "run_command"),
        Some(crate::approvals::ToolDecision::Deny)
    );
    crate::trust::mark_library_restricted("paper").unwrap();
    assert!(!crate::trust::is_trusted(&tree.virtual_project_id));
}

#[test]
fn another_projects_id_cannot_reach_a_tree() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    paper(&library, "other");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let borrowed = crate::paths::tree_project_id("other", &tree.id);
    assert!(matches!(
        crate::project_location::locate(&borrowed),
        Err(LocateError::NotFound(_))
    ));
    assert!(crate::paths::project_dir(&borrowed).is_err());
    assert_eq!(workspace_of("other", Path::new(&tree.root)), None);
    assert_eq!(
        workspace_of("paper", Path::new(&tree.root)),
        Some(tree.virtual_project_id.clone())
    );
    assert!(is_tree_path(Path::new(&tree.root)));
    assert!(!is_tree_path(&crate::paths::project_dir("paper").unwrap()));
}

#[cfg(unix)]
#[test]
fn links_cannot_lead_a_tree_outside_itself() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret.txt"), "secret\n").unwrap();
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::os::unix::fs::symlink(outside.path(), root.join("escape")).unwrap();
    assert!(crate::sandbox::resolve(&tree.virtual_project_id, "escape/secret.txt").is_err());
    assert!(statuses(&tree).is_empty());
    std::fs::remove_dir_all(root.join("sections")).unwrap();
    std::os::unix::fs::symlink(outside.path(), root.join("sections")).unwrap();
    assert!(statuses(&tree).is_empty());
    let other = create("paper", "builtin:two", ChatTreeMode::Copy, None).unwrap();
    let other_root = PathBuf::from(&other.root);
    std::fs::remove_dir_all(&other_root).unwrap();
    std::os::unix::fs::symlink(outside.path(), &other_root).unwrap();
    assert!(crate::project_location::locate(&other.virtual_project_id).is_err());
    assert!(crate::paths::project_dir(&other.virtual_project_id).is_err());
}

#[test]
fn a_copy_leaves_out_build_output_but_keeps_ignored_inputs() {
    let library = TempLibrary::new();
    library.project(
        "paper",
        &[
            ("project.json", MANIFEST),
            ("paper.tex", "body\n"),
            ("paper.pdf", "%PDF"),
            ("paper.aux", "aux"),
            (".latexmkrc", "$pdf_mode = 1;\n"),
            (".gitignore", "data/\n"),
            ("data/big.csv", "1,2\n"),
            ("node_modules/x.js", "x"),
            (".oleafly/build/paper.pdf", "%PDF"),
            (".git/HEAD", "ref: refs/heads/main\n"),
            ("figures/plot.png", "\u{89}PNG"),
        ],
    );
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    for kept in [
        "paper.tex",
        ".latexmkrc",
        ".gitignore",
        "data/big.csv",
        "figures/plot.png",
        "project.json",
    ] {
        assert!(root.join(kept).is_file(), "{kept}");
    }
    for left_out in [
        "paper.pdf",
        "paper.aux",
        "node_modules",
        ".git",
        ".oleafly/build",
    ] {
        assert!(!root.join(left_out).exists(), "{left_out}");
    }
    assert!(statuses(&tree).is_empty());
}

#[test]
fn changes_list_each_file_with_its_line_counts() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::write(
        root.join("sections/intro.tex"),
        replace_line(&lines(10), 3, "changed"),
    )
    .unwrap();
    std::fs::write(root.join("sections/new.tex"), "a\nb\n").unwrap();
    std::fs::remove_file(root.join("paper.tex")).unwrap();
    std::fs::write(root.join("project.json"), "{}").unwrap();
    std::fs::write(root.join("paper.log"), "log").unwrap();
    std::fs::create_dir_all(root.join(".oleafly/build")).unwrap();
    std::fs::write(root.join(".oleafly/build/paper.pdf"), "%PDF").unwrap();
    let files = changes(&tree.id).unwrap().files;
    assert_eq!(
        files,
        vec![
            ChatTreeFileChange {
                path: "paper.tex".into(),
                status: ChatTreeFileStatus::Deleted,
                added: Some(0),
                removed: Some(4),
            },
            ChatTreeFileChange {
                path: "sections/intro.tex".into(),
                status: ChatTreeFileStatus::Modified,
                added: Some(1),
                removed: Some(1),
            },
            ChatTreeFileChange {
                path: "sections/new.tex".into(),
                status: ChatTreeFileStatus::Added,
                added: Some(2),
                removed: Some(0),
            },
        ]
    );
    let preview = file(&tree.id, "sections/intro.tex").unwrap();
    assert_eq!(preview.status, Some(ChatTreeFileStatus::Modified));
    assert_eq!(preview.base.as_deref(), Some(lines(10).as_str()));
    assert_eq!(preview.project.as_deref(), Some(lines(10).as_str()));
    assert!(preview.tree.unwrap().contains("changed"));
    let outside = file(&tree.id, "../project.json").unwrap();
    assert_eq!(
        (outside.status, outside.base, outside.tree, outside.project),
        (None, None, None, None)
    );
}

#[test]
fn apply_merges_clean_changes_and_reports_conflicts() {
    let library = TempLibrary::new();
    let base = library.project(
        "paper",
        &[
            ("project.json", MANIFEST),
            ("paper.tex", "body\n"),
            ("a.tex", &lines(10)),
            ("b.tex", &lines(10)),
            ("gone.tex", "old\n"),
            ("kept.tex", "kept\n"),
            ("figure.png", "\u{0}PNG one"),
        ],
    );
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::write(root.join("a.tex"), replace_line(&lines(10), 2, "tree two")).unwrap();
    std::fs::write(root.join("b.tex"), replace_line(&lines(10), 5, "tree five")).unwrap();
    std::fs::write(root.join("new.tex"), "new\n").unwrap();
    std::fs::remove_file(root.join("gone.tex")).unwrap();
    std::fs::remove_file(root.join("kept.tex")).unwrap();
    std::fs::write(root.join("figure.png"), "\u{0}PNG tree").unwrap();
    std::fs::write(
        base.join("a.tex"),
        replace_line(&lines(10), 9, "project nine"),
    )
    .unwrap();
    std::fs::write(
        base.join("b.tex"),
        replace_line(&lines(10), 5, "project five"),
    )
    .unwrap();
    std::fs::write(base.join("kept.tex"), "edited in the project\n").unwrap();
    std::fs::write(base.join("figure.png"), "\u{0}PNG project").unwrap();

    let result = apply(&tree.id, None).unwrap();
    assert_eq!(result.applied, vec!["a.tex", "gone.tex", "new.tex"]);
    let mut conflicts: Vec<(String, ChatTreeConflictReason)> = result
        .conflicts
        .iter()
        .map(|conflict| (conflict.path.clone(), conflict.reason))
        .collect();
    conflicts.sort_by(|left, right| left.0.cmp(&right.0));
    assert_eq!(
        conflicts,
        vec![
            ("b.tex".to_string(), ChatTreeConflictReason::BothChanged),
            ("figure.png".to_string(), ChatTreeConflictReason::Binary),
            (
                "kept.tex".to_string(),
                ChatTreeConflictReason::ChangedInProject
            ),
        ]
    );
    assert_eq!(result.commit, None);
    assert_eq!(
        read(&base.join("a.tex")),
        replace_line(&replace_line(&lines(10), 2, "tree two"), 9, "project nine")
    );
    assert_eq!(
        read(&base.join("b.tex")),
        replace_line(&lines(10), 5, "project five")
    );
    assert_eq!(read(&base.join("new.tex")), "new\n");
    assert!(!base.join("gone.tex").exists());
    assert_eq!(read(&base.join("kept.tex")), "edited in the project\n");
    assert_eq!(
        statuses(&tree),
        vec![
            ("b.tex".to_string(), ChatTreeFileStatus::Modified),
            ("figure.png".to_string(), ChatTreeFileStatus::Modified),
            ("kept.tex".to_string(), ChatTreeFileStatus::Deleted),
        ]
    );

    std::fs::write(
        root.join("a.tex"),
        replace_line(&replace_line(&lines(10), 2, "tree two"), 4, "tree four"),
    )
    .unwrap();
    let again = apply(&tree.id, Some(&["a.tex".to_string()])).unwrap();
    assert_eq!(again.applied, vec!["a.tex"]);
    assert!(again.conflicts.is_empty());
    assert_eq!(
        read(&base.join("a.tex")),
        replace_line(
            &replace_line(&replace_line(&lines(10), 2, "tree two"), 4, "tree four"),
            9,
            "project nine"
        )
    );
}

#[test]
fn a_binary_file_left_alone_in_the_project_is_replaced() {
    let library = TempLibrary::new();
    let base = library.project(
        "paper",
        &[("project.json", MANIFEST), ("figure.png", "\u{0}PNG one")],
    );
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    std::fs::write(Path::new(&tree.root).join("figure.png"), "\u{0}PNG two").unwrap();
    let result = apply(&tree.id, None).unwrap();
    assert_eq!(result.applied, vec!["figure.png"]);
    assert_eq!(read(&base.join("figure.png")), "\u{0}PNG two");
}

#[test]
fn adding_a_file_the_project_also_added_differently_is_a_conflict() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    std::fs::write(Path::new(&tree.root).join("notes.tex"), "tree\n").unwrap();
    std::fs::write(base.join("notes.tex"), "project\n").unwrap();
    let result = apply(&tree.id, None).unwrap();
    assert!(result.applied.is_empty());
    assert_eq!(
        result.conflicts[0].reason,
        ChatTreeConflictReason::AddedInBoth
    );
    std::fs::remove_file(base.join("sections/intro.tex")).unwrap();
    std::fs::write(
        Path::new(&tree.root).join("sections/intro.tex"),
        "rewritten\n",
    )
    .unwrap();
    let result = apply(&tree.id, Some(&["sections/intro.tex".to_string()])).unwrap();
    assert_eq!(
        result.conflicts[0].reason,
        ChatTreeConflictReason::DeletedInProject
    );
    assert!(!base.join("sections/intro.tex").exists());
}

#[test]
fn discarding_a_copy_removes_it_and_its_undo_data() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let begun = crate::agent_turns::begin(&tree.virtual_project_id, "Agent");
    assert!(begun.snapshot_id.is_some());
    let turns = crate::paths::oleafly_root()
        .unwrap()
        .join("agent-turns")
        .join(&tree.virtual_project_id);
    assert!(turns.is_dir());
    let folder = Path::new(&tree.root).parent().unwrap().to_path_buf();
    discard(&tree.id).unwrap();
    assert!(!folder.exists());
    assert!(!turns.exists());
    assert!(list("paper").unwrap().is_empty());
    assert!(matches!(
        crate::project_location::locate(&tree.virtual_project_id),
        Err(LocateError::NotFound(_))
    ));
    assert!(changes(&tree.id).unwrap_err().contains("chat_tree.missing"));
    discard(&tree.id).unwrap();
}

#[test]
fn trees_survive_a_restart() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let tree = create("paper", "acp:session", ChatTreeMode::Copy, None).unwrap();
    store::forget_cache();
    assert_eq!(list("paper").unwrap(), vec![tree.clone()]);
    store::forget_cache();
    assert_eq!(
        crate::project_location::locate(&tree.virtual_project_id)
            .unwrap()
            .root,
        PathBuf::from(&tree.root).canonicalize().unwrap()
    );
    assert_eq!(
        create("paper", "acp:session", ChatTreeMode::Copy, None).unwrap(),
        tree
    );
    assert!(create("paper", "acp:session", ChatTreeMode::Worktree, None).is_err());
}

#[test]
fn a_tree_can_move_to_the_conversation_it_started() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let tree = create("paper", "tab:1", ChatTreeMode::Copy, None).unwrap();
    let other = create("paper", "tab:2", ChatTreeMode::Copy, None).unwrap();
    let moved = set_conversation(&tree.id, "builtin:chat-1").unwrap();
    assert_eq!(moved.conversation_key, "builtin:chat-1");
    assert!(set_conversation(&other.id, "builtin:chat-1").is_err());
    assert!(set_conversation(&tree.id, "").is_err());
    assert!(set_conversation(&tree.id, "a\u{7}b").is_err());
    assert_eq!(
        list("paper")
            .unwrap()
            .into_iter()
            .map(|tree| tree.conversation_key)
            .collect::<BTreeSet<_>>(),
        BTreeSet::from(["builtin:chat-1".to_string(), "tab:2".to_string()])
    );
}

#[test]
fn a_project_without_git_cannot_have_a_worktree() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    if !crate::git::git_available() {
        return;
    }
    let error = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap_err();
    assert!(error.contains("chat_tree.no_git"), "{error}");
    assert!(list("paper").unwrap().is_empty());
    let trees = crate::paths::existing_chat_trees_root().unwrap();
    assert!(trees.is_none_or(|trees| std::fs::read_dir(trees).unwrap().next().is_none()));
    assert!(create("paper", "builtin:one", ChatTreeMode::Copy, None).is_ok());
}

#[test]
fn a_repository_without_commits_cannot_have_a_worktree() {
    let library = TempLibrary::new();
    let root = paper(&library, "paper");
    if !crate::git::git_available() {
        return;
    }
    crate::git::ensure_repository(&root).unwrap();
    let error = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap_err();
    assert!(error.contains("chat_tree.no_commits"), "{error}");
}

#[test]
fn a_worktree_lives_on_its_own_branch_until_discarded() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    let head = git(&base, &["rev-parse", "HEAD"]).trim().to_owned();
    let tree = create(
        "paper",
        "builtin:one",
        ChatTreeMode::Worktree,
        Some("Fix the intro!"),
    )
    .unwrap();
    let root = PathBuf::from(&tree.root);
    let branch = tree.branch.clone().unwrap();
    assert_eq!(branch, format!("oleafly/fix-the-intro-{}", &tree.id[..6]));
    assert_eq!(tree.base_ref.as_deref(), Some(head.as_str()));
    assert!(git(&base, &["branch", "--list", &branch]).contains(&branch));
    assert!(lists_worktree(&base, &root));
    assert_eq!(
        crate::project::read_meta(&tree.virtual_project_id)
            .unwrap()
            .main_doc,
        "paper.tex"
    );
    crate::paths::build_dir(&tree.virtual_project_id).unwrap();
    std::fs::write(root.join(".oleafly/build/paper.pdf"), "%PDF").unwrap();
    assert_eq!(git(&root, &["status", "--porcelain"]), "");

    std::fs::write(
        root.join("sections/intro.tex"),
        replace_line(&lines(10), 1, "tree"),
    )
    .unwrap();
    std::fs::write(root.join("sections/more.tex"), "more\n").unwrap();
    assert_eq!(
        statuses(&tree),
        vec![
            (
                "sections/intro.tex".to_string(),
                ChatTreeFileStatus::Modified
            ),
            ("sections/more.tex".to_string(), ChatTreeFileStatus::Added),
        ]
    );
    let result = apply(&tree.id, None).unwrap();
    assert_eq!(
        result.applied,
        vec!["sections/intro.tex", "sections/more.tex"]
    );
    let commit = result
        .commit
        .expect("the chat's work is committed on its branch");
    assert_eq!(git(&base, &["rev-parse", &branch]).trim(), commit);
    assert_eq!(git(&base, &["rev-parse", "HEAD"]).trim(), head);
    assert_eq!(
        read(&base.join("sections/intro.tex")),
        replace_line(&lines(10), 1, "tree")
    );
    assert!(statuses(&tree).is_empty());

    discard(&tree.id).unwrap();
    assert!(!root.exists());
    assert!(!git(&base, &["branch", "--list", &branch]).contains(&branch));
    assert_eq!(worktrees(&base), 1);
    assert!(list("paper").unwrap().is_empty());
}

fn uncommitted_project(library: &TempLibrary) -> Option<(PathBuf, String)> {
    let base = git_project(library, "paper")?;
    std::fs::write(base.join("old.tex"), "old\n").unwrap();
    git(&base, &["add", "old.tex"]);
    git(&base, &["commit", "--quiet", "-m", "old"]);
    let head = git(&base, &["rev-parse", "HEAD"]).trim().to_owned();
    std::fs::write(
        base.join("sections/intro.tex"),
        replace_line(&lines(10), 1, "uncommitted"),
    )
    .unwrap();
    std::fs::write(base.join("draft.tex"), "draft\n").unwrap();
    std::fs::remove_file(base.join("old.tex")).unwrap();
    std::fs::write(base.join(".env"), "KEY=1\n").unwrap();
    Some((base, head))
}

#[test]
fn a_worktree_starts_from_the_current_files_and_leaves_the_project_alone() {
    let library = TempLibrary::new();
    let Some((base, head)) = uncommitted_project(&library) else {
        return;
    };
    let status = git(&base, &["status", "--porcelain"]);
    let tree = create("paper", "builtin:one", ChatTreeMode::Worktree, Some("Now")).unwrap();
    let root = PathBuf::from(&tree.root);

    assert_eq!(
        read_lf(&root.join("sections/intro.tex")),
        replace_line(&lines(10), 1, "uncommitted")
    );
    assert_eq!(read_lf(&root.join("draft.tex")), "draft\n");
    assert!(!root.join("old.tex").exists());
    assert!(!root.join(".env").exists());
    assert!(statuses(&tree).is_empty());
    assert_eq!(git(&root, &["status", "--porcelain"]), "");

    let snapshot = tree.base_ref.clone().unwrap();
    assert_ne!(snapshot, head);
    assert_eq!(
        git(&base, &["rev-parse", &format!("{snapshot}^")]).trim(),
        head
    );
    assert_eq!(git(&base, &["rev-parse", "HEAD"]).trim(), head);
    assert_eq!(git(&base, &["status", "--porcelain"]), status);
    assert_eq!(git(&base, &["stash", "list"]), "");
    assert!(git(&base, &["ls-files", "--cached"]).contains("old.tex"));
}

#[test]
fn apply_merges_a_worktree_into_files_edited_since_it_started() {
    let library = TempLibrary::new();
    let Some((base, head)) = uncommitted_project(&library) else {
        return;
    };
    let tree = create(
        "paper",
        "builtin:one",
        ChatTreeMode::Worktree,
        Some("Merge"),
    )
    .unwrap();
    let root = PathBuf::from(&tree.root);
    let snapshot = tree.base_ref.clone().unwrap();
    std::fs::write(
        root.join("sections/intro.tex"),
        replace_line(&replace_line(&lines(10), 1, "uncommitted"), 5, "tree five"),
    )
    .unwrap();
    std::fs::write(root.join("draft.tex"), "draft\nmore\n").unwrap();
    std::fs::write(
        base.join("sections/intro.tex"),
        replace_line(
            &replace_line(&lines(10), 1, "uncommitted"),
            9,
            "project nine",
        ),
    )
    .unwrap();
    assert_eq!(
        statuses(&tree),
        vec![
            ("draft.tex".to_string(), ChatTreeFileStatus::Modified),
            (
                "sections/intro.tex".to_string(),
                ChatTreeFileStatus::Modified
            ),
        ]
    );

    let result = apply(&tree.id, None).unwrap();
    assert_eq!(result.applied, vec!["draft.tex", "sections/intro.tex"]);
    assert!(result.conflicts.is_empty());
    assert_eq!(
        read(&base.join("sections/intro.tex")),
        replace_line(
            &replace_line(&replace_line(&lines(10), 1, "uncommitted"), 5, "tree five"),
            9,
            "project nine"
        )
    );
    assert_eq!(read(&base.join("draft.tex")), "draft\nmore\n");
    assert!(!base.join("old.tex").exists());
    let commit = result
        .commit
        .expect("the chat's work is committed on its branch");
    assert_eq!(
        git(&base, &["rev-parse", &format!("{commit}^")]).trim(),
        snapshot
    );
    assert_eq!(git(&base, &["rev-parse", "HEAD"]).trim(), head);
    assert!(statuses(&tree).is_empty());
}

#[test]
fn a_cli_session_in_a_worktree_finds_its_tree_again() {
    let library = TempLibrary::new();
    let Some(_) = git_project(&library, "paper") else {
        return;
    };
    let tree = create("paper", "acp:one", ChatTreeMode::Worktree, None).unwrap();
    let canonical = PathBuf::from(&tree.root).canonicalize().unwrap();
    assert_eq!(
        workspace_of("paper", &canonical),
        Some(tree.virtual_project_id.clone())
    );
    assert_eq!(
        crate::paths::project_dir(&tree.virtual_project_id).unwrap(),
        canonical
    );
    assert_eq!(
        session_workspace("paper", &canonical.to_string_lossy()),
        tree.virtual_project_id
    );
    let checkout = crate::paths::project_dir("paper").unwrap();
    assert_eq!(
        session_workspace("paper", &checkout.to_string_lossy()),
        "paper"
    );
    assert!(tree.branch.unwrap().starts_with("oleafly/chat-"));
}

#[test]
fn discarding_a_worktree_whose_folder_is_gone_still_drops_its_branch() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    let tree = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap();
    let branch = tree.branch.clone().unwrap();
    std::fs::remove_dir_all(&tree.root).unwrap();
    discard(&tree.id).unwrap();
    assert!(!git(&base, &["branch", "--list", &branch]).contains(&branch));
    assert!(!git(&base, &["worktree", "list", "--porcelain"]).contains(&tree.id));
    assert!(list("paper").unwrap().is_empty());
}

#[test]
fn a_conflict_merged_by_hand_is_resolved_and_later_changes_still_merge() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    let intro = "sections/intro.tex";
    std::fs::write(root.join(intro), replace_line(&lines(10), 5, "tree five")).unwrap();
    std::fs::write(
        base.join(intro),
        replace_line(&lines(10), 5, "project five"),
    )
    .unwrap();
    let first = apply(&tree.id, None).unwrap();
    assert_eq!(
        first.conflicts[0].reason,
        ChatTreeConflictReason::BothChanged
    );
    let by_hand = replace_line(&lines(10), 5, "tree five and project five");
    std::fs::write(base.join(intro), &by_hand).unwrap();
    assert_eq!(
        apply(&tree.id, None).unwrap().conflicts[0].reason,
        ChatTreeConflictReason::BothChanged
    );

    resolve(&tree.id, intro).unwrap();
    assert!(statuses(&tree).is_empty());
    let settled = apply(&tree.id, None).unwrap();
    assert!(settled.applied.is_empty() && settled.conflicts.is_empty());
    assert_eq!(read(&base.join(intro)), by_hand);

    std::fs::write(
        root.join(intro),
        replace_line(&replace_line(&lines(10), 5, "tree five"), 1, "tree one"),
    )
    .unwrap();
    let later = apply(&tree.id, None).unwrap();
    assert_eq!(later.applied, vec![intro]);
    assert_eq!(
        read(&base.join(intro)),
        replace_line(&by_hand, 1, "tree one")
    );

    std::fs::remove_file(root.join("paper.tex")).unwrap();
    std::fs::write(base.join("paper.tex"), "kept by the author\n").unwrap();
    assert_eq!(
        apply(&tree.id, None).unwrap().conflicts[0].reason,
        ChatTreeConflictReason::ChangedInProject
    );
    resolve(&tree.id, "paper.tex").unwrap();
    assert!(statuses(&tree).is_empty());
    assert_eq!(read(&base.join("paper.tex")), "kept by the author\n");

    for bad in [
        "",
        "../paper.tex",
        "/etc/passwd",
        "./paper.tex",
        "sections/../paper.tex",
        "sections//intro.tex",
        "sections\\intro.tex",
    ] {
        assert!(resolve(&tree.id, bad).is_err(), "{bad}");
    }
    assert!(resolve("0123456789ab", intro)
        .unwrap_err()
        .contains("chat_tree.missing"));
}

#[test]
fn a_worktree_checked_out_with_crlf_applies_to_an_lf_project() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    std::fs::write(base.join("appendix.tex"), lines(4)).unwrap();
    git(&base, &["add", "appendix.tex"]);
    git(&base, &["commit", "--quiet", "-m", "Appendix"]);
    git(&base, &["config", "core.autocrlf", "true"]);
    let tree = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap();
    let root = PathBuf::from(&tree.root);
    let intro = "sections/intro.tex";
    assert_eq!(read(&root.join(intro)), crlf(&lines(10)));
    assert_eq!(read(&base.join(intro)), lines(10));
    assert!(statuses(&tree).is_empty());
    std::fs::write(
        root.join(intro),
        crlf(&replace_line(&lines(10), 2, "tree two")),
    )
    .unwrap();
    std::fs::write(
        base.join(intro),
        replace_line(&lines(10), 9, "project nine"),
    )
    .unwrap();
    std::fs::remove_file(root.join("appendix.tex")).unwrap();

    let result = apply(&tree.id, None).unwrap();
    assert!(result.conflicts.is_empty(), "{:?}", result.conflicts);
    assert_eq!(result.applied, vec!["appendix.tex", intro]);
    assert_eq!(
        read(&base.join(intro)),
        replace_line(&replace_line(&lines(10), 2, "tree two"), 9, "project nine")
    );
    assert!(!base.join("appendix.tex").exists());
    assert_eq!(read(&base.join("paper.tex")).matches('\r').count(), 0);
    assert!(statuses(&tree).is_empty());
}

#[test]
fn line_endings_that_differ_between_project_and_tree_follow_the_project() {
    let library = TempLibrary::new();
    let base = library.project(
        "paper",
        &[
            ("project.json", MANIFEST),
            ("paper.tex", "body\n"),
            ("windows.tex", &crlf(&lines(10))),
            ("unix.tex", &lines(10)),
            ("converted.tex", &lines(10)),
            ("dropped.tex", &lines(10)),
            ("same.tex", &lines(10)),
        ],
    );
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    let three = replace_line(&lines(10), 3, "tree three");
    std::fs::write(root.join("windows.tex"), &three).unwrap();
    std::fs::write(root.join("unix.tex"), crlf(&three)).unwrap();
    std::fs::write(
        base.join("converted.tex"),
        crlf(&replace_line(&lines(10), 9, "project nine")),
    )
    .unwrap();
    std::fs::write(
        root.join("converted.tex"),
        replace_line(&lines(10), 2, "tree two"),
    )
    .unwrap();
    std::fs::write(base.join("dropped.tex"), crlf(&lines(10))).unwrap();
    std::fs::remove_file(root.join("dropped.tex")).unwrap();
    std::fs::write(root.join("same.tex"), crlf(&lines(10))).unwrap();
    std::fs::write(root.join("new.tex"), "a\nb\n").unwrap();
    std::fs::write(base.join("new.tex"), "a\r\nb\r\n").unwrap();
    assert_eq!(
        statuses(&tree),
        vec![
            ("converted.tex".to_string(), ChatTreeFileStatus::Modified),
            ("dropped.tex".to_string(), ChatTreeFileStatus::Deleted),
            ("new.tex".to_string(), ChatTreeFileStatus::Added),
            ("unix.tex".to_string(), ChatTreeFileStatus::Modified),
            ("windows.tex".to_string(), ChatTreeFileStatus::Modified),
        ]
    );

    let result = apply(&tree.id, None).unwrap();
    assert!(result.conflicts.is_empty(), "{:?}", result.conflicts);
    assert_eq!(read(&base.join("windows.tex")), crlf(&three));
    assert_eq!(read(&base.join("unix.tex")), three);
    assert_eq!(
        read(&base.join("converted.tex")),
        crlf(&replace_line(
            &replace_line(&lines(10), 2, "tree two"),
            9,
            "project nine"
        ))
    );
    assert!(!base.join("dropped.tex").exists());
    assert_eq!(read(&base.join("new.tex")), "a\r\nb\r\n");
    assert_eq!(read(&base.join("same.tex")), lines(10));
    assert!(statuses(&tree).is_empty());
}

#[test]
fn a_file_preview_reads_that_file_without_listing_the_tree() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::write(
        root.join("sections/intro.tex"),
        replace_line(&lines(10), 3, "changed"),
    )
    .unwrap();
    std::fs::write(root.join("sections/new.tex"), "new\n").unwrap();
    std::fs::remove_file(root.join("paper.tex")).unwrap();
    let walks = WALKS.get();
    let status = |path: &str| file(&tree.id, path).unwrap().status;
    assert_eq!(
        status("sections/intro.tex"),
        Some(ChatTreeFileStatus::Modified)
    );
    assert_eq!(status("sections/new.tex"), Some(ChatTreeFileStatus::Added));
    assert_eq!(status("paper.tex"), Some(ChatTreeFileStatus::Deleted));
    assert_eq!(status("sections/missing.tex"), None);
    assert_eq!(WALKS.get(), walks);
}

#[test]
fn listing_again_compares_only_files_whose_stamps_changed() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::write(root.join("sections/new.tex"), "new\n").unwrap();
    age(root.parent().unwrap(), 3600);
    let start = COMPARED.get();
    let first = statuses(&tree);
    assert_eq!(
        first,
        vec![("sections/new.tex".to_string(), ChatTreeFileStatus::Added)]
    );
    let compared = COMPARED.get();
    assert!(compared > start);
    assert_eq!(statuses(&tree), first);
    assert_eq!(COMPARED.get(), compared);

    let intro = root.join("sections/intro.tex");
    std::fs::write(&intro, replace_line(&lines(10), 3, "LINE 3")).unwrap();
    age(&intro, 1800);
    let modified = vec![
        (
            "sections/intro.tex".to_string(),
            ChatTreeFileStatus::Modified,
        ),
        ("sections/new.tex".to_string(), ChatTreeFileStatus::Added),
    ];
    assert_eq!(statuses(&tree), modified);
    assert_eq!(COMPARED.get(), compared + 1);
    assert_eq!(statuses(&tree), modified);
    assert_eq!(COMPARED.get(), compared + 1);
}

#[test]
fn applying_one_tree_does_not_wait_for_another_tree_being_created() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    let first = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let intro = replace_line(&lines(10), 2, "first tree");
    std::fs::write(Path::new(&first.root).join("sections/intro.tex"), &intro).unwrap();
    let (reached_tx, reached_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let _armed = at(Moment::Creating, move || {
        let _ = reached_tx.send(());
        let _ = release_rx.recv();
    });
    let second = std::thread::spawn(|| create("paper", "builtin:two", ChatTreeMode::Copy, None));
    reached_rx
        .recv_timeout(WAIT)
        .expect("the second tree started");
    let id = first.id.clone();
    let (done_tx, done_rx) = mpsc::channel();
    std::thread::spawn(move || {
        let listed = changes(&id).map(|changes| changes.files.len());
        let shown = file(&id, "sections/intro.tex").map(|file| file.status);
        let _ = done_tx.send((listed, shown, apply(&id, None)));
    });
    let (listed, shown, applied) = done_rx
        .recv_timeout(WAIT)
        .expect("the first tree was listed and applied while the second was being created");
    assert_eq!(listed.unwrap(), 1);
    assert_eq!(shown.unwrap(), Some(ChatTreeFileStatus::Modified));
    assert_eq!(applied.unwrap().applied, vec!["sections/intro.tex"]);
    assert_eq!(read(&base.join("sections/intro.tex")), intro);
    assert!(!second.is_finished());
    release_tx.send(()).unwrap();
    let second = second.join().unwrap().unwrap();
    assert_eq!(
        read(&Path::new(&second.root).join("sections/intro.tex")),
        intro
    );
    assert_eq!(list("paper").unwrap().len(), 2);
}

#[test]
fn a_worktree_commit_runs_no_hooks_and_needs_no_signature() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    let hooks = tempfile::tempdir().unwrap();
    for hook in [
        "pre-commit",
        "prepare-commit-msg",
        "commit-msg",
        "post-commit",
    ] {
        let path = hooks.path().join(hook);
        std::fs::write(&path, "#!/bin/sh\necho ran > hook-ran\nexit 1\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    let missing_gpg = hooks.path().join("gpg-missing");
    for (key, value) in [
        ("core.hooksPath", hooks.path().to_str().unwrap()),
        ("commit.gpgsign", "true"),
        ("gpg.program", missing_gpg.to_str().unwrap()),
    ] {
        git(&base, &["config", key, value]);
    }
    let tree = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::write(
        root.join("sections/intro.tex"),
        replace_line(&lines(10), 1, "tree"),
    )
    .unwrap();

    let result = apply(&tree.id, None).unwrap();
    assert_eq!(result.applied, vec!["sections/intro.tex"]);
    let commit = result
        .commit
        .expect("the branch commit needs no hook and no signature");
    assert!(!root.join("hook-ran").exists());
    assert!(!base.join("hook-ran").exists());
    assert_eq!(
        git(&base, &["rev-parse", tree.branch.as_deref().unwrap()]).trim(),
        commit
    );
    assert!(!git(&base, &["cat-file", "commit", &commit]).contains("gpgsig"));
}

#[test]
fn the_base_keeps_the_bytes_that_were_applied() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let intro = Path::new(&tree.root).join("sections/intro.tex");
    let applied = replace_line(&lines(10), 2, "applied");
    let later = replace_line(&applied, 8, "written while applying");
    std::fs::write(&intro, &applied).unwrap();
    let during = intro.clone();
    let written_later = later.clone();
    let _armed = at(Moment::Written, move || {
        let _ = std::fs::write(&during, written_later);
    });

    let result = apply(&tree.id, None).unwrap();
    assert_eq!(result.applied, vec!["sections/intro.tex"]);
    assert_eq!(read(&base.join("sections/intro.tex")), applied);
    assert_eq!(read(&intro), later);
    assert_eq!(
        changes(&tree.id).unwrap().files,
        vec![ChatTreeFileChange {
            path: "sections/intro.tex".into(),
            status: ChatTreeFileStatus::Modified,
            added: Some(1),
            removed: Some(1),
        }]
    );
    assert_eq!(
        apply(&tree.id, None).unwrap().applied,
        vec!["sections/intro.tex"]
    );
    assert_eq!(read(&base.join("sections/intro.tex")), later);
}

#[test]
fn a_tree_past_the_copy_limits_still_lists_and_applies() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    FILE_LIMIT.set(Some(4));
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::create_dir_all(root.join("extra")).unwrap();
    for index in 0..6 {
        std::fs::write(
            root.join(format!("extra/{index}.tex")),
            format!("{index}\n"),
        )
        .unwrap();
    }
    assert_eq!(statuses(&tree).len(), 6);
    let result = apply(&tree.id, None).unwrap();
    assert_eq!(result.applied.len(), 6);
    assert!(result.conflicts.is_empty());
    assert_eq!(read(&base.join("extra/5.tex")), "5\n");
    assert!(statuses(&tree).is_empty());
    let error = create("paper", "builtin:two", ChatTreeMode::Copy, None).unwrap_err();
    assert!(error.contains("chat_tree.too_large"), "{error}");
    FILE_LIMIT.set(None);
}

#[test]
fn a_copy_without_git_keeps_figures_its_ignore_files_leave_out() {
    let library = TempLibrary::new();
    let base = library.project(
        "paper",
        &[
            ("project.json", MANIFEST),
            ("paper.tex", "\\includegraphics{figures/plot.pdf}\n"),
            (".gitignore", "*.pdf\n"),
            (".ignore", "*.eps\n"),
            ("figures/plot.pdf", "%PDF figure"),
            ("figures/old.eps", "%!PS"),
            ("paper.pdf", "%PDF output"),
        ],
    );
    assert!(!base.join(".git").exists());
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    assert_eq!(read(&root.join("figures/plot.pdf")), "%PDF figure");
    assert_eq!(read(&root.join("figures/old.eps")), "%!PS");
    assert!(!root.join("paper.pdf").exists());
    assert!(statuses(&tree).is_empty());
    std::fs::write(root.join("figures/plot.pdf"), "%PDF redrawn").unwrap();
    for (path, text) in [
        ("figures/extra.pdf", "%PDF new"),
        ("paper.pdf", "%PDF output"),
        ("sections/intro.tex", "Intro\n"),
        ("sections/intro.pdf", "%PDF of a section"),
        (".gitignore", "*.pdf\n*.bbl\nbuild/\n.cache/\n"),
        ("paper.bbl", "\\begin{thebibliography}"),
        ("build/extra.pdf", "%PDF build"),
        (".cache/extra.pdf", "%PDF cache"),
        ("node_modules/extra.pdf", "%PDF package"),
        (".oleafly/build/extra.pdf", "%PDF state"),
    ] {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    let added = |path: &str| (path.to_string(), ChatTreeFileStatus::Added);
    let modified = |path: &str| (path.to_string(), ChatTreeFileStatus::Modified);
    assert_eq!(
        statuses(&tree),
        vec![
            modified(".gitignore"),
            added("figures/extra.pdf"),
            modified("figures/plot.pdf"),
            added("sections/intro.tex"),
        ]
    );
}

#[test]
fn a_new_ignored_figure_reaches_the_project_and_stays_out_of_the_branch() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    std::fs::write(base.join(".gitignore"), "*.pdf\n").unwrap();
    let tree = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::create_dir_all(root.join("figures")).unwrap();
    std::fs::write(root.join("figures/plot.pdf"), "%PDF drawn").unwrap();
    std::fs::write(
        root.join("sections/intro.tex"),
        replace_line(&lines(10), 2, "see the plot"),
    )
    .unwrap();

    let result = apply(&tree.id, None).unwrap();
    assert_eq!(
        result.applied,
        vec!["figures/plot.pdf", "sections/intro.tex"]
    );
    assert_eq!(read(&base.join("figures/plot.pdf")), "%PDF drawn");
    let commit = result.commit.expect("the text change is committed");
    assert_eq!(
        git(&base, &["show", "--pretty=", "--name-only", &commit]).trim(),
        "sections/intro.tex"
    );

    std::fs::write(root.join("figures/plot.pdf"), "%PDF redrawn").unwrap();
    std::fs::write(
        root.join("sections/intro.tex"),
        replace_line(&lines(10), 2, "see the new plot"),
    )
    .unwrap();
    let again = apply(&tree.id, None).unwrap();
    assert_eq!(read(&base.join("figures/plot.pdf")), "%PDF redrawn");
    assert_ne!(again.commit, Some(commit));
}

#[test]
fn a_flood_of_ignored_files_is_capped_without_hiding_a_figure() {
    let library = TempLibrary::new();
    library.project(
        "paper",
        &[
            ("project.json", MANIFEST),
            ("paper.tex", "body\n"),
            (".gitignore", "data/\n*.pdf\n"),
        ],
    );
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let root = PathBuf::from(&tree.root);
    std::fs::create_dir_all(root.join("data")).unwrap();
    std::fs::create_dir_all(root.join("figures")).unwrap();
    for index in 0..700 {
        std::fs::write(root.join(format!("data/{index}.csv")), "1\n").unwrap();
    }
    std::fs::write(root.join("figures/plot.pdf"), "%PDF drawn").unwrap();
    let listed = statuses(&tree);
    assert_eq!(listed.len(), 500);
    assert!(listed.contains(&("figures/plot.pdf".to_string(), ChatTreeFileStatus::Added)));
}

#[test]
fn a_workspace_that_could_not_be_checked_out_leaves_no_branch() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    std::fs::write(base.join(".gitattributes"), "*.tex filter=broken\n").unwrap();
    for (key, value) in [
        ("filter.broken.clean", "cat"),
        ("filter.broken.smudge", "false"),
        ("filter.broken.required", "true"),
    ] {
        git(&base, &["config", key, value]);
    }

    assert!(create("paper", "builtin:one", ChatTreeMode::Worktree, None).is_err());

    assert_eq!(git(&base, &["branch", "--list", "oleafly/*"]).trim(), "");
    assert_eq!(worktrees(&base), 1);
    assert!(list("paper").unwrap().is_empty());
}

#[test]
fn deleting_a_library_project_discards_its_trees_and_their_branches() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    let worktree = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap();
    let copy = create("paper", "builtin:two", ChatTreeMode::Copy, None).unwrap();
    let branch = worktree.branch.clone().unwrap();
    assert_eq!(worktrees(&base), 2);

    let state = crate::state::AppState::default();
    tauri::async_runtime::block_on(crate::project::recycle_project_synchronized(
        &state,
        "paper".into(),
    ))
    .unwrap();

    assert!(!base.exists());
    assert!(list("paper").unwrap().is_empty());
    assert!(!Path::new(&worktree.root).exists());
    assert!(!Path::new(&copy.root).exists());
    let entry = std::fs::read_dir(crate::paths::recycle_bin_root().unwrap())
        .unwrap()
        .flatten()
        .find(|entry| entry.path().join("project").join(".git").exists())
        .expect("the deleted project is in the Recycle Bin");
    let recycled = entry.path().join("project");
    assert!(!git(&recycled, &["branch", "--list", &branch]).contains(&branch));
    assert_eq!(worktrees(&recycled), 1);
}

#[test]
fn a_project_that_could_not_be_deleted_keeps_its_workspaces() {
    let library = TempLibrary::new();
    let base = paper(&library, "paper");
    let tree = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let bin = crate::paths::oleafly_root().unwrap().join("recycle-bin");
    std::fs::write(&bin, "in the way").unwrap();

    let state = crate::state::AppState::default();
    let recycle = || {
        tauri::async_runtime::block_on(crate::project::recycle_project_synchronized(
            &state,
            "paper".into(),
        ))
    };
    assert!(recycle().is_err());
    assert!(base.is_dir());
    assert_eq!(list("paper").unwrap(), vec![tree.clone()]);
    assert!(Path::new(&tree.root).is_dir());

    std::fs::remove_file(&bin).unwrap();
    recycle().unwrap();
    assert!(!Path::new(&tree.root).exists());
}

#[test]
fn removing_a_linked_folder_discards_its_trees_unless_it_is_only_offline() {
    if !crate::git::git_available() {
        return;
    }
    let fixture = crate::trust::testing::LinkedFixture::new();
    let (project_id, folder) = fixture.link("thesis");
    std::fs::write(folder.join("main.tex"), "\\documentclass{article}\n").unwrap();
    crate::git::ensure_repository(&folder).unwrap();
    crate::git::commit_baseline(&folder).unwrap();
    fixture.trust(&project_id, crate::trust::TrustScope::Folder);
    let tree = create(&project_id, "builtin:one", ChatTreeMode::Worktree, None).unwrap();
    let branch = tree.branch.clone().unwrap();
    assert_eq!(worktrees(&folder), 2);

    let aside = folder.with_file_name("thesis-offline");
    std::fs::rename(&folder, &aside).unwrap();
    cleanup_at_startup();
    std::fs::rename(&aside, &folder).unwrap();
    assert_eq!(list(&project_id).unwrap(), vec![tree.clone()]);

    let marker = crate::project_location::locate(&project_id)
        .unwrap()
        .restore_marker();
    std::fs::create_dir_all(marker.parent().unwrap()).unwrap();
    std::fs::write(&marker, "").unwrap();
    assert!(crate::linked_removal::remove_folder_project(&project_id, 1_000).is_err());
    std::fs::remove_file(&marker).unwrap();
    assert_eq!(list(&project_id).unwrap(), vec![tree.clone()]);
    assert!(Path::new(&tree.root).is_dir());

    crate::linked_removal::remove_folder_project(&project_id, 1_000).unwrap();
    assert!(list(&project_id).unwrap().is_empty());
    assert!(!Path::new(&tree.root).exists());
    assert!(!git(&folder, &["branch", "--list", &branch]).contains(&branch));
    assert_eq!(worktrees(&folder), 1);
}

#[test]
fn only_a_folder_without_a_record_counts_as_an_orphan() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let newer = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let damaged = create("paper", "builtin:two", ChatTreeMode::Copy, None).unwrap();
    let (empty, trees) = store::reserve().unwrap();
    std::fs::write(trees.join(&newer.id).join("tree.json"), r#"{"version":2}"#).unwrap();
    let record = trees.join(&damaged.id).join("tree.json");
    std::fs::remove_file(&record).unwrap();
    std::fs::create_dir(&record).unwrap();

    assert_eq!(store::orphans(0).unwrap(), vec![empty]);
}

#[test]
fn clearing_a_worktree_without_a_record_drops_its_branch() {
    let library = TempLibrary::new();
    let Some(base) = git_project(&library, "paper") else {
        return;
    };
    let tree = create("paper", "builtin:one", ChatTreeMode::Worktree, None).unwrap();
    let branch = tree.branch.unwrap();
    let dir = Path::new(&tree.root).parent().unwrap();
    std::fs::remove_file(dir.join("tree.json")).unwrap();
    let (empty, trees) = store::reserve().unwrap();

    remove_orphans(0).unwrap();

    assert!(!dir.exists() && !trees.join(empty).exists());
    assert!(!git(&base, &["branch", "--list", &branch]).contains(&branch));
    assert_eq!(worktrees(&base), 1);
}

#[test]
fn startup_cleanup_discards_trees_whose_project_is_gone() {
    let library = TempLibrary::new();
    paper(&library, "paper");
    let gone = paper(&library, "gone");
    let kept = create("paper", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    let orphaned = create("gone", "builtin:one", ChatTreeMode::Copy, None).unwrap();
    std::fs::remove_dir_all(&gone).unwrap();

    cleanup_at_startup();

    assert_eq!(list("paper").unwrap(), vec![kept.clone()]);
    assert!(list("gone").unwrap().is_empty());
    assert!(!Path::new(&orphaned.root).exists());
    assert!(Path::new(&kept.root).is_dir());
}
