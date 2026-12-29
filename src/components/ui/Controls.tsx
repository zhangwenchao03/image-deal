import type { ReactNode } from "react";

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  size?: "sm" | "md";
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  size = "md",
}: ToggleSwitchProps) {
  const isSm = size === "sm";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
        isSm ? "h-[18px] w-[32px]" : "h-[20px] w-[36px]"
      } ${
        disabled
          ? "cursor-not-allowed opacity-45"
          : "cursor-pointer"
      } ${
        checked
          ? "border-transparent bg-[var(--accent)]"
          : "border-[var(--border-strong)] bg-[var(--bg-subtle)]"
      }`}
    >
      <span
        className={`pointer-events-none inline-block rounded-full bg-white shadow-xs transition-transform duration-150 ${
          isSm ? "h-[14px] w-[14px]" : "h-[16px] w-[16px]"
        } ${
          checked
            ? isSm
              ? "translate-x-[15px]"
              : "translate-x-[17px]"
            : "translate-x-[1px]"
        }`}
      />
    </button>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  danger?: boolean;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  size?: "sm" | "md";
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  disabled = false,
  size = "md",
}: SegmentedControlProps<T>) {
  return (
    <div
      className={`grid w-full gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5 ${
        disabled ? "opacity-55 pointer-events-none" : ""
      }`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={`truncate rounded-md font-medium transition-all duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
              size === "sm" ? "px-1.5 py-1 text-[11px]" : "px-2 py-1.5 text-xs"
            } ${
              active
                ? opt.danger
                  ? "bg-[var(--bg-surface)] text-[var(--danger)] shadow-xs ring-1 ring-[var(--danger)]/25"
                  : "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs ring-1 ring-[var(--border-subtle)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            } cursor-pointer`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface SettingRowProps {
  label: string;
  description?: string;
  control: ReactNode;
  disabled?: boolean;
}

export function SettingRow({ label, description, control, disabled }: SettingRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-3 ${
        disabled ? "opacity-55" : ""
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-[var(--text-primary)] leading-snug">
          {label}
        </div>
        {description && (
          <div className="mt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

interface ToastState {
  id: number;
  tone: "info" | "success" | "warning" | "error";
  message: string;
}

export type { ToastState };

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastState | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const toneClasses = {
    info: "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]",
    success: "border-[var(--success)]/30 bg-[var(--bg-elevated)] text-[var(--text-primary)]",
    warning: "border-[var(--warning)]/40 bg-[var(--bg-elevated)] text-[var(--text-primary)]",
    error: "border-[var(--danger)]/40 bg-[var(--bg-elevated)] text-[var(--danger)]",
  }[toast.tone];

  const dotClasses = {
    info: "bg-[var(--accent)]",
    success: "bg-[var(--success)]",
    warning: "bg-[var(--warning)]",
    error: "bg-[var(--danger)]",
  }[toast.tone];

  return (
    <div className="pointer-events-none fixed bottom-14 left-1/2 z-50 -translate-x-1/2">
      <button
        type="button"
        onClick={onDismiss}
        className={`pointer-events-auto flex items-center gap-2.5 rounded-full border px-4 py-2 text-xs font-medium shadow-lg backdrop-blur-md transition-opacity cursor-pointer ${toneClasses}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClasses}`} />
        <span>{toast.message}</span>
      </button>
    </div>
  );
}
