import React, { useMemo, useState } from "react";
import { X, Scissors, Sparkles, Trash2, Loader2, Layers } from "lucide-react";
import { useAppStore } from "../store/appStore";
import { analyzeContextXRay } from "../lib/contextXRay";
import { playSound } from "../lib/soundscape";

interface ContextXRayModalProps {
  open: boolean;
  onClose: () => void;
  onCompact: () => Promise<void>;
}

const CAT_LABEL: Record<string, string> = {
  tools: "工具输出",
  assistant: "助手回复",
  user: "用户消息",
  media: "视觉/附件",
  thinking: "深度思考",
};

export function ContextXRayModal({ open, onClose, onCompact }: ContextXRayModalProps) {
  const messages = useAppStore((s) => s.messages);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const contextStats = useAppStore((s) => s.contextStats);
  const deleteMessage = useAppStore((s) => s.deleteMessage);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const [compacting, setCompacting] = useState(false);
  const [pruningId, setPruningId] = useState<number | null>(null);

  const report = useMemo(
    () =>
      analyzeContextXRay(messages, {
        summaryTokens: contextStats?.summaryTokens,
        budgetTokens: contextStats?.budgetTokens,
        liveTokens: contextStats?.liveTokens,
      }),
    [messages, contextStats],
  );

  if (!open) return null;

  const pct = Math.round(report.ratio * 100);
  const ringR = 26;
  const ringC = 2 * Math.PI * ringR;
  const ringDash = ringC * (1 - Math.min(1, report.ratio));
  const ringColor = pct >= 80 ? "#f43f5e" : pct >= 55 ? "#f59e0b" : "var(--accent)";

  const handlePrune = async (msgId?: number) => {
    if (!activeSessionId || msgId == null || pruningId !== null) return;
    setPruningId(msgId);
    try {
      const ok = await deleteMessage(activeSessionId, msgId);
      if (ok) {
        playSound("tick", soundEnabled);
        pushToast({ tone: "success", title: "已精准剪裁重型消息", detail: "释放了模型上下文窗口" });
      }
    } finally {
      setPruningId(null);
    }
  };

  const handleCompact = async () => {
    if (compacting) return;
    setCompacting(true);
    try {
      await onCompact();
      playSound("chime", soundEnabled);
    } finally {
      setCompacting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="craft-float anim-enter w-full max-w-lg overflow-hidden rounded-3xl"
      >
        {/* 顶部 X 光标题 */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Scissors className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--fg-primary)]">上下文 X 光手术刀</h2>
              <p className="text-[11px] text-[var(--fg-muted)]">透视窗口构成，精准剪裁冗余输出以降低延迟与费用</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭上下文透视"
            className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* 环形容量仪 + 构成条 */}
          <div className="flex items-center gap-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
            <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
              <svg width="64" height="64" viewBox="0 0 64 64" className="-rotate-90">
                <circle cx="32" cy="32" r={ringR} fill="none" stroke="var(--border-strong)" strokeWidth="5.5" />
                <circle
                  cx="32"
                  cy="32"
                  r={ringR}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringDash}
                  className="transition-all duration-300"
                />
              </svg>
              <span className="absolute font-mono text-xs font-semibold tabular-nums text-[var(--fg-primary)]">
                {pct}%
              </span>
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-sm font-semibold tabular-nums text-[var(--fg-primary)]">
                  {(report.totalTokens / 1000).toFixed(1)}k
                  <span className="text-xs font-normal text-[var(--fg-muted)]">
                    {" "}
                    / {(report.budgetTokens / 1000).toFixed(0)}k Token
                  </span>
                </span>
                <span className="text-[11px] text-[var(--fg-muted)]">{messages.length} 条消息</span>
              </div>

              {/* 堆叠 X 光条 */}
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                {report.segments.map((seg) => (
                  <div
                    key={seg.key}
                    style={{ width: `${Math.max(2, seg.pct)}%`, backgroundColor: seg.color }}
                    title={`${seg.label}：约 ${(seg.tokens / 1000).toFixed(1)}k Token（${seg.pct}%）`}
                  />
                ))}
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--fg-secondary)]">
                {report.segments.map((seg) => (
                  <span key={seg.key} className="inline-flex items-center gap-1.5 tabular-nums">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: seg.color }} />
                    <span>{seg.label}</span>
                    <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">{seg.pct}%</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* 最占窗口的重型消息清单 */}
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--fg-secondary)]">
                <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
                占用最高的消息（可单条精准剪裁）
              </span>
              {report.prunableToolTokens > 0 && (
                <span className="font-mono text-[10.5px] text-amber-600 dark:text-amber-400">
                  工具返回占 {(report.prunableToolTokens / 1000).toFixed(1)}k
                </span>
              )}
            </div>

            {report.heaviest.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--fg-muted)]">
                当前会话非常轻盈，暂无高占用消息
              </div>
            ) : (
              <div className="max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
                {report.heaviest.map((it, idx) => (
                  <div
                    key={`${it.id ?? idx}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fg-secondary)]">
                          {CAT_LABEL[it.category] || it.category}
                        </span>
                        <span className="font-mono text-[10.5px] font-semibold text-[var(--fg-primary)]">
                          ~{it.tokens >= 1000 ? `${(it.tokens / 1000).toFixed(1)}k` : it.tokens} tok
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-[var(--fg-muted)]">{it.preview}</p>
                    </div>
                    {it.id != null && (
                      <button
                        type="button"
                        disabled={pruningId === it.id}
                        onClick={() => void handlePrune(it.id)}
                        title="剪裁此条消息以释放窗口"
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/8 px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-500/15 disabled:opacity-45 dark:text-rose-400"
                      >
                        {pruningId === it.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                        剪裁
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-5 py-3.5">
          <span className="text-[11px] text-[var(--fg-muted)]">无损压缩会将早期对话凝练为结构化摘要</span>
          <button
            type="button"
            disabled={compacting || !activeSessionId}
            onClick={() => void handleCompact()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white shadow-xs transition-opacity hover:opacity-90 disabled:opacity-45"
          >
            {compacting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            一键无损压缩上下文
          </button>
        </div>
      </div>
    </div>
  );
}
