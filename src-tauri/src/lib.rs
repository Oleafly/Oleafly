mod acp;
mod ad_hoc_conversion;
mod agent;
mod agent_config;
mod agent_exec;
#[allow(dead_code)]
mod agent_server;
mod agent_turns;
mod ai_model_metadata;
mod ai_model_registry;
mod app_error;
mod app_icon;
mod app_usage;
mod approvals;
mod artifact_frame;
mod arxiv_import;
mod assets;
mod attachments;
mod bib_clean;
mod biber_toolchain;
mod browser_cookie_import;
mod buffer_copy;
mod build_hygiene;
mod caller;
mod chat_trees;
mod chats;
mod checkpoint_archive;
mod checkpoint_backup;
mod checkpoint_capture;
mod checkpoint_publication;
mod checkpoints;
mod child_windows;
mod chunked;
mod citation;
mod cloud;
mod cloud_files;
mod collab;
mod commands;
mod community;
mod compile_fingerprint;
mod compiled_output;
mod config;
mod connectors;
mod conversion;
mod cua_driver;
mod custom_templates;
mod daemon_handoff;
mod deadlines;
mod deep_link;
mod dictation;
mod dictionaries;
mod document_engine;
mod document_stats;
mod download_settings;
mod flatpak;
mod folder_listing;
mod folder_status;
mod folder_watch;
mod folder_write;
mod forge;
mod fs_identity;
mod fsperm;
mod git;
mod html_preview;
mod i18n;
mod initial_state;
mod ipc_body;
mod json_folder;
mod known_folders;
mod language_service;
mod language_tool;
mod latex_build;
mod latex_engine;
mod latex_format;
mod latex_live;
mod latex_package_index;
mod leftover_processes;
mod legacy_files;
mod library_archive;
mod library_db;
mod library_layout;
mod linked_copy;
mod linked_registry;
mod linked_removal;
mod literature;
#[allow(dead_code)]
mod logsafe;
mod mathpix;
mod mcp;
mod media_type;
mod menu;
mod native_drop;
mod navigation_guard;
mod note_facts;
mod note_index;
mod note_link_preview;
mod note_links;
mod note_search;
mod note_tasks;
mod note_vault;
mod note_video;
mod note_x_post;
mod notebook_toolchain;
mod notes_render;
mod notes_tikz;
mod notes_typst;
mod ollama;
mod open_folder;
mod open_request;
mod os_trash;
mod overleaf;
mod pandoc_citations;
mod path_grants;
mod paths;
mod pdf_annotated;
mod pdf_annotations;
mod pdf_review;
mod pdf_sync;
mod pdf_viewer;
mod proc;
mod process_identity;
mod program_locator;
mod project;
mod project_availability;
mod project_file_sizes;
mod project_grants;
mod project_ids;
mod project_location;
mod project_manifest;
mod project_rebind;
mod project_recents;
mod project_sources;
mod project_windows;
mod project_zip;
mod protocol;
mod quick_capture;
mod quit_gate;
mod rag;
mod release_notes;
mod research_compute;
mod research_lifecycle;
mod research_mcp;
mod research_tasks;
mod research_workspace;
#[allow(dead_code)]
mod rollout;
mod sandbox;
mod search_modes;
mod secrets;
mod settings_file;
mod shell_command;
mod single_instance;
mod skills;
mod skills_catalog;
mod skills_pack;
mod skills_share;
mod snippets;
mod staging;
mod stall_trace;
mod state;
mod stats;
mod storage;
mod synctex;
mod system_fonts;
mod system_integration;
mod template_packs;
mod templates;
mod terminal;
#[cfg(test)]
mod test_wait;
mod tex_distro;
mod text_search;
mod thesaurus;
mod tinytex_archive;
mod toolchain_download;
mod tray;
mod trust;
mod typst_export;
mod typst_forms;
mod typst_options;
mod typst_packages;
mod typst_query;
mod typst_render;
mod typst_slide_notes;
mod typst_sync;
mod typst_toolchain;
mod typst_upgrade;
mod typst_watch;
mod updater;
mod usage_report;
mod user_actions;
mod web_process;
#[cfg(windows)]
mod webview_focus;
#[cfg(any(target_os = "macos", test))]
mod webview_frame;
#[cfg(any(target_os = "macos", test))]
mod webview_user_agent;
mod window_commands;
mod window_frame;
mod window_placement;
mod worktree_lock;
mod zotero;

use state::AppState;

fn with_open_intake<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    intake: open_request::OpenIntake,
) -> tauri::Builder<R> {
    let builder = builder.manage(intake);
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(system_integration::lifecycle_plugin());
    builder
}

fn traced_commands<R, F>(
    handler: F,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static
where
    R: tauri::Runtime,
    F: Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
{
    let handler = window_commands::gated(handler);
    move |invoke| {
        let command = invoke.message.command().to_string();
        let _traced = crate::stall_trace::watch(|| format!("command {command}"));
        handler(invoke)
    }
}

fn other_project_windows(window: &tauri::Window) -> usize {
    use tauri::Manager;
    project_windows::open_labels(window.app_handle())
        .iter()
        .filter(|label| label.as_str() != window.label())
        .count()
}

fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    #[cfg(target_os = "macos")]
    webview_frame::on_window_event(window, event);
    if window.label() == project_windows::MAIN_WINDOW {
        window_placement::observe(window, event);
    }
    let closed_project = match event {
        tauri::WindowEvent::Destroyed => project_windows::project_of(window.label()),
        _ => None,
    };
    project_windows::on_window_event(window, event);
    if let tauri::WindowEvent::Destroyed = event {
        use tauri::Manager;
        folder_watch::release_window(window.label());
        dictation::release_window(window.label());
        if let Some(restore) = window.try_state::<web_process::RestoreAfterReload>() {
            restore.forget(window.label());
        }
        if project_windows::is_project_window(window.label()) {
            if let Some(project_id) = closed_project.filter(|_| other_project_windows(window) > 0) {
                tauri::async_runtime::spawn(async move {
                    let _ = typst_watch::typst_watch_stop(project_id.clone()).await;
                    let _ = latex_live::latex_live_stop(project_id.clone(), None).await;
                    let _ = typst_sync::live::typst_live_stop(project_id.clone(), None).await;
                    let _ = typst_sync::typst_sync_stop(Some(project_id)).await;
                });
            }
            quit_gate::on_window_gone(window.app_handle(), window.label());
            terminal::kill_window_sessions(window.label());
            user_actions::release_window(window.label());
            collab::live::release_window(window.label());
            window
                .state::<language_service::LanguageServiceState>()
                .release_window(window.label());
            child_windows::close_children(window.app_handle(), window.label());
            if other_project_windows(window) == 0 {
                quick_capture::close_window(window.app_handle());
            }
        }
    }
    match event {
        tauri::WindowEvent::Focused(focused) => {
            collab::live::window_focused(window.label(), *focused);
            if child_windows::keep_above::concerns(window.label()) {
                use tauri::Manager;
                child_windows::keep_above::restack_soon(window.app_handle());
            }
        }
        tauri::WindowEvent::Destroyed => collab::live::window_focused(window.label(), false),
        _ => {}
    }
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        use tauri::{Emitter, Manager};
        if window.state::<updater::UpdateState>().installing() {
            api.prevent_close();
            return;
        }
        if child_windows::closes_after_settling(window.label()) {
            api.prevent_close();
            child_windows::close_requested(window);
            return;
        }
        if !project_windows::is_project_window(window.label()) {
            return;
        }
        if other_project_windows(window) > 0 {
            match quit_gate::decide_window_close(window.label(), std::time::Instant::now()) {
                quit_gate::WindowClose::Allow => {}
                quit_gate::WindowClose::AskPageToFlush => {
                    api.prevent_close();
                    let _ = window.emit_to(window.label(), quit_gate::WINDOW_CLOSE_EVENT, ());
                }
                quit_gate::WindowClose::CloseUnanswered => {
                    let _ = crate::project::append_app_log(format!(
                        "Closing the {} window without a save flush: it did not answer the close request",
                        window.label()
                    ));
                }
            }
            return;
        }
        if quick_capture::keeps_running(window.app_handle()) {
            api.prevent_close();
            quick_capture::to_background(window.app_handle());
            return;
        }
        let install_gate_pending =
            latex_engine::install_in_progress() && !latex_engine::quit_confirmed();
        match quit_gate::decide_main_window_close(std::time::Instant::now(), install_gate_pending) {
            quit_gate::CloseDecision::Allow => {}
            quit_gate::CloseDecision::AskPageToFlush => {
                if !quit_gate::listens(window.label()) {
                    quit_gate::mark_flush_confirmed();
                    return;
                }
                api.prevent_close();
                quit_gate::ask_windows(
                    window.app_handle(),
                    &[window.label().to_owned()],
                    quit_gate::restart_pending(),
                );
            }
            quit_gate::CloseDecision::AskInstallGate => {
                api.prevent_close();
                let _ = window.emit_to(window.label(), quit_gate::INSTALL_GATE_EVENT, ());
            }
            quit_gate::CloseDecision::QuitUnanswered => {
                api.prevent_close();
                let _ = crate::project::append_app_log(
                    "Quitting without a save flush: the window did not answer the quit request"
                        .to_string(),
                );
                window.app_handle().exit(0);
            }
        }
    }
}

fn quick_capture_state() -> quick_capture::QuickCaptureState {
    let state = quick_capture::QuickCaptureState::default();
    quick_capture::note_launch_request(
        &state,
        std::env::args_os().map(|arg| arg.to_string_lossy().into_owned()),
    );
    state
}

pub(crate) fn frost_window<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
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
            let frosted = window_vibrancy::apply_acrylic(&target, Some((18, 18, 18, 125)));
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

fn prepare_main_window(app: &mut tauri::App) {
    use tauri::Manager;
    let hidden = quick_capture::background_launch(&std::env::args().collect::<Vec<_>>());
    if hidden {
        quick_capture::note_hidden_launch();
        #[cfg(target_os = "macos")]
        app.set_dock_visibility(false);
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if std::env::var("OLEAFLY_E2E_WINDOW").is_err() {
        #[cfg(target_os = "windows")]
        {
            let _ = window.set_decorations(false);
        }
        if !hidden {
            window_placement::apply(&window.as_ref().window());
        }
    }
    frost_window(&window);
}

fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    download_settings::load();
    app_usage::start();
    {
        use tauri::Emitter;
        let handle = app.handle().clone();
        project_availability::install_sink(Box::new(move |event| {
            let _ = handle.emit("project-availability", event);
        }));
        let handle = app.handle().clone();
        cloud::progress::install_sink(Box::new(move |progress| {
            let _ = handle.emit(cloud::progress::EVENT, progress);
        }));
        let handle = app.handle().clone();
        library_layout::install_sink(Box::new(move |revision| {
            let _ = handle.emit(library_layout::CHANGED_EVENT, revision);
        }));
    }
    program_locator::start_background_probe();
    acp::attach(app.handle()).map_err(std::io::Error::other)?;
    if let Some(shim) = program_locator::planned_cli_shim() {
        acp::set_cli_program(shim);
    }
    tauri::async_runtime::spawn_blocking(|| {
        match program_locator::refresh_cli_shim() {
            Ok(path) => acp::set_cli_program(path),
            Err(error) => {
                let _ = project::append_app_log(format!("oleafly command unavailable: {error}"));
            }
        }
        #[cfg(windows)]
        shell_command::refresh_installed_copy();
    });
    if let Err(error) = cua_driver::attach(app.handle()) {
        let _ = project::append_app_log(format!("desktop apps unavailable: {error}"));
    }
    agent::usage::attach_acp_usage(app.handle()).map_err(std::io::Error::other)?;
    {
        use tauri::Manager;
        let handle = app.handle().clone();
        research_tasks::attach(
            handle.state::<research_tasks::ResearchTaskState>().inner(),
            &handle,
        );
        agent::task_runtime::register_task_runtimes(app.handle()).map_err(std::io::Error::other)?;
        daemon_handoff::on_launch(
            &handle,
            std::sync::Arc::new(research_tasks::host::AppResearchHost::new(handle.clone())),
        );
        tauri::async_runtime::spawn(async move {
            let tasks = handle.state::<research_tasks::ResearchTaskState>();
            if let Err(error) =
                research_tasks::recover(tasks.inner(), handle.state::<AppState>().inner()).await
            {
                let _ = crate::project::append_app_log(format!(
                    "Research task recovery failed: {error}"
                ));
            }
        });
    }
    crate::stall_trace::mark_ui_thread();
    crate::stall_trace::start_watchdog();
    project_windows::register_existing(app.handle(), project_windows::MAIN_WINDOW);
    prepare_main_window(app);
    if restores_session(app) {
        project_windows::restore_session(app.handle());
    }
    #[cfg(feature = "e2e-testing")]
    {
        use tauri::Manager;
        app.add_capability(
            tauri::ipc::CapabilityBuilder::new("e2e-playwright")
                .window("main")
                .window("project-*")
                .window("preview")
                .window("preview-project-*")
                .permission("playwright:default")
                .permission("core:window:allow-set-size"),
        )?;
        // CI-parity window sizing: CI runner displays are smaller than
        // developer monitors, which pushes toolbar controls into the
        // overflow menu and exercises entirely different interaction
        // paths. OLEAFLY_E2E_WINDOW=WxH reproduces that locally.
        if let Ok(spec) = std::env::var("OLEAFLY_E2E_WINDOW") {
            if let Some((w, h)) = spec.split_once('x') {
                if let (Ok(w), Ok(h)) = (w.parse::<f64>(), h.parse::<f64>()) {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.set_size(tauri::LogicalSize::new(w, h));
                    }
                }
            }
        }
    }

    tauri::async_runtime::spawn_blocking(|| {
        if let Err(error) = crate::storage::retry_pending_checkpoint_cleanup() {
            eprintln!("Checkpoints cleanup retry failed: {error}");
            let _ = crate::project::append_app_log(format!(
                "Checkpoints cleanup retry failed: {error}"
            ));
        }
    });
    crate::collab::links::remember(crate::collab::links::links_in(std::env::args_os().skip(1)));
    crate::open_request::start(app.handle());
    crate::deep_link::start(app.handle());
    #[cfg(windows)]
    crate::system_integration::repair_at_launch();
    #[cfg(target_os = "linux")]
    crate::system_integration::install_launcher_at_launch(app.config().product_name.clone());
    tauri::async_runtime::spawn_blocking(crate::biber_toolchain::prune_stale_unpacks);
    tauri::async_runtime::spawn_blocking(crate::build_hygiene::evict_idle_linked_builds_at_startup);
    tauri::async_runtime::spawn_blocking(crate::linked_removal::purge_expired_removals_at_startup);
    tauri::async_runtime::spawn_blocking(crate::chat_trees::cleanup_at_startup);
    tauri::async_runtime::spawn_blocking(crate::overleaf::sweep_browser_profiles);
    tauri::async_runtime::spawn_blocking(crate::overleaf::sweep_import_staging);

    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(cfg) = crate::config::read_config() {
            if cfg.mcp_enabled {
                if let Err(e) = crate::mcp::start_configured(handle, cfg.mcp_port).await {
                    eprintln!("mcp: autostart failed: {e}");
                }
            } else if let Err(e) = crate::mcp::server::remove_discovery_file() {
                eprintln!("mcp: disabled-startup discovery cleanup failed: {e}");
                let _ = crate::project::append_app_log(format!(
                    "MCP disabled-startup discovery cleanup failed: {e}"
                ));
            }
        }
    });
    Ok(())
}

fn restores_session(app: &tauri::App) -> bool {
    use tauri::Manager;
    let args: Vec<String> = std::env::args().skip(1).collect();
    if quick_capture::background_launch(&args) || quick_capture::requested_in(&args) {
        return false;
    }
    if args
        .iter()
        .any(|arg| deep_link::is_deep_link_arg(arg) || collab::links::is_link(arg))
    {
        return false;
    }
    app.try_state::<open_request::OpenIntake>()
        .is_none_or(|intake| intake.pending_for(project_windows::MAIN_WINDOW).is_empty())
}

#[cfg(feature = "e2e-testing")]
fn e2e_localstorage_seed(var: &str) -> Option<serde_json::Value> {
    let seed = std::env::var(var).ok()?;
    let parsed: serde_json::Value =
        serde_json::from_str(&seed).unwrap_or_else(|_| panic!("{var} must be valid JSON"));
    assert!(parsed.is_object(), "{var} must be a JSON object");
    Some(parsed)
}

#[cfg(feature = "e2e-testing")]
fn e2e_boot_seed_script(
    every_load: &serde_json::Value,
    once_per_launch: &serde_json::Value,
    launch: &str,
) -> String {
    let launch = serde_json::Value::String(launch.to_owned());
    format!(
        "window.__OLEAFLY_E2E_BOOT__ = true; (() => {{ const apply = (seed) => {{ for (const [key, value] of Object.entries(seed)) {{ if (key.endsWith(\"*\")) {{ const prefix = key.slice(0, -1); for (let index = localStorage.length - 1; index >= 0; index -= 1) {{ const stored = localStorage.key(index); if (stored !== null && stored.startsWith(prefix)) localStorage.removeItem(stored); }} }} else if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }} }}; apply({every_load}); if (localStorage.getItem(\"oleafly.e2e.launch\") !== {launch}) {{ apply({once_per_launch}); localStorage.setItem(\"oleafly.e2e.launch\", {launch}); }} }})();"
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    oleafly_research::mcp::protocol::set_server_version(env!("CARGO_PKG_VERSION"));
    if let Some(code) = oleafly_sandbox::entry(research_compute::sandbox_config) {
        std::process::exit(code);
    }
    if let Some(config) = research_compute::sandbox_config() {
        oleafly_sandbox::configure(config);
    }
    if let Some(code) = oleafly_research::runs::supervisor::run_if_requested() {
        std::process::exit(code);
    }
    if research_mcp::stdio_bridge_requested() {
        std::process::exit(research_mcp::serve_stdio_bridge());
    }
    if daemon_handoff::daemon_requested(std::env::args_os()) {
        std::process::exit(daemon_handoff::serve_daemon());
    }
    if app_usage::uninstall_requested(std::env::args_os()) {
        app_usage::report_uninstall();
        std::process::exit(0);
    }
    let open_intake = open_request::OpenIntake::default();
    open_intake.enqueue(
        open_request::launch_targets(),
        open_request::OpenSource::Launch,
    );
    i18n::startup();
    app_usage::prepare();
    let mut context = tauri::generate_context!();
    if quick_capture::background_launch(&std::env::args().collect::<Vec<_>>()) {
        if let Some(main) = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|window| window.label == "main")
        {
            main.visible = false;
        }
    }
    let mut builder = tauri::Builder::default();
    if single_instance::enabled_for_this_launch() {
        builder = builder.plugin(single_instance::plugin());
    }
    if deep_link::enabled_for_this_launch() {
        builder = builder.plugin(tauri_plugin_deep_link::init());
    }
    builder = with_open_intake(builder, open_intake)
        .on_page_load(|webview, payload| {
            project_windows::on_page_load(webview, payload);
            terminal::on_page_load(webview, payload);
            dictation::on_page_load(webview, payload);
            folder_watch::on_page_load(webview, payload);
            user_actions::on_page_load(webview, payload);
            deep_link::on_page_load(webview, payload);
            web_process::on_page_load(webview, payload);
        })
        .manage(language_service::LanguageServiceState::default())
        .manage(web_process::RestoreAfterReload::default())
        .plugin(navigation_guard::plugin())
        .plugin(language_service::lifecycle_plugin())
        .plugin(terminal::lifecycle_plugin())
        .plugin(acp::lifecycle_plugin())
        .plugin(updater::lifecycle_plugin())
        .plugin(research_lifecycle::lifecycle_plugin())
        .plugin(typst_sync::lifecycle_plugin())
        .plugin(typst_watch::lifecycle_plugin())
        .plugin(latex_live::lifecycle_plugin())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init());

    // Lets AppKit, not Tauri's scale-converting resize, size the webviews
    // of the main, preview and update windows (issue #169).
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .plugin(native_drop::plugin())
            .plugin(webview_frame::plugin())
            .plugin(web_process::plugin())
            .on_web_content_process_terminate(web_process::on_web_content_process_terminate);
    }
    #[cfg(windows)]
    {
        builder = builder
            .plugin(native_drop::plugin())
            .plugin(webview_focus::plugin())
            .plugin(app_icon::plugin());
    }
    #[cfg(target_os = "linux")]
    {
        builder = builder
            .plugin(native_drop::plugin())
            .plugin(window_frame::plugin())
            .plugin(web_process::plugin())
            .plugin(app_icon::plugin());
    }

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .menu(menu::build)
            .on_menu_event(|app, event| menu::on_event(app, event.id().as_ref()));
    }

    #[cfg(desktop)]
    {
        if flatpak::app_id().is_none() {
            builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
        }
        builder = builder.plugin(tauri_plugin_process::init());
        if let Some(plugin) = quick_capture::plugin() {
            builder = builder.plugin(plugin);
        }
    }

    #[cfg(feature = "e2e-testing")]
    {
        let socket = std::env::var("TAURI_PLAYWRIGHT_SOCKET")
            .ok()
            .filter(|path| !path.is_empty());
        builder = builder.plugin(match socket {
            Some(path) => tauri_plugin_playwright::init_with_config(
                tauri_plugin_playwright::PluginConfig::default().socket_path(path),
            ),
            None => tauri_plugin_playwright::init(),
        });
        let every_load = e2e_localstorage_seed("OLEAFLY_E2E_BOOT_LOCALSTORAGE");
        let once_per_launch = e2e_localstorage_seed("OLEAFLY_E2E_LAUNCH_LOCALSTORAGE");
        if every_load.is_some() || once_per_launch.is_some() {
            let empty = serde_json::Value::Object(serde_json::Map::new());
            let launch = format!(
                "{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |elapsed| elapsed.as_nanos())
            );
            let script = e2e_boot_seed_script(
                every_load.as_ref().unwrap_or(&empty),
                once_per_launch.as_ref().unwrap_or(&empty),
                &launch,
            );
            builder = builder.plugin(
                tauri::plugin::Builder::<tauri::Wry, ()>::new("oleafly-e2e-boot-seed")
                    .js_init_script(script)
                    .build(),
            );
        }
    }

    builder
        .manage(AppState::default())
        .manage(updater::UpdateState::default())
        .manage(research_tasks::new_state())
        .manage(agent::AgentState::default())
        .manage(agent_exec::AgentExecState::default())
        .manage(agent_server::AgentServerState::default())
        .manage(mcp::server::McpState::default())
        .manage(mcp::client::McpClientState::default())
        .manage(native_drop::NativeDropState::default())
        .manage(zotero::commands::ZoteroState::default())
        .manage(collab::state::CollabState::for_app())
        .manage(deep_link::LinkInbox::default())
        .manage(quick_capture_state())
        .register_asynchronous_uri_scheme_protocol(
            artifact_frame::SCHEME,
            |_context, request, responder| responder.respond(artifact_frame::respond(&request)),
        )
        .on_window_event(on_window_event)
        .setup(setup_app)
        .invoke_handler(traced_commands(tauri::generate_handler![
            ad_hoc_conversion::convert_ad_hoc,
            typst_render::render_typst_snippet,
            notes_typst::notes_render_typst,
            notes_tikz::notes_render_tikz,
            artifact_frame::artifact_frame_open,
            artifact_frame::artifact_frame_close,
            artifact_frame::artifact_frame_runtime_url,
            typst_query::typst_document_insights,
            latex_format::format_latex_source,
            legacy_files::legacy_files_scan,
            legacy_files::legacy_file_preview,
            legacy_files::legacy_files_convert,
            language_tool::language_tool_check,
            language_tool::language_tool_status,
            typst_slide_notes::typst_slide_notes,
            arxiv_import::extract_arxiv_source,
            research_tasks::research_tasks_set_enabled,
            research_tasks::research_task_list,
            research_tasks::research_task_create,
            research_tasks::research_task_edit,
            research_tasks::research_task_start,
            research_tasks::research_task_cancel,
            research_tasks::research_task_retry,
            research_tasks::research_task_events,
            research_tasks::research_task_file_preview,
            research_tasks::research_task_artifact_preview,
            research_tasks::research_task_copy_artifact_to_note,
            research_tasks::research_task_apply,
            research_tasks::research_task_accept_result,
            research_tasks::research_task_delete,
            acp::commands::acp_catalog,
            acp::commands::acp_registry_search,
            acp::commands::acp_register,
            acp::commands::acp_remove_agent,
            acp::commands::acp_install,
            acp::commands::acp_start,
            acp::commands::acp_cancel_start,
            acp::commands::acp_reconnect,
            acp::commands::acp_prompt,
            acp::commands::acp_cancel,
            acp::commands::acp_disconnect,
            acp::commands::acp_authenticate,
            acp::commands::acp_set_model,
            acp::commands::acp_permission,
            acp::commands::acp_delegated_permission,
            acp::commands::acp_sessions,
            acp::commands::acp_snapshot,
            acp::commands::acp_events,
            acp::commands::acp_check_agent,
            acp::commands::acp_pick_agent_program,
            acp::commands::acp_set_agent_program,
            acp::commands::acp_session_export,
            acp::commands::acp_session_events_all,
            agent_turns::agent_turn_begin,
            agent_turns::agent_turn_finish,
            agent_turns::agent_turn_status,
            agent_turns::agent_turn_preview,
            agent_turns::agent_turn_revert,
            agent_turns::agent_turn_redo,
            agent_turns::agent_turn_revert_units,
            agent_turns::agent_turn_redo_units,
            chat_trees::chat_tree_create,
            chat_trees::chat_tree_list,
            chat_trees::chat_tree_set_conversation,
            chat_trees::chat_tree_changes,
            chat_trees::chat_tree_file,
            chat_trees::chat_tree_apply,
            chat_trees::chat_tree_resolve,
            chat_trees::chat_tree_discard,
            agent::agent_complete,
            agent::agent_warm,
            agent::agent_cancel,
            agent::agent_cancel_all,
            agent::agent_steer,
            agent::agent_subagents_stop,
            agent::agent_stream,
            agent::agent_run,
            agent::limits::agent_limits_get,
            agent::limits::agent_limits_set,
            agent::agent_tool_result,
            agent::agent_tool_waiting,
            agent::agent_tool_started,
            agent::agent_list_models,
            agent::agent_probe_model,
            agent::agent_web_search_ready,
            ai_model_metadata::agent_model_metadata_status,
            ai_model_metadata::agent_refresh_model_metadata,
            agent_server::agent_server_initialize,
            agent_server::agent_server_resolve_request,
            agent_server::agent_server_abandon_request,
            agent_server::agent_thread_read,
            agent_server::agent_thread_fork,
            agent_server::agent_thread_archive,
            agent_server::agent_thread_delete,
            agent_server::agent_thread_claim_prewarmed,
            agent_config::agent_multi_agent_config,
            commands::reload_views,
            commands::library_root,
            commands::display_homes,
            storage::library_storage_summary,
            storage::list_recycled_projects,
            storage::restore_recycled_project,
            storage::permanently_delete_recycled_project,
            checkpoints::checkpoint_list,
            checkpoints::checkpoint_set_label,
            checkpoints::checkpoint_stats,
            checkpoints::checkpoint_restore,
            checkpoints::checkpoint_delete,
            checkpoints::checkpoint_keep_latest,
            checkpoints::checkpoint_reset,
            checkpoints::checkpoint_verify,
            checkpoints::checkpoint_reveal_store,
            checkpoints::checkpoint_files,
            checkpoints::checkpoint_save_file,
            checkpoints::checkpoint_read_text,
            checkpoints::checkpoint_save,
            checkpoints::checkpoint_inspect,
            checkpoint_backup::checkpoint_export,
            checkpoint_backup::checkpoint_import,
            commands::app_version,
            browser_cookie_import::detect_browser_cookie_sources,
            browser_cookie_import::import_browser_cookies,
            protocol::backend_protocol_info,
            initial_state::initial_state,
            open_request::pending_open_requests,
            open_request::begin_open_session,
            open_request::prepare_open_request,
            open_request::discard_open_request,
            open_request::open_folder_request,
            open_request::pick_open_folder,
            open_request::debug_inject_open_request,
            deep_link::template_link_ready,
            system_integration::system_integration_status,
            system_integration::system_integration_set,
            system_integration::claim_quick_action_offer,
            system_integration::claim_default_apps_offer,
            shell_command::shell_command_status,
            shell_command::shell_command_install,
            shell_command::shell_command_uninstall,
            chunked::chunked_ack,
            chunked::read_app_log_chunked,
            logsafe::export_log_archive,
            logsafe::read_log_entries,
            logsafe::clear_logs,
            logsafe::reveal_app_log,
            logsafe::log_frontend_entry,
            logsafe::log_frontend_error,
            approvals::approvals_list,
            approvals::approvals_set,
            approvals::approvals_read_raw,
            approvals::approvals_write_raw,
            approvals::approvals_mode_get,
            approvals::approvals_mode_set,
            trust::project_trust_state,
            trust::trust_folder,
            trust::revoke_folder_trust,
            trust::debug_answer_next_confirmation,
            #[cfg(all(target_os = "macos", feature = "e2e-testing"))]
            webview_frame::debug_webview_frame,
            #[cfg(all(target_os = "macos", feature = "e2e-testing"))]
            web_process::macos_wk::debug_freeze_webview,
            web_process::web_process_note_location,
            web_process::web_process_take_restore,
            folder_status::project_folder_status,
            skills::skills_list,
            skills::skills_add,
            skills::skills_create,
            skills::preview_skill_id,
            skills::skills_update,
            skills::skills_validate,
            skills::skills_set_enabled,
            skills::skills_set_project_enabled,
            skills::skills_remove,
            skills::skills_read_file,
            skills::skills_update_builtin,
            skills_catalog::skills_catalog,
            skills_catalog::skills_install,
            skills_catalog::skills_uninstall,
            skills_share::skills_share_targets,
            skills_share::skills_share_sync,
            library_db::chats_search,
            library_db::usage_summary,
            app_usage::app_usage_catalog,
            app_usage::app_usage_events,
            app_usage::app_usage_record,
            usage_report::usage_report_query,
            research_workspace::get_research_workspace,
            research_workspace::add_research_root,
            research_workspace::update_research_root,
            research_workspace::remove_research_root,
            research_workspace::list_research_root_files,
            research_workspace::read_research_root_file,
            research_workspace::write_research_root_file,
            research_workspace::research_root_capabilities,
            research_workspace::research_root_health,
            research_workspace::preview_research_project,
            research_workspace::create_research_project,
            library_db::budget_get_cmd,
            library_db::budget_set_cmd,
            terminal::term_open,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_kill,
            menu::set_dock_shortcut_accelerators,
            menu::set_native_shortcuts_paused,
            menu::set_recent_projects,
            i18n::set_ui_locale,
            i18n::get_ui_locale,
            app_icon::app_icon_set,
            agent_exec::agent_exec_cwd,
            agent_exec::agent_exec_authorize,
            agent_exec::agent_exec_register_external,
            agent_exec::agent_exec,
            commands::project_engine,
            language_service::language_service_start,
            language_service::language_service_send,
            language_service::language_service_stop,
            language_service::language_service_status,
            language_service::language_service_install,
            language_service::language_service_install_status,
            updater::update_route,
            updater::open_software_center,
            updater::download_update,
            updater::install_update,
            updater::confirm_update_install,
            updater::settle_update_work,
            commands::compile_project,
            commands::cancel_compile,
            commands::clear_build_dir,
            commands::read_compiled_pdf,
            commands::read_compiled_page,
            commands::compiled_output_path,
            commands::read_build_artifact,
            commands::validate_compile_fingerprint,
            commands::compile_isolated,
            commands::cancel_isolated_compile,
            commands::read_isolated_pdf,
            commands::read_project_bytes,
            commands::read_note_file,
            commands::write_project_bytes,
            commands::write_bytes_file,
            commands::export_project_image,
            cloud::commands::cloud_state,
            cloud::commands::cloud_details,
            cloud::commands::cloud_providers,
            cloud::commands::cloud_connect_begin,
            cloud::commands::cloud_connect_credentials,
            cloud::commands::cloud_connect_wait,
            cloud::commands::cloud_connect_paste,
            cloud::commands::cloud_connect_cancel,
            cloud::commands::cloud_disconnect,
            cloud::commands::cloud_set_enabled,
            cloud::commands::cloud_set_device_name,
            cloud::commands::cloud_sync_now,
            cloud::commands::cloud_project_set_mode,
            cloud::commands::cloud_project_resolve_hold,
            cloud::commands::cloud_project_remove,
            cloud::commands::cloud_project_replace_remote,
            cloud::commands::cloud_project_dismiss_conflicts,
            cloud::commands::cloud_remove_remote,
            cloud::commands::cloud_download_project,
            cloud::commands::cloud_settings_sync,
            cloud::commands::cloud_settings_download,
            cloud::commands::cloud_settings_applied,
            cloud::commands::cloud_settings_defer,
            cloud::commands::cloud_wait_for_changes,
            cloud::commands::cloud_settings_keep_local,
            cloud::commands::cloud_layout_sync,
            collab::commands::collab_servers_list,
            collab::commands::collab_server_probe,
            collab::commands::collab_server_sign_in,
            collab::commands::collab_server_sign_in_cancel,
            collab::commands::collab_server_code_sign_in,
            collab::commands::collab_server_sign_out,
            collab::commands::collab_server_remove,
            collab::commands::collab_server_devices,
            collab::commands::collab_server_sign_out_device,
            collab::commands::collab_server_test,
            collab::commands::collab_server_refresh,
            collab::commands::collab_admin_members,
            collab::commands::collab_admin_member_devices,
            collab::commands::collab_admin_patch_member,
            collab::commands::collab_admin_remove_member,
            collab::commands::collab_admin_sign_out_device,
            collab::commands::collab_admin_allowlist,
            collab::commands::collab_admin_add_allowlist,
            collab::commands::collab_admin_remove_allowlist,
            collab::commands::collab_admin_domain_rules,
            collab::commands::collab_admin_add_domain_rule,
            collab::commands::collab_admin_remove_domain_rule,
            collab::commands::collab_admin_settings,
            collab::commands::collab_admin_patch_settings,
            collab::commands::collab_admin_security_log,
            collab::email::collab_admin_email_status,
            collab::email::collab_admin_email_test,
            collab::email::collab_email_preferences,
            collab::email::collab_set_email_preferences,
            collab::console::collab_admin_overview,
            collab::console::collab_admin_projects,
            collab::console::collab_admin_archive_project,
            collab::console::collab_admin_unarchive_project,
            collab::console::collab_admin_new_owners,
            collab::console::collab_admin_reassign_project,
            collab::guests::collab_guest_invitations,
            collab::guests::collab_guest_invite,
            collab::guests::collab_guest_invitation_revoke,
            collab::guests::collab_admin_guest_invitations,
            collab::guests::collab_admin_guest_approve,
            collab::guests::collab_admin_guest_decline,
            collab::guests::collab_admin_guest_revoke,
            collab::published::collab_published_notes,
            collab::published::collab_publish_note,
            collab::published::collab_unpublish_note,
            collab::published::collab_admin_published_notes,
            collab::published::collab_admin_set_note_taken_down,
            collab::share::collab_share_info,
            collab::share::collab_share_check,
            collab::share::collab_share_project,
            collab::share::collab_project_summary,
            collab::share::collab_members_list,
            collab::share::collab_member_set,
            collab::share::collab_member_remove,
            collab::share::collab_transfer_ownership,
            collab::share::collab_people_search,
            collab::share::collab_link_sharing_set,
            collab::share::collab_stop_sharing,
            collab::share::collab_leave_project,
            collab::share::collab_shared_with_me,
            collab::share::collab_join_project,
            collab::joining::collab_join_cancel,
            collab::share::collab_open_link,
            collab::share::collab_link_preview,
            collab::live::commands::collab_live_start,
            collab::live::overleaf::commands::overleaf_live_start,
            collab::live::overleaf::commands::overleaf_live_stop,
            collab::live::overleaf::commands::overleaf_live_pause,
            collab::live::overleaf::commands::overleaf_live_project,
            collab::live::overleaf::commands::overleaf_live_resume,
            collab::live::overleaf::commands::overleaf_live_unlink,
            collab::live::overleaf::notices::overleaf_live_resolve,
            collab::live::overleaf::notices::overleaf_live_retry,
            collab::live::overleaf::notices::overleaf_live_keep_copy,
            collab::live::overleaf::notices::overleaf_live_connection_details,
            collab::live::overleaf::commands::overleaf_live_members,
            collab::live::overleaf::settings::overleaf_live_settings,
            collab::live::overleaf::settings::overleaf_live_set_setting,
            collab::live::overleaf::commands::overleaf_live_delete,
            collab::live::overleaf::commands::overleaf_live_restore,
            collab::live::overleaf::commands::overleaf_live_refresh_linked,
            collab::live::overleaf::commands::overleaf_live_learned_words,
            collab::live::overleaf::commands::overleaf_live_learn_words,
            collab::live::commands::collab_live_stop,
            collab::live::commands::collab_live_flush,
            collab::live::commands::collab_live_reconnect_now,
            collab::live::commands::collab_doc_open,
            collab::live::commands::collab_doc_change,
            collab::live::commands::collab_doc_close,
            collab::live::commands::collab_presence_set,
            collab::live::commands::collab_presence_activity,
            collab::live::commands::collab_presence_leave,
            collab::live::commands::collab_sync_resume,
            collab::live::write::collab_write_text,
            collab::live::uploads::collab_upload_list,
            collab::live::uploads::collab_upload_retry,
            collab::live::uploads::collab_upload_dismiss,
            collab::live::local_copy::collab_local_copy_offer,
            collab::live::local_copy::collab_local_copy_bring_in,
            collab::live::local_copy::collab_local_copy_decline,
            collab::review::collab_merge_review,
            collab::tree::collab_trash_list,
            collab::tree::collab_trash_restore,
            collab::tree::collab_tree_clashes,
            collab::tree::collab_live_removed_list,
            collab::tree::collab_live_removed_dismiss,
            collab::links::collab_pending_links,
            collab::access_log::collab_access_log_status,
            collab::access_log::collab_access_log_set_enabled,
            collab::access_log::collab_access_log_page,
            collab::comments::collab_comments_status,
            collab::comments::collab_comments_set_enabled,
            collab::comments::collab_comment_thread_list,
            collab::comments::collab_comment_counts,
            collab::comments::collab_comment_file_path,
            collab::comments::collab_comment_create,
            collab::comments::collab_comment_reply,
            collab::comments::collab_comment_edit,
            collab::comments::collab_comment_delete,
            collab::comments::collab_comment_resolve,
            collab::comments::collab_comment_reopen,
            collab::comments::collab_comment_react,
            collab::comments::collab_comment_remove,
            collab::comments::collab_comment_thread_delete,
            collab::suggesting::collab_edit_mode_get,
            collab::suggesting::collab_edit_mode_set,
            collab::suggesting::collab_suggestion_list,
            collab::suggesting::collab_suggestion_counts,
            collab::suggesting::collab_suggestion_accept,
            collab::suggesting::collab_suggestion_reject,
            collab::suggesting::collab_suggestion_withdraw,
            collab::suggesting::collab_suggestion_accept_file,
            collab::suggesting::collab_suggestion_reject_file,
            collab::suggesting::collab_suggestion_reply,
            collab::chat::collab_chat_status,
            collab::chat::collab_chat_list,
            collab::chat::collab_chat_send,
            collab::chat::collab_chat_edit,
            collab::chat::collab_chat_delete,
            collab::chat::collab_chat_react,
            collab::chat::collab_chat_clear,
            collab::history::collab_history_list,
            collab::history::collab_history_file,
            collab::history::collab_history_changed_files,
            collab::history::collab_history_restore,
            collab::history::collab_version_name,
            collab::history::collab_version_unname,
            collab::history::collab_history_status,
            collab::history::collab_history_zip,
            collab::output::collab_output_info,
            community::discord_community_stats,
            release_notes::release_notes_page,
            ollama::ollama_list_models,
            ollama::ollama_installed,
            ollama::ollama_start,
            synctex::synctex_forward,
            synctex::synctex_forward_lines,
            synctex::synctex_inverse,
            synctex::synctex_map_line,
            typst_sync::typst_sync_forward,
            typst_sync::typst_sync_forward_lines,
            typst_sync::typst_sync_inverse,
            typst_sync::typst_sync_stop,
            project::list_files,
            project::list_file_tree,
            project::existing_project_files,
            folder_watch::watch_project_folder,
            folder_watch::unwatch_project_folder,
            project::read_file,
            project_sources::read_project_sources,
            project_file_sizes::project_file_sizes,
            document_stats::document_stats,
            rag::rag_retrieve,
            project::project_mutation_generation,
            project::write_file,
            project::create_file,
            project::delete_file,
            project::rename_file,
            project::copy_file,
            project::import_paths_into_project,
            native_drop::take_dropped_paths,
            native_drop::read_dropped_file,
            project::save_file_base64,
            project::read_file_base64,
            project::read_picked_file_base64,
            project::pick_table_import_file,
            settings_file::pick_settings_file,
            project::register_picked_file_for_e2e,
            path_grants::pick_open_paths,
            path_grants::pick_save_path,
            path_grants::grant_test_open_paths,
            path_grants::grant_test_save_path,
            logsafe::append_app_log,
            project::read_app_log,
            project::has_pandoc,
            project::download_pandoc,
            latex_engine::latex_engine_info,
            latex_engine::set_phitex_enabled,
            latex_engine::tinytex_install_state,
            latex_engine::confirm_quit_during_install,
            quit_gate::confirm_quit_flush,
            quit_gate::cancel_quit_flush,
            quit_gate::request_app_quit,
            quit_gate::confirm_window_close,
            quit_gate::cancel_window_close,
            quit_gate::window_answers_close,
            project_windows::window_claim_project,
            project_windows::window_settle_project,
            project_windows::window_take_launch,
            project_windows::window_open_file,
            project_windows::window_lead,
            project_windows::window_open_new,
            tex_distro::tex_distributions,
            tex_distro::set_tex_distribution,
            tex_distro::set_custom_tex_folder,
            download_settings::get_download_settings,
            download_settings::set_download_settings,
            latex_engine::has_tagging_engine,
            latex_engine::install_tinytex,
            latex_engine::cancel_tinytex_install,
            latex_engine::delete_tinytex,
            latex_engine::tlmgr_installed,
            latex_engine::packages::tlmgr_search,
            latex_engine::packages::tlmgr_install_missing,
            latex_package_index::latex_package_index,
            latex_engine::tlmgr_install,
            latex_engine::tlmgr_remove,
            latex_engine::compile_tagged,
            citation::fetch_doi_bibtex,
            citation::fetch_arxiv,
            citation::fetch_isbn_bibtex,
            citation::fetch_pmid_bibtex,
            citation::crossref_search,
            arxiv_import::import_arxiv_eprint,
            bib_clean::clean_bibtex_library,
            stats::stats_p_value,
            stats::stats_sample_size,
            stats::stats_confidence_interval,
            literature::literature_search,
            literature::literature_arxiv_lookup,
            connectors::connector_key_saved,
            connectors::set_connector_key,
            agent::web::web_search_provider,
            agent::web::set_web_search_provider,
            zotero::zotero_verify,
            zotero::zotero_library_bibtex,
            zotero::commands::zotero_library_status,
            zotero::commands::zotero_library_sync,
            zotero::commands::zotero_library_test,
            zotero::commands::zotero_library_search,
            zotero::commands::zotero_library_lookup,
            zotero::commands::zotero_library_keys,
            zotero::commands::zotero_library_items,
            zotero::commands::zotero_library_export,
            zotero::commands::zotero_library_set_enabled,
            zotero::commands::zotero_web_account,
            zotero::commands::zotero_web_connect,
            zotero::commands::zotero_web_disconnect,
            zotero::commands::zotero_project_links,
            zotero::commands::zotero_update_project_links,
            project::set_main_doc,
            project::main_document_candidates,
            project::set_project_engine,
            typst_toolchain::typst_toolchain_status,
            typst_toolchain::install_typst_version,
            typst_toolchain::remove_typst_version,
            typst_toolchain::remove_unused_tinymist_downloads,
            typst_toolchain::set_default_typst_version,
            typst_toolchain::set_project_typst_version,
            notebook_toolchain::notebook_toolchain_status,
            notebook_toolchain::install_notebook_tool,
            notebook_toolchain::remove_notebook_tool,
            notebook_toolchain::open_compiled_html,
            notebook_toolchain::runtimes::install_language_runtime,
            notebook_toolchain::runtimes::install_r_packages,
            notebook_toolchain::runtimes::install_python_packages,
            notebook_toolchain::runtimes::recheck_notebook_toolchain,
            html_preview::compiled_html_preview_url,
            html_preview::project_html_preview_url,
            typst_sync::live::typst_live_start,
            typst_sync::live::typst_live_edit,
            typst_sync::live::typst_live_stop,
            typst_sync::live::typst_live_page_of,
            typst_sync::live::typst_live_source_of,
            typst_watch::typst_watch_start,
            typst_watch::typst_watch_compile,
            typst_watch::typst_watch_stop,
            latex_live::toolchain::latex_live_status,
            latex_live::toolchain::latex_live_install,
            latex_live::toolchain::latex_live_remove,
            latex_live::latex_live_start,
            latex_live::latex_live_compile,
            latex_live::latex_live_finish,
            latex_live::latex_live_pass,
            latex_live::latex_live_draw,
            latex_live::latex_live_text,
            latex_live::latex_live_cancel,
            latex_live::latex_live_stop,
            latex_live::latex_live_page_of,
            latex_live::latex_live_source_of,
            typst_upgrade::typst_upgrade_check,
            pdf_viewer::open_in_pdf_viewer,
            pdf_viewer::pdf_viewers,
            latex_build::set_latex_build,
            latex_build::set_latex_recipe,
            typst_options::typst_project_options,
            typst_options::set_typst_project_options,
            typst_options::typst_project_fonts,
            typst_options::typst_glyph_coverage,
            system_fonts::list_system_fonts,
            typst_export::export_typst_document,
            typst_packages::typst_universe_index,
            typst_packages::typst_package_settings,
            typst_packages::set_typst_vendor_packages,
            typst_packages::vendor_typst_packages,
            typst_forms::typst_form_catalog,
            project::set_project_shell_escape,
            project::record_project_tex_spec,
            project::set_default_latex_engine,
            project::project_tex_status,
            project::import_overleaf_project,
            library_archive::list_archive_projects,
            library_archive::import_archive_projects,
            overleaf::overleaf_status,
            overleaf::overleaf_use_account,
            overleaf::overleaf_sign_ins,
            overleaf::overleaf_sign_in,
            overleaf::overleaf_sign_out,
            overleaf::overleaf_list_projects,
            overleaf::overleaf_import_projects,
            overleaf::overleaf_open_live,
            overleaf::create::overleaf_create_from_local,
            overleaf::links::overleaf_link_preview,
            overleaf::links::overleaf_link_join,
            overleaf::links::overleaf_invite_accept,
            overleaf::template::overleaf_template_details,
            overleaf::template::overleaf_template_pdf,
            overleaf::template::overleaf_import_template,
            overleaf::template::overleaf_save_project_as_template,
            overleaf::overleaf_sync_status,
            overleaf::overleaf_sync_link,
            overleaf::overleaf_sync_now,
            overleaf::overleaf_sync_check,
            overleaf::overleaf_sync_unlink,
            overleaf::overleaf_sync_set_auto,
            overleaf::overleaf_git_token_status,
            overleaf::overleaf_git_token_set,
            overleaf::overleaf_git_token_clear,
            project::set_project_color,
            project::rename_project,
            project::open_devtools,
            project::get_project,
            project::project_compile_folder,
            project::project_manifest_home,
            project::save_project_settings_to_folder,
            project::list_projects,
            library_archive::export_library_zip,
            library_layout::library_layout_load,
            library_layout::library_layout_save,
            project_availability::probe_project_availability,
            linked_removal::remove_linked_project,
            linked_copy::copy_linked_into_library,
            linked_copy::cancel_copy_into_library,
            project_rebind::locate_project_folder,
            project_rebind::adopt_replaced_folder,
            buffer_copy::save_open_buffers_copy,
            project::create_project,
            project::create_project_from_pdf_conversion,
            project::create_project_from_ad_hoc,
            project::create_typst_project,
            project::create_markdown_project,
            project::create_image_project,
            project::create_diagram_project,
            project::create_note_project,
            project::note_import_file,
            note_links::note_links,
            note_search::note_search,
            note_search::note_tags,
            note_tasks::note_tasks,
            text_search::text_search,
            note_facts::note_facts,
            note_index::notes_release_caches,
            note_video::note_video_frame_origin,
            note_link_preview::note_link_preview,
            note_x_post::note_x_post,
            note_vault::notes_import_folder,
            note_vault::notes_import_cancel,
            note_vault::notes_export_folder,
            project::set_note_related_project,
            project::get_or_create_scratch_project,
            project::save_figure_to_cache,
            templates::list_templates,
            templates::template_preview,
            project::create_project_from_template,
            project::create_project_from_docx,
            project::import_document,
            assets::list_font_components,
            assets::install_font_component,
            assets::remove_font_component,
            assets::add_font_pack_to_project,
            assets::download_all_fonts,
            assets::template_prerequisites,
            assets::ensure_template_assets,
            project::set_project_dictionary_locale,
            project::reset_project_dictionary_locale_on_device,
            project::set_project_writing_settings,
            dictionaries::list_dictionaries,
            dictionaries::install_dictionary,
            dictionaries::remove_dictionary,
            dictionaries::read_dictionary,
            thesaurus::word_synonyms,
            thesaurus::add_thesaurus,
            dictation::dictation_status,
            dictation::dictation_models,
            dictation::dictation_download_model,
            dictation::dictation_cancel_download,
            dictation::dictation_remove_model,
            dictation::dictation_devices,
            dictation::dictation_start,
            dictation::dictation_stop,
            dictation::dictation_cancel,
            dictation::dictation_open_privacy_settings,
            snippets::snippets_list,
            snippets::project_snippets_list,
            snippets::snippets_write,
            user_actions::actions_list,
            user_actions::actions_write,
            user_actions::actions_folders,
            user_actions::actions_file_stamp,
            user_actions::actions_open_pdf,
            user_actions::actions_locate,
            user_actions::actions_pick_import_file,
            user_actions::actions_run_step,
            user_actions::actions_stop,
            template_packs::list_template_packs,
            template_packs::refresh_pack_catalog,
            template_packs::pack_index,
            template_packs::install_template_pack,
            template_packs::install_pack_template,
            template_packs::remove_template_pack,
            templates::save_custom_template,
            templates::delete_custom_template,
            custom_templates::import_template_from_path,
            custom_templates::save_project_as_template,
            deadlines::read_deadlines,
            deadlines::refresh_deadlines,
            project::export_pdf,
            pdf_annotations::pdf_annotations_list,
            pdf_annotations::pdf_annotations_add,
            pdf_annotations::pdf_annotations_update,
            pdf_annotations::pdf_annotations_delete,
            pdf_annotated::pdf_annotations_export,
            pdf_review::pdf_review_enable,
            pdf_review::pdf_review_stored,
            pdf_review::pdf_review_read_stored,
            pdf_review::pdf_review_keep_before,
            child_windows::child_window_settle,
            child_windows::preview_window_reopen,
            child_windows::keep_above::preview_keep_above,
            child_windows::keep_above::preview_owner_covered,
            pdf_review::pdf_review_read_before,
            pdf_review::pdf_review_forward,
            pdf_review::pdf_review_build,
            pdf_review::pdf_review_decisions,
            pdf_review::pdf_review_decide,
            pdf_sync::pdf_sync_status,
            pdf_sync::pdf_sync_set,
            pdf_sync::pdf_sync_set_default,
            pdf_sync::pdf_sync_projects,
            pdf_sync::pdf_sync_apply_to_projects,
            pdf_sync::pdf_sync_note_saved,
            project::export_document,
            project::render_notebook_pdf,
            project::search_docs,
            project::search_project,
            project::download_project_zip,
            project::duplicate_project,
            project::clear_build_cache,
            project::recycle_project,
            commands::reveal_in_dir,
            commands::reveal_project,
            commands::project_file_path,
            config::redacted_secret_marker,
            config::get_config,
            config::set_config,
            config::seed_starter_personas,
            config::set_ai_model_favorites,
            config::claim_starter_note,
            mcp::mcp_begin_renderer_session,
            mcp::mcp_renderer_heartbeat,
            mcp::mcp_end_renderer_session,
            mcp::mcp_register_tools,
            mcp::mcp_set_active_project,
            mcp::mcp_tool_result,
            mcp::mcp_status,
            mcp::mcp_set_enabled,
            mcp::mcp_restart_server,
            mcp::mcp_connection_info,
            mcp::mcp_regenerate_token,
            mcp::client::mcp_servers_list,
            mcp::client::mcp_server_add,
            mcp::client::mcp_adopt_alphaxiv_key,
            mcp::client::mcp_server_update,
            mcp::client::mcp_server_update_validated,
            mcp::client::mcp_server_remove,
            mcp::client::mcp_server_set_enabled,
            mcp::client::mcp_server_validate,
            mcp::source_import::mcp_import_source,
            mcp::registry::mcp_registry_search,
            mcp::client::mcp_agent_tools_list,
            mcp::client::mcp_agent_tool_authorize,
            mcp::client::mcp_agent_tool_call,
            chats::load_project_chats,
            chats::save_project_chats,
            git::git_is_initialized,
            git::git_initialize,
            git::git_prepare_publish,
            git::git_publish_preflight,
            git::git_log,
            git::git_restore,
            git::git_set_remote,
            git::git_remove_remote,
            git::git_get_remote,
            git::git_remote_credentials_need_cleanup,
            git::git_clean_remote_credentials,
            git::git_current_branch,
            git::git_ahead_behind,
            git::git_workspace_snapshot,
            git::git_fetch,
            git::git_push,
            git::git_pull,
            git::git_status,
            git::git_diff,
            git::git_discard,
            git::git_discard_paths,
            git::git_head_oid,
            git::git_stage,
            git::git_stage_paths,
            git::git_unstage,
            git::git_unstage_paths,
            git::git_stage_all,
            git::git_unstage_all,
            git::git_commit,
            git::git_commit_amend,
            git::git_create_branch,
            git::git_checkout_branch,
            git::git_stash_push,
            git::git_stash_pop,
            git::git_resolve_conflict,
            git::git_continue_merge,
            git::git_abort_merge,
            git::git_show,
            attachments::attachment_put,
            attachments::attachment_put_text,
            attachments::attachment_read,
            attachments::attachment_meta,
            attachments::attachment_gc,
            agent::usage::agent_provider_credit,
            chats::chats_load,
            chats::chat_read,
            chats::chat_save,
            chats::chat_delete,
            agent_server::agent_thread_rollback,
            citation::verify_citation,
            skills::skills_replace_with_builtin,
            literature::literature_search_all,
            research_tasks::research_task_plan,
            research_tasks::research_task_approve_plan,
            research_tasks::research_task_send_feedback,
            research_tasks::research_task_run_cancel,
            research_tasks::research_task_run_log,
            research_tasks::research_task_attention,
            research_tasks::research_notification_permission,
            research_tasks::research_task_approvals,
            research_tasks::research_task_approval_decide,
            research_tasks::research_task_evidence_refresh,
            research_tasks::research_task_progress,
            research_tasks::research_task_session,
            research_tasks::research_task_watch,
            research_tasks::pdf_text::research_pdf_text_fetch,
            research_tasks::pdf_text::research_pdf_text_result,
            acp::commands::acp_preferences,
            acp::commands::acp_set_preferences,
            acp::commands::acp_agent_preferences,
            acp::commands::acp_set_agent_preference,
            acp::cli_updates::acp_agent_updates,
            acp::cli_updates::acp_update_agent,
            acp::commands::acp_provider_choices,
            acp::commands::acp_buffer_reply,
            acp::commands::acp_set_config_option,
            acp::commands::acp_set_mode,
            acp::commands::acp_set_launch_options,
            acp::commands::acp_refresh_models,
            acp::commands::acp_refresh_plan_usage,
            acp::commands::acp_sign_in_command,
            acp::commands::acp_logout,
            acp::commands::acp_elicitation_respond,
            acp::commands::acp_steer,
            acp::commands::acp_session_rename,
            acp::commands::acp_session_delete,
            acp::commands::acp_agent_sessions,
            acp::commands::acp_session_import,
            acp::commands::acp_fork,
            acp::commands::acp_commit_turn,
            acp::commands::acp_hermes_settings,
            acp::commands::acp_set_hermes_settings,
            acp::commands::acp_hermes_status,
            acp::commands::acp_hermes_set_option,
            acp::commands::acp_test_remote_hermes,
            terminal::term_shells,
            terminal::external::external_terminals,
            terminal::external::open_external_terminal,
            terminal::term_ack,
            terminal::term_foreground,
            terminal::term_list,
            terminal::term_spawn,
            terminal::term_attach,
            terminal::term_detach,
            forge::public_stats::gh_public_repo_stats,
            forge::commands::forge_accounts_list,
            forge::commands::forge_detect,
            forge::commands::forge_sign_in_token,
            forge::commands::forge_device_start,
            forge::commands::forge_device_poll,
            forge::commands::forge_device_cancel,
            forge::commands::forge_sign_out,
            forge::commands::forge_set_ca_file,
            forge::commands::forge_validate,
            forge::commands::forge_list_repos,
            forge::commands::forge_create_repo,
            forge::import::forge_import_repo,
            git::git_clone_project,
            config::set_ai_tools_model,
            ollama::ollama_list_model_details,
            mathpix::mathpix_key_status,
            mathpix::mathpix_save_keys,
            mathpix::mathpix_clear_keys,
            mathpix::mathpix_text,
            mathpix::mathpix_text_cancel,
            mathpix::mathpix_pdf_upload,
            mathpix::mathpix_pdf_wait,
            mathpix::mathpix_pdf_cancel,
            overleaf::overleaf_sign_in_with_app_cookies,
            overleaf::overleaf_sign_in_browsers,
            overleaf::overleaf_browser_icons,
            overleaf::overleaf_sign_in_with_browser,
            cua_driver::commands::cua_driver_status,
            cua_driver::commands::cua_driver_settings_set,
            cua_driver::commands::cua_driver_installed_apps,
            cua_driver::commands::cua_driver_app_icons,
            cua_driver::commands::cua_driver_pick_app,
            cua_driver::commands::cua_driver_test,
            cua_driver::commands::cua_driver_tool_spec,
            research_compute::research_compute_settings,
            research_compute::research_compute_target_save,
            research_compute::research_compute_target_remove,
            research_compute::research_compute_ssh_hosts,
            research_compute::research_compute_target_test,
            research_compute::research_compute_trust_host_key,
            research_compute::research_compute_forget_host_key,
            research_compute::research_sandbox_status,
            research_compute::research_sandbox_set_windows,
            research_compute::research_sandbox_remove_access,
            research_compute::research_sandbox_check,
            daemon_handoff::background_helper_status,
            daemon_handoff::background_helper_stop,
            daemon_handoff::background_helper_set_login_item,
            daemon_handoff::background_helper_reveal_log,
            daemon_handoff::background_tasks_set_enabled,
            daemon_handoff::research_task_set_keep_running,
            cloud::backup_commands::cloud_backup_state,
            cloud::backup_commands::cloud_backup_set_settings,
            cloud::backup_commands::cloud_backup_run,
            cloud::backup_commands::cloud_backup_list,
            cloud::backup_commands::cloud_backup_entries,
            cloud::backup_commands::cloud_backup_restore,
            quick_capture::quick_capture_configure,
            quick_capture::quick_capture_open,
            quick_capture::quick_capture_window_buttons,
            quick_capture::quick_capture_open_notes,
        ]))
        .build(context)
        .expect("error while running Oleafly")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = event
            {
                project_windows::reveal_current(app);
            }
            if let tauri::RunEvent::ExitRequested { .. } = event {
                window_placement::settle(app);
                project_windows::freeze();
            }
            if let tauri::RunEvent::Exit = event {
                window_placement::flush();
                app_usage::shutdown();
                user_actions::stop_all_for_quit();
                collab::live::finish_for_quit(collab::live::QUIT_WAIT);
                cua_driver::shutdown_for_quit(std::time::Duration::from_millis(1500));
                quit_gate::on_app_exit();
            }
        });
}
