import React from "react";
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from "lucide-react";
import { useAppStore } from "../store/appStore";

const TONE_META = {
  info: { Icon: Info, cls: "text-blue-500" },
  success: { Icon: CheckCircle2, cls: "text-emerald-500" },
  warn: { Icon: AlertTriangle, cls: "text-amber-500" },
  error: { Icon: XCircle, cls: "text-rose-500" },
};

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2"
    >
      {toasts.map((t) => {
        const { Icon, cls } = TONE_META[t.tone];
        return (
          <div
            key={t.id}
            className="craft-float anim-enter pointer-events-auto flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs"
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cls}`} />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[var(--fg-primary)]">{t.title}</div>
              {t.detail && <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--fg-muted)]">{t.detail}</div>}
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action?.onClick();
                    dismissToast(t.id);
                  }}
                  className="mt-1.5 inline-flex cursor-pointer items-center rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition-colors"
                >
                  {t.action.label}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="关闭提示"
              className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
