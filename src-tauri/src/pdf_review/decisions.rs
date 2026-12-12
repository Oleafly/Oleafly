use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};

static STORE_LOCK: Mutex<()> = Mutex::new(());

const DECISIONS: &str = "decisions.json";
const VERSION: u32 = 1;
const MAX_ID_LEN: usize = 1024;
const WHOLE_FILE: &str = "file:";
const MAX_CHANGES: usize = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewDecision {
    #[serde(alias = "keep")]
    Accept,
    #[serde(alias = "undo")]
    Revert,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionEntry {
    pub decision: ReviewDecision,
    pub at: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDecisions {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub decisions: BTreeMap<String, DecisionEntry>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionChange {
    pub id: String,
    pub decision: Option<ReviewDecision>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && match id.strip_prefix(WHOLE_FILE) {
            Some(path) => !path.chars().any(char::is_control),
            None => id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b':' | b'-' | b'_')),
        }
}

pub(super) fn load(review: &Path) -> Result<ReviewDecisions, String> {
    match std::fs::read(review.join(DECISIONS)) {
        Ok(bytes) => {
            let mut loaded: ReviewDecisions = serde_json::from_slice(&bytes)
                .map_err(|error| format!("the review decisions couldn't be read: {error}"))?;
            loaded.decisions.retain(|id, _| valid_id(id));
            loaded.version = VERSION;
            Ok(loaded)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(ReviewDecisions {
            version: VERSION,
            decisions: BTreeMap::new(),
        }),
        Err(error) => Err(format!("the review decisions couldn't be read: {error}")),
    }
}

pub(super) fn apply(review: &Path, changes: &[DecisionChange]) -> Result<ReviewDecisions, String> {
    if changes.len() > MAX_CHANGES {
        return Err("too many review decisions at once".into());
    }
    if let Some(bad) = changes.iter().find(|change| !valid_id(&change.id)) {
        return Err(format!("invalid change id {:?}", bad.id));
    }
    let _store = STORE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    let mut current = load(review)?;
    let at = super::now_ns().max(0).unsigned_abs() / 1_000_000;
    for change in changes {
        match change.decision {
            Some(decision) => {
                current
                    .decisions
                    .insert(change.id.clone(), DecisionEntry { decision, at });
            }
            None => {
                current.decisions.remove(&change.id);
            }
        }
    }
    if current.decisions.len() > MAX_CHANGES {
        return Err("too many review decisions".into());
    }
    std::fs::create_dir_all(review).map_err(|error| error.to_string())?;
    let bytes = serde_json::to_vec(&current).map_err(|error| error.to_string())?;
    crate::sandbox::atomic_write(&review.join(DECISIONS), &bytes)?;
    Ok(current)
}
