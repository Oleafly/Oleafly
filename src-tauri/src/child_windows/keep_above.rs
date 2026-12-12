use std::collections::BTreeSet;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};

use super::ChildWindow;

const SECOND_LOOK: Duration = Duration::from_millis(120);

static LEFT_DOWN: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
static COVERED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Place {
    Nowhere,
    BelowKey,
    AboveOwner,
}

#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Stack {
    Keep,
    Float,
    Lower(Place),
}

#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Scene {
    pub(crate) keep_above: bool,
    pub(crate) app_active: bool,
    pub(crate) pair_is_key: bool,
    pub(crate) preview_is_key: bool,
    pub(crate) other_is_key: bool,
    pub(crate) owner_covered: bool,
    pub(crate) floating: bool,
    pub(crate) shown: bool,
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn restack(scene: Scene) -> Stack {
    let yields = scene.owner_covered && !scene.preview_is_key;
    let wanted =
        scene.keep_above && scene.app_active && scene.pair_is_key && scene.shown && !yields;
    if wanted {
        return if scene.floating {
            Stack::Keep
        } else {
            Stack::Float
        };
    }
    if !scene.floating {
        return Stack::Keep;
    }
    if !scene.shown {
        return Stack::Lower(Place::Nowhere);
    }
    if scene.app_active && (scene.other_is_key || yields) {
        Stack::Lower(Place::BelowKey)
    } else {
        Stack::Lower(Place::AboveOwner)
    }
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn keeps_above(label: &str) -> bool {
    !LEFT_DOWN
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .contains(label)
}

pub(crate) fn set_keep_above(label: &str, keep: bool) {
    let mut left = LEFT_DOWN.lock().unwrap_or_else(PoisonError::into_inner);
    if keep {
        left.remove(label);
    } else {
        left.insert(label.to_owned());
    }
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn owner_covered(owner: &str) -> bool {
    COVERED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .contains(owner)
}

pub(crate) fn set_owner_covered(owner: &str, covered: bool) {
    let mut set = COVERED.lock().unwrap_or_else(PoisonError::into_inner);
    if covered {
        set.insert(owner.to_owned());
    } else {
        set.remove(owner);
    }
}

pub(crate) fn concerns(label: &str) -> bool {
    crate::project_windows::is_project_window(label)
        || matches!(ChildWindow::of(label), Some((ChildWindow::Preview, _)))
}

fn has_preview<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.windows()
        .keys()
        .any(|label| matches!(ChildWindow::of(label), Some((ChildWindow::Preview, _))))
}

pub(crate) fn restack_soon<R: Runtime>(app: &AppHandle<R>) {
    if !cfg!(target_os = "macos") || !has_preview(app) {
        return;
    }
    let now = app.clone();
    if now
        .run_on_main_thread({
            let app = now.clone();
            move || restack_all(&app)
        })
        .is_err()
    {
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(SECOND_LOOK);
        let app = now.clone();
        let _ = now.run_on_main_thread(move || restack_all(&app));
    });
}

#[tauri::command]
pub(crate) fn preview_keep_above<R: Runtime>(
    window: tauri::Window<R>,
    keep: bool,
) -> Result<(), String> {
    let label = window.label();
    if !matches!(ChildWindow::of(label), Some((ChildWindow::Preview, _))) {
        return Err(format!("{label} is not a detached preview"));
    }
    set_keep_above(label, keep);
    restack_soon(window.app_handle());
    Ok(())
}

#[tauri::command]
pub(crate) fn preview_owner_covered<R: Runtime>(
    window: tauri::Window<R>,
    covered: bool,
) -> Result<(), String> {
    let label = window.label();
    if !crate::project_windows::is_project_window(label) {
        return Err(format!("{label} is not a project window"));
    }
    set_owner_covered(label, covered);
    restack_soon(window.app_handle());
    Ok(())
}

#[cfg(target_os = "macos")]
fn restack_all<R: Runtime>(app: &AppHandle<R>) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSApplication, NSFloatingWindowLevel, NSNormalWindowLevel, NSWindow, NSWindowOrderingMode,
    };
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let shared = NSApplication::sharedApplication(mtm);
    let app_active = shared.isActive();
    let key = shared.keyWindow();
    for (label, preview) in app.windows() {
        let Some((ChildWindow::Preview, owner_label)) = ChildWindow::of(&label) else {
            continue;
        };
        let Some(owner) = app.get_window(owner_label) else {
            continue;
        };
        let (Ok(preview_pointer), Ok(owner_pointer)) = (preview.ns_window(), owner.ns_window())
        else {
            continue;
        };
        // SAFETY: `ns_window` returns the NSWindow Tauri keeps alive for this
        // window, and this runs on the main thread, where AppKit objects live.
        let (Some(preview_ns), Some(owner_ns)) = (
            unsafe { preview_pointer.cast::<NSWindow>().as_ref() },
            unsafe { owner_pointer.cast::<NSWindow>().as_ref() },
        ) else {
            continue;
        };
        let key_ns = key.as_deref();
        let is = |window: &NSWindow| key_ns.is_some_and(|key| std::ptr::eq(key, window));
        let scene = Scene {
            keep_above: keeps_above(&label),
            app_active,
            pair_is_key: is(preview_ns) || is(owner_ns),
            preview_is_key: is(preview_ns),
            other_is_key: key_ns.is_some() && !is(preview_ns) && !is(owner_ns),
            owner_covered: owner_covered(owner_label),
            floating: preview_ns.level() == NSFloatingWindowLevel,
            shown: preview_ns.isVisible()
                && !preview_ns.isMiniaturized()
                && owner_ns.isVisible()
                && !owner_ns.isMiniaturized()
                && !super::is_closing(&label),
        };
        match restack(scene) {
            Stack::Keep => {}
            Stack::Float => preview_ns.setLevel(NSFloatingWindowLevel),
            Stack::Lower(place) => {
                preview_ns.setLevel(NSNormalWindowLevel);
                match (place, key_ns) {
                    (Place::BelowKey, Some(key)) => {
                        preview_ns.orderWindow_relativeTo(
                            NSWindowOrderingMode::Below,
                            key.windowNumber(),
                        );
                    }
                    (Place::AboveOwner, _) => {
                        preview_ns.orderWindow_relativeTo(
                            NSWindowOrderingMode::Above,
                            owner_ns.windowNumber(),
                        );
                    }
                    _ => {}
                }
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn restack_all<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene() -> Scene {
        Scene {
            keep_above: true,
            app_active: true,
            pair_is_key: true,
            preview_is_key: false,
            other_is_key: false,
            owner_covered: false,
            floating: false,
            shown: true,
        }
    }

    #[test]
    fn the_preview_floats_while_it_or_its_own_main_window_is_in_front() {
        assert_eq!(restack(scene()), Stack::Float);
        assert_eq!(
            restack(Scene {
                floating: true,
                ..scene()
            }),
            Stack::Keep
        );
    }

    #[test]
    fn it_drops_to_a_normal_window_when_oleafly_is_not_the_active_app() {
        let away = Scene {
            app_active: false,
            pair_is_key: false,
            floating: true,
            ..scene()
        };
        assert_eq!(restack(away), Stack::Lower(Place::AboveOwner));
        assert_eq!(
            restack(Scene {
                floating: false,
                ..away
            }),
            Stack::Keep
        );
    }

    #[test]
    fn it_goes_under_another_oleafly_window_that_comes_to_the_front() {
        let other = Scene {
            pair_is_key: false,
            other_is_key: true,
            floating: true,
            ..scene()
        };
        assert_eq!(restack(other), Stack::Lower(Place::BelowKey));
    }

    #[test]
    fn a_hidden_or_closing_preview_is_never_ordered_back_on_screen() {
        assert_eq!(
            restack(Scene {
                shown: false,
                floating: true,
                ..scene()
            }),
            Stack::Lower(Place::Nowhere)
        );
        assert_eq!(
            restack(Scene {
                shown: false,
                ..scene()
            }),
            Stack::Keep
        );
    }

    #[test]
    fn turning_keep_above_off_lowers_a_floating_preview() {
        let off = Scene {
            keep_above: false,
            floating: true,
            ..scene()
        };
        assert_eq!(restack(off), Stack::Lower(Place::AboveOwner));
    }

    #[test]
    fn it_goes_under_its_own_main_window_while_that_shows_a_dialog_or_the_palette() {
        let covered = Scene {
            owner_covered: true,
            floating: true,
            ..scene()
        };
        assert_eq!(restack(covered), Stack::Lower(Place::BelowKey));
        assert_eq!(
            restack(Scene {
                floating: false,
                ..covered
            }),
            Stack::Keep
        );
        assert_eq!(
            restack(Scene {
                owner_covered: false,
                ..covered
            }),
            Stack::Keep
        );
        assert_eq!(
            restack(Scene {
                owner_covered: false,
                floating: false,
                ..covered
            }),
            Stack::Float
        );
    }

    #[test]
    fn focusing_the_preview_brings_it_back_above_while_the_dialog_is_still_open() {
        let focused = Scene {
            owner_covered: true,
            preview_is_key: true,
            ..scene()
        };
        assert_eq!(restack(focused), Stack::Float);
        assert_eq!(
            restack(Scene {
                floating: true,
                ..focused
            }),
            Stack::Keep
        );
    }

    #[test]
    fn a_covered_main_window_does_not_lower_a_preview_set_to_stay_put() {
        let off = Scene {
            keep_above: false,
            owner_covered: true,
            ..scene()
        };
        assert_eq!(restack(off), Stack::Keep);
    }

    #[test]
    fn each_project_window_says_for_itself_whether_a_layer_covers_it() {
        assert!(!owner_covered("project-41"));
        set_owner_covered("project-41", true);
        assert!(owner_covered("project-41"));
        assert!(!owner_covered("project-42"));
        set_owner_covered("project-41", false);
        assert!(!owner_covered("project-41"));
    }

    #[test]
    fn keep_above_is_on_unless_the_window_turned_it_off() {
        assert!(keeps_above("preview-project-31"));
        set_keep_above("preview-project-31", false);
        assert!(!keeps_above("preview-project-31"));
        set_keep_above("preview-project-31", true);
        assert!(keeps_above("preview-project-31"));
    }

    #[test]
    fn only_project_windows_and_their_previews_restack() {
        for label in ["main", "project-3", "preview", "preview-project-3"] {
            assert!(concerns(label), "{label}");
        }
        for label in [
            "presentation",
            "presenter-project-3",
            "update",
            "quick-capture",
        ] {
            assert!(!concerns(label), "{label}");
        }
    }
}
