import React, { useId } from "react";
import { Crown } from "lucide-react";
import type { BotItem } from "../store/appStore";
import { resolveEmblemSpec, type EmblemArchetype, type LivingPulseState } from "../lib/orgTopology";

interface BotEmblemProps {
  bot: Pick<BotItem, "id" | "name" | "role" | "persona" | "isMaster" | "chiefOfStaff" | "avatar">;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  pulse?: LivingPulseState;
  showCrown?: boolean;
  className?: string;
}

const SIZE_PX: Record<NonNullable<BotEmblemProps["size"]>, number> = {
  xs: 24,
  sm: 32,
  md: 40,
  lg: 50,
  xl: 64,
};

function ArchetypeGlyph({ archetype }: { archetype: EmblemArchetype }) {
  switch (archetype) {
    case "master":
      // 3D 雕塑感流线指针棱镜（高辨识度主控核心）
      return (
        <g>
          <path
            d="M15 11.5L36.5 22.8L25.6 25.8L22.5 36.8L15 11.5Z"
            fill="rgba(255,255,255,0.94)"
          />
          <path
            d="M15 11.5L25.6 25.8L22.5 36.8L15 11.5Z"
            fill="rgba(0,0,0,0.22)"
          />
          <circle cx="29.5" cy="16.5" r="2.1" fill="#fbbf24" />
        </g>
      );
    case "architect":
      // 几何等距立方体
      return (
        <g>
          <polygon points="24,11 35,17.2 24,23.5 13,17.2" fill="rgba(255,255,255,0.95)" />
          <polygon points="13,17.2 24,23.5 24,36.5 13,30.2" fill="rgba(255,255,255,0.68)" />
          <polygon points="35,17.2 24,23.5 24,36.5 35,30.2" fill="rgba(255,255,255,0.42)" />
        </g>
      );
    case "engineer":
      // 双折射终端晶体菱箭
      return (
        <g>
          <path d="M18.5 16L12 24L18.5 32L21.5 29.3L17.2 24L21.5 18.7L18.5 16Z" fill="rgba(255,255,255,0.92)" />
          <path d="M29.5 16L36 24L29.5 32L26.5 29.3L30.8 24L26.5 18.7L29.5 16Z" fill="rgba(255,255,255,0.72)" />
          <rect x="22.6" y="15" width="2.8" height="18" rx="1.4" transform="rotate(14 24 24)" fill="rgba(255,255,255,0.96)" />
        </g>
      );
    case "reviewer":
      // 光学审阅护盾透镜
      return (
        <g>
          <path
            d="M24 11.5L34.5 15.8V24.2C34.5 30.4 30.1 35.1 24 37C17.9 35.1 13.5 30.4 13.5 24.2V15.8L24 11.5Z"
            fill="rgba(255,255,255,0.28)"
            stroke="rgba(255,255,255,0.9)"
            strokeWidth="2.2"
          />
          <path
            d="M19.5 24.2L22.6 27.3L29 20.6"
            fill="none"
            stroke="rgba(255,255,255,0.98)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    case "researcher":
      // 四芒星轨结晶
      return (
        <g>
          <path
            d="M24 10.5C25.2 18.5 29.5 22.8 37.5 24C29.5 25.2 25.2 29.5 24 37.5C22.8 29.5 18.5 25.2 10.5 24C18.5 22.8 22.8 18.5 24 10.5Z"
            fill="rgba(255,255,255,0.94)"
          />
          <circle cx="24" cy="24" r="3.2" fill="rgba(0,0,0,0.18)" />
        </g>
      );
    case "data":
      // 立体上升阶梯柱晶
      return (
        <g>
          <rect x="13.5" y="25" width="5" height="10.5" rx="2" fill="rgba(255,255,255,0.65)" />
          <rect x="21.5" y="19.5" width="5" height="16" rx="2" fill="rgba(255,255,255,0.84)" />
          <rect x="29.5" y="13.5" width="5" height="22" rx="2" fill="rgba(255,255,255,0.98)" />
        </g>
      );
    case "designer":
      // 双交叠玻璃圆环棱镜
      return (
        <g>
          <circle cx="20.5" cy="24" r="8.2" fill="rgba(255,255,255,0.86)" />
          <circle cx="27.8" cy="24" r="8.2" fill="rgba(255,255,255,0.44)" stroke="rgba(255,255,255,0.92)" strokeWidth="1.6" />
        </g>
      );
    case "ops":
    default:
      // 精密动态核环
      return (
        <g>
          <circle cx="24" cy="24" r="10" fill="none" stroke="rgba(255,255,255,0.88)" strokeWidth="2.8" strokeDasharray="16 6" />
          <circle cx="24" cy="24" r="4.5" fill="rgba(255,255,255,0.96)" />
        </g>
      );
  }
}

export function BotEmblem({
  bot,
  size = "md",
  pulse = "idle",
  showCrown = true,
  className = "",
}: BotEmblemProps) {
  const uid = useId().replace(/:/g, "");
  const px = SIZE_PX[size];
  const spec = resolveEmblemSpec(bot);
  const hasCrown = showCrown && (bot.isMaster || bot.chiefOfStaff);

  const pulseClass =
    pulse === "waiting"
      ? "pulse-waiting"
      : pulse === "delegating"
        ? "pulse-delegating"
        : pulse === "working"
          ? "pulse-working"
          : pulse === "thinking"
            ? "pulse-thinking"
            : "";

  const dotColor =
    pulse === "waiting"
      ? "bg-amber-400"
      : pulse === "delegating"
        ? "bg-violet-400"
        : pulse === "working"
          ? "bg-emerald-400"
          : pulse === "thinking"
            ? "bg-sky-400"
            : "";

  const pulseLabel =
    pulse === "waiting"
      ? "等待确认"
      : pulse === "delegating"
        ? "协作委派中"
        : pulse === "working"
          ? "执行中"
          : pulse === "thinking"
            ? "思考中"
            : "空闲";

  return (
    <div
      className={`relative inline-flex shrink-0 select-none items-center justify-center rounded-[28%] ${pulseClass} ${className}`}
      style={{ width: px, height: px }}
      title={`${bot.name} · ${spec.label}（${pulseLabel}）`}
    >
      <svg
        width={px}
        height={px}
        viewBox="0 0 48 48"
        className="block overflow-visible drop-shadow-[0_3px_8px_rgba(15,23,42,0.18)]"
        aria-hidden="true"
      >
        <defs>
          {/* 阳极氧化钛金外圈倒角 */}
          <linearGradient id={`rim-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="rgba(255,255,255,0.72)" />
            <stop offset="45%" stopColor={spec.highlight} stopOpacity="0.55" />
            <stop offset="100%" stopColor={spec.secondary} />
          </linearGradient>
          {/* 深邃宝石玻璃内腔 */}
          <linearGradient id={`bg-${uid}`} x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stopColor={spec.primary} />
            <stop offset="58%" stopColor={spec.secondary} />
            <stop offset="100%" stopColor="#070a14" />
          </linearGradient>
          {/* 底部等离子核心内发光 */}
          <radialGradient id={`plasma-${uid}`} cx="50%" cy="84%" r="68%">
            <stop offset="0%" stopColor={spec.highlight} stopOpacity="0.62" />
            <stop offset="55%" stopColor={spec.primary} stopOpacity="0.22" />
            <stop offset="100%" stopColor={spec.secondary} stopOpacity="0" />
          </radialGradient>
          {/* 蓝宝石表镜弧形顶光折射 */}
          <linearGradient id={`sheen-${uid}`} x1="0" y1="0" x2="0.2" y2="1">
            <stop offset="0%" stopColor="rgba(255,255,255,0.58)" />
            <stop offset="48%" stopColor="rgba(255,255,255,0.1)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0)" />
          </linearGradient>
        </defs>

        {/* 外层金属精密倒角底座 */}
        <rect x="1.5" y="1.5" width="45" height="45" rx="13.8" fill={`url(#rim-${uid})`} />
        {/* 宝石黑曜玻璃腔体 */}
        <rect x="2.8" y="2.8" width="42.4" height="42.4" rx="12.5" fill={`url(#bg-${uid})`} />
        {/* 底部等离子辉光折射 */}
        <rect x="2.8" y="2.8" width="42.4" height="42.4" rx="12.5" fill={`url(#plasma-${uid})`} />
        {/* 内部精密微刻星轨刻度环 */}
        <circle
          cx="24"
          cy="24"
          r="16.2"
          fill="none"
          stroke="rgba(255,255,255,0.2)"
          strokeWidth="0.85"
          strokeDasharray="2.5 4.5"
        />
        {/* 蓝宝石镜面弧面高光层 */}
        <path
          d="M 5 14 C 5 7.5, 9.5 3.5, 16 3.5 L 32 3.5 C 38.5 3.5, 43 7.5, 43 14 L 43 19 C 32 23, 16 23, 5 19 Z"
          fill={`url(#sheen-${uid})`}
        />
        {/* 精密内倒角高光框 */}
        <rect
          x="3.2"
          y="3.2"
          width="41.6"
          height="41.6"
          rx="12.2"
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="0.9"
        />

        <g className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.38)]">
          <ArchetypeGlyph archetype={spec.archetype} />
        </g>
      </svg>

      {/* 活体运行状态点（带呼吸波纹与清晰悬停语义，与未读消息红点区分） */}
      {dotColor && (
        <span
          title={`运行状态：${pulseLabel}`}
          aria-label={`运行状态：${pulseLabel}`}
          className="absolute -right-0.5 -top-0.5 flex items-center justify-center"
          style={{ width: Math.max(9, Math.round(px * 0.25)), height: Math.max(9, Math.round(px * 0.25)) }}
        >
          <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-55 ${dotColor}`} />
          <span className={`relative inline-flex h-full w-full rounded-full ring-2 ring-[var(--bg-surface)] ${dotColor}`} />
        </span>
      )}

      {/* 主控 / 部门主管金色皇冠角标 */}
      {hasCrown && px >= 30 && (
        <span
          className="absolute -bottom-1 -right-1 flex items-center justify-center rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 shadow-sm ring-2 ring-[var(--bg-surface)]"
          style={{ width: Math.max(15, Math.round(px * 0.38)), height: Math.max(15, Math.round(px * 0.38)) }}
          title={bot.isMaster ? "全局主控" : "部门主管"}
        >
          <Crown style={{ width: Math.max(9, Math.round(px * 0.22)), height: Math.max(9, Math.round(px * 0.22)) }} />
        </span>
      )}
    </div>
  );
}
