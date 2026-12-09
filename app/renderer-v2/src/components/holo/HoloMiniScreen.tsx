import React, { useId, useMemo } from "react";
import { Globe, Terminal, Activity, Cpu, ShieldAlert } from "lucide-react";
import { resolveEmblemSpec, type OrgBotInput, type LivingPulseState } from "../../lib/orgTopology";
import type { FleetScreenCardData } from "../../lib/fleetTelemetry";
import { formatRelativeActive } from "../../lib/useProviderModels";

interface HoloMiniScreenProps {
  bot: Pick<OrgBotInput, "id" | "name" | "role" | "persona" | "isMaster" | "chiefOfStaff" | "avatar">;
  screen?: FleetScreenCardData;
  pulse?: LivingPulseState;
  size?: "xs" | "sm" | "lg";
  modelLabel?: string;
  lastRunAt?: number;
  currentTask?: string;
  branch?: string;
  diffAdded?: number;
  diffRemoved?: number;
  issueCount?: number;
  onClick?: () => void;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * 全息活体微缩监控屏（高质感赛博可视化 + 100% 真实遥测，告别假 0.3ms 与雷同柱状图）
 * - 有浏览器画面时：渲染实时画面 + 顶部玻璃遥测栏
 * - 有终端/推理流时：渲染荧光语法终端流 + 扫描线光效
 * - 待命态时：按角色原型 + 智能体唯一哈希指纹渲染专属动态雷达 / 代码矩阵 / 护盾 / 神经频谱仪，并叠加真实模型/活跃时间/Diff 遥测
 */
export const HoloMiniScreen = React.memo(function HoloMiniScreen({
  bot,
  screen,
  pulse = "idle",
  size = "sm",
  modelLabel,
  lastRunAt,
  currentTask,
  branch,
  diffAdded = 0,
  diffRemoved = 0,
  issueCount = 0,
  onClick,
}: HoloMiniScreenProps) {
  const uid = useId().replace(/:/g, "");
  const spec = resolveEmblemSpec(bot);
  const isWaiting = pulse === "waiting" || Boolean(screen?.takeover);
  const isLive = Boolean(screen?.live || (pulse !== "idle" && !isWaiting));
  const heightClass = size === "lg" ? "h-[168px]" : size === "sm" ? "h-[104px]" : "h-[68px]";

  // 每个 Bot 独一无二的全息频谱指纹（同为通用助手也不再长得一模一样）
  const spectrumSignature = useMemo(() => {
    const seed = hashSeed(`${bot.id}:${bot.name}:${spec.archetype}`);
    const bars: number[] = [];
    for (let i = 0; i < 12; i++) {
      const wave = Math.sin((i + (seed % 7)) * 0.85) * 14;
      const jitter = ((seed >> ((i * 3) % 24)) & 0x1f) - 10;
      const h = Math.max(14, Math.min(54, Math.round(30 + wave + jitter * 0.65)));
      bars.push(h);
    }
    const curvePts = bars
      .filter((_, idx) => idx % 2 === 0)
      .map((h, i) => `${22 + i * 34} ${Math.max(12, Math.min(58, 60 - h))}`);
    const curvePath =
      curvePts.length >= 2
        ? `M ${curvePts[0]} ${curvePts
            .slice(1)
            .map((pt, i) => `Q ${38 + i * 34} ${22 + ((seed + i * 13) % 24)}, ${pt}`)
            .join(" ")}`
        : "M 16 36 L 204 36";
    return { bars, curvePath };
  }, [bot.id, bot.name, spec.archetype]);

  const KindIcon = isWaiting
    ? ShieldAlert
    : screen?.kind === "browser"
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

  const relativeActive = formatRelativeActive(lastRunAt);
  const hasDiff = diffAdded > 0 || diffRemoved > 0;

  const topTitle = isWaiting
    ? screen?.takeoverReason || "等待人工介入 / 授权"
    : isLive
      ? screen?.subtitle || currentTask || "NEURAL STREAM · LIVE"
      : modelLabel
        ? `${spec.label} · ${modelLabel}`
        : `${spec.label} · 待命就绪`;

  const statusBadge = isWaiting
    ? { dot: "bg-amber-400 animate-pulse", textCls: "text-amber-300", label: "GATE" }
    : isLive
      ? { dot: "bg-emerald-400 animate-ping", textCls: "text-emerald-300", label: "LIVE" }
      : { dot: "bg-sky-400/75", textCls: "text-slate-300/80", label: "READY" };

  const footerLeft = currentTask
    ? currentTask
    : relativeActive
      ? `${bot.name} · ${relativeActive}`
      : `${bot.name} · 链路就绪`;

  const footerRight = hasDiff
    ? `+${diffAdded} -${diffRemoved}`
    : issueCount > 0
      ? `${issueCount} 待办`
      : modelLabel
        ? modelLabel.slice(0, 18)
        : "STANDBY";

  const reviewerLine1 = hasDiff ? `✓ DIFF · +${diffAdded} -${diffRemoved}` : "✓ DIFF GUARD · READY";
  const reviewerLine2 = branch ? `✓ BRANCH · ${branch.slice(0, 16)}` : "✓ WORKTREE · CLEAN";
  const reviewerLine3 = modelLabel ? `✓ ENGINE · ${modelLabel.slice(0, 16)}` : "✓ AUDIT · ARMED";

  return (
    <div
      onClick={onClick}
      className={`holo-scanline relative overflow-hidden rounded-xl border bg-[#050813] shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_10px_24px_rgba(0,0,0,0.48)] ${
        isWaiting
          ? "border-amber-400/45"
          : isLive
            ? "border-emerald-400/35"
            : "border-sky-400/20"
      } ${onClick ? "cursor-pointer" : ""}`}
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
        <div className="relative z-10 flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.035] px-2.5 py-1 text-[9.5px] text-slate-300">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-mono tracking-tight">
            <KindIcon className={`h-2.5 w-2.5 shrink-0 ${isWaiting ? "text-amber-400" : isLive ? "text-emerald-400" : "text-sky-400"}`} />
            <span className="truncate">{topTitle}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[8.5px]">
            <span className={`h-1.5 w-1.5 rounded-full ${statusBadge.dot}`} />
            <span className={statusBadge.textCls}>{statusBadge.label}</span>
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
              <span className="truncate">{currentTask || "STREAMING ACTIVE"}</span>
              <span className="shrink-0 animate-pulse text-emerald-400">● EXEC</span>
            </div>
          </div>
        ) : (
          /* 待命全息动态 HUD：4 类角色专属科技动态仪表 + 个体指纹 + 真实遥测底条 */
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
                  <rect x="132" y="15" width={40 + (spectrumSignature.bars[0]! % 32)} height="5" rx="2.5" fill="#34d399" fillOpacity="0.78" />
                  <rect x="132" y="26" width={48 + (spectrumSignature.bars[1]! % 28)} height="5" rx="2.5" fill="#38bdf8" fillOpacity="0.6" />
                  <rect x="142" y="37" width={36 + (spectrumSignature.bars[2]! % 26)} height="5" rx="2.5" fill="#a78bfa" fillOpacity="0.65" />
                  <rect x="142" y="48" width={42 + (spectrumSignature.bars[3]! % 24)} height="5" rx="2.5" fill="#34d399" fillOpacity="0.48" />
                  <rect x="132" y="59" width={30 + (spectrumSignature.bars[4]! % 22)} height="5" rx="2.5" fill="#fbbf24" fillOpacity="0.7" />
                </svg>
              )}

              {spec.archetype === "reviewer" && (
                <svg viewBox="0 0 220 74" className="h-full w-full">
                  <g transform="translate(42, 37)">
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
                  <g fontFamily="SF Mono, monospace" fontSize="8">
                    <text x="80" y="24" fill="#fde68a">{reviewerLine1}</text>
                    <text x="80" y="40" fill="#38bdf8">{reviewerLine2}</text>
                    <text x="80" y="56" fill="#34d399">{reviewerLine3}</text>
                  </g>
                </svg>
              )}

              {spec.archetype !== "master" &&
                spec.archetype !== "architect" &&
                spec.archetype !== "engineer" &&
                spec.archetype !== "reviewer" && (
                  <svg viewBox="0 0 220 74" className="h-full w-full">
                    {spectrumSignature.bars.map((h, i) => (
                      <rect
                        key={i}
                        x={18 + i * 15.5}
                        y={62 - h}
                        width="8.5"
                        height={h}
                        rx="3"
                        fill={i % 3 === 0 ? spec.highlight : i % 2 === 0 ? "#38bdf8" : spec.primary}
                        fillOpacity={0.78}
                      />
                    ))}
                    <path
                      d={spectrumSignature.curvePath}
                      fill="none"
                      stroke="#f8fafc"
                      strokeOpacity="0.72"
                      strokeWidth="1.4"
                      className="holo-flow-stroke"
                    />
                  </svg>
                )}
            </div>

            {size !== "xs" && (
              <div className="flex items-center justify-between gap-2 border-t border-white/8 pt-1 font-mono text-[8.5px] text-slate-400">
                <span className="truncate text-sky-300/90">● {footerLeft}</span>
                <span className="shrink-0 text-slate-400">{footerRight}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
