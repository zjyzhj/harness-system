import React, { useMemo, useState } from "react";
import { Monitor, Maximize2, X, Hand, GitBranch } from "lucide-react";
import { useAppStore, type CheckpointItem } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import { InlineApprovalGate } from "./InlineApprovalGate";
import { HoloMiniScreen } from "./HoloMiniScreen";
import { resolveLivingPulse } from "../../lib/orgTopology";
import { computeEngineeringOverlays } from "../../lib/fleetTelemetry";
import { useLiveFleetScreens } from "../../lib/useLiveFleetScreens";
import { playSound } from "../../lib/soundscape";

type FleetFilter = "all" | "live" | "waiting";

/**
 * 视图 ④：SpaceX 级多屏作战墙（Live Fleet Control Wall）
 * Bento 网格实时平铺所有 Bot 的浏览器画面、Coding CLI 终端流、推理实时输出与工程 Diff。
 */
export function LiveFleetWallView({ fleetCheckpoints }: { fleetCheckpoints?: CheckpointItem[] } = {}) {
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
  const openStage = useAppStore((s) => s.openStage);

  const [filter, setFilter] = useState<FleetFilter>("all");
  const [spotlightBotId, setSpotlightBotId] = useState<string | null>(null);

  const fleetScreens = useLiveFleetScreens(true);
  const engOverlays = useMemo(
    () => computeEngineeringOverlays(bots.map((b) => b.id), issues, checkpoints),
    [bots, issues, checkpoints],
  );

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

  return (
    <div
      className={`holo-dot-grid relative flex-1 overflow-y-auto px-6 pt-5 ${
        missionDispatch ? "pb-80" : "pb-36"
      }`}
    >
      {/* 作战墙顶栏 */}
      <div className="mx-auto mb-5 flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div className="glass-panel flex items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] px-3.5 py-2 shadow-xs">
          <Monitor className="h-4 w-4 text-emerald-500" />
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
              <span>多屏作战监控墙</span>
              <span className="font-mono text-[11px] font-normal text-emerald-600 dark:text-emerald-400">
                {liveCount} 活跃画面
              </span>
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

      {/* Bento 多屏监控网格 */}
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visibleBots.map((bot) => {
          const pulse = resolveLivingPulse(bot.id, botStatuses, consents, b2bRelays);
          const scr = fleetScreens[bot.id];
          const eng = engOverlays[bot.id];
          const botConsent = consents.find((c) => c.botId === bot.id);

          return (
            <article key={bot.id} className="specular-card flex flex-col overflow-hidden rounded-2xl p-3.5">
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
                      {bot.section ? `${bot.section} · ` : ""}{bot.role || "智能体"}
                    </div>
                  </div>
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

              {/* 全息实时主视窗（动态雷达 / 代码矩阵 / 护盾 / 真实浏览器画面） */}
              <HoloMiniScreen
                bot={bot}
                screen={scr}
                pulse={pulse}
                size="lg"
                onClick={() => setSpotlightBotId(bot.id)}
              />

              {/* 工程 Worktree 遥测底条 */}
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px]">
                  <GitBranch className="h-3 w-3 text-[var(--accent)]" />
                  {eng?.branch || "主工作区"}
                </span>
                <div className="flex items-center gap-2">
                  {(eng?.added || eng?.removed) ? (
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

      {/* Spotlight 放大接管模态框 */}
      {spotlightBot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm"
          onClick={() => setSpotlightBotId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float anim-enter flex w-full max-w-4xl flex-col overflow-hidden rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div className="flex items-center gap-3">
                <BotEmblem bot={spotlightBot} size="sm" />
                <div>
                  <div className="text-sm font-semibold text-[var(--fg-primary)]">{spotlightBot.name} · 实时屏幕</div>
                  <div className="font-mono text-[11px] text-[var(--fg-muted)]">{spotlightScreen?.subtitle || "实时监控"}</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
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
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white"
                >
                  <Hand className="h-3.5 w-3.5" />
                  在 Live Stage 中接管
                </button>
                <button
                  type="button"
                  onClick={() => setSpotlightBotId(null)}
                  className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="bg-[#080a10] p-4">
              {spotlightScreen?.screenshotUrl ? (
                <img src={spotlightScreen.screenshotUrl} alt={spotlightBot.name} className="max-h-[68vh] w-full rounded-xl object-contain" />
              ) : (
                <div className="min-h-[340px] rounded-xl border border-white/10 p-4 font-mono text-xs leading-relaxed text-emerald-300">
                  {(spotlightScreen?.terminalLines || ["$ 暂无实时图形画面，启动活体浏览器或 Coding CLI 即可实时查看。"]).map((ln, i) => (
                    <div key={i}>{ln}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
