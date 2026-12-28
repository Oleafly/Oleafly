//! The system's blur behind Oleafly's see-through windows.
//!
//! From build 22523 on (Windows 11 22H2), Windows has a documented backdrop,
//! which stays inside the visible frame of a window. Before that there is only
//! an undocumented call. On Windows 10 it tints the whole window rectangle,
//! with the resize borders on the left, right and bottom that are invisible
//! otherwise, so the window showed dark bars there (issue #608). Builds
//! without the backdrop get no blur, and the page is told to paint itself
//! solid.

#[cfg(any(windows, test))]
const FIRST_BUILD_WITH_BACKDROPS: u32 = 22523;

/// Read by `index.html` and `main.tsx` before anything is painted.
#[cfg(any(windows, test))]
const UNFROSTED_SCRIPT: &str = "window.__OLEAFLY_WINDOW_FROST__ = false;";

#[cfg(any(windows, test))]
fn build_has_backdrops(build: u32) -> bool {
    build >= FIRST_BUILD_WITH_BACKDROPS
}

#[cfg(windows)]
fn supported() -> bool {
    build_has_backdrops(windows_version::OsVersion::current().build)
}

#[cfg(windows)]
pub(crate) fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    let builder = tauri::plugin::Builder::new("oleafly-window-frost");
    if supported() {
        builder.build()
    } else {
        builder.js_init_script(UNFROSTED_SCRIPT).build()
    }
}

pub(crate) fn frost_window<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    #[cfg(windows)]
    if !supported() {
        return;
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let target = window.clone();
        let queued = window.run_on_main_thread(move || {
            #[cfg(target_os = "macos")]
            let frosted = window_vibrancy::apply_vibrancy(
                &target,
                window_vibrancy::NSVisualEffectMaterial::UnderWindowBackground,
                Some(window_vibrancy::NSVisualEffectState::Active),
                None,
            );
            #[cfg(target_os = "windows")]
            let frosted = window_vibrancy::apply_acrylic(&target, None);
            if let Err(error) = frosted {
                let _ = crate::project::append_app_log(format!(
                    "Could not blur the {} window: {error}",
                    target.label()
                ));
            }
        });
        if let Err(error) = queued {
            let _ = crate::project::append_app_log(format!(
                "Could not blur the {} window: {error}",
                window.label()
            ));
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = window;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_windows_11_22h2_and_later_have_the_documented_backdrop() {
        for build in [17763, 19041, 19045, 22000, 22522] {
            assert!(!build_has_backdrops(build), "{build}");
        }
        for build in [22523, 22621, 22631, 26100, 26300] {
            assert!(build_has_backdrops(build), "{build}");
        }
    }

    #[test]
    fn the_page_reads_the_flag_this_module_sets() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let flag = UNFROSTED_SCRIPT
            .trim_start_matches("window.")
            .split(' ')
            .next()
            .unwrap();
        for page in ["index.html", "src/main.tsx"] {
            let source = std::fs::read_to_string(root.join(page)).unwrap();
            assert!(source.contains(flag), "{page} does not read {flag}");
        }
    }
}
