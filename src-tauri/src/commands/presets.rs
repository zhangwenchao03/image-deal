use crate::models::CompressionPreset;
use crate::storage;

/// Return built-in presets followed by persisted custom user presets.
#[tauri::command]
pub fn get_presets() -> Result<Vec<CompressionPreset>, String> {
    storage::load_all_presets()
}

/// Create or update a custom compression preset.
#[tauri::command]
pub fn save_preset(preset: CompressionPreset) -> Result<CompressionPreset, String> {
    storage::save_custom_preset(preset)
}

/// Delete a custom compression preset by ID.
#[tauri::command]
pub fn delete_preset(id: String) -> Result<(), String> {
    storage::delete_custom_preset(&id)
}
