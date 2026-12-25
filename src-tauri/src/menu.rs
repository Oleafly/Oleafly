#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::sync::{Mutex, PoisonError};

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::i18n::t;
#[cfg(not(target_os = "windows"))]
use crate::i18n::t_with;

const OPEN_RECENT_PREFIX: &str = "open_recent:";
const OPEN_RECENT_MENU: &str = "open_recent_menu";
const FILE_MENU: &str = "file_menu";
const OPEN_FOLDER_ITEM: &str = "open_folder";
const OPEN_FOLDER_ACCELERATOR: &str = "CmdOrCtrl+Shift+O";
const NEW_WINDOW_ITEM: &str = "new_window";
const NEW_WINDOW_ACCELERATOR: &str = "CmdOrCtrl+Shift+N";
const OPEN_FOLDER_NEW_WINDOW_ITEM: &str = "open_folder_new_window";
const RECENT_LIMIT: usize = 10;
const VIEW_MENU: &str = "view_menu";
const TERMINAL_ACCELERATOR: &str = "Ctrl+`";
#[cfg(target_os = "macos")]
const ZEN_ACCELERATOR: &str = "Cmd+Ctrl+Shift+F";
#[cfg(not(target_os = "macos"))]
const ZEN_ACCELERATOR: &str = "Shift+F11";
const QUIT_ACCELERATOR: &str = "CmdOrCtrl+Q";
const APP_MENU: &str = "app_menu";
const QUIT_ITEM: &str = "quit_app";
const SETTINGS_ITEM: &str = "open_settings";
const SETTINGS_ACCELERATOR: &str = "CmdOrCtrl+,";
const SETTINGS_EVENT: &str = "settings:open";
const RELOAD_VIEWS_EVENT: &str = "menu://reload-views";
const TOGGLE_TERMINAL_ITEM: &str = "toggle_terminal";
const TOGGLE_ZEN_ITEM: &str = "toggle_zen_mode";

static RECENT_PROJECTS: Mutex<Vec<RecentProject>> = Mutex::new(Vec::new());
static SHORTCUT_ACCELERATORS: Mutex<Option<ShortcutAccelerators>> = Mutex::new(None);

#[derive(Clone, Debug, PartialEq, Eq)]
struct ShortcutAccelerators {
    terminal: String,
    open_folder: String,
    zen_mode: String,
    settings: String,
    new_window: String,
}

fn shortcut_accelerators() -> ShortcutAccelerators {
    SHORTCUT_ACCELERATORS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
        .unwrap_or_else(|| ShortcutAccelerators {
            terminal: TERMINAL_ACCELERATOR.to_owned(),
            open_folder: OPEN_FOLDER_ACCELERATOR.to_owned(),
            zen_mode: ZEN_ACCELERATOR.to_owned(),
            settings: SETTINGS_ACCELERATOR.to_owned(),
            new_window: NEW_WINDOW_ACCELERATOR.to_owned(),
        })
}

fn remember_shortcut_accelerators(
    terminal: &str,
    open_folder: Option<&str>,
    zen_mode: Option<&str>,
    settings: Option<&str>,
    new_window: Option<&str>,
) {
    let current = shortcut_accelerators();
    *SHORTCUT_ACCELERATORS
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = Some(ShortcutAccelerators {
        terminal: terminal.to_owned(),
        open_folder: open_folder.map_or(current.open_folder, str::to_owned),
        zen_mode: zen_mode.map_or(current.zen_mode, str::to_owned),
        settings: settings.map_or(current.settings, str::to_owned),
        new_window: new_window.map_or(current.new_window, str::to_owned),
    });
}

fn recent_projects() -> Vec<RecentProject> {
    RECENT_PROJECTS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

fn recent_submenu<R: Runtime>(
    handle: &AppHandle<R>,
    recent: &[RecentProject],
) -> tauri::Result<Submenu<R>> {
    let submenu =
        SubmenuBuilder::with_id(handle, OPEN_RECENT_MENU, t("menu.openRecent")).build()?;
    fill_recent_submenu(handle, &submenu, recent)?;
    Ok(submenu)
}

fn fill_recent_submenu<R: Runtime>(
    handle: &AppHandle<R>,
    submenu: &Submenu<R>,
    recent: &[RecentProject],
) -> tauri::Result<()> {
    if recent.is_empty() {
        let empty = MenuItemBuilder::with_id("open_recent_empty", t("menu.noRecent"))
            .enabled(false)
            .build(handle)?;
        return submenu.append(&empty);
    }
    for project in recent {
        let item = MenuItemBuilder::with_id(
            format!("{OPEN_RECENT_PREFIX}{}", project.id),
            menu_label(&project.name),
        )
        .build(handle)?;
        submenu.append(&item)?;
    }
    Ok(())
}

fn menu_label(name: &str) -> String {
    name.replace('&', "&&")
}

fn shortcut_item(id: &str, label: String, accelerator: &str) -> MenuItemBuilder {
    let item = MenuItemBuilder::with_id(id, label);
    match shown_accelerator(accelerator) {
        Some(accelerator) => item.accelerator(accelerator),
        None => item,
    }
}

pub fn build<R: Runtime>(handle: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let accelerators = shortcut_accelerators();
    let about = MenuItemBuilder::with_id("about", t("menu.about")).build(handle)?;
    let check_updates =
        MenuItemBuilder::with_id("check_updates", t("menu.checkUpdates")).build(handle)?;
    let reload_views =
        MenuItemBuilder::with_id("reload_views", t("menu.reloadViews")).build(handle)?;
    let restart_app =
        MenuItemBuilder::with_id("restart_app", t("menu.restartApp")).build(handle)?;
    let quit = MenuItemBuilder::with_id(QUIT_ITEM, t("menu.quit"))
        .accelerator(QUIT_ACCELERATOR)
        .build(handle)?;
    let settings =
        shortcut_item(SETTINGS_ITEM, t("menu.settings"), &accelerators.settings).build(handle)?;

    let new_window = shortcut_item(
        NEW_WINDOW_ITEM,
        t("menu.newWindow"),
        &accelerators.new_window,
    )
    .build(handle)?;
    let open_folder = shortcut_item(
        OPEN_FOLDER_ITEM,
        t("menu.openFolder"),
        &accelerators.open_folder,
    )
    .build(handle)?;
    let open_folder_new_window =
        MenuItemBuilder::with_id(OPEN_FOLDER_NEW_WINDOW_ITEM, t("menu.openFolderNewWindow"))
            .build(handle)?;
    let open_recent = recent_submenu(handle, &recent_projects())?;
    let file_menu = SubmenuBuilder::with_id(handle, FILE_MENU, t("menu.file"))
        .item(&new_window)
        .separator()
        .item(&open_folder)
        .item(&open_folder_new_window)
        .item(&open_recent)
        .build()?;

    let app_menu = SubmenuBuilder::with_id(handle, APP_MENU, t("menu.app"))
        .item(&reload_views)
        .item(&restart_app)
        .separator()
        .item(&about)
        .item(&check_updates)
        .separator()
        .item(&settings)
        .separator();
    #[cfg(target_os = "macos")]
    let app_menu = app_menu
        .hide_with_text(t("menu.hide"))
        .hide_others_with_text(t("menu.hideOthers"))
        .show_all_with_text(t("menu.showAll"))
        .separator();
    let app_menu = app_menu.item(&quit).build()?;

    // Custom Undo/Redo instead of the predefined items, and deliberately with
    // NO accelerator. The predefined items bind Cmd/Ctrl+Z to the native
    // responder chain, which does nothing for the CodeMirror editor. Binding
    // the accelerator here instead is not portable either: macOS consumes the
    // key so the webview never sees it, but on Windows and Linux the menu and
    // the webview can both receive it, double-undoing. So the keystroke is
    // handled entirely in the webview (uniform on every platform) and these
    // items exist only as clickable Edit-menu entries that route to the same
    // editor history.
    let undo = MenuItemBuilder::with_id("edit_undo", t("menu.undo")).build(handle)?;
    let redo = MenuItemBuilder::with_id("edit_redo", t("menu.redo")).build(handle)?;
    let edit_menu = SubmenuBuilder::with_id(handle, "edit_menu", t("menu.edit"))
        .item(&undo)
        .item(&redo)
        .separator()
        .cut_with_text(t("menu.cut"))
        .copy_with_text(t("menu.copy"))
        .paste_with_text(t("menu.paste"))
        .select_all_with_text(t("menu.selectAll"))
        .build()?;

    let toggle_terminal = shortcut_item(
        TOGGLE_TERMINAL_ITEM,
        t("menu.toggleTerminal"),
        &accelerators.terminal,
    )
    .build(handle)?;
    let toggle_zen =
        shortcut_item(TOGGLE_ZEN_ITEM, t("menu.zenMode"), &accelerators.zen_mode).build(handle)?;
    let view_menu = SubmenuBuilder::with_id(handle, VIEW_MENU, t("menu.view"))
        .item(&toggle_terminal)
        .separator()
        .item(&toggle_zen)
        .build()?;

    let menu = MenuBuilder::new(handle)
        .item(&app_menu)
        .item(&file_menu)
        .item(&edit_menu)
        .item(&view_menu);
    #[cfg(target_os = "macos")]
    let menu = {
        let window_menu = SubmenuBuilder::new(handle, t("menu.window"))
            .minimize_with_text(t("menu.minimize"))
            .fullscreen_with_text(t("menu.fullscreen"))
            .separator()
            .bring_all_to_front_with_text(t("menu.bringAllToFront"))
            .build()?;
        window_menu.set_as_windows_menu_for_nsapp()?;
        menu.item(&window_menu)
    };
    menu.build()
}

pub fn rebuild<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Ok(menu) = build(&handle) {
                let _ = handle.set_menu(menu);
            }
        });
    }
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize)]
pub struct RecentProject {
    id: String,
    name: String,
}

fn recent_target(id: &str) -> Option<&str> {
    id.strip_prefix(OPEN_RECENT_PREFIX)
        .filter(|project_id| crate::paths::validate_project_id(project_id).is_ok())
}

fn normalized_recent(projects: Vec<RecentProject>) -> Vec<RecentProject> {
    let mut kept: Vec<RecentProject> = Vec::new();
    for project in projects {
        if kept.len() == RECENT_LIMIT {
            break;
        }
        if crate::paths::validate_project_id(&project.id).is_ok()
            && kept.iter().all(|seen| seen.id != project.id)
        {
            kept.push(project);
        }
    }
    kept
}

#[tauri::command]
pub fn set_recent_projects(app: AppHandle, projects: Vec<RecentProject>) -> Result<(), String> {
    let recent = normalized_recent(projects);
    {
        let mut stored = RECENT_PROJECTS
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if *stored == recent {
            return Ok(());
        }
        stored.clone_from(&recent);
    }
    #[cfg(target_os = "windows")]
    {
        let _ = app;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let handle = app.clone();
        app.run_on_main_thread(move || {
            let Some(submenu) = handle
                .menu()
                .and_then(|menu| menu.get(FILE_MENU))
                .and_then(|item| item.as_submenu().cloned())
                .and_then(|file| file.get(OPEN_RECENT_MENU))
                .and_then(|item| item.as_submenu().cloned())
            else {
                return;
            };
            if let Ok(items) = submenu.items() {
                for item in items {
                    let _ = submenu.remove(&item);
                }
            }
            let _ = fill_recent_submenu(&handle, &submenu, &recent);
        })
        .map_err(|error| error.to_string())
    }
}

fn frontend_event(id: &str) -> Option<&'static str> {
    match id {
        TOGGLE_TERMINAL_ITEM => Some("menu://toggle-terminal"),
        TOGGLE_ZEN_ITEM => Some("menu://toggle-zen-mode"),
        "edit_undo" => Some("menu://undo"),
        "edit_redo" => Some("menu://redo"),
        OPEN_FOLDER_ITEM => Some("menu://open-folder"),
        OPEN_FOLDER_NEW_WINDOW_ITEM => Some("menu://open-folder-new-window"),
        _ => None,
    }
}

fn edits_a_document(id: &str) -> bool {
    matches!(id, "edit_undo" | "edit_redo")
}

fn window_owner(label: &str) -> Option<(&str, bool)> {
    if crate::project_windows::is_project_window(label) {
        return Some((label, false));
    }
    crate::child_windows::ChildWindow::of(label).map(|(_, owner)| (owner, true))
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Focused {
    label: String,
    owner: String,
    child: bool,
}

fn focused_window<R: Runtime>(app: &AppHandle<R>) -> Option<Focused> {
    let focused = app.get_focused_window()?;
    let label = focused.label();
    window_owner(label).map(|(owner, child)| Focused {
        label: label.to_owned(),
        owner: owner.to_owned(),
        child,
    })
}

fn menu_target(id: &str, focused: Option<Focused>) -> Option<(String, bool)> {
    let focused = focused?;
    if focused.child && edits_a_document(id) {
        return Some((focused.label, false));
    }
    Some((focused.owner, focused.child))
}

fn dock_accelerator_updates<'a>(
    terminal: &'a str,
    zen_mode: Option<&'a str>,
) -> Vec<(&'static str, &'a str)> {
    let mut updates = vec![(TOGGLE_TERMINAL_ITEM, terminal)];
    updates.extend(zen_mode.map(|accelerator| (TOGGLE_ZEN_ITEM, accelerator)));
    updates
}

fn unregistrable_accelerator<'a>(accelerators: &[&'a str]) -> Option<&'a str> {
    accelerators.iter().copied().find(|accelerator| {
        !accelerator.is_empty()
            && accelerator
                .parse::<muda::accelerator::Accelerator>()
                .is_err()
    })
}

/// An empty accelerator is a shortcut somebody left without a key.
fn shown_accelerator(accelerator: &str) -> Option<&str> {
    (!accelerator.is_empty()).then_some(accelerator)
}

fn paused_accelerators(
    accelerators: &ShortcutAccelerators,
) -> [(&'static str, &'static str, String); 6] {
    [
        (FILE_MENU, NEW_WINDOW_ITEM, accelerators.new_window.clone()),
        (
            VIEW_MENU,
            TOGGLE_TERMINAL_ITEM,
            accelerators.terminal.clone(),
        ),
        (VIEW_MENU, TOGGLE_ZEN_ITEM, accelerators.zen_mode.clone()),
        (
            FILE_MENU,
            OPEN_FOLDER_ITEM,
            accelerators.open_folder.clone(),
        ),
        (APP_MENU, SETTINGS_ITEM, accelerators.settings.clone()),
        (APP_MENU, QUIT_ITEM, QUIT_ACCELERATOR.to_owned()),
    ]
}

#[cfg(not(target_os = "windows"))]
fn menu_item<R: Runtime>(
    menu: &Menu<R>,
    submenu: &str,
    id: &str,
) -> Result<tauri::menu::MenuItem<R>, String> {
    menu.get(submenu)
        .and_then(|item| item.as_submenu().cloned())
        .and_then(|submenu| submenu.get(id))
        .and_then(|item| item.as_menuitem().cloned())
        .ok_or_else(|| t_with("errors.menuItemUnavailable", &[("id", id)]))
}

#[tauri::command]
pub fn set_native_shortcuts_paused(app: AppHandle, paused: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let _ = (app, paused);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let menu = app.menu().ok_or_else(|| t("errors.menuUnavailable"))?;
        for (submenu, id, accelerator) in paused_accelerators(&shortcut_accelerators()) {
            menu_item(&menu, submenu, id)?
                .set_accelerator(shown_accelerator(&accelerator).filter(|_| !paused))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

fn optional_accelerator_updates<'a>(
    open_folder: Option<&'a str>,
    settings: Option<&'a str>,
    new_window: Option<&'a str>,
) -> Vec<(&'static str, &'static str, &'a str)> {
    [
        (FILE_MENU, OPEN_FOLDER_ITEM, open_folder),
        (APP_MENU, SETTINGS_ITEM, settings),
        (FILE_MENU, NEW_WINDOW_ITEM, new_window),
    ]
    .into_iter()
    .filter_map(|(submenu, id, accelerator)| Some((submenu, id, accelerator?)))
    .collect()
}

#[tauri::command]
pub fn set_dock_shortcut_accelerators(
    app: AppHandle,
    terminal_accelerator: String,
    open_folder_accelerator: Option<String>,
    zen_mode_accelerator: Option<String>,
    settings_accelerator: Option<String>,
    new_window_accelerator: Option<String>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let _ = (
            app,
            terminal_accelerator,
            open_folder_accelerator,
            zen_mode_accelerator,
            settings_accelerator,
            new_window_accelerator,
        );
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut requested = vec![terminal_accelerator.as_str()];
        requested.extend(open_folder_accelerator.as_deref());
        requested.extend(zen_mode_accelerator.as_deref());
        requested.extend(settings_accelerator.as_deref());
        requested.extend(new_window_accelerator.as_deref());
        if let Some(accelerator) = unregistrable_accelerator(&requested) {
            return Err(format!("The menu cannot register {accelerator}."));
        }
        remember_shortcut_accelerators(
            &terminal_accelerator,
            open_folder_accelerator.as_deref(),
            zen_mode_accelerator.as_deref(),
            settings_accelerator.as_deref(),
            new_window_accelerator.as_deref(),
        );
        let menu = app.menu().ok_or_else(|| t("errors.menuUnavailable"))?;
        for (id, accelerator) in
            dock_accelerator_updates(&terminal_accelerator, zen_mode_accelerator.as_deref())
        {
            menu_item(&menu, VIEW_MENU, id)?
                .set_accelerator(shown_accelerator(accelerator))
                .map_err(|error| error.to_string())?;
        }
        for (submenu, id, accelerator) in optional_accelerator_updates(
            open_folder_accelerator.as_deref(),
            settings_accelerator.as_deref(),
            new_window_accelerator.as_deref(),
        ) {
            menu_item(&menu, submenu, id)?
                .set_accelerator(shown_accelerator(accelerator))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

fn reload_views<R: Runtime>(app: &AppHandle<R>) {
    // Iterate windows and their webviews, not `webview_windows()`: that map
    // drops a window the moment it hosts a second webview, and Reload Views
    // would skip it.
    for window in app.windows().values() {
        for webview in window.webviews() {
            let _ = webview.eval("window.location.reload()");
        }
    }
}

pub(crate) fn request_quit<R: Runtime>(app: &AppHandle<R>) {
    crate::quit_gate::request_quit(app, false);
}

pub fn on_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if app
        .try_state::<crate::updater::UpdateState>()
        .is_some_and(|state| state.installing())
    {
        return;
    }
    if let Some(event) = frontend_event(id) {
        let target = menu_target(id, focused_window(app)).or_else(|| {
            (!edits_a_document(id))
                .then(|| crate::project_windows::current_label(app))
                .flatten()
                .map(|label| (label, false))
        });
        if let Some((target, from_child)) = target {
            let _ = app.emit_to(target.as_str(), event, ());
            if from_child {
                crate::project_windows::reveal_label(app, &target);
            }
        }
        return;
    }
    if let Some(project_id) = recent_target(id) {
        crate::project_windows::emit_to_current(app, "menu://open-recent", project_id);
        return;
    }
    match id {
        NEW_WINDOW_ITEM => crate::project_windows::spawn_open_window(app, None),
        "about" => {
            crate::project_windows::emit_to_current(app, "menu://about", ());
        }
        "check_updates" => {
            crate::project_windows::emit_to_current(app, "menu://check-updates", ());
        }
        SETTINGS_ITEM => match focused_window(app) {
            Some(Focused {
                owner, child: true, ..
            }) => {
                crate::project_windows::reveal_label(app, &owner);
                let _ = app.emit_to(owner.as_str(), SETTINGS_EVENT, ());
            }
            _ => {
                crate::project_windows::reveal_current(app);
                crate::project_windows::emit_to_current(app, SETTINGS_EVENT, ());
            }
        },
        "reload_views" => {
            if crate::project_windows::emit_to_all(app, RELOAD_VIEWS_EVENT, ()).is_empty() {
                reload_views(app);
            }
        }
        "restart_app" => crate::quit_gate::request_quit(app, true),
        "quit_app" => request_quit(app),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quit_asks_the_open_editors_to_save_first() {
        use tauri::Listener;
        let _lock = crate::quit_gate::test_lock().blocking_lock();
        crate::quit_gate::clear_flush_confirmed();
        let app = tauri::test::mock_app();
        let _main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        crate::quit_gate::mark_listening("main");
        let (sender, heard) = std::sync::mpsc::channel();
        app.listen_any("quit-flush-requested", move |event| {
            let _ = sender.send(event.payload().to_owned());
        });
        on_event(app.handle(), "quit_app");
        assert_eq!(
            heard.recv_timeout(std::time::Duration::from_secs(5)),
            Ok("false".to_owned())
        );
        crate::quit_gate::forget_listening("main");
    }

    #[test]
    fn menu_clicks_reach_the_project_window_in_front_and_new_window_opens_one() {
        use tauri::{Listener, Manager};
        let _env = crate::paths::data_dir_env_lock();
        let data = tempfile::tempdir().unwrap();
        let previous = std::env::var_os("OLEAFLY_DATA_DIR");
        std::env::set_var("OLEAFLY_DATA_DIR", data.path());
        *crate::project_windows::registry() = Default::default();
        let app = tauri::test::mock_app();
        let _main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        crate::project_windows::register_existing(app.handle(), "main");
        let (sender, heard) = std::sync::mpsc::channel();
        for event in [
            "menu://toggle-terminal",
            "menu://undo",
            "menu://open-recent",
            "menu://about",
            "menu://check-updates",
            SETTINGS_EVENT,
            RELOAD_VIEWS_EVENT,
        ] {
            let sender = sender.clone();
            app.listen_any(event, move |heard| {
                let _ = sender.send((event, heard.payload().to_owned()));
            });
        }
        for id in [
            TOGGLE_TERMINAL_ITEM,
            "edit_undo",
            "open_recent:alpha-one",
            "open_recent:../bad",
            "about",
            "check_updates",
            SETTINGS_ITEM,
            "reload_views",
            "not_a_menu_item",
        ] {
            on_event(app.handle(), id);
        }
        let mut got: Vec<(&str, String)> = (0..6)
            .map(|_| {
                heard
                    .recv_timeout(std::time::Duration::from_secs(5))
                    .unwrap()
            })
            .collect();
        got.sort();
        assert_eq!(
            got,
            vec![
                ("menu://about", "null".to_owned()),
                ("menu://check-updates", "null".to_owned()),
                ("menu://open-recent", "\"alpha-one\"".to_owned()),
                ("menu://reload-views", "null".to_owned()),
                ("menu://toggle-terminal", "null".to_owned()),
                (SETTINGS_EVENT, "null".to_owned()),
            ]
        );
        assert!(heard.try_recv().is_err());
        on_event(app.handle(), NEW_WINDOW_ITEM);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while app.get_webview_window("project-2").is_none() {
            assert!(
                std::time::Instant::now() < deadline,
                "New Window opened nothing"
            );
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        *crate::project_windows::registry() = Default::default();
        match previous {
            Some(previous) => std::env::set_var("OLEAFLY_DATA_DIR", previous),
            None => std::env::remove_var("OLEAFLY_DATA_DIR"),
        }
    }

    #[test]
    fn routes_dock_menu_items_to_frontend_events() {
        assert_eq!(
            frontend_event("toggle_terminal"),
            Some("menu://toggle-terminal")
        );
        assert_eq!(frontend_event("toggle_browser"), None);
        assert_eq!(
            frontend_event("toggle_zen_mode"),
            Some("menu://toggle-zen-mode")
        );
        assert_eq!(frontend_event("edit_undo"), Some("menu://undo"));
        assert_eq!(frontend_event("edit_redo"), Some("menu://redo"));
        assert_eq!(frontend_event("unknown"), None);
    }

    #[test]
    fn a_rebuilt_menu_keeps_the_shortcuts_the_user_chose() {
        assert_eq!(shortcut_accelerators().terminal, TERMINAL_ACCELERATOR);
        remember_shortcut_accelerators("Cmd+J", None, None, None, None);
        assert_eq!(
            shortcut_accelerators(),
            ShortcutAccelerators {
                terminal: "Cmd+J".to_owned(),
                open_folder: OPEN_FOLDER_ACCELERATOR.to_owned(),
                zen_mode: ZEN_ACCELERATOR.to_owned(),
                settings: SETTINGS_ACCELERATOR.to_owned(),
                new_window: NEW_WINDOW_ACCELERATOR.to_owned(),
            }
        );
        remember_shortcut_accelerators("Cmd+J", Some("Cmd+Alt+O"), None, None, None);
        assert_eq!(shortcut_accelerators().open_folder, "Cmd+Alt+O");
        remember_shortcut_accelerators("Cmd+J", None, Some("Cmd+Alt+Z"), None, None);
        assert_eq!(shortcut_accelerators().zen_mode, "Cmd+Alt+Z");
        assert_eq!(shortcut_accelerators().open_folder, "Cmd+Alt+O");
        assert_eq!(shortcut_accelerators().settings, SETTINGS_ACCELERATOR);
        remember_shortcut_accelerators("Cmd+J", None, None, Some("Cmd+Alt+,"), None);
        assert_eq!(shortcut_accelerators().open_folder, "Cmd+Alt+O");
        assert_eq!(shortcut_accelerators().zen_mode, "Cmd+Alt+Z");
        assert_eq!(shortcut_accelerators().settings, "Cmd+Alt+,");
        remember_shortcut_accelerators("Cmd+J", None, None, None, Some("Cmd+Alt+N"));
        assert_eq!(shortcut_accelerators().new_window, "Cmd+Alt+N");
        assert_eq!(shortcut_accelerators().settings, "Cmd+Alt+,");
    }

    #[test]
    fn keys_the_menu_cannot_register_are_refused_before_anything_changes() {
        assert_eq!(unregistrable_accelerator(&["Ctrl+`", "Cmd+Shift+O"]), None);
        assert_eq!(
            unregistrable_accelerator(&["Ctrl+`", "Ctrl+Alt+\u{2020}", "Cmd+Shift+O"]),
            Some("Ctrl+Alt+\u{2020}")
        );
        assert_eq!(
            unregistrable_accelerator(&["Cmd+\u{f6}"]),
            Some("Cmd+\u{f6}")
        );
    }

    #[test]
    fn a_shortcut_left_without_a_key_shows_none_and_is_not_refused() {
        assert_eq!(shown_accelerator(""), None);
        assert_eq!(shown_accelerator("Cmd+J"), Some("Cmd+J"));
        assert_eq!(unregistrable_accelerator(&["", "Cmd+Shift+O"]), None);
        assert_eq!(
            unregistrable_accelerator(&["", "Cmd+\u{f6}"]),
            Some("Cmd+\u{f6}")
        );
    }

    #[test]
    fn a_paused_recorder_frees_the_dock_open_folder_settings_and_quit_keys() {
        let paused = paused_accelerators(&ShortcutAccelerators {
            terminal: "Cmd+J".to_owned(),
            open_folder: "Cmd+Alt+O".to_owned(),
            zen_mode: "Cmd+Alt+Z".to_owned(),
            settings: "Cmd+,".to_owned(),
            new_window: "Cmd+Shift+N".to_owned(),
        });
        let items: Vec<_> = paused
            .iter()
            .map(|(menu, id, accelerator)| (*menu, *id, accelerator.as_str()))
            .collect();
        assert_eq!(
            items,
            [
                (FILE_MENU, NEW_WINDOW_ITEM, "Cmd+Shift+N"),
                (VIEW_MENU, TOGGLE_TERMINAL_ITEM, "Cmd+J"),
                (VIEW_MENU, TOGGLE_ZEN_ITEM, "Cmd+Alt+Z"),
                (FILE_MENU, OPEN_FOLDER_ITEM, "Cmd+Alt+O"),
                (APP_MENU, SETTINGS_ITEM, "Cmd+,"),
                (APP_MENU, QUIT_ITEM, QUIT_ACCELERATOR),
            ]
        );
        assert!(items.iter().all(|(_, id, _)| *id != "toggle_browser"));
    }

    #[test]
    fn a_menu_key_pressed_in_a_child_window_goes_to_its_project_window() {
        assert_eq!(window_owner("main"), Some(("main", false)));
        assert_eq!(window_owner("project-2"), Some(("project-2", false)));
        assert_eq!(window_owner("preview"), Some(("main", true)));
        assert_eq!(window_owner("preview-project-2"), Some(("project-2", true)));
        assert_eq!(
            window_owner("presenter-project-3"),
            Some(("project-3", true))
        );
        assert_eq!(window_owner("update"), None);
        let child = Some(Focused {
            label: "preview-project-2".to_owned(),
            owner: "project-2".to_owned(),
            child: true,
        });
        assert_eq!(
            menu_target(TOGGLE_TERMINAL_ITEM, child.clone()),
            Some(("project-2".to_owned(), true))
        );
        assert_eq!(
            menu_target(TOGGLE_ZEN_ITEM, child.clone()),
            Some(("project-2".to_owned(), true))
        );
        let main = Some(Focused {
            label: "main".to_owned(),
            owner: "main".to_owned(),
            child: false,
        });
        assert_eq!(
            menu_target("edit_undo", main),
            Some(("main".to_owned(), false))
        );
        assert_eq!(menu_target(TOGGLE_TERMINAL_ITEM, None), None);
        assert_eq!(menu_target("edit_undo", None), None);
    }

    #[test]
    fn undo_and_redo_from_the_menu_act_on_the_child_window_that_has_focus() {
        let preview = Some(Focused {
            label: "preview-project-2".to_owned(),
            owner: "project-2".to_owned(),
            child: true,
        });
        for id in ["edit_undo", "edit_redo"] {
            assert_eq!(
                menu_target(id, preview.clone()),
                Some(("preview-project-2".to_owned(), false)),
                "{id}"
            );
        }
    }

    #[test]
    fn only_undo_and_redo_need_a_focused_project_window() {
        assert!(edits_a_document("edit_undo"));
        assert!(edits_a_document("edit_redo"));
        for id in [
            "toggle_terminal",
            "toggle_zen_mode",
            "open_folder",
            "open_folder_new_window",
            "open_settings",
            "about",
        ] {
            assert!(!edits_a_document(id), "{id}");
        }
    }

    #[test]
    fn routes_file_menu_items_to_frontend_events() {
        assert_eq!(frontend_event("open_folder"), Some("menu://open-folder"));
        assert_eq!(
            frontend_event("open_folder_new_window"),
            Some("menu://open-folder-new-window")
        );
        assert_eq!(frontend_event("new_window"), None);
    }

    #[test]
    fn recent_project_names_keep_their_ampersands() {
        assert_eq!(menu_label("R&D notes"), "R&&D notes");
        assert_eq!(menu_label("A && B"), "A &&&& B");
        assert_eq!(menu_label("Thesis"), "Thesis");
    }

    #[test]
    fn the_open_folder_and_settings_shortcuts_follow_the_binding_when_one_is_sent() {
        assert_eq!(
            optional_accelerator_updates(Some("Cmd+Shift+O"), None, None),
            [(FILE_MENU, "open_folder", "Cmd+Shift+O")]
        );
        assert_eq!(
            optional_accelerator_updates(None, Some("Cmd+,"), None),
            [(APP_MENU, "open_settings", "Cmd+,")]
        );
        assert_eq!(
            optional_accelerator_updates(Some("Cmd+Shift+O"), Some("Ctrl+,"), Some("Cmd+Shift+N")),
            [
                (FILE_MENU, "open_folder", "Cmd+Shift+O"),
                (APP_MENU, "open_settings", "Ctrl+,"),
                (FILE_MENU, "new_window", "Cmd+Shift+N"),
            ]
        );
        assert!(optional_accelerator_updates(None, None, None).is_empty());
    }

    #[test]
    fn the_settings_shortcut_is_one_the_menu_can_register() {
        assert_eq!(
            unregistrable_accelerator(&[SETTINGS_ACCELERATOR, "Cmd+,", "Ctrl+Alt+,"]),
            None
        );
    }

    #[test]
    fn recent_items_name_only_valid_project_ids() {
        assert_eq!(
            recent_target("open_recent:linked-0123456789abcdef0123456789abcdef"),
            Some("linked-0123456789abcdef0123456789abcdef")
        );
        assert_eq!(recent_target("open_recent:thesis-1"), Some("thesis-1"));
        assert_eq!(recent_target("open_recent:../escape"), None);
        assert_eq!(recent_target("open_recent:"), None);
        assert_eq!(recent_target("open_folder"), None);
    }

    #[test]
    fn the_recent_list_keeps_ten_distinct_valid_projects_in_order() {
        let mut projects: Vec<RecentProject> = (0..14)
            .map(|index| RecentProject {
                id: format!("project-{index}"),
                name: format!("Project {index}"),
            })
            .collect();
        projects.insert(
            1,
            RecentProject {
                id: "../bad".into(),
                name: "Bad".into(),
            },
        );
        projects.insert(
            2,
            RecentProject {
                id: "project-0".into(),
                name: "Again".into(),
            },
        );
        let kept = normalized_recent(projects);
        assert_eq!(kept.len(), 10);
        assert_eq!(kept[0].name, "Project 0");
        assert_eq!(kept[1].id, "project-1");
        assert_eq!(kept[9].id, "project-9");
    }

    #[test]
    fn maps_accelerators_to_the_matching_menu_items() {
        assert_eq!(
            dock_accelerator_updates("Ctrl+`", None),
            [("toggle_terminal", "Ctrl+`")]
        );
        assert_eq!(
            dock_accelerator_updates("Ctrl+`", Some("Cmd+Ctrl+Shift+F")),
            [
                ("toggle_terminal", "Ctrl+`"),
                ("toggle_zen_mode", "Cmd+Ctrl+Shift+F"),
            ]
        );
    }

    #[test]
    fn the_zen_menu_item_defaults_to_a_key_the_menu_can_register() {
        assert_eq!(unregistrable_accelerator(&[ZEN_ACCELERATOR]), None);
        assert_eq!(
            unregistrable_accelerator(&["Cmd+Ctrl+Shift+F", "Shift+F11"]),
            None
        );
        assert_ne!(ZEN_ACCELERATOR, TERMINAL_ACCELERATOR);
        assert_ne!(ZEN_ACCELERATOR, OPEN_FOLDER_ACCELERATOR);
        assert_ne!(ZEN_ACCELERATOR, QUIT_ACCELERATOR);
    }
}
