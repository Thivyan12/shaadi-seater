import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  Info,
  Loader2,
  X,
} from "lucide-react";
import type { PlanStatus } from "../types";

export const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-[#17243b] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#24375a] disabled:cursor-not-allowed disabled:opacity-50";

export const btnSecondary =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

export const btnDanger =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50";

export const cardClass =
  "rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm";

export const inputClass =
  "mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-[#b99a59] focus:ring-2 focus:ring-[#b99a59]/20 disabled:bg-slate-50 disabled:text-slate-400";

export const labelClass = "block text-xs font-semibold uppercase tracking-wider text-slate-500";

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

const ToastContext = createContext<
  (message: string, kind?: ToastKind) => void
>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: ToastKind = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismiss = (id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${
              t.kind === "error"
                ? "border-red-200 bg-red-50 text-red-800"
                : t.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-[#d8c69d] bg-[#fbf8f0] text-[#17243b]"
            }`}
          >
            {t.kind === "error" ? (
              <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-600" />
            ) : t.kind === "success" ? (
              <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" />
            ) : (
              <Info size={18} className="mt-0.5 shrink-0 text-[#b99a59]" />
            )}
            <span className="flex-1 leading-snug">{t.message}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 opacity-60 hover:opacity-100"
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function StatusBadge({ status }: { status: PlanStatus | string }) {
  const styles: Record<string, string> = {
    DRAFT: "border-slate-200 bg-slate-100 text-slate-700",
    GENERATED: "border-[#d8c69d] bg-[#fbf8f0] text-[#8b713b]",
    APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-700",
    ARCHIVED: "border-slate-200 bg-slate-50 text-slate-400",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${
        styles[status] ?? styles.DRAFT
      }`}
    >
      {status}
    </span>
  );
}

export function LoadingState({
  message = "Loading workspace...",
}: {
  message?: string;
}) {
  return (
    <div className={`${cardClass} flex flex-col items-center justify-center py-16 text-center`}>
      <Loader2 size={28} className="mb-3 animate-spin text-[#b99a59]" />
      <p className="text-sm font-medium text-slate-600">{message}</p>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#d9cba9] bg-[#fbf9f4] px-6 py-12 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#f3ebd8] text-[#9b8047]">
        {icon}
      </div>
      <h3 className="font-serif text-lg font-bold text-[#17243b]">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-slate-500">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function AlertBanner({
  kind = "error",
  message,
  onRetry,
}: {
  kind?: "error" | "warning" | "info";
  message: string;
  onRetry?: () => void;
}) {
  const palette =
    kind === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : kind === "warning"
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : "border-[#d8c69d] bg-[#fbf8f0] text-[#17243b]";

  return (
    <div
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${palette}`}
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle size={17} className="mt-0.5 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 font-semibold underline hover:no-underline"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function StatCard({
  label,
  value,
  subtext,
  icon,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon: ReactNode;
}) {
  return (
    <div className={cardClass}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          {label}
        </span>
        <div className="rounded-xl bg-[#f7f3e9] p-2 text-[#a4874d]">{icon}</div>
      </div>
      <p className="mt-3 text-2xl font-bold text-[#17243b]">{value}</p>
      {subtext && <p className="mt-1 text-xs text-slate-400">{subtext}</p>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = true,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#17243b]/40 p-4 backdrop-blur-xs"
    >
      <div className={`${cardClass} w-full max-w-md shadow-xl`}>
        <h3 className="font-serif text-lg font-bold text-[#17243b]">{title}</h3>
        <div className="mt-2 text-sm text-slate-600">{description}</div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            className={btnSecondary}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            className={destructive ? btnDanger : btnPrimary}
            onClick={onConfirm}
          >
            {busy ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
