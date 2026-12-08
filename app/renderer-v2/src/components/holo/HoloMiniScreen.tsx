import React, { useId } from "react";
import { Globe, Terminal, Activity, Cpu } from "lucide-react";
import { resolveEmblemSpec, type OrgBotInput, type LivingPulseState } from "../../lib/orgTopology";
import type { FleetScreenCardData } from "../../lib/fleetTelemetry";

interface HoloMiniScreenProps {
  bot: Pick<OrgBotInput, "id" | "name" | "role" | "persona" | "isMaster" | "chiefOfStaff" | "avatar">;
  screen?: FleetScreenCardData;
  pulse?: LivingPulseState;
  size?: "xs" | "sm" | "lg";
  onClick?: () => void;
}

/**
 * 全息活体微缩监控屏（彻底告别死黑空框）
 * - 有浏览器画面时：渲染实时画面 + 顶部玻璃遥测栏
 * - 有终端/推理流时：渲染荧光语法终端流 + 扫描线光效
 * - 待命态时：按角色原型渲染专属全息动态雷达 / 代码矩阵 / 护盾扫描 / 神经频谱仪 HUD
 */
export function HoloMiniScreen({
  bot,
  screen,
  pulse = "idle",
  size = "sm",
  onClick,
}: HoloMiniScreenProps) {
  const uid = useId().replace(/:/g, "");
  const spec = resolveEmblemSpec(bot);
  const isLive = Boolean(screen?.live || pulse !== "idle");
  const heightClass = size === "lg" ? "h-[168px]" : size === "sm" ? "h-[104px]" : "h-[68px]";

  const KindIcon =
    screen?.kind === "browser"
      ? Globe
      : screen?.kind === "terminal"
        ? Terminal
        : isLive
          ? Activity
          : Cpu;

  const hasCustomTerminal =
    Boolean(screen?.live) &&
    Array.isArray(screen?.terminalLines) &&
    screen.terminalLines.length > 0;

  return (
    <div
      onClick={onClick}
      className={`holo-scanline relative overflow-hidden rounded-xl border border-sky-400/20 bg-[#050813] shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_10px_24px_rgba(0,0,0,0.48)] ${
        onClick ? "cursor-pointer" : ""
      }`}
    >
      {/* 屏幕背景精密微网格与角色色彩底部辉光 */}
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          backgroundImage:
            `radial-gradient(ellipse 85% 70% at 50% 105%, ${spec.primary}55, transparent 72%), ` +
            "linear-gradient(to right, rgba(56,189,248,0.075) 1px, transparent 1px), " +
            "linear-gradient(to bottom, rgba(56,189,248,0.075) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 16px 16px, 16px 16px",
        }}
      />

      {/* 顶部微缩 HUD 遥测条 */}
      {size !== "xs" && (
        <div className="relative z-10 flex items-center justify-between border-b border-white/10 bg-white/[0.035] px-2.5 py-1 text-[9.5px] text-slate-300">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-mono tracking-tight">
            <KindIcon className="h-2.5 w-2.5 shrink-0 text-sky-400" />
            <span className="truncate">
              {isLive ? screen?.subtitle || "NEURAL STREAM · LIVE" : `${spec.label} · 实时遥测`}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[8.5px]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isLive ? "animate-ping bg-emerald-400" : "bg-sky-400/85"
              }`}
            />
            <span className={isLive ? "text-emerald-300" : "text-sky-300/85"}>
              {isLive ? "LIVE" : "SYNC"}
            </span>
          </span>
        </div>
      )}

      {/* 主画面区 */}
      <div className={`relative z-10 w-full ${heightClass}`}>
        {screen?.screenshotUrl ? (
          <img src={screen.screenshotUrl} alt={bot.name} className="h-full w-full object-cover" />
        ) : hasCustomTerminal ? (
          <div className="flex h-full flex-col justify-between p-2.5 font-mono text-[10px] leading-relaxed text-emerald-300">
            <div className="space-y-0.5 overflow-hidden">
              {(screen?.terminalLines ?? []).slice(size === "lg" ? -6 : -4).map((line, idx) => (
                <div key={idx} className="truncate drop-shadow-[0_0_6px_rgba(52,211,153,0.35)]">
                  <span className="mr-1.5 text-sky-400/80">›</span>
                  {line}
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-white/8 pt-1 text-[8.5px] text-sky-300/75">
              <span>STREAMING ACTIVE</span>
              <span className="animate-pulse text-emerald-400">● EXEC</span>
            </div>
          </div>
        ) : (
          /* 待命全息动态 HUD：4 类角色专属科技动态仪表 */
          <div className="flex h-full flex-col justify-between p-2">
            <div className="relative flex flex-1 items-center justify-center overflow-hidden">
              {(spec.archetype === "master" || spec.archetype === "architect") && (
                <svg viewBox="0 0 220 74" className="h-full w-full overflow-visible">
                  <defs>
                    <linearGradient id={`radar-${uid}`} x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor={spec.highlight} stopOpacity="0.52" />
                      <stop offset="100%" stopColor={spec.primary} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <g transform="translate(46, 37)">
                    <circle r="26" fill="none" stroke="rgba(56,189,248,0.3)" strokeWidth="1" />
                    <circle r="17" fill="none" stroke="rgba(56,189,248,0.22)" strokeWidth="0.9" strokeDasharray="2 3" />
                    <line x1="-28" y1="0" x2="28" y2="0" stroke="rgba(56,189,248,0.18)" strokeWidth="0.8" />
                    <line x1="0" y1="-28" x2="0" y2="28" stroke="rgba(56,189,248,0.18)" strokeWidth="0.8" />
                    <path d="M 0 0 L 24 -10 A 26 26 0 0 1 26 4 Z" fill={`url(#radar-${uid})`} className="holo-radar-sweep" />
                    <circle r="3" fill={spec.highlight} />
                  </g>
                  <path
                    d="M 92 38 Q 106 15, 120 37 T 148 37 T 176 37 T 206 37"
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.6"
                    strokeOpacity="0.9"
                    className="holo-flow-stroke"
                  />
                  <path
                    d="M 92 42 Q 106 58, 120 39 T 148 39 T 176 39 T 206 39"
                    fill="none"
                    stroke="#a78bfa"
                    strokeWidth="1.2"
                    strokeOpacity="0.62"
                  />
                </svg>
              )}

              {spec.archetype === "engineer" && (
                <svg viewBox="0 0 220 74" className="h-full w-full">
                  <g stroke="#34d399" strokeWidth="1.5" fill="none">
                    <path d="M 18 54 L 46 54 C 58 54, 62 22, 76 22 L 112 22" strokeOpacity="0.85" className="holo-flow-stroke" />
                    <path d="M 46 54 L 112 54" stroke="#38bdf8" strokeOpacity="0.5" />
                  </g>
                  <circle cx="18" cy="54" r="3.2" fill="#38bdf8" />
                  <circle cx="46" cy="54" r="3.2" fill="#34d399" />
                  <circle cx="76" cy="22" r="3.2" fill="#34d399" />
                  <circle cx="112" cy="22" r="3.5" fill="#6ee7b7" />
                  <rect x="132" y="15" width="54" height="5" rx="2.5" fill="#34d399" fillOpacity="0.78" />
                  <rect x="132" y="26" width="72" height="5" rx="2.5" fill="#38bdf8" fillOpacity="0.6" />
                  <rect x="142" y="37" width="46" height="5" rx="2.5" fill="#a78bfa" fillOpacity="0.65" />
                  <rect x="142" y="48" width="62" height="5" rx="2.5" fill="#34d399" fillOpacity="0.48" />
                  <rect x="132" y="59" width="36" height="5" rx="2.5" fill="#fbbf24" fillOpacity="0.7" />
                </svg>
              )}

              {spec.archetype === "reviewer" && (
                <svg viewBox="0 0 220 74" className="h-full w-full">
                  <g transform="translate(44, 37)">
                    <polygon
                      points="0,-25 22,-12 22,12 0,25 -22,12 -22,-12"
                      fill="rgba(251,191,36,0.12)"
                      stroke="#fbbf24"
                      strokeOpacity="0.8"
                      strokeWidth="1.4"
                    />
                    <polygon
                      points="0,-15 13,-7.5 13,7.5 0,15 -13,7.5 -13,-7.5"
                      fill="none"
                      stroke="#38bdf8"
                      strokeOpacity="0.5"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                      className="holo-orbit-ring"
                    />
                    <path d="M -6 1 L -1.5 5.5 L 7.5 -4.5" fill="none" stroke="#fde68a" strokeWidth="2.2" strokeLinecap="round" />
                  </g>
                  <g fontFamily="SF Mono, monospace" fontSize="8.5">
                    <text x="88" y="24" fill="#fde68a">✓ AST GUARD · ARMED</text>
                    <text x="88" y="40" fill="#38bdf8">✓ BLAST RADIUS · L0</text>
                    <text x="88" y="56" fill="#34d399">✓ DIFF SNAPSHOT · ON</text>
                  </g>
                </svg>
              )}

              {spec.archetype !== "master" &&
                spec.archetype !== "architect" &&
                spec.archetype !== "engineer" &&
                spec.archetype !== "reviewer" && (
                  <svg viewBox="0 0 220 74" className="h-full w-full">
                    {[18, 32, 46, 26, 52, 38, 22, 48, 34, 28, 42, 20].map((h, i) => (
                      <rect
                        key={i}
                        x={18 + i * 15.5}
                        y={62 - h}
                        width="8.5"
                        height={h}
                        rx="3"
                        fill={i % 3 === 0 ? spec.highlight : i % 2 === 0 ? "#38bdf8" : spec.primary}
                        fillOpacity={0.76}
                      />
                    ))}
                    <path
                      d="M 16 36 C 56 12, 96 60, 136 28 C 166 10, 188 48, 206 30"
                      fill="none"
                      stroke="#f8fafc"
                      strokeOpacity="0.7"
                      strokeWidth="1.4"
                      className="holo-flow-stroke"
                    />
                  </svg>
                )}
            </div>

            {size !== "xs" && (
              <div className="flex items-center justify-between border-t border-white/8 pt-1 font-mono text-[8.5px] text-slate-400">
                <span className="truncate text-sky-300/90">● {bot.name} · 神经链路就绪</span>
                <span className="shrink-0 text-slate-500">0.3ms</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
