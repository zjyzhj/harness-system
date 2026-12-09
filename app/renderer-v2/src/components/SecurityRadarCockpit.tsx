import React, { useEffect, useState } from "react";
import { ShieldCheck, Plane, FlaskConical, Shield } from "lucide-react";
import { getBridge } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

/** 航空驾驶舱级六维安全护盾雷达（直连 BudgetGovernor / TCC / Keychain） */
export function SecurityRadarCockpit() {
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
          ? "已切入「绝密断网飞行模式」"
          : mode === "dryrun"
            ? "已切入「影子演练 Dry-Run 模式」"
            : "已切回「日常安全护航模式」",
    });
  };

  const axes = [
    { label: "钥匙串/TouchID", score: gov.requireTouchIdHighRisk ? 1 : secretsCount > 0 ? 0.65 : 0.25 },
    { label: "权限体检", score: tccReady ? 1 : 0.35 },
    { label: "沙箱/快照", score: gov.seatbeltSandbox && gov.autoSnapshotBeforeShell ? 1 : gov.seatbeltSandbox || gov.autoSnapshotBeforeShell ? 0.65 : 0.2 },
    { label: "预算熔断", score: (gov.maxDailyTokens || 0) > 0 || (gov.maxSessionTurns || 0) > 0 ? 1 : 0.25 },
    { label: "影子演练", score: gov.dryRunMode ? 1 : 0.3 },
    { label: "隐私断网", score: gov.airGapMode ? 1 : 0.3 },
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
  const activeMode = gov.airGapMode ? "airgap" : gov.dryRunMode ? "dryrun" : "normal";

  return (
    <div className="specular-card flex flex-wrap items-center justify-between gap-6 rounded-3xl p-5">
      {/* 左：六维雷达图 */}
      <div className="flex items-center gap-5">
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
                fill="var(--fg-muted)"
                fontSize="9.5"
                fontWeight="600"
              >
                {a.label}
              </text>
            );
          })}
        </svg>

        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            六维安全护盾就绪
          </div>
          <div className="mt-2 font-mono text-3xl font-bold tracking-tight text-[var(--fg-primary)]">
            {shieldScore}
            <span className="ml-1 text-xs font-normal text-[var(--fg-muted)]">/ 100</span>
          </div>
          <p className="mt-1 max-w-xs text-xs text-[var(--fg-muted)]">
            融合 macOS 钥匙串、Seatbelt 沙箱、DLP 脱敏、APFS 写时复制与预算熔断护栏
          </p>
        </div>
      </div>

      {/* 右：一键三态护航切换 */}
      <div className="flex flex-col gap-2">
        <div className="text-[11px] font-semibold text-[var(--fg-muted)]">一键切换安全态势</div>
        <div className="flex flex-wrap gap-1.5">
          {([
            { id: "normal", label: "日常护航", Icon: Shield },
            { id: "dryrun", label: "影子演练", Icon: FlaskConical },
            { id: "airgap", label: "绝密飞行", Icon: Plane },
          ] as const).map(({ id, label, Icon }) => {
            const on = activeMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => void applyFlightPreset(id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-all ${
                  on
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
