pub mod commands;
pub mod engine;
pub mod models;
pub mod state;
pub mod storage;

use tauri::{Emitter, Manager};

use crate::models::events;
use crate::state::AppState;

/// Extract candidate file/folder paths from CLI arguments (skipping executable path and flags).
fn extract_path_args(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-') && !arg.trim().is_empty())
        .cloned()
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_args: Vec<String> = std::env::args().collect();
    let initial_paths = extract_path_args(&initial_args);

    tauri::Builder::default()
        .manage(AppState::new(initial_paths))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let paths = extract_path_args(&args);
            if !paths.is_empty() {
                let _ = app.emit(events::APP_OPEN_PATHS, paths);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::scan::scan_paths,
            commands::scan::import_clipboard_image,
            commands::scan::get_initial_open_paths,
            commands::compress::start_batch,
            commands::compress::cancel_batch,
            commands::compress::preview_compress,
            commands::presets::get_presets,
            commands::presets::save_preset,
            commands::presets::delete_preset,
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::settings::get_lifetime_stats,
            commands::system::set_context_menu_enabled,
            commands::system::get_context_menu_status,
            commands::system::reveal_in_explorer,
            commands::system::get_system_info,
            commands::update::check_for_updates,
            commands::update::download_update,
            commands::update::install_update,
            commands::update::open_external_url,
            commands::update::open_downloaded_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PixPress application");
}
