import React, { useEffect, useState } from "react";
import { Sparkles, Cpu, ArrowRight, CheckCircle2, Loader2, X } from "lucide-react";
import { useAppStore } from "../store/appStore";
import { BUILTIN_TEAM_PLAYBOOKS, type TeamPlaybookPackage } from "../lib/teamPlaybooks";
import { getBridge } from "../lib/bridge";
import { playSound } from "../lib/soundscape";

/** 60 秒电影级冷启动向导（仅在零 Bot 首次启动时呈现，可随时跳过） */
export function CinematicOnboardingModal() {
  const ready = useAppStore((s) => s.ready);
  const bridgeAvailable = useAppStore((s) => s.bridgeAvailable);
  const bots = useAppStore((s) => s.bots);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const setSpace = useAppStore((s) => s.setSpace);
  const setHoloViewMode = useAppStore((s) => s.setHoloViewMode);
  const pushToast = useAppStore((s) => s.pushToast);

  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem("harness_onboard_dismissed") === "1";
    } catch {
      return false;
    }
  });
  const [step, setStep] = useState<1 | 2>(1);
  const [pickedId, setPickedId] = useState(BUILTIN_TEAM_PLAYBOOKS[0]!.id);
  const [detectedCount, setDetectedCount] = useState(0);
  const [deploying, setDeploying] = useState(false);

  const visible = ready && bridgeAvailable && bots.length === 0 && !dismissed;

  useEffect(() => {
    if (!visible) return;
    void getBridge()
      ?.providers?.list?.()
      .then((list: any) => {
        if (Array.isArray(list)) setDetectedCount(list.length);
      })
      .catch(() => {});
  }, [visible]);

  if (!visible) return null;

  const dismiss = () => {
    try {
      localStorage.setItem("harness_onboard_dismissed", "1");
    } catch { /* ignore */ }
    setDismissed(true);
  };

  const handleLaunchPlaybook = async () => {
    const pkg: TeamPlaybookPackage | undefined = BUILTIN_TEAM_PLAYBOOKS.find((p) => p.id === pickedId);
    const api = getBridge();
    if (!pkg || !api || deploying) return;
    setDeploying(true);
    try {
      const byName = new Map<string, string>();
      for (const m of pkg.members) {
        const created = await api.bots.create(`${m.name}，${m.role}，${m.persona}`, {
          name: m.name,
          role: m.role,
          persona: m.persona,
          ...(m.systemPrompt ? { systemPrompt: m.systemPrompt } : {}),
        });
        if (created?.id) {
          byName.set(m.name, created.id);
          await api.bots.update(created.id, {
            section: m.section,
            ...(m.isMaster ? { isMaster: true } : {}),
            ...(m.chiefOfStaff ? { chiefOfStaff: true } : {}),
            ...(m.managedSections?.length ? { managedSections: m.managedSections } : {}),
            ...(m.modelHint ? { model: m.modelHint } : {}),
            ...(m.computer ? { computer: m.computer } : {}),
            ...(m.reasoning ? { reasoning: m.reasoning } : {}),
            applySmartPermissions: true,
            ...(m.permissionMode ? { permissionMode: m.permissionMode } : {}),
          });
        }
      }
      for (const g of pkg.groups) {
        const ids = g.memberNames.map((n) => byName.get(n)).filter((x): x is string => !!x);
        if (ids.length >= 2) {
          await api.groups.create(g.name, ids, { settings: { goal: g.goal, relay: true, maxTurns: 6 } });
        }
      }
      await Promise.all([refreshBots(), refreshGroups()]);
      dismiss();
      setHoloViewMode("constellation");
      setSpace("mission");
      playSound("chime", soundEnabled);
      pushToast({ tone: "success", title: `欢迎来到 Harness OS！「${pkg.name}」已点亮` });
    } finally {
      setDeploying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-md">
      <div className="craft-float anim-enter relative w-full max-w-2xl overflow-hidden rounded-[32px] p-7">
        <button
          type="button"
          onClick={dismiss}
          aria-label="跳过引导"
          className="absolute right-5 top-5 cursor-pointer rounded-xl p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
        >
          <X className="h-4 w-4" />
        </button>

        {step === 1 ? (
          <div className="space-y-6 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-3xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-lg">
              <Sparkles className="h-7 w-7" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[var(--fg-primary)]">欢迎进入 Harness OS</h1>
              <p className="mt-2 text-xs leading-relaxed text-[var(--fg-muted)]">
                60 秒拉起你的第一支 Local-First AI 部门——具备空间神经星图、2.5D 玻璃总部、红绿 Diff 时光机与本机安全护栏。
              </p>
            </div>
            <div className="mx-auto flex max-w-md items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 text-xs">
              <span className="inline-flex items-center gap-2 text-[var(--fg-secondary)]">
                <Cpu className="h-4 w-4 text-emerald-500" />
                本机模型与 CLI 环境探测
              </span>
              <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                已就绪 {detectedCount} 项
              </span>
            </div>
            <div className="flex justify-center gap-3 pt-2">
              <button type="button" onClick={dismiss} className="cursor-pointer rounded-xl px-4 py-2 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
                稍后自己创建
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound("tick", soundEnabled);
                  setStep(2);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-90"
              >
                选择第一套组织剧本
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <h2 className="text-base font-semibold text-[var(--fg-primary)]">挑选你的首发 AI 部门剧本</h2>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">系统将自动建员、分配部门与主管汇报线，并为你点亮神经星图。</p>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {BUILTIN_TEAM_PLAYBOOKS.slice(0, 4).map((pkg) => {
                const on = pickedId === pkg.id;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    onClick={() => {
                      playSound("tick", soundEnabled);
                      setPickedId(pkg.id);
                    }}
                    className={`cursor-pointer rounded-2xl border p-3.5 text-left transition-all ${
                      on
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]/50 ring-1 ring-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: pkg.accent }} />
                      {pkg.name}
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--fg-muted)]">{pkg.tagline}</div>
                    <div className="mt-2 font-mono text-[10px] text-[var(--fg-secondary)]">
                      {pkg.members.map((m) => m.name).join(" · ")}
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between pt-1">
              <button type="button" onClick={() => setStep(1)} className="cursor-pointer text-xs text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                ← 上一步
              </button>
              <button
                type="button"
                disabled={deploying}
                onClick={() => void handleLaunchPlaybook()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-45"
              >
                {deploying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {deploying ? "正在点亮你的 AI 组织…" : "一键展开我的 AI 组织"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
