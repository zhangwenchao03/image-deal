use crate::models::{AppSettings, LifetimeStats};
use crate::storage;

/// Load persisted application settings (falling back to defaults).
#[tauri::command]
pub fn get_settings() -> Result<AppSettings, String> {
    let mut settings = storage::load_settings()?;
    #[cfg(windows)]
    {
        if let Ok(actual) = crate::commands::system::get_context_menu_status() {
            settings.context_menu_enabled = actual;
        }
    }
    Ok(settings)
}

/// Save application settings to disk.
#[tauri::command]
pub fn save_settings(settings: AppSettings) -> Result<AppSettings, String> {
    storage::save_settings(settings)
}

/// Return cumulative lifetime compression statistics.
#[tauri::command]
pub fn get_lifetime_stats() -> Result<LifetimeStats, String> {
    Ok(storage::load_settings()?.lifetime_stats)
}
