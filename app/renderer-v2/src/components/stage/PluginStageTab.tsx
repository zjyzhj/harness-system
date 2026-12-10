import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  RefreshCw,
  Sparkles,
  AlertTriangle,
  ExternalLink,
  Wrench,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { getBridge, formatError } from "../../lib/bridge";

interface StagePanelItem {
  pluginId: string;
  pluginName: string;
  panelId: string;
  title: string;
  description?: string;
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
  const [htmlDoc, setHtmlDoc] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [healing, setHealing] = useState(false);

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
            });
          }
        }
      }
      setPanels(list);
      // 若当前聚焦的面板所属插件已被停用或卸载，立即清空焦点，避免继续请求已卸载插件报错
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

  const loadPanelHtml = useCallback(async () => {
    if (!currentTarget) {
      setHtmlDoc("");
      return;
    }
    const api = getBridge();
    if (!api?.plugins) return;
    setLoading(true);
    setPanelError(null);
    try {
      const doc = await api.plugins.renderPanel(
        currentTarget.pluginId,
        currentTarget.panelId,
        dark ? "dark" : "light",
      );
      setHtmlDoc(doc.html);
    } catch (e) {
      setPanelError(formatError(e));
    } finally {
      setLoading(false);
    }
  }, [currentTarget, dark]);

  useEffect(() => {
    void loadPanelHtml();
  }, [loadPanelHtml]);

  // 实时同步亮暗主题到沙箱 iframe
  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { __harnessPluginHost: true, type: "theme_sync", dark },
      "*",
    );
  }, [dark]);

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

  // 监听来自沙箱 iframe 的 postMessage RPC、回传对话与前端报错捕获
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data;
      if (!d || typeof d !== "object" || !d.__harnessPluginPanel) return;
      if (!currentTarget || d.pluginId !== currentTarget.pluginId) return;

      if (d.action === "rpc") {
        const api = getBridge();
        void api?.plugins
          ?.panelRpc(d.pluginId, d.method, d.params)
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
            iframeRef.current?.contentWindow?.postMessage(
              {
                __harnessPluginHost: true,
                type: "rpc_res",
                id: d.id,
                ok: false,
                error: formatError(err),
              },
              "*",
            );
          });
      } else if (d.action === "send_to_bot" && d.prompt) {
        void sendMessage(String(d.prompt));
        pushToast({ tone: "success", title: "已将插件面板指令发给当前智能体" });
      } else if (d.action === "panel_error" && d.message) {
        setPanelError(String(d.message));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [currentTarget, pushToast, sendMessage]);

  const handleAiHeal = async () => {
    if (!currentTarget || healing) return;
    const api = getBridge();
    if (!api?.plugins) return;
    setHealing(true);
    try {
      const res = await api.plugins.aiGenerate(
        `修复面板 "${currentTarget.title}" 的报错：${panelError || "界面运行异常"}`,
        { existingPluginId: currentTarget.pluginId, fixErrorOnly: true },
      );
      if (res?.ok) {
        pushToast({ tone: "success", title: "AI 已修复插件面板并完成热重载" });
        await loadPanelHtml();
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
          前往插件市场一键安装「HTTP 接口工作台」「上下文折叠护卫」「番茄心流冲刺」，或用零代码 / AI 现场造一个专属交互面板。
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Blocks className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <select
            value={currentTarget ? `${currentTarget.pluginId}::${currentTarget.panelId}` : ""}
            onChange={(e) => {
              const [pluginId, panelId] = e.target.value.split("::");
              if (pluginId && panelId) setActivePluginPanel({ pluginId, panelId });
            }}
            className="min-w-0 flex-1 truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--fg-primary)] outline-none"
          >
            {panels.map((p) => (
              <option key={`${p.pluginId}::${p.panelId}`} value={`${p.pluginId}::${p.panelId}`}>
                {p.title} · {p.pluginName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void loadPanelHtml()}
            className="cursor-pointer rounded-md p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            title="热刷新当前插件面板"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => setSpace("capabilities", "plugins")}
            className="cursor-pointer rounded-md p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            title="前往插件工坊管理或二开此面板"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {panelError && (
        <div className="flex items-center justify-between gap-2 border-b border-rose-500/25 bg-rose-500/10 px-3.5 py-2 text-[11.5px] text-rose-400">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">面板异常：{panelError}</span>
          </span>
          <button
            type="button"
            disabled={healing}
            onClick={() => void handleAiHeal()}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            <Wrench className="h-3 w-3" />
            {healing ? "AI 修复中…" : "一键 AI 修复"}
          </button>
        </div>
      )}

      <div className="relative min-h-0 flex-1 bg-[var(--bg-canvas)]">
        {htmlDoc ? (
          <iframe
            ref={iframeRef}
            title={currentTarget?.title || "Plugin Stage"}
            sandbox="allow-scripts"
            srcDoc={htmlDoc}
            className="h-full w-full border-0"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-[var(--fg-muted)]">
            {loading ? "正在装载沙箱面板…" : "未加载面板内容"}
          </div>
        )}
      </div>
    </div>
  );
}
