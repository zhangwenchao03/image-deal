import type { BatchItemStatus, ImageFormat, ScannedFile } from "./ipc";

export type QueueItemStatus = "pending" | BatchItemStatus;

export interface QueueItem extends ScannedFile {
  status: QueueItemStatus;
  compressedSize?: number | null;
  outputPath?: string | null;
  outputFormat?: ImageFormat | null;
  outputWidth?: number | null;
  outputHeight?: number | null;
  savedBytes?: number | null;
  savedPercent?: number | null;
  warning?: string | null;
  error?: string | null;
  /** Optional local preview URL used in browser preview mode (or clipboard fallback). */
  previewUrl?: string;
}

export type QueueFilter = "all" | "pending" | "done" | "error";
