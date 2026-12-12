//! Native macOS menu bar.
//!
//! Built once at startup (before the webview loads, so there is no flash of
//! Tauri's default menu and it survives webview reloads). Custom items emit a
//! single "menu" event with their id; src/components/menu-handler.tsx maps ids
//! to actions. Keep the id list below in sync with MENU_IDS there. The one
//! exception is Close Window, which this file closes itself.
//!
//! macOS only: Windows would render this as an in-window menu bar, which the
//! app has never had — the commands compile everywhere but no-op off macOS.

#[cfg(target_os = "macos")]
use std::collections::HashMap;

#[cfg(target_os = "macos")]
use tauri::{
    menu::{
        AboutMetadata, CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItem,
        MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder,
    },
    AppHandle, Emitter, Manager, Wry,
};

/// The File menu's Close Window: closed natively (see `on_menu_event`).
#[cfg(target_os = "macos")]
const CLOSE_WINDOW: &str = "close-window";
/// The File menu's Close Tab, in the menu only while the game page has two tabs
/// or more: with one game its tab is there, but there is no tab to close to.
#[cfg(target_os = "macos")]
const CLOSE_TAB: &str = "close-tab";
/// Where Close Tab goes in the File menu: right above Close Window, after
/// New Playlist, Add Game, a separator, Export Playlist, a separator, New Tab
/// and Reopen Closed Tab.
#[cfg(target_os = "macos")]
const CLOSE_TAB_POSITION: usize = 7;

/// The items on ⌘W close what is in front, so they are for the main window
/// only while it is the window in front (see `on_menu_event`).
#[cfg(target_os = "macos")]
fn closes_what_is_in_front(id: &str) -> bool {
    id == CLOSE_WINDOW || id == CLOSE_TAB
}

/// The sidebar's pages in the Go menu, in the sidebar's order. Their number
/// keys follow the rows the sidebar shows (`menu_set_go_keys`).
#[cfg(target_os = "macos")]
const GO_PAGES: [&str; 6] = ["go-playlists", "go-reports", "go-my-playlists", "go-library", "go-teams", "go-highlights"];

/// Organization is not a row of the sidebar: its key comes after the rows',
/// so no page's key ever lands on it.
#[cfg(target_os = "macos")]
const ORGANIZATION_KEY: &str = "CmdOrCtrl+7";

/// The key each page gets when the keys go to the pages in `order`: ⌘1 to
/// the first, ⌘2 to the second, and so on. None unless `order` is every page
/// exactly once: a key would be lost or shared.
#[cfg(target_os = "macos")]
fn go_accelerators(order: &[String]) -> Option<Vec<(&'static str, String)>> {
    if order.len() != GO_PAGES.len() {
        return None;
    }
    let mut keys: Vec<(&'static str, String)> = Vec::with_capacity(GO_PAGES.len());
    for (i, id) in order.iter().enumerate() {
        let page = GO_PAGES.iter().copied().find(|p| *p == id.as_str())?;
        if keys.iter().any(|(p, _)| *p == page) {
            return None;
        }
        keys.push((page, format!("CmdOrCtrl+{}", i + 1)));
    }
    Some(keys)
}

/// What choosing a menu item does.
#[cfg(target_os = "macos")]
#[derive(Debug, PartialEq)]
enum MenuAct {
    /// Not for the main window right now.
    Nothing,
    /// Closed here: it has to work where nothing in the webview listens.
    CloseWindow,
    /// Sent to the page as a "menu" event.
    ToPage,
}

/// `main_in_front`: the main window is the one in front. With the About
/// panel or a file dialog in front, ⌘W is not for the window behind it (which
/// would quit the app, or close a game's tab out of sight).
#[cfg(target_os = "macos")]
fn menu_act(id: &str, main_in_front: bool) -> MenuAct {
    if closes_what_is_in_front(id) {
        if !main_in_front {
            return MenuAct::Nothing;
        }
        if id == CLOSE_WINDOW {
            return MenuAct::CloseWindow;
        }
    }
    MenuAct::ToPage
}

/// View > Show on Timeline: the game timeline's layers a coach can hide, in
/// the order of packages/shared/lib/game-strip.ts `TIMELINE_LAYERS`. The id is
/// `timeline-` and the layer's name there; the page keeps which are hidden
/// (lib/timeline-layers.ts) and the checks follow it (`menu_sync_timeline`).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const TIMELINE_ITEMS: [(&str, &str); 4] = [
    ("timeline-runs", "Runs"),
    ("timeline-timeouts", "Timeouts"),
    ("timeline-lead", "Largest Lead"),
    ("timeline-clutch", "Clutch Time"),
];

/// Handles to every item the frontend can mutate after startup.
#[cfg(target_os = "macos")]
pub struct MenuHandles {
    items: HashMap<&'static str, MenuItem<Wry>>,
    appearance: HashMap<&'static str, CheckMenuItem<Wry>>,
    /// View > Show on Timeline's items, with their ids (`TIMELINE_ITEMS`).
    timeline: Vec<(&'static str, CheckMenuItem<Wry>)>,
    /// The File menu, and whether Close Tab is in it now (`menu_game_tabs`).
    file: Submenu<Wry>,
    close_tab_shown: std::sync::atomic::AtomicBool,
    /// The Window menu, and the open games listed in it now (`menu_open_games`).
    window: Submenu<Wry>,
    open_games: std::sync::Mutex<Vec<OpenGameItem>>,
    /// The Go menu, for pages a build doesn't release (`menu_remove_go_item`).
    go: Submenu<Wry>,
}

/// An open game's line in the Window menu, or the separator above them.
#[cfg(target_os = "macos")]
enum OpenGameItem {
    Separator(PredefinedMenuItem<Wry>),
    Game(CheckMenuItem<Wry>),
}

/// An open game as the page reports it: the Window menu lists them, the one
/// on screen checked.
#[derive(serde::Deserialize)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct OpenGame {
    id: String,
    title: String,
    shown: bool,
}

/// The Window menu's id for an open game: the page reads the game's id back from it.
#[cfg(target_os = "macos")]
fn open_game_menu_id(id: &str) -> String {
    format!("open-game:{id}")
}

#[cfg(target_os = "macos")]
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    let mut items: HashMap<&'static str, MenuItem<Wry>> = HashMap::new();

    let mut item = |id: &'static str, label: &str, accel: Option<&str>| -> tauri::Result<MenuItem<Wry>> {
        let mut b = MenuItemBuilder::with_id(id, label);
        if let Some(a) = accel {
            b = b.accelerator(a);
        }
        let i = b.build(app)?;
        items.insert(id, i.clone());
        Ok(i)
    };

    // -- Scoutable (app menu; macOS titles it with the app name) --------------
    let about_meta = AboutMetadata {
        version: Some(app.package_info().version.to_string()),
        copyright: Some("© Scoutable".into()),
        ..Default::default()
    };
    let check_updates = item("check-updates", "Check for Updates…", None)?;
    let settings = item("settings", "Settings…", Some("CmdOrCtrl+,"))?;
    let sign_out = item("sign-out", "Sign Out", None)?;
    let app_menu = SubmenuBuilder::new(app, "Scoutable")
        .item(&PredefinedMenuItem::about(app, Some("About Scoutable"), Some(about_meta))?)
        .separator()
        .item(&check_updates)
        .separator()
        .item(&settings)
        .separator()
        .item(&PredefinedMenuItem::services(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&sign_out)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;

    // -- File ------------------------------------------------------------------
    let new_playlist = item("new-playlist", "New Playlist", Some("CmdOrCtrl+N"))?;
    let add_game = item("add-game", "Add Game…", Some("CmdOrCtrl+O"))?;
    let export_playlist = item("export-playlist", "Export Playlist…", Some("CmdOrCtrl+E"))?;
    // Close Tab and Close Window, as Safari has them. While the game page shows
    // its tabs, ⌘W closes the tab and ⇧⌘W the window; otherwise there is no
    // Close Tab and ⌘W closes the window (`menu_game_tabs`). Close Window is a
    // custom item because a predefined item's accelerator can't be changed.
    // Close Tab is made here, with ⌘W, and put in the menu only while there
    // are tabs: an item's accelerator can be changed but not taken away
    // (muda's `set_accelerator(None)` leaves the key in place on macOS), and
    // two items in a menu must never share ⌘W.
    item(CLOSE_TAB, "Close Tab", Some("CmdOrCtrl+W"))?;
    let close_window = item(CLOSE_WINDOW, "Close Window", Some("CmdOrCtrl+W"))?;
    // The game page's tabs, as a browser has them: New Tab opens its game
    // picker (on only on the game page), Reopen Closed Tab brings back the
    // tab closed last (on while there is one). Both start off; the webview
    // turns them on (`menu_set_enabled`).
    let new_game_tab = item("new-game-tab", "New Tab", Some("CmdOrCtrl+T"))?;
    new_game_tab.set_enabled(false)?;
    let reopen_game_tab = item("reopen-game-tab", "Reopen Closed Tab", Some("CmdOrCtrl+Shift+T"))?;
    reopen_game_tab.set_enabled(false)?;
    let file_menu = SubmenuBuilder::new(app, "File")
        .item(&new_playlist)
        .item(&add_game)
        .separator()
        .item(&export_playlist)
        .separator()
        .item(&new_game_tab)
        .item(&reopen_game_tab)
        .item(&close_window)
        .build()?;

    // -- Edit — predefined items are mandatory: without them ⌘C/⌘V/⌘Z stop
    //    working in every WKWebView text field.
    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    // -- View --------------------------------------------------------------
    let mut appearance: HashMap<&'static str, CheckMenuItem<Wry>> = HashMap::new();
    for (id, label) in [
        ("appearance-light", "Light"),
        ("appearance-dark", "Dark"),
        ("appearance-system", "System"),
    ] {
        appearance.insert(id, CheckMenuItemBuilder::with_id(id, label).checked(false).build(app)?);
    }
    let appearance_menu = SubmenuBuilder::new(app, "Appearance")
        .item(&appearance["appearance-light"])
        .item(&appearance["appearance-dark"])
        .item(&appearance["appearance-system"])
        .build()?;

    // Show/Hide titles: menu-handler.tsx swaps them as each panel opens or closes.
    let toggle_sidebar = item("toggle-sidebar", "Hide Sidebar", Some("Ctrl+Cmd+S"))?;
    let toggle_browser = item("toggle-playlist-browser", "Hide Playlists", Some("CmdOrCtrl+B"))?;
    // Player fullscreen (stage + clip controls) — distinct from the
    // predefined window fullscreen below, which just resizes the window.
    let fullscreen_player = item("fullscreen-player", "Fullscreen Player", Some("CmdOrCtrl+Shift+F"))?;
    // The game timeline's layers, checked while shown; on only in the game view (`menu_sync_timeline`).
    let mut timeline: Vec<(&'static str, CheckMenuItem<Wry>)> = Vec::new();
    for (id, label) in TIMELINE_ITEMS {
        timeline.push((id, CheckMenuItemBuilder::with_id(id, label).checked(true).enabled(false).build(app)?));
    }
    let mut timeline_menu = SubmenuBuilder::new(app, "Show on Timeline");
    for (_, item) in &timeline {
        timeline_menu = timeline_menu.item(item);
    }
    let timeline_menu = timeline_menu.build()?;
    let zoom_in = item("zoom-in", "Zoom In", Some("CmdOrCtrl+="))?;
    let zoom_out = item("zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?;
    let zoom_reset = item("zoom-reset", "Actual Size", Some("CmdOrCtrl+0"))?;
    let view_menu = SubmenuBuilder::new(app, "View")
        .item(&toggle_sidebar)
        .item(&toggle_browser)
        .item(&fullscreen_player)
        .item(&timeline_menu)
        .separator()
        .item(&appearance_menu)
        .separator()
        .item(&zoom_in)
        .item(&zoom_out)
        .item(&zoom_reset)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    // -- Go ------------------------------------------------------------------
    // The sidebar's pages in the sidebar's order (GO_PAGES). ⌘n opens the nth row the sidebar shows:
    // the keys here are for a sidebar that shows every row, and the page moves them when it shows
    // other rows (`menu_set_go_keys`, packages/shared/lib/menu-shortcuts.ts goKeyOrder). Organization
    // is not in the sidebar and keeps ⌘7 (ORGANIZATION_KEY), after the rows.
    let go_playlists = item("go-playlists", "Playlists", Some("CmdOrCtrl+1"))?;
    let go_reports = item("go-reports", "Reports", Some("CmdOrCtrl+2"))?;
    let go_my_playlists = item("go-my-playlists", "Shared Playlists", Some("CmdOrCtrl+3"))?;
    let go_library = item("go-library", "Games", Some("CmdOrCtrl+4"))?;
    let go_teams = item("go-teams", "Teams", Some("CmdOrCtrl+5"))?;
    let go_highlights = item("go-highlights", "Highlights", Some("CmdOrCtrl+6"))?;
    let go_organization = item("go-organization", "Organization", Some(ORGANIZATION_KEY))?;
    // The search over the space: the page opens its panel, and the same chord closes it (docs/search.md).
    let search = item("search", "Search…", Some("CmdOrCtrl+K"))?;
    // The editor's clip, in its game at that play (Final Cut's Reveal Source); on only while the editor has one.
    // ⌘G for Game: ⇧⌘J was taken by other apps' global keys (Notion's search), and the app has no Find Next.
    let show_clip_in_game = item("show-clip-in-game", "Show Clip in Game", Some("CmdOrCtrl+G"))?;
    show_clip_in_game.set_enabled(false)?;
    // Back and Forward through the pages walked, as Safari's and Finder's Go menus (docs/navigation.md);
    // on while there is a page that way (lib/nav-history.ts). ⌘← and ⌘→ do the same from the page's
    // own keydown, outside text fields (packages/shared/lib/menu-shortcuts.ts historyKeyFor).
    let nav_back = item("nav-back", "Back", Some("CmdOrCtrl+["))?;
    let nav_forward = item("nav-forward", "Forward", Some("CmdOrCtrl+]"))?;
    nav_back.set_enabled(false)?;
    nav_forward.set_enabled(false)?;
    let go_menu = SubmenuBuilder::new(app, "Go")
        .item(&nav_back)
        .item(&nav_forward)
        .separator()
        .item(&search)
        .separator()
        .item(&go_playlists)
        .item(&go_reports)
        .item(&go_my_playlists)
        .item(&go_library)
        .item(&go_teams)
        .item(&go_highlights)
        .separator()
        .item(&go_organization)
        .separator()
        .item(&show_clip_in_game)
        .build()?;

    // -- Window ------------------------------------------------------------
    // The open games, as Safari's Show Next/Previous Tab; on while there is a game to go to. The games
    // themselves are listed after them (`menu_open_games`).
    let game_tab_prev = item("game-tab-prev", "Show Previous Game Tab", Some("CmdOrCtrl+Shift+["))?;
    let game_tab_next = item("game-tab-next", "Show Next Game Tab", Some("CmdOrCtrl+Shift+]"))?;
    game_tab_prev.set_enabled(false)?;
    game_tab_next.set_enabled(false)?;
    let window_menu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, Some("Zoom"))?)
        .separator()
        .item(&game_tab_prev)
        .item(&game_tab_next)
        .build()?;
    window_menu.set_as_windows_menu_for_nsapp()?;

    // -- Help ---------------------------------------------------------------
    // The help center (pages/help.tsx) first, as a Mac app's own help is. No
    // key: ⇧⌘/ is the system's, it searches this menu.
    let open_help = item("open-help", "Scoutable Help", None)?;
    let send_feedback = item("send-feedback", "Send Feedback…", None)?;
    let whats_new = item("whats-new", "What’s New in Scoutable", None)?;
    let open_website = item("open-website", "Scoutable Website", None)?;
    let help_menu = SubmenuBuilder::new(app, "Help")
        .item(&open_help)
        .separator()
        .item(&send_feedback)
        .separator()
        .item(&whats_new)
        .item(&open_website)
        .build()?;
    help_menu.set_as_help_menu_for_nsapp()?;

    let menu = MenuBuilder::new(app)
        .item(&app_menu)
        .item(&file_menu)
        .item(&edit_menu)
        .item(&view_menu)
        .item(&go_menu)
        .item(&window_menu)
        .item(&help_menu)
        .build()?;
    app.set_menu(menu)?;

    app.manage(MenuHandles {
        items,
        appearance,
        timeline,
        file: file_menu,
        close_tab_shown: std::sync::atomic::AtomicBool::new(false),
        window: window_menu,
        open_games: std::sync::Mutex::new(Vec::new()),
        go: go_menu,
    });
    Ok(())
}

/// Custom items reach the webview as a single "menu" event carrying the id;
/// predefined items are handled natively and never arrive here. Close Window
/// is closed here: it has to work on every screen, also where nothing in the
/// webview listens (sign-in, the crash screen).
#[cfg(target_os = "macos")]
pub fn on_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    let id = event.id().0.as_str();
    let window = app.get_webview_window("main");
    let main_in_front = window
        .as_ref()
        .is_some_and(|w| w.is_focused().unwrap_or(true));
    match menu_act(id, main_in_front) {
        MenuAct::Nothing => {}
        MenuAct::CloseWindow => {
            if let Some(Err(e)) = window.map(|w| w.close()) {
                eprintln!("[menu] failed to close the window: {e}");
            }
        }
        MenuAct::ToPage => {
            if let Err(e) = app.emit_to("main", "menu", id) {
                eprintln!("[menu] failed to emit menu event {id}: {e}");
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn on_menu_event(_app: &tauri::AppHandle, _event: tauri::menu::MenuEvent) {}

/// Enable/disable a menu item (role/route gating from the frontend).
#[tauri::command]
pub fn menu_set_enabled(app: tauri::AppHandle, id: String, enabled: bool) {
    #[cfg(target_os = "macos")]
    {
        if let Some(handles) = app.try_state::<MenuHandles>() {
            if let Some(i) = handles.items.get(id.as_str()) {
                let _ = i.set_enabled(enabled);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, id, enabled);
    }
}

/// The sidebar shows other rows (another space, another role), and the number
/// keys follow them: ⌘n opens the nth row. `order` is the pages in the order
/// of their keys, the rows shown first and the pages not shown after them
/// (packages/shared/lib/menu-shortcuts.ts `goKeyOrder`).
#[tauri::command]
pub fn menu_set_go_keys(app: tauri::AppHandle, order: Vec<String>) {
    #[cfg(target_os = "macos")]
    {
        let Some(handles) = app.try_state::<MenuHandles>() else {
            return;
        };
        let Some(keys) = go_accelerators(&order) else {
            return;
        };
        // An item's key can be moved but not taken away, and two items must
        // never share one: every page first steps aside to a key nothing
        // uses, then takes its new one.
        for (i, (id, _)) in keys.iter().enumerate() {
            if let Some(item) = handles.items.get(id) {
                let _ = item.set_accelerator(Some(format!("Cmd+Ctrl+Alt+Shift+{}", i + 1)));
            }
        }
        for (id, key) in &keys {
            if let Some(item) = handles.items.get(id) {
                let _ = item.set_accelerator(Some(key.as_str()));
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, order);
    }
}

/// A page this build doesn't release (apps/desktop/src/lib/release-flags.ts)
/// leaves the Go menu, rather than sit there greyed out. Only Go pages; doing
/// it twice is harmless.
#[tauri::command]
pub fn menu_remove_go_item(app: tauri::AppHandle, id: String) {
    #[cfg(target_os = "macos")]
    {
        let Some(handles) = app.try_state::<MenuHandles>() else {
            return;
        };
        if !GO_PAGES.contains(&id.as_str()) {
            return;
        }
        if let Some(item) = handles.items.get(id.as_str()) {
            let _ = handles.go.remove(item);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, id);
    }
}

/// The game page's tab bar came or went. While it is there the File menu has
/// Close Tab on ⌘W and Close Window on ⇧⌘W, as in Safari; without it there is
/// no Close Tab and ⌘W closes the window, as everywhere else in the app.
#[tauri::command]
pub fn menu_game_tabs(app: tauri::AppHandle, shown: bool) {
    #[cfg(target_os = "macos")]
    {
        use std::sync::atomic::Ordering;
        let Some(handles) = app.try_state::<MenuHandles>() else {
            return;
        };
        if handles.close_tab_shown.swap(shown, Ordering::SeqCst) == shown {
            return;
        }
        let (Some(tab), Some(window)) = (handles.items.get(CLOSE_TAB), handles.items.get(CLOSE_WINDOW)) else {
            return;
        };
        // Never both on ⌘W: Close Window gives it up before Close Tab comes
        // in, and takes it back once Close Tab is out.
        if shown {
            let _ = window.set_accelerator(Some("CmdOrCtrl+Shift+W"));
            let _ = handles.file.insert(tab, CLOSE_TAB_POSITION);
        } else {
            let _ = handles.file.remove(tab);
            let _ = window.set_accelerator(Some("CmdOrCtrl+W"));
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, shown);
    }
}

/// The open games changed (opened, closed, renamed, another shown): the Window
/// menu lists them after Show Next Game Tab, the one on screen checked, as a
/// Mac app lists its open documents. Rebuilt whole: there are six at most.
#[tauri::command]
pub fn menu_open_games(app: tauri::AppHandle, games: Vec<OpenGame>) {
    #[cfg(target_os = "macos")]
    {
        let Some(handles) = app.try_state::<MenuHandles>() else {
            return;
        };
        let Ok(mut listed) = handles.open_games.lock() else {
            return;
        };
        for item in listed.drain(..) {
            let _ = match &item {
                OpenGameItem::Separator(s) => handles.window.remove(s),
                OpenGameItem::Game(g) => handles.window.remove(g),
            };
        }
        if games.is_empty() {
            return;
        }
        // After Minimize, Zoom, a separator and the two Show items; macOS adds its window list after these.
        let mut at = 5;
        if let Ok(sep) = PredefinedMenuItem::separator(&app) {
            if handles.window.insert(&sep, at).is_ok() {
                at += 1;
                listed.push(OpenGameItem::Separator(sep));
            }
        }
        for game in games {
            let Ok(item) = CheckMenuItemBuilder::with_id(open_game_menu_id(&game.id), &game.title)
                .checked(game.shown)
                .build(&app)
            else {
                continue;
            };
            if handles.window.insert(&item, at).is_ok() {
                at += 1;
                listed.push(OpenGameItem::Game(item));
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, games);
    }
}

/// Retitle a menu item (Show/Hide Sidebar follows the panel it toggles).
#[tauri::command]
pub fn menu_set_text(app: tauri::AppHandle, id: String, text: String) {
    #[cfg(target_os = "macos")]
    {
        if let Some(handles) = app.try_state::<MenuHandles>() {
            if let Some(i) = handles.items.get(id.as_str()) {
                let _ = i.set_text(text);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, id, text);
    }
}

/// Reflect the current next-themes value in the Appearance checkmarks.
/// next-themes stays the single source of truth; the menu is a projection.
#[tauri::command]
pub fn menu_sync_theme(app: tauri::AppHandle, theme: String) {
    #[cfg(target_os = "macos")]
    {
        if let Some(handles) = app.try_state::<MenuHandles>() {
            for (id, item) in &handles.appearance {
                let checked = id.ends_with(theme.as_str());
                let _ = item.set_checked(checked);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, theme);
    }
}

/// The game timeline's layers as the page has them: each item checked while
/// its layer is shown, and on only while the game view is on screen.
#[tauri::command]
pub fn menu_sync_timeline(app: tauri::AppHandle, hidden: Vec<String>, enabled: bool) {
    #[cfg(target_os = "macos")]
    {
        if let Some(handles) = app.try_state::<MenuHandles>() {
            for (id, item) in &handles.timeline {
                let layer = id.trim_start_matches("timeline-");
                let _ = item.set_checked(!hidden.iter().any(|h| h == layer));
                let _ = item.set_enabled(enabled);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, hidden, enabled);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn show_on_timeline_names_the_layers_the_page_keeps() {
        // packages/shared/lib/game-strip.ts TIMELINE_LAYERS, in its order: the page reads the layer off the id.
        let ids: Vec<&str> = TIMELINE_ITEMS.iter().map(|(id, _)| *id).collect();
        assert_eq!(ids, ["timeline-runs", "timeline-timeouts", "timeline-lead", "timeline-clutch"]);
    }

    #[test]
    fn close_tab_and_close_window_are_for_the_window_in_front() {
        // Behind the About panel or a file dialog, ⌘W is not for the main window.
        assert_eq!(menu_act(CLOSE_TAB, false), MenuAct::Nothing);
        assert_eq!(menu_act(CLOSE_WINDOW, false), MenuAct::Nothing);
        // In front, Close Window closes it here and Close Tab goes to the page.
        assert_eq!(menu_act(CLOSE_WINDOW, true), MenuAct::CloseWindow);
        assert_eq!(menu_act(CLOSE_TAB, true), MenuAct::ToPage);
        // The rest act on the main window whatever is in front of it, as in Safari.
        assert_eq!(menu_act("new-game-tab", false), MenuAct::ToPage);
        assert_eq!(menu_act("reopen-game-tab", false), MenuAct::ToPage);
        assert_eq!(menu_act("new-game-tab", true), MenuAct::ToPage);
        assert_eq!(menu_act("search", false), MenuAct::ToPage);
    }

    #[test]
    fn the_number_keys_go_to_the_pages_in_the_order_given() {
        let order = |ids: &[&str]| ids.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // A personal space: the Library is the third row, Teams the fourth, Highlights the fifth, and Shared Playlists, not shown, takes the key after the rows.
        let keys = go_accelerators(&order(&["go-playlists", "go-reports", "go-library", "go-teams", "go-highlights", "go-my-playlists"])).unwrap();
        assert_eq!(
            keys,
            vec![
                ("go-playlists", "CmdOrCtrl+1".to_string()),
                ("go-reports", "CmdOrCtrl+2".to_string()),
                ("go-library", "CmdOrCtrl+3".to_string()),
                ("go-teams", "CmdOrCtrl+4".to_string()),
                ("go-highlights", "CmdOrCtrl+5".to_string()),
                ("go-my-playlists", "CmdOrCtrl+6".to_string()),
            ]
        );
        // Anything but each page once is refused: a key would be lost or shared.
        assert!(go_accelerators(&order(&["go-playlists", "go-reports", "go-library", "go-teams", "go-my-playlists"])).is_none());
        assert!(go_accelerators(&order(&["go-playlists", "go-playlists", "go-reports", "go-library", "go-teams", "go-highlights"])).is_none());
        assert!(go_accelerators(&order(&["go-playlists", "go-reports", "go-library", "go-teams", "go-highlights", "settings"])).is_none());
        assert!(go_accelerators(&order(&["go-playlists", "go-reports", "go-library", "go-teams", "go-highlights", "go-my-playlists", "go-organization"])).is_none());
    }

    #[test]
    fn organization_takes_the_key_after_the_rows() {
        assert_eq!(ORGANIZATION_KEY, "CmdOrCtrl+7");
        let order: Vec<String> = GO_PAGES.iter().map(|s| s.to_string()).collect();
        let keys = go_accelerators(&order).unwrap();
        assert!(keys.iter().all(|(_, key)| key != ORGANIZATION_KEY));
    }
}
