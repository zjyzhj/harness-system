import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  Camera,
  Compass,
  ExternalLink,
  FileDown,
  Globe,
  Hand,
  KeyRound,
  Link2Off,
  Play,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { getBridge, formatError } from "../../lib/bridge";

interface CdpUiStatus {
  enabled: boolean;
  connected: boolean;
  port: number;
  browserName?: string;
  tabCount: number;
  installedBrowsers: Array<{ id: "chrome" | "edge" | "brave" | "arc"; label: string }>;
  error?: string;
}

export function BrowserStageTab() {
  const space = useAppStore((s) => s.space);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const browserState = useAppStore((s) => s.browserState);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const setSpace = useAppStore((s) => s.setSpace);
  const pushToast = useAppStore((s) => s.pushToast);
  const cmdOpen = useAppStore((s) => s.cmdOpen);
  const shortcutsOpen = useAppStore((s) => s.shortcutsOpen);
  const editingBotId = useAppStore((s) => s.editingBotId);
  const [domModalOpen, setDomModalOpen] = useState(false);
  const isDetachedWindow =
    typeof window !== "undefined" && Boolean(new URLSearchParams(window.location.search).get("detached"));
  const isChatVisible = space === "chat" || isDetachedWindow;

  useEffect(() => {
    if (typeof document === "undefined" || !isChatVisible) {
      setDomModalOpen(false);
      return;
    }
    const probe = () => {
      setDomModalOpen(Boolean(document.querySelector('[role="dialog"], [data-occludes-webview="true"], .fixed.inset-0.z-50')));
    };
    probe();
    const obs = new MutationObserver(probe);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [isChatVisible]);

  const modalOccluding = !isChatVisible || cmdOpen || shortcutsOpen || !!editingBotId || domModalOpen;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [urlInput, setUrlInput] = useState(browserState?.url || "https://");
  const [tabs, setTabs] = useState<Array<{ id: string; title?: string; url?: string; active?: boolean }>>([]);
  const [errorCount, setErrorCount] = useState(0);
  const [cdpStatus, setCdpStatus] = useState<CdpUiStatus | null>(null);
  const [cdpBusy, setCdpBusy] = useState(false);
  const [cdpMirrorUrl, setCdpMirrorUrl] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const isCdpConnected = Boolean(cdpStatus?.enabled && cdpStatus?.connected);
  const isBrowserActive = Boolean(browserState?.open || isCdpConnected);

  const refreshCdpStatus = useCallback(async () => {
    const st = (await getBridge()?.browser?.cdpStatus?.().catch(() => null)) as CdpUiStatus | null;
    if (st) setCdpStatus(st);
  }, []);

  useEffect(() => {
    void refreshCdpStatus();
  }, [refreshCdpStatus]);

  useEffect(() => {
    if (browserState?.url) setUrlInput(browserState.url);
  }, [browserState?.url]);

  useEffect(() => {
    const api = getBridge();
    if (!api || !activeBotId || !isBrowserActive || !isChatVisible) return;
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
        const cItems = Array.isArray(cRes?.items) ? cRes.items : Array.isArray(cRes?.entries) ? cRes.entries : Array.isArray(cRes) ? cRes : [];
        const nItems = Array.isArray(nRes?.items) ? nRes.items : Array.isArray(nRes?.entries) ? nRes.entries : Array.isArray(nRes) ? nRes : [];
        setErrorCount(cItems.length + nItems.length);
        if (isCdpConnected) {
          const shot = (await api.browser.screenshot(activeBotId).catch(() => null)) as any;
          if (alive && shot?.dataUrl) setCdpMirrorUrl(shot.dataUrl);
        }
      } catch { /* ignore */ }
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => { alive = false; clearInterval(timer); };
  }, [activeBotId, isBrowserActive, isChatVisible, browserState?.url, isCdpConnected]);

  const sendBrowserErrorsToBot = async () => {
    const api = getBridge();
    if (!api || !activeBotId) return;
    const [cRes, nRes] = await Promise.all([
      api.browser.consoleLogs(activeBotId, { level: "error", limit: 15 }).catch(() => null),
      api.browser.networkLogs(activeBotId, { failedOnly: true, includeBody: true, limit: 15 }).catch(() => null),
    ]);
    const cList = (Array.isArray(cRes?.items) ? cRes.items : Array.isArray(cRes?.entries) ? cRes.entries : Array.isArray(cRes) ? cRes : []) as any[];
    const nList = (Array.isArray(nRes?.items) ? nRes.items : Array.isArray(nRes?.entries) ? nRes.entries : Array.isArray(nRes) ? nRes : []) as any[];
    if (!cList.length && !nList.length) {
      pushToast({ tone: "info", title: "当前页面暂无 Console 错误或 4xx/5xx 失败请求" });
      return;
    }
    const lines = [
      `我在活体浏览器当前页面（${browserState?.url || urlInput}）捕获到以下报错，请帮我定位根因并修复：`,
      cList.length ? `\n【Console 错误】\n${cList.slice(0, 10).map((e) => `- ${e.message || e.text || JSON.stringify(e)}`).join("\n")}` : "",
      nList.length
        ? `\n【网络失败请求】\n${nList
            .slice(0, 10)
            .map((e) => {
              const st = e.error ? `ERR:${e.error}` : (e.statusCode ?? e.status ?? "ERR");
              const body = e.responseBody ? `\n  响应摘要: ${String(e.responseBody).replace(/\s+/g, " ").slice(0, 260)}` : "";
              return `- ${st} ${e.method || "GET"} ${e.url || ""}${body}`;
            })
            .join("\n")}`
        : "",
    ].filter(Boolean).join("\n");
    await sendMessage(lines);
  };

  const handleSendSomScreenshot = async () => {
    const api = getBridge();
    if (!api || !activeBotId || actionBusy) return;
    setActionBusy(true);
    try {
      const shot = (await api.browser.screenshot(activeBotId, { annotate: true })) as any;
      if (!shot?.ok || !shot.dataUrl) {
        pushToast({ tone: "warn", title: shot?.error || "请先启动浏览器会话后再截屏" });
        return;
      }
      if (isCdpConnected) setCdpMirrorUrl(shot.dataUrl);
      await sendMessage("这是当前网页带 [e1]/[e2] Set-of-Marks 编号的实时画面，请结合画面编号帮我分析或执行下一步操作。", {
        attachments: [{ type: "image", name: "som-annotated-page.jpg", dataUrl: shot.dataUrl }],
      });
      pushToast({ tone: "success", title: "已将带 [e1]/[e2] 视觉标记的截图发给智能体" });
    } catch (e) {
      pushToast({ tone: "error", title: "标注截屏失败", detail: formatError(e) });
    } finally {
      setActionBusy(false);
    }
  };

  const handleExportPdf = async () => {
    const api = getBridge();
    if (!api || !activeBotId || actionBusy) return;
    setActionBusy(true);
    try {
      const r = (await api.browser.pdf?.(activeBotId)) as { ok?: boolean; path?: string; error?: string } | undefined;
      if (!r?.ok || !r.path) {
        pushToast({ tone: "warn", title: r?.error || "导出 PDF 失败（请确认已打开网页）" });
        return;
      }
      pushToast({
        tone: "success",
        title: "网页已导出为 PDF",
        detail: r.path,
        action: { label: "在访达显示", onClick: () => void api.system?.reveal?.(r.path!) },
      });
    } catch (e) {
      pushToast({ tone: "error", title: "导出 PDF 失败", detail: formatError(e) });
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleCdp = async () => {
    const api = getBridge();
    if (!api?.browser?.cdpConnect || cdpBusy) return;
    setCdpBusy(true);
    try {
      if (isCdpConnected) {
        const st = (await api.browser.cdpDisconnect?.()) as CdpUiStatus;
        setCdpStatus(st);
        setCdpMirrorUrl(null);
        pushToast({ tone: "info", title: "已断开外部 Chrome 桥接，切回内置隔离浏览器" });
        return;
      }
      const raw = urlInput.trim();
      const targetUrl = raw && raw !== "https://" ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : "https://www.google.com";
      const st = (await api.browser.cdpConnect({ port: 9222, launch: true, url: targetUrl })) as CdpUiStatus;
      setCdpStatus(st);
      if (st?.connected) {
        if (activeBotId) await api.browser.open(activeBotId, targetUrl).catch(() => {});
        pushToast({
          tone: "success",
          title: `已桥接本机 ${st.browserName || "Chrome"} (:9222)`,
          detail: "智能体所有 browser.* 操作将在该真实浏览器中执行，登录态永久保留",
        });
      } else {
        pushToast({ tone: "warn", title: "未能连接本机浏览器", detail: st?.error });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "CDP 连接异常", detail: formatError(e) });
    } finally {
      setCdpBusy(false);
    }
  };

  useEffect(() => {
    const api = getBridge();
    const el = stageRef.current;
    if (!api || !activeBotId || !el || modalOccluding || !browserState?.open || isCdpConnected) {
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
  }, [activeBotId, browserState?.open, modalOccluding, isCdpConnected]);

  const handleOpen = async (target?: string) => {
    if (!activeBotId) return;
    const raw = (target ?? urlInput).trim();
    const url = raw && raw !== "https://" ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : "https://www.google.com";
    await getBridge()?.browser.open(activeBotId, url);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 引擎模式与高阶工具条（真 Chrome CDP 直连 / SoM 标注截屏 / PDF 导出 / 登录保险库） */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px]">
        <button
          type="button"
          disabled={cdpBusy}
          onClick={() => void handleToggleCdp()}
          title={isCdpConnected ? "点击断开外部浏览器并切回内置隔离视图" : "一键拉起或附着本机真 Chrome/Edge（保留全部登录态与扩展）"}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 font-medium transition-colors disabled:opacity-50 ${
            isCdpConnected
              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          }`}
        >
          {isCdpConnected ? <Link2Off className="h-3 w-3" /> : <Compass className="h-3 w-3" />}
          {cdpBusy ? "连接中…" : isCdpConnected ? `已连真 Chrome (:${cdpStatus?.port || 9222})` : "连接本机真 Chrome"}
        </button>

        <div className="flex items-center gap-1">
          {isBrowserActive && (
            <>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleSendSomScreenshot()}
                title="截取带 [e1]/[e2] Set-of-Marks 视觉框的画面发给智能体看图操控"
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
              >
                <Camera className="h-3 w-3" />
                SoM 截屏
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleExportPdf()}
                title="将当前网页完整导出为本地 PDF"
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
              >
                <FileDown className="h-3 w-3" />
                PDF
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setSpace("settings", "security")}
            title="管理网站登录保险库（供智能体 browser.fillLogin 免密自动填表）"
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <KeyRound className="h-3 w-3" />
            登录库
          </button>
        </div>
      </div>

      {isBrowserActive && (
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
            title="读取当前页 Console 错误与 4xx/5xx 失败网络请求（含响应正文），一键发给 Bot 定位修 Bug"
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
            if (isBrowserActive) void getBridge()?.browser.goto(activeBotId, u);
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

      <div ref={stageRef} className="relative flex flex-1 items-center justify-center overflow-auto bg-[var(--bg-canvas)]">
        {isCdpConnected ? (
          <div className="flex h-full w-full flex-col items-center justify-center p-3 text-center">
            {cdpMirrorUrl ? (
              <img
                src={cdpMirrorUrl}
                alt="Chrome CDP 实时镜像"
                className="max-h-full w-full rounded-xl border border-[var(--border-subtle)] object-contain shadow-sm"
              />
            ) : (
              <div className="max-w-xs space-y-2">
                <Compass className="mx-auto h-8 w-8 text-emerald-500" />
                <p className="text-xs font-semibold text-[var(--fg-primary)]">
                  已直连外部 {cdpStatus?.browserName || "Google Chrome"}
                </p>
                <p className="text-[11px] text-[var(--fg-muted)]">
                  智能体所有网页操作正在你本机的真实 Chrome 窗口中执行，可直接切换到 Chrome 窗口交互。
                </p>
              </div>
            )}
          </div>
        ) : (
          !browserState?.open && (
            <div className="max-w-xs px-6 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--bg-elevated)] text-[var(--fg-muted)]">
                <Globe className="h-5 w-5" />
              </div>
              <p className="mt-3 text-xs font-semibold text-[var(--fg-primary)]">Bot 专属活体浏览器</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                支持内置每 Bot 独立隔离会话，或点击顶部「连接本机真 Chrome」复用真实浏览器登录态与扩展。
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleOpen()}
                  className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  启动内置浏览器
                </button>
                <button
                  type="button"
                  disabled={cdpBusy}
                  onClick={() => void handleToggleCdp()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                >
                  <Compass className="h-3.5 w-3.5" />
                  连接真 Chrome
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
