import { useEffect, useMemo, useRef, useState } from "react";
import { getBridge } from "./bridge";
import { useAppStore } from "../store/appStore";
import { buildFleetScreenData, type FleetScreenCardData } from "./fleetTelemetry";

interface RawHostScreenEntry {
  browser?: {
    open?: boolean;
    url?: string;
    title?: string;
    takeover?: boolean;
    takeoverReason?: string;
    screenshotUrl?: string;
  };
  terminal?: {
    active?: boolean;
    cwd?: string;
    program?: string;
    text?: string;
  };
}

/**
 * 自适应活体屏幕轮询 Hook：
 * - 浏览器截屏 / 终端 PTY IPC 严格按 3.5s 定时拉取（绝不因 streaming / botStatuses 高频变化重入触发 IPC 风暴）
 * - 流式文本预览以 220ms 节流并在内存态与宿主画面合成，彻底杜绝 @everyone 并发广播时卡死 UI
 */
export function useLiveFleetScreens(enabled: boolean): Record<string, FleetScreenCardData> {
  const isMissionActive = useAppStore((s) => s.space === "mission");
  const activeEnabled = enabled && isMissionActive;
  const bots = useAppStore((s) => s.bots);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const streaming = useAppStore((s) => s.streaming);

  const [hostScreens, setHostScreens] = useState<Record<string, RawHostScreenEntry>>({});
  const [throttledStreamText, setThrottledStreamText] = useState<Record<string, string>>({});

  const botsRef = useRef(bots);
  botsRef.current = bots;
  const statusesRef = useRef(botStatuses);
  statusesRef.current = botStatuses;

  const botIdsKey = useMemo(() => bots.map((b) => b.id).join(","), [bots]);

  // 1. 低频宿主画面轮询（仅依赖 activeEnabled 与 bot 列表变化，切离总控保活隐藏时立即停轮询）
  useEffect(() => {
    if (!activeEnabled) return;
    let cancelled = false;
    let runningPoll = false;

    const poll = async () => {
      if (runningPoll) return;
      runningPoll = true;
      try {
        const api = getBridge();
        const curBots = botsRef.current;
        const curStatuses = statusesRef.current;
        if (!api || !curBots.length) return;

        const browserByBot = new Map<string, any>();
        if (api.browser?.list) {
          const bList = (await api.browser.list().catch(() => [])) as any[];
          if (Array.isArray(bList)) {
            for (const b of bList) {
              if (b?.botId) browserByBot.set(String(b.botId), b);
            }
          }
        }

        const targets = [...curBots]
          .sort((a, b) => {
            const aScore = (curStatuses[a.id]?.state === "running" ? 2 : 0) + (browserByBot.has(a.id) ? 1 : 0);
            const bScore = (curStatuses[b.id]?.state === "running" ? 2 : 0) + (browserByBot.has(b.id) ? 1 : 0);
            return bScore - aScore;
          })
          .slice(0, 16);

        const nextHost: Record<string, RawHostScreenEntry> = {};
        await Promise.all(
          targets.map(async (bot) => {
            const browserInfo = browserByBot.get(bot.id);
            const browserOpen = Boolean(
              browserInfo &&
                (browserInfo.open !== undefined
                  ? browserInfo.open
                  : browserInfo.phase && browserInfo.phase !== "closed"),
            );
            let screenshotUrl: string | undefined;
            if (browserOpen && api.browser?.screenshot) {
              const shot = (await api.browser.screenshot(bot.id).catch(() => null)) as any;
              if (typeof shot === "string" && shot.startsWith("data:image")) screenshotUrl = shot;
              else if (typeof shot?.dataUrl === "string") screenshotUrl = shot.dataUrl;
              else if (typeof shot?.url === "string") screenshotUrl = shot.url;
            }

            let terminalInfo: RawHostScreenEntry["terminal"];
            if (!browserOpen && api.coding?.presence) {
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

            if (browserInfo || terminalInfo) {
              nextHost[bot.id] = {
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
              };
            }
          }),
        );

        if (!cancelled) setHostScreens(nextHost);
      } finally {
        runningPoll = false;
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), 3500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeEnabled, botIdsKey]);

  // 2. 流式文本预览以 240ms 节流同步到微缩屏，避免 8 路并发流式输出触发 60fps 全画布重绘
  const streamingRef = useRef(streaming);
  streamingRef.current = streaming;
  const hasStreaming = Object.keys(streaming).length > 0;

  useEffect(() => {
    if (!activeEnabled) return;
    const extract = () => {
      const next: Record<string, string> = {};
      for (const d of Object.values(streamingRef.current)) {
        if (!d?.botId) continue;
        const txt = d.blocks
          ?.filter((b) => b.type === "text")
          .map((b) => String((b as any).text || ""))
          .join("\n")
          .slice(-280);
        if (txt) next[d.botId] = txt;
      }
      setThrottledStreamText((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(next);
        if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === next[k])) {
          return prev;
        }
        return next;
      });
    };
    extract();
    if (!hasStreaming) return;
    const timer = setInterval(extract, 240);
    return () => clearInterval(timer);
  }, [activeEnabled, hasStreaming]);

  // 3. 纯内存合成最终屏幕数据（零 IPC 开销）
  return useMemo(() => {
    if (!enabled) return {};
    const out: Record<string, FleetScreenCardData> = {};
    for (const bot of bots) {
      const st = botStatuses[bot.id];
      const host = hostScreens[bot.id];
      out[bot.id] = buildFleetScreenData({
        botId: bot.id,
        browser: host?.browser,
        terminal: host?.terminal,
        streamPreview: throttledStreamText[bot.id] || "",
        running: st?.state === "running",
        currentTask: st?.currentTask,
      });
    }
    return out;
  }, [enabled, bots, botStatuses, hostScreens, throttledStreamText]);
}
