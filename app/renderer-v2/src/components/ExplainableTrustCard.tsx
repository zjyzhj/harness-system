import React, { useMemo } from "react";
import { ShieldAlert, ShieldCheck, Globe, FileCode2, Check, X, AlertOctagon } from "lucide-react";
import { useAppStore, type ConsentPrompt } from "../store/appStore";
import { analyzeBlastRadius } from "../lib/blastRadius";

interface ExplainableTrustCardProps {
  consent: ConsentPrompt;
  onAllowOnce: () => void;
  onAllowAlways?: () => void;
  allowAlwaysLabel?: string;
  onDeny: () => void;
}

const RISK_STYLES = {
  low: {
    border: "border-emerald-500/35",
    bg: "bg-emerald-500/8",
    badge: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  medium: {
    border: "border-amber-500/40",
    bg: "bg-amber-500/10",
    badge: "bg-amber-500/18 text-amber-700 dark:text-amber-300",
  },
  high: {
    border: "border-orange-500/45",
    bg: "bg-orange-500/10",
    badge: "bg-orange-500/18 text-orange-700 dark:text-orange-300",
  },
  critical: {
    border: "border-rose-500/55",
    bg: "bg-rose-500/12",
    badge: "bg-rose-500/20 text-rose-700 dark:text-rose-300",
  },
};

export function ExplainableTrustCard({
  consent,
  onAllowOnce,
  onAllowAlways,
  allowAlwaysLabel = "始终允许",
  onDeny,
}: ExplainableTrustCardProps) {
  const bots = useAppStore((s) => s.bots);
  const resolvedBotName = useMemo(() => {
    if (consent.botName?.trim()) return consent.botName.trim();
    return bots.find((b) => b.id === consent.botId)?.name || "";
  }, [consent.botName, consent.botId, bots]);
  const report = useMemo(
    () => analyzeBlastRadius(consent.cap, consent.description, consent.reasons),
    [consent.cap, consent.description, consent.reasons],
  );
  const style = RISK_STYLES[report.risk];

  return (
    <div className={`anim-enter rounded-2xl border p-3.5 shadow-xs ${style.border} ${style.bg}`}>
      {/* 风险等级头 + 实际发起成员 + 能力名 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {report.risk === "critical" ? (
            <AlertOctagon className="h-4 w-4 text-rose-500" />
          ) : (
            <ShieldAlert className="h-4 w-4 text-amber-500" />
          )}
          <span className="text-xs font-semibold text-[var(--fg-primary)]">
            权限审批{resolvedBotName ? ` · @${resolvedBotName}` : ""} · {consent.capLabel || consent.cap}
          </span>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${style.badge}`}>
          {report.riskLabel}
        </span>
      </div>

      {/* 通俗人话解释 */}
      <p className="mt-1.5 text-[11.5px] text-[var(--fg-secondary)]">{report.plainSummary}</p>

      {/* 原始指令/操作预览 */}
      <div className="mt-2 max-h-28 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--fg-primary)]">
        {consent.description}
      </div>

      {/* 爆炸半径：受影响路径 & 外部域名 */}
      {(report.affectedPaths.length > 0 || report.externalDomains.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-[10.5px]">
          {report.affectedPaths.map((p) => (
            <span
              key={p}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[var(--fg-secondary)] ring-1 ring-[var(--border-subtle)]"
            >
              <FileCode2 className="h-3 w-3 text-[var(--accent)]" />
              <span className="max-w-[200px] truncate">{p}</span>
            </span>
          ))}
          {report.externalDomains.map((d) => (
            <span
              key={d}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[var(--fg-secondary)] ring-1 ring-[var(--border-subtle)]"
            >
              <Globe className="h-3 w-3 text-violet-500" />
              {d}
            </span>
          ))}
        </div>
      )}

      {/* 底部：APFS 可逆性承诺 + 操作按钮 */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
        <span
          className={`inline-flex items-center gap-1.5 text-[10.5px] font-medium ${
            report.reversibleBySnapshot
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>{report.reversibilityNote}</span>
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onDeny}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:bg-rose-500/10 hover:text-rose-500"
          >
            <X className="h-3.5 w-3.5" />
            拒绝
          </button>
          {onAllowAlways && !consent.onceOnly && (Boolean(consent.rememberPath) || !consent.requiresStrongConsent) && (
            <button
              type="button"
              onClick={onAllowAlways}
              className="cursor-pointer rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              {allowAlwaysLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onAllowOnce}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" />
            允许本次
          </button>
        </div>
      </div>
    </div>
  );
}
