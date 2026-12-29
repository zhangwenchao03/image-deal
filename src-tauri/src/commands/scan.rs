use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use tauri::State;
use uuid::Uuid;
use walkdir::WalkDir;

use crate::engine::decode::{
    detect_format_from_bytes, detect_format_from_path, probe_dimensions, probe_dimensions_from_bytes,
};
use crate::models::{ImageFormat, ScannedFile};
use crate::state::AppState;

/// Normalize a path string into a deduplication key (case-insensitive on Windows).
fn dedup_key(path: &Path) -> String {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let s = canonical.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        s.to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        s
    }
}

/// Convert a relative `Path` to forward-slash normalized string for consistent cross-platform IPC.
fn normalize_relative_path(rel: &Path) -> String {
    rel.to_string_lossy().replace('\\', "/")
}

fn scan_single_file(file_path: &Path, root_dir: &Path) -> Option<ScannedFile> {
    let format = detect_format_from_path(file_path)?;
    let meta = fs::metadata(file_path).ok()?;
    if !meta.is_file() {
        return None;
    }

    let (width, height) = probe_dimensions(file_path, format).ok()?;
    let name = file_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "image".to_string());

    let relative = file_path
        .strip_prefix(root_dir)
        .map(normalize_relative_path)
        .unwrap_or_else(|_| name.clone());

    Some(ScannedFile {
        id: Uuid::new_v4().to_string(),
        path: file_path.to_string_lossy().into_owned(),
        relative_path: relative,
        root_dir: root_dir.to_string_lossy().into_owned(),
        name,
        format,
        original_size: meta.len(),
        width,
        height,
    })
}

/// Core synchronous path scanner (shared by IPC command and Rust tests).
pub fn scan_paths_sync(paths: &[String]) -> Vec<ScannedFile> {
    let mut seen = HashSet::<String>::new();
    let mut results = Vec::new();

    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        if !path.exists() {
            continue;
        }

        if path.is_file() {
            let key = dedup_key(&path);
            if !seen.insert(key) {
                continue;
            }
            let root_dir = path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            if let Some(scanned) = scan_single_file(&path, &root_dir) {
                results.push(scanned);
            }
        } else if path.is_dir() {
            let root_dir = path.clone();
            for entry in WalkDir::new(&path)
                .follow_links(false)
                .into_iter()
                .filter_map(|e| e.ok())
            {
                let entry_path = entry.path();
                if !entry.file_type().is_file() {
                    continue;
                }
                if detect_format_from_path(entry_path).is_none() {
                    continue;
                }
                let key = dedup_key(entry_path);
                if !seen.insert(key) {
                    continue;
                }
                if let Some(scanned) = scan_single_file(entry_path, &root_dir) {
                    results.push(scanned);
                }
            }
        }
    }

    results
}

/// Recursively scan file/folder paths and return deduplicated supported image entries.
#[tauri::command]
pub async fn scan_paths(paths: Vec<String>) -> Result<Vec<ScannedFile>, String> {
    tauri::async_runtime::spawn_blocking(move || scan_paths_sync(&paths))
        .await
        .map_err(|e| format!("Scan task failed: {e}"))
}

/// Sanitize a user/clipboard filename stem so it is safe on Windows & macOS filesystems.
fn sanitize_filename_stem(name: &str) -> String {
    let stem = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("clipboard");
    let cleaned: String = stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "clipboard".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

/// Core synchronous clipboard image importer.
pub fn import_clipboard_image_sync(
    bytes_base64: &str,
    name: &str,
) -> Result<ScannedFile, String> {
    // Strip optional data URL prefix (e.g., `data:image/png;base64,...`).
    let b64_payload = bytes_base64
        .trim()
        .split_once(',')
        .map(|(_, payload)| payload)
        .unwrap_or_else(|| bytes_base64.trim());

    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(b64_payload)
        .map_err(|e| format!("Invalid base64 clipboard image data: {e}"))?;

    if raw_bytes.is_empty() {
        return Err("Clipboard image data is empty".to_string());
    }

    // Detect format directly from magic bytes; if unknown (e.g., BMP/TIFF from clipboard), convert to PNG.
    let (final_bytes, format) = match detect_format_from_bytes(&raw_bytes) {
        Some(fmt) => (raw_bytes, fmt),
        None => {
            let decoded = image::load_from_memory(&raw_bytes)
                .map_err(|e| format!("Unsupported clipboard image format: {e}"))?;
            let png_bytes = crate::engine::encode::encode_display_png(&decoded)
                .map_err(|e| format!("Failed to convert clipboard image to PNG: {e}"))?;
            (png_bytes, ImageFormat::Png)
        }
    };

    let (width, height) = probe_dimensions_from_bytes(&final_bytes, format)
        .map_err(|e| format!("Failed to read clipboard image dimensions: {e}"))?;

    let temp_dir = std::env::temp_dir().join("imagedeal-clipboard");
    fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create clipboard temp directory: {e}"))?;

    let safe_stem = sanitize_filename_stem(name);
    let ext = format.extension();
    let file_name = format!("{}_{}.{}", safe_stem, Uuid::new_v4().simple(), ext);
    let file_path = temp_dir.join(&file_name);

    fs::write(&file_path, &final_bytes)
        .map_err(|e| format!("Failed to save clipboard image: {e}"))?;

    let display_name = if name.trim().is_empty() {
        format!("clipboard.{ext}")
    } else if Path::new(name).extension().is_some() {
        name.trim().to_string()
    } else {
        format!("{}.{ext}", name.trim())
    };

    Ok(ScannedFile {
        id: Uuid::new_v4().to_string(),
        path: file_path.to_string_lossy().into_owned(),
        relative_path: display_name.clone(),
        root_dir: temp_dir.to_string_lossy().into_owned(),
        name: display_name,
        format,
        original_size: final_bytes.len() as u64,
        width,
        height,
    })
}

/// Decode base64 clipboard image bytes, save to app temp directory, and return a `ScannedFile`.
#[tauri::command]
pub async fn import_clipboard_image(
    bytes_base64: String,
    name: String,
) -> Result<ScannedFile, String> {
    tauri::async_runtime::spawn_blocking(move || import_clipboard_image_sync(&bytes_base64, &name))
        .await
        .map_err(|e| format!("Clipboard import task failed: {e}"))?
}

/// Drain any file/folder paths passed via CLI arguments when the app was cold-launched.
#[tauri::command]
pub fn get_initial_open_paths(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let mut guard = state
        .initial_open_paths
        .lock()
        .map_err(|_| "Failed to acquire initial_open_paths lock".to_string())?;
    Ok(std::mem::take(&mut *guard))
}
