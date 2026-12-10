import React, { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, Plane, FlaskConical, Shield, CheckCircle2, Circle } from "lucide-react";
import { getBridge } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface SecurityRadarCockpitProps {
  onJumpTo?: (anchorId: string) => void;
}

/** 六维安全防护总览与一键情景模式切换（直连 BudgetGovernor / TCC / Keychain） */
export function SecurityRadarCockpit({ onJumpTo }: SecurityRadarCockpitProps) {
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const [gov, setGov] = useState<{
    airGapMode?: boolean;
    dryRunMode?: boolean;
    maxDailyTokens?: number;
    maxSessionTurns?: number;
    requireTouchIdHighRisk?: boolean;
    seatbeltSandbox?: boolean;
    autoSnapshotBeforeShell?: boolean;
  }>({});
  const [secretsCount, setSecretsCount] = useState(0);
  const [tccReady, setTccReady] = useState(false);

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    const [g, secs, tcc] = await Promise.all([
      api.extreme?.governorGet?.().catch(() => null),
      api.secrets?.list?.().catch(() => []),
      api.system?.tcc?.().catch(() => null),
    ]);
    if (g && typeof g === "object") setGov(g);
    if (Array.isArray(secs)) setSecretsCount(secs.length);
    if (tcc && typeof tcc === "object") {
      setTccReady(Boolean((tcc as any).accessibility && (tcc as any).screen));
    }
  };

  useEffect(() => {
    void load();
    const onSync = () => void load();
    window.addEventListener("harness:governor-updated", onSync);
    const unsub = getBridge()?.onAppChanged?.((what) => {
      if (what === "governor" || what === "snapshots") void load();
    });
    return () => {
      window.removeEventListener("harness:governor-updated", onSync);
      unsub?.();
    };
  }, []);

  const applyFlightPreset = async (mode: "normal" | "dryrun" | "airgap") => {
    const api = getBridge();
    if (!api?.extreme?.governorSet) return;
    const patch =
      mode === "airgap"
        ? { airGapMode: true, dryRunMode: false }
        : mode === "dryrun"
          ? { airGapMode: false, dryRunMode: true }
          : { airGapMode: false, dryRunMode: false };
    await api.extreme.governorSet(patch);
    await load();
    window.dispatchEvent(new CustomEvent("harness:governor-updated"));
    playSound("approve", soundEnabled);
    pushToast({
      tone: "success",
      title:
        mode === "airgap"
          ? "已切入「绝密断网」模式"
          : mode === "dryrun"
            ? "已切入「改动先预演」模式"
            : "已切回「日常护航」模式",
      detail:
        mode === "airgap"
          ? "仅使用本机模型并切断外网，适合绝密文档"
          : mode === "dryrun"
            ? "高风险写文件与命令会先生成预览，批准后再真正执行"
            : "正常联网与工作，高危操作仍会弹窗请你确认",
    });
  };

  const axes = [
    {
      label: "密钥/指纹",
      title: "密钥保管与指纹确认",
      desc: gov.requireTouchIdHighRisk
        ? "已开启高危操作 Touch ID 指纹确认"
        : secretsCount > 0
          ? `已在系统钥匙串加密存放 ${secretsCount} 个密钥`
          : "把 Token 存入钥匙串或开启 Touch ID 确认",
      active: Boolean(gov.requireTouchIdHighRisk || secretsCount > 0),
      statusText: gov.requireTouchIdHighRisk ? "指纹已开" : secretsCount > 0 ? `已存 ${secretsCount} 个` : "未配置",
      anchor: "sec-secrets",
      score: gov.requireTouchIdHighRisk ? 1 : secretsCount > 0 ? 0.65 : 0.25,
    },
    {
      label: "系统权限",
      title: "Mac 屏幕与键鼠授权",
      desc: tccReady ? "辅助功能与屏幕录制已就绪，可操控电脑" : "仅需 AI 看屏幕或帮点鼠标时才需开启",
      active: tccReady,
      statusText: tccReady ? "已就绪" : "按需开启",
      anchor: "sec-tcc",
      score: tccReady ? 1 : 0.35,
    },
    {
      label: "沙箱/快照",
      title: "目录隔离与自动备份",
      desc:
        gov.seatbeltSandbox && gov.autoSnapshotBeforeShell
          ? "已限制目录范围，且执行命令前自动留备份"
          : gov.seatbeltSandbox || gov.autoSnapshotBeforeShell
            ? "已开启 1 项，建议同时开启隔离与自动备份"
            : "防止命令乱读私密文件、改坏代码可一键还原",
      active: Boolean(gov.seatbeltSandbox || gov.autoSnapshotBeforeShell),
      statusText:
        gov.seatbeltSandbox && gov.autoSnapshotBeforeShell
          ? "双重保护"
          : gov.seatbeltSandbox || gov.autoSnapshotBeforeShell
            ? "已开 1/2"
            : "建议开启",
      anchor: "sec-governance",
      score: gov.seatbeltSandbox && gov.autoSnapshotBeforeShell ? 1 : gov.seatbeltSandbox || gov.autoSnapshotBeforeShell ? 0.65 : 0.2,
    },
    {
      label: "防超支",
      title: "每日费用与轮次熔断",
      desc:
        (gov.maxDailyTokens || 0) > 0 || (gov.maxSessionTurns || 0) > 0
          ? "已设上限，达到后自动暂停防跑超费用"
          : "未设上限；可限制每日 Token 或单次对话轮数",
      active: Boolean((gov.maxDailyTokens || 0) > 0 || (gov.maxSessionTurns || 0) > 0),
      statusText: (gov.maxDailyTokens || 0) > 0 || (gov.maxSessionTurns || 0) > 0 ? "已设上限" : "不限制",
      anchor: "sec-budget",
      score: (gov.maxDailyTokens || 0) > 0 || (gov.maxSessionTurns || 0) > 0 ? 1 : 0.25,
    },
    {
      label: "先预演",
      title: "改动前先预览（影子演练）",
      desc: gov.dryRunMode ? "已开启：高危改动先列预览，批准才写入" : "可选模式：做大重构时开启，先看改动再放行",
      active: Boolean(gov.dryRunMode),
      statusText: gov.dryRunMode ? "已开启" : "按需切换",
      anchor: "sec-governance",
      score: gov.dryRunMode ? 1 : 0.3,
    },
    {
      label: "离线断网",
      title: "绝密离线模式（断网）",
      desc: gov.airGapMode ? "已开启：仅用本机模型，禁止外网访问" : "可选模式：处理机密文件时一键切换完全离线",
      active: Boolean(gov.airGapMode),
      statusText: gov.airGapMode ? "已开启" : "按需切换",
      anchor: "sec-governance",
      score: gov.airGapMode ? 1 : 0.3,
    },
  ];

  const cx = 92;
  const cy = 86;
  const maxR = 54;
  const polyPoints = axes
    .map((a, i) => {
      const ang = -Math.PI / 2 + (i / axes.length) * Math.PI * 2;
      const r = maxR * a.score;
      return `${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`;
    })
    .join(" ");

  const shieldScore = Math.round((axes.reduce((acc, a) => acc + a.score, 0) / axes.length) * 100);
  const activeCount = axes.filter((a) => a.active).length;
  const activeMode = gov.airGapMode ? "airgap" : gov.dryRunMode ? "dryrun" : "normal";

  const tier =
    shieldScore >= 75
      ? {
          badge: "高强度防护已启用",
          badgeCls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
          Icon: ShieldCheck,
          summary: `已启用 ${activeCount}/6 项安全防护。日常使用不必追求 100 分，按工作场景按需开关即可。`,
        }
      : shieldScore >= 45
        ? {
            badge: "日常防护良好",
            badgeCls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
            Icon: ShieldCheck,
            summary: `已启用 ${activeCount}/6 项防护。若经常让 AI 跑命令写代码，建议在下方开启「文件隔离沙箱」和「跑命令前自动留备份」。`,
          }
        : {
            badge: "基础防护 · 可按需加强",
            badgeCls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
            Icon: ShieldAlert,
            summary: `当前仅启用 ${activeCount}/6 项防护（默认弹窗审批仍在生效）。不需要刷满 100 分，可点击下方卡片按需开启常用保护。`,
          };

  const TierIcon = tier.Icon;

  const presets = [
    {
      id: "normal" as const,
      label: "日常护航",
      tag: "推荐默认",
      desc: "正常联网与协作；删文件、跑命令等高危操作仍会弹窗请你批准。",
      Icon: Shield,
    },
    {
      id: "dryrun" as const,
      label: "改动先预演",
      tag: "影子演练",
      desc: "高风险改代码/跑命令前先生成变更预览，等你确认后再真正落盘。",
      Icon: FlaskConical,
    },
    {
      id: "airgap" as const,
      label: "绝密断网",
      tag: "完全离线",
      desc: "强制只用本机模型并切断外网工具，适合处理公司机密或敏感资料。",
      Icon: Plane,
    },
  ];

  return (
    <div className="specular-card space-y-4 rounded-3xl p-5">
      {/* 上半区：左雷达与等级说明 + 右情景模式选择 */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-center">
        {/* 左：雷达图 + 白话评分说明 */}
        <div className="flex flex-wrap items-center gap-5 sm:flex-nowrap lg:col-span-6">
          <svg width="184" height="172" viewBox="0 0 184 172" className="shrink-0 overflow-visible">
            {[0.35, 0.68, 1].map((scale) => (
              <polygon
                key={scale}
                points={axes
                  .map((_, i) => {
                    const ang = -Math.PI / 2 + (i / axes.length) * Math.PI * 2;
                    return `${(cx + Math.cos(ang) * maxR * scale).toFixed(1)},${(cy + Math.sin(ang) * maxR * scale).toFixed(1)}`;
                  })
                  .join(" ")}
                fill="none"
                stroke="var(--border-strong)"
                strokeWidth="1"
                strokeDasharray={scale < 1 ? "2 3" : undefined}
              />
            ))}
            <polygon
              points={polyPoints}
              fill="var(--accent)"
              fillOpacity="0.22"
              stroke="var(--accent)"
              strokeWidth="2"
            />
            {axes.map((a, i) => {
              const ang = -Math.PI / 2 + (i / axes.length) * Math.PI * 2;
              const lx = cx + Math.cos(ang) * (maxR + 18);
              const ly = cy + Math.sin(ang) * (maxR + 14);
              return (
                <text
                  key={a.label}
                  x={lx}
                  y={ly}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={a.active ? "var(--fg-primary)" : "var(--fg-muted)"}
                  fontSize="9.5"
                  fontWeight="600"
                >
                  {a.label}
                </text>
              );
            })}
          </svg>

          <div className="min-w-0">
            <div className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${tier.badgeCls}`}>
              <TierIcon className="h-3.5 w-3.5" />
              {tier.badge}
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono text-3xl font-bold tracking-tight text-[var(--fg-primary)]">
                {shieldScore}
              </span>
              <span className="text-xs text-[var(--fg-muted)]">/ 100 防护指数</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--fg-secondary)]">
              {tier.summary}
            </p>
          </div>
        </div>

        {/* 右：一键三态工作模式（每项说清“切了之后会发生什么”） */}
        <div className="space-y-2 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--fg-primary)]">当前运行安全模式（点击随时切换）</span>
            <span className="text-[10.5px] text-[var(--fg-muted)]">立即对所有对话生效</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {presets.map(({ id, label, tag, desc, Icon }) => {
              const on = activeMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => void applyFlightPreset(id)}
                  className={`flex cursor-pointer flex-col justify-between gap-1.5 rounded-2xl border p-3 text-left transition-all ${
                    on
                      ? "border-[var(--accent)] bg-[var(--accent)]/12 shadow-xs"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${on ? "text-[var(--accent)]" : "text-[var(--fg-primary)]"}`}>
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      {label}
                    </span>
                    <span className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${on ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
                      {on ? "使用中" : tag}
                    </span>
                  </div>
                  <p className="text-[10.5px] leading-relaxed text-[var(--fg-muted)]">{desc}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 下半区：6 项防护白话明细（点击可直达对应配置块） */}
      <div className="border-t border-[var(--border-subtle)] pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[var(--fg-muted)]">这 6 项分别管什么？（点击任意一项可快速跳去设置）</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {axes.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => onJumpTo?.(a.anchor)}
              className="flex cursor-pointer items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-left transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--bg-canvas)]"
            >
              {a.active ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
              ) : (
                <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]/60" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-[11px] font-semibold text-[var(--fg-primary)]">{a.title}</span>
                  <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${a.active ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
                    {a.statusText}
                  </span>
                </div>
                <div className="mt-0.5 text-[10.5px] leading-snug text-[var(--fg-muted)]">{a.desc}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
