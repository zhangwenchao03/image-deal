import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  BUILTIN_PRESET_IDS,
  DEFAULT_COMPRESSION_CONFIG,
  IPC_COMMANDS,
  IPC_EVENTS,
  type AppSettings,
  type BatchCompleteEvent,
  type BatchProgressEvent,
  type BatchStartResult,
  type CompressionConfig,
  type CompressionPreset,
  type ImageFormat,
  type IpcCommandArgs,
  type LifetimeStats,
  type PreviewResult,
  type ScannedFile,
  type SystemInfo,
  type UpdateCheckResult,
  type UpdateDownloadProgressEvent,
  type UpdateDownloadResult,
  type UpdateInstallResult,
} from "../types/ipc";

export function isTauri(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

/** Type-safe invoke helper bound strictly to `IpcCommandArgs`. */
function invokeIpc<K extends keyof IpcCommandArgs, R>(
  command: K,
  args?: IpcCommandArgs[K],
): Promise<R> {
  return invoke<R>(command, args as Record<string, unknown> | undefined);
}

export function getThumbnailUrl(path: string, fallbackPreviewUrl?: string): string {
  if (fallbackPreviewUrl) return fallbackPreviewUrl;
  if (isTauri()) {
    try {
      return convertFileSrc(path);
    } catch {
      return "";
    }
  }
  return webFilePreviewMap.get(path) ?? "";
}

// ============================================================================
// Web-mode realistic mock store (active ONLY when running outside Tauri)
// ============================================================================

const WEB_SETTINGS_KEY = "pixpress:web:settings:v1";
const WEB_PRESETS_KEY = "pixpress:web:presets:v1";

const webFilePreviewMap = new Map<string, string>();
const webFileMetaMap = new Map<string, ScannedFile>();
let webBatchCancelled = false;

type ProgressListener = (payload: BatchProgressEvent) => void;
type CompleteListener = (payload: BatchCompleteEvent) => void;
type OpenPathsListener = (payload: string[]) => void;
type UpdateProgressListener = (payload: UpdateDownloadProgressEvent) => void;

const webProgressListeners = new Set<ProgressListener>();
const webCompleteListeners = new Set<CompleteListener>();
const webOpenPathsListeners = new Set<OpenPathsListener>();
const webUpdateProgressListeners = new Set<UpdateProgressListener>();

export function getBuiltinPresets(): CompressionPreset[] {
  return [
    {
      id: BUILTIN_PRESET_IDS.HIGH_QUALITY,
      name: "极致画质",
      isBuiltin: true,
      builtinKey: "highQuality",
      config: {
        ...DEFAULT_COMPRESSION_CONFIG,
        targetFormat: "original",
        quality: 92,
        lossless: false,
        pngLossy: false,
        targetSizeEnabled: false,
      },
    },
    {
      id: BUILTIN_PRESET_IDS.BALANCED,
      name: "均衡推荐",
      isBuiltin: true,
      builtinKey: "balanced",
      config: {
        ...DEFAULT_COMPRESSION_CONFIG,
        targetFormat: "original",
        quality: 80,
        lossless: false,
        pngLossy: true,
        targetSizeEnabled: false,
      },
    },
    {
      id: BUILTIN_PRESET_IDS.HIGH_COMPRESSION,
      name: "高压缩率",
      isBuiltin: true,
      builtinKey: "highCompression",
      config: {
        ...DEFAULT_COMPRESSION_CONFIG,
        targetFormat: "original",
        quality: 62,
        lossless: false,
        pngLossy: true,
        targetSizeEnabled: false,
      },
    },
  ];
}

function getDefaultWebSettings(): AppSettings {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 8 : 8;
  return {
    theme: "system",
    language: "zh",
    autoCompressOnDrop: false,
    concurrency: Math.max(1, Math.min(cores, Math.max(2, Math.floor(cores * 0.75)))),
    contextMenuEnabled: false,
    lastConfig: { ...DEFAULT_COMPRESSION_CONFIG },
    activePresetId: BUILTIN_PRESET_IDS.BALANCED,
    lifetimeStats: {
      totalFiles: 0,
      totalSavedBytes: 0,
    },
  };
}

function loadWebSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(WEB_SETTINGS_KEY);
    if (!raw) return getDefaultWebSettings();
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const defaults = getDefaultWebSettings();
    return {
      ...defaults,
      ...parsed,
      lastConfig: {
        ...DEFAULT_COMPRESSION_CONFIG,
        ...(parsed.lastConfig ?? {}),
      },
      lifetimeStats: {
        ...defaults.lifetimeStats,
        ...(parsed.lifetimeStats ?? {}),
      },
    };
  } catch {
    return getDefaultWebSettings();
  }
}

function saveWebSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(WEB_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in preview mode.
  }
}

function loadWebPresets(): CompressionPreset[] {
  const builtins = getBuiltinPresets();
  try {
    const raw = localStorage.getItem(WEB_PRESETS_KEY);
    if (!raw) return builtins;
    const custom = (JSON.parse(raw) as CompressionPreset[]).filter((p) => !p.isBuiltin);
    return [...builtins, ...custom];
  } catch {
    return builtins;
  }
}

function saveWebCustomPresets(presets: CompressionPreset[]): void {
  try {
    const custom = presets.filter((p) => !p.isBuiltin);
    localStorage.setItem(WEB_PRESETS_KEY, JSON.stringify(custom));
  } catch {
    // Ignore storage quota errors.
  }
}

function createSampleArtworkDataUrl(
  variant: "landscape" | "transparent" | "studio",
  width: number,
  height: number,
  mime: string = "image/png",
  quality?: number,
): string {
  if (typeof document === "undefined") return "";
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  if (variant === "landscape") {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, "#1d3557");
    sky.addColorStop(0.55, "#457b9d");
    sky.addColorStop(1, "#e9c46a");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = "#f4a261";
    ctx.beginPath();
    ctx.arc(width * 0.72, height * 0.34, Math.min(width, height) * 0.11, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#264653";
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(width * 0.25, height * 0.48);
    ctx.lineTo(width * 0.52, height * 0.72);
    ctx.lineTo(width * 0.78, height * 0.42);
    ctx.lineTo(width, height * 0.65);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#14262e";
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(width * 0.18, height * 0.7);
    ctx.lineTo(width * 0.48, height * 0.84);
    ctx.lineTo(width * 0.85, height * 0.64);
    ctx.lineTo(width, height * 0.78);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
  } else if (variant === "transparent") {
    ctx.clearRect(0, 0, width, height);
    const pad = Math.round(Math.min(width, height) * 0.12);
    ctx.fillStyle = "#2563eb";
    ctx.beginPath();
    ctx.roundRect(pad, pad, width - pad * 2, height - pad * 2, 36);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(width * 0.38, height * 0.44, Math.min(width, height) * 0.14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.moveTo(width * 0.24, height * 0.74);
    ctx.lineTo(width * 0.52, height * 0.46);
    ctx.lineTo(width * 0.78, height * 0.74);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = "#18181b";
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 12; i += 1) {
      ctx.strokeStyle = i % 2 === 0 ? "rgba(59,130,246,0.35)" : "rgba(16,185,129,0.28)";
      ctx.lineWidth = 3;
      ctx.strokeRect(
        width * 0.08 + i * 16,
        height * 0.1 + i * 10,
        width * 0.84 - i * 32,
        height * 0.8 - i * 20,
      );
    }
    ctx.fillStyle = "#f4f4f5";
    ctx.font = `600 ${Math.round(height * 0.1)}px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("STUDIO 4K", width / 2, height / 2);
  }

  return canvas.toDataURL(mime, quality);
}

export function createWebDemoFiles(): ScannedFile[] {
  const samples: Array<{
    name: string;
    rel: string;
    format: ImageFormat;
    size: number;
    width: number;
    height: number;
    variant: "landscape" | "transparent" | "studio";
  }> = [
    {
      name: "alpine-sunset-raw.jpg",
      rel: "photos/alpine-sunset-raw.jpg",
      format: "jpeg",
      size: 2_845_120,
      width: 3840,
      height: 2160,
      variant: "landscape",
    },
    {
      name: "app-badge-alpha.png",
      rel: "ui-assets/icons/app-badge-alpha.png",
      format: "png",
      size: 1_194_400,
      width: 1024,
      height: 1024,
      variant: "transparent",
    },
    {
      name: "product-hero-grid.webp",
      rel: "marketing/product-hero-grid.webp",
      format: "webp",
      size: 864_250,
      width: 2400,
      height: 1600,
      variant: "studio",
    },
  ];

  return samples.map((item, idx) => {
    const path = `C:/Demo/Images/${item.rel}`;
    const preview = createSampleArtworkDataUrl(
      item.variant,
      480,
      Math.round((480 * item.height) / item.width),
      item.format === "jpeg" ? "image/jpeg" : "image/png",
      0.92,
    );
    webFilePreviewMap.set(path, preview);
    const scanned: ScannedFile = {
      id: `demo-${idx + 1}-${Date.now()}`,
      path,
      relativePath: item.rel,
      rootDir: "C:/Demo/Images",
      name: item.name,
      format: item.format,
      originalSize: item.size,
      width: item.width,
      height: item.height,
    };
    webFileMetaMap.set(path, scanned);
    return scanned;
  });
}

function inferImageFormat(fileName: string, mimeType?: string): ImageFormat | null {
  const lower = fileName.toLowerCase();
  if (mimeType === "image/jpeg" || lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "jpeg";
  }
  if (mimeType === "image/png" || lower.endsWith(".png")) {
    return "png";
  }
  if (mimeType === "image/webp" || lower.endsWith(".webp")) {
    return "webp";
  }
  if (mimeType === "image/avif" || lower.endsWith(".avif")) {
    return "avif";
  }
  return null;
}

/**
 * Browser-only helper: converts real HTML5 File objects (dropped or chosen via <input>)
 * into `ScannedFile` entries with live data-URL thumbnails.
 */
export async function importBrowserFiles(files: FileList | File[]): Promise<ScannedFile[]> {
  const list = Array.from(files);
  const results: ScannedFile[] = [];

  for (const file of list) {
    const format = inferImageFormat(file.name, file.type);
    if (!format) continue;

    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(file);
    });

    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth || 1200, height: img.naturalHeight || 800 });
      img.onerror = () => resolve({ width: 1200, height: 800 });
      img.src = dataUrl;
    });

    const rel =
      "webkitRelativePath" in file && file.webkitRelativePath
        ? file.webkitRelativePath
        : file.name;
    const virtualPath = `browser://${rel}`;
    webFilePreviewMap.set(virtualPath, dataUrl);

    const scanned: ScannedFile = {
      id: `web-${crypto.randomUUID()}`,
      path: virtualPath,
      relativePath: rel,
      rootDir: "browser://local",
      name: file.name,
      format,
      originalSize: file.size,
      width: dims.width,
      height: dims.height,
    };
    webFileMetaMap.set(virtualPath, scanned);
    results.push(scanned);
  }

  return results;
}

function estimateMockCompression(
  item: ScannedFile,
  config: CompressionConfig,
): {
  outputFormat: ImageFormat;
  compressedSize: number;
  width: number;
  height: number;
  warning: string | null;
} {
  const outputFormat: ImageFormat =
    config.targetFormat === "original" ? item.format : config.targetFormat;

  let width = item.width;
  let height = item.height;
  if (config.resizeEnabled) {
    if (config.resizeMode === "percentage") {
      const scale = Math.max(0.05, Math.min(2, config.scalePercent / 100));
      if (scale < 1 || config.allowUpscale) {
        width = Math.max(1, Math.round(item.width * scale));
        height = Math.max(1, Math.round(item.height * scale));
      }
    } else {
      const maxW = config.maxWidth > 0 ? config.maxWidth : Infinity;
      const maxH = config.maxHeight > 0 ? config.maxHeight : Infinity;
      const ratio = Math.min(maxW / item.width, maxH / item.height);
      if (Number.isFinite(ratio) && (ratio < 1 || config.allowUpscale)) {
        width = Math.max(1, Math.round(item.width * ratio));
        height = Math.max(1, Math.round(item.height * ratio));
      }
    }
  }

  const pixelRatio = (width * height) / Math.max(1, item.width * item.height);
  let factor = 0.25 + (config.quality / 100) * 0.55;
  if (outputFormat === "webp") factor *= 0.72;
  if (outputFormat === "avif") factor *= 0.56;
  if (outputFormat === "png" && !config.pngLossy) factor *= 1.12;
  if (config.lossless) factor = outputFormat === "webp" ? 0.78 : 0.94;

  let compressedSize = Math.max(4096, Math.round(item.originalSize * factor * Math.sqrt(pixelRatio)));
  let warning: string | null = null;

  if (config.targetSizeEnabled && config.targetSizeKb > 0) {
    const targetBytes = config.targetSizeKb * 1024;
    const minPossible = Math.max(8192, Math.round(item.originalSize * 0.14 * Math.sqrt(pixelRatio)));
    if (targetBytes < minPossible) {
      compressedSize = minPossible;
      warning = `TARGET_SIZE_UNREACHABLE: target ${config.targetSizeKb} KB could not be met at minimum quality (achieved ${Math.round(minPossible / 1024)} KB). Try enabling resize.`;
    } else {
      compressedSize = Math.min(compressedSize, Math.round(targetBytes * 0.94));
    }
  }

  return { outputFormat, compressedSize, width, height, warning };
}

async function reencodeDataUrlForMock(
  sourceDataUrl: string,
  width: number,
  height: number,
  quality: number,
  lossless: boolean,
): Promise<string> {
  if (!sourceDataUrl || typeof document === "undefined") return sourceDataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxPreview = 960;
      const scale = Math.min(1, maxPreview / Math.max(width, height, 1));
      const cw = Math.max(1, Math.round(width * scale));
      const ch = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(sourceDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, cw, ch);
      if (lossless) {
        resolve(canvas.toDataURL("image/png"));
      } else {
        const q = Math.max(0.08, Math.min(0.98, quality / 100));
        resolve(canvas.toDataURL("image/webp", q));
      }
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

// ============================================================================
// Public IPC Wrappers (Real Tauri <-> Web-Mode Fallback)
// ============================================================================

export async function scanPaths(paths: string[]): Promise<ScannedFile[]> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.SCAN_PATHS, { paths });
  }
  return paths
    .map((p) => webFileMetaMap.get(p))
    .filter((item): item is ScannedFile => Boolean(item));
}

export async function importClipboardImage(
  bytesBase64: string,
  name: string,
): Promise<ScannedFile> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.IMPORT_CLIPBOARD_IMAGE, { bytesBase64, name });
  }
  const dataUrl = `data:image/png;base64,${bytesBase64}`;
  const dims = await new Promise<{ width: number; height: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 800, height: img.naturalHeight || 600 });
    img.onerror = () => resolve({ width: 800, height: 600 });
    img.src = dataUrl;
  });
  const path = `clipboard://${Date.now()}-${name}`;
  webFilePreviewMap.set(path, dataUrl);
  const byteSize = Math.floor((bytesBase64.length * 3) / 4);
  const scanned: ScannedFile = {
    id: `clip-${crypto.randomUUID()}`,
    path,
    relativePath: name,
    rootDir: "clipboard://",
    name,
    format: "png",
    originalSize: byteSize,
    width: dims.width,
    height: dims.height,
  };
  webFileMetaMap.set(path, scanned);
  return scanned;
}

export async function getInitialOpenPaths(): Promise<string[]> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.GET_INITIAL_OPEN_PATHS);
  }
  return [];
}

export async function startBatch(
  items: ScannedFile[],
  config: CompressionConfig,
  concurrency: number,
): Promise<BatchStartResult> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.START_BATCH, { items, config, concurrency });
  }

  webBatchCancelled = false;
  const batchId = `web-batch-${Date.now()}`;
  const startedAt = performance.now();

  void (async () => {
    let succeeded = 0;
    let skippedLarger = 0;
    let failed = 0;
    let totalOriginalBytes = 0;
    let totalCompressedBytes = 0;
    let totalSavedBytes = 0;

    for (const item of items) {
      if (webBatchCancelled) break;

      for (const cb of webProgressListeners) {
        cb({ id: item.id, status: "processing" });
      }

      await new Promise((r) => setTimeout(r, 220));
      if (webBatchCancelled) break;

      const est = estimateMockCompression(item, config);
      totalOriginalBytes += item.originalSize;

      if (config.keepOriginalIfLarger && est.compressedSize >= item.originalSize) {
        skippedLarger += 1;
        totalCompressedBytes += item.originalSize;
        for (const cb of webProgressListeners) {
          cb({
            id: item.id,
            status: "skipped_larger",
            compressedSize: item.originalSize,
            outputPath: item.path,
            outputFormat: item.format,
            width: item.width,
            height: item.height,
            savedBytes: 0,
            savedPercent: 0,
            warning: est.warning,
          });
        }
      } else {
        succeeded += 1;
        const savedBytes = item.originalSize - est.compressedSize;
        const savedPercent =
          item.originalSize > 0 ? (savedBytes / item.originalSize) * 100 : 0;
        totalCompressedBytes += est.compressedSize;
        totalSavedBytes += Math.max(0, savedBytes);

        for (const cb of webProgressListeners) {
          cb({
            id: item.id,
            status: "done",
            compressedSize: est.compressedSize,
            outputPath: item.path.replace(/(\.[^.]+)?$/, `${config.suffix || "_min"}.${est.outputFormat === "jpeg" ? "jpg" : est.outputFormat}`),
            outputFormat: est.outputFormat,
            width: est.width,
            height: est.height,
            savedBytes,
            savedPercent,
            warning: est.warning,
          });
        }
      }
    }

    const currentSettings = loadWebSettings();
    const updatedStats: LifetimeStats = {
      totalFiles: currentSettings.lifetimeStats.totalFiles + succeeded,
      totalSavedBytes: currentSettings.lifetimeStats.totalSavedBytes + totalSavedBytes,
    };
    saveWebSettings({ ...currentSettings, lifetimeStats: updatedStats });

    const completePayload: BatchCompleteEvent = {
      total: items.length,
      succeeded,
      skippedLarger,
      failed,
      cancelled: webBatchCancelled,
      totalOriginalBytes,
      totalCompressedBytes,
      totalSavedBytes,
      durationMs: Math.round(performance.now() - startedAt),
      lifetimeStats: updatedStats,
    };

    for (const cb of webCompleteListeners) {
      cb(completePayload);
    }
  })();

  return { batchId, total: items.length };
}

export async function cancelBatch(): Promise<void> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.CANCEL_BATCH);
  }
  webBatchCancelled = true;
}

export async function previewCompress(
  path: string,
  config: CompressionConfig,
): Promise<PreviewResult> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.PREVIEW_COMPRESS, { path, config });
  }

  await new Promise((r) => setTimeout(r, 180));
  const meta = webFileMetaMap.get(path);
  const originalDataUrl =
    webFilePreviewMap.get(path) || createSampleArtworkDataUrl("landscape", 720, 480);

  const fallbackMeta: ScannedFile = meta ?? {
    id: "preview-mock",
    path,
    relativePath: "sample.jpg",
    rootDir: "",
    name: "sample.jpg",
    format: "jpeg",
    originalSize: 1_240_000,
    width: 1920,
    height: 1080,
  };

  const est = estimateMockCompression(fallbackMeta, config);
  const compressedDataUrl = await reencodeDataUrlForMock(
    originalDataUrl,
    est.width,
    est.height,
    config.quality,
    config.lossless,
  );
  const savedBytes = fallbackMeta.originalSize - est.compressedSize;
  const savedPercent =
    fallbackMeta.originalSize > 0 ? (savedBytes / fallbackMeta.originalSize) * 100 : 0;

  return {
    originalPath: path,
    originalDataUrl,
    compressedDataUrl,
    originalFormat: fallbackMeta.format,
    compressedFormat: est.outputFormat,
    originalSize: fallbackMeta.originalSize,
    compressedSize: est.compressedSize,
    originalWidth: fallbackMeta.width,
    originalHeight: fallbackMeta.height,
    width: est.width,
    height: est.height,
    savedBytes,
    savedPercent,
    warning: est.warning,
  };
}

export async function getPresets(): Promise<CompressionPreset[]> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.GET_PRESETS);
  }
  return loadWebPresets();
}

export async function savePreset(preset: CompressionPreset): Promise<CompressionPreset[]> {
  if (isTauri()) {
    await invokeIpc(IPC_COMMANDS.SAVE_PRESET, { preset });
    return getPresets();
  }
  const existing = loadWebPresets();
  const next = [...existing.filter((p) => p.id !== preset.id), preset];
  saveWebCustomPresets(next);
  return next;
}

export async function deletePreset(id: string): Promise<CompressionPreset[]> {
  if (isTauri()) {
    await invokeIpc(IPC_COMMANDS.DELETE_PRESET, { id });
    return getPresets();
  }
  const next = loadWebPresets().filter((p) => p.isBuiltin || p.id !== id);
  saveWebCustomPresets(next);
  return next;
}

export async function getSettings(): Promise<AppSettings> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.GET_SETTINGS);
  }
  return loadWebSettings();
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.SAVE_SETTINGS, { settings });
  }
  saveWebSettings(settings);
}

export async function getLifetimeStats(): Promise<LifetimeStats> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.GET_LIFETIME_STATS);
  }
  return loadWebSettings().lifetimeStats;
}

export async function setContextMenuEnabled(enabled: boolean): Promise<boolean> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.SET_CONTEXT_MENU_ENABLED, { enabled });
  }
  const current = loadWebSettings();
  saveWebSettings({ ...current, contextMenuEnabled: enabled });
  return enabled;
}

export async function getContextMenuStatus(): Promise<boolean> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.GET_CONTEXT_MENU_STATUS);
  }
  return loadWebSettings().contextMenuEnabled;
}

export async function revealInExplorer(path: string): Promise<void> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.REVEAL_IN_EXPLORER, { path });
  }
  // No-op in web preview mode.
}

export async function getSystemInfo(): Promise<SystemInfo> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.GET_SYSTEM_INFO);
  }
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 8 : 8;
  return {
    cpuCores: cores,
    defaultConcurrency: Math.max(1, Math.min(cores, Math.max(2, Math.floor(cores * 0.75)))),
    platform: "windows",
    supportsContextMenu: true,
  };
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.CHECK_FOR_UPDATES);
  }
  await new Promise((r) => setTimeout(r, 320));
  return {
    currentVersion: "1.2.1",
    latestVersion: "1.3.0",
    hasUpdate: true,
    releaseName: "PixPress v1.3.0",
    releaseNotes: [
      "### What's New / 更新内容",
      "- 新增应用内 GitHub Release 版本检测与更新包下载进度条",
      "- 优化批量 AVIF / PNG 有损量化压缩吞吐性能",
      "- 修复高 DPI 缩放下对比视图的对齐精度问题",
    ].join("\n"),
    releaseUrl: "https://github.com/zhangwenchao03/image-deal/releases/tag/v1.3.0",
    publishedAt: "2026-12-29T12:00:00Z",
    downloadUrl:
      "https://github.com/zhangwenchao03/image-deal/releases/download/v1.3.0/PixPress_1.3.0_x64-setup.exe",
    assetName: "PixPress_1.3.0_x64-setup.exe",
    assetSize: 3_586_048,
  };
}

export async function downloadUpdate(
  url: string,
  assetName: string,
): Promise<UpdateDownloadResult> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.DOWNLOAD_UPDATE, { url, assetName });
  }
  const totalBytes = 3_586_048;
  const steps = 10;
  for (let i = 1; i <= steps; i += 1) {
    await new Promise((r) => setTimeout(r, 110));
    const downloadedBytes = Math.round((totalBytes * i) / steps);
    const percent = Math.round((i / steps) * 1000) / 10;
    for (const cb of webUpdateProgressListeners) {
      cb({ downloadedBytes, totalBytes, percent });
    }
  }
  return {
    filePath: `C:\\Users\\Demo\\Downloads\\${assetName}`,
    fileName: assetName,
    sizeBytes: totalBytes,
  };
}

export async function installUpdate(path: string): Promise<UpdateInstallResult> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.INSTALL_UPDATE, { path });
  }
  await new Promise((r) => setTimeout(r, 450));
  return {
    mode: "auto_install_and_relaunch",
    installDir: "E:\\PixPress",
    willExit: false,
  };
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.OPEN_EXTERNAL_URL, { url });
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function openDownloadedFile(path: string): Promise<void> {
  if (isTauri()) {
    return invokeIpc(IPC_COMMANDS.OPEN_DOWNLOADED_FILE, { path });
  }
  // No-op in browser preview mode.
}

// ============================================================================
// Native Dialogs (with Browser fallback)
// ============================================================================

export async function pickImagePathsNative(): Promise<string[]> {
  const selected = await openDialog({
    multiple: true,
    directory: false,
    filters: [
      {
        name: "Images",
        extensions: ["jpg", "jpeg", "png", "webp", "avif"],
      },
    ],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickFolderPathsNative(): Promise<string[]> {
  const selected = await openDialog({
    multiple: true,
    directory: true,
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickOutputDirectory(): Promise<string | null> {
  if (!isTauri()) {
    return "C:/Users/Demo/Pictures/PixPress_Output";
  }
  const selected = await openDialog({
    multiple: false,
    directory: true,
  });
  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

// ============================================================================
// Event Subscriptions
// ============================================================================

export async function subscribeBatchProgress(
  handler: (event: BatchProgressEvent) => void,
): Promise<UnlistenFn> {
  if (isTauri()) {
    return listen<BatchProgressEvent>(IPC_EVENTS.BATCH_PROGRESS, (e) => {
      handler(e.payload);
    });
  }
  webProgressListeners.add(handler);
  return () => {
    webProgressListeners.delete(handler);
  };
}

export async function subscribeBatchComplete(
  handler: (event: BatchCompleteEvent) => void,
): Promise<UnlistenFn> {
  if (isTauri()) {
    return listen<BatchCompleteEvent>(IPC_EVENTS.BATCH_COMPLETE, (e) => {
      handler(e.payload);
    });
  }
  webCompleteListeners.add(handler);
  return () => {
    webCompleteListeners.delete(handler);
  };
}

export async function subscribeAppOpenPaths(
  handler: (paths: string[]) => void,
): Promise<UnlistenFn> {
  if (isTauri()) {
    return listen<string[]>(IPC_EVENTS.APP_OPEN_PATHS, (e) => {
      handler(e.payload);
    });
  }
  webOpenPathsListeners.add(handler);
  return () => {
    webOpenPathsListeners.delete(handler);
  };
}

export async function subscribeUpdateDownloadProgress(
  handler: (event: UpdateDownloadProgressEvent) => void,
): Promise<UnlistenFn> {
  if (isTauri()) {
    return listen<UpdateDownloadProgressEvent>(
      IPC_EVENTS.UPDATE_DOWNLOAD_PROGRESS,
      (e) => {
        handler(e.payload);
      },
    );
  }
  webUpdateProgressListeners.add(handler);
  return () => {
    webUpdateProgressListeners.delete(handler);
  };
}

export async function subscribeNativeDragDrop(callbacks: {
  onHoverChange: (hovering: boolean) => void;
  onDropPaths: (paths: string[]) => void;
}): Promise<UnlistenFn> {
  if (!isTauri()) {
    return () => {};
  }
  const webview = getCurrentWebview();
  return webview.onDragDropEvent((event) => {
    if (event.payload.type === "enter" || event.payload.type === "over") {
      callbacks.onHoverChange(true);
    } else if (event.payload.type === "drop") {
      callbacks.onHoverChange(false);
      if (event.payload.paths.length > 0) {
        callbacks.onDropPaths(event.payload.paths);
      }
    } else {
      callbacks.onHoverChange(false);
    }
  });
}
