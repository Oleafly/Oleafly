use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use crate::app_error::AppError;

const MAX_SLUG: usize = 32;

pub(super) fn head_commit(project_id: &str, project_root: &Path) -> Result<String, String> {
    crate::trust::require_git(project_id, project_root).map_err(String::from)?;
    if !crate::git::git_available() {
        return Err(AppError::new("git.not_installed").into());
    }
    if std::fs::symlink_metadata(project_root.join(".git")).is_err() {
        return Err(AppError::new("chat_tree.no_git").into());
    }
    let root = project_root.to_path_buf();
    let bare = crate::git::run_git_read_only(&root, &["rev-parse", "--is-bare-repository"])?;
    if !bare.status.success() {
        return Err(AppError::new("chat_tree.no_git").into());
    }
    if String::from_utf8_lossy(&bare.stdout).trim() == "true" {
        return Err(AppError::new("chat_tree.bare_repository").into());
    }
    let top = crate::git::run_git_read_only(&root, &["rev-parse", "--show-toplevel"])?;
    let top = String::from_utf8_lossy(&top.stdout).trim().to_owned();
    let same_root = !top.is_empty()
        && PathBuf::from(&top).canonicalize().ok() == project_root.canonicalize().ok();
    if !same_root {
        return Err(AppError::new("chat_tree.no_git").into());
    }
    let head = crate::git::run_git_read_only(
        &root,
        &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
    )?;
    let oid = String::from_utf8_lossy(&head.stdout).trim().to_owned();
    if !head.status.success() || crate::git::validate_git_oid(&oid).is_err() {
        return Err(AppError::new("chat_tree.no_commits").into());
    }
    Ok(oid)
}

pub(super) fn branch_name(title: Option<&str>, tree: &str) -> String {
    let mut slug = String::new();
    for character in title.unwrap_or_default().chars() {
        if character.is_ascii_alphanumeric() {
            slug.push(character.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
        if slug.len() >= MAX_SLUG {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    let slug = if slug.is_empty() { "chat" } else { slug };
    format!("oleafly/{slug}-{}", &tree[..6])
}

fn git_path(path: &Path) -> String {
    crate::project_availability::without_verbatim_prefix(path)
        .to_string_lossy()
        .into_owned()
}

fn without_hooks() -> String {
    format!("core.hooksPath={}", crate::git::null_device())
}

pub(super) fn add(
    project_root: &Path,
    checkout: &Path,
    branch: &str,
    commit: &str,
) -> Result<(), String> {
    crate::git::exclude_state_folder(project_root)?;
    let root = project_root.to_path_buf();
    let hooks = without_hooks();
    let checkout = git_path(checkout);
    let output = crate::git::run_git(
        &root,
        &[
            "-c",
            &hooks,
            "-c",
            "core.longpaths=true",
            "worktree",
            "add",
            "--quiet",
            "-b",
            branch,
            &checkout,
            commit,
        ],
    )?;
    crate::git::ok_or_err(output)
}

pub(super) fn remove(project_root: &Path, checkout: &Path) {
    let root = project_root.to_path_buf();
    let checkout = git_path(checkout);
    let _ = crate::git::run_git(
        &root,
        &[
            "-c",
            "core.longpaths=true",
            "worktree",
            "remove",
            "--force",
            &checkout,
        ],
    );
}

pub(super) fn forget(project_root: &Path, branch: Option<&str>) {
    let root = project_root.to_path_buf();
    let _ = crate::git::run_git(&root, &["worktree", "prune"]);
    if let Some(branch) = branch {
        let _ = crate::git::run_git(&root, &["branch", "-D", branch]);
    }
}

pub(super) fn committable(checkout: &Path, paths: &[String]) -> Vec<String> {
    let mut args = vec![
        "--literal-pathspecs",
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    let listing = crate::git::run_git_read_only(&checkout.to_path_buf(), &args)
        .ok()
        .filter(|output| output.status.success());
    let Some(listing) = listing else {
        return paths.to_vec();
    };
    let listing = String::from_utf8_lossy(&listing.stdout);
    let seen: BTreeSet<&str> = listing.split('\0').collect();
    paths
        .iter()
        .filter(|path| seen.contains(path.as_str()))
        .cloned()
        .collect()
}

pub(super) fn head(checkout: &Path) -> Option<String> {
    let output =
        crate::git::run_git_read_only(&checkout.to_path_buf(), &["rev-parse", "HEAD"]).ok()?;
    let oid = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    (output.status.success() && crate::git::validate_git_oid(&oid).is_ok()).then_some(oid)
}
