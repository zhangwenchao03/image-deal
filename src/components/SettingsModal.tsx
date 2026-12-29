import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import type {
  AppSettings,
  Language,
  SystemInfo,
  ThemeMode,
} from "../types/ipc";
import type { UpdateCheckerState } from "../hooks/useUpdateChecker";
import { useI18n } from "../i18n";
import { formatBytes } from "../lib/format";
import {
  getContextMenuStatus,
  setContextMenuEnabled,
} from "../lib/tauri";
import { SegmentedControl, SettingRow, ToggleSwitch } from "./ui/Controls";

const RELEASES_FALLBACK_URL =
  "https://github.com/zhangwenchao03/image-deal/releases";

interface SettingsModalProps {
  settings: AppSettings;
  systemInfo: SystemInfo;
  updateChecker: UpdateCheckerState;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  systemInfo,
  updateChecker,
  onUpdateSettings,
  onClose,
}: SettingsModalProps) {
  const { lang, messages, fmt } = useI18n();
  const [contextMenuActive, setContextMenuActive] = useState(
    settings.contextMenuEnabled,
  );
  const [contextMenuBusy, setContextMenuBusy] = useState(false);
  const [contextMenuError, setContextMenuError] = useState<string | null>(null);
  const [notesExpanded, setNotesExpanded] = useState(false);

  // Trigger an automatic check when opening Settings if not yet checked this session
  useEffect(() => {
    if (updateChecker.status === "idle") {
      void updateChecker.checkNow();
    }
  }, [updateChecker.status, updateChecker.checkNow]);

  // Sync live context menu status from OS on modal open
  useEffect(() => {
    if (!systemInfo.supportsContextMenu) return;
    let mounted = true;
    void getContextMenuStatus()
      .then((status) => {
        if (!mounted) return;
        setContextMenuActive(status);
        if (status !== settings.contextMenuEnabled) {
          onUpdateSettings({ contextMenuEnabled: status });
        }
      })
      .catch(() => {
        // Ignore non-fatal status check errors
      });
    return () => {
      mounted = false;
    };
  }, [systemInfo.supportsContextMenu]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleToggleContextMenu = async (next: boolean) => {
    setContextMenuBusy(true);
    setContextMenuError(null);
    try {
      const actual = await setContextMenuEnabled(next);
      setContextMenuActive(actual);
      onUpdateSettings({ contextMenuEnabled: actual });
    } catch (err) {
      setContextMenuError(
        fmt(messages.settings.contextMenuToggleError, {
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setContextMenuBusy(false);
    }
  };

  const themeOptions: Array<{ value: ThemeMode; label: string }> = [
    { value: "system", label: messages.settings.themeSystem },
    { value: "light", label: messages.settings.themeLight },
    { value: "dark", label: messages.settings.themeDark },
  ];

  const languageOptions: Array<{ value: Language; label: string }> = [
    { value: "zh", label: messages.settings.langZh },
    { value: "en", label: messages.settings.langEn },
  ];

  const maxCores = Math.max(1, systemInfo.cpuCores || 4);

  const formatPublishedDate = (iso: string | null | undefined): string | null => {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    try {
      return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
        dateStyle: "medium",
      }).format(date);
    } catch {
      return date.toISOString().slice(0, 10);
    }
  };

  const u = messages.settings.updates;
  const updateInfo = updateChecker.info;
  const formattedPublishedDate = formatPublishedDate(updateInfo?.publishedAt);
  const isCheckingUpdates = updateChecker.status === "checking";
  const isDownloading = updateChecker.downloadStatus === "downloading";
  const isAutoInstalling =
    updateChecker.installing ||
    updateChecker.installResult?.mode === "auto_install_and_relaunch";
  const downloadPercent = updateChecker.downloadProgress?.percent ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: "var(--shadow-modal)" }}
        className="flex max-h-[88vh] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      >
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {messages.settings.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={messages.common.close}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto thin-scrollbar divide-y divide-[var(--border-subtle)]">
          {/* Appearance & Language */}
          <div className="space-y-4 p-5">
            <div>
              <div className="mb-1.5 text-xs font-medium text-[var(--text-primary)]">
                {messages.settings.appearance}
              </div>
              <SegmentedControl
                options={themeOptions}
                value={settings.theme}
                onChange={(theme) => onUpdateSettings({ theme })}
              />
            </div>

            <div>
              <div className="mb-1.5 text-xs font-medium text-[var(--text-primary)]">
                {messages.settings.language}
              </div>
              <SegmentedControl
                options={languageOptions}
                value={settings.language}
                onChange={(language) => onUpdateSettings({ language })}
              />
            </div>
          </div>

          {/* Performance & Behavior */}
          <div className="space-y-4 p-5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {messages.settings.performance}
            </h3>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--text-primary)]">
                  {messages.settings.concurrency}
                </span>
                <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                  {settings.concurrency} / {maxCores}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={maxCores}
                value={Math.min(maxCores, Math.max(1, settings.concurrency))}
                onChange={(e) =>
                  onUpdateSettings({ concurrency: Number(e.target.value) })
                }
                className="studio-slider"
              />
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {fmt(messages.settings.concurrencyHint, {
                  cores: maxCores,
                  recommended: systemInfo.defaultConcurrency,
                })}
              </p>
            </div>

            <SettingRow
              label={messages.settings.autoCompressOnDrop}
              description={messages.settings.autoCompressHint}
              control={
                <ToggleSwitch
                  checked={settings.autoCompressOnDrop}
                  onChange={(autoCompressOnDrop) =>
                    onUpdateSettings({ autoCompressOnDrop })
                  }
                  label={messages.settings.autoCompressOnDrop}
                />
              }
            />
          </div>

          {/* System Integration */}
          <div className="space-y-3 p-5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {messages.settings.systemIntegration}
            </h3>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5">
              <SettingRow
                label={messages.settings.contextMenu}
                description={
                  !systemInfo.supportsContextMenu
                    ? messages.settings.contextMenuUnsupported
                    : contextMenuActive
                      ? messages.settings.contextMenuEnabledDesc
                      : messages.settings.contextMenuDisabledDesc
                }
                disabled={!systemInfo.supportsContextMenu || contextMenuBusy}
                control={
                  <ToggleSwitch
                    checked={contextMenuActive}
                    disabled={!systemInfo.supportsContextMenu || contextMenuBusy}
                    onChange={(next) => void handleToggleContextMenu(next)}
                    label={messages.settings.contextMenu}
                  />
                }
              />

              {systemInfo.supportsContextMenu && (
                <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                  {messages.settings.contextMenuWindowsNote}
                </p>
              )}

              {contextMenuError && (
                <p className="mt-2 text-[11px] text-[var(--danger)]">
                  {contextMenuError}
                </p>
              )}
            </div>
          </div>

          {/* Lifetime Statistics */}
          <div className="space-y-3 p-5">
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <Sparkles className="h-3 w-3 text-[var(--success)]" />
              {messages.settings.lifetimeStatsTitle}
            </h3>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <Layers className="h-3.5 w-3.5" />
                  {messages.settings.totalFiles}
                </div>
                <div className="mt-1.5 font-mono-num text-lg font-semibold text-[var(--text-primary)]">
                  {settings.lifetimeStats.totalFiles.toLocaleString()}{" "}
                  <span className="text-xs font-normal text-[var(--text-muted)]">
                    {messages.settings.filesUnit}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <HardDrive className="h-3.5 w-3.5 text-[var(--success)]" />
                  {messages.settings.totalSaved}
                </div>
                <div className="mt-1.5 font-mono-num text-lg font-semibold text-[var(--success)]">
                  {formatBytes(settings.lifetimeStats.totalSavedBytes)}
                </div>
              </div>
            </div>
          </div>

          {/* Software Updates */}
          <div className="space-y-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {u.title}
              </h3>

              <button
                type="button"
                disabled={isCheckingUpdates || isDownloading || updateChecker.installing}
                onClick={() => void updateChecker.checkNow()}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {isCheckingUpdates ? (
                  <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
                ) : (
                  <RefreshCw className="h-3 w-3 text-[var(--text-secondary)]" />
                )}
                <span>{isCheckingUpdates ? u.checking : u.checkNow}</span>
              </button>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5 space-y-3">
              {/* Version Summary Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-4">
                  <div>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {u.currentVersion}
                    </span>
                    <div className="mt-0.5 font-mono-num font-semibold text-[var(--text-primary)]">
                      v{updateInfo?.currentVersion ?? "1.0.0"}
                    </div>
                  </div>

                  <span className="h-6 w-px bg-[var(--border-subtle)]" />

                  <div>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {u.latestVersion}
                    </span>
                    <div className="mt-0.5 font-mono-num font-semibold text-[var(--text-primary)]">
                      {updateInfo ? `v${updateInfo.latestVersion}` : isCheckingUpdates ? "…" : u.notChecked}
                    </div>
                  </div>
                </div>

                {updateChecker.status === "checked" && updateInfo && !updateInfo.hasUpdate && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--success)]/25 bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--success)]">
                    <CheckCircle2 className="h-3 w-3" />
                    {u.upToDate}
                  </span>
                )}

                {updateChecker.status === "checked" && updateInfo?.hasUpdate && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                    {u.updateAvailable}
                  </span>
                )}
              </div>

              {/* Up-to-date subtle GitHub link */}
              {updateChecker.status === "checked" && updateInfo && !updateInfo.hasUpdate && (
                <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-[11px]">
                  <span className="text-[var(--text-muted)]">
                    {formattedPublishedDate
                      ? fmt(u.publishedAt, { date: formattedPublishedDate })
                      : updateInfo.releaseName}
                  </span>
                  <button
                    type="button"
                    onClick={() => void updateChecker.openUrl(updateInfo.releaseUrl)}
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    <span>{u.viewOnGitHub}</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Update Available Banner */}
              {updateChecker.status === "checked" && updateInfo?.hasUpdate && (
                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  <div className="rounded-lg border border-[var(--accent)]/25 bg-[var(--accent-soft)]/55 p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                        <span>v{updateInfo.currentVersion}</span>
                        <ArrowRight className="h-3 w-3 text-[var(--accent)]" />
                        <span className="text-[var(--accent)]">
                          v{updateInfo.latestVersion}
                        </span>
                      </div>
                      {formattedPublishedDate && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {fmt(u.publishedAt, { date: formattedPublishedDate })}
                        </span>
                      )}
                    </div>

                    {updateInfo.releaseName && (
                      <div className="text-xs font-medium text-[var(--text-primary)]">
                        {updateInfo.releaseName}
                      </div>
                    )}

                    {updateInfo.assetName && (
                      <div className="font-mono-num text-[11px] text-[var(--text-secondary)]">
                        {updateInfo.assetName}
                        {updateInfo.assetSize != null
                          ? ` · ${formatBytes(updateInfo.assetSize)}`
                          : ""}
                      </div>
                    )}
                  </div>

                  {/* Collapsible Release Notes */}
                  {updateInfo.releaseNotes.trim() && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setNotesExpanded((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {notesExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {notesExpanded ? u.releaseNotesHide : u.releaseNotesShow}
                        </span>
                      </button>

                      {notesExpanded && (
                        <div className="mt-2 max-h-36 overflow-y-auto thin-scrollbar rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap select-text">
                          {updateInfo.releaseNotes}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Download Progress State */}
                  {isDownloading && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-[var(--text-primary)]">
                          {u.downloading}
                        </span>
                        <span className="font-mono-num text-[var(--text-secondary)]">
                          {downloadPercent != null
                            ? `${Math.round(downloadPercent)}%`
                            : ""}
                          {updateChecker.downloadProgress
                            ? `${downloadPercent != null ? " · " : ""}${formatBytes(
                                updateChecker.downloadProgress.downloadedBytes,
                              )}${
                                updateChecker.downloadProgress.totalBytes != null
                                  ? ` / ${formatBytes(
                                      updateChecker.downloadProgress.totalBytes,
                                    )}`
                                  : ""
                              }`
                            : ""}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        {downloadPercent != null ? (
                          <div
                            className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                            style={{
                              width: `${Math.max(3, Math.min(100, downloadPercent))}%`,
                            }}
                          />
                        ) : (
                          <div className="h-full w-1/3 rounded-full bg-[var(--accent)] animate-indeterminate" />
                        )}
                      </div>
                    </div>
                  )}

                  {/* Auto-Installing & Relaunching State */}
                  {updateChecker.downloadStatus === "done" &&
                    updateChecker.downloadedFile &&
                    isAutoInstalling && (
                      <div className="space-y-2.5 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] p-3">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent)]">
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                          <span>{u.installingAuto}</span>
                        </div>
                        {updateChecker.installResult?.installDir && (
                          <div
                            className="truncate font-mono-num text-[11px] text-[var(--text-secondary)]"
                            title={updateChecker.installResult.installDir}
                          >
                            {fmt(u.installTargetDir, {
                              dir: updateChecker.installResult.installDir,
                            })}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void updateChecker.revealInstaller()}
                              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                            >
                              <FolderOpen className="h-3 w-3" />
                              <span>{u.revealInFolder}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateChecker.openInstaller()}
                              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Play className="h-3 w-3" />
                              <span>{u.openManually}</span>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void updateChecker.openUrl(updateInfo.releaseUrl)
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <span>{u.viewOnGitHub}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}

                  {/* Download Completed State (Manual Open / Auto-Install Fallback) */}
                  {updateChecker.downloadStatus === "done" &&
                    updateChecker.downloadedFile &&
                    !isAutoInstalling && (
                      <div className="space-y-2.5 rounded-lg border border-[var(--success)]/30 bg-[var(--success-soft)] p-3">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--success)]">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>{u.downloadComplete}</span>
                        </div>
                        <div
                          className="truncate font-mono-num text-[11px] text-[var(--text-secondary)]"
                          title={updateChecker.downloadedFile.filePath}
                        >
                          {updateChecker.downloadedFile.fileName} ·{" "}
                          {formatBytes(updateChecker.downloadedFile.sizeBytes)}
                        </div>
                        {updateChecker.installResult?.mode === "opened_manually" && (
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            {u.openedManuallyNote}
                          </div>
                        )}
                        {updateChecker.installError && (
                          <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-2 text-[11px] text-[var(--danger)]">
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span className="leading-snug">
                              {fmt(u.installFailed, {
                                error: updateChecker.installError,
                              })}
                            </span>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void updateChecker.openInstaller()}
                              className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[var(--success)] px-3 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              <span>{u.installNow}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateChecker.revealInstaller()}
                              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                            >
                              <FolderOpen className="h-3 w-3" />
                              <span>{u.revealInFolder}</span>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void updateChecker.openUrl(updateInfo.releaseUrl)
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <span>{u.viewOnGitHub}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}

                  {/* Download Error */}
                  {updateChecker.downloadStatus === "error" &&
                    updateChecker.downloadError && (
                      <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-2.5 text-[11px] text-[var(--danger)]">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="leading-snug">
                          {fmt(u.downloadFailed, {
                            error: updateChecker.downloadError,
                          })}
                        </span>
                      </div>
                    )}

                  {/* Primary Action Row */}
                  {updateChecker.downloadStatus !== "done" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={isDownloading}
                        onClick={() => void updateChecker.startDownload()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {isDownloading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ArrowDownToLine className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {updateInfo.downloadUrl
                            ? u.downloadUpdate
                            : u.downloadOnGitHub}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void updateChecker.openUrl(updateInfo.releaseUrl)
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <span>{u.viewOnGitHub}</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Check Error State */}
              {updateChecker.status === "error" && updateChecker.checkError && (
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-2.5 text-[11px] text-[var(--danger)]">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="leading-snug">
                      {fmt(u.checkFailed, { error: updateChecker.checkError })}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void updateChecker.checkNow()}
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>{u.retry}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void updateChecker.openUrl(RELEASES_FALLBACK_URL)
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      <span>{u.releasesFallback}</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )}

              {/* Action Error (e.g. open installer failed) */}
              {updateChecker.actionError && (
                <p className="text-[11px] text-[var(--danger)]">
                  {fmt(u.openFailed, { error: updateChecker.actionError })}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 justify-end border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] cursor-pointer"
          >
            {messages.settings.close}
          </button>
        </div>
      </div>
    </div>
  );
}
