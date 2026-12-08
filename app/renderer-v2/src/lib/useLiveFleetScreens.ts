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

      // 2. 并行拉取最多前 8 个活跃/重点 Bot 的真实截屏与终端 PTY 画面
      const targets = bots.slice(0, 12);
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

          let browserInfo = browserByBot.get(bot.id);
          let screenshotUrl: string | undefined;
          if (browserInfo?.open && api?.browser?.screenshot) {
            const shot = (await api.browser.screenshot(bot.id).catch(() => null)) as any;
            if (typeof shot === "string" && shot.startsWith("data:image")) screenshotUrl = shot;
            else if (typeof shot?.dataUrl === "string") screenshotUrl = shot.dataUrl;
            else if (typeof shot?.url === "string") screenshotUrl = shot.url;
          }

          let terminalInfo: { active?: boolean; cwd?: string; program?: string; text?: string } | undefined;
          if (!browserInfo?.open && api?.coding?.presence) {
            const pres = (await api.coding.presence(bot.id).catch(() => null)) as any;
            if (pres && (pres.alive || pres.running || pres.screen || pres.cwd)) {
              terminalInfo = {
                active: !!(pres.alive || pres.running),
                cwd: pres.cwd,
                program: pres.program || pres.cli || "Coding CLI",
                text: pres.screenTail || pres.screen || "",
              };
            }
          }

          next[bot.id] = buildFleetScreenData({
            botId: bot.id,
            browser: browserInfo
              ? {
                  open: !!browserInfo.open,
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
