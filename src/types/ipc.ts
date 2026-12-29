/**
 * Authoritative Frontend <-> Backend IPC contract for PixPress.
 * Mirrors `src-tauri/src/models.rs` (serde `rename_all = "camelCase"`).
 */

export type ImageFormat = "jpeg" | "png" | "webp" | "avif";

export type TargetFormat = "original" | ImageFormat;

export type BuiltinPresetKey = "highQuality" | "balanced" | "highCompression";

export type ResizeMode = "maxDimensions" | "percentage";

export type OutputMode = "directory" | "suffix" | "overwrite";

export type BatchItemStatus = "processing" | "done" | "skipped_larger" | "error";

export type ThemeMode = "system" | "light" | "dark";

export type Language = "zh" | "en";

export interface CompressionConfig {
  /** Target output format, or "original" to preserve each file's input format. */
  targetFormat: TargetFormat;
  /** Compression quality (1-100). */
  quality: number;
  /** Prefer lossless compression where supported (PNG / WebP). */
  lossless: boolean;
  /** Enable lossy palette quantization (imagequant) for PNG when `lossless` is false. */
  pngLossy: boolean;
  /** Enable target file size mode (binary-search quality to fit <= targetSizeKb). */
  targetSizeEnabled: boolean;
  /** Target maximum output file size in KiB when `targetSizeEnabled` is true. */
  targetSizeKb: number;

  /** Enable image resizing before encoding. */
  resizeEnabled: boolean;
  /** Resize strategy: constrain by max width/height or scale by percentage. */
  resizeMode: ResizeMode;
  /** Max width in pixels (used when `resizeMode === "maxDimensions"`). 0 means unconstrained. */
  maxWidth: number;
  /** Max height in pixels (used when `resizeMode === "maxDimensions"`). 0 means unconstrained. */
  maxHeight: number;
  /** Percentage scale (1-200, used when `resizeMode === "percentage"`). */
  scalePercent: number;
  /** Whether smaller images may be upscaled to fit target dimensions (default false). */
  allowUpscale: boolean;

  /** Preserve EXIF metadata (default false). EXIF orientation is ALWAYS auto-applied to pixels. */
  keepExif: boolean;
  /** Preserve ICC color profile (default true). */
  keepIcc: boolean;

  /** Output placement strategy. */
  outputMode: OutputMode;
  /** Destination directory when `outputMode === "directory"`. */
  outputDir: string;
  /** Preserve relative subfolder tree under `outputDir` (default true). */
  preserveFolderStructure: boolean;
  /** Filename suffix appended before extension when `outputMode === "suffix"` (default "_min"). */
  suffix: string;
  /** Move original file to OS recycle bin / trash before overwriting (default true). */
  moveToTrashOnOverwrite: boolean;
  /** Anti-bloat guard: skip writing / keep original if compressed result is larger (default true). */
  keepOriginalIfLarger: boolean;
}

export interface CompressionPreset {
  id: string;
  name: string;
  isBuiltin: boolean;
  builtinKey?: BuiltinPresetKey | null;
  config: CompressionConfig;
}

export interface ScannedFile {
  id: string;
  path: string;
  /** Relative path from `rootDir` (preserves subfolder hierarchy for dropped folders). */
  relativePath: string;
  /** Dropped root directory, or parent directory for standalone files. */
  rootDir: string;
  name: string;
  format: ImageFormat;
  originalSize: number;
  width: number;
  height: number;
}

export interface BatchStartResult {
  batchId: string;
  total: number;
}

export interface BatchProgressEvent {
  id: string;
  status: BatchItemStatus;
  compressedSize?: number | null;
  outputPath?: string | null;
  outputFormat?: ImageFormat | null;
  width?: number | null;
  height?: number | null;
  savedBytes?: number | null;
  savedPercent?: number | null;
  warning?: string | null;
  error?: string | null;
}

export interface LifetimeStats {
  totalFiles: number;
  totalSavedBytes: number;
}

export interface BatchCompleteEvent {
  total: number;
  succeeded: number;
  skippedLarger: number;
  failed: number;
  cancelled: boolean;
  totalOriginalBytes: number;
  totalCompressedBytes: number;
  totalSavedBytes: number;
  durationMs: number;
  lifetimeStats: LifetimeStats;
}

export interface PreviewResult {
  originalPath: string;
  originalDataUrl: string;
  compressedDataUrl: string;
  originalFormat: ImageFormat;
  compressedFormat: ImageFormat;
  originalSize: number;
  compressedSize: number;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  savedBytes: number;
  savedPercent: number;
  warning?: string | null;
}

export interface AppSettings {
  theme: ThemeMode;
  language: Language;
  autoCompressOnDrop: boolean;
  concurrency: number;
  contextMenuEnabled: boolean;
  lastConfig: CompressionConfig;
  activePresetId: string | null;
  lifetimeStats: LifetimeStats;
}

export interface SystemInfo {
  cpuCores: number;
  defaultConcurrency: number;
  platform: string;
  supportsContextMenu: boolean;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt: string | null;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
}

export interface UpdateDownloadProgressEvent {
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface UpdateDownloadResult {
  filePath: string;
  fileName: string;
  sizeBytes: number;
}

export type UpdateInstallMode = "auto_install_and_relaunch" | "opened_manually";

export interface UpdateInstallResult {
  mode: UpdateInstallMode;
  installDir: string | null;
  willExit: boolean;
}

/** Exact Tauri IPC command names registered in `src-tauri/src/lib.rs`. */
export const IPC_COMMANDS = {
  // Scanning & import
  SCAN_PATHS: "scan_paths",
  IMPORT_CLIPBOARD_IMAGE: "import_clipboard_image",
  GET_INITIAL_OPEN_PATHS: "get_initial_open_paths",

  // Compression & preview
  START_BATCH: "start_batch",
  CANCEL_BATCH: "cancel_batch",
  PREVIEW_COMPRESS: "preview_compress",

  // Presets
  GET_PRESETS: "get_presets",
  SAVE_PRESET: "save_preset",
  DELETE_PRESET: "delete_preset",

  // Settings, stats & system integration
  GET_SETTINGS: "get_settings",
  SAVE_SETTINGS: "save_settings",
  GET_LIFETIME_STATS: "get_lifetime_stats",
  SET_CONTEXT_MENU_ENABLED: "set_context_menu_enabled",
  GET_CONTEXT_MENU_STATUS: "get_context_menu_status",
  REVEAL_IN_EXPLORER: "reveal_in_explorer",
  GET_SYSTEM_INFO: "get_system_info",

  // Updates & external opening
  CHECK_FOR_UPDATES: "check_for_updates",
  DOWNLOAD_UPDATE: "download_update",
  INSTALL_UPDATE: "install_update",
  OPEN_EXTERNAL_URL: "open_external_url",
  OPEN_DOWNLOADED_FILE: "open_downloaded_file",
} as const;

/** Exact Tauri event names emitted from Rust to the webview. */
export const IPC_EVENTS = {
  /** Payload: `BatchProgressEvent` */
  BATCH_PROGRESS: "batch:progress",
  /** Payload: `BatchCompleteEvent` */
  BATCH_COMPLETE: "batch:complete",
  /** Payload: `string[]` (file/folder paths from CLI args or Explorer context menu) */
  APP_OPEN_PATHS: "app:open-paths",
  /** Payload: `UpdateDownloadProgressEvent` */
  UPDATE_DOWNLOAD_PROGRESS: "update:download-progress",
} as const;

export const DEFAULT_COMPRESSION_CONFIG: CompressionConfig = {
  targetFormat: "original",
  quality: 80,
  lossless: false,
  pngLossy: true,
  targetSizeEnabled: false,
  targetSizeKb: 200,
  resizeEnabled: false,
  resizeMode: "maxDimensions",
  maxWidth: 1920,
  maxHeight: 1080,
  scalePercent: 50,
  allowUpscale: false,
  keepExif: false,
  keepIcc: true,
  outputMode: "suffix",
  outputDir: "",
  preserveFolderStructure: true,
  suffix: "_min",
  moveToTrashOnOverwrite: true,
  keepOriginalIfLarger: true,
};

export const BUILTIN_PRESET_IDS = {
  HIGH_QUALITY: "builtin-high-quality",
  BALANCED: "builtin-balanced",
  HIGH_COMPRESSION: "builtin-high-compression",
} as const;

/**
 * Invoke argument payloads for each Tauri command (Tauri 2 maps JS camelCase keys to Rust snake_case params).
 */
export interface IpcCommandArgs {
  [IPC_COMMANDS.SCAN_PATHS]: { paths: string[] };
  [IPC_COMMANDS.IMPORT_CLIPBOARD_IMAGE]: { bytesBase64: string; name: string };
  [IPC_COMMANDS.GET_INITIAL_OPEN_PATHS]: Record<string, never>;
  [IPC_COMMANDS.START_BATCH]: {
    items: ScannedFile[];
    config: CompressionConfig;
    concurrency: number;
  };
  [IPC_COMMANDS.CANCEL_BATCH]: Record<string, never>;
  [IPC_COMMANDS.PREVIEW_COMPRESS]: { path: string; config: CompressionConfig };
  [IPC_COMMANDS.GET_PRESETS]: Record<string, never>;
  [IPC_COMMANDS.SAVE_PRESET]: { preset: CompressionPreset };
  [IPC_COMMANDS.DELETE_PRESET]: { id: string };
  [IPC_COMMANDS.GET_SETTINGS]: Record<string, never>;
  [IPC_COMMANDS.SAVE_SETTINGS]: { settings: AppSettings };
  [IPC_COMMANDS.GET_LIFETIME_STATS]: Record<string, never>;
  [IPC_COMMANDS.SET_CONTEXT_MENU_ENABLED]: { enabled: boolean };
  [IPC_COMMANDS.GET_CONTEXT_MENU_STATUS]: Record<string, never>;
  [IPC_COMMANDS.REVEAL_IN_EXPLORER]: { path: string };
  [IPC_COMMANDS.GET_SYSTEM_INFO]: Record<string, never>;
  [IPC_COMMANDS.CHECK_FOR_UPDATES]: Record<string, never>;
  [IPC_COMMANDS.DOWNLOAD_UPDATE]: { url: string; assetName: string };
  [IPC_COMMANDS.INSTALL_UPDATE]: { path: string };
  [IPC_COMMANDS.OPEN_EXTERNAL_URL]: { url: string };
  [IPC_COMMANDS.OPEN_DOWNLOADED_FILE]: { path: string };
}
