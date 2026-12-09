import React, { useMemo, useState } from "react";
import { Building2, Cpu, Radio, Monitor, Upload, Sparkles, Activity } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import { InlineApprovalGate } from "./InlineApprovalGate";
import { HoloMiniScreen } from "./HoloMiniScreen";
import { buildDepartmentClusters, resolveLivingPulse } from "../../lib/orgTopology";
import { useLiveFleetScreens } from "../../lib/useLiveFleetScreens";
import { getBridge } from "../../lib/bridge";
import { playSound } from "../../lib/soundscape";

interface IsometricGlassStudioProps {
  externalNodes: Array<{ id: string; kind: "env" | "channel"; label: string; sub?: string; color?: string }>;
}

const ROOM_ACCENTS = [
  { border: "border-sky-400/35", glow: "from-sky-500/20 via-blue-500/8 to-transparent", neon: "#38bdf8" },
  { border: "border-emerald-400/35", glow: "from-emerald-500/20 via-teal-500/8 to-transparent", neon: "#34d399" },
  { border: "border-violet-400/35", glow: "from-violet-500/20 via-purple-500/8 to-transparent", neon: "#a78bfa" },
  { border: "border-amber-400/35", glow: "from-amber-500/20 via-orange-500/8 to-transparent", neon: "#fbbf24" },
  { border: "border-pink-400/35", glow: "from-pink-500/20 via-rose-500/8 to-transparent", neon: "#f472b6" },
];

/**
 * 视图 ③：2.5D 赛博厚玻璃数字总部（Spatial Cyber-Glass Campus）
 * 厚石英玻璃实验室地台 + 地板发光光纤总线 + 全息动态工位微屏 + 算力核心反应堆与全渠道神经网关。
 */
export function IsometricGlassStudio({ externalNodes }: IsometricGlassStudioProps) {
  const bots = useAppStore((s) => s.bots);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const b2bRelays = useAppStore((s) => s.b2bRelays);
  const missionDispatch = useAppStore((s) => s.missionDispatch);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const setSpace = useAppStore((s) => s.setSpace);
  const pushToast = useAppStore((s) => s.pushToast);

  const [showScreens, setShowScreens] = useState(true);
  const [tilt, setTilt] = useState(true);
  const [dropRoomId, setDropRoomId] = useState<string | null>(null);

  const fleetScreens = useLiveFleetScreens(showScreens);
  const clusters = useMemo(
    () => buildDepartmentClusters(bots, botStatuses, consents),
    [bots, botStatuses, consents],
  );

  const envNodes = externalNodes.filter((n) => n.kind === "env");
  const channelNodes = externalNodes.filter((n) => n.kind === "channel");

  const handleRoomDrop = async (e: React.DragEvent, roomName: string, leadBotId?: string) => {
    e.preventDefault();
    setDropRoomId(null);
    if (!e.dataTransfer.files?.length || !leadBotId) return;
    const api = getBridge();
    const atts: Array<{ type: "image" | "file"; path?: string; name: string }> = [];
    for (let i = 0; i < Math.min(e.dataTransfer.files.length, 10); i++) {
      const f = e.dataTransfer.files[i]!;
      const p = api?.files?.pathOf?.(f) || (f as unknown as { path?: string }).path || undefined;
      atts.push({ type: f.type.startsWith("image/") ? "image" : "file", path: p, name: f.name });
    }
    playSound("dispatch", soundEnabled);
    await selectBot(leadBotId);
    await sendMessage(`【${roomName} 实验室投递】请处理拖入的 ${atts.length} 个文件：${atts.map((a) => a.name).join("、")}`, {
      attachments: atts,
    });
    pushToast({ tone: "success", title: `已向「${roomName}」实验室投递文件` });
  };

  return (
    <div
      className={`holo-dot-grid relative flex-1 overflow-y-auto overflow-x-hidden ${
        missionDispatch ? "pb-80" : "pb-36"
      }`}
    >
      {/* 顶部控制条（独立磨砂顶栏，滚动时下方舱室从底边穿过，不与按钮重叠遮挡） */}
      <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/88 px-6 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 text-[var(--holo-cyan)] ring-1 ring-sky-400/30">
            <Building2 className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
              <span>2.5D 赛博玻璃数字总部</span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                SPATIAL HQ
              </span>
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">厚玻璃实验室地台 · 拖入文件到任意舱室即可触发协同派工</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              playSound("tick", soundEnabled);
              setTilt((v) => !v);
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
              tilt ? "btn-apex-primary" : "specular-card text-[var(--fg-secondary)]"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {tilt ? "2.5D 空间透视" : "正交俯视"}
          </button>
          <button
            type="button"
            onClick={() => {
              playSound("tick", soundEnabled);
              setShowScreens((v) => !v);
            }}
            className={`specular-card inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium ${
              showScreens ? "border-emerald-400/45 text-emerald-400" : "text-[var(--fg-secondary)]"
            }`}
          >
            <Monitor className="h-3.5 w-3.5" />
            全息微屏 {showScreens ? "ON" : "OFF"}
          </button>
        </div>
      </div>

      {/* 2.5D 建筑空间舞台（扁平透视合成，避免 preserve-3d + backdrop-blur 导致的 3D 命中测试失效） */}
      <div className="relative mx-auto max-w-6xl px-8 pt-6" style={{ perspective: "2000px" }}>
        <div
          className="relative grid grid-cols-1 gap-7 transition-transform duration-500 ease-out lg:grid-cols-12"
          style={{
            transform: tilt ? "rotateX(4deg) rotateY(-1.5deg)" : "none",
            transformOrigin: "50% 0%",
          }}
        >
          {/* 地板发光 PCB 光纤总线（把左侧玻璃实验室与右侧算力反应堆/全渠道网关连通） */}
          <svg
            viewBox="0 0 1100 420"
            className="pointer-events-none absolute inset-0 -z-10 hidden h-full w-full overflow-visible lg:block"
          >
            <defs>
              <linearGradient id="hq-bus-cyan" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.12" />
                <stop offset="60%" stopColor="#38bdf8" stopOpacity="0.58" />
                <stop offset="100%" stopColor="#34d399" stopOpacity="0.72" />
              </linearGradient>
              <linearGradient id="hq-bus-violet" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.12" />
                <stop offset="60%" stopColor="#a78bfa" stopOpacity="0.58" />
                <stop offset="100%" stopColor="#c084fc" stopOpacity="0.72" />
              </linearGradient>
            </defs>
            {/* 通往算力机房总线 */}
            <path
              id="bus-compute"
              d="M 680 120 L 785 120 L 810 95 L 860 95"
              fill="none"
              stroke="url(#hq-bus-cyan)"
              strokeWidth="2.2"
              strokeDasharray="6 6"
              className="holo-flow-stroke"
            />
            <circle r="3.6" fill="#38bdf8">
              <animateMotion dur="2.6s" repeatCount="indefinite" path="M 680 120 L 785 120 L 810 95 L 860 95" />
            </circle>

            {/* 通往全渠道网关总线 */}
            <path
              id="bus-channel"
              d="M 680 275 L 785 275 L 815 305 L 860 305"
              fill="none"
              stroke="url(#hq-bus-violet)"
              strokeWidth="2.2"
              strokeDasharray="6 6"
              className="holo-flow-stroke"
            />
            <circle r="3.6" fill="#a78bfa">
              <animateMotion dur="3.1s" repeatCount="indefinite" path="M 680 275 L 785 275 L 815 305 L 860 305" />
            </circle>
          </svg>

          {/* 左侧 9 列：各部门厚玻璃实验室舱室 */}
          <div className={`grid grid-cols-1 gap-6 lg:col-span-9 ${clusters.length === 1 ? "md:grid-cols-1" : "md:grid-cols-2"}`}>
            {clusters.map((room, rIdx) => {
              const accent = ROOM_ACCENTS[rIdx % ROOM_ACCENTS.length]!;
              const leadId = room.leadBotId || room.bots[0]?.id;
              const isDrop = dropRoomId === room.id;

              return (
                <section
                  key={room.id}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes("Files")) {
                      e.preventDefault();
                      setDropRoomId(room.id);
                    }
                  }}
                  onDragLeave={() => setDropRoomId((cur) => (cur === room.id ? null : cur))}
                  onDrop={(e) => void handleRoomDrop(e, room.name, leadId)}
                  className={`iso-glass-slab relative overflow-hidden rounded-[30px] border bg-gradient-to-br bg-[var(--bg-surface)]/80 p-5 backdrop-blur-2xl transition-colors duration-300 ${accent.border} ${accent.glow} ${
                    isDrop ? "scale-[1.01] ring-2 ring-sky-400" : ""
                  }`}
                >
                  {/* 顶部全息激光灯带 */}
                  <div
                    className="pointer-events-none absolute inset-x-10 top-0 h-[2px]"
                    style={{
                      background: `linear-gradient(90deg, transparent, ${accent.neon}, transparent)`,
                    }}
                  />

                  {/* 建筑全息坐标网格底纹 */}
                  <div
                    className="pointer-events-none absolute inset-0 opacity-30"
                    style={{
                      backgroundImage:
                        "linear-gradient(to right, var(--bg-grid-line) 1px, transparent 1px), linear-gradient(to bottom, var(--bg-grid-line) 1px, transparent 1px)",
                      backgroundSize: "24px 24px",
                    }}
                  />

                  {/* 舱室铭牌与状态反应堆灯 */}
                  <div className="relative z-10 mb-4 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          room.waitingCount > 0
                            ? "bg-amber-400 pulse-waiting"
                            : room.activeCount > 0
                              ? "bg-emerald-400 pulse-working"
                              : "bg-sky-400 shadow-[0_0_8px_#38bdf8]"
                        }`}
                      />
                      <h3 className="text-sm font-semibold tracking-tight text-[var(--fg-primary)]">{room.name}</h3>
                    </div>
                    <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-popover)] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--accent)]">
                      {room.activeCount > 0 ? `${room.activeCount}/${room.bots.length} ACTIVE` : `${room.bots.length} PODS`}
                    </span>
                  </div>

                  {isDrop && (
                    <div className="relative z-10 mb-3 flex items-center justify-center gap-1.5 rounded-2xl bg-sky-500/20 py-2 text-xs font-medium text-sky-300">
                      <Upload className="h-4 w-4" />
                      松手将文件投递给「{room.name}」
                    </div>
                  )}

                  {/* 舱室内全息工位阵列 */}
                  <div
                    className={`relative z-10 grid grid-cols-1 gap-3.5 ${
                      clusters.length === 1 && room.bots.length >= 3 ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2"
                    }`}
                  >
                    {room.bots.map((bot) => {
                      const pulse = resolveLivingPulse(bot.id, botStatuses, consents, b2bRelays);
                      const screen = fleetScreens[bot.id];
                      const botConsent = consents.find((c) => c.botId === bot.id);
                      const hasIntervention = Boolean(botConsent || screen?.takeover);
                      return (
                        <div
                          key={bot.id}
                          data-no-lift={hasIntervention ? "true" : undefined}
                          onClick={(e) => {
                            if ((e.target as HTMLElement | null)?.closest("[data-canvas-interactive='true']")) return;
                            playSound("tick", soundEnabled);
                            void selectBot(bot.id);
                          }}
                          className={`specular-card group cursor-pointer rounded-2xl p-3 ${
                            hasIntervention ? "border-amber-500/45" : ""
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <BotEmblem bot={bot} size="sm" pulse={pulse} />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-semibold text-[var(--fg-primary)]">{bot.name}</div>
                              <div className="truncate text-[10.5px] text-[var(--fg-muted)]">
                                {botStatuses[bot.id]?.currentTask || bot.role || "智能工位"}
                              </div>
                            </div>
                          </div>

                          {/* 专属全息活体显示器（零死黑框） */}
                          {showScreens && (
                            <div className="mt-2.5">
                              <HoloMiniScreen bot={bot} screen={screen} pulse={pulse} size="xs" />
                            </div>
                          )}

                          <InlineApprovalGate
                            botId={bot.id}
                            consent={botConsent}
                            takeover={screen?.takeover}
                            takeoverReason={screen?.takeoverReason}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          {/* 右侧 3 列：算力核心反应堆 + 全渠道神经网关 */}
          <div className="flex flex-col gap-6 lg:col-span-3">
            {/* 算力核心反应堆 */}
            <div className="iso-glass-slab specular-card rounded-[28px] p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
                  <Cpu className="h-4 w-4 text-sky-400" />
                  算力核心机房
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-emerald-400">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 pulse-working" />
                  ONLINE
                </span>
              </div>

              {/* 8 通道神经算力核心负载矩阵条 */}
              <div className="mb-3 rounded-xl border border-sky-400/20 bg-[#050813] p-2.5">
                <div className="mb-1.5 flex items-center justify-between font-mono text-[9px] text-sky-300/80">
                  <span>ANE · GPU · UNIFIED BUS</span>
                  <span>0.3ms</span>
                </div>
                <div className="grid grid-cols-8 gap-1">
                  {[62, 78, 48, 86, 54, 70, 92, 64].map((pct, idx) => (
                    <div key={idx} className="flex h-8 items-end rounded bg-white/5 p-0.5">
                      <div
                        className="w-full rounded-xs bg-gradient-to-t from-sky-500 to-emerald-300"
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {(envNodes.length
                  ? envNodes
                  : [{ id: "local", kind: "env" as const, label: "这台电脑", sub: "Apple Silicon 本机", color: "#0ea5e9" }]
                ).map((env) => (
                  <button
                    key={env.id}
                    type="button"
                    onClick={() => setSpace("capabilities", "compute")}
                    className="flex w-full cursor-pointer items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-3 py-2.5 text-left transition-colors hover:border-[var(--accent)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--fg-primary)]">{env.label}</div>
                      <div className="truncate font-mono text-[10px] text-[var(--fg-muted)]">{env.sub || "本机算力"}</div>
                    </div>
                    <Activity className="h-4 w-4 shrink-0 text-emerald-400" />
                  </button>
                ))}
              </div>
            </div>

            {/* 全渠道神经网关 */}
            <div className="iso-glass-slab specular-card rounded-[28px] p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
                  <Radio className="h-4 w-4 text-violet-400" />
                  全渠道神经网关
                </span>
                <span className="font-mono text-[9.5px] text-violet-400">DUPLEX</span>
              </div>
              <div className="space-y-2">
                {(channelNodes.length
                  ? channelNodes
                  : [
                      { id: "ch-1", kind: "channel" as const, label: "MCP / 应用坞", sub: "外部工具直连", color: "#8b5cf6" },
                      { id: "ch-2", kind: "channel" as const, label: "飞书 / Discord / Slack", sub: "双向神经桥接", color: "#6366f1" },
                    ]
                ).map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() =>
                      setSpace(
                        /飞书|discord|slack|群聊|渠道/i.test(ch.label) ? "automation" : "capabilities",
                        /飞书|discord|slack|群聊|渠道/i.test(ch.label) ? "channels" : "mcp",
                      )
                    }
                    className="flex w-full cursor-pointer items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-3 py-2.5 text-left transition-colors hover:border-[var(--accent)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--fg-primary)]">{ch.label}</div>
                      <div className="truncate font-mono text-[10px] text-[var(--fg-muted)]">{ch.sub || "外部通道"}</div>
                    </div>
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full shadow-[0_0_8px_#a78bfa]"
                      style={{ backgroundColor: ch.color || "#a78bfa" }}
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
