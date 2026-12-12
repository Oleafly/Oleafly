use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::SystemTime;

use super::files::{self, Stamp};
use super::{merge, ChatTreeFileChange, ChatTreeFileStatus, MAX_MERGE_BYTES};

type Change = (ChatTreeFileStatus, Option<u32>, Option<u32>);

#[derive(Clone, Copy)]
struct Known {
    base: Option<Stamp>,
    tree: Option<Stamp>,
    change: Option<Change>,
}

type Cache = HashMap<String, HashMap<String, Known>>;

fn cache() -> MutexGuard<'static, Cache> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    CACHE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

pub(super) fn forget(tree: &str) {
    cache().remove(tree);
}

pub(super) struct Comparisons {
    tree: String,
    earlier: HashMap<String, Known>,
    kept: HashMap<String, Known>,
    now: SystemTime,
}

impl Comparisons {
    pub(super) fn begin(tree: &str) -> Self {
        Self {
            tree: tree.to_owned(),
            earlier: cache().remove(tree).unwrap_or_default(),
            kept: HashMap::new(),
            now: SystemTime::now(),
        }
    }

    pub(super) fn change(
        &mut self,
        path: &str,
        base: Option<(&Path, Stamp)>,
        tree: Option<(&Path, Stamp)>,
    ) -> Result<Option<ChatTreeFileChange>, String> {
        let stamps = (base.map(|side| side.1), tree.map(|side| side.1));
        let known = match self.earlier.remove(path) {
            Some(known) if (known.base, known.tree) == stamps => known,
            _ => {
                #[cfg(test)]
                super::tests::COMPARED.set(super::tests::COMPARED.get() + 1);
                let change = compare(base.map(|side| side.0), tree.map(|side| side.0))?;
                let settled = [stamps.0, stamps.1]
                    .iter()
                    .flatten()
                    .all(|stamp| stamp.settled(self.now));
                if !settled {
                    return Ok(shown(path, change));
                }
                Known {
                    base: stamps.0,
                    tree: stamps.1,
                    change,
                }
            }
        };
        self.kept.insert(path.to_owned(), known);
        Ok(shown(path, known.change))
    }
}

impl Drop for Comparisons {
    fn drop(&mut self) {
        let kept = std::mem::take(&mut self.kept);
        cache().insert(std::mem::take(&mut self.tree), kept);
    }
}

fn shown(path: &str, change: Option<Change>) -> Option<ChatTreeFileChange> {
    change.map(|(status, added, removed)| ChatTreeFileChange {
        path: path.to_owned(),
        status,
        added,
        removed,
    })
}

pub(super) fn equivalent(left: &Path, right: &Path) -> Result<bool, String> {
    if files::same_contents(left, right)? {
        return Ok(true);
    }
    Ok(
        match (
            files::read_limited(left, MAX_MERGE_BYTES)?,
            files::read_limited(right, MAX_MERGE_BYTES)?,
        ) {
            (Some(left), Some(right)) => merge::same_text(&left, &right),
            _ => false,
        },
    )
}

pub(super) fn status(
    base: Option<&Path>,
    tree: Option<&Path>,
) -> Result<Option<ChatTreeFileStatus>, String> {
    Ok(match (base, tree) {
        (None, None) => None,
        (Some(_), None) => Some(ChatTreeFileStatus::Deleted),
        (None, Some(_)) => Some(ChatTreeFileStatus::Added),
        (Some(base), Some(tree)) => {
            (!equivalent(base, tree)?).then_some(ChatTreeFileStatus::Modified)
        }
    })
}

fn compare(base: Option<&Path>, tree: Option<&Path>) -> Result<Option<Change>, String> {
    let counted = crate::agent_turns::lines::MAX_COUNTED_BYTES;
    let (status, before, after) = match (base, tree) {
        (None, None) => return Ok(None),
        (Some(base), Some(tree)) => {
            if files::same_contents(base, tree)? {
                return Ok(None);
            }
            let before = files::read_limited(base, MAX_MERGE_BYTES)?;
            let after = files::read_limited(tree, MAX_MERGE_BYTES)?;
            if let (Some(before), Some(after)) = (&before, &after) {
                if merge::same_text(before, after) {
                    return Ok(None);
                }
            }
            (ChatTreeFileStatus::Modified, before, after)
        }
        (Some(base), None) => (
            ChatTreeFileStatus::Deleted,
            files::read_limited(base, counted)?,
            Some(Vec::new()),
        ),
        (None, Some(tree)) => (
            ChatTreeFileStatus::Added,
            Some(Vec::new()),
            files::read_limited(tree, counted)?,
        ),
    };
    let within = |bytes: &[u8]| u64::try_from(bytes.len()).is_ok_and(|len| len <= counted);
    let (added, removed) = match (before, after) {
        (Some(before), Some(after)) if within(&before) && within(&after) => {
            crate::agent_turns::lines::line_counts(&before, &after)
                .map_or((None, None), |(added, removed)| {
                    (Some(added), Some(removed))
                })
        }
        _ => (None, None),
    };
    Ok(Some((status, added, removed)))
}
