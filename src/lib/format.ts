import type { ImageFormat, TargetFormat } from "../types/ipc";
import type { Messages } from "../i18n/zh";
import { formatTemplate } from "../i18n";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = idx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatSavedPercent(savedPercent: number): string {
  if (!Number.isFinite(savedPercent)) return "0%";
  const abs = Math.abs(savedPercent).toFixed(1);
  if (savedPercent > 0.05) return `-${abs}%`;
  if (savedPercent < -0.05) return `+${abs}%`;
  return "0.0%";
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `${mins}m ${rem}s`;
}

export function formatShortLabel(format: ImageFormat): string {
  switch (format) {
    case "jpeg":
      return "JPG";
    case "png":
      return "PNG";
    case "webp":
      return "WEBP";
    case "avif":
      return "AVIF";
  }
}

export function resolveOutputFormat(
  sourceFormat: ImageFormat,
  targetFormat: TargetFormat,
): ImageFormat {
  return targetFormat === "original" ? sourceFormat : targetFormat;
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function getSuffixPreview(suffix: string, targetFormat: TargetFormat): string {
  const safeSuffix = suffix.trim() || "_min";
  const ext = targetFormat === "original" ? "jpg" : targetFormat === "jpeg" ? "jpg" : targetFormat;
  return `photo${safeSuffix}.${ext}`;
}

export function formatWarningMessage(
  rawWarning: string | null | undefined,
  messages: Messages,
): string | null {
  if (!rawWarning) return null;
  if (rawWarning.startsWith("TARGET_SIZE_UNREACHABLE")) {
    const match = rawWarning.match(
      /target\s+([\d.]+)\s*KB.*?achieved\s+([\d.]+)\s*KB/i,
    );
    if (match) {
      return formatTemplate(messages.warnings.targetSizeUnreachable, {
        target: match[1],
        achieved: match[2],
      });
    }
    return messages.warnings.targetSizeUnreachableGeneric;
  }
  return rawWarning;
}
