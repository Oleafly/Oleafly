use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use super::isolation::normalized_relative;
use super::model::TaskFileChangeKind;
use super::ResearchTaskState;
use crate::pdf_review::Override;

const MAX_REVIEW_FILE_BYTES: u64 = 64 * 1024 * 1024;

fn valid_task_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

pub(crate) fn review_dir(task_id: &str, generation: u64) -> Result<PathBuf, String> {
    if !valid_task_id(task_id) {
        return Err("This task can't be reviewed.".into());
    }
    Ok(crate::paths::oleafly_root()?
        .join("research-tasks")
        .join("review")
        .join(task_id)
        .join(generation.to_string()))
}

pub(crate) fn remove_reviews(task_id: &str) {
    if let Ok(dir) = review_dir(task_id, 0) {
        if let Some(parent) = dir.parent() {
            crate::pdf_review::remove_review(parent);
        }
    }
}

pub(crate) fn proposal_overrides(
    tasks: &ResearchTaskState,
    project_id: &str,
    task_id: &str,
    generation: u64,
) -> Result<BTreeMap<String, Override>, String> {
    let task = tasks.store()?.require(task_id)?;
    if task.project_id != project_id || task.execution_generation != generation {
        return Err("This task changed after the review started. Open the review again.".into());
    }
    let isolation = task
        .isolation
        .as_ref()
        .ok_or("This task has no saved workspace to review.")?;
    let result = task
        .result
        .as_ref()
        .ok_or("This task has no saved result to review.")?;
    let execution = Path::new(&isolation.execution_root);
    let mut overrides = BTreeMap::new();
    for change in &result.changed_files {
        let relative = normalized_relative(&change.path)?;
        let value = match change.kind {
            TaskFileChangeKind::Deleted => Override::Remove,
            TaskFileChangeKind::Added | TaskFileChangeKind::Modified => {
                let expected = change
                    .after_sha256
                    .as_deref()
                    .ok_or("A task result has no saved output.")?;
                Override::Bytes(super::preview::read_verified(
                    execution,
                    &relative,
                    expected,
                    MAX_REVIEW_FILE_BYTES,
                )?)
            }
        };
        overrides.insert(change.path.clone(), value);
    }
    Ok(overrides)
}
