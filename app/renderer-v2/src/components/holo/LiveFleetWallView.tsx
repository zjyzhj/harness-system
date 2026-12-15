import React, { useEffect, useMemo, useState } from "react";
import { Monitor, Maximize2, X, Hand, GitBranch, AtSign, Cpu, Send, Sparkles } from "lucide-react";
import { useAppStore, type CheckpointItem } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import { InlineApprovalGate } from "./InlineApprovalGate";
import { HoloMiniScreen } from "./HoloMiniScreen";
import { resolveLivingPulse } from "../../lib/orgTopology";
import { computeEngineeringOverlays } from "../../lib/fleetTelemetry";
import { useLiveFleetScreens } from "../../lib/useLiveFleetScreens";
import { formatRelativeActive, triggerOmnibarMention, useProviderModels } from "../../lib/useProviderModels";
import { playSound } from "../../lib/soundscape";

type FleetFilter = "all" | "live" | "waiting";

/**
 * 视图 ④：SpaceX 级多屏作战墙（Live Fleet Control Wall）
 * 吸顶毛玻璃筛选栏 + Bento 实时多屏矩阵（浏览器画面 / Coding CLI 终端 / 个体指纹全息 HUD）+ 可直接下达指令的 Spotlight 接管弹窗。
 */
export function LiveFleetWallView({ fleetCheckpoints }: { fleetCheckpoints?: CheckpointItem[] } = {}) {
  const isMissionActive = useAppStore((s) => s.space === "mission");
  const bots = useAppStore((s) => s.bots);
  const issues = useAppStore((s) => s.issues);
  const sessionCheckpoints = useAppStore((s) => s.checkpoints);
  const checkpoints = fleetCheckpoints && fleetCheckpoints.length > 0 ? fleetCheckpoints : sessionCheckpoints;
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const b2bRelays = useAppStore((s) => s.b2bRelays);
  const missionDispatch = useAppStore((s) => s.missionDispatch);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const openStage = useAppStore((s) => s.openStage);

  const [filter, setFilter] = useState<FleetFilter>("all");
  const [spotlightBotId, setSpotlightBotId] = useState<string | null>(null);
  const [quickCmd, setQuickCmd] = useState("");
  const [sendingCmd, setSendingCmd] = useState(false);

  const fleetScreens = useLiveFleetScreens(true);
  const { resolveBotModel } = useProviderModels();
  const engOverlays = useMemo(
    () => computeEngineeringOverlays(bots.map((b) => b.id), issues, checkpoints),
    [bots, issues, checkpoints],
  );

  // Esc 快捷关闭 Spotlight 放大弹窗（切离总控保活隐藏时暂停监听）
  useEffect(() => {
    if (!spotlightBotId || !isMissionActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSpotlightBotId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [spotlightBotId, isMissionActive]);

  const visibleBots = useMemo(() => {
    return bots.filter((b) => {
      const scr = fleetScreens[b.id];
      const hasWait = consents.some((c) => c.botId === b.id) || !!scr?.takeover;
      if (filter === "live") return !!scr?.live || botStatuses[b.id]?.state === "running";
      if (filter === "waiting") return hasWait;
      return true;
    });
  }, [bots, fleetScreens, consents, botStatuses, filter]);

  const liveCount = bots.filter((b) => fleetScreens[b.id]?.live || botStatuses[b.id]?.state === "running").length;
  const waitCount = bots.filter((b) => consents.some((c) => c.botId === b.id) || !!fleetScreens[b.id]?.takeover).length;
  const spotlightBot = spotlightBotId ? bots.find((b) => b.id === spotlightBotId) : null;
  const spotlightScreen = spotlightBotId ? fleetScreens[spotlightBotId] : null;
  const spotlightStatus = spotlightBotId ? botStatuses[spotlightBotId] : undefined;
  const spotlightEng = spotlightBotId ? engOverlays[spotlightBotId] : undefined;
  const spotlightPulse = spotlightBot
    ? resolveLivingPulse(spotlightBot.id, botStatuses, consents, b2bRelays)
    : "idle";

  const handleSpotlightSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickCmd.trim();
    if (!spotlightBot || !text || sendingCmd) return;
    setSendingCmd(true);
    try {
      const id = spotlightBot.id;
      setQuickCmd("");
      setSpotlightBotId(null);
      playSound("dispatch", soundEnabled);
      await selectBot(id);
      await sendMessage(text);
    } finally {
      setSendingCmd(false);
    }
  };

  return (
    <div
      className={`holo-dot-grid relative flex-1 overflow-y-auto ${
        missionDispatch ? "pb-80" : "pb-36"
      }`}
    >
      {/* 吸顶毛玻璃作战墙顶栏（滚动时保持筛选与计数触手可及） */}
      <div className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/88 px-6 py-3 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-400/30">
              <Monitor className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
                <span>多屏作战监控墙</span>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                  {liveCount} 活跃画面
                </span>
                {waitCount > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber-600 dark:text-amber-400">
                    {waitCount} 待介入
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[var(--fg-muted)]">
                实时聚合全队活体浏览器、Coding CLI 终端与推理流，点击任意屏幕放大或接管
              </div>
            </div>
          </div>

          <div className="glass-panel flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] p-1 text-xs">
            {([
              { id: "all", label: `全部 (${bots.length})` },
              { id: "live", label: `活跃画面 (${liveCount})` },
              { id: "waiting", label: `待介入 (${waitCount})` },
            ] as const).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  playSound("tick", soundEnabled);
                  setFilter(f.id);
                }}
                className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-all ${
                  filter === f.id
                    ? "btn-apex-primary"
                    : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bento 多屏监控网格或空态引导 */}
      <div className="mx-auto max-w-7xl px-6 pt-5">
        {visibleBots.length === 0 ? (
          <div className="specular-card mx-auto mt-10 flex max-w-md flex-col items-center rounded-3xl p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-[var(--fg-primary)]">
              {filter === "waiting" ? "当前没有待介入的审批或接管" : "当前暂无运行中的实时画面"}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--fg-muted)]">
              {filter === "waiting"
                ? "所有智能体运行顺畅，无需人工拍板。"
                : "在下方全息指挥舱发起任务，或切回「全部」查看各智能体就绪状态。"}
            </p>
            <button
              type="button"
              onClick={() => setFilter("all")}
              className="btn-apex-primary mt-4 cursor-pointer rounded-xl px-4 py-1.5 text-xs font-medium"
            >
              查看全部画面 ({bots.length})
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visibleBots.map((bot) => {
              const pulse = resolveLivingPulse(bot.id, botStatuses, consents, b2bRelays);
              const scr = fleetScreens[bot.id];
              const eng = engOverlays[bot.id];
              const status = botStatuses[bot.id];
              const botConsent = consents.find((c) => c.botId === bot.id);
              const modelLabel = resolveBotModel(bot, { compact: true });
              const botIssueCount = issues.filter((iss) => iss.assigneeBotId === bot.id).length;
              const cwdName = bot.agentCwd?.trim() ? bot.agentCwd.trim().split(/[\\/]/).filter(Boolean).pop() : "";

              return (
                <article key={bot.id} className="specular-card group flex flex-col overflow-hidden rounded-2xl p-3.5">
                  {/* 屏头 */}
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void selectBot(bot.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                    >
                      <BotEmblem bot={bot} size="sm" pulse={pulse} />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[var(--fg-primary)]">{bot.name}</div>
                        <div className="truncate text-[10.5px] text-[var(--fg-muted)]">
                          {bot.section ? `${bot.section} · ` : ""}
                          {bot.role || "智能体"}
                        </div>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          playSound("tick", soundEnabled);
                          triggerOmnibarMention(bot.name);
                        }}
                        title={`在下方指挥舱 @${bot.name}`}
                        aria-label={`@${bot.name} 填入指挥舱`}
                        className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                      >
                        <AtSign className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          playSound("tick", soundEnabled);
                          setSpotlightBotId(bot.id);
                        }}
                        title="放大查看屏幕"
                        aria-label={`放大查看 ${bot.name} 屏幕`}
                        className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 全息实时主视窗（唯一频谱指纹 + 真实模型/活跃态/浏览器/终端画面） */}
                  <HoloMiniScreen
                    bot={bot}
                    screen={scr}
                    pulse={pulse}
                    size="lg"
                    modelLabel={modelLabel}
                    lastRunAt={status?.lastRunAt}
                    currentTask={status?.currentTask}
                    branch={eng?.branch}
                    diffAdded={eng?.added}
                    diffRemoved={eng?.removed}
                    issueCount={botIssueCount}
                    onClick={() => setSpotlightBotId(bot.id)}
                  />

                  {/* 真实工程/模型遥测底条 */}
                  <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
                    <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[10.5px]">
                      {eng?.branch ? (
                        <>
                          <GitBranch className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                          <span className="truncate">{eng.branch}</span>
                        </>
                      ) : cwdName ? (
                        <>
                          <GitBranch className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                          <span className="truncate">{cwdName}</span>
                        </>
                      ) : (
                        <>
                          <Cpu className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                          <span className="truncate">{modelLabel}</span>
                        </>
                      )}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      {eng?.added || eng?.removed ? (
                        <span className="font-mono text-[10.5px]">
                          <span className="text-emerald-500">+{eng.added}</span>{" "}
                          <span className="text-rose-500">-{eng.removed}</span>
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={async () => {
                          await selectBot(bot.id);
                          openStage(scr?.kind === "browser" ? "browser" : scr?.kind === "terminal" ? "terminal" : "diffs");
                        }}
                        className="cursor-pointer font-medium text-[var(--accent)] hover:underline"
                      >
                        进入接管 →
                      </button>
                    </div>
                  </div>

                  <InlineApprovalGate
                    botId={bot.id}
                    consent={botConsent}
                    takeover={scr?.takeover}
                    takeoverReason={scr?.takeoverReason}
                  />
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Spotlight 放大接管模态框（支持 Esc 关闭 + 无画面时保留全息态势与直接派发指令） */}
      {spotlightBot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-6 backdrop-blur-sm"
          onClick={() => setSpotlightBotId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float anim-enter flex w-full max-w-4xl flex-col overflow-hidden rounded-3xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <BotEmblem bot={spotlightBot} size="sm" pulse={spotlightPulse} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fg-primary)]">
                    <span className="truncate">{spotlightBot.name} · 实时监控</span>
                    <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[var(--fg-secondary)]">
                      {resolveBotModel(spotlightBot, { compact: true })}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">
                    {spotlightScreen?.subtitle ||
                      spotlightStatus?.currentTask ||
                      (spotlightStatus?.lastRunAt
                        ? `上次活跃：${formatRelativeActive(spotlightStatus.lastRunAt)}`
                        : spotlightBot.role || "待命就绪")}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const id = spotlightBot.id;
                    setSpotlightBotId(null);
                    await selectBot(id);
                    openStage(
                      spotlightScreen?.kind === "browser"
                        ? "browser"
                        : spotlightScreen?.kind === "terminal"
                          ? "terminal"
                          : "timeline",
                    );
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90"
                >
                  <Hand className="h-3.5 w-3.5" />
                  在 Live Stage 中接管
                </button>
                <button
                  type="button"
                  onClick={() => setSpotlightBotId(null)}
                  title="关闭（Esc）"
                  className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="bg-[#070a12] p-5">
              {spotlightScreen?.screenshotUrl ? (
                <img
                  src={spotlightScreen.screenshotUrl}
                  alt={spotlightBot.name}
                  className="max-h-[62vh] w-full rounded-xl object-contain"
                />
              ) : spotlightScreen?.live && spotlightScreen.terminalLines?.length ? (
                <div className="max-h-[55vh] min-h-[300px] overflow-y-auto rounded-xl border border-white/10 bg-[#050813] p-4 font-mono text-xs leading-relaxed text-emerald-300">
                  {spotlightScreen.terminalLines.map((ln, i) => (
                    <div key={i} className="whitespace-pre-wrap break-words">
                      <span className="mr-2 text-sky-400/70">›</span>
                      {ln}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-4">
                  <HoloMiniScreen
                    bot={spotlightBot}
                    screen={spotlightScreen ?? undefined}
                    pulse={spotlightPulse}
                    size="lg"
                    modelLabel={resolveBotModel(spotlightBot, { compact: true })}
                    lastRunAt={spotlightStatus?.lastRunAt}
                    currentTask={spotlightStatus?.currentTask}
                    branch={spotlightEng?.branch}
                    diffAdded={spotlightEng?.added}
                    diffRemoved={spotlightEng?.removed}
                  />
                  <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
                    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                      <div className="text-[10px] text-slate-400">角色与部门</div>
                      <div className="mt-1 truncate font-medium text-slate-100">
                        {spotlightBot.section ? `${spotlightBot.section} · ` : ""}
                        {spotlightBot.role || "通用助手"}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                      <div className="text-[10px] text-slate-400">当前生效模型</div>
                      <div className="mt-1 truncate font-mono text-sky-300">
                        {resolveBotModel(spotlightBot)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                      <div className="text-[10px] text-slate-400">工作区 / 改动</div>
                      <div className="mt-1 truncate font-mono text-slate-200">
                        {spotlightEng?.branch || "主工作区"}
                        {spotlightEng?.added || spotlightEng?.removed
                          ? ` (+${spotlightEng.added} -${spotlightEng.removed})`
                          : ""}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 弹窗底部直达派工栏 */}
            <form
              onSubmit={(e) => void handleSpotlightSend(e)}
              className="flex items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3"
            >
              <input
                value={quickCmd}
                onChange={(e) => setQuickCmd(e.target.value)}
                placeholder={`直接向 ${spotlightBot.name} 下达一条任务，立即激活实时画面…`}
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)] focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={!quickCmd.trim() || sendingCmd}
                className="btn-apex-primary inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                派发并进入
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
