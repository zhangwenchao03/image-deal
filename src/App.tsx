import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from "react";
import {
  BUILTIN_PRESET_IDS,
  DEFAULT_COMPRESSION_CONFIG,
  type AppSettings,
  type BatchCompleteEvent,
  type BatchProgressEvent,
  type CompressionConfig,
  type CompressionPreset,
  type ScannedFile,
  type SystemInfo,
  type ThemeMode,
} from "./types/ipc";
import type { QueueFilter, QueueItem } from "./types/queue";
import { dictionaries, formatTemplate, I18nContext } from "./i18n";
import { formatBytes, formatDuration, normalizePath } from "./lib/format";
import {
  cancelBatch,
  createWebDemoFiles,
  deletePreset,
  getBuiltinPresets,
  getInitialOpenPaths,
  getPresets,
  getSettings,
  getSystemInfo,
  importBrowserFiles,
  importClipboardImage,
  isTauri,
  pickFolderPathsNative,
  pickImagePathsNative,
  pickOutputDirectory,
  revealInExplorer,
  savePreset,
  saveSettings,
  scanPaths,
  startBatch,
  subscribeAppOpenPaths,
  subscribeBatchComplete,
  subscribeBatchProgress,
  subscribeNativeDragDrop,
} from "./lib/tauri";
import { useTheme } from "./hooks/useTheme";
import { useUpdateChecker } from "./hooks/useUpdateChecker";
import { TopBar } from "./components/TopBar";
import { QueuePanel } from "./components/QueuePanel";
import { ConfigPanel } from "./components/ConfigPanel";
import { CompareModal } from "./components/CompareModal";
import { SettingsModal } from "./components/SettingsModal";
import { OverwriteConfirmModal } from "./components/OverwriteConfirmModal";
import { ToastBanner, type ToastState } from "./components/ui/Controls";

const INITIAL_SETTINGS: AppSettings = {
  theme: "system",
  language: "zh",
  autoCompressOnDrop: false,
  concurrency: 4,
  contextMenuEnabled: false,
  lastConfig: { ...DEFAULT_COMPRESSION_CONFIG },
  activePresetId: BUILTIN_PRESET_IDS.BALANCED,
  lifetimeStats: {
    totalFiles: 0,
    totalSavedBytes: 0,
  },
};

const INITIAL_SYSTEM_INFO: SystemInfo = {
  cpuCores: 8,
  defaultConcurrency: 6,
  platform: "windows",
  supportsContextMenu: true,
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Failed to read clipboard image"));
        return;
      }
      const commaIdx = reader.result.indexOf(",");
      resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader error"));
    reader.readAsDataURL(blob);
  });
}

function toQueueItem(file: ScannedFile): QueueItem {
  return {
    ...file,
    status: "pending",
  };
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const [settingsHydrated, setSettingsHydrated] = useState(false);
  const [systemInfo, setSystemInfo] = useState<SystemInfo>(INITIAL_SYSTEM_INFO);
  const [presets, setPresets] = useState<CompressionPreset[]>(() =>
    getBuiltinPresets(),
  );

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [isDragHovering, setIsDragHovering] = useState(false);
  const [lastBatchEvent, setLastBatchEvent] =
    useState<BatchCompleteEvent | null>(null);

  const [compareItemId, setCompareItemId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingOverwriteItems, setPendingOverwriteItems] = useState<
    ScannedFile[] | null
  >(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  // Refs for latest state inside async event callbacks
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const isBatchRunningRef = useRef(isBatchRunning);
  isBatchRunningRef.current = isBatchRunning;
  const toastTimerRef = useRef<number | null>(null);
  const htmlDragCounterRef = useRef(0);

  // Hidden file inputs for browser web-mode fallback
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useTheme(settings.theme);
  const updateChecker = useUpdateChecker();

  const messages = dictionaries[settings.language];

  const formatBatchSummary = useCallback(
    (evt: BatchCompleteEvent, dict: (typeof dictionaries)["zh"]) => {
      const base = evt.cancelled
        ? formatTemplate(dict.queue.batchCancelledSummary, {
            succeeded: evt.succeeded,
            saved: formatBytes(evt.totalSavedBytes),
          })
        : formatTemplate(dict.queue.batchDoneSummary, {
            succeeded: evt.succeeded,
            saved: formatBytes(evt.totalSavedBytes),
            duration: formatDuration(evt.durationMs),
          });

      const extras: string[] = [];
      if (evt.skippedLarger > 0) {
        extras.push(
          formatTemplate(dict.queue.batchHasSkipped, {
            skipped: evt.skippedLarger,
          }),
        );
      }
      if (evt.failed > 0) {
        extras.push(
          formatTemplate(dict.queue.batchHasFailed, { failed: evt.failed }),
        );
      }
      return extras.length > 0 ? `${base} · ${extras.join(" · ")}` : base;
    },
    [],
  );

  const lastBatchSummary = useMemo(
    () => (lastBatchEvent ? formatBatchSummary(lastBatchEvent, messages) : null),
    [lastBatchEvent, messages, formatBatchSummary],
  );

  const i18nValue = useMemo(
    () => ({
      lang: settings.language,
      messages,
      fmt: formatTemplate,
    }),
    [settings.language, messages],
  );

  // Sync <html lang="...">
  useEffect(() => {
    document.documentElement.lang =
      settings.language === "zh" ? "zh-CN" : "en";
  }, [settings.language]);

  const showToast = useCallback(
    (message: string, tone: ToastState["tone"] = "info") => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), tone, message });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3600);
    },
    [],
  );

  // Execute batch compression (assumes overwrite confirmation already handled)
  const executeBatch = useCallback(
    async (targets: ScannedFile[]) => {
      if (targets.length === 0) return;
      const cfg = settingsRef.current.lastConfig;
      const concurrency = Math.max(1, settingsRef.current.concurrency || 1);

      const targetIdSet = new Set(targets.map((t) => t.id));
      setQueue((prev) =>
        prev.map((item) =>
          targetIdSet.has(item.id)
            ? {
                ...item,
                status: "pending",
                error: null,
                warning: null,
              }
            : item,
        ),
      );
      setIsBatchRunning(true);
      setLastBatchEvent(null);

      try {
        await startBatch(targets, cfg, concurrency);
      } catch (err) {
        setIsBatchRunning(false);
        showToast(
          err instanceof Error ? err.message : String(err),
          "error",
        );
      }
    },
    [showToast],
  );

  const requestStartBatch = useCallback(
    (targets: ScannedFile[]) => {
      if (targets.length === 0 || isBatchRunningRef.current) return;
      const cfg = settingsRef.current.lastConfig;
      const dict = dictionaries[settingsRef.current.language];

      if (cfg.outputMode === "directory" && !cfg.outputDir.trim()) {
        showToast(dict.queue.outputDirMissing, "warning");
        return;
      }

      if (cfg.outputMode === "overwrite") {
        setPendingOverwriteItems(targets);
        return;
      }

      void executeBatch(targets);
    },
    [executeBatch, showToast],
  );

  const enqueueScannedFiles = useCallback(
    (scanned: ScannedFile[], options?: { silentEmpty?: boolean; customToast?: string }) => {
      const dict = dictionaries[settingsRef.current.language];
      if (scanned.length === 0) {
        if (!options?.silentEmpty) {
          showToast(dict.queue.noSupportedImages, "warning");
        }
        return;
      }

      const existingKeys = new Set(
        queueRef.current.map((item) => normalizePath(item.path)),
      );
      const uniqueAdded: ScannedFile[] = [];
      let skipped = 0;

      for (const file of scanned) {
        const key = normalizePath(file.path);
        if (existingKeys.has(key)) {
          skipped += 1;
          continue;
        }
        existingKeys.add(key);
        uniqueAdded.push(file);
      }

      if (uniqueAdded.length > 0) {
        setQueue((prev) => [...prev, ...uniqueAdded.map(toQueueItem)]);
      }

      if (options?.customToast) {
        showToast(options.customToast, "success");
      } else if (uniqueAdded.length > 0 && skipped > 0) {
        showToast(
          formatTemplate(dict.queue.importedWithDupes, {
            added: uniqueAdded.length,
            skipped,
          }),
          "info",
        );
      } else if (uniqueAdded.length > 0) {
        showToast(
          formatTemplate(dict.queue.importedCount, {
            count: uniqueAdded.length,
          }),
          "info",
        );
      }

      if (
        uniqueAdded.length > 0 &&
        settingsRef.current.autoCompressOnDrop &&
        !isBatchRunningRef.current
      ) {
        requestStartBatch(uniqueAdded);
      }
    },
    [requestStartBatch, showToast],
  );

  const importFromPaths = useCallback(
    async (paths: string[], silentEmpty = false) => {
      if (paths.length === 0) return;
      try {
        const scanned = await scanPaths(paths);
        enqueueScannedFiles(scanned, { silentEmpty });
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [enqueueScannedFiles, showToast],
  );

  // Initial hydration: settings, presets, systemInfo, and CLI/context-menu open paths
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [loadedSettings, loadedPresets, loadedSysInfo] =
          await Promise.all([
            getSettings(),
            getPresets(),
            getSystemInfo(),
          ]);
        if (!active) return;

        setSystemInfo(loadedSysInfo);
        if (loadedPresets.length > 0) {
          setPresets(loadedPresets);
        }
        setSettings({
          ...INITIAL_SETTINGS,
          ...loadedSettings,
          lastConfig: {
            ...DEFAULT_COMPRESSION_CONFIG,
            ...(loadedSettings.lastConfig ?? {}),
          },
          concurrency:
            loadedSettings.concurrency > 0
              ? Math.min(loadedSysInfo.cpuCores, loadedSettings.concurrency)
              : loadedSysInfo.defaultConcurrency,
        });
      } catch {
        // Fallback to defaults gracefully
      } finally {
        if (active) setSettingsHydrated(true);
      }

      try {
        const initialPaths = await getInitialOpenPaths();
        if (active && initialPaths.length > 0) {
          await importFromPaths(initialPaths, true);
        }
      } catch {
        // Ignore if unavailable
      }
    })();

    return () => {
      active = false;
    };
  }, [importFromPaths]);

  // Debounced auto-persist of AppSettings
  useEffect(() => {
    if (!settingsHydrated) return;
    const timer = window.setTimeout(() => {
      void saveSettings(settings).catch(() => {
        // Ignore transient save errors
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [settings, settingsHydrated]);

  // Subscribe to Tauri IPC events + native drag-drop
  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    let cancelled = false;

    const handleProgress = (evt: BatchProgressEvent) => {
      setQueue((prev) =>
        prev.map((item) => {
          if (item.id !== evt.id) return item;
          return {
            ...item,
            status: evt.status,
            compressedSize:
              evt.compressedSize !== undefined
                ? evt.compressedSize
                : item.compressedSize,
            outputPath:
              evt.outputPath !== undefined ? evt.outputPath : item.outputPath,
            outputFormat:
              evt.outputFormat !== undefined
                ? evt.outputFormat
                : item.outputFormat,
            outputWidth:
              evt.width !== undefined ? evt.width : item.outputWidth,
            outputHeight:
              evt.height !== undefined ? evt.height : item.outputHeight,
            savedBytes:
              evt.savedBytes !== undefined ? evt.savedBytes : item.savedBytes,
            savedPercent:
              evt.savedPercent !== undefined
                ? evt.savedPercent
                : item.savedPercent,
            warning: evt.warning !== undefined ? evt.warning : item.warning,
            error: evt.error !== undefined ? evt.error : item.error,
          };
        }),
      );
    };

    const handleComplete = (evt: BatchCompleteEvent) => {
      setIsBatchRunning(false);
      setSettings((prev) => ({
        ...prev,
        lifetimeStats: evt.lifetimeStats,
      }));

      setLastBatchEvent(evt);
      const dict = dictionaries[settingsRef.current.language];
      const summary = formatBatchSummary(evt, dict);
      showToast(
        summary,
        evt.failed > 0 ? "warning" : evt.cancelled ? "info" : "success",
      );
    };

    const handleOpenPaths = (paths: string[]) => {
      void importFromPaths(paths, true);
    };

    void (async () => {
      const fns = await Promise.all([
        subscribeBatchProgress(handleProgress),
        subscribeBatchComplete(handleComplete),
        subscribeAppOpenPaths(handleOpenPaths),
        subscribeNativeDragDrop({
          onHoverChange: setIsDragHovering,
          onDropPaths: (paths) => {
            void importFromPaths(paths);
          },
        }),
      ]);
      if (cancelled) {
        fns.forEach((fn) => fn());
      } else {
        unlisteners.push(...fns);
      }
    })();

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, [formatBatchSummary, importFromPaths, showToast]);

  // Global clipboard paste listener (Ctrl+V / Cmd+V)
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;

      const items = e.clipboardData?.items;
      if (!items) return;

      const imageBlobs: Blob[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) imageBlobs.push(blob);
        }
      }

      if (imageBlobs.length === 0) return;
      e.preventDefault();

      const dict = dictionaries[settingsRef.current.language];
      for (let i = 0; i < imageBlobs.length; i += 1) {
        const blob = imageBlobs[i];
        try {
          const base64 = await blobToBase64(blob);
          const ext = blob.type.includes("jpeg")
            ? "jpg"
            : blob.type.includes("webp")
              ? "webp"
              : "png";
          const stamp = new Date()
            .toISOString()
            .replace(/[:.T-]/g, "")
            .slice(0, 14);
          const name = `clipboard_${stamp}${imageBlobs.length > 1 ? `_${i + 1}` : ""}.${ext}`;
          const scanned = await importClipboardImage(base64, name);
          enqueueScannedFiles([scanned], {
            customToast: formatTemplate(dict.queue.clipboardPasted, {
              name: scanned.name,
            }),
          });
        } catch (err) {
          showToast(
            err instanceof Error ? err.message : String(err),
            "error",
          );
        }
      }
    };

    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [enqueueScannedFiles, showToast]);

  // HTML5 Drag & Drop fallback (active for browser preview / fallback)
  const handleHtmlDragEnter = (e: ReactDragEvent<HTMLDivElement>) => {
    if (isTauri()) return;
    e.preventDefault();
    htmlDragCounterRef.current += 1;
    setIsDragHovering(true);
  };

  const handleHtmlDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    if (isTauri()) return;
    e.preventDefault();
  };

  const handleHtmlDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
    if (isTauri()) return;
    e.preventDefault();
    htmlDragCounterRef.current = Math.max(0, htmlDragCounterRef.current - 1);
    if (htmlDragCounterRef.current === 0) {
      setIsDragHovering(false);
    }
  };

  const handleHtmlDrop = async (e: ReactDragEvent<HTMLDivElement>) => {
    if (isTauri()) return;
    e.preventDefault();
    htmlDragCounterRef.current = 0;
    setIsDragHovering(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const scanned = await importBrowserFiles(e.dataTransfer.files);
      enqueueScannedFiles(scanned);
    }
  };

  // Handlers
  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateConfig = useCallback((patch: Partial<CompressionConfig>) => {
    setSettings((prev) => ({
      ...prev,
      activePresetId: null,
      lastConfig: {
        ...prev.lastConfig,
        ...patch,
      },
    }));
  }, []);

  const handleApplyCompareConfig = useCallback((nextConfig: CompressionConfig) => {
    setSettings((prev) => ({
      ...prev,
      activePresetId: null,
      lastConfig: { ...nextConfig },
    }));
  }, []);

  const handleSelectPreset = useCallback((preset: CompressionPreset) => {
    setSettings((prev) => ({
      ...prev,
      activePresetId: preset.id,
      lastConfig: {
        ...prev.lastConfig,
        ...preset.config,
        // Keep user's chosen output folder & output mode intact when switching quality presets
        outputMode: prev.lastConfig.outputMode,
        outputDir: prev.lastConfig.outputDir,
        preserveFolderStructure: prev.lastConfig.preserveFolderStructure,
        suffix: prev.lastConfig.suffix,
        moveToTrashOnOverwrite: prev.lastConfig.moveToTrashOnOverwrite,
      },
    }));
  }, []);

  const handleSavePreset = useCallback(
    async (name: string) => {
      const preset: CompressionPreset = {
        id: `custom-${crypto.randomUUID()}`,
        name,
        isBuiltin: false,
        builtinKey: null,
        config: { ...settingsRef.current.lastConfig },
      };
      try {
        const updated = await savePreset(preset);
        setPresets(updated);
        setSettings((prev) => ({ ...prev, activePresetId: preset.id }));
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [showToast],
  );

  const handleDeletePreset = useCallback(
    async (id: string) => {
      try {
        const updated = await deletePreset(id);
        setPresets(updated);
        setSettings((prev) =>
          prev.activePresetId === id
            ? { ...prev, activePresetId: null }
            : prev,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [showToast],
  );

  const handlePickFiles = useCallback(async () => {
    if (isTauri()) {
      const paths = await pickImagePathsNative();
      await importFromPaths(paths);
    } else {
      fileInputRef.current?.click();
    }
  }, [importFromPaths]);

  const handlePickFolder = useCallback(async () => {
    if (isTauri()) {
      const paths = await pickFolderPathsNative();
      await importFromPaths(paths);
    } else {
      folderInputRef.current?.click();
    }
  }, [importFromPaths]);

  const handleLoadDemo = useCallback(() => {
    const demo = createWebDemoFiles();
    enqueueScannedFiles(demo);
  }, [enqueueScannedFiles]);

  const handlePickOutputDir = useCallback(async () => {
    const dir = await pickOutputDirectory();
    if (dir) {
      updateConfig({ outputDir: dir });
    }
  }, [updateConfig]);

  const handleStartBatch = useCallback(() => {
    const pending = queueRef.current.filter(
      (item) => item.status === "pending" || item.status === "error",
    );
    const targets = pending.length > 0 ? pending : queueRef.current;
    requestStartBatch(targets);
  }, [requestStartBatch]);

  const handleRetryFailed = useCallback(() => {
    const failed = queueRef.current.filter((item) => item.status === "error");
    requestStartBatch(failed);
  }, [requestStartBatch]);

  const handleCancelBatch = useCallback(() => {
    void cancelBatch();
  }, []);

  const handleClearQueue = useCallback(() => {
    if (isBatchRunningRef.current) return;
    setQueue([]);
    setFilter("all");
    setLastBatchEvent(null);
  }, []);

  const handleRemoveItem = useCallback((id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleRevealItem = useCallback(
    (path: string) => {
      void revealInExplorer(path).catch((err) => {
        showToast(err instanceof Error ? err.message : String(err), "error");
      });
    },
    [showToast],
  );

  const handleCycleTheme = useCallback(() => {
    const order: ThemeMode[] = ["system", "light", "dark"];
    setSettings((prev) => {
      const next = order[(order.indexOf(prev.theme) + 1) % order.length];
      return { ...prev, theme: next };
    });
  }, []);

  const handleToggleLanguage = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      language: prev.language === "zh" ? "en" : "zh",
    }));
  }, []);

  const compareItem = useMemo(
    () => queue.find((item) => item.id === compareItemId) ?? null,
    [queue, compareItemId],
  );

  return (
    <I18nContext.Provider value={i18nValue}>
      <div
        onDragEnter={handleHtmlDragEnter}
        onDragOver={handleHtmlDragOver}
        onDragLeave={handleHtmlDragLeave}
        onDrop={(e) => void handleHtmlDrop(e)}
        className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]"
      >
        {/* Hidden inputs for browser fallback file/folder selection */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif,.jpg,.jpeg,.png,.webp,.avif"
          className="hidden"
          onChange={async (e) => {
            if (e.target.files && e.target.files.length > 0) {
              const scanned = await importBrowserFiles(e.target.files);
              enqueueScannedFiles(scanned);
            }
            e.target.value = "";
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden"
          onChange={async (e) => {
            if (e.target.files && e.target.files.length > 0) {
              const scanned = await importBrowserFiles(e.target.files);
              enqueueScannedFiles(scanned);
            }
            e.target.value = "";
          }}
        />

        <TopBar
          lifetimeStats={settings.lifetimeStats}
          theme={settings.theme}
          language={settings.language}
          availableUpdateVersion={
            updateChecker.info?.hasUpdate
              ? updateChecker.info.latestVersion
              : null
          }
          onCycleTheme={handleCycleTheme}
          onToggleLanguage={handleToggleLanguage}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <main className="flex min-h-0 flex-1 overflow-hidden">
          <QueuePanel
            items={queue}
            filter={filter}
            targetFormat={settings.lastConfig.targetFormat}
            isBatchRunning={isBatchRunning}
            isDragHovering={isDragHovering}
            autoCompressOnDrop={settings.autoCompressOnDrop}
            lastBatchSummary={lastBatchSummary}
            onFilterChange={setFilter}
            onPickFiles={() => void handlePickFiles()}
            onPickFolder={() => void handlePickFolder()}
            onLoadDemo={handleLoadDemo}
            onClearQueue={handleClearQueue}
            onRetryFailed={handleRetryFailed}
            onStartBatch={handleStartBatch}
            onCancelBatch={handleCancelBatch}
            onCompareItem={(item) => setCompareItemId(item.id)}
            onRevealItem={handleRevealItem}
            onRemoveItem={handleRemoveItem}
            onToggleAutoCompress={(autoCompressOnDrop) =>
              updateSettings({ autoCompressOnDrop })
            }
          />

          <ConfigPanel
            config={settings.lastConfig}
            presets={presets}
            activePresetId={settings.activePresetId}
            disabled={isBatchRunning}
            onChangeConfig={updateConfig}
            onSelectPreset={handleSelectPreset}
            onSavePreset={handleSavePreset}
            onDeletePreset={handleDeletePreset}
            onPickOutputDir={handlePickOutputDir}
          />
        </main>

        {/* Before / After Split-Slider Comparison Modal */}
        {compareItem && (
          <CompareModal
            item={compareItem}
            initialConfig={settings.lastConfig}
            onApplyConfig={handleApplyCompareConfig}
            onClose={() => setCompareItemId(null)}
          />
        )}

        {/* Settings Modal */}
        {settingsOpen && (
          <SettingsModal
            settings={settings}
            systemInfo={systemInfo}
            updateChecker={updateChecker}
            onUpdateSettings={updateSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}

        {/* Overwrite Safety Confirmation Modal */}
        {pendingOverwriteItems && (
          <OverwriteConfirmModal
            fileCount={pendingOverwriteItems.length}
            moveToTrash={settings.lastConfig.moveToTrashOnOverwrite}
            onCancel={() => setPendingOverwriteItems(null)}
            onConfirm={() => {
              const itemsToRun = pendingOverwriteItems;
              setPendingOverwriteItems(null);
              void executeBatch(itemsToRun);
            }}
          />
        )}

        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </div>
    </I18nContext.Provider>
  );
}
