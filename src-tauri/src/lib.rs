pub mod characters;
pub mod config;
pub mod diag;
pub mod fullscreen;
pub mod input;
pub mod ipc;
pub mod tray;

use characters::CharacterStore;
use config::ConfigStore;
use diag::DiagLogger;
use input::InputHookHandle;
use ipc::AppState;
use std::sync::Arc;
use tauri::Manager;
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(state) = app.try_state::<AppState>() {
                state.diag.log("single-instance: focused existing instance");
            }
            let _ = tray::show_and_focus_pet(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .on_menu_event(|app, event| {
            tray::handle_menu_action(app, event.id().as_ref());
        })
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .expect("failed to resolve app config directory");
            let diag = Arc::new(DiagLogger::new(config_dir.join("diag.log")));
            let user_chars_dir = config_dir.join("characters");
            let builtin_chars_dir =
                CharacterStore::discover_builtin_dir(app.path().resource_dir().ok());
            let character_store =
                CharacterStore::new(builtin_chars_dir, user_chars_dir, Arc::clone(&diag));
            let store = ConfigStore::new(config_dir);
            let loaded = store.load_or_init();

            if loaded.imported_legacy {
                let src = loaded
                    .import_source
                    .as_ref()
                    .map(|p| p.display().to_string())
                    .unwrap_or_else(|| "legacy".to_string());
                diag.log(&format!(
                    "import legacy settings from {} -> persisted to {} (scale={}, breed={})",
                    src,
                    store.primary_path().display(),
                    loaded.stored.settings.scale,
                    loaded.stored.settings.breed
                ));
                if let Some(ref err) = loaded.save_error {
                    diag.log(&format!("import persist error: {err}"));
                }
            } else if let Some(ref err) = loaded.load_error {
                diag.log(&format!(
                    "import skipped; own settings load error at {} ({err}), using defaults (scale={})",
                    store.primary_path().display(),
                    loaded.stored.settings.scale
                ));
            } else {
                diag.log(&format!(
                    "import skipped; loaded own settings from {} (scale={}, breed={})",
                    store.primary_path().display(),
                    loaded.stored.settings.scale,
                    loaded.stored.settings.breed
                ));
            }
            if loaded.reset_click_through {
                diag.log("click_through reset on launch");
            }

            let always_on_top = loaded.stored.settings.always_on_top;
            let initial_click_through = loaded.stored.settings.click_through;
            let initial_privacy = loaded.stored.settings.privacy_mode;
            let initial_paused = loaded.stored.settings.paused;

            let input_hook = InputHookHandle::start(
                app.handle().clone(),
                Arc::clone(&diag),
                initial_privacy,
                initial_paused,
            );
            let state = AppState::new(
                store,
                character_store,
                diag,
                loaded.stored,
                loaded.imported_legacy,
                input_hook,
            );

            app.manage(state);

            if let Some(win) = app.get_webview_window(tray::MAIN_WINDOW_LABEL) {
                let _ = win.set_skip_taskbar(true);
                let _ = win.set_always_on_top(always_on_top);
            }

            tray::restore_or_default_position(app.handle());

            if let Some(win) = app.get_webview_window(tray::MAIN_WINDOW_LABEL) {
                match tray::apply_pet_window_exstyle(&win, initial_click_through) {
                    Ok(ex) => app.state::<AppState>().diag.log(&format!(
                        "window exstyle initialized: 0x{ex:08X} (clickThrough={initial_click_through})"
                    )),
                    Err(err) => app
                        .state::<AppState>()
                        .diag
                        .log(&format!("window exstyle init error: {err}")),
                }
                let _ = tray::show_pet_window_noactivate(&win);
            }

            app.state::<AppState>()
                .input_hook
                .refresh_window_metrics(app.handle());
            tray::setup_tray(app.handle())?;
            ipc::attach_main_window_handlers(app.handle());
            app.state::<AppState>()
                .start_system_monitor(app.handle().clone());

            app.state::<AppState>()
                .diag
                .log("application setup complete");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ipc::get_state,
            ipc::get_settings_state,
            ipc::update_settings,
            ipc::set_hit_regions,
            ipc::begin_drag,
            ipc::reset_position,
            ipc::reset_window_bounds,
            ipc::pet_hidden,
            ipc::set_pet_hidden,
            ipc::autostart_enabled,
            ipc::set_autostart,
            ipc::open_link,
            ipc::open_privacy_settings,
            ipc::request_permission,
            ipc::list_running_apps,
            ipc::pick_fullscreen_app,
            ipc::show_pet_menu,
            ipc::open_settings,
            ipc::quit_app,
            ipc::diag_note,
            ipc::list_characters,
            ipc::reload_characters,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Dorami Pet");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.shutdown();
            }
        }
    });
}
