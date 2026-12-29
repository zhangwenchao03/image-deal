use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::{de::DeserializeOwned, Serialize};
use uuid::Uuid;

use crate::models::{
    builtin_preset_ids, builtin_presets, AppSettings, CompressionPreset, LifetimeStats,
};

const APP_DIR_NAME: &str = "PixPress";
const LEGACY_APP_DIR_NAME: &str = "ImageDeal";
const PRESETS_FILE: &str = "presets.json";
const SETTINGS_FILE: &str = "settings.json";

static STORAGE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn lock_storage() -> std::sync::MutexGuard<'static, ()> {
    STORAGE_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// One-time migration: if a config file is missing under `new_dir` (`PixPress`)
/// while a legacy file exists under `legacy_dir` (`ImageDeal`), copy it over seamlessly.
pub fn migrate_legacy_config_dirs(new_dir: &Path, legacy_dir: &Path) {
    for file_name in [PRESETS_FILE, SETTINGS_FILE] {
        let new_file = new_dir.join(file_name);
        let legacy_file = legacy_dir.join(file_name);
        if !new_file.exists() && legacy_file.is_file() {
            if fs::create_dir_all(new_dir).is_ok() {
                let _ = fs::copy(&legacy_file, &new_file);
            }
        }
    }
}

/// Return the default configuration directory (`dirs::config_dir()/PixPress`),
/// migrating legacy `ImageDeal` config files on first access if present.
pub fn app_config_dir() -> Result<PathBuf, String> {
    let base = dirs::config_dir()
        .ok_or_else(|| "Unable to determine OS configuration directory".to_string())?;
    let new_dir = base.join(APP_DIR_NAME);
    let legacy_dir = base.join(LEGACY_APP_DIR_NAME);
    let _guard = lock_storage();
    migrate_legacy_config_dirs(&new_dir, &legacy_dir);
    Ok(new_dir)
}

fn read_json_or_default<T: DeserializeOwned + Default>(path: &Path) -> T {
    match fs::read_to_string(path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => T::default(),
    }
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config directory: {e}"))?;
    }

    let json = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to serialize JSON: {e}"))?;

    let tmp_name = format!(".tmp_{}.json", Uuid::new_v4().simple());
    let tmp_path = path
        .parent()
        .map(|p| p.join(&tmp_name))
        .unwrap_or_else(|| PathBuf::from(&tmp_name));

    fs::write(&tmp_path, json)
        .map_err(|e| format!("Failed to write temp config file: {e}"))?;

    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to commit config file: {e}")
    })?;

    Ok(())
}

pub fn is_builtin_preset_id(id: &str) -> bool {
    matches!(
        id,
        builtin_preset_ids::HIGH_QUALITY
            | builtin_preset_ids::BALANCED
            | builtin_preset_ids::HIGH_COMPRESSION
    )
}

// --- Presets ---

pub fn load_all_presets() -> Result<Vec<CompressionPreset>, String> {
    let dir = app_config_dir()?;
    Ok(load_all_presets_in_dir(&dir))
}

pub fn load_all_presets_in_dir(dir: &Path) -> Vec<CompressionPreset> {
    let _guard = lock_storage();
    let mut all = builtin_presets();
    let custom: Vec<CompressionPreset> = read_json_or_default(&dir.join(PRESETS_FILE));
    for mut p in custom {
        if !is_builtin_preset_id(&p.id) {
            p.is_builtin = false;
            p.builtin_key = None;
            all.push(p);
        }
    }
    all
}

pub fn save_custom_preset(preset: CompressionPreset) -> Result<CompressionPreset, String> {
    let dir = app_config_dir()?;
    save_custom_preset_in_dir(&dir, preset)
}

pub fn save_custom_preset_in_dir(
    dir: &Path,
    mut preset: CompressionPreset,
) -> Result<CompressionPreset, String> {
    if preset.is_builtin || is_builtin_preset_id(&preset.id) {
        return Err("Built-in presets cannot be modified".to_string());
    }
    let trimmed_name = preset.name.trim().to_string();
    if trimmed_name.is_empty() {
        return Err("Preset name cannot be empty".to_string());
    }
    preset.name = trimmed_name;
    preset.is_builtin = false;
    preset.builtin_key = None;
    if preset.id.trim().is_empty() {
        preset.id = format!("custom-{}", Uuid::new_v4().simple());
    }

    let _guard = lock_storage();
    let path = dir.join(PRESETS_FILE);
    let mut custom: Vec<CompressionPreset> = read_json_or_default(&path);

    if let Some(existing) = custom.iter_mut().find(|p| p.id == preset.id) {
        *existing = preset.clone();
    } else {
        custom.push(preset.clone());
    }

    write_json_atomic(&path, &custom)?;
    Ok(preset)
}

pub fn delete_custom_preset(id: &str) -> Result<(), String> {
    let dir = app_config_dir()?;
    delete_custom_preset_in_dir(&dir, id)
}

pub fn delete_custom_preset_in_dir(dir: &Path, id: &str) -> Result<(), String> {
    if is_builtin_preset_id(id) {
        return Err("Built-in presets cannot be deleted".to_string());
    }

    let _guard = lock_storage();
    let path = dir.join(PRESETS_FILE);
    let mut custom: Vec<CompressionPreset> = read_json_or_default(&path);
    custom.retain(|p| p.id != id);
    write_json_atomic(&path, &custom)?;
    Ok(())
}

// --- Settings & Lifetime Stats ---

pub fn load_settings() -> Result<AppSettings, String> {
    let dir = app_config_dir()?;
    Ok(load_settings_in_dir(&dir))
}

pub fn load_settings_in_dir(dir: &Path) -> AppSettings {
    let _guard = lock_storage();
    read_json_or_default(&dir.join(SETTINGS_FILE))
}

pub fn save_settings(settings: AppSettings) -> Result<AppSettings, String> {
    let dir = app_config_dir()?;
    save_settings_in_dir(&dir, settings)
}

pub fn save_settings_in_dir(dir: &Path, mut settings: AppSettings) -> Result<AppSettings, String> {
    let _guard = lock_storage();
    let path = dir.join(SETTINGS_FILE);
    let existing: AppSettings = read_json_or_default(&path);

    // Preserve lifetime stats monotonically so stale UI state never resets accumulated savings.
    settings.lifetime_stats.total_files = settings
        .lifetime_stats
        .total_files
        .max(existing.lifetime_stats.total_files);
    settings.lifetime_stats.total_saved_bytes = settings
        .lifetime_stats
        .total_saved_bytes
        .max(existing.lifetime_stats.total_saved_bytes);

    write_json_atomic(&path, &settings)?;
    Ok(settings)
}

pub fn record_batch_stats(files_compressed: u64, saved_bytes: u64) -> LifetimeStats {
    match app_config_dir() {
        Ok(dir) => record_batch_stats_in_dir(&dir, files_compressed, saved_bytes),
        Err(_) => LifetimeStats {
            total_files: files_compressed,
            total_saved_bytes: saved_bytes,
        },
    }
}

pub fn record_batch_stats_in_dir(
    dir: &Path,
    files_compressed: u64,
    saved_bytes: u64,
) -> LifetimeStats {
    let _guard = lock_storage();
    let path = dir.join(SETTINGS_FILE);
    let mut settings: AppSettings = read_json_or_default(&path);
    settings.lifetime_stats.total_files = settings
        .lifetime_stats
        .total_files
        .saturating_add(files_compressed);
    settings.lifetime_stats.total_saved_bytes = settings
        .lifetime_stats
        .total_saved_bytes
        .saturating_add(saved_bytes);
    let _ = write_json_atomic(&path, &settings);
    settings.lifetime_stats
}
