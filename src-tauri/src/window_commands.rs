//! Which app commands each window may call.
//!
//! A project window's own webview may call every command. The other windows get
//! only the commands their view uses, and a child webview or a window this list
//! doesn't know gets none, so a script running in a secondary window can't reach
//! the file, terminal, agent or settings commands. Tauri checks plugin commands
//! against the capabilities, and app commands from a remote origin are already
//! refused, so this gate only sees app commands from the app's own pages.

use tauri::ipc::Invoke;
use tauri::Runtime;

use crate::child_windows::ChildWindow;
use crate::project_windows::is_project_window;

const ADMIN_CONSOLE_PREFIX: &str = "admin-console-";

const EVERY_WINDOW: &[&str] = &[
    "append_app_log",
    "app_version",
    "display_homes",
    "log_frontend_entry",
    "log_frontend_error",
    "read_app_log",
];

const UPDATE: &[&str] = &[
    "download_update",
    "install_update",
    "open_software_center",
    "release_notes_page",
    "update_route",
];

const PREVIEW: &[&str] = &[
    "compiled_html_preview_url",
    "compiled_output_path",
    "grant_test_save_path",
    "open_compiled_html",
    "pdf_annotations_add",
    "pdf_annotations_delete",
    "pdf_annotations_export",
    "pdf_annotations_list",
    "pdf_annotations_update",
    "pdf_review_read_before",
    "pdf_review_read_stored",
    "pdf_sync_note_saved",
    "pdf_sync_set",
    "pdf_sync_status",
    "pick_save_path",
    "preview_keep_above",
    "read_compiled_page",
    "read_compiled_pdf",
    "reveal_in_dir",
    "save_file_base64",
    "typst_toolchain_status",
    "write_bytes_file",
];

const PRESENTATION: &[&str] = &[
    "read_compiled_pdf",
    "read_file",
    "read_project_bytes",
    "typst_slide_notes",
];

const QUICK_CAPTURE: &[&str] = &[
    "note_link_preview",
    "note_video_frame_origin",
    "note_x_post",
    "notes_render_tikz",
    "notes_render_typst",
    "quick_capture_open_notes",
    "quick_capture_window_buttons",
];

const ADMIN_CONSOLE: &[&str] = &[
    "collab_admin_add_allowlist",
    "collab_admin_add_domain_rule",
    "collab_admin_allowlist",
    "collab_admin_archive_project",
    "collab_admin_domain_rules",
    "collab_admin_email_status",
    "collab_admin_email_test",
    "collab_admin_guest_approve",
    "collab_admin_guest_decline",
    "collab_admin_guest_invitations",
    "collab_admin_guest_revoke",
    "collab_admin_member_devices",
    "collab_admin_members",
    "collab_admin_overview",
    "collab_admin_patch_member",
    "collab_admin_patch_settings",
    "collab_admin_projects",
    "collab_admin_published_notes",
    "collab_admin_remove_allowlist",
    "collab_admin_remove_domain_rule",
    "collab_admin_remove_member",
    "collab_admin_security_log",
    "collab_admin_set_note_taken_down",
    "collab_admin_settings",
    "collab_admin_sign_out_device",
    "collab_admin_unarchive_project",
    "collab_admin_new_owners",
    "collab_admin_reassign_project",
    "collab_server_refresh",
    "collab_server_test",
    "collab_servers_list",
];

fn window_commands(window: &str) -> Option<&'static [&'static str]> {
    match window {
        "update" => Some(UPDATE),
        crate::quick_capture::WINDOW => Some(QUICK_CAPTURE),
        _ if window.starts_with(ADMIN_CONSOLE_PREFIX) => Some(ADMIN_CONSOLE),
        _ => match ChildWindow::of(window)?.0 {
            ChildWindow::Preview => Some(PREVIEW),
            ChildWindow::Presentation | ChildWindow::Presenter => Some(PRESENTATION),
        },
    }
}

pub(crate) fn allowed(window: &str, webview: &str, command: &str) -> bool {
    if webview != window {
        return false;
    }
    if is_project_window(window) {
        return true;
    }
    window_commands(window)
        .is_some_and(|own| EVERY_WINDOW.contains(&command) || own.contains(&command))
}

pub fn gated<R, F>(handler: F) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static
where
    R: Runtime,
    F: Fn(Invoke<R>) -> bool + Send + Sync + 'static,
{
    move |invoke| {
        let webview = invoke.message.webview_ref();
        let window = webview.window_ref().label().to_owned();
        let webview_label = webview.label().to_owned();
        let command = invoke.message.command();
        if allowed(&window, &webview_label, command) {
            return handler(invoke);
        }
        let refusal = format!("{command} isn't available in the {webview_label} window.");
        let line =
            format!("Refused command {command} from webview {webview_label} in window {window}");
        tauri::async_runtime::spawn_blocking(move || {
            let _ = crate::project::append_app_log(line);
        });
        invoke.resolver.reject(refusal);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_project_window_reaches_every_command() {
        for window in ["main", "project-2", "project-17"] {
            assert!(allowed(window, window, "term_open"), "{window}");
            assert!(allowed(window, window, "preview_skill_id"), "{window}");
            assert!(allowed(window, window, "a_command_added_later"), "{window}");
        }
        assert!(!allowed("project-2", "project-2-pane", "term_open"));
        assert!(!allowed(
            "quick-capture",
            "quick-capture",
            "preview_skill_id"
        ));
        assert!(!allowed("preview", "preview", "preview_skill_id"));
        assert!(allowed("main", "main", "write_bytes_file"));
        assert!(allowed("main", "main", "a_command_added_later"));
    }

    #[test]
    fn a_child_webview_reaches_nothing_even_in_the_main_window() {
        assert!(!allowed("main", "oleafly-browser-pane", "term_open"));
        assert!(!allowed("main", "oleafly-browser-pane", "append_app_log"));
        assert!(!allowed("preview", "preview-child", "read_compiled_pdf"));
        assert!(!allowed(
            "preview-project-2",
            "preview-project-2-child",
            "read_compiled_pdf"
        ));
    }

    #[test]
    fn a_project_windows_own_preview_and_slides_get_the_same_lists() {
        for owner in ["main", "project-2", "project-9"] {
            let preview = ChildWindow::Preview.label(owner);
            assert!(
                allowed(&preview, &preview, "read_compiled_pdf"),
                "{preview}"
            );
            assert!(allowed(&preview, &preview, "pdf_sync_set"), "{preview}");
            assert!(!allowed(&preview, &preview, "term_open"), "{preview}");
            for slides in [
                ChildWindow::Presentation.label(owner),
                ChildWindow::Presenter.label(owner),
            ] {
                assert!(allowed(&slides, &slides, "typst_slide_notes"), "{slides}");
                assert!(!allowed(&slides, &slides, "write_bytes_file"), "{slides}");
            }
        }
    }

    #[test]
    fn secondary_windows_reach_only_their_own_commands() {
        assert!(allowed("preview", "preview", "read_compiled_pdf"));
        assert!(allowed("preview", "preview", "write_bytes_file"));
        assert!(allowed("preview", "preview", "open_compiled_html"));
        assert!(!allowed("preview", "preview", "term_open"));
        assert!(!allowed("preview", "preview", "get_connector_key"));
        assert!(allowed("update", "update", "install_update"));
        assert!(!allowed("update", "update", "read_file"));
        assert!(allowed("presenter", "presenter", "typst_slide_notes"));
        assert!(allowed(
            "presentation",
            "presentation",
            "read_project_bytes"
        ));
        assert!(!allowed("presentation", "presentation", "write_bytes_file"));
        assert!(allowed(
            "admin-console-7",
            "admin-console-7",
            "collab_admin_members"
        ));
        assert!(!allowed(
            "admin-console-7",
            "admin-console-7",
            "collab_server_sign_in"
        ));
        assert!(!allowed("admin-console-7", "admin-console-7", "agent_exec"));
        assert!(allowed("quick-capture", "quick-capture", "append_app_log"));
        assert!(allowed(
            "quick-capture",
            "quick-capture",
            "quick_capture_window_buttons"
        ));
        assert!(allowed(
            "quick-capture",
            "quick-capture",
            "quick_capture_open_notes"
        ));
        for drawn in [
            "notes_render_typst",
            "notes_render_tikz",
            "note_video_frame_origin",
            "note_link_preview",
            "note_x_post",
        ] {
            assert!(allowed("quick-capture", "quick-capture", drawn), "{drawn}");
        }
        assert!(!allowed("quick-capture", "quick-capture", "note_search"));
        assert!(!allowed(
            "quick-capture",
            "quick-capture",
            "quick_capture_configure"
        ));
        assert!(!allowed(
            "preview",
            "preview",
            "quick_capture_window_buttons"
        ));
        assert!(!allowed(
            "quick-capture",
            "quick-capture",
            "write_project_file"
        ));
        assert!(!allowed("quick-capture", "quick-capture", "read_file"));
    }

    #[test]
    fn the_admin_console_reaches_every_registered_admin_command() {
        let registered = include_str!("lib.rs");
        let admin: Vec<&str> = registered
            .split("::")
            .filter_map(|tail| {
                tail.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                    .next()
            })
            .filter(|name| name.starts_with("collab_admin_"))
            .collect();
        assert!(admin.contains(&"collab_admin_published_notes"));
        for command in admin {
            assert!(
                allowed("admin-console-7", "admin-console-7", command),
                "{command}"
            );
        }
    }

    #[test]
    fn the_preview_window_can_write_the_annotations_it_shows() {
        for command in [
            "pdf_annotations_list",
            "pdf_annotations_add",
            "pdf_annotations_update",
            "pdf_annotations_delete",
            "pdf_annotations_export",
        ] {
            assert!(allowed("preview", "preview", command), "{command}");
            assert!(
                !allowed("presentation", "presentation", command),
                "{command}"
            );
        }
    }

    #[test]
    fn only_a_project_window_reopens_or_waits_on_its_kept_preview() {
        for owner in ["main", "project-2"] {
            assert!(allowed(owner, owner, "preview_window_reopen"), "{owner}");
            assert!(allowed(owner, owner, "child_window_settle"), "{owner}");
        }
        for child in ["preview", "preview-project-2", "presentation", "presenter"] {
            assert!(!allowed(child, child, "preview_window_reopen"), "{child}");
            assert!(!allowed(child, child, "child_window_settle"), "{child}");
        }
    }

    #[test]
    fn the_preview_window_can_show_a_download_in_its_folder() {
        for owner in ["main", "project-2"] {
            let preview = ChildWindow::Preview.label(owner);
            assert!(allowed(&preview, &preview, "reveal_in_dir"), "{preview}");
            assert!(!allowed(&preview, &preview, "reveal_project"), "{preview}");
        }
        for slides in ["presentation", "presenter"] {
            assert!(!allowed(slides, slides, "reveal_in_dir"), "{slides}");
        }
        assert!(!allowed("update", "update", "reveal_in_dir"));
    }

    #[test]
    fn the_preview_window_reaches_no_settings_file_terminal_or_agent_command() {
        for command in [
            "set_config",
            "get_config",
            "read_file",
            "write_project_file",
            "list_font_components",
            "install_font_component",
            "term_open",
            "agent_exec",
            "agent_stream",
        ] {
            assert!(!allowed("preview", "preview", command), "{command}");
        }
    }

    #[test]
    fn the_preview_window_can_sync_the_pdf_it_shows() {
        for command in ["pdf_sync_status", "pdf_sync_set", "pdf_sync_note_saved"] {
            assert!(allowed("preview", "preview", command), "{command}");
            assert!(
                !allowed("presentation", "presentation", command),
                "{command}"
            );
        }
    }

    #[test]
    fn only_a_project_window_can_change_pdf_sync_for_other_projects() {
        for command in [
            "pdf_sync_set_default",
            "pdf_sync_projects",
            "pdf_sync_apply_to_projects",
        ] {
            assert!(allowed("main", "main", command), "{command}");
            assert!(!allowed("preview", "preview", command), "{command}");
        }
    }

    #[test]
    fn every_window_can_log_and_read_its_version() {
        for window in [
            "update",
            "preview",
            "presentation",
            "presenter",
            "admin-console-1",
        ] {
            assert!(allowed(window, window, "append_app_log"), "{window}");
            assert!(allowed(window, window, "app_version"), "{window}");
        }
    }

    #[test]
    fn every_window_lets_the_notification_script_read_its_permission() {
        for capability in [
            include_str!("../capabilities/default.json"),
            include_str!("../capabilities/preview.json"),
            include_str!("../capabilities/presentation.json"),
            include_str!("../capabilities/quick-capture.json"),
            include_str!("../capabilities/update.json"),
            include_str!("../capabilities/admin-console.json"),
        ] {
            let parsed: serde_json::Value = serde_json::from_str(capability).unwrap();
            let permissions = parsed["permissions"].as_array().unwrap();
            assert!(
                permissions.contains(&serde_json::json!(
                    "notification:allow-is-permission-granted"
                )),
                "{}",
                parsed["identifier"]
            );
        }
    }

    #[test]
    fn an_unknown_window_reaches_nothing() {
        assert!(!allowed(
            "overleaf-sign-in-1",
            "overleaf-sign-in-1",
            "read_file"
        ));
        assert!(!allowed("mainx", "mainx", "term_open"));
        assert!(!allowed("anything", "anything", "app_version"));
        for label in [
            "project-",
            "project-x",
            "project-2b",
            "preview-main",
            "preview-project-x",
            "presenter-project-",
            "presentation-update",
        ] {
            assert!(!allowed(label, label, "app_version"), "{label}");
            assert!(!allowed(label, label, "read_compiled_pdf"), "{label}");
        }
    }

    #[test]
    fn the_capabilities_cover_every_project_window_and_its_children() {
        let windows = |capability: &str| -> Vec<String> {
            let parsed: serde_json::Value = serde_json::from_str(capability).unwrap();
            parsed["windows"]
                .as_array()
                .unwrap()
                .iter()
                .map(|window| window.as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(
            windows(include_str!("../capabilities/default.json")),
            ["main", "project-*"]
        );
        assert_eq!(
            windows(include_str!("../capabilities/preview.json")),
            ["preview", "preview-project-*"]
        );
        assert_eq!(
            windows(include_str!("../capabilities/presentation.json")),
            [
                "presentation",
                "presenter",
                "presentation-project-*",
                "presenter-project-*"
            ]
        );
    }

    #[test]
    fn the_lists_name_registered_commands_only() {
        let registered = include_str!("lib.rs");
        for command in EVERY_WINDOW
            .iter()
            .chain(UPDATE)
            .chain(PREVIEW)
            .chain(PRESENTATION)
            .chain(ADMIN_CONSOLE)
        {
            let pattern = format!("::{command},");
            assert!(
                registered.contains(&pattern) || registered.contains(&format!("::{command}\n")),
                "{command} is not in generate_handler!"
            );
        }
    }

    #[tauri::command]
    fn a_main_window_command() -> &'static str {
        "ran"
    }

    #[test]
    fn a_refused_call_is_rejected_with_the_window_named() {
        let app = tauri::test::mock_builder()
            .invoke_handler(gated(tauri::generate_handler![a_main_window_command]))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let call = |label: &str| {
            let window = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap();
            tauri::test::get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: "a_main_window_command".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(windows) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: Default::default(),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.to_string(),
                },
            )
            .map(|body| body.deserialize::<String>().unwrap())
        };
        assert_eq!(call("main"), Ok("ran".to_string()));
        assert_eq!(call("project-2"), Ok("ran".to_string()));
        assert_eq!(
            call("preview"),
            Err(serde_json::json!(
                "a_main_window_command isn't available in the preview window."
            ))
        );
    }
}
