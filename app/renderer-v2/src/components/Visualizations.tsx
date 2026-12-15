import React, { useEffect, useMemo, useRef, useState } from "react";
import { Minimize2, ZoomIn, ZoomOut, Maximize2, Sparkles, GitBranch } from "lucide-react";
import { computeDagLayout, computeDagChain, type DagIssueInput } from "../lib/dagLayout";
import { getBridge } from "../lib/bridge";

/** 堆叠分段条：直观展示任务看板各状态比例 */
export function BoardDistributionBar({ issues }: { issues: Array<{ status: string }> }) {
  const counts = useMemo(() => {
    const c = { done: 0, in_review: 0, in_progress: 0, blocked: 0, todo: 0 };
    for (const it of issues) {
      if (it.status === "done") c.done++;
      else if (it.status === "in_review") c.in_review++;
      else if (it.status === "in_progress") c.in_progress++;
      else if (it.status === "blocked") c.blocked++;
      else c.todo++;
    }
    return c;
  }, [issues]);

  const total = issues.length;
  const segments = [
    { key: "done", label: "已完成", value: counts.done, color: "bg-emerald-500" },
    { key: "in_review", label: "待审阅", value: counts.in_review, color: "bg-amber-500" },
    { key: "in_progress", label: "执行中", value: counts.in_progress, color: "bg-blue-500" },
    { key: "blocked", label: "阻塞", value: counts.blocked, color: "bg-rose-500" },
    { key: "todo", label: "待办", value: counts.todo, color: "bg-slate-400/70" },
  ];

  return (
    <div className="space-y-2">
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
        {total === 0 ? (
          <div className="h-full w-full bg-[var(--border-subtle)]" />
        ) : (
          segments.map((s) =>
            s.value > 0 ? (
              <div
                key={s.key}
                style={{ width: `${(s.value / total) * 100}%` }}
                title={`${s.label}: ${s.value} (${Math.round((s.value / total) * 100)}%)`}
                className={`h-full transition-all duration-300 ${s.color}`}
              />
            ) : null,
          )
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--fg-muted)]">
        {segments.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5 tabular-nums">
            <span className={`h-2 w-2 rounded-full ${s.color}`} />
            <span>{s.label}</span>
            <span className="font-mono font-medium text-[var(--fg-primary)]">{s.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** 极简 SVG 活跃度脉冲折线图 */
export function ActivitySparkline({ values, color = "var(--accent)" }: { values: number[]; color?: string }) {
  const safe = values.length >= 2 ? values : [0, 1, 0, 2, 1, 3, 2];
  const w = 120;
  const h = 32;
  const max = Math.max(1, ...safe);
  const pts = safe.map((v, i) => {
    const x = (i / (safe.length - 1)) * w;
    const y = h - 3 - (v / max) * (h - 6);
    return [x, y] as const;
  });
  const linePath = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible" aria-hidden="true">
      <path d={areaPath} fill={color} fillOpacity="0.14" />
      <path d={linePath} fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={pts.at(-1)?.[0]} cy={pts.at(-1)?.[1]} r="2.5" fill={color} />
    </svg>
  );
}

/** 总控台：近 7 日 Token（柱状）+ 调用活跃度（折线）双维度图表 */
export interface DailyTelemetryPoint {
  day: string;
  input: number;
  output: number;
  cached: number;
  calls: number;
}

export function DualTelemetryChart({ days }: { days: DailyTelemetryPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const data = days.length ? days : [];
  if (!data.length) return null;

  const W = 420;
  const H = 132;
  const PAD_L = 10;
  const PAD_R = 10;
  const PAD_T = 16;
  const PAD_B = 24;
  const chartW = W - PAD_L - PAD_R;
  const chartH = H - PAD_T - PAD_B;

  const totals = data.map((d) => d.input + d.output);
  const maxTok = Math.max(1000, ...totals);
  const maxCalls = Math.max(1, ...data.map((d) => d.calls));
  const stepX = chartW / data.length;
  const barW = Math.min(28, stepX * 0.48);

  const callPts = data.map((d, i) => {
    const cx = PAD_L + i * stepX + stepX / 2;
    const cy = PAD_T + chartH - (d.calls / maxCalls) * (chartH - 6);
    return [cx, cy] as const;
  });
  const callLine = callPts.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const focused = hoverIdx !== null ? data[hoverIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-[var(--accent)]" /> Token 消耗
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-emerald-500" /> 缓存命中
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 bg-amber-500" /> 调用次数
          </span>
        </div>
        {focused ? (
          <span className="font-mono text-[11px] text-[var(--fg-primary)] tabular-nums">
            {focused.day.slice(5)} · {((focused.input + focused.output) / 1000).toFixed(1)}k tok · 缓存{" "}
            {focused.input > 0 ? Math.round((focused.cached / focused.input) * 100) : 0}% · {focused.calls} 次
          </span>
        ) : (
          <span className="font-mono text-[10.5px]">悬浮柱体查看每日明细</span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full overflow-visible">
        {/* 参考虚线 */}
        {[0, 0.5, 1].map((t) => {
          const y = PAD_T + chartH * (1 - t);
          return (
            <line
              key={t}
              x1={PAD_L}
              y1={y}
              x2={W - PAD_R}
              y2={y}
              stroke="var(--border-subtle)"
              strokeDasharray="3 3"
            />
          );
        })}

        {/* Token 柱 + 缓存叠层 */}
        {data.map((d, i) => {
          const total = d.input + d.output;
          const totalH = Math.max(total > 0 ? 4 : 2, (total / maxTok) * chartH);
          const cachedH = total > 0 ? Math.min(totalH, (d.cached / maxTok) * chartH) : 0;
          const x = PAD_L + i * stepX + (stepX - barW) / 2;
          const y = PAD_T + chartH - totalH;
          const isHover = hoverIdx === i;
          return (
            <g
              key={d.day}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={PAD_L + i * stepX}
                y={PAD_T}
                width={stepX}
                height={chartH + PAD_B}
                fill="transparent"
              />
              <rect
                x={x}
                y={y}
                width={barW}
                height={totalH}
                rx={4}
                fill="var(--accent)"
                fillOpacity={isHover ? 0.95 : total > 0 ? 0.55 : 0.14}
              />
              {cachedH > 1 && (
                <rect
                  x={x}
                  y={PAD_T + chartH - cachedH}
                  width={barW}
                  height={cachedH}
                  rx={3}
                  fill="#10b981"
                  fillOpacity={0.85}
                />
              )}
              <text
                x={x + barW / 2}
                y={H - 6}
                textAnchor="middle"
                fontSize="10"
                fontFamily="SF Mono, monospace"
                fill={isHover ? "var(--fg-primary)" : "var(--fg-muted)"}
              >
                {d.day.slice(5)}
              </text>
            </g>
          );
        })}

        {/* 调用次数折线 */}
        <path d={callLine} fill="none" stroke="#f59e0b" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        {callPts.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={hoverIdx === i ? 3.8 : 2.3}
            fill="#f59e0b"
            stroke="var(--bg-surface)"
            strokeWidth="1.2"
          />
        ))}
      </svg>
    </div>
  );
}

/** 按模型消耗排行与缓存命中率条 */
export function ModelUsageBars({
  rows,
}: {
  rows: Array<{ label: string; input: number; output: number; cached: number; calls: number; estimated?: boolean }>;
}) {
  if (!rows.length) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--fg-muted)]">
        本月暂无模型调用记录，发起一次对话后这里将自动呈现用量与缓存命中率。
      </div>
    );
  }
  const sorted = [...rows]
    .sort((a, b) => (b.input + b.output || b.calls) - (a.input + a.output || a.calls))
    .slice(0, 5);
  const maxTot = Math.max(1, sorted[0]!.input + sorted[0]!.output);
  const maxCalls = Math.max(1, ...sorted.map((r) => r.calls));

  return (
    <div className="space-y-2.5">
      {sorted.map((r) => {
        const tot = r.input + r.output;
        const pct = tot > 0 ? Math.max(4, Math.round((tot / maxTot) * 100)) : Math.max(4, Math.round((r.calls / maxCalls) * 100));
        const cacheRate = r.input > 0 ? Math.round((r.cached / r.input) * 100) : 0;
        return (
          <div key={r.label} className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-[var(--fg-primary)]">{r.label}</span>
              <span className="shrink-0 font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
                {tot > 0
                  ? `${r.estimated ? "~" : ""}${(tot / 1000).toFixed(1)}k tok${r.estimated ? "(估)" : ` · 缓存 ${cacheRate}%`} · ${r.calls} 次`
                  : `${r.calls} 次调用（未回报 Token）`}
              </span>
            </div>
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
              <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-300" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 上下文窗口与 Prompt Cache X-Ray 透视计量条 */
export function ContextMeterBar({
  sessionId,
  ratio,
  liveTokens,
  summaryTokens,
  budgetTokens,
  compact = false,
  onCompact,
}: {
  sessionId?: string | null;
  ratio: number;
  liveTokens?: number;
  summaryTokens?: number;
  budgetTokens?: number;
  compact?: boolean;
  onCompact: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState<{ input: number; output: number; cached: number; cacheKnown: boolean; calls: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    if (sessionId) {
      void getBridge()?.sessions.usage(sessionId).then((u) => setUsage(u)).catch(() => {});
    }
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open, sessionId]);

  const pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const tone = pct >= 80 ? "bg-rose-500" : pct >= 55 ? "bg-amber-500" : "bg-emerald-500";
  const budget = Math.max(1, budgetTokens || 128000);
  const livePct = Math.min(100, Math.round(((liveTokens || 0) / budget) * 100));
  const sumPct = Math.min(100 - livePct, Math.round(((summaryTokens || 0) / budget) * 100));
  const cacheRate = usage && usage.input > 0 ? Math.min(100, Math.round((usage.cached / usage.input) * 100)) : 0;
  const ringCircum = 2 * Math.PI * 16;

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="查看上下文窗口构成、Prompt 缓存命中率与一键压缩"
        className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)]"
      >
        <Minimize2 className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
        {!compact && (
          <span className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
            <span className={`block h-full rounded-full transition-all duration-300 ${tone}`} style={{ width: `${pct}%` }} />
          </span>
        )}
        <span className="font-mono tabular-nums">{pct}%</span>
      </button>

      {open && (
        <div className="craft-float anim-enter absolute right-0 top-9 z-40 w-72 rounded-2xl p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--fg-primary)]">上下文与成本透视 (X-Ray)</span>
            <span className="font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">{pct}% 已占</span>
          </div>

          {/* 分段上下文构成条 */}
          <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
            {sumPct > 0 && <div className="h-full bg-violet-500" style={{ width: `${sumPct}%` }} title="历史摘要" />}
            <div className={`h-full ${tone}`} style={{ width: `${livePct}%` }} title="活跃消息" />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
            <span>活跃 {((liveTokens || 0) / 1000).toFixed(1)}k</span>
            {summaryTokens ? <span>摘要 {(summaryTokens / 1000).toFixed(1)}k</span> : null}
            <span>上限 {(budget / 1000).toFixed(0)}k</span>
          </div>

          {/* Prompt Cache 环形图 + 本会话消耗 */}
          {usage && (
            <div className="mt-3 flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              <svg width="42" height="42" viewBox="0 0 42 42" className="shrink-0 -rotate-90">
                <circle cx="21" cy="21" r="16" fill="none" stroke="var(--bg-elevated)" strokeWidth="4" />
                <circle
                  cx="21"
                  cy="21"
                  r="16"
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="4"
                  strokeDasharray={ringCircum}
                  strokeDashoffset={ringCircum * (1 - cacheRate / 100)}
                  strokeLinecap="round"
                />
              </svg>
              <div className="min-w-0 flex-1 space-y-0.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--fg-muted)]">缓存命中率</span>
                  <span className="font-mono font-semibold text-emerald-500 tabular-nums">
                    {usage.cacheKnown ? `${cacheRate}%` : "N/A"}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
                  <span>入 {(usage.input / 1000).toFixed(1)}k / 出 {(usage.output / 1000).toFixed(1)}k</span>
                  <span>{usage.calls} 次</span>
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onCompact();
            }}
            className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            立即压缩早期上下文（/compact）
          </button>
        </div>
      )}
    </div>
  );
}

/** 实时多智能体并行协作 SVG 拓扑图 */
export function LiveTeamTopology({
  leaderName,
  leaderColor,
  workers,
  onSelectWorker,
}: {
  leaderName: string;
  leaderColor?: string;
  workers: Array<{
    id: string;
    name: string;
    color?: string;
    tools: string[];
    currentTool?: string;
    thinkingPreview?: string;
    text?: string;
    active?: boolean;
  }>;
  onSelectWorker?: (workerId: string) => void;
}) {
  if (!workers.length) return null;
  const ROW_H = 52;
  const H = Math.max(92, workers.length * ROW_H + 20);
  const W = 540;
  const rootX = 20;
  const rootW = 132;
  const rootY = H / 2 - 22;
  const workerX = 248;
  const workerW = 272;

  return (
    <div className="rounded-2xl border border-blue-500/25 bg-[var(--accent-soft)]/35 p-3.5">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)]">
          <GitBranch className="h-3.5 w-3.5" />
          实时多智能体协作拓扑（{workers.length} 位并行中）
        </span>
        <span className="font-mono text-[10px] text-[var(--fg-muted)]">
          {onSelectWorker ? "点击成员节点可直达现场 ↗" : "LIVE RELAY"}
        </span>
      </div>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[420px]" style={{ height: `${H}px` }}>
          {/* 连接线 */}
          {workers.map((w, idx) => {
            const wy = 10 + idx * ROW_H + 22;
            const x1 = rootX + rootW;
            const y1 = rootY + 22;
            const x2 = workerX;
            const cx = (x1 + x2) / 2;
            const d = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${wy}, ${x2} ${wy}`;
            return (
              <path
                key={w.id}
                d={d}
                fill="none"
                stroke={w.active !== false ? "var(--accent)" : "var(--border-strong)"}
                strokeWidth="2"
                strokeDasharray="6 6"
                className={w.active !== false ? "dash-flow" : undefined}
              />
            );
          })}

          {/* 主控节点 */}
          <g transform={`translate(${rootX}, ${rootY})`}>
            <rect width={rootW} height={44} rx={12} fill="var(--bg-surface)" stroke="var(--accent)" strokeWidth="1.6" />
            <circle cx={18} cy={22} r={8} fill={leaderColor || "#2563eb"} />
            <text x={32} y={20} fontSize="11.5" fontWeight="600" fill="var(--fg-primary)">
              {leaderName.slice(0, 8)}
            </text>
            <text x={32} y={34} fontSize="9.5" fill="var(--fg-muted)">
              主控协调
            </text>
          </g>

          {/* 并发子智能体节点 */}
          {workers.map((w, idx) => {
            const y = 10 + idx * ROW_H;
            const subtitle = w.currentTool
              ? `执行中：${w.currentTool}`
              : w.tools.length
                ? `已调：${w.tools.slice(-2).join(" · ")}`
                : w.thinkingPreview
                  ? `思考：${w.thinkingPreview.slice(-26)}`
                  : w.text
                    ? w.text.replace(/\s+/g, " ").slice(-26)
                    : "正在思考与执行…";
            return (
              <g
                key={w.id}
                transform={`translate(${workerX}, ${y})`}
                onClick={() => onSelectWorker?.(w.id)}
                style={onSelectWorker ? { cursor: "pointer" } : undefined}
              >
                <rect width={workerW} height={44} rx={12} fill="var(--bg-surface)" stroke="var(--border-strong)" strokeWidth="1.2" />
                <circle cx={18} cy={22} r={8} fill={w.color || "#059669"} />
                <text x={32} y={19} fontSize="11.5" fontWeight="600" fill="var(--fg-primary)">
                  @{w.name.slice(0, 12)}
                </text>
                <text x={32} y={34} fontSize="10" fontFamily="SF Mono, monospace" fill="var(--fg-muted)">
                  {subtitle.length > 30 ? `${subtitle.slice(0, 29)}…` : subtitle}
                </text>
                <circle cx={workerW - 14} cy={22} r={3.5} fill="#10b981" />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

const NODE_STATUS_STYLE: Record<string, { stroke: string; badge: string; label: string }> = {
  done: { stroke: "#10b981", badge: "#10b981", label: "已完成" },
  in_progress: { stroke: "#3b82f6", badge: "#3b82f6", label: "执行中" },
  in_review: { stroke: "#f59e0b", badge: "#f59e0b", label: "待审阅" },
  blocked: { stroke: "#f43f5e", badge: "#f43f5e", label: "已阻塞" },
  todo: { stroke: "#64748b", badge: "#64748b", label: "待办" },
  backlog: { stroke: "#64748b", badge: "#64748b", label: "待规划" },
};

/** 交互式可缩放/平移/关键路径高亮 SVG 任务依赖拓扑图（DAG） */
export function DependencyDagView({
  issues,
  selectedId,
  botNameOf,
  onSelect,
  onQuickRun,
  onQuickApprove,
}: {
  issues: DagIssueInput[];
  selectedId: string | null;
  botNameOf: (id?: string) => string;
  onSelect: (id: string) => void;
  onQuickRun?: (id: string) => void;
  onQuickApprove?: (id: string) => void;
}) {
  const layout = useMemo(() => computeDagLayout(issues), [issues]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeFocusId = hoveredId ?? selectedId;
  const chain = useMemo(() => computeDagChain(issues, activeFocusId), [issues, activeFocusId]);
  const hasChainFocus = !!activeFocusId && chain.nodes.size > 0;

  const fitToView = () => {
    const el = containerRef.current;
    if (!el) {
      setScale(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const rect = el.getBoundingClientRect();
    const fitScale = Math.min(1.15, Math.max(0.5, Math.min((rect.width - 40) / layout.width, (rect.height - 40) / layout.height)));
    setScale(Number(fitScale.toFixed(2)));
    setPan({
      x: Math.max(0, Math.round((rect.width - layout.width * fitScale) / 2)),
      y: Math.max(0, Math.round((rect.height - layout.height * fitScale) / 2)),
    });
  };

  if (issues.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-[var(--fg-muted)]">
        暂无任务单，创建带前置依赖的任务后可在此查看完整依赖拓扑图。
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
        <div className="flex items-center gap-3">
          <span>依赖流向：从左至右（悬浮节点高亮完整上下游链路，滚轮缩放 / 拖动画布）</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-3 text-[11px] sm:flex">
            <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded bg-emerald-500" /> 已解锁</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded bg-amber-500" /> 阻塞中</span>
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.45, Number((s - 0.15).toFixed(2))))}
              title="缩小"
              className="cursor-pointer rounded-lg p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-10 text-center font-mono text-[10.5px] tabular-nums">{Math.round(scale * 100)}%</span>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(1.8, Number((s + 0.15).toFixed(2))))}
              title="放大"
              className="cursor-pointer rounded-lg p-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitToView}
              title="自适应居中"
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <Maximize2 className="h-3 w-3" />
              居中
            </button>
          </div>
        </div>
      </div>

      <div
        ref={containerRef}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
            e.preventDefault();
            const delta = e.deltaY > 0 ? -0.08 : 0.08;
            setScale((s) => Math.min(1.8, Math.max(0.45, Number((s + delta).toFixed(2)))));
          }
        }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest?.("[data-dag-node]")) return;
          setDragging(true);
          dragOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({
            x: dragOrigin.current.panX + (e.clientX - dragOrigin.current.x),
            y: dragOrigin.current.panY + (e.clientY - dragOrigin.current.y),
          });
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
        className={`craft-card relative flex-1 overflow-hidden rounded-2xl ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        style={{
          backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
          backgroundSize: "18px 18px",
        }}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            transformOrigin: "0 0",
          }}
          className="inline-block"
        >
          <svg width={layout.width} height={layout.height} className="block overflow-visible">
            <defs>
              <marker id="arrow-ok" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981" />
              </marker>
              <marker id="arrow-wait" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
              </marker>
            </defs>

            {/* 依赖曲线 */}
            {layout.edges.map((e) => {
              const key = `${e.from}->${e.to}`;
              const inChain = !hasChainFocus || chain.edges.has(key);
              return (
                <path
                  key={key}
                  d={e.path}
                  fill="none"
                  stroke={e.resolved ? "#10b981" : "#f59e0b"}
                  strokeWidth={hasChainFocus && chain.edges.has(key) ? 2.8 : 2}
                  strokeDasharray={e.resolved ? undefined : "6 4"}
                  markerEnd={e.resolved ? "url(#arrow-ok)" : "url(#arrow-wait)"}
                  opacity={inChain ? 0.92 : 0.16}
                  className={!e.resolved && inChain ? "dash-flow transition-opacity duration-150" : "transition-opacity duration-150"}
                />
              );
            })}

            {/* 任务节点 */}
            {layout.nodes.map((n) => {
              const st = NODE_STATUS_STYLE[n.status] ?? NODE_STATUS_STYLE.todo!;
              const isSel = n.id === selectedId;
              const inChain = !hasChainFocus || chain.nodes.has(n.id);
              const rawIssue = issues.find((x) => x.id === n.id);
              const isBlocked = n.status === "blocked" || (rawIssue?.blockedBy.some((bid) => issues.find((x) => x.id === bid)?.status !== "done") ?? false);
              const canRun = n.status === "todo" && !isBlocked && !!n.assigneeBotId && !!onQuickRun;
              const canApprove = n.status === "in_review" && !!onQuickApprove;

              return (
                <g
                  key={n.id}
                  data-dag-node="1"
                  transform={`translate(${n.x}, ${n.y})`}
                  onClick={() => onSelect(n.id)}
                  onMouseEnter={() => setHoveredId(n.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === n.id ? null : prev))}
                  opacity={inChain ? 1 : 0.22}
                  className="cursor-pointer transition-opacity duration-150"
                >
                  <rect
                    width={n.width}
                    height={n.height}
                    rx={12}
                    fill="var(--bg-surface)"
                    stroke={isSel ? "var(--accent)" : st.stroke}
                    strokeWidth={isSel ? 2.5 : 1.5}
                    strokeDasharray={n.status === "blocked" ? "4 3" : undefined}
                  />
                  <rect x={0} y={10} width={3.5} height={n.height - 20} rx={2} fill={st.badge} />
                  <text x={14} y={22} fontSize="10.5" fontFamily="SF Mono, monospace" fill="var(--fg-muted)">
                    {n.id} · {st.label}
                  </text>
                  <text x={14} y={42} fontSize="12.5" fontWeight="600" fill="var(--fg-primary)">
                    {n.title.length > 16 ? `${n.title.slice(0, 15)}…` : n.title}
                  </text>
                  <text x={14} y={60} fontSize="11" fill="var(--fg-muted)">
                    @{botNameOf(n.assigneeBotId)}
                  </text>

                  {/* 节点快捷派工 / 验收微按钮 */}
                  {canRun && (
                    <g
                      transform={`translate(${n.width - 54}, ${n.height - 24})`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onQuickRun?.(n.id);
                      }}
                    >
                      <rect width={46} height={18} rx={6} fill="var(--accent)" />
                      <text x={23} y={12.5} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#ffffff">
                        ▶ 派工
                      </text>
                    </g>
                  )}
                  {canApprove && (
                    <g
                      transform={`translate(${n.width - 54}, ${n.height - 24})`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onQuickApprove?.(n.id);
                      }}
                    >
                      <rect width={46} height={18} rx={6} fill="#10b981" />
                      <text x={23} y={12.5} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#ffffff">
                        ✓ 通过
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* 右下角迷你导航缩略图（Minimap） */}
        <div className="pointer-events-none absolute bottom-3 right-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 p-1.5 shadow-sm backdrop-blur-sm">
          <svg
            width={112}
            height={62}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="block"
          >
            {layout.edges.map((e) => (
              <path
                key={`mm-${e.from}-${e.to}`}
                d={e.path}
                fill="none"
                stroke={e.resolved ? "#10b981" : "#f59e0b"}
                strokeWidth={5}
                opacity={0.5}
              />
            ))}
            {layout.nodes.map((n) => {
              const st = NODE_STATUS_STYLE[n.status] ?? NODE_STATUS_STYLE.todo!;
              return (
                <rect
                  key={`mm-${n.id}`}
                  x={n.x}
                  y={n.y}
                  width={n.width}
                  height={n.height}
                  rx={16}
                  fill={n.id === selectedId ? "var(--accent)" : st.badge}
                  opacity={0.85}
                />
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}

/** 28 日智能体活跃热力日历（GitHub 贡献格升级版） */
export function ActivityHeatmap({ days }: { days: DailyTelemetryPoint[] }) {
  const cells = useMemo(() => {
    const byDay = new Map(days.map((d) => [d.day, d]));
    const out: Array<{ key: string; calls: number; tokens: number }> = [];
    const now = new Date();
    for (let i = 27; i >= 0; i--) {
      const dt = new Date(now.getTime() - i * 86_400_000);
      const key = dt.toISOString().slice(0, 10);
      const hit = byDay.get(key) || byDay.get(key.slice(5));
      out.push({
        key,
        calls: hit?.calls || 0,
        tokens: (hit?.input || 0) + (hit?.output || 0),
      });
    }
    return out;
  }, [days]);

  const maxVal = Math.max(1, ...cells.map((c) => c.calls || Math.ceil(c.tokens / 4000)));

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-14 gap-1.5">
        {cells.map((c) => {
          const score = c.calls || Math.ceil(c.tokens / 4000);
          const ratio = score / maxVal;
          const levelClass =
            score === 0
              ? "bg-[var(--bg-elevated)]"
              : ratio < 0.35
                ? "bg-emerald-500/30"
                : ratio < 0.7
                  ? "bg-emerald-500/60"
                  : "bg-emerald-500";
          return (
            <div
              key={c.key}
              title={`${c.key} · ${c.calls} 次调用 · ${(c.tokens / 1000).toFixed(1)}k Token`}
              className={`aspect-square rounded-[5px] transition-transform duration-150 hover:scale-125 ${levelClass}`}
            />
          );
        })}
      </div>
      <div className="flex items-center justify-between text-[10.5px] text-[var(--fg-muted)]">
        <span>过去 28 天活跃轨迹</span>
        <div className="flex items-center gap-1">
          <span>低</span>
          <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--bg-elevated)]" />
          <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500/30" />
          <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500/60" />
          <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500" />
          <span>高</span>
        </div>
      </div>
    </div>
  );
}
