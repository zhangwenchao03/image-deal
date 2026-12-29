use serde::{Deserialize, Serialize};

/// Event name constants matching `IPC_EVENTS` in `src/types/ipc.ts`.
pub mod events {
    pub const BATCH_PROGRESS: &str = "batch:progress";
    pub const BATCH_COMPLETE: &str = "batch:complete";
    pub const APP_OPEN_PATHS: &str = "app:open-paths";
    pub const UPDATE_DOWNLOAD_PROGRESS: &str = "update:download-progress";
}

/// Built-in preset ID constants matching `BUILTIN_PRESET_IDS` in `src/types/ipc.ts`.
pub mod builtin_preset_ids {
    pub const HIGH_QUALITY: &str = "builtin-high-quality";
    pub const BALANCED: &str = "builtin-balanced";
    pub const HIGH_COMPRESSION: &str = "builtin-high-compression";
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImageFormat {
    Jpeg,
    Png,
    Webp,
    Avif,
}

impl ImageFormat {
    pub fn extension(self) -> &'static str {
        match self {
            ImageFormat::Jpeg => "jpg",
            ImageFormat::Png => "png",
            ImageFormat::Webp => "webp",
            ImageFormat::Avif => "avif",
        }
    }

    pub fn mime_type(self) -> &'static str {
        match self {
            ImageFormat::Jpeg => "image/jpeg",
            ImageFormat::Png => "image/png",
            ImageFormat::Webp => "image/webp",
            ImageFormat::Avif => "image/avif",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TargetFormat {
    Original,
    Jpeg,
    Png,
    Webp,
    Avif,
}

impl TargetFormat {
    pub fn resolve(self, original: ImageFormat) -> ImageFormat {
        match self {
            TargetFormat::Original => original,
            TargetFormat::Jpeg => ImageFormat::Jpeg,
            TargetFormat::Png => ImageFormat::Png,
            TargetFormat::Webp => ImageFormat::Webp,
            TargetFormat::Avif => ImageFormat::Avif,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BuiltinPresetKey {
    HighQuality,
    Balanced,
    HighCompression,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ResizeMode {
    MaxDimensions,
    Percentage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OutputMode {
    Directory,
    Suffix,
    Overwrite,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BatchItemStatus {
    Processing,
    Done,
    SkippedLarger,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ThemeMode {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Language {
    Zh,
    En,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressionConfig {
    pub target_format: TargetFormat,
    pub quality: u8,
    pub lossless: bool,
    pub png_lossy: bool,
    pub target_size_enabled: bool,
    pub target_size_kb: u32,

    pub resize_enabled: bool,
    pub resize_mode: ResizeMode,
    pub max_width: u32,
    pub max_height: u32,
    pub scale_percent: u32,
    pub allow_upscale: bool,

    pub keep_exif: bool,
    pub keep_icc: bool,

    pub output_mode: OutputMode,
    pub output_dir: String,
    pub preserve_folder_structure: bool,
    pub suffix: String,
    pub move_to_trash_on_overwrite: bool,
    pub keep_original_if_larger: bool,
}

impl Default for CompressionConfig {
    fn default() -> Self {
        Self {
            target_format: TargetFormat::Original,
            quality: 80,
            lossless: false,
            png_lossy: true,
            target_size_enabled: false,
            target_size_kb: 200,
            resize_enabled: false,
            resize_mode: ResizeMode::MaxDimensions,
            max_width: 1920,
            max_height: 1080,
            scale_percent: 50,
            allow_upscale: false,
            keep_exif: false,
            keep_icc: true,
            output_mode: OutputMode::Suffix,
            output_dir: String::new(),
            preserve_folder_structure: true,
            suffix: "_min".to_string(),
            move_to_trash_on_overwrite: true,
            keep_original_if_larger: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressionPreset {
    pub id: String,
    pub name: String,
    pub is_builtin: bool,
    pub builtin_key: Option<BuiltinPresetKey>,
    pub config: CompressionConfig,
}

pub fn builtin_presets() -> Vec<CompressionPreset> {
    vec![
        CompressionPreset {
            id: builtin_preset_ids::HIGH_QUALITY.to_string(),
            name: "High Quality".to_string(),
            is_builtin: true,
            builtin_key: Some(BuiltinPresetKey::HighQuality),
            config: CompressionConfig {
                quality: 92,
                lossless: false,
                png_lossy: false,
                ..CompressionConfig::default()
            },
        },
        CompressionPreset {
            id: builtin_preset_ids::BALANCED.to_string(),
            name: "Balanced".to_string(),
            is_builtin: true,
            builtin_key: Some(BuiltinPresetKey::Balanced),
            config: CompressionConfig {
                quality: 80,
                lossless: false,
                png_lossy: true,
                ..CompressionConfig::default()
            },
        },
        CompressionPreset {
            id: builtin_preset_ids::HIGH_COMPRESSION.to_string(),
            name: "High Compression".to_string(),
            is_builtin: true,
            builtin_key: Some(BuiltinPresetKey::HighCompression),
            config: CompressionConfig {
                quality: 62,
                lossless: false,
                png_lossy: true,
                ..CompressionConfig::default()
            },
        },
    ]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub id: String,
    pub path: String,
    pub relative_path: String,
    pub root_dir: String,
    pub name: String,
    pub format: ImageFormat,
    pub original_size: u64,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchStartResult {
    pub batch_id: String,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProgressEvent {
    pub id: String,
    pub status: BatchItemStatus,
    pub compressed_size: Option<u64>,
    pub output_path: Option<String>,
    pub output_format: Option<ImageFormat>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub saved_bytes: Option<i64>,
    pub saved_percent: Option<f64>,
    pub warning: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LifetimeStats {
    pub total_files: u64,
    pub total_saved_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchCompleteEvent {
    pub total: usize,
    pub succeeded: usize,
    pub skipped_larger: usize,
    pub failed: usize,
    pub cancelled: bool,
    pub total_original_bytes: u64,
    pub total_compressed_bytes: u64,
    pub total_saved_bytes: i64,
    pub duration_ms: u64,
    pub lifetime_stats: LifetimeStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResult {
    pub original_path: String,
    pub original_data_url: String,
    pub compressed_data_url: String,
    pub original_format: ImageFormat,
    pub compressed_format: ImageFormat,
    pub original_size: u64,
    pub compressed_size: u64,
    pub original_width: u32,
    pub original_height: u32,
    pub width: u32,
    pub height: u32,
    pub saved_bytes: i64,
    pub saved_percent: f64,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: ThemeMode,
    pub language: Language,
    pub auto_compress_on_drop: bool,
    pub concurrency: u32,
    pub context_menu_enabled: bool,
    pub last_config: CompressionConfig,
    pub active_preset_id: Option<String>,
    pub lifetime_stats: LifetimeStats,
}

impl Default for AppSettings {
    fn default() -> Self {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get() as u32)
            .unwrap_or(4);
        Self {
            theme: ThemeMode::System,
            language: Language::Zh,
            auto_compress_on_drop: false,
            concurrency: cores.clamp(1, 8),
            context_menu_enabled: false,
            last_config: CompressionConfig::default(),
            active_preset_id: Some(builtin_preset_ids::BALANCED.to_string()),
            lifetime_stats: LifetimeStats::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub cpu_cores: u32,
    pub default_concurrency: u32,
    pub platform: String,
    pub supports_context_menu: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub published_at: Option<String>,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgressEvent {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadResult {
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
    /// "auto_install_and_relaunch" | "opened_manually"
    pub mode: String,
    pub install_dir: Option<String>,
    pub will_exit: bool,
}
