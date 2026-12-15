import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  RefreshCw,
  Sparkles,
  AlertTriangle,
  ExternalLink,
  Wrench,
  RotateCcw,
  ScrollText,
  X,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { getBridge, formatError } from "../../lib/bridge";

interface PluginLogItem {
  at: number;
  level: "info" | "warn" | "error";
  message: string;
}

interface StagePanelItem {
  pluginId: string;
  pluginName: string;
  panelId: string;
  title: string;
  description?: string;
  status?: string;
  executionMode?: string;
  diagnostic?: { summary?: string; suggestion?: string; fixableByAi?: boolean };
  logs?: PluginLogItem[];
}

function readHostThemeTokens() {
  if (typeof window === "undefined") return {};
  const cs = getComputedStyle(document.documentElement);
  const pick = (name: string) => cs.getPropertyValue(name).trim() || undefined;
  return {
    bg: pick("--bg-canvas"),
    surface: pick("--bg-surface"),
    elevated: pick("--bg-elevated"),
    border: pick("--border-subtle"),
    fg: pick("--fg-primary"),
    secondary: pick("--fg-secondary"),
    muted: pick("--fg-muted"),
    accent: pick("--accent"),
    accentSoft: pick("--accent-soft"),
  };
}

function formatPanelLabel(p: StagePanelItem): string {
  const title = (p.title || "").trim();
  const name = (p.pluginName || "").trim();
  if (!name || name === title || title.includes(name)) return title || p.panelId;
  if (name.includes(title)) return title;
  return `${title} · ${name}`;
}

export function PluginStageTab() {
  const dark = useAppStore((s) => s.dark);
  const activePluginPanel = useAppStore((s) => s.activePluginPanel);
  const setActivePluginPanel = useAppStore((s) => s.setActivePluginPanel);
  const setSpace = useAppStore((s) => s.setSpace);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const pushToast = useAppStore((s) => s.pushToast);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [panels, setPanels] = useState<StagePanelItem[]>([]);
  const [fallbackHtml, setFallbackHtml] = useState<string>("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [reloadingWorker, setReloadingWorker] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [healing, setHealing] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);

  // Electron 主/副窗口统一走独立沙箱协议 harness-plugin://，彻底规避 about:srcdoc 继承父窗口严苛 script-src 'self' CSP 导致交互失效的问题
  const useCustomProtocol = useMemo(() => {
    if (typeof window === "undefined") return false;
    return Boolean(getBridge()?.plugins) && (window.location.protocol === "file:" || navigator.userAgent.includes("Electron"));
  }, []);

  const loadAvailablePanels = useCallback(async () => {
    const api = getBridge();
    if (!api?.plugins) return;
    try {
      const snap = await api.plugins.snapshot();
      const list: StagePanelItem[] = [];
      for (const p of snap?.installed ?? []) {
        if (!p.enabled) continue;
        const pPanels =
          Array.isArray(p.registeredPanels) && p.registeredPanels.length > 0
            ? p.registeredPanels
            : p.manifest?.contributes?.panels ?? [];
        for (const pan of pPanels) {
          if (pan.slot === "stage") {
            list.push({
              pluginId: p.id,
              pluginName: p.manifest?.name || p.id,
              panelId: pan.id,
              title: pan.title || p.manifest?.name || pan.id,
              description: pan.description,
              status: p.status,
              executionMode: p.executionMode,
              diagnostic: p.diagnostic,
              logs: Array.isArray(p.logs) ? p.logs.slice(-40) : [],
            });
          }
        }
      }
      setPanels(list);
      const cur = useAppStore.getState().activePluginPanel;
      if (cur && !list.some((p) => p.pluginId === cur.pluginId && p.panelId === cur.panelId)) {
        useAppStore.getState().setActivePluginPanel(null);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void loadAvailablePanels();
    const api = getBridge();
    const unsub = api?.onAppChanged?.((what) => {
      if (what === "plugins") void loadAvailablePanels();
    });
    return () => {
      unsub?.();
    };
  }, [loadAvailablePanels]);

  const currentTarget = useMemo(() => {
    if (activePluginPanel) {
      const hit = panels.find(
        (p) =>
          p.pluginId === activePluginPanel.pluginId &&
          p.panelId === activePluginPanel.panelId,
      );
      if (hit) return hit;
    }
    return panels[0] ?? null;
  }, [activePluginPanel, panels]);

  const currentTargetKey = currentTarget ? `${currentTarget.pluginId}::${currentTarget.panelId}` : "";

  const pushThemeToIframe = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      {
        __harnessPluginHost: true,
        type: "theme_sync",
        dark: document.documentElement.classList.contains("dark"),
        tokens: readHostThemeTokens(),
      },
      "*",
    );
  }, []);

  // 仅在切换插件面板或用户显式刷新时重载 iframe（切换亮暗主题 / 调色盘只走 postMessage，绝不重置正在计时的插件状态）
  const iframeSrc = useMemo(() => {
    if (!currentTarget || !useCustomProtocol) return "";
    const q = new URLSearchParams({
      pluginId: currentTarget.pluginId,
      panelId: currentTarget.panelId,
      theme: dark ? "dark" : "light",
      v: String(reloadNonce),
    });
    return `harness-plugin://panel?${q.toString()}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTargetKey, reloadNonce, useCustomProtocol]);

  useEffect(() => {
    setPanelError(null);
    if (!currentTarget) {
      setFallbackHtml("");
      setLoading(false);
      return;
    }
    if (useCustomProtocol) {
      setLoading(true);
      return;
    }
    const api = getBridge();
    if (!api?.plugins) return;
    setLoading(true);
    void api.plugins
      .renderPanel(currentTarget.pluginId, currentTarget.panelId, dark ? "dark" : "light")
      .then((doc) => setFallbackHtml(doc.html))
      .catch((e) => setPanelError(formatError(e)))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTargetKey, reloadNonce, useCustomProtocol]);

  // 实时监听宿主暗亮模式与调色盘（data-palette）切换，零闪烁同步至沙箱 iframe
  useEffect(() => {
    pushThemeToIframe();
    const obs = new MutationObserver(() => pushThemeToIframe());
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-palette", "style"],
    });
    return () => obs.disconnect();
  }, [dark, pushThemeToIframe]);

  // 后端 ctx.ui.emit 实时广播进当前打开的插件面板
  useEffect(() => {
    const api = getBridge();
    if (!api?.onPluginUiEvent || !currentTarget) return;
    const unsub = api.onPluginUiEvent((ev: { pluginId: string; event: string; payload: unknown }) => {
      if (ev?.pluginId !== currentTarget.pluginId) return;
      iframeRef.current?.contentWindow?.postMessage(
        {
          __harnessPluginHost: true,
          type: "plugin_event",
          event: ev.event,
          payload: ev.payload,
        },
        "*",
      );
    });
    return () => {
      unsub?.();
    };
  }, [currentTarget]);

  // 监听来自沙箱 iframe 的 postMessage RPC、回传对话、Toast、命令与前端报错捕获
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data;
      if (!d || typeof d !== "object" || !d.__harnessPluginPanel) return;
      if (iframeRef.current?.contentWindow && ev.source !== iframeRef.current.contentWindow) return;
      if (!currentTarget || d.pluginId !== currentTarget.pluginId) return;

      if (d.action === "panel_ready") {
        setLoading(false);
        pushThemeToIframe();
        return;
      }

      if (d.action === "rpc") {
        const api = getBridge();
        if (!api?.plugins?.panelRpc) {
          iframeRef.current?.contentWindow?.postMessage(
            {
              __harnessPluginHost: true,
              type: "rpc_res",
              id: d.id,
              ok: false,
              error: "宿主插件通信桥未就绪",
            },
            "*",
          );
          return;
        }
        void api.plugins
          .panelRpc(d.pluginId, d.method, d.params)
          .then((res) => {
            iframeRef.current?.contentWindow?.postMessage(
              {
                __harnessPluginHost: true,
                type: "rpc_res",
                id: d.id,
                ok: true,
                result: res?.result,
              },
              "*",
            );
          })
          .catch((err) => {
            const msg = formatError(err);
            iframeRef.current?.contentWindow?.postMessage(
              {
                __harnessPluginHost: true,
                type: "rpc_res",
                id: d.id,
                ok: false,
                error: msg,
              },
              "*",
            );
          });
      } else if (d.action === "send_to_bot" && d.prompt) {
        const st = useAppStore.getState();
        if (!st.activeBotId && !st.activeGroupId) {
          pushToast({
            tone: "error",
            title: "尚未选中智能体或群聊",
            detail: "请先在左侧列表选择一个智能体后再发送插件指令",
          });
          return;
        }
        if (st.space !== "chat") setSpace("chat");
        void sendMessage(String(d.prompt));
        pushToast({ tone: "success", title: "已将插件面板指令发给当前智能体" });
      } else if (d.action === "toast" && d.title) {
        const tone = d.tone === "success" || d.tone === "error" || d.tone === "info" ? d.tone : "info";
        pushToast({ tone, title: String(d.title), detail: d.detail ? String(d.detail) : undefined });
      } else if (d.action === "execute_command" && d.commandId) {
        void getBridge()?.plugins
          ?.executeCommand(d.pluginId, String(d.commandId), d.args)
          .then((res) => {
            pushToast({ tone: "success", title: "插件命令已执行", detail: res?.output });
          })
          .catch((err) => {
            pushToast({ tone: "error", title: "插件命令执行失败", detail: formatError(err) });
          });
      } else if (d.action === "panel_error" && d.message) {
        setPanelError(String(d.message));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [currentTarget, pushThemeToIframe, pushToast, sendMessage, setSpace]);

  const handleRefreshPanel = () => {
    setPanelError(null);
    setReloadNonce((n) => n + 1);
  };

  const handleReloadWorker = async () => {
    if (!currentTarget || reloadingWorker) return;
    const api = getBridge();
    if (!api?.plugins?.reload) return;
    setReloadingWorker(true);
    setPanelError(null);
    try {
      await api.plugins.reload(currentTarget.pluginId);
      await loadAvailablePanels();
      setReloadNonce((n) => n + 1);
      pushToast({ tone: "success", title: `已重启插件沙箱「${currentTarget.title}」` });
    } catch (e) {
      const msg = formatError(e);
      setPanelError(msg);
      pushToast({ tone: "error", title: "重启插件沙箱失败", detail: msg });
    } finally {
      setReloadingWorker(false);
    }
  };

  const handleAiHeal = async () => {
    if (!currentTarget || healing) return;
    const api = getBridge();
    if (!api?.plugins) return;
    setHealing(true);
    try {
      const res = await api.plugins.aiGenerate(
        `修复面板 "${currentTarget.title}" 的报错：${panelError || currentTarget.diagnostic?.summary || "界面运行异常"}`,
        { existingPluginId: currentTarget.pluginId, fixErrorOnly: true },
      );
      if (res?.ok) {
        pushToast({ tone: "success", title: "AI 已修复插件面板并完成热重载" });
        setPanelError(null);
        await loadAvailablePanels();
        setReloadNonce((n) => n + 1);
      } else {
        pushToast({ tone: "error", title: "自动修复未成功", detail: res?.error });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "自动修复异常", detail: formatError(e) });
    } finally {
      setHealing(false);
    }
  };

  if (panels.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Blocks className="h-6 w-6" />
        </div>
        <div className="mt-3 text-sm font-semibold text-[var(--fg-primary)]">
          尚未启用带舞台面板的插件
        </div>
        <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[var(--fg-muted)]">
          前往插件市场一键安装「番茄心流冲刺」「HTTP 接口工作台」「上下文折叠护卫」，或用零代码 / AI 现场造一个专属交互面板。
        </p>
        <button
          type="button"
          onClick={() => setSpace("capabilities", "plugins")}
          className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90"
        >
          <Sparkles className="h-3.5 w-3.5" />
          打开插件市场与工坊
        </button>
      </div>
    );
  }

  const runtimeErrorText =
    panelError ||
    (currentTarget?.status === "error" || currentTarget?.status === "crashed"
      ? currentTarget.diagnostic?.summary || "插件运行异常"
      : null);

  const statusMeta =
    currentTarget?.status === "active"
      ? { dot: "bg-emerald-500", label: "运行中" }
      : currentTarget?.status === "lazy"
        ? { dot: "bg-sky-400", label: "待唤醒" }
        : currentTarget?.status === "needs_secret"
          ? { dot: "bg-amber-400", label: "缺密钥" }
          : currentTarget?.status === "error" || currentTarget?.status === "crashed"
            ? { dot: "bg-rose-500", label: "异常" }
            : { dot: "bg-[var(--fg-muted)]", label: "就绪" };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 极简工具头栏：去重面板选择 + 运行态指示 + 重载/日志/管理 */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-secondary)]"
            title={`沙箱模式：${currentTarget?.executionMode || "worker"}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
            {statusMeta.label}
          </span>
          <select
            value={currentTargetKey}
            onChange={(e) => {
              const [pluginId, panelId] = e.target.value.split("::");
              if (pluginId && panelId) setActivePluginPanel({ pluginId, panelId });
            }}
            className="min-w-0 flex-1 truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          >
            {panels.map((p) => (
              <option key={`${p.pluginId}::${p.panelId}`} value={`${p.pluginId}::${p.panelId}`}>
                {formatPanelLabel(p)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={handleRefreshPanel}
            className="cursor-pointer rounded-md p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            title="刷新面板视图"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            disabled={reloadingWorker}
            onClick={() => void handleReloadWorker()}
            className="cursor-pointer rounded-md p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-50"
            title="重启插件沙箱（重载后端逻辑）"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${reloadingWorker ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => setLogsOpen((v) => !v)}
            className={`cursor-pointer rounded-md p-1.5 transition-colors ${
              logsOpen
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            }`}
            title="查看插件运行日志"
          >
            <ScrollText className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSpace("capabilities", "plugins")}
            className="cursor-pointer rounded-md p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            title="前往插件市场与工坊管理或二开"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {runtimeErrorText && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/25 bg-rose-500/10 px-3.5 py-2 text-[11.5px] text-rose-400">
          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate" title={runtimeErrorText}>
              面板异常：{runtimeErrorText}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={reloadingWorker}
              onClick={() => void handleReloadWorker()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              重载
            </button>
            <button
              type="button"
              disabled={healing}
              onClick={() => void handleAiHeal()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              <Wrench className="h-3 w-3" />
              {healing ? "AI 修复中…" : "一键 AI 修复"}
            </button>
          </div>
        </div>
      )}

      {/* 沙箱插件面板主体 */}
      <div className="relative min-h-0 flex-1 bg-[var(--bg-canvas)]">
        {useCustomProtocol ? (
          iframeSrc ? (
            <iframe
              key={`${currentTargetKey}:${reloadNonce}`}
              ref={iframeRef}
              title={currentTarget?.title || "Plugin Stage"}
              sandbox="allow-scripts allow-forms"
              src={iframeSrc}
              onLoad={() => {
                setLoading(false);
                pushThemeToIframe();
              }}
              className="h-full w-full border-0 bg-[var(--bg-canvas)]"
            />
          ) : null
        ) : fallbackHtml ? (
          <iframe
            key={`${currentTargetKey}:${reloadNonce}`}
            ref={iframeRef}
            title={currentTarget?.title || "Plugin Stage"}
            sandbox="allow-scripts allow-forms"
            srcDoc={fallbackHtml}
            onLoad={() => {
              setLoading(false);
              pushThemeToIframe();
            }}
            className="h-full w-full border-0 bg-[var(--bg-canvas)]"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-[var(--fg-muted)]">
            {loading ? "正在装载沙箱面板…" : "未加载面板内容"}
          </div>
        )}
      </div>

      {/* 可折叠的插件实时日志抽屉 */}
      {logsOpen && (
        <div className="max-h-44 shrink-0 overflow-auto border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px]">
          <div className="mb-1.5 flex items-center justify-between text-[var(--fg-muted)]">
            <span className="font-medium text-[var(--fg-secondary)]">
              运行日志 · {currentTarget?.pluginId}
            </span>
            <button
              type="button"
              onClick={() => setLogsOpen(false)}
              className="cursor-pointer rounded p-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {currentTarget?.logs?.length ? (
            <div className="space-y-1 font-mono">
              {currentTarget.logs.slice(-15).map((log, i) => (
                <div
                  key={`${log.at}-${i}`}
                  className={
                    log.level === "error"
                      ? "text-rose-400"
                      : log.level === "warn"
                        ? "text-amber-400"
                        : "text-[var(--fg-muted)]"
                  }
                >
                  <span className="opacity-60">
                    {new Date(log.at).toLocaleTimeString([], { hour12: false })}{" "}
                  </span>
                  {log.message}
                </div>
              ))}
            </div>
          ) : (
            <div className="py-2 text-[var(--fg-muted)]">暂无运行日志</div>
          )}
        </div>
      )}
    </div>
  );
}
