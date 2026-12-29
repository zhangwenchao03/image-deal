import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderOpen,
  Loader2,
  ShieldCheck,
  SplitSquareHorizontal,
  X,
} from "lucide-react";
import type { TargetFormat } from "../types/ipc";
import type { QueueItem } from "../types/queue";
import { useI18n } from "../i18n";
import {
  formatBytes,
  formatSavedPercent,
  formatShortLabel,
  formatWarningMessage,
  resolveOutputFormat,
} from "../lib/format";
import { getThumbnailUrl } from "../lib/tauri";

interface QueueRowProps {
  item: QueueItem;
  targetFormat: TargetFormat;
  isBatchRunning: boolean;
  onCompare: (item: QueueItem) => void;
  onReveal: (path: string) => void;
  onRemove: (id: string) => void;
}

export function QueueRow({
  item,
  targetFormat,
  isBatchRunning,
  onCompare,
  onReveal,
  onRemove,
}: QueueRowProps) {
  const { messages } = useI18n();
  const thumbUrl = getThumbnailUrl(item.path, item.previewUrl);

  const plannedFormat =
    item.outputFormat ?? resolveOutputFormat(item.format, targetFormat);
  const isConverting = plannedFormat !== item.format;

  const hasSubfolder =
    item.relativePath &&
    item.relativePath !== item.name &&
    item.relativePath.replace(/\\/g, "/") !== item.name;

  const displaySubtitle = hasSubfolder
    ? item.relativePath.replace(/\\/g, "/")
    : "";

  const hasResized =
    item.outputWidth != null &&
    item.outputHeight != null &&
    (item.outputWidth !== item.width || item.outputHeight !== item.height);

  const localizedWarning = formatWarningMessage(item.warning, messages);

  const renderStatusBadge = () => {
    switch (item.status) {
      case "pending":
        return (
          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
            <Clock className="h-3 w-3" />
            {messages.queue.statusPending}
          </span>
        );
      case "processing":
        return (
          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
            <Loader2 className="h-3 w-3 animate-spin" />
            {messages.queue.statusProcessing}
          </span>
        );
      case "done":
        return (
          <span
            title={localizedWarning ?? undefined}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--success)]"
          >
            {localizedWarning ? (
              <AlertTriangle className="h-3 w-3 text-[var(--warning)]" />
            ) : (
              <CheckCircle2 className="h-3 w-3" />
            )}
            {messages.queue.statusDone}
          </span>
        );
      case "skipped_larger":
        return (
          <span
            title={localizedWarning || messages.queue.skippedLargerTooltip}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--warning-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--warning)]"
          >
            <ShieldCheck className="h-3 w-3" />
            {messages.queue.statusSkippedLarger}
          </span>
        );
      case "error":
        return (
          <span
            title={item.error || messages.queue.statusError}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--danger-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--danger)]"
          >
            <AlertCircle className="h-3 w-3" />
            {messages.queue.statusError}
          </span>
        );
    }
  };

  return (
    <div
      onClick={() => onCompare(item)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onCompare(item);
        }
      }}
      className={`group flex items-center gap-3 border-b border-[var(--border-subtle)] px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-subtle)]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)] cursor-pointer ${
        item.status === "processing" ? "bg-[var(--accent-soft)]/30" : ""
      }`}
    >
      {/* Thumbnail */}
      <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-checkerboard-sm">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={item.name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[10px] font-semibold text-[var(--text-muted)]">
            {formatShortLabel(item.format)}
          </div>
        )}
      </div>

      {/* File Info */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
            {item.name}
          </span>
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.2 text-[10px] font-semibold tracking-wide text-[var(--text-secondary)] font-mono-num">
            {formatShortLabel(item.format)}
            {isConverting && (
              <>
                <ArrowRight className="h-2.5 w-2.5 text-[var(--accent)]" />
                <span className="text-[var(--accent)]">
                  {formatShortLabel(plannedFormat)}
                </span>
              </>
            )}
          </span>
        </div>

        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)] min-w-0">
          <span className="font-mono-num shrink-0">
            {item.width}×{item.height}
            {hasResized && item.outputWidth && item.outputHeight
              ? ` → ${item.outputWidth}×${item.outputHeight}`
              : ""}
          </span>
          {displaySubtitle && (
            <>
              <span className="opacity-40">·</span>
              <span className="truncate" title={displaySubtitle}>
                {displaySubtitle}
              </span>
            </>
          )}
          {item.status === "error" && item.error && (
            <>
              <span className="opacity-40">·</span>
              <span className="truncate text-[var(--danger)]" title={item.error}>
                {item.error}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Size Metrics */}
      <div className="hidden sm:flex flex-col items-end shrink-0 min-w-[132px]">
        <div className="flex items-center gap-1.5 font-mono-num text-xs">
          <span className="text-[var(--text-secondary)]">
            {formatBytes(item.originalSize)}
          </span>
          {item.compressedSize != null && (
            <>
              <ArrowRight className="h-3 w-3 text-[var(--text-muted)]" />
              <span className="font-semibold text-[var(--text-primary)]">
                {formatBytes(item.compressedSize)}
              </span>
            </>
          )}
        </div>
        {item.status === "done" && item.savedPercent != null ? (
          <span
            className={`mt-0.5 font-mono-num text-[11px] font-semibold ${
              item.savedPercent > 0
                ? "text-[var(--success)]"
                : "text-[var(--warning)]"
            }`}
          >
            {formatSavedPercent(item.savedPercent)}
            {item.savedBytes != null && item.savedBytes > 0
              ? ` (${formatBytes(item.savedBytes)})`
              : ""}
          </span>
        ) : (
          <span className="mt-0.5 text-[11px] text-[var(--text-muted)]">—</span>
        )}
      </div>

      {/* Status Badge */}
      <div className="shrink-0 w-[86px] flex justify-end">
        {renderStatusBadge()}
      </div>

      {/* Row Actions */}
      <div
        className="flex items-center gap-0.5 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          title={messages.queue.actionCompare}
          aria-label={messages.queue.actionCompare}
          onClick={() => onCompare(item)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <SplitSquareHorizontal className="h-3.5 w-3.5" />
        </button>

        {(item.status === "done" || item.status === "skipped_larger") &&
        item.outputPath ? (
          <button
            type="button"
            title={messages.queue.actionReveal}
            aria-label={messages.queue.actionReveal}
            onClick={() => onReveal(item.outputPath!)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        ) : (
          <span className="inline-block h-7 w-7" aria-hidden="true" />
        )}

        <button
          type="button"
          disabled={isBatchRunning && item.status === "processing"}
          title={messages.queue.actionRemove}
          aria-label={messages.queue.actionRemove}
          onClick={() => onRemove(item.id)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
