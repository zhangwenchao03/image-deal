import { useEffect } from "react";
import { AlertTriangle, ShieldAlert, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";

interface OverwriteConfirmModalProps {
  fileCount: number;
  moveToTrash: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function OverwriteConfirmModal({
  fileCount,
  moveToTrash,
  onCancel,
  onConfirm,
}: OverwriteConfirmModalProps) {
  const { messages, fmt } = useI18n();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: "var(--shadow-modal)" }}
        className="w-full max-w-[430px] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)]">
            {moveToTrash ? (
              <AlertTriangle className="h-5 w-5" />
            ) : (
              <ShieldAlert className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {messages.overwriteModal.title}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
              {fmt(messages.overwriteModal.description, { count: fileCount })}
            </p>
          </div>
        </div>

        <div
          className={`mt-4 flex items-start gap-2 rounded-xl border p-3 text-xs leading-relaxed ${
            moveToTrash
              ? "border-[var(--warning)]/35 bg-[var(--warning-soft)] text-[var(--warning)]"
              : "border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)] font-medium"
          }`}
        >
          <Trash2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {moveToTrash
              ? messages.overwriteModal.trashEnabledNote
              : messages.overwriteModal.trashDisabledWarning}
          </span>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-8 items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            {messages.overwriteModal.cancel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex h-8 items-center rounded-lg bg-[var(--danger)] px-3.5 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
          >
            {messages.overwriteModal.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}
