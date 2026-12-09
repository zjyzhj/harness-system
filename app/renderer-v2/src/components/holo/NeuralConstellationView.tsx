import React, { useMemo, useRef, useState } from "react";
import { Plus, Minus, Maximize2, Cpu, Radio, Minimize2, Sparkles } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import {
  buildDepartmentClusters,
  buildDelegationEdges,
  computeConstellationLayout,
  type ConstellationNodePos,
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

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const x1 = cx + Math.cos(startAngle) * r;
  const y1 = cy + Math.sin(startAngle) * r;
  const x2 = cx + Math.cos(endAngle) * r;
  const y2 = cy + Math.sin(endAngle) * r;
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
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

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [hoveredNode, setHoveredNode] = useState<ConstellationNodePos | null>(null);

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

  const nodeMap = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout.nodes]);
  const activeCount = bots.filter((b) => botStatuses[b.id]?.state === "running").length;
  const waitingCount = consents.length;

  const clampZoom = (z: number) => Math.max(0.55, Math.min(1.6, Number(z.toFixed(2))));

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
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

  const masterNode = layout.nodes.find((n) => n.ring === 0);
  const outerLinks = useMemo(() => {
    if (!masterNode) return [];
    return layout.nodes
      .filter((n) => n.ring === 3)
      .map((ext) => ({ id: `ext-${ext.id}`, from: masterNode, to: ext, color: ext.color }));
  }, [layout.nodes, masterNode]);

  const astrolabeR = layout.radii[1] + 58;

  return (
    <div
      className={`holo-dot-grid relative flex-1 overflow-hidden select-none ${panning ? "cursor-grabbing" : "cursor-grab"}`}
      onWheel={handleWheel}
      onMouseDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("[data-node-hit='true']")) return;
        setPanning(true);
        panRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
      }}
      onMouseMove={(e) => {
        if (!panning || !panRef.current) return;
        setPan({ x: panRef.current.px + (e.clientX - panRef.current.x), y: panRef.current.py + (e.clientY - panRef.current.y) });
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
            "radial-gradient(circle at 50% 47%, color-mix(in srgb, var(--holo-cyan) 18%, transparent) 0%, color-mix(in srgb, var(--holo-violet) 11%, transparent) 28%, transparent 64%)",
        }}
      />

      {/* 左上角全息星盘态势 HUD */}
      <div className="pointer-events-none absolute left-6 top-5 z-20 flex flex-col gap-2">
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
            </div>
            <div className="mt-1 flex items-center gap-3 text-[10.5px] text-[var(--fg-muted)]">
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
        <div className="absolute right-6 top-5 z-30 flex items-center gap-2.5">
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

      {/* 星盘核心舞台 */}
      <div className="flex h-full w-full items-center justify-center pb-16">
        <div
          className="relative transition-transform duration-75 ease-out"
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
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <radialGradient id="core-reactor-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--holo-cyan)" stopOpacity="0.28" />
                <stop offset="48%" stopColor="var(--holo-violet)" stopOpacity="0.1" />
                <stop offset="100%" stopColor="var(--holo-cyan)" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="radar-wedge-grad" x1="0" y1="0" x2="1" y2="0.4">
                <stop offset="0%" stopColor="var(--holo-cyan)" stopOpacity="0.2" />
                <stop offset="65%" stopColor="var(--holo-violet)" stopOpacity="0.05" />
                <stop offset="100%" stopColor="var(--holo-cyan)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="neural-conduit-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--holo-cyan)" stopOpacity="0.65" />
                <stop offset="50%" stopColor="var(--holo-violet)" stopOpacity="0.5" />
                <stop offset="100%" stopColor="var(--holo-emerald)" stopOpacity="0.65" />
              </linearGradient>
            </defs>

            {/* 中心反应堆体积光晕 */}
            <circle cx={layout.cx} cy={layout.cy} r={118} fill="url(#core-reactor-glow)" />

            {/* 十字精密校准准星线 */}
            <line
              x1={layout.cx - astrolabeR - 26}
              y1={layout.cy}
              x2={layout.cx + astrolabeR + 26}
              y2={layout.cy}
              stroke="var(--holo-orbit-stroke)"
              strokeOpacity="0.45"
              strokeDasharray="2 8"
            />
            <line
              x1={layout.cx}
              y1={layout.cy - astrolabeR - 18}
              x2={layout.cx}
              y2={layout.cy + astrolabeR + 18}
              stroke="var(--holo-orbit-stroke)"
              strokeOpacity="0.45"
              strokeDasharray="2 8"
            />

            {/* 旋转全息雷达扫描扇区 */}
            <g className="holo-radar-sweep" style={{ transformOrigin: `${layout.cx}px ${layout.cy}px` }}>
              <path
                d={`M ${layout.cx} ${layout.cy} L ${layout.cx + astrolabeR} ${layout.cy - 28} A ${astrolabeR} ${astrolabeR} 0 0 1 ${layout.cx + astrolabeR * 0.86} ${layout.cy + astrolabeR * 0.5} Z`}
                fill="url(#radar-wedge-grad)"
              />
            </g>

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
              const rIn = t.major ? astrolabeR - 8 : astrolabeR - 4;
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
                  strokeOpacity={t.major ? 0.45 : 0.18}
                  strokeWidth={t.major ? 1.3 : 0.8}
                />
              );
            })}
            {/* 四向方位角遥测读数（内嵌于星盘刻度环内侧，避开外环算力与渠道卫星舱） */}
            {[
              { label: "000° · CORE-N", x: layout.cx, y: layout.cy - astrolabeR - 10 },
              { label: "090° · BUS-E", x: layout.cx + astrolabeR - 42, y: layout.cy - 8 },
              { label: "180° · SYNC-S", x: layout.cx, y: layout.cy + astrolabeR + 18 },
              { label: "270° · MESH-W", x: layout.cx - astrolabeR + 44, y: layout.cy - 8 },
            ].map((m) => (
              <text
                key={m.label}
                x={m.x}
                y={m.y}
                textAnchor="middle"
                fill="var(--fg-muted)"
                fillOpacity="0.65"
                fontSize="9"
                fontFamily="SF Mono, ui-monospace, monospace"
              >
                {m.label}
              </text>
            ))}

            {/* 陀螺仪反向双旋引力轨道 */}
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={54}
              fill="none"
              stroke="var(--holo-cyan)"
              strokeOpacity="0.4"
              strokeWidth="1.2"
              strokeDasharray="14 8 3 8"
              className="holo-orbit-ring"
            />
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={64}
              fill="none"
              stroke="var(--holo-violet)"
              strokeOpacity="0.32"
              strokeWidth="1"
              strokeDasharray="6 10"
              className="holo-orbit-reverse"
            />
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={layout.radii[0]}
              fill="none"
              stroke="var(--holo-orbit-stroke)"
              strokeWidth="1.2"
            />
            <circle
              cx={layout.cx}
              cy={layout.cy}
              r={layout.radii[1]}
              fill="none"
              stroke="var(--holo-orbit-stroke)"
              strokeWidth="1.15"
              strokeDasharray="6 8"
              className="holo-orbit-reverse"
            />
            <ellipse
              cx={layout.cx}
              cy={layout.cy}
              rx={layout.outerRx}
              ry={layout.outerRy}
              fill="none"
              stroke="var(--holo-orbit-stroke)"
              strokeWidth="1.1"
              strokeDasharray="3 9"
            />

            {/* 部门星云能量弧与标题 */}
            {layout.deptArcs.map((arc) => {
              const arcPath = describeArc(layout.cx, layout.cy, layout.radii[1] + 24, arc.startAngle, arc.endAngle);
              const lx = layout.cx + Math.cos(arc.midAngle) * (layout.radii[1] + 40);
              const ly = layout.cy + Math.sin(arc.midAngle) * (layout.radii[1] + 40);
              return (
                <g key={arc.deptId}>
                  <path
                    d={arcPath}
                    fill="none"
                    stroke={arc.color}
                    strokeOpacity={arc.activeCount > 0 ? 0.8 : 0.38}
                    strokeWidth={arc.activeCount > 0 ? 3.5 : 2.2}
                    strokeLinecap="round"
                    filter="url(#holo-glow)"
                  />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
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

            {/* 外环算力/渠道全息光纤 + 持续心跳光子 */}
            {outerLinks.map((lk, idx) => {
              const mx = (lk.from.x + lk.to.x) / 2;
              const my = (lk.from.y + lk.to.y) / 2 - 22;
              const d = `M ${lk.from.x} ${lk.from.y} Q ${mx} ${my} ${lk.to.x} ${lk.to.y}`;
              return (
                <g key={lk.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={lk.color}
                    strokeOpacity="0.34"
                    strokeWidth="1.4"
                    strokeDasharray="4 6"
                  />
                  <circle r="2.6" fill={lk.color} filter="url(#holo-glow)" opacity="0.85">
                    <animateMotion dur={`${5.2 + idx * 0.9}s`} repeatCount="indefinite" path={d} />
                  </circle>
                </g>
              );
            })}

            {/* Bot 间光纤束 + 常驻呼吸同步光子（活跃态爆发双倍等离子脉冲） */}
            {edges.map((ed, idx) => {
              const a = nodeMap.get(ed.fromId);
              const b = nodeMap.get(ed.toId);
              if (!a || !b) return null;
              const mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.16;
              const my = (a.y + b.y) / 2 - (b.x - a.x) * 0.16;
              const d = `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
              const isEnergized = ed.live || a.pulse === "working" || b.pulse === "working" || b.pulse === "delegating";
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
                <g key={ed.id}>
                  {/* 底层柔光光晕轨 */}
                  <path
                    d={d}
                    fill="none"
                    stroke={photonColor}
                    strokeOpacity={isEnergized ? 0.28 : 0.1}
                    strokeWidth={isEnergized ? 5 : 3}
                  />
                  {/* 核心神经光纤 */}
                  <path
                    d={d}
                    fill="none"
                    stroke={strokeColor}
                    strokeOpacity={isEnergized ? 0.9 : 0.48}
                    strokeWidth={isEnergized ? 2.2 : 1.4}
                    className={isEnergized ? "holo-flow-stroke" : ""}
                  />
                  {/* 常驻同步神经光子 */}
                  <circle
                    r={isEnergized ? "3.8" : "2.4"}
                    fill={photonColor}
                    filter="url(#holo-glow)"
                    opacity={isEnergized ? 1 : 0.78}
                  >
                    <animateMotion
                      dur={ed.live ? "1.3s" : isEnergized ? "2.0s" : `${4.2 + (idx % 4) * 0.65}s`}
                      begin={`${(idx * 0.55).toFixed(2)}s`}
                      repeatCount="indefinite"
                      path={d}
                    />
                  </circle>
                </g>
              );
            })}
          </svg>

          {/* 3D 全息节点底座与交互层 */}
          {layout.nodes.map((node) => {
            if (node.kind === "bot" && node.bot) {
              const isCenter = node.ring === 0;
              return (
                <button
                  key={node.id}
                  type="button"
                  data-node-hit="true"
                  onMouseEnter={() => setHoveredNode(node)}
                  onMouseLeave={() => setHoveredNode((cur) => (cur?.id === node.id ? null : cur))}
                  onClick={() => handleNodeClick(node)}
                  style={{ left: node.x, top: node.y }}
                  className="group absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer transition-transform duration-200 hover:z-20 hover:scale-110"
                >
                  <div className="relative flex flex-col items-center">
                    {/* 节点底部全息能量托盘环 */}
                    <div
                      className="pointer-events-none absolute -inset-2.5 rounded-3xl opacity-55 blur-md transition-opacity group-hover:opacity-95"
                      style={{
                        background: `radial-gradient(circle, ${node.color}55 0%, transparent 70%)`,
                      }}
                    />
                    <div className="relative rounded-[30%] p-1 ring-1 ring-white/15 backdrop-blur-xs transition-all group-hover:ring-[var(--holo-cyan)]/60">
                      <BotEmblem bot={node.bot} size={isCenter ? "xl" : node.ring === 1 ? "lg" : "md"} pulse={node.pulse} />
                    </div>
                    <div className="mt-1.5 flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-popover)] px-2.5 py-0.5 shadow-md backdrop-blur-md">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: node.pulse === "idle" ? node.color : "#34d399" }}
                      />
                      <span className="max-w-[110px] truncate text-[11px] font-semibold text-[var(--fg-primary)]">
                        {node.label}
                      </span>
                    </div>
                  </div>
                </button>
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
                className="specular-card absolute flex -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 py-2 text-left transition-all hover:z-20 hover:scale-105"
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
                  <div className="whitespace-nowrap text-[11.5px] font-semibold text-[var(--fg-primary)]">{node.label}</div>
                  {node.sub && <div className="whitespace-nowrap font-mono text-[9.5px] text-[var(--fg-muted)]">{node.sub}</div>}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 悬停节点微信息卡 */}
      {hoveredNode && (
        <div className="craft-float anim-enter pointer-events-none absolute bottom-20 left-6 z-30 w-64 rounded-2xl p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--fg-primary)]">{hoveredNode.label}</span>
            <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
              {hoveredNode.kind === "bot" ? (hoveredNode.bot?.section || "CORE HUB") : hoveredNode.kind === "env" ? "COMPUTE" : "CHANNEL"}
            </span>
          </div>
          {hoveredNode.sub && <p className="mt-1 text-[11px] text-[var(--fg-secondary)]">{hoveredNode.sub}</p>}
          {hoveredNode.bot?.model && (
            <div className="mt-2 font-mono text-[10.5px] text-[var(--fg-muted)]">MODEL · {hoveredNode.bot.model}</div>
          )}
          <div className="mt-2 text-[10.5px] font-medium text-[var(--accent)]">点击切入指挥 →</div>
        </div>
      )}

      {/* 右下角缩放控制器 */}
      <div className="specular-card absolute bottom-5 right-6 z-20 flex items-center gap-1 rounded-xl p-1">
        <button
          type="button"
          onClick={() => setZoom((z) => clampZoom(z - 0.1))}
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
          onClick={() => setZoom((z) => clampZoom(z + 0.1))}
          aria-label="放大星图"
          className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          title="居中复位"
          aria-label="复位星图"
          className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
