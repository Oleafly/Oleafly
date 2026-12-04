use tauri::{AppHandle, Manager, Runtime};

use crate::project_windows::{is_project_window, MAIN_WINDOW};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChildWindow {
    Preview,
    Presentation,
    Presenter,
}

impl ChildWindow {
    const ALL: [Self; 3] = [Self::Preview, Self::Presentation, Self::Presenter];

    fn base(self) -> &'static str {
        match self {
            Self::Preview => "preview",
            Self::Presentation => "presentation",
            Self::Presenter => "presenter",
        }
    }

    pub(crate) fn label(self, owner: &str) -> String {
        if owner == MAIN_WINDOW {
            self.base().to_owned()
        } else {
            format!("{}-{owner}", self.base())
        }
    }

    pub(crate) fn of(label: &str) -> Option<(Self, &str)> {
        Self::ALL.into_iter().find_map(|kind| {
            let rest = label.strip_prefix(kind.base())?;
            if rest.is_empty() {
                return Some((kind, MAIN_WINDOW));
            }
            let owner = rest.strip_prefix('-')?;
            (owner != MAIN_WINDOW && is_project_window(owner)).then_some((kind, owner))
        })
    }
}

pub(crate) fn close_children<R: Runtime>(app: &AppHandle<R>, owner: &str) {
    for kind in ChildWindow::ALL {
        let label = kind.label(owner);
        let Some(window) = app.get_webview_window(&label) else {
            continue;
        };
        if let Err(error) = window.destroy() {
            let line = format!(
                "Could not close the {label} window after the {owner} window closed: {error}"
            );
            tauri::async_runtime::spawn_blocking(move || {
                let _ = crate::project::append_app_log(line);
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_main_window_keeps_the_plain_labels() {
        assert_eq!(ChildWindow::Preview.label("main"), "preview");
        assert_eq!(ChildWindow::Presentation.label("main"), "presentation");
        assert_eq!(ChildWindow::Presenter.label("main"), "presenter");
    }

    #[test]
    fn another_project_window_gets_labels_with_its_own_name() {
        assert_eq!(ChildWindow::Preview.label("project-2"), "preview-project-2");
        assert_eq!(
            ChildWindow::Presentation.label("project-12"),
            "presentation-project-12"
        );
        assert_eq!(
            ChildWindow::Presenter.label("project-3"),
            "presenter-project-3"
        );
    }

    #[test]
    fn a_child_label_names_its_kind_and_owner() {
        for owner in ["main", "project-2", "project-40"] {
            for kind in ChildWindow::ALL {
                assert_eq!(
                    ChildWindow::of(&kind.label(owner)),
                    Some((kind, owner)),
                    "{kind:?} of {owner}"
                );
            }
        }
    }

    #[test]
    fn labels_that_are_not_a_project_windows_child_have_no_owner() {
        for label in [
            "main",
            "project-2",
            "update",
            "quick-capture",
            "preview-main",
            "preview-",
            "preview-project-",
            "preview-project-x",
            "preview-project-2b",
            "previewproject-2",
            "presentation-preview",
            "presenter-update",
            "Preview",
            "admin-console-1",
            "",
        ] {
            assert_eq!(ChildWindow::of(label), None, "{label}");
        }
    }
}
