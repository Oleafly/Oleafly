use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use oleafly_live::live::AssistantWrite;

use crate::collab::disk::{safe_target, sha256_hex};

const REMEMBERED: usize = 4_096;
const SETTLE: Duration = Duration::from_secs(5);

type Writes = HashMap<String, ProjectWrites>;

#[derive(Default)]
struct ProjectWrites {
    working: usize,
    app_working: usize,
    by_app: HashMap<String, String>,
    by_assistant: VecDeque<(String, String, AssistantWrite)>,
    synced: HashMap<String, String>,
}

impl ProjectWrites {
    fn synced(&mut self, path: &str, hash: &str) {
        let before = self.synced.insert(path.to_owned(), hash.to_owned());
        if let Some(before) = before.filter(|before| before != hash) {
            self.by_assistant
                .retain(|(known, content, _)| known != path || *content != before);
        }
    }

    fn recorded(&mut self, path: &str, hash: &str) -> Option<AssistantWrite> {
        let of_path = |known: &str| known == path;
        let found = self
            .by_assistant
            .iter()
            .position(|(known, content, _)| of_path(known) && content == hash)?;
        let mut index = 0;
        self.by_assistant.retain(|(known, _, _)| {
            index += 1;
            index > found || !of_path(known)
        });
        let kept = self
            .by_assistant
            .iter()
            .find(|(known, _, _)| of_path(known));
        kept.map(|(_, _, write)| *write)
    }

    fn wrote_by_app(&self, path: &str, hash: &str) -> bool {
        self.by_app.get(path).is_some_and(|known| known == hash)
    }
}

fn drop_settled(writes: &mut Writes, project_id: &str) {
    let settled = writes
        .get(project_id)
        .is_some_and(|project| project.working == 0 && project.by_assistant.is_empty());
    if settled {
        writes.remove(project_id);
    }
}

static WRITES: LazyLock<Mutex<Writes>> = LazyLock::new(Mutex::default);

fn writes() -> MutexGuard<'static, Writes> {
    WRITES.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) struct Working(String);

pub(crate) fn working(project_id: &str) -> Working {
    writes().entry(project_id.to_owned()).or_default().working += 1;
    Working(project_id.to_owned())
}

impl Working {
    pub(crate) fn settle(self) {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(SETTLE).await;
            drop(self);
        });
    }
}

impl Drop for Working {
    fn drop(&mut self) {
        let mut writes = writes();
        let Some(project) = writes.get_mut(&self.0) else {
            return;
        };
        project.working = project.working.saturating_sub(1);
        if project.working > 0 {
            return;
        }
        project.by_app = HashMap::new();
        drop_settled(&mut writes, &self.0);
    }
}

pub(crate) fn app_wrote(project_id: &str, path: &str, bytes: &[u8]) {
    if let Some(project) = writes()
        .get_mut(project_id)
        .filter(|project| project.working > 0)
    {
        let path = crate::agent_turns::normalize_relative(path);
        project.by_app.insert(path, sha256_hex(bytes));
    }
}

fn shared_hashes(project_id: &str, root: &Path) -> HashMap<String, String> {
    let working = writes()
        .get(project_id)
        .is_some_and(|project| project.working > 0);
    if !working {
        return HashMap::new();
    }
    crate::collab::live::shared_files(project_id)
        .into_iter()
        .filter_map(|path| {
            let bytes = std::fs::read(safe_target(root, &path)?).ok()?;
            Some((path, sha256_hex(&bytes)))
        })
        .collect()
}

pub(crate) fn by_the_app<T>(project_id: &str, root: &Path, change: impl FnOnce() -> T) -> T {
    let set_app_working = |step: fn(usize) -> usize| {
        if let Some(project) = writes().get_mut(project_id) {
            project.app_working = step(project.app_working);
        }
    };
    let before = shared_hashes(project_id, root);
    set_app_working(|count| count + 1);
    let done = change();
    let mut after = shared_hashes(project_id, root);
    after.retain(|path, hash| before.get(path) != Some(hash));
    if let Some(project) = writes().get_mut(project_id) {
        project.by_app.extend(after);
    }
    set_app_working(|count| count.saturating_sub(1));
    done
}

pub(crate) fn assistant_wrote(project_id: &str, path: &str, hash: &str, write: AssistantWrite) {
    let mut writes = writes();
    let project = writes.entry(project_id.to_owned()).or_default();
    project
        .by_assistant
        .retain(|(known, content, _)| known != path || content != hash);
    project
        .by_assistant
        .push_back((path.to_owned(), hash.to_owned(), write));
    if project.by_assistant.len() > REMEMBERED {
        project.by_assistant.pop_front();
    }
}

pub(crate) fn turn_changed(project_id: &str, path: &str, hash: &str) {
    let by_app = writes()
        .get(project_id)
        .is_some_and(|project| project.wrote_by_app(path, hash));
    if !by_app {
        assistant_wrote(project_id, path, hash, AssistantWrite::Change);
    }
}

pub(crate) fn synced(project_id: &str, path: &str, hash: &str) {
    let mut writes = writes();
    if let Some(project) = writes.get_mut(project_id) {
        project.synced(path, hash);
        drop_settled(&mut writes, project_id);
    }
}

pub(crate) fn by_assistant(project_id: &str, path: &str, hash: &str) -> Option<AssistantWrite> {
    let mut writes = writes();
    let project = writes.get_mut(project_id)?;
    project.synced(path, hash);
    let write = project.recorded(path, hash).or_else(|| {
        let agents = project.working > 0 && project.app_working == 0;
        (agents && !project.wrote_by_app(path, hash)).then_some(AssistantWrite::Change)
    });
    drop_settled(&mut writes, project_id);
    write
}

pub(crate) fn forget(project_id: &str) {
    let mut writes = writes();
    if let Some(project) = writes.get_mut(project_id) {
        project.by_assistant.clear();
        drop_settled(&mut writes, project_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_changed_while_an_agent_works_is_the_agents_unless_the_app_wrote_it() {
        let project = "agent-writes-during";
        let saved = sha256_hex(b"saved by the app");
        assert_eq!(by_assistant(project, "main.tex", "h1"), None);
        app_wrote(project, "main.tex", b"saved by the app");
        let turn = working(project);
        assert_eq!(
            by_assistant(project, "main.tex", "h1"),
            Some(AssistantWrite::Change)
        );
        assert_eq!(
            by_assistant(project, "main.tex", &saved),
            Some(AssistantWrite::Change)
        );
        app_wrote(project, "main.tex", b"saved by the app");
        assert_eq!(by_assistant(project, "main.tex", &saved), None);
        turn_changed(project, "main.tex", &saved);
        assert_eq!(by_assistant(project, "main.tex", &saved), None);
        let second = working(project);
        drop(turn);
        assert_eq!(
            by_assistant(project, "main.tex", "h1"),
            Some(AssistantWrite::Change)
        );
        drop(second);
        assert_eq!(by_assistant(project, "main.tex", "h1"), None);
    }

    #[test]
    fn text_the_person_puts_back_later_is_not_the_agents() {
        let project = "agent-writes-stale";
        let change = Some(AssistantWrite::Change);
        let turn = working(project);
        assert_eq!(by_assistant(project, "main.tex", "agent"), change);
        turn_changed(project, "main.tex", "agent");
        turn_changed(project, "typed.tex", "agent");
        turn_changed(project, "twice.tex", "first");
        turn_changed(project, "twice.tex", "second");
        drop(turn);
        assert_eq!(by_assistant(project, "main.tex", "agent"), change);
        assert_eq!(by_assistant(project, "main.tex", "person"), None);
        assert_eq!(by_assistant(project, "main.tex", "agent"), None);
        assert_eq!(by_assistant(project, "typed.tex", "agent"), change);
        synced(project, "typed.tex", "typed in the editor");
        assert_eq!(by_assistant(project, "typed.tex", "agent"), None);
        assert_eq!(by_assistant(project, "twice.tex", "second"), change);
        assert_eq!(by_assistant(project, "twice.tex", "first"), None);
        assert_eq!(by_assistant(project, "twice.tex", "second"), None);
        assert!(!writes().contains_key(project));
    }

    #[test]
    fn what_a_turn_changed_stays_the_agents_after_it_ends_until_it_is_forgotten() {
        let project = "agent-writes-after";
        let turn = working(project);
        turn_changed(project, "main.tex", "h1");
        drop(turn);
        assert_eq!(
            by_assistant(project, "main.tex", "h1"),
            Some(AssistantWrite::Change)
        );
        assert_eq!(by_assistant(project, "other.tex", "h1"), None);
        assistant_wrote(project, "main.tex", "h1", AssistantWrite::Undo);
        assert_eq!(
            by_assistant(project, "main.tex", "h1"),
            Some(AssistantWrite::Undo)
        );
        for index in 0..=REMEMBERED {
            assistant_wrote(
                project,
                "many.tex",
                &index.to_string(),
                AssistantWrite::Change,
            );
        }
        assert_eq!(by_assistant(project, "main.tex", "h1"), None);
        forget(project);
        assert_eq!(by_assistant(project, "many.tex", "9"), None);
    }
}
