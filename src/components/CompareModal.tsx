import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Loader2,
  Maximize2,
  MoveHorizontal,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  CompressionConfig,
  PreviewResult,
  TargetFormat,
} from "../types/ipc";
import type { QueueItem } from "../types/queue";
import { useI18n } from "../i18n";
import {
  formatBytes,
  formatSavedPercent,
  formatShortLabel,
  formatWarningMessage,
} from "../lib/format";
import { previewCompress } from "../lib/tauri";
import { SegmentedControl, ToggleSwitch } from "./ui/Controls";

interface CompareModalProps {
  item: QueueItem;
  initialConfig: CompressionConfig;
  onApplyConfig: (config: CompressionConfig) => void;
  onClose: () => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;

export function CompareModal({
  item,
  initialConfig,
  onApplyConfig,
  onClose,
}: CompareModalProps) {
  const { messages } = useI18n();
  const [trialConfig, setTrialConfig] = useState<CompressionConfig>(() => ({
    ...initialConfig,
  }));
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  // Split position (percentage 0..100 across viewport)
  const [splitPct, setSplitPct] = useState(50);

  // Zoom & Pan state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const reqSeqRef = useRef(0);

  const configChanged = useMemo(() => {
    return (
      trialConfig.targetFormat !== initialConfig.targetFormat ||
      trialConfig.quality !== initialConfig.quality ||
      trialConfig.lossless !== initialConfig.lossless ||
      trialConfig.pngLossy !== initialConfig.pngLossy ||
      trialConfig.targetSizeEnabled !== initialConfig.targetSizeEnabled ||
      trialConfig.targetSizeKb !== initialConfig.targetSizeKb
    );
  }, [trialConfig, initialConfig]);

  const runPreview = useCallback(
    async (cfg: CompressionConfig) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await previewCompress(item.path, cfg);
        if (seq !== reqSeqRef.current) return;
        setPreview(res);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [item.path],
  );

  // Debounced live preview whenever trialConfig changes
  useEffect(() => {
    setApplied(false);
    const timer = window.setTimeout(() => {
      void runPreview(trialConfig);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [trialConfig, runPreview]);

  // Fit-to-window helper
  const fitToWindow = useCallback(() => {
    const vp = viewportRef.current;
    const imgW = preview?.width || item.width || 1200;
    const imgH = preview?.height || item.height || 800;
    if (!vp) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const pad = 40;
    const availW = Math.max(120, vp.clientWidth - pad);
    const availH = Math.max(120, vp.clientHeight - pad);
    const fitScale = Math.min(availW / imgW, availH / imgH, 1);
    setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, fitScale)));
    setPan({ x: 0, y: 0 });
  }, [preview?.width, preview?.height, item.width, item.height]);

  // Auto-fit once first preview arrives
  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (preview && !didInitialFitRef.current) {
      didInitialFitRef.current = true;
      fitToWindow();
    }
  }, [preview, fitToWindow]);

  // Keyboard shortcuts (Escape to close, Left/Right arrows to nudge split divider)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (
        document.activeElement?.tagName === "INPUT" ||
        document.activeElement?.tagName === "TEXTAREA"
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSplitPct((p) => Math.max(0, p - (e.shiftKey ? 10 : 2)));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setSplitPct((p) => Math.min(100, p + (e.shiftKey ? 10 : 2)));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Native non-passive wheel listener so preventDefault() works without console warnings
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setZoom((prev) => {
        const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev * factor));
        return Math.round(next * 1000) / 1000;
      });
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setSplitPct(Math.max(0, Math.min(100, pct)));
  }, []);

  const handleViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isDraggingSplit) {
      updateSplitFromClientX(e.clientX);
      return;
    }
    if (!isPanning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const handleViewportPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isDraggingSplit) {
      setIsDraggingSplit(false);
    }
    if (isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleSplitPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    setIsDraggingSplit(true);
    updateSplitFromClientX(e.clientX);
    viewportRef.current?.setPointerCapture(e.pointerId);
  };

  const formatOptions: Array<{ value: TargetFormat; label: string }> = [
    { value: "original", label: messages.config.formatOriginal },
    { value: "jpeg", label: "JPG" },
    { value: "png", label: "PNG" },
    { value: "webp", label: "WebP" },
    { value: "avif", label: "AVIF" },
  ];

  const displayW = preview?.width || item.width;
  const displayH = preview?.height || item.height;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: "var(--shadow-modal)" }}
        className="flex h-[min(90vh,860px)] w-[min(94vw,1220px)] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      >
        {/* Modal Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {messages.compare.title}
            </span>
            <span className="text-[var(--border-strong)]">/</span>
            <span
              className="truncate text-xs text-[var(--text-secondary)]"
              title={item.path}
            >
              {item.name}
            </span>
          </div>

          {/* Zoom Toolbar */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={fitToWindow}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" />
              {messages.compare.fitWindow}
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="inline-flex h-7 items-center rounded-md px-2 font-mono-num text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {messages.compare.actualSize}
            </button>
            <button
              type="button"
              title={messages.compare.zoomOut}
              onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z / 1.25))}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-12 text-center font-mono-num text-xs font-medium text-[var(--text-primary)]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              title={messages.compare.zoomIn}
              onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z * 1.25))}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>

            <span className="mx-1.5 h-4 w-px bg-[var(--border-subtle)]" />

            <button
              type="button"
              onClick={onClose}
              aria-label={messages.compare.close}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Metrics + Warning Strip */}
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-app)] px-4 py-2">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-[var(--text-muted)]">
                  {messages.compare.format}:
                </span>
                <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                  {preview
                    ? `${formatShortLabel(preview.originalFormat)} → ${formatShortLabel(preview.compressedFormat)}`
                    : formatShortLabel(item.format)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[var(--text-muted)]">
                  {messages.compare.dimensions}:
                </span>
                <span className="font-mono-num font-medium text-[var(--text-primary)]">
                  {preview
                    ? `${preview.originalWidth}×${preview.originalHeight}${
                        preview.width !== preview.originalWidth ||
                        preview.height !== preview.originalHeight
                          ? ` → ${preview.width}×${preview.height}`
                          : ""
                      }`
                    : `${item.width}×${item.height}`}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[var(--text-muted)]">
                  {messages.compare.originalSize}:
                </span>
                <span className="font-mono-num text-[var(--text-secondary)]">
                  {formatBytes(preview?.originalSize ?? item.originalSize)}
                </span>
                <ArrowRight className="h-3 w-3 text-[var(--text-muted)]" />
                <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                  {preview ? formatBytes(preview.compressedSize) : "…"}
                </span>
              </div>

              {preview && (
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono-num text-[11px] font-semibold ${
                    preview.savedPercent > 0
                      ? "bg-[var(--success-soft)] text-[var(--success)]"
                      : "bg-[var(--warning-soft)] text-[var(--warning)]"
                  }`}
                >
                  {formatSavedPercent(preview.savedPercent)}
                  {preview.savedBytes > 0
                    ? ` (${formatBytes(preview.savedBytes)})`
                    : ""}
                </span>
              )}
            </div>

            <span className="hidden xl:inline text-[11px] text-[var(--text-muted)]">
              {messages.compare.dragHint}
            </span>
          </div>

          {preview?.warning && (
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-[var(--warning)]/35 bg-[var(--warning-soft)] px-3 py-1.5 text-xs text-[var(--warning)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{formatWarningMessage(preview.warning, messages)}</span>
            </div>
          )}
        </div>

        {/* Interactive Split Viewport */}
        <div
          ref={viewportRef}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          className={`relative min-h-0 flex-1 overflow-hidden bg-checkerboard select-none ${
            isDraggingSplit
              ? "cursor-ew-resize"
              : isPanning
                ? "cursor-grabbing"
                : "cursor-grab"
          }`}
        >
          {/* Floating Left/Right Badges */}
          <div className="pointer-events-none absolute top-3 left-3 z-20 rounded-md bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
            {messages.compare.originalBadge}
            {preview ? ` · ${formatBytes(preview.originalSize)}` : ""}
          </div>

          <div className="pointer-events-none absolute top-3 right-3 z-20 rounded-md bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
            {messages.compare.compressedBadge}
            {preview ? ` · ${formatBytes(preview.compressedSize)}` : ""}
          </div>

          {/* Error state */}
          {error && !loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[var(--bg-app)]/85 p-6 text-center">
              <AlertTriangle className="h-6 w-6 text-[var(--danger)]" />
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {messages.compare.errorTitle}
              </p>
              <p className="max-w-md text-xs text-[var(--text-secondary)]">
                {error}
              </p>
              <button
                type="button"
                onClick={() => void runPreview(trialConfig)}
                className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {messages.compare.retry}
              </button>
            </div>
          )}

          {/* Synchronized Before / After Image Layers */}
          {preview && (
            <>
              {/* Right layer: Compressed (full layer underneath) */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <img
                  src={preview.compressedDataUrl}
                  alt={messages.compare.compressedBadge}
                  draggable={false}
                  style={{
                    width: `${displayW}px`,
                    height: `${displayH}px`,
                    maxWidth: "none",
                    maxHeight: "none",
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    transformOrigin: "center center",
                    imageRendering: zoom >= 2.5 ? "pixelated" : "auto",
                  }}
                />
              </div>

              {/* Left layer: Original (clipped to splitPct from left edge of viewport) */}
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                style={{
                  clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
                }}
              >
                <img
                  src={preview.originalDataUrl}
                  alt={messages.compare.originalBadge}
                  draggable={false}
                  style={{
                    width: `${displayW}px`,
                    height: `${displayH}px`,
                    maxWidth: "none",
                    maxHeight: "none",
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    transformOrigin: "center center",
                    imageRendering: zoom >= 2.5 ? "pixelated" : "auto",
                  }}
                />
              </div>

              {/* Interactive Vertical Split Divider */}
              <div
                onPointerDown={handleSplitPointerDown}
                style={{ left: `${splitPct}%` }}
                className="absolute top-0 bottom-0 z-10 w-6 -translate-x-1/2 cursor-ew-resize"
              >
                <div className="mx-auto h-full w-[2px] bg-white shadow-[0_0_8px_rgba(0,0,0,0.55)]" />
                <div className="absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-black/15 bg-white text-neutral-900 shadow-lg">
                  <MoveHorizontal className="h-4 w-4" />
                </div>
              </div>
            </>
          )}

          {/* Loading overlay pill */}
          {loading && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-md">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              <span>{messages.compare.loading}</span>
            </div>
          )}
        </div>

        {/* Live Trial Controls Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-4">
            <div className="w-[292px]">
              <SegmentedControl
                size="sm"
                options={formatOptions}
                value={trialConfig.targetFormat}
                onChange={(targetFormat) =>
                  setTrialConfig((c) => ({ ...c, targetFormat }))
                }
              />
            </div>

            <div className="flex items-center gap-2">
              <ToggleSwitch
                size="sm"
                checked={trialConfig.lossless}
                onChange={(lossless) =>
                  setTrialConfig((c) => ({
                    ...c,
                    lossless,
                    ...(lossless ? { targetSizeEnabled: false } : {}),
                  }))
                }
                label={messages.compare.trialLossless}
              />
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                {messages.compare.trialLossless}
              </span>
            </div>

            <div
              className={`flex items-center gap-2.5 ${
                trialConfig.lossless || trialConfig.targetSizeEnabled
                  ? "opacity-45"
                  : ""
              }`}
            >
              <span className="text-xs text-[var(--text-secondary)]">
                {messages.compare.trialQuality}
              </span>
              <input
                type="range"
                min={1}
                max={100}
                disabled={trialConfig.lossless || trialConfig.targetSizeEnabled}
                value={trialConfig.quality}
                onChange={(e) =>
                  setTrialConfig((c) => ({
                    ...c,
                    quality: Number(e.target.value),
                  }))
                }
                className="studio-slider !w-28"
              />
              <span className="w-7 text-right font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                {trialConfig.quality}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void runPreview(trialConfig)}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              {messages.compare.retest}
            </button>

            <button
              type="button"
              disabled={!configChanged && !applied}
              onClick={() => {
                onApplyConfig(trialConfig);
                setApplied(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {applied && <Check className="h-3.5 w-3.5" />}
              {applied
                ? messages.compare.appliedToConfig
                : messages.compare.applyToConfig}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
