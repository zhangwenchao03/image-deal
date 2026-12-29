import {
  ImageDown,
  Monitor,
  Moon,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";
import type { Language, LifetimeStats, ThemeMode } from "../types/ipc";
import { useI18n } from "../i18n";
import { formatBytes } from "../lib/format";
import { isTauri } from "../lib/tauri";

interface TopBarProps {
  lifetimeStats: LifetimeStats;
  theme: ThemeMode;
  language: Language;
  availableUpdateVersion?: string | null;
  onCycleTheme: () => void;
  onToggleLanguage: () => void;
  onOpenSettings: () => void;
}

export function TopBar({
  lifetimeStats,
  theme,
  language,
  availableUpdateVersion,
  onCycleTheme,
  onToggleLanguage,
  onOpenSettings,
}: TopBarProps) {
  const { messages, fmt } = useI18n();
  const webPreview = !isTauri();

  const themeIcon =
    theme === "light" ? (
      <Sun className="h-3.5 w-3.5" />
    ) : theme === "dark" ? (
      <Moon className="h-3.5 w-3.5" />
    ) : (
      <Monitor className="h-3.5 w-3.5" />
    );

  const themeTitle =
    theme === "light"
      ? messages.topBar.themeLight
      : theme === "dark"
        ? messages.topBar.themeDark
        : messages.topBar.themeSystem;

  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4">
      {/* Left: App Brand + Lifetime Stats Pill */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-white shadow-xs">
            <ImageDown className="h-4 w-4" strokeWidth={2.2} />
          </div>
          <span className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
            {messages.app.name}
          </span>
        </div>

        <span className="h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />

        {lifetimeStats.totalFiles > 0 ? (
          <div className="flex items-center gap-1.5 rounded-full border border-[var(--success)]/25 bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--success)] truncate">
            <Sparkles className="h-3 w-3 shrink-0" />
            <span className="font-mono-num truncate">
              {fmt(messages.topBar.lifetimeStats, {
                files: lifetimeStats.totalFiles.toLocaleString(),
                bytes: formatBytes(lifetimeStats.totalSavedBytes),
              })}
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-[var(--text-muted)] truncate">
            {messages.topBar.lifetimeEmpty}
          </span>
        )}

        {webPreview && (
          <span className="hidden sm:inline-flex items-center rounded-full border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--warning)]">
            {messages.app.webPreviewMode}
          </span>
        )}
      </div>

      {/* Right: Utility Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onCycleTheme}
          title={themeTitle}
          aria-label={themeTitle}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] cursor-pointer"
        >
          {themeIcon}
        </button>

        <button
          type="button"
          onClick={onToggleLanguage}
          title={messages.topBar.switchLanguage}
          aria-label={messages.topBar.switchLanguage}
          className="inline-flex h-8 items-center justify-center rounded-lg px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] cursor-pointer"
        >
          <span className={language === "zh" ? "text-[var(--text-primary)] font-semibold" : "opacity-60"}>
            中
          </span>
          <span className="mx-1 opacity-35">/</span>
          <span className={language === "en" ? "text-[var(--text-primary)] font-semibold" : "opacity-60"}>
            EN
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title={
            availableUpdateVersion
              ? `${messages.topBar.settings} · ${fmt(messages.topBar.updateAvailable, {
                  version: availableUpdateVersion,
                })}`
              : messages.topBar.settings
          }
          aria-label={
            availableUpdateVersion
              ? `${messages.topBar.settings} (${fmt(messages.topBar.updateAvailable, {
                  version: availableUpdateVersion,
                })})`
              : messages.topBar.settings
          }
          className="relative inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] cursor-pointer"
        >
          <span className="relative inline-flex items-center justify-center">
            <Settings className="h-3.5 w-3.5" />
            {availableUpdateVersion && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-surface)]"
              />
            )}
          </span>
          <span className="hidden md:inline">{messages.topBar.settings}</span>
        </button>
      </div>
    </header>
  );
}
