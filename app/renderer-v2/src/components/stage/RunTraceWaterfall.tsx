import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  FileDiff,
  Loader2,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import {
  buildSessionTimeline,
  type RawInspectorEvent,
  type TimelineSpan,
  type TimelineSpanCategory,
} from "../../lib/timelineBuilder";

function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${s}s`;
}

export function RunTraceWaterfall({
  events,
  onOpenDiff,
  onOpenFileInCanvas,
  onJumpMessage,
}: {
  events: RawInspectorEvent[];
  onOpenDiff: () => void;
  onOpenFileInCanvas: (filePath: string) => void;
  onJumpMessage: (msgIdx: number) => void;
}) {
  const messages = useAppStore((s) => s.messages);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const live = useAppStore((s) => (s.activeSessionId ? s.streaming[s.activeSessionId] : undefined));
  const checkpoints = useAppStore((s) => s.checkpoints);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<"all" | "tool" | "thinking" | "error" | "diag">("all");
  const [collapsedTurns, setCollapsedTurns] = useState<Record<string, boolean>>({});

  const timeline = useMemo(
    () => buildSessionTimeline(messages, live, events, checkpoints),
    [messages, live, events, checkpoints],
  );

  useEffect(() => {
    setExpandedId(null);
    setCollapsedTurns({});
  }, [activeSessionId]);

  if (!timeline.turns.length) {
    return (
      <div className="mt-14 flex flex-col items-center px-6 text-center text-xs text-[var(--fg-muted)]">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--bg-elevated)] text-[var(--fg-muted)]">
          <Activity className="h-5 w-5" />
        </div>
        <p className="mt-3 font-medium text-[var(--fg-primary)]">暂无执行轨迹</p>
        <p className="mt-1 max-w-xs leading-relaxed">
          发送一轮对话或工具任务后，这里会按轮次呈现思考、工具执行、子智能体委派与耗时的分段瀑布流。
        </p>
      </div>
    );
  }

  const catStyle = (cat: TimelineSpanCategory, status: TimelineSpan["status"]) => {
    if (status === "error" || cat === "error") {
      return { bar: "bg-rose-500", badge: "bg-rose-500/12 text-rose-500", label: "失败" };
    }
    if (cat === "thinking") {
      return { bar: "bg-sky-500", badge: "bg-sky-500/12 text-sky-600 dark:text-sky-400", label: "思考" };
    }
    if (cat === "delegate") {
      return { bar: "bg-violet-500", badge: "bg-violet-500/12 text-violet-600 dark:text-violet-400", label: "委派" };
    }
    if (cat === "wait") {
      return { bar: "bg-amber-500", badge: "bg-amber-500/12 text-amber-600 dark:text-amber-400", label: "等待" };
    }
    if (cat === "tool") {
      return { bar: "bg-emerald-500", badge: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400", label: "工具" };
    }
    if (cat === "diag") {
      return { bar: "bg-slate-400", badge: "bg-[var(--bg-elevated)] text-[var(--fg-muted)]", label: "诊断" };
    }
    return { bar: "bg-indigo-500", badge: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400", label: "回答" };
  };

  const matchFilter = (sp: TimelineSpan) => {
    if (filterCat === "all") return true;
    if (filterCat === "tool") return !!sp.tool || sp.category === "tool" || sp.category === "delegate";
    if (filterCat === "thinking") return sp.category === "thinking";
    if (filterCat === "error") return sp.status === "error" || sp.category === "error";
    if (filterCat === "diag") return sp.category === "diag" || sp.category === "wait";
    return true;
  };

  const orderedTurns = [...timeline.turns].reverse();

  return (
    <div className="space-y-3">
      {/* 顶部诊断 KPI 摘要条 */}
      <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 p-2.5 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
        <div>
          <div className="font-mono text-xs font-semibold text-[var(--fg-primary)] tabular-nums">{timeline.turns.length}</div>
          <div className="text-[10px] text-[var(--fg-muted)]">对话轮次</div>
        </div>
        <div>
          <div className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{timeline.totalTools}</div>
          <div className="text-[10px] text-[var(--fg-muted)]">工具调用</div>
        </div>
        <div>
          <div className={`font-mono text-xs font-semibold tabular-nums ${timeline.totalErrors > 0 ? "text-rose-500" : "text-[var(--fg-primary)]"}`}>
            {timeline.totalErrors}
          </div>
          <div className="text-[10px] text-[var(--fg-muted)]">异常步骤</div>
        </div>
        <div>
          <div className="font-mono text-xs font-semibold text-[var(--fg-primary)] tabular-nums">{fmtDuration(timeline.totalDurationMs)}</div>
          <div className="text-[10px] text-[var(--fg-muted)]">
            {timeline.totalTokens > 0 ? `${Math.round(timeline.totalTokens / 100) / 10}k tok` : "累计耗时"}
          </div>
        </div>
      </div>

      {/* 过滤条 + 图例 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-0.5 text-[10.5px] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          {([
            ["all", `全部 (${timeline.totalSpans})`],
            ["tool", `工具 (${timeline.totalTools})`],
            ["thinking", "思考"],
            ["error", `失败${timeline.totalErrors > 0 ? ` (${timeline.totalErrors})` : ""}`],
            ["diag", "诊断"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterCat(id)}
              className={`cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                filterCat === id
                  ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {timeline.liveRunningCount > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
            实时追踪中
          </span>
        )}
      </div>

      {/* 按对话轮次分组的独立时间轴瀑布流 */}
      {orderedTurns.map((turn) => {
        const visibleSpans = turn.spans.filter(matchFilter);
        if (visibleSpans.length === 0) return null;
        const isCollapsed = !!collapsedTurns[turn.id];
        return (
          <div key={turn.id} className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_4px_16px_-6px_rgba(0,0,0,0.3)]">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/85 px-3 py-2">
              <button
                type="button"
                onClick={() => setCollapsedTurns((prev) => ({ ...prev, [turn.id]: !prev[turn.id] }))}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                )}
                <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--fg-secondary)]">
                  #{turn.turnIndex}
                </span>
                <span className="min-w-0 truncate text-xs font-medium text-[var(--fg-primary)]" title={turn.prompt}>
                  {turn.prompt}
                </span>
                {turn.isLive && (
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                )}
              </button>
              <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                {turn.model && (
                  <span className="hidden max-w-24 truncate rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[9.5px] sm:inline" title={turn.model}>
                    {turn.model}
                  </span>
                )}
                <span className="inline-flex items-center gap-0.5">
                  <Clock className="h-2.5 w-2.5" />
                  {fmtDuration(turn.totalDurationMs)}
                </span>
                {turn.msgIdx !== undefined && (
                  <button
                    type="button"
                    onClick={() => onJumpMessage(turn.msgIdx!)}
                    title="定位到对话中的这一轮"
                    className="cursor-pointer rounded px-1 py-0.5 text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    定位
                  </button>
                )}
              </div>
            </div>

            {!isCollapsed && (
              <div className="divide-y divide-[var(--border-subtle)]/70">
                {visibleSpans.map((sp) => {
                  const st = catStyle(sp.category, sp.status);
                  const open = expandedId === sp.id;
                  const hasDetail = !!(sp.argsText || sp.resultText || sp.detail || sp.filePath);
                  return (
                    <div key={sp.id} className="text-xs">
                      <button
                        type="button"
                        onClick={() => hasDetail && setExpandedId(open ? null : sp.id)}
                        className={`w-full px-3 py-2 text-left transition-colors ${hasDetail ? "cursor-pointer hover:bg-[var(--bg-surface)]" : "cursor-default"}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span className={`shrink-0 rounded px-1.5 py-0.25 text-[9.5px] font-medium ${st.badge}`}>
                              {st.label}
                            </span>
                            {sp.status === "running" && (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent)]" />
                            )}
                            {sp.status === "error" && (
                              <AlertCircle className="h-3 w-3 shrink-0 text-rose-500" />
                            )}
                            <span className="truncate font-mono text-[11.5px] font-medium text-[var(--fg-primary)]" title={sp.title}>
                              {sp.title}
                            </span>
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                            +{fmtDuration(sp.startMs)} · {fmtDuration(sp.durationMs)}
                          </span>
                        </div>
                        {sp.subtitle && (
                          <div className="mt-0.5 truncate pl-0.5 text-[10.5px] text-[var(--fg-muted)]" title={sp.subtitle}>
                            {sp.subtitle}
                          </div>
                        )}
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                          <div
                            className={`h-full rounded-full ${st.bar} ${sp.status === "running" ? "animate-pulse" : ""}`}
                            style={{ marginLeft: `${sp.offsetPct}%`, width: `${sp.widthPct}%` }}
                          />
                        </div>
                      </button>

                      {open && hasDetail && (
                        <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[11px]">
                          {(sp.hasCheckpoint || sp.filePath) && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {sp.filePath && (
                                <button
                                  type="button"
                                  onClick={() => onOpenFileInCanvas(sp.filePath!)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
                                >
                                  <Code2 className="h-3 w-3" /> 在画布打开文件
                                </button>
                              )}
                              {sp.hasCheckpoint && (
                                <button
                                  type="button"
                                  onClick={onOpenDiff}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                                >
                                  <FileDiff className="h-3 w-3" /> 查看 Diff 改动
                                </button>
                              )}
                            </div>
                          )}
                          {sp.argsText && (
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">入参 Args</div>
                              <pre className="max-h-32 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                                {sp.argsText}
                              </pre>
                            </div>
                          )}
                          {(sp.resultText || sp.detail) && (
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">输出 / 详情</div>
                              <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                                {sp.resultText || sp.detail}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
