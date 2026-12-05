use std::sync::Mutex;

use oleafly_collab::CollabError;

use super::lifecycle::{flush, stop, stop_any};
use super::session::{guard, ACTIVE, STARTING};

struct StartedBy {
    project_id: String,
    window: String,
}

static STARTED_BY: Mutex<Option<StartedBy>> = Mutex::new(None);

pub(super) fn note_started(project_id: &str, window: Option<&str>) {
    if let Some(window) = window {
        *guard(&STARTED_BY) = Some(StartedBy {
            project_id: project_id.to_owned(),
            window: window.to_owned(),
        });
    }
}

fn running() -> Option<String> {
    let live = guard(&ACTIVE)
        .as_ref()
        .map(|live| live.project_id().to_owned());
    live.or_else(|| {
        guard(&STARTING)
            .as_ref()
            .map(|starting| starting.project_id.clone())
    })
}

fn holder_of(project_id: &str, open: &[String]) -> Option<String> {
    let started_by = guard(&STARTED_BY)
        .as_ref()
        .filter(|started| started.project_id == project_id)
        .map(|started| started.window.clone());
    held_by(
        crate::project_windows::owner_of(project_id),
        started_by,
        open,
    )
}

fn held_by(owner: Option<String>, started_by: Option<String>, open: &[String]) -> Option<String> {
    owner.or_else(|| started_by.filter(|window| open.contains(window)))
}

fn kept_from(asking: Option<&str>, holder: Option<&str>) -> bool {
    holder.is_some_and(|holder| asking != Some(holder))
}

fn released_by(closing: &str, holder: Option<&str>, others_open: bool) -> bool {
    others_open && holder.is_none_or(|holder| holder == closing)
}

fn other_project_live() -> CollabError {
    CollabError::Api {
        status: 409,
        code: "other_project_live".to_owned(),
        message: "another project is live in another window".to_owned(),
    }
}

pub(super) async fn make_room(project_id: &str, asking: Option<&str>) -> Result<(), CollabError> {
    if let Some(running) = running().filter(|running| running != project_id) {
        let open = crate::project_windows::labels();
        if kept_from(asking, holder_of(&running, &open).as_deref()) {
            return Err(other_project_live());
        }
    }
    stop_any().await;
    Ok(())
}

pub(crate) fn release_window(label: &str) {
    let label = label.to_owned();
    tauri::async_runtime::spawn(async move {
        let Some(running) = running() else {
            return;
        };
        let open = crate::project_windows::labels();
        let others_open = open.iter().any(|window| *window != label);
        if !released_by(&label, holder_of(&running, &open).as_deref(), others_open) {
            return;
        }
        flush(&running, false).await;
        stop(&running).await;
    });
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::collab::commands::CollabCommandError;
    use crate::collab::live::session::Starting;

    fn owned(label: &str) -> Option<String> {
        Some(label.to_owned())
    }

    #[test]
    fn the_window_showing_the_project_holds_it_before_the_window_that_started_it() {
        let open = ["main".to_owned(), "project-2".to_owned()];
        assert_eq!(
            held_by(owned("project-2"), owned("main"), &open),
            owned("project-2")
        );
        assert_eq!(held_by(None, owned("main"), &open), owned("main"));
        assert_eq!(held_by(None, owned("project-3"), &open), None);
        assert_eq!(held_by(None, None, &open), None);
    }

    #[test]
    fn going_live_elsewhere_keeps_a_project_another_window_still_holds() {
        assert!(kept_from(Some("project-2"), Some("main")));
        assert!(kept_from(None, Some("main")));
        assert!(!kept_from(Some("main"), Some("main")));
        assert!(!kept_from(Some("project-2"), None));
        assert!(!kept_from(None, None));
    }

    #[test]
    fn closing_a_window_stops_only_the_live_project_it_held_while_other_windows_stay() {
        assert!(released_by("project-2", Some("project-2"), true));
        assert!(released_by("project-2", None, true));
        assert!(!released_by("project-2", Some("main"), true));
        assert!(!released_by("main", Some("main"), false));
        assert!(!released_by("main", None, false));
    }

    #[test]
    fn a_second_window_is_refused_while_the_first_still_shows_its_live_project() {
        let _turn = crate::collab::live::write::rig::live_turn();
        let (holding, asking, project) = ("project-8461", "project-8462", "holder-test-live");
        {
            let mut registry = crate::project_windows::registry();
            registry.claim(holding, project);
            registry.settle(holding, Some(project.to_owned()));
        }
        *guard(&STARTING) = Some(Starting {
            project_id: project.to_owned(),
            server: "https://www.overleaf.com".to_owned(),
            user: "user".to_owned(),
            joined: Arc::new(tokio::sync::Mutex::new(())),
            cancelled: Arc::new(tokio::sync::Notify::new()),
            wanted: true,
        });
        let refused = tauri::async_runtime::block_on(make_room("holder-test-other", Some(asking)));
        let still_wanted = guard(&STARTING)
            .as_ref()
            .is_some_and(|starting| starting.wanted);
        let replaced =
            tauri::async_runtime::block_on(make_room("holder-test-other", Some(holding)));
        let cancelled = guard(&STARTING)
            .as_ref()
            .is_some_and(|starting| !starting.wanted);
        *guard(&STARTING) = None;
        crate::project_windows::registry().forget(holding);
        let code = refused.map_err(|error| CollabCommandError::from(error).code);
        assert_eq!(code, Err("other_project_live"));
        assert!(still_wanted);
        assert!(replaced.is_ok());
        assert!(cancelled);
    }
}
