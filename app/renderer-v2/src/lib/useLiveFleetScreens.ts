import { useEffect, useState } from "react";
import { getBridge } from "./bridge";
import { useAppStore } from "../store/appStore";
import { buildFleetScreenData, type FleetScreenCardData } from "./fleetTelemetry";

/**
 * 自适应活体屏幕轮询 Hook：仅在开启「显示屏幕」或切到多屏作战墙 / 2.5D 总部时拉取，零空闲开销。
 */
export function useLiveFleetScreens(enabled: boolean): Record<string, FleetScreenCardData> {
  const bots = useAppStore((s) => s.bots);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const streaming = useAppStore((s) => s.streaming);
  const [screens, setScreens] = useState<Record<string, FleetScreenCardData>>({});

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const poll = async () => {
      const api = getBridge();
      const next: Record<string, FleetScreenCardData> = {};

      // 1. 批量拉取浏览器状态列表
      const browserByBot = new Map<string, any>();
      if (api?.browser?.list) {
        const bList = (await api.browser.list().catch(() => [])) as any[];
        if (Array.isArray(bList)) {
          for (const b of bList) {
            if (b?.botId) browserByBot.set(String(b.botId), b);
          }
        }
      }

      // 2. 优先拉取活跃/打开浏览器的 Bot（最多 24 个）的真实截屏与终端 PTY 画面
      const targets = [...bots]
        .sort((a, b) => {
          const aScore = (botStatuses[a.id]?.state === "running" ? 2 : 0) + (browserByBot.has(a.id) ? 1 : 0);
          const bScore = (botStatuses[b.id]?.state === "running" ? 2 : 0) + (browserByBot.has(b.id) ? 1 : 0);
          return bScore - aScore;
        })
        .slice(0, 24);
      await Promise.all(
        targets.map(async (bot) => {
          const st = botStatuses[bot.id];
          const isRunning = st?.state === "running";
          const draft = Object.values(streaming).find((d) => d.botId === bot.id);
          const streamPreview = draft?.blocks
            ?.filter((b) => b.type === "text")
            .map((b) => String((b as any).text || ""))
            .join("\n")
            .slice(-280);

          const browserInfo = browserByBot.get(bot.id);
          const browserOpen = Boolean(
            browserInfo &&
              (browserInfo.open !== undefined
                ? browserInfo.open
                : browserInfo.phase && browserInfo.phase !== "closed"),
          );
          let screenshotUrl: string | undefined;
          if (browserOpen && api?.browser?.screenshot) {
            const shot = (await api.browser.screenshot(bot.id).catch(() => null)) as any;
            if (typeof shot === "string" && shot.startsWith("data:image")) screenshotUrl = shot;
            else if (typeof shot?.dataUrl === "string") screenshotUrl = shot.dataUrl;
            else if (typeof shot?.url === "string") screenshotUrl = shot.url;
          }

          let terminalInfo: { active?: boolean; cwd?: string; program?: string; text?: string } | undefined;
          if (!browserOpen && api?.coding?.presence) {
            const pres = (await api.coding.presence(bot.id).catch(() => null)) as any;
            const termAlive = Boolean(
              pres && (pres.phase ? pres.phase !== "closed" : pres.alive || pres.running),
            );
            if (pres && (termAlive || pres.screenTail || pres.screen)) {
              const progLabel =
                typeof pres.program === "string"
                  ? pres.program
                  : pres.program?.cli || pres.program?.kind || pres.cli || "Coding CLI";
              terminalInfo = {
                active: termAlive,
                cwd: pres.cwd,
                program: String(progLabel),
                text: pres.screenTail || pres.screen || "",
              };
            }
          }

          next[bot.id] = buildFleetScreenData({
            botId: bot.id,
            browser: browserInfo
              ? {
                  open: browserOpen,
                  url: browserInfo.url,
                  title: browserInfo.title,
                  takeover: !!browserInfo.takeover,
                  takeoverReason: browserInfo.takeoverReason,
                  screenshotUrl,
                }
              : undefined,
            terminal: terminalInfo,
            streamPreview,
            running: isRunning,
            currentTask: st?.currentTask,
          });
        }),
      );

      if (!cancelled) setScreens(next);
    };

    void poll();
    const timer = setInterval(() => void poll(), 3500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, bots, botStatuses, streaming]);

  return screens;
}
