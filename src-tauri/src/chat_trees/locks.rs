use std::collections::BTreeSet;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

static HELD: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
static FREED: Condvar = Condvar::new();
static CREATING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

fn held() -> MutexGuard<'static, BTreeSet<String>> {
    HELD.lock().unwrap_or_else(PoisonError::into_inner)
}

fn creating() -> MutexGuard<'static, BTreeSet<String>> {
    CREATING.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(super) struct Held(String);

impl Drop for Held {
    fn drop(&mut self) {
        held().remove(&self.0);
        FREED.notify_all();
    }
}

fn hold(key: String) -> Held {
    let mut keys = held();
    while keys.contains(&key) {
        keys = FREED.wait(keys).unwrap_or_else(PoisonError::into_inner);
    }
    keys.insert(key.clone());
    Held(key)
}

pub(super) fn tree(tree: &str) -> Held {
    hold(format!("tree:{tree}"))
}

pub(super) fn project(project_id: &str) -> Held {
    hold(format!("project:{project_id}"))
}

pub(super) struct Creating(String);

impl Creating {
    pub(super) fn new(tree: &str) -> Self {
        creating().insert(tree.to_owned());
        Self(tree.to_owned())
    }
}

impl Drop for Creating {
    fn drop(&mut self) {
        creating().remove(&self.0);
    }
}

pub(super) fn is_creating(tree: &str) -> bool {
    creating().contains(tree)
}
