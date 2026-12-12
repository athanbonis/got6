// No console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod applog;
mod claude;
mod links;
mod server;
mod updates;

use applog::Log;
use links::Nav;
use std::sync::atomic::{AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

const MINIMIZED: &str = "--minimized";
const STARTING: &str = "Starting Got6…";
const STOPPED: &str = "Got6 stopped.";
const RESTART: &str = "Restart";
const ALREADY_TITLE: &str = "Got6 is already running";
const ALREADY_TEXT: &str = "It was started outside this app, for example in a terminal.\n\nTo use it, run got6 open: it opens in your browser.\nTo use it here, quit that one (Ctrl+C in its terminal) and press Try again.";
const TRY_AGAIN: &str = "Try again";

// What the app's own page shows: an optional title, text, and a button that starts Got6 again.
#[derive(Clone)]
struct Status {
    title: &'static str,
    text: String,
    button: Option<&'static str>,
}

struct Shared {
    // The server this app started, if any. Only that one is stopped on quit.
    owned: Mutex<Option<server::Owned>>,
    // Each start gets a number, so a late exit from an old server is ignored.
    generation: AtomicU64,
    // The port of the Got6 the window shows, 0 while none.
    port: AtomicU16,
    // The app's own page, for going back to it after a crash.
    local_url: Mutex<Option<Url>>,
    status: Mutex<Status>,
    launch: server::Launch,
    log: Arc<Log>,
}

fn shared(app: &AppHandle) -> tauri::State<'_, Shared> {
    app.state::<Shared>()
}

pub fn log_line(app: &AppHandle, text: &str) {
    shared(app).log.line("app", text);
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn stop_owned(app: &AppHandle) {
    let state = shared(app);
    state.generation.fetch_add(1, Ordering::SeqCst);
    let owned = state.owned.lock().ok().and_then(|mut slot| slot.take());
    if let Some(owned) = owned {
        owned.stop();
    }
}

// Shows the status on the app's own page, now if it is loaded and again whenever it loads.
fn set_status(app: &AppHandle, title: &'static str, text: &str, button: Option<&'static str>) {
    let status = Status { title, text: text.to_string(), button };
    if let Ok(mut slot) = shared(app).status.lock() {
        *slot = status.clone();
    }
    if let Some(window) = app.get_webview_window("main") {
        if window.url().map(|url| links::is_local_page(&url)).unwrap_or(false) {
            push_status(&window, &status);
        }
    }
}

fn push_status(window: &WebviewWindow, status: &Status) {
    let args = serde_json::to_string(&(status.title, &status.text, status.button)).unwrap_or_else(|_| "[\"\", \"\", null]".to_string());
    let _ = window.eval(format!("window.showStatus && showStatus(...{args})"));
}

fn go_local(app: &AppHandle) {
    let local = shared(app).local_url.lock().ok().and_then(|slot| slot.clone());
    if let (Some(window), Some(url)) = (app.get_webview_window("main"), local) {
        let _ = window.navigate(url);
    }
}

// Never blocks: window getters wait on the main thread, so all of this runs on its own thread.
pub fn load_got6(app: AppHandle) {
    std::thread::spawn(move || {
        set_status(&app, "", STARTING, None);
        let state = shared(&app);
        let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let on_exit_app = app.clone();
        let on_exit = move || server_stopped(&on_exit_app, generation);
        match server::connect(&state.launch, state.log.clone(), on_exit) {
            Ok((url, owned)) => {
                let previous = state.owned.lock().ok().and_then(|mut slot| slot.replace(owned));
                if let Some(previous) = previous {
                    previous.stop();
                }
                match Url::parse(&url) {
                    Ok(url) => {
                        state.port.store(links::server_port(&url), Ordering::SeqCst);
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.navigate(url);
                        }
                    }
                    Err(error) => set_status(&app, "", &format!("Bad URL from Got6: {error}"), Some(RESTART)),
                }
            }
            // Not ours to sign in to: say how to use it instead (docs/security.md).
            Err(server::ConnectError::AlreadyRunning) => set_status(&app, ALREADY_TITLE, ALREADY_TEXT, Some(TRY_AGAIN)),
            Err(server::ConnectError::Failed(error)) => {
                state.log.line("app", &error);
                set_status(&app, "", &error, Some(RESTART));
            }
        }
    });
}

// The server this app started exited without being asked: say so, with a Restart button.
fn server_stopped(app: &AppHandle, generation: u64) {
    let state = shared(app);
    if state.generation.load(Ordering::SeqCst) != generation {
        return;
    }
    if let Some(owned) = state.owned.lock().ok().and_then(|mut slot| slot.take()) {
        owned.stop();
    }
    state.port.store(0, Ordering::SeqCst);
    set_status(app, "", STOPPED, Some(RESTART));
    go_local(app);
}

fn on_navigation(app: &AppHandle, url: &Url) -> bool {
    match links::classify(url, shared(app).port.load(Ordering::SeqCst)) {
        Nav::Allow => true,
        Nav::External => {
            open_external(app, url);
            false
        }
        Nav::Restart => {
            load_got6(app.clone());
            false
        }
        Nav::Block => false,
    }
}

fn open_external(app: &AppHandle, url: &Url) {
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        log_line(app, &format!("Could not open a link: {error}"));
    }
}

// A link that would open a new window: Got6's own pages stay in the main window, the rest go to the browser.
fn on_new_window(app: &AppHandle, url: &Url) {
    match links::classify(url, shared(app).port.load(Ordering::SeqCst)) {
        Nav::Allow => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.navigate(url.clone());
            }
        }
        Nav::External => open_external(app, url),
        Nav::Restart | Nav::Block => {}
    }
}

fn build_window(app: &tauri::App) -> tauri::Result<()> {
    let nav_app = app.handle().clone();
    let new_app = app.handle().clone();
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Got6")
        .inner_size(1280.0, 840.0)
        .min_inner_size(480.0, 360.0)
        .visible(false)
        .on_navigation(move |url| on_navigation(&nav_app, url))
        .on_new_window(move |url, _features| {
            on_new_window(&new_app, &url);
            NewWindowResponse::Deny
        })
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished && links::is_local_page(payload.url()) {
                let status = shared(window.app_handle()).status.lock().ok().map(|slot| slot.clone());
                if let Some(status) = status {
                    push_status(&window, &status);
                }
            }
        })
        .build()?;
    if let Ok(url) = window.url() {
        if let Ok(mut slot) = shared(app.handle()).local_url.lock() {
            *slot = Some(url);
        }
    }
    Ok(())
}

fn open_logs(app: &AppHandle) {
    let dir = shared(app).log.dir().to_string_lossy().to_string();
    if let Err(error) = app.opener().open_path(dir, None::<&str>) {
        log_line(app, &format!("Could not open the log folder: {error}"));
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Got6", true, None::<&str>)?;
    let login_on = app.autolaunch().is_enabled().unwrap_or(false);
    let login = CheckMenuItem::with_id(app, "login", "Start at login", true, login_on, None::<&str>)?;
    let updates = MenuItem::with_id(app, "updates", "Check for updates", true, None::<&str>)?;
    let logs = MenuItem::with_id(app, "logs", "Open logs", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &login, &updates, &logs, &quit])?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("Got6")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "login" => {
                let manager = app.autolaunch();
                let on = manager.is_enabled().unwrap_or(false);
                let _ = if on { manager.disable() } else { manager.enable() };
                let _ = login.set_checked(manager.is_enabled().unwrap_or(false));
            }
            "updates" => updates::check(app.clone(), true),
            "logs" => open_logs(app),
            "quit" => {
                stop_owned(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

// Once: when claude is not where the server will look, say how to get it.
fn claude_notice(app: &AppHandle) {
    let state = shared(app);
    let path = state.launch.path_env().unwrap_or_default();
    if claude::find_on_path(&path).is_some() {
        return;
    }
    let Ok(dir) = app.path().app_config_dir() else { return };
    let marker = dir.join(claude::SHOWN_MARKER);
    if marker.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(&marker, "");
    state.log.line("app", "claude was not found on PATH.");
    app.dialog().message(claude::MISSING_TEXT).title(claude::MISSING_TITLE).kind(MessageDialogKind::Warning).show(|_| {});
}

fn main() {
    let mut builder = tauri::Builder::default()
        // Must be the first plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![MINIMIZED])))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());
    // Off until a release sets an endpoint and a real public key (desktop/README.md), so the placeholders are never read.
    if updates::configured() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    let app = builder
        .setup(|app| {
            let log_dir = app.path().app_log_dir().unwrap_or_else(|_| std::env::temp_dir().join("got6-desktop"));
            let log = Arc::new(Log::open(log_dir));
            let launch = server::Launch::find(app.path().resource_dir().ok());
            log.line("app", &format!("Got6 desktop {} started", app.package_info().version));
            app.manage(Shared {
                owned: Mutex::new(None),
                generation: AtomicU64::new(0),
                port: AtomicU16::new(0),
                local_url: Mutex::new(None),
                status: Mutex::new(Status { title: "", text: STARTING.to_string(), button: None }),
                launch,
                log,
            });
            build_window(app)?;
            build_tray(app)?;
            if !std::env::args().any(|arg| arg == MINIMIZED) {
                show_main(app.handle());
            }
            load_got6(app.handle().clone());
            claude_notice(app.handle());
            updates::check(app.handle().clone(), false);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Close keeps the app in the tray; Quit is in the tray menu.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Got6");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            stop_owned(app);
        }
    });
}
