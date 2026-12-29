import { useMemo } from "react";
import {
  FilePlus2,
  FolderPlus,
  ImagePlus,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import type { TargetFormat } from "../types/ipc";
import type { QueueFilter, QueueItem } from "../types/queue";
import { useI18n } from "../i18n";
import { formatBytes, formatSavedPercent } from "../lib/format";
import { isTauri } from "../lib/tauri";
import { ToggleSwitch } from "./ui/Controls";
import { QueueRow } from "./QueueRow";

interface QueuePanelProps {
  items: QueueItem[];
  filter: QueueFilter;
  targetFormat: TargetFormat;
  isBatchRunning: boolean;
  isDragHovering: boolean;
  autoCompressOnDrop: boolean;
  lastBatchSummary: string | null;
  onFilterChange: (filter: QueueFilter) => void;
  onPickFiles: () => void;
  onPickFolder: () => void;
  onLoadDemo: () => void;
  onClearQueue: () => void;
  onRetryFailed: () => void;
  onStartBatch: () => void;
  onCancelBatch: () => void;
  onCompareItem: (item: QueueItem) => void;
  onRevealItem: (path: string) => void;
  onRemoveItem: (id: string) => void;
  onToggleAutoCompress: (next: boolean) => void;
}

export function QueuePanel({
  items,
  filter,
  targetFormat,
  isBatchRunning,
  isDragHovering,
  autoCompressOnDrop,
  lastBatchSummary,
  onFilterChange,
  onPickFiles,
  onPickFolder,
  onLoadDemo,
  onClearQueue,
  onRetryFailed,
  onStartBatch,
  onCancelBatch,
  onCompareItem,
  onRevealItem,
  onRemoveItem,
  onToggleAutoCompress,
}: QueuePanelProps) {
  const { messages, fmt } = useI18n();
  const webMode = !isTauri();

  const stats = useMemo(() => {
    let totalOriginal = 0;
    let processedOriginal = 0;
    let totalCompressed = 0;
    let pendingCount = 0;
    let doneCount = 0;
    let errorCount = 0;
    let completedCount = 0;

    for (const item of items) {
      totalOriginal += item.originalSize;
      if (item.status === "pending" || item.status === "processing") {
        pendingCount += 1;
      }
      if (item.status === "done" || item.status === "skipped_larger") {
        doneCount += 1;
        completedCount += 1;
        processedOriginal += item.originalSize;
        totalCompressed += item.compressedSize ?? item.originalSize;
      } else if (item.status === "error") {
        errorCount += 1;
        completedCount += 1;
      }
    }

    const totalSaved = Math.max(0, processedOriginal - totalCompressed);
    const savedPercent =
      processedOriginal > 0 ? (totalSaved / processedOriginal) * 100 : 0;
    const progressPercent =
      items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

    return {
      totalOriginal,
      processedOriginal,
      totalCompressed,
      totalSaved,
      savedPercent,
      pendingCount,
      doneCount,
      errorCount,
      completedCount,
      progressPercent,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filter === "all") return items;
    if (filter === "pending") {
      return items.filter(
        (i) => i.status === "pending" || i.status === "processing",
      );
    }
    if (filter === "done") {
      return items.filter(
        (i) => i.status === "done" || i.status === "skipped_larger",
      );
    }
    return items.filter((i) => i.status === "error");
  }, [items, filter]);

  const hasItems = items.length > 0;

  return (
    <section className="relative flex min-w-0 flex-1 flex-col bg-[var(--bg-app)]">
      {/* Full-area drag-and-drop overlay */}
      {isDragHovering && (
        <div className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-surface)]/92 backdrop-blur-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Upload className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
            {messages.queue.dropOverlayTitle}
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {messages.queue.dropOverlaySubtitle}
          </p>
        </div>
      )}

      {!hasItems ? (
        /* Empty Dropzone Workspace */
        <div className="flex flex-1 flex-col items-center justify-center p-6">
          <div
            onClick={onPickFiles}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onPickFiles();
              }
            }}
            className="group flex w-full max-w-[540px] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-8 py-12 text-center shadow-xs transition-all hover:border-[var(--accent)]/60 hover:bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] cursor-pointer"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--accent)] transition-transform duration-150 group-hover:scale-105">
              <ImagePlus className="h-6 w-6" strokeWidth={1.8} />
            </div>

            <h2 className="mt-4 text-base font-semibold tracking-tight text-[var(--text-primary)]">
              {messages.queue.dropTitle}
            </h2>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
              {messages.queue.dropSubtitle}
            </p>

            <div className="mt-3 inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1 font-mono-num text-[11px] font-medium text-[var(--text-secondary)]">
              {messages.queue.dropFormats}
            </div>

            <div
              className="mt-6 flex flex-wrap items-center justify-center gap-2.5"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={onPickFiles}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] cursor-pointer"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                {messages.queue.selectImages}
              </button>

              <button
                type="button"
                onClick={onPickFolder}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                {messages.queue.selectFolder}
              </button>
            </div>

            <p className="mt-5 text-[11px] text-[var(--text-muted)]">
              {messages.queue.pasteHint}
            </p>

            {webMode && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onLoadDemo();
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                {messages.queue.loadDemo}
              </button>
            )}
          </div>
        </div>
      ) : (
        /* Populated Queue Workspace */
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Toolbar */}
          <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Left: Filter pills */}
              <div className="flex items-center gap-1">
                {(
                  [
                    { key: "all", label: messages.queue.filterAll, count: items.length },
                    { key: "pending", label: messages.queue.filterPending, count: stats.pendingCount },
                    { key: "done", label: messages.queue.filterDone, count: stats.doneCount },
                    ...(stats.errorCount > 0
                      ? [{ key: "error" as const, label: messages.queue.filterError, count: stats.errorCount }]
                      : []),
                  ] as const
                ).map((tab) => {
                  const active = filter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => onFilterChange(tab.key)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--bg-subtle)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]/70 hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`font-mono-num text-[11px] ${
                          tab.key === "error"
                            ? "text-[var(--danger)]"
                            : "text-[var(--text-muted)]"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Right: Action buttons */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={onPickFiles}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <FilePlus2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="hidden xl:inline">{messages.queue.addFiles}</span>
                </button>

                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={onPickFolder}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="hidden xl:inline">{messages.queue.addFolder}</span>
                </button>

                {stats.errorCount > 0 && !isBatchRunning && (
                  <button
                    type="button"
                    onClick={onRetryFailed}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-2.5 text-xs font-medium text-[var(--warning)] transition-colors hover:brightness-95 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{messages.queue.retryFailed}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={onClearQueue}
                  title={messages.queue.clearQueue}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--danger)]/30 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{messages.queue.clearQueue}</span>
                </button>

                {isBatchRunning ? (
                  <button
                    type="button"
                    onClick={onCancelBatch}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--danger)] px-3.5 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 cursor-pointer"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>{messages.queue.cancelCompress}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStartBatch}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    <span>{messages.queue.startCompress}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Live Metrics & Progress Strip */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
                <span className="font-mono-num">
                  {isBatchRunning
                    ? fmt(messages.queue.progressCount, {
                        done: stats.completedCount,
                        total: items.length,
                      })
                    : fmt(messages.queue.totalCount, { count: items.length })}
                </span>
                <span className="opacity-35">|</span>
                <span className="font-mono-num">
                  {messages.queue.originalTotal}:{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {formatBytes(stats.totalOriginal)}
                  </strong>
                </span>
                {stats.doneCount > 0 && (
                  <>
                    <span className="font-mono-num">
                      {messages.queue.compressedTotal}:{" "}
                      <strong className="font-semibold text-[var(--text-primary)]">
                        {formatBytes(stats.totalCompressed)}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--success-soft)] px-2 py-0.5 font-mono-num font-semibold text-[var(--success)]">
                      {messages.queue.savedTotal} {formatBytes(stats.totalSaved)} (
                      {formatSavedPercent(stats.savedPercent)})
                    </span>
                  </>
                )}
              </div>

              {isBatchRunning && (
                <span className="font-mono-num font-semibold text-[var(--accent)]">
                  {stats.progressPercent}%
                </span>
              )}
            </div>

            {isBatchRunning && (
              <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
                  style={{ width: `${Math.max(4, stats.progressPercent)}%` }}
                />
              </div>
            )}
          </div>

          {/* Scrollable Queue Rows */}
          <div className="min-h-0 flex-1 overflow-y-auto thin-scrollbar bg-[var(--bg-surface)]/50">
            {filteredItems.length > 0 ? (
              filteredItems.map((item) => (
                <QueueRow
                  key={item.id}
                  item={item}
                  targetFormat={targetFormat}
                  isBatchRunning={isBatchRunning}
                  onCompare={onCompareItem}
                  onReveal={onRevealItem}
                  onRemove={onRemoveItem}
                />
              ))
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                <p className="text-xs text-[var(--text-muted)]">
                  {messages.queue.emptyFilterTitle}
                </p>
                <button
                  type="button"
                  onClick={() => onFilterChange("all")}
                  className="rounded-md px-2.5 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
                >
                  {messages.queue.emptyFilterReset}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Persistent Footer Strip */}
      <footer className="flex h-10 shrink-0 items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-xs">
        <label className="inline-flex items-center gap-2.5 cursor-pointer">
          <ToggleSwitch
            size="sm"
            checked={autoCompressOnDrop}
            onChange={onToggleAutoCompress}
            label={messages.queue.autoCompressOnDrop}
          />
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {messages.queue.autoCompressOnDrop}
          </span>
        </label>

        {lastBatchSummary && (
          <span className="truncate pl-4 text-[11px] font-medium text-[var(--text-secondary)]">
            {lastBatchSummary}
          </span>
        )}
      </footer>
    </section>
  );
}
