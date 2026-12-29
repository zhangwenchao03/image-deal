import { useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Trash2,
} from "lucide-react";
import type {
  CompressionConfig,
  CompressionPreset,
  OutputMode,
  ResizeMode,
  TargetFormat,
} from "../types/ipc";
import { useI18n } from "../i18n";
import { getSuffixPreview } from "../lib/format";
import { SegmentedControl, SettingRow, ToggleSwitch } from "./ui/Controls";

interface ConfigPanelProps {
  config: CompressionConfig;
  presets: CompressionPreset[];
  activePresetId: string | null;
  disabled?: boolean;
  onChangeConfig: (patch: Partial<CompressionConfig>) => void;
  onSelectPreset: (preset: CompressionPreset) => void;
  onSavePreset: (name: string) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  onPickOutputDir: () => Promise<void>;
}

const TARGET_SIZE_CHIPS = [100, 200, 500, 1024] as const;

export function ConfigPanel({
  config,
  presets,
  activePresetId,
  disabled = false,
  onChangeConfig,
  onSelectPreset,
  onSavePreset,
  onDeletePreset,
  onPickOutputDir,
}: ConfigPanelProps) {
  const { messages, fmt } = useI18n();
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [resizeOpen, setResizeOpen] = useState(config.resizeEnabled);
  const [metadataOpen, setMetadataOpen] = useState(false);

  const getPresetLabel = (preset: CompressionPreset) => {
    if (preset.builtinKey === "highQuality") return messages.config.builtinHighQuality;
    if (preset.builtinKey === "balanced") return messages.config.builtinBalanced;
    if (preset.builtinKey === "highCompression") return messages.config.builtinHighCompression;
    return preset.name;
  };

  const handleConfirmSavePreset = async () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    await onSavePreset(trimmed);
    setPresetName("");
    setSavingPreset(false);
  };

  const showPngLossy =
    (config.targetFormat === "png" || config.targetFormat === "original") &&
    !config.lossless;

  const formatOptions: Array<{ value: TargetFormat; label: string }> = [
    { value: "original", label: messages.config.formatOriginal },
    { value: "jpeg", label: "JPG" },
    { value: "png", label: "PNG" },
    { value: "webp", label: "WebP" },
    { value: "avif", label: "AVIF" },
  ];

  const outputModeOptions: Array<{
    value: OutputMode;
    label: string;
    danger?: boolean;
  }> = [
    { value: "directory", label: messages.config.outputDirectory },
    { value: "suffix", label: messages.config.outputSuffix },
    { value: "overwrite", label: messages.config.outputOverwrite, danger: true },
  ];

  const resizeModeOptions: Array<{ value: ResizeMode; label: string }> = [
    { value: "maxDimensions", label: messages.config.resizeModeMax },
    { value: "percentage", label: messages.config.resizeModePercent },
  ];

  const qualityDisabled = disabled || config.lossless || config.targetSizeEnabled;

  return (
    <aside className="flex w-[344px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <div className="min-h-0 flex-1 overflow-y-auto thin-scrollbar divide-y divide-[var(--border-subtle)]">
        {/* 1. Presets */}
        <div className="p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {messages.config.presetsTitle}
              </h3>
              {activePresetId === null && (
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                  {messages.config.customModified}
                </span>
              )}
            </div>

            {!savingPreset && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setSavingPreset(true)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)] disabled:opacity-45 cursor-pointer"
              >
                <BookmarkPlus className="h-3 w-3" />
                {messages.config.savePreset}
              </button>
            )}
          </div>

          {savingPreset && (
            <div className="mt-2.5 flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleConfirmSavePreset();
                  if (e.key === "Escape") {
                    setSavingPreset(false);
                    setPresetName("");
                  }
                }}
                placeholder={messages.config.presetNamePlaceholder}
                className="h-7 min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-app)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="button"
                disabled={!presetName.trim()}
                onClick={() => void handleConfirmSavePreset()}
                className="h-7 rounded-md bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
              >
                {messages.config.save}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSavingPreset(false);
                  setPresetName("");
                }}
                className="h-7 rounded-md px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                {messages.config.cancel}
              </button>
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {presets.map((preset) => {
              const active = preset.id === activePresetId;
              return (
                <div
                  key={preset.id}
                  className={`group inline-flex items-center rounded-lg border text-xs transition-all ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                      : "border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onSelectPreset(preset)}
                    className="px-2.5 py-1.5 text-xs leading-none cursor-pointer disabled:cursor-not-allowed"
                  >
                    {getPresetLabel(preset)}
                  </button>
                  {!preset.isBuiltin && (
                    <button
                      type="button"
                      disabled={disabled}
                      title={messages.config.deletePreset}
                      onClick={() => void onDeletePreset(preset.id)}
                      className="pr-2 pl-0.5 text-[var(--text-muted)] transition-colors hover:text-[var(--danger)] cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 2. Format & Quality */}
        <div className="space-y-4 p-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {messages.config.formatQualityTitle}
          </h3>

          <div>
            <div className="mb-1.5 text-xs font-medium text-[var(--text-primary)]">
              {messages.config.outputFormat}
            </div>
            <SegmentedControl
              size="sm"
              disabled={disabled}
              options={formatOptions}
              value={config.targetFormat}
              onChange={(targetFormat) => onChangeConfig({ targetFormat })}
            />
          </div>

          <SettingRow
            label={messages.config.lossless}
            description={messages.config.losslessHint}
            disabled={disabled}
            control={
              <ToggleSwitch
                size="sm"
                checked={config.lossless}
                disabled={disabled}
                onChange={(lossless) =>
                  onChangeConfig({
                    lossless,
                    ...(lossless ? { targetSizeEnabled: false } : {}),
                  })
                }
                label={messages.config.lossless}
              />
            }
          />

          {/* Quality slider */}
          <div className={qualityDisabled ? "opacity-50" : ""}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-primary)]">
                {messages.config.quality}
              </span>
              <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                {config.quality}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={100}
              value={config.quality}
              disabled={qualityDisabled}
              onChange={(e) =>
                onChangeConfig({ quality: Number(e.target.value) })
              }
              className="studio-slider"
            />
            {config.targetSizeEnabled && !config.lossless && (
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {messages.config.qualityDisabledByTarget}
              </p>
            )}
          </div>

          {showPngLossy && (
            <SettingRow
              label={messages.config.pngLossy}
              description={messages.config.pngLossyHint}
              disabled={disabled}
              control={
                <ToggleSwitch
                  size="sm"
                  checked={config.pngLossy}
                  disabled={disabled}
                  onChange={(pngLossy) => onChangeConfig({ pngLossy })}
                  label={messages.config.pngLossy}
                />
              }
            />
          )}

          {/* Target File Size Cap */}
          <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3">
            <SettingRow
              label={messages.config.targetSize}
              description={messages.config.targetSizeHint}
              disabled={disabled || config.lossless}
              control={
                <ToggleSwitch
                  size="sm"
                  checked={config.targetSizeEnabled}
                  disabled={disabled || config.lossless}
                  onChange={(targetSizeEnabled) =>
                    onChangeConfig({ targetSizeEnabled })
                  }
                  label={messages.config.targetSize}
                />
              }
            />

            {config.targetSizeEnabled && !config.lossless && (
              <div className="space-y-2 pt-0.5">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type="number"
                      min={10}
                      max={51200}
                      step={10}
                      disabled={disabled}
                      value={config.targetSizeKb}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value) || 0);
                        onChangeConfig({ targetSizeKb: val });
                      }}
                      className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] pr-10 pl-2.5 font-mono-num text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono-num text-[11px] text-[var(--text-muted)]">
                      {messages.config.targetSizeUnit}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {TARGET_SIZE_CHIPS.map((kb) => {
                    const active = config.targetSizeKb === kb;
                    const label = kb >= 1024 ? "1 MB" : `${kb} KB`;
                    return (
                      <button
                        key={kb}
                        type="button"
                        disabled={disabled}
                        onClick={() => onChangeConfig({ targetSizeKb: kb })}
                        className={`rounded-md border py-1 font-mono-num text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 3. Resize (Collapsible) */}
        <div className="p-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setResizeOpen((v) => !v)}
              className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {resizeOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>{messages.config.resizeTitle}</span>
              {config.resizeEnabled && (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
              )}
            </button>

            <ToggleSwitch
              size="sm"
              checked={config.resizeEnabled}
              disabled={disabled}
              onChange={(resizeEnabled) => {
                onChangeConfig({ resizeEnabled });
                if (resizeEnabled) setResizeOpen(true);
              }}
              label={messages.config.enableResize}
            />
          </div>

          {resizeOpen && (
            <div
              className={`mt-3 space-y-3 ${
                !config.resizeEnabled ? "opacity-45 pointer-events-none" : ""
              }`}
            >
              <SegmentedControl
                size="sm"
                disabled={disabled || !config.resizeEnabled}
                options={resizeModeOptions}
                value={config.resizeMode}
                onChange={(resizeMode) => onChangeConfig({ resizeMode })}
              />

              {config.resizeMode === "maxDimensions" ? (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {messages.config.maxWidth}
                      </span>
                      <div className="relative mt-1">
                        <input
                          type="number"
                          min={0}
                          max={20000}
                          disabled={disabled}
                          value={config.maxWidth}
                          onChange={(e) =>
                            onChangeConfig({
                              maxWidth: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-app)] pr-7 pl-2.5 font-mono-num text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-[var(--text-muted)]">
                          px
                        </span>
                      </div>
                    </label>

                    <label className="block">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {messages.config.maxHeight}
                      </span>
                      <div className="relative mt-1">
                        <input
                          type="number"
                          min={0}
                          max={20000}
                          disabled={disabled}
                          value={config.maxHeight}
                          onChange={(e) =>
                            onChangeConfig({
                              maxHeight: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-app)] pr-7 pl-2.5 font-mono-num text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-[var(--text-muted)]">
                          px
                        </span>
                      </div>
                    </label>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {messages.config.dimensionAutoHint}
                  </p>
                </div>
              ) : (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs text-[var(--text-secondary)]">
                      {messages.config.scalePercent}
                    </span>
                    <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                      {config.scalePercent}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={200}
                    step={5}
                    disabled={disabled}
                    value={config.scalePercent}
                    onChange={(e) =>
                      onChangeConfig({ scalePercent: Number(e.target.value) })
                    }
                    className="studio-slider"
                  />
                </div>
              )}

              <SettingRow
                label={messages.config.allowUpscale}
                description={messages.config.allowUpscaleHint}
                disabled={disabled}
                control={
                  <ToggleSwitch
                    size="sm"
                    checked={config.allowUpscale}
                    disabled={disabled}
                    onChange={(allowUpscale) => onChangeConfig({ allowUpscale })}
                    label={messages.config.allowUpscale}
                  />
                }
              />
            </div>
          )}
        </div>

        {/* 4. Metadata (Collapsible) */}
        <div className="p-4">
          <button
            type="button"
            onClick={() => setMetadataOpen((v) => !v)}
            className="flex w-full items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              {metadataOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>{messages.config.metadataTitle}</span>
            </span>
            <span className="font-mono-num text-[10px] font-normal normal-case text-[var(--text-muted)]">
              EXIF {config.keepExif ? messages.common.on : messages.common.off} · ICC{" "}
              {config.keepIcc ? messages.common.on : messages.common.off}
            </span>
          </button>

          {metadataOpen && (
            <div className="mt-3 space-y-3">
              <SettingRow
                label={messages.config.keepExif}
                description={messages.config.keepExifNote}
                disabled={disabled}
                control={
                  <ToggleSwitch
                    size="sm"
                    checked={config.keepExif}
                    disabled={disabled}
                    onChange={(keepExif) => onChangeConfig({ keepExif })}
                    label={messages.config.keepExif}
                  />
                }
              />
              <SettingRow
                label={messages.config.keepIcc}
                description={messages.config.keepIccHint}
                disabled={disabled}
                control={
                  <ToggleSwitch
                    size="sm"
                    checked={config.keepIcc}
                    disabled={disabled}
                    onChange={(keepIcc) => onChangeConfig({ keepIcc })}
                    label={messages.config.keepIcc}
                  />
                }
              />
            </div>
          )}
        </div>

        {/* 5. Output & Safety */}
        <div className="space-y-3.5 p-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {messages.config.outputSafetyTitle}
          </h3>

          <SegmentedControl
            size="sm"
            disabled={disabled}
            options={outputModeOptions}
            value={config.outputMode}
            onChange={(outputMode) => onChangeConfig({ outputMode })}
          />

          {config.outputMode === "directory" && (
            <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3">
              <div className="flex items-center gap-1.5">
                <div
                  title={config.outputDir || messages.config.outputDirPlaceholder}
                  className="flex h-8 min-w-0 flex-1 items-center truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)]"
                >
                  <span className="truncate">
                    {config.outputDir || messages.config.outputDirPlaceholder}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void onPickOutputDir()}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {messages.config.chooseOutputDir}
                </button>
              </div>

              <SettingRow
                label={messages.config.preserveFolderStructure}
                disabled={disabled}
                control={
                  <ToggleSwitch
                    size="sm"
                    checked={config.preserveFolderStructure}
                    disabled={disabled}
                    onChange={(preserveFolderStructure) =>
                      onChangeConfig({ preserveFolderStructure })
                    }
                    label={messages.config.preserveFolderStructure}
                  />
                }
              />
            </div>
          )}

          {config.outputMode === "suffix" && (
            <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                {messages.config.suffixLabel}
              </label>
              <input
                type="text"
                disabled={disabled}
                value={config.suffix}
                onChange={(e) => onChangeConfig({ suffix: e.target.value })}
                placeholder="_min"
                className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 font-mono-num text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
              <p className="font-mono-num text-[11px] text-[var(--text-muted)]">
                {fmt(messages.config.suffixExample, {
                  example: getSuffixPreview(config.suffix, config.targetFormat),
                })}
              </p>
            </div>
          )}

          {config.outputMode === "overwrite" && (
            <div className="space-y-3 rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-3">
              <div className="flex items-start gap-2 text-xs text-[var(--danger)]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="leading-snug font-medium">
                  {messages.config.overwriteWarning}
                </span>
              </div>

              <SettingRow
                label={messages.config.moveToTrashOnOverwrite}
                description={messages.config.moveToTrashHint}
                disabled={disabled}
                control={
                  <ToggleSwitch
                    size="sm"
                    checked={config.moveToTrashOnOverwrite}
                    disabled={disabled}
                    onChange={(moveToTrashOnOverwrite) =>
                      onChangeConfig({ moveToTrashOnOverwrite })
                    }
                    label={messages.config.moveToTrashOnOverwrite}
                  />
                }
              />
            </div>
          )}

          <SettingRow
            label={messages.config.keepOriginalIfLarger}
            description={messages.config.keepOriginalIfLargerHint}
            disabled={disabled}
            control={
              <ToggleSwitch
                size="sm"
                checked={config.keepOriginalIfLarger}
                disabled={disabled}
                onChange={(keepOriginalIfLarger) =>
                  onChangeConfig({ keepOriginalIfLarger })
                }
                label={messages.config.keepOriginalIfLarger}
              />
            }
          />
        </div>
      </div>
    </aside>
  );
}
