import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  ExternalLink,
  Globe,
  Hand,
  Play,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { getBridge } from "../../lib/bridge";

export function BrowserStageTab() {
  const activeBotId = useAppStore((s) => s.activeBotId);
  const browserState = useAppStore((s) => s.browserState);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const cmdOpen = useAppStore((s) => s.cmdOpen);
  const shortcutsOpen = useAppStore((s) => s.shortcutsOpen);
  const editingBotId = useAppStore((s) => s.editingBotId);
  const modalOccluding = cmdOpen || shortcutsOpen || !!editingBotId;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [urlInput, setUrlInput] = useState(browserState?.url || "https://");
  const [tabs, setTabs] = useState<Array<{ id: string; title?: string; url?: string; active?: boolean }>>([]);
  const [errorCount, setErrorCount] = useState(0);

  useEffect(() => {
    if (browserState?.url) setUrlInput(browserState.url);
  }, [browserState?.url]);

  useEffect(() => {
    const api = getBridge();
    if (!api || !activeBotId || !browserState?.open) return;
    let alive = true;
    const poll = async () => {
      try {
        const [tRes, cRes, nRes] = await Promise.all([
          api.browser.tabs(activeBotId).catch(() => null),
          api.browser.consoleLogs(activeBotId, { level: "error", limit: 15 }).catch(() => null),
          api.browser.networkLogs(activeBotId, { failedOnly: true, limit: 15 }).catch(() => null),
        ]);
        if (!alive) return;
        if (Array.isArray(tRes?.tabs)) setTabs(tRes.tabs);
        const cErr = Array.isArray(cRes?.entries) ? cRes.entries.length : Array.isArray(cRes) ? cRes.length : 0;
        const nErr = Array.isArray(nRes?.entries) ? nRes.entries.length : Array.isArray(nRes) ? nRes.length : 0;
        setErrorCount(cErr + nErr);
      } catch { /* ignore */ }
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => { alive = false; clearInterval(timer); };
  }, [activeBotId, browserState?.open, browserState?.url]);

  const sendBrowserErrorsToBot = async () => {
    const api = getBridge();
    if (!api || !activeBotId) return;
    const [cRes, nRes] = await Promise.all([
      api.browser.consoleLogs(activeBotId, { level: "error", limit: 15 }).catch(() => null),
      api.browser.networkLogs(activeBotId, { failedOnly: true, limit: 15 }).catch(() => null),
    ]);
    const cList = (cRes?.entries ?? cRes ?? []) as any[];
    const nList = (nRes?.entries ?? nRes ?? []) as any[];
    const lines = [
      `我在活体浏览器当前页面（${browserState?.url || urlInput}）捕获到以下报错，请帮我定位根因并修复：`,
      cList.length ? `\n【Console 错误】\n${cList.slice(0, 10).map((e) => `- ${e.message || e.text || JSON.stringify(e)}`).join("\n")}` : "",
      nList.length ? `\n【网络失败请求】\n${nList.slice(0, 10).map((e) => `- ${e.status || "ERR"} ${e.method || "GET"} ${e.url || ""}`).join("\n")}` : "",
    ].filter(Boolean).join("\n");
    await sendMessage(lines);
  };

  useEffect(() => {
    const api = getBridge();
    const el = stageRef.current;
    if (!api || !activeBotId || !el || modalOccluding || !browserState?.open) {
      if (api && activeBotId) void api.browser.show(activeBotId, false);
      return;
    }

    const syncBounds = () => {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) {
        void api.browser.show(activeBotId, false);
        return;
      }
      void api.browser.bounds(activeBotId, {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      });
      void api.browser.show(activeBotId, true);
    };

    syncBounds();
    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    window.addEventListener("resize", syncBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncBounds);
      void api.browser.show(activeBotId, false);
    };
  }, [activeBotId, browserState?.open, modalOccluding]);

  const handleOpen = async (target?: string) => {
    if (!activeBotId) return;
    const raw = (target ?? urlInput).trim();
    const url = raw && raw !== "https://" ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : "https://www.google.com";
    await getBridge()?.browser.open(activeBotId, url);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {browserState?.open && (
        <div className="flex items-center justify-between gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px]">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {tabs.map((t) => (
              <div
                key={t.id}
                onClick={() => activeBotId && void getBridge()?.browser.switchTab(activeBotId, t.id)}
                className={`inline-flex max-w-36 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 ${
                  t.active ? "bg-[var(--bg-surface)] font-medium text-[var(--fg-primary)] ring-1 ring-[var(--border-subtle)]" : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <span className="truncate">{t.title || t.url || "标签页"}</span>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); if (activeBotId) void getBridge()?.browser.closeTab(activeBotId, t.id); }}
                    className="cursor-pointer opacity-60 hover:opacity-100"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => activeBotId && void getBridge()?.browser.newTab(activeBotId, "about:blank")}
              title="新建标签页"
              className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void sendBrowserErrorsToBot()}
            title="读取当前页 Console 与失败网络请求，一键发给 Bot 定位修 Bug"
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
              errorCount > 0 ? "bg-rose-500/15 text-rose-500 hover:bg-rose-500/25" : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--accent)]"
            }`}
          >
            <Bug className="h-3 w-3" />
            {errorCount > 0 ? `${errorCount} 报错 · 喂给 Bot 修` : "抓报错修 Bug"}
          </button>
        </div>
      )}

      <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <button type="button" onClick={() => activeBotId && void getBridge()?.browser.back(activeBotId)} title="后退" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => activeBotId && void getBridge()?.browser.forward(activeBotId)} title="前进" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => activeBotId && void getBridge()?.browser.reload(activeBotId)} title="刷新" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
          <RefreshCw className={`h-3.5 w-3.5 ${browserState?.loading ? "animate-spin text-[var(--accent)]" : ""}`} />
        </button>
        <form
          className="flex min-w-0 flex-1 items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!activeBotId) return;
            const u = /^https?:\/\//i.test(urlInput.trim()) ? urlInput.trim() : `https://${urlInput.trim()}`;
            if (browserState?.open) void getBridge()?.browser.goto(activeBotId, u);
            else void handleOpen(u);
          }}
        >
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="输入网址回车打开…"
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
        </form>
        {browserState?.url && (
          <button type="button" onClick={() => void getBridge()?.browser.openExternal(browserState.url!)} title="系统浏览器打开" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {browserState?.takeover && (
        <div className="takeover-glow flex items-center justify-between gap-2 border-b border-amber-500/40 bg-[var(--amber-soft)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs text-amber-600 dark:text-amber-400">
            <Hand className="h-4 w-4 shrink-0" />
            <span className="truncate font-medium">{browserState.takeoverReason || "请在下方网页完成登录或验证码"}</span>
          </div>
          <button
            type="button"
            onClick={() => void sendMessage("我已在浏览器完成操作，请继续下一步。")}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-semibold text-black hover:bg-amber-400"
          >
            <Play className="h-3 w-3 fill-current" />
            完成，继续
          </button>
        </div>
      )}

      <div ref={stageRef} className="relative flex flex-1 items-center justify-center bg-[var(--bg-canvas)]">
        {!browserState?.open && (
          <div className="max-w-xs px-6 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--bg-elevated)] text-[var(--fg-muted)]">
              <Globe className="h-5 w-5" />
            </div>
            <p className="mt-3 text-xs font-semibold text-[var(--fg-primary)]">Bot 专属活体浏览器</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
              隔离登录态与 Cookie；AI 操作网页时在此实时呈现，遇验证码可直接鼠标接管。
            </p>
            <button
              type="button"
              onClick={() => void handleOpen()}
              className="mt-4 cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              启动浏览器会话
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
