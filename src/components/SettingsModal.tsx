import { useEffect, useState } from "react";
import { HardDrive, Layers, Sparkles, X } from "lucide-react";
import type {
  AppSettings,
  Language,
  SystemInfo,
  ThemeMode,
} from "../types/ipc";
import { useI18n } from "../i18n";
import { formatBytes } from "../lib/format";
import {
  getContextMenuStatus,
  setContextMenuEnabled,
} from "../lib/tauri";
import { SegmentedControl, SettingRow, ToggleSwitch } from "./ui/Controls";

interface SettingsModalProps {
  settings: AppSettings;
  systemInfo: SystemInfo;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  systemInfo,
  onUpdateSettings,
  onClose,
}: SettingsModalProps) {
  const { messages, fmt } = useI18n();
  const [contextMenuActive, setContextMenuActive] = useState(
    settings.contextMenuEnabled,
  );
  const [contextMenuBusy, setContextMenuBusy] = useState(false);
  const [contextMenuError, setContextMenuError] = useState<string | null>(null);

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
