import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  Minus,
  Maximize2,
  Cpu,
  Radio,
  Minimize2,
  Sparkles,
  AtSign,
  ShieldAlert,
  Check,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import { getBridge } from "../../lib/bridge";
import {
  buildDepartmentClusters,
  buildDelegationEdges,
  computeConstellationLayout,
  type ConstellationNodePos,
  type LivingPulseState,
} from "../../lib/orgTopology";
import { playSound } from "../../lib/soundscape";

interface ExternalNodeInput {
  id: string;
  kind: "env" | "channel";
  label: string;
  sub?: string;
  color?: string;
}

interface NeuralConstellationViewProps {
  externalNodes: ExternalNodeInput[];
  warRoomMode?: boolean;
  onExitWarRoom?: () => void;
  tokensToday?: number;
  callsToday?: number;
}

interface ProviderBrief {
  id: string;
  name?: string;
  model?: string;
  isDefault?: boolean;
}

const PULSE_VISUAL: Record<
  LivingPulseState,
  { dot: string; glow: string; label: string; badgeCls: string; animate: boolean }
> = {
  idle: {
    dot: "#94a3b8",
    glow: "none",
    label: "待命",
    badgeCls: "bg-[var(--bg-elevated)] text-[var(--fg-muted)]",
    animate: false,
  },
  thinking: {
    dot: "#38bdf8",
    glow: "0 0 6px #38bdf8",
    label: "思考中",
    badgeCls: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
    animate: true,
  },
  working: {
    dot: "#34d399",
    glow: "0 0 6px #34d399",
    label: "产出中",
    badgeCls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    animate: true,
  },
  delegating: {
    dot: "#a78bfa",
    glow: "0 0 6px #a78bfa",
    label: "委派中",
    badgeCls: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    animate: true,
  },
  waiting: {
    dot: "#fbbf24",
    glow: "0 0 6px #fbbf24",
    label: "待拍板",
    badgeCls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    animate: true,
  },
};

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const x1 = cx + Math.cos(startAngle) * r;
  const y1 = cy + Math.sin(startAngle) * r;
  const x2 = cx + Math.cos(endAngle) * r;
  const y2 = cy + Math.sin(endAngle) * r;
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function describeSectorWedge(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startAngle: number,
  endAngle: number,
): string {
  const span = endAngle - startAngle;
  // 完整 360° 扇区直接不画扇形边界，保持干净
  if (span >= Math.PI * 1.95) return "";
  const largeArc = span > Math.PI ? 1 : 0;
  const x1 = cx + Math.cos(startAngle) * rOuter;
  const y1 = cy + Math.sin(startAngle) * rOuter;
  const x2 = cx + Math.cos(endAngle) * rOuter;
  const y2 = cy + Math.sin(endAngle) * rOuter;
  const x3 = cx + Math.cos(endAngle) * rInner;
  const y3 = cy + Math.sin(endAngle) * rInner;
  const x4 = cx + Math.cos(startAngle) * rInner;
  const y4 = cy + Math.sin(startAngle) * rInner;
  return [
    `M ${x1.toFixed(1)} ${y1.toFixed(1)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    `L ${x3.toFixed(1)} ${y3.toFixed(1)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${x4.toFixed(1)} ${y4.toFixed(1)}`,
    "Z",
  ].join(" ");
}

// 72 刻度星盘方位环（每 5° 一刻，每 30° 主刻）
const ASTROLABE_TICKS = Array.from({ length: 72 }, (_, i) => {
  const deg = i * 5;
  const rad = (deg * Math.PI) / 180;
  const major = deg % 30 === 0;
  return { deg, rad, major };
});

export function NeuralConstellationView({
  externalNodes,
  warRoomMode = false,
  onExitWarRoom,
  tokensToday = 0,
  callsToday = 0,
}: NeuralConstellationViewProps) {
  const bots = useAppStore((s) => s.bots);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const b2bRelays = useAppStore((s) => s.b2bRelays);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const setSpace = useAppStore((s) => s.setSpace);
  const respondConsent = useAppStore((s) => s.respondConsent);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [fitZoom, setFitZoom] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [userZoomed, setUserZoomed] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [hoveredNode, setHoveredNode] = useState<ConstellationNodePos | null>(null);
  const [providers, setProviders] = useState<ProviderBrief[]>([]);

  useEffect(() => {
    let alive = true;
    void getBridge()
      ?.providers?.list?.()
      .then((list: any) => {
        if (!alive || !Array.isArray(list)) return;
        setProviders(
          list.map((p: any) => ({
            id: String(p.id || ""),
            name: p.name ? String(p.name) : undefined,
            model: p.model ? String(p.model) : undefined,
            isDefault: Boolean(p.isDefault),
          })),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const clusters = useMemo(
    () => buildDepartmentClusters(bots, botStatuses, consents),
    [bots, botStatuses, consents],
  );
  const edges = useMemo(
    () => buildDelegationEdges(bots, clusters, b2bRelays),
    [bots, clusters, b2bRelays],
  );
  const layout = useMemo(
    () => computeConstellationLayout(bots, clusters, botStatuses, consents, b2bRelays, externalNodes),
    [bots, clusters, botStatuses, consents, b2bRelays, externalNodes],
  );

  const clampZoom = useCallback((z: number) => Math.max(0.55, Math.min(1.6, Number(z.toFixed(2)))), []);

  // 自适应窗口缩放（Fit-to-View）：避免底部指挥舱压住下方节点，窗口缩放时自动居中适配
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const recalc = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 120) return;
      const availW = Math.max(320, rect.width - 48);
      const availH = Math.max(260, rect.height - 96);
      const computed = clampZoom(Math.min(availW / layout.width, availH / layout.height, 1.05));
      setFitZoom(computed);
      if (!userZoomed) setZoom(computed);
    };
    recalc();
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.width, layout.height, userZoomed, clampZoom]);

  const nodeMap = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout.nodes]);
  const consentByBotId = useMemo(() => {
    const map = new Map<string, (typeof consents)[number]>();
    for (const c of consents) {
      if (!map.has(c.botId)) map.set(c.botId, c);
    }
    return map;
  }, [consents]);

  const activeCount = bots.filter((b) => botStatuses[b.id]?.state === "running").length;
  const waitingCount = consents.length;
  const hasLiveActivity =
    activeCount > 0 || waitingCount > 0 || edges.some((e) => e.live) || warRoomMode;

  const masterNode = layout.nodes.find((n) => n.ring === 0);
  const outerLinks = useMemo(() => {
    if (!masterNode) return [];
    return layout.nodes
      .filter((n) => n.ring === 3)
      .map((ext) => ({ id: `ext-${ext.id}`, from: masterNode, to: ext, color: ext.color }));
  }, [layout.nodes, masterNode]);

  // 悬停关系聚焦：高亮当前悬停节点与其直接相连的节点和链路，其余优雅淡化
  const focusSet = useMemo(() => {
    if (!hoveredNode) return null;
    const nodeIds = new Set<string>([hoveredNode.id]);
    const edgeIds = new Set<string>();
    for (const ed of edges) {
      if (ed.fromId === hoveredNode.id || ed.toId === hoveredNode.id) {
        edgeIds.add(ed.id);
        nodeIds.add(ed.fromId);
        nodeIds.add(ed.toId);
      }
    }
    for (const lk of outerLinks) {
      if (lk.from.id === hoveredNode.id || lk.to.id === hoveredNode.id) {
        edgeIds.add(lk.id);
        nodeIds.add(lk.from.id);
        nodeIds.add(lk.to.id);
      }
    }
    return { nodeIds, edgeIds };
  }, [hoveredNode, edges, outerLinks]);

  const resolveBotModelLabel = useCallback(
    (bot: NonNullable<ConstellationNodePos["bot"]>): string => {
      if (bot.model?.trim()) return bot.model.trim();
      const matched = bot.providerId
        ? providers.find((p) => p.id === bot.providerId)
        : providers.find((p) => p.isDefault) ?? providers[0];
      if (matched) {
        const parts = [matched.name, matched.model].filter(Boolean);
        if (parts.length) return parts.join(" · ");
      }
      if (bot.providerId) return bot.providerId;
      return "跟随全局默认模型";
    },
    [providers],
  );

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setUserZoomed(true);
      setZoom((z) => clampZoom(z - e.deltaY * 0.002));
      return;
    }
    setPan((prev) => ({
      x: prev.x - e.deltaX,
      y: prev.y - e.deltaY,
    }));
  };

  const handleNodeClick = (node: ConstellationNodePos) => {
    playSound("tick", soundEnabled);
    if (node.kind === "bot" && node.bot) {
      if (warRoomMode) onExitWarRoom?.();
      void selectBot(node.bot.id);
    } else if (node.kind === "env") {
      if (warRoomMode) onExitWarRoom?.();
      setSpace("capabilities", "compute");
    } else {
      if (warRoomMode) onExitWarRoom?.();
      setSpace("capabilities", "mcp");
    }
  };

  const handleQuickMention = (e: React.MouseEvent, botName: string) => {
    e.stopPropagation();
    playSound("tick", soundEnabled);
    window.dispatchEvent(new CustomEvent("harness:omnibar-mention", { detail: { token: `@${botName}` } }));
  };

  const astrolabeR = layout.radii[1] + 58; // 272px，完整包住外环节点（214px）与文字标签

  // 计算部门外圈标签坐标（统一放在星盘罗盘外侧，彻底杜绝与外环节点重叠）
  const deptLabelLayouts = useMemo(() => {
    const labelR = astrolabeR + 24;
    return layout.deptArcs.map((arc) => {
      const cos = Math.cos(arc.midAngle);
      const sin = Math.sin(arc.midAngle);
      let x = layout.cx + cos * labelR;
      let y = layout.cy + sin * labelR;
      // 避开正北（000°）和正南（180°）罗盘文字
      if (Math.abs(cos) < 0.24) {
        y += sin < 0 ? -16 : 16;
      }
      const textAnchor: "start" | "middle" | "end" =
        cos > 0.28 ? "start" : cos < -0.28 ? "end" : "middle";
      return { ...arc, lx: x, ly: y, textAnchor };
    });
  }, [layout.deptArcs, layout.cx, layout.cy, astrolabeR]);

  const hoveredStatus = hoveredNode?.bot ? botStatuses[hoveredNode.bot.id] : undefined;
  const hoveredConsent = hoveredNode?.bot ? consentByBotId.get(hoveredNode.bot.id) : undefined;
  const hoveredPulseVisual = hoveredNode ? PULSE_VISUAL[hoveredNode.pulse] : null;

  return (
    <div
      ref={stageRef}
      className={`holo-dot-grid relative flex-1 overflow-hidden select-none ${panning ? "cursor-grabbing" : "cursor-grab"}`}
      onWheel={handleWheel}
      onMouseDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("[data-node-hit='true']")) return;
        setPanning(true);
        panRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
      }}
      onMouseMove={(e) => {
        if (!panning || !panRef.current) return;
        setPan({
          x: panRef.current.px + (e.clientX - panRef.current.x),
          y: panRef.current.py + (e.clientY - panRef.current.y),
        });
      }}
      onMouseUp={() => {
        setPanning(false);
        panRef.current = null;
      }}
      onMouseLeave={() => {
        setPanning(false);
        panRef.current = null;
      }}
    >
      {/* 多层体积极光与深空星云聚光场 */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--holo-cyan) 14%, transparent) 0%, color-mix(in srgb, var(--holo-violet) 8%, transparent) 28%, transparent 62%)",
        }}
      />

      {/* 左上角全息星盘态势 HUD */}
      <div className="pointer-events-none absolute left-6 top-4 z-20 flex flex-col gap-2">
        <div className="specular-card pointer-events-auto flex items-center gap-3 rounded-2xl px-4 py-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 text-[var(--holo-cyan)] ring-1 ring-sky-400/30">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
              <span>{warRoomMode ? "全息作战室 · 神经反应堆" : "神经引力星盘"}</span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--accent)]">
                {bots.length} NODES · {edges.length} LINKS
              </span>
              {activeCount > 0 || waitingCount > 0 ? (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                  {activeCount} 活跃{waitingCount > 0 ? ` · ${waitingCount} 待拍板` : ""}
                </span>
              ) : (
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--fg-muted)]">
                  全部待命
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-3 text-[10.5px] text-[var(--fg-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400/75" />
                待命
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_#38bdf8]" />
                思考
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
                产出
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-violet-400 shadow-[0_0_6px_#a78bfa]" />
                委派
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_#fbbf24]" />
                待拍板
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* War Room 右上角电影级遥测与退出 */}
      {warRoomMode && (
        <div className="absolute right-6 top-4 z-30 flex items-center gap-2.5">
          <div className="specular-card flex items-center gap-4 rounded-2xl px-4 py-2.5 font-mono text-[11px] tabular-nums">
            <span className="text-emerald-400">ACTIVE {activeCount}</span>
            <span className="text-amber-400">GATE {waitingCount}</span>
            <span className="text-[var(--fg-secondary)]">
              TODAY {tokensToday > 0 ? `${(tokensToday / 1000).toFixed(1)}k TOK` : `${callsToday} CALLS`}
            </span>
          </div>
          <button
            type="button"
            onClick={onExitWarRoom}
            className="specular-card inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-[var(--fg-primary)]"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            退出作战室
            <kbd className="rounded bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">Esc</kbd>
          </button>
        </div>
      )}

      {/* 星盘核心舞台（为底部 TeamOmnibar 预留 pb-20 安全间距） */}
      <div className="flex h-full w-full items-center justify-center pb-20 pt-6">
        <div
          className="relative shrink-0 transition-transform duration-100 ease-out"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          }}
        >
          <svg
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              <filter id="holo-glow" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <radialGradient id="core-reactor-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--holo-cyan)" stopOpacity={hasLiveActivity ? "0.26" : "0.14"} />
                <stop offset="48%" stopColor="var(--holo-violet)" stopOpacity={hasLiveActivity ? "0.1" : "0.05"} />
                <stop offset="100%" stopColor="var(--holo-cyan)" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="radar-wedge-grad" x1="0" y1="0" x2="1" y2="0.4">
                <stop offset="0%" stopColor="var(--holo-cyan)" stopOpacity="0.18" />
                <stop offset="65%" stopColor="var(--holo-violet)" stopOpacity="0.05" />
                <stop offset="100%" stopColor="var(--holo-cyan)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="neural-conduit-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--holo-cyan)" stopOpacity="0.6" />
                <stop offset="50%" stopColor="var(--holo-violet)" stopOpacity="0.45" />
                <stop offset="100%" stopColor="var(--holo-emerald)" stopOpacity="0.6" />
              </linearGradient>
            </defs>

            {/* 中心反应堆体积光晕 */}
            <circle cx={layout.cx} cy={layout.cy} r={114} fill="url(#core-reactor-glow)" />

            {/* 部门柔光扇区背景（一眼看清各部门边界） */}
            {layout.deptArcs.map((arc) => {
              const wedge = describeSectorWedge(layout.cx, layout.cy, 68, astrolabeR, arc.startAngle, arc.endAngle);
              if (!wedge) return null;
              const isFocusedDept = hoveredNode?.deptId === arc.deptId;
              return (
                <path
                  key={`wedge-${arc.deptId}`}
                  d={wedge}
                  fill={arc.color}
                  fillOpacity={isFocusedDept ? 0.085 : arc.activeCount > 0 ? 0.055 : 0.028}
                  stroke={arc.color}
                  strokeOpacity={isFocusedDept ? 0.25 : 0.08}
                  strokeWidth="1"
                />
              );
            })}

            {/* 十字精密校准准星线 */}
            <line
              x1={layout.cx - astrolabeR - 22}
              y1={layout.cy}
              x2={layout.cx + astrolabeR + 22}
              y2={layout.cy}
              stroke="var(--holo-orbit-stroke)"
              strokeOpacity="0.4"
              strokeDasharray="2 8"
            />
            <line
              x1={layout.cx}
              y1={layout.cy - astrolabeR - 18}
              x2={layout.cx}
              y2={layout.cy + astrolabeR + 18}
              stroke="var(--holo-orbit-stroke)"
              strokeOpacity="0.4"
              strokeDasharray="2 8"
            />

            {/* 旋转全息雷达扫描扇区：仅在有活跃/委派任务或作战室模式下旋转，待机零动画耗电 */}
            {hasLiveActivity && (
              <g className="holo-radar-sweep" style={{ transformOrigin: `${layout.cx}px ${layout.cy}px` }}>
                <path
                  d={`M ${layout.cx} ${layout.cy} L ${layout.cx + astrolabeR} ${layout.cy - 28} A ${astrolabeR} ${astrolabeR} 0 0 1 ${layout.cx + astrolabeR * 0.86} ${layout.cy + astrolabeR * 0.5} Z`}
                  fill="url(#radar-wedge-grad)"
                />
              </g>
            )}

            {/* 72 刻度精密星盘罗盘外圈 */}
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={astrolabeR}
              fill="none"
              stroke="var(--holo-orbit-stroke)"
              strokeWidth="1"
            />
            {ASTROLABE_TICKS.map((t) => {
              const rIn = t.major ? astrolabeR - 7 : astrolabeR - 3.5;
              const x1 = layout.cx + Math.cos(t.rad) * rIn;
              const y1 = layout.cy + Math.sin(t.rad) * rIn;
              const x2 = layout.cx + Math.cos(t.rad) * astrolabeR;
              const y2 = layout.cy + Math.sin(t.rad) * astrolabeR;
              return (
                <line
                  key={t.deg}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="var(--holo-cyan)"
                  strokeOpacity={t.major ? 0.42 : 0.16}
                  strokeWidth={t.major ? 1.25 : 0.75}
                />
              );
            })}

            {/* 四向方位角遥测读数（全部置于星盘外沿，彻底避免被节点图标遮挡） */}
            <text
              x={layout.cx}
              y={layout.cy - astrolabeR - 10}
              textAnchor="middle"
              fill="var(--fg-muted)"
              fillOpacity="0.6"
              fontSize="9"
              fontFamily="SF Mono, ui-monospace, monospace"
            >
              000° · CORE-N
            </text>
            <text
              x={layout.cx}
              y={layout.cy + astrolabeR + 17}
              textAnchor="middle"
              fill="var(--fg-muted)"
              fillOpacity="0.6"
              fontSize="9"
              fontFamily="SF Mono, ui-monospace, monospace"
            >
              180° · SYNC-S
            </text>
            <text
              x={layout.cx + astrolabeR + 12}
              y={layout.cy}
              textAnchor="middle"
              dominantBaseline="middle"
              transform={`rotate(90 ${layout.cx + astrolabeR + 12} ${layout.cy})`}
              fill="var(--fg-muted)"
              fillOpacity="0.52"
              fontSize="8.5"
              fontFamily="SF Mono, ui-monospace, monospace"
            >
              090° · BUS-E
            </text>
            <text
              x={layout.cx - astrolabeR - 12}
              y={layout.cy}
              textAnchor="middle"
              dominantBaseline="middle"
              transform={`rotate(-90 ${layout.cx - astrolabeR - 12} ${layout.cy})`}
              fill="var(--fg-muted)"
              fillOpacity="0.52"
              fontSize="8.5"
              fontFamily="SF Mono, ui-monospace, monospace"
            >
              270° · MESH-W
            </text>

            {/* 陀螺仪引力轨道（待机静态，活跃态启动旋转） */}
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={54}
              fill="none"
              stroke="var(--holo-cyan)"
              strokeOpacity="0.38"
              strokeWidth="1.2"
              strokeDasharray="14 8 3 8"
              className={hasLiveActivity ? "holo-orbit-ring" : ""}
            />
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={64}
              fill="none"
              stroke="var(--holo-violet)"
              strokeOpacity="0.28"
              strokeWidth="1"
              strokeDasharray="6 10"
              className={hasLiveActivity ? "holo-orbit-reverse" : ""}
            />
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={layout.radii[0]}
              fill="none"
              stroke="var(--holo-orbit-stroke)"
              strokeWidth="1.15"
            />
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={layout.radii[1]}
              fill="none"
              stroke="var(--holo-orbit-stroke)"
              strokeWidth="1.1"
              strokeDasharray="6 8"
              className={hasLiveActivity ? "holo-orbit-reverse" : ""}
            />
            <ellipse
              cx={layout.cx}
              cy={layout.cy}
              rx={layout.outerRx}
              ry={layout.outerRy}
              fill="none"
              stroke="var(--holo-orbit-stroke)"
              strokeOpacity="0.55"
              strokeWidth="1"
              strokeDasharray="3 9"
            />

            {/* 部门星云能量弧（紧贴罗盘外圈）与无碰撞外置标题 */}
            {deptLabelLayouts.map((arc) => {
              const arcPath = describeArc(layout.cx, layout.cy, astrolabeR + 2, arc.startAngle, arc.endAngle);
              const isFocusedDept = hoveredNode?.deptId === arc.deptId;
              const dimmed = focusSet && hoveredNode?.kind === "bot" && !isFocusedDept && hoveredNode.ring !== 0;
              return (
                <g key={arc.deptId} opacity={dimmed ? 0.3 : 1}>
                  <path
                    d={arcPath}
                    fill="none"
                    stroke={arc.color}
                    strokeOpacity={isFocusedDept || arc.activeCount > 0 ? 0.9 : 0.45}
                    strokeWidth={isFocusedDept || arc.activeCount > 0 ? 3.5 : 2.2}
                    strokeLinecap="round"
                    filter={isFocusedDept || arc.activeCount > 0 ? "url(#holo-glow)" : undefined}
                  />
                  <text
                    x={arc.lx}
                    y={arc.ly}
                    textAnchor={arc.textAnchor}
                    dominantBaseline="middle"
                    fill="var(--fg-secondary)"
                    fontSize="10.5"
                    fontWeight="600"
                  >
                    {arc.name} ({arc.count})
                  </text>
                </g>
              );
            })}

            {/* 外环算力/渠道全息光纤 */}
            {outerLinks.map((lk, idx) => {
              const mx = (lk.from.x + lk.to.x) / 2;
              const my = (lk.from.y + lk.to.y) / 2 - 22;
              const d = `M ${lk.from.x} ${lk.from.y} Q ${mx} ${my} ${lk.to.x} ${lk.to.y}`;
              const isFocused = !focusSet || focusSet.edgeIds.has(lk.id);
              return (
                <g key={lk.id} opacity={isFocused ? 1 : 0.14}>
                  <path
                    d={d}
                    fill="none"
                    stroke={lk.color}
                    strokeOpacity={focusSet?.edgeIds.has(lk.id) ? 0.78 : 0.36}
                    strokeWidth={focusSet?.edgeIds.has(lk.id) ? 2 : 1.35}
                    strokeDasharray="4 6"
                  />
                  {(hasLiveActivity || focusSet?.edgeIds.has(lk.id)) && (
                    <circle r="2.6" fill={lk.color} filter="url(#holo-glow)" opacity="0.88">
                      <animateMotion dur={`${4.6 + idx * 0.8}s`} repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Bot 间光纤束（悬停聚焦高光；活跃/委派态发射神经脉冲光子，待机保持静态低耗） */}
            {edges.map((ed, idx) => {
              const a = nodeMap.get(ed.fromId);
              const b = nodeMap.get(ed.toId);
              if (!a || !b) return null;
              const mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.15;
              const my = (a.y + b.y) / 2 - (b.x - a.x) * 0.15;
              const d = `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
              const isEnergized =
                ed.live || a.pulse === "working" || b.pulse === "working" || b.pulse === "delegating";
              const isFocused = !focusSet || focusSet.edgeIds.has(ed.id);
              const isHighlighted = Boolean(focusSet?.edgeIds.has(ed.id));
              const strokeColor =
                b.pulse === "waiting"
                  ? "var(--holo-amber)"
                  : ed.live
                    ? "var(--holo-violet)"
                    : isEnergized
                      ? "var(--holo-emerald)"
                      : "url(#neural-conduit-grad)";
              const photonColor =
                b.pulse === "waiting"
                  ? "#fbbf24"
                  : ed.live
                    ? "#a78bfa"
                    : isEnergized
                      ? "#34d399"
                      : "#38bdf8";

              return (
                <g key={ed.id} opacity={isFocused ? 1 : 0.12}>
                  {(isEnergized || isHighlighted) && (
                    <path
                      d={d}
                      fill="none"
                      stroke={photonColor}
                      strokeOpacity={isEnergized ? 0.28 : 0.2}
                      strokeWidth={isEnergized ? 5 : 4}
                    />
                  )}
                  <path
                    d={d}
                    fill="none"
                    stroke={strokeColor}
                    strokeOpacity={isEnergized || isHighlighted ? 0.92 : 0.42}
                    strokeWidth={isEnergized || isHighlighted ? 2.2 : 1.35}
                    className={isEnergized ? "holo-flow-stroke" : ""}
                  />
                  {(isEnergized || isHighlighted || warRoomMode) && (
                    <circle
                      r={isEnergized ? "3.6" : "2.5"}
                      fill={photonColor}
                      filter="url(#holo-glow)"
                      opacity={isEnergized ? 1 : 0.82}
                    >
                      <animateMotion
                        dur={ed.live ? "1.3s" : isEnergized ? "2.0s" : `${3.2 + (idx % 3) * 0.5}s`}
                        begin={`${(idx * 0.35).toFixed(2)}s`}
                        repeatCount="indefinite"
                        path={d}
                      />
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>

          {/* 3D 全息节点底座与交互层 */}
          {layout.nodes.map((node) => {
            const isDimmed = Boolean(focusSet && !focusSet.nodeIds.has(node.id));

            if (node.kind === "bot" && node.bot) {
              const isCenter = node.ring === 0;
              const pulseVis = PULSE_VISUAL[node.pulse];
              const botConsent = consentByBotId.get(node.bot.id);
              const isWaiting = Boolean(botConsent);
              return (
                <div
                  key={node.id}
                  data-node-hit="true"
                  onMouseEnter={() => setHoveredNode(node)}
                  onMouseLeave={() => setHoveredNode((cur) => (cur?.id === node.id ? null : cur))}
                  onClick={() => handleNodeClick(node)}
                  style={{ left: node.x, top: node.y }}
                  className={`group absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer transition-all duration-200 hover:z-30 hover:scale-105 ${
                    isDimmed ? "opacity-30" : "opacity-100"
                  }`}
                >
                  <div className="relative flex flex-col items-center">
                    {/* 节点底部全息能量托盘环（仅活跃/悬停显影，降低空闲渲染开销） */}
                    <div
                      className={`pointer-events-none absolute -inset-2.5 rounded-3xl blur-md transition-opacity ${
                        node.pulse === "idle" ? "opacity-25 group-hover:opacity-80" : "opacity-65 group-hover:opacity-95"
                      }`}
                      style={{
                        background: `radial-gradient(circle, ${node.color}55 0%, transparent 70%)`,
                      }}
                    />

                    <div
                      className={`relative rounded-[30%] p-1 ring-1 backdrop-blur-xs transition-all ${
                        isWaiting
                          ? "ring-amber-400/80 shadow-[0_0_14px_rgba(251,191,36,0.35)]"
                          : "ring-white/15 group-hover:ring-[var(--holo-cyan)]/70"
                      }`}
                    >
                      <BotEmblem
                        bot={node.bot}
                        size={isCenter ? "xl" : node.ring === 1 ? "lg" : "md"}
                        pulse={node.pulse}
                      />
                      {/* 待拍板审批悬浮角标 */}
                      {botConsent && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            playSound("chime", soundEnabled);
                            void respondConsent(botConsent.id, "allow");
                          }}
                          title={`一键允许：${botConsent.cap}（${botConsent.description}）`}
                          className="absolute -right-2 -top-2 flex h-5 items-center gap-0.5 rounded-full bg-amber-500 px-1.5 text-[9.5px] font-bold text-black shadow-md transition-transform hover:scale-110 hover:bg-amber-400"
                        >
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                          批
                        </button>
                      )}
                    </div>

                    {/* 节点底标：严格按运行状态着色（不再拿头像色冒充状态点），悬停露出快捷 @ 按钮 */}
                    <div className="mt-1.5 flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-popover)] px-2.5 py-0.5 shadow-md backdrop-blur-md">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${pulseVis.animate ? "animate-pulse" : ""}`}
                        style={{
                          backgroundColor: pulseVis.dot,
                          boxShadow: pulseVis.glow,
                        }}
                      />
                      <span className="max-w-[104px] truncate text-[11px] font-semibold text-[var(--fg-primary)]">
                        {node.label}
                      </span>
                      {isCenter && (
                        <span className="rounded bg-[var(--accent-soft)] px-1 text-[9px] font-medium text-[var(--accent)]">
                          中枢
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => handleQuickMention(e, node.bot!.name)}
                        title={`在下方指挥舱 @${node.bot!.name}`}
                        className="ml-0.5 hidden h-4 w-4 cursor-pointer items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--fg-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] group-hover:inline-flex"
                      >
                        <AtSign className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            // 外环算力节点 / 外部渠道节点（高精度空间玻璃舱）
            const Icon = node.kind === "env" ? Cpu : Radio;
            return (
              <button
                key={node.id}
                type="button"
                data-node-hit="true"
                onMouseEnter={() => setHoveredNode(node)}
                onMouseLeave={() => setHoveredNode((cur) => (cur?.id === node.id ? null : cur))}
                onClick={() => handleNodeClick(node)}
                style={{ left: node.x, top: node.y }}
                className={`specular-card absolute flex -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 py-2 text-left transition-all hover:z-30 hover:scale-105 ${
                  isDimmed ? "opacity-30" : "opacity-100"
                }`}
              >
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-md ring-1 ring-white/25"
                  style={{
                    background: `linear-gradient(135deg, ${node.color}, color-mix(in srgb, ${node.color} 55%, #090d1a))`,
                  }}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="whitespace-nowrap text-[11.5px] font-semibold text-[var(--fg-primary)]">
                    {node.label}
                  </div>
                  {node.sub && (
                    <div className="whitespace-nowrap font-mono text-[9.5px] text-[var(--fg-muted)]">
                      {node.sub}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 悬停节点微信息卡：展示状态、职责、模型、当前任务/待拍板与快捷指引 */}
      {hoveredNode && (
        <div className="craft-float anim-enter pointer-events-none absolute bottom-20 left-6 z-30 w-72 rounded-2xl p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {hoveredPulseVisual && hoveredNode.kind === "bot" && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: hoveredPulseVisual.dot, boxShadow: hoveredPulseVisual.glow }}
                />
              )}
              <span className="truncate font-semibold text-[var(--fg-primary)]">{hoveredNode.label}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {hoveredPulseVisual && hoveredNode.kind === "bot" && (
                <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${hoveredPulseVisual.badgeCls}`}>
                  {hoveredPulseVisual.label}
                </span>
              )}
              <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                {hoveredNode.kind === "bot"
                  ? hoveredNode.ring === 0
                    ? "中枢"
                    : hoveredNode.bot?.section || "协作池"
                  : hoveredNode.kind === "env"
                    ? "COMPUTE"
                    : "CHANNEL"}
              </span>
            </div>
          </div>

          {hoveredNode.sub && (
            <p className="mt-1 text-[11px] text-[var(--fg-secondary)]">{hoveredNode.sub}</p>
          )}

          {hoveredConsent && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1.5 text-[10.5px] text-amber-700 dark:text-amber-300">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="line-clamp-2">
                待拍板 · {hoveredConsent.cap}：{hoveredConsent.description}
              </span>
            </div>
          )}

          {!hoveredConsent && hoveredStatus?.state === "running" && hoveredStatus.currentTask && (
            <div className="mt-2 truncate rounded-lg bg-[var(--bg-elevated)]/80 px-2 py-1 text-[10.5px] text-[var(--fg-secondary)]">
              当前任务：{hoveredStatus.currentTask}
            </div>
          )}

          {hoveredNode.bot && (
            <div className="mt-2 truncate font-mono text-[10px] text-[var(--fg-muted)]">
              MODEL · {resolveBotModelLabel(hoveredNode.bot)}
            </div>
          )}

          <div className="mt-2 flex items-center justify-between text-[10.5px] font-medium text-[var(--accent)]">
            <span>
              {hoveredNode.kind === "bot" ? "点击切入对话 →" : "点击前往配置 →"}
            </span>
            {hoveredNode.kind === "bot" && (
              <span className="text-[10px] text-[var(--fg-muted)]">点 @ 快捷点名</span>
            )}
          </div>
        </div>
      )}

      {/* 右下角缩放控制器（复位为 Fit-to-View 最佳居中比例） */}
      <div className="specular-card absolute bottom-5 right-6 z-20 flex items-center gap-1 rounded-xl p-1">
        <button
          type="button"
          onClick={() => {
            setUserZoomed(true);
            setZoom((z) => clampZoom(z - 0.1));
          }}
          aria-label="缩小星图"
          className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[44px] text-center font-mono text-[11px] font-medium text-[var(--fg-primary)]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => {
            setUserZoomed(true);
            setZoom((z) => clampZoom(z + 0.1));
          }}
          aria-label="放大星图"
          className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
        <button
          type="button"
          onClick={() => {
            setUserZoomed(false);
            setZoom(fitZoom);
            setPan({ x: 0, y: 0 });
          }}
          title="自适应居中复位"
          aria-label="自适应居中复位"
          className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
