import React, { useEffect, useState } from "react";
import { Plug, ExternalLink, RefreshCw, X, CheckCircle2, Sparkles } from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface AppConnectorMeta {
  id: string;
  name: string;
  badge: string;
  color: string;
  desc: string;
}

const FEATURED_APPS: AppConnectorMeta[] = [
  { id: "google", name: "Google Workspace", badge: "G", color: "#ea4335", desc: "Gmail、日历与云端文档" },
  { id: "github", name: "GitHub", badge: "GH", color: "#24292f", desc: "仓库、PR 审查与 Issue 联动" },
  { id: "slack", name: "Slack", badge: "S", color: "#4a154b", desc: "频道消息与团队提醒" },
  { id: "notion", name: "Notion", badge: "N", color: "#111827", desc: "知识库与项目页面读写" },
  { id: "linear", name: "Linear", badge: "L", color: "#5e6ad2", desc: "工单同步与研发排期" },
];

export function ConnectedAppsDock() {
  const setSpace = useAppStore((s) => s.setSpace);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const [open, setOpen] = useState(false);
  const [connectedKeys, setConnectedKeys] = useState<string[]>([]);
  const [mcpCount, setMcpCount] = useState(0);
  const [integrationReadyCount, setIntegrationReadyCount] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadStatus = async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const [comp, mcps, integ] = await Promise.all([
        api.composio?.status?.().catch(() => null) as Promise<{ accounts?: Array<{ toolkit?: string }> } | null>,
        api.mcp?.list?.().catch(() => []) as Promise<Array<{ enabled?: boolean }>>,
        api.integrations?.list?.().catch(() => null) as Promise<{ readyCount?: number } | null>,
      ]);
      const keys = (comp?.accounts ?? [])
        .map((a) => String(a.toolkit || "").toLowerCase())
        .filter(Boolean);
      setConnectedKeys(keys);
      setMcpCount(Array.isArray(mcps) ? mcps.filter((m) => m.enabled !== false).length : 0);
      setIntegrationReadyCount(integ?.readyCount ?? 0);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleConnect = async (app: AppConnectorMeta) => {
    const api = getBridge();
    if (!api?.composio?.connectToolkit || busyKey) return;
    setBusyKey(app.id);
    try {
      const res = (await api.composio.connectToolkit(app.id)) as { ok?: boolean; url?: string; message?: string } | null;
      if (res?.url) {
        await api.composio.openUrl?.(res.url);
        pushToast({ tone: "info", title: `请在浏览器中完成 ${app.name} 授权`, detail: "完成后点击同步即可生效" });
      } else {
        pushToast({ tone: "info", title: res?.message || `前往能力中心配置 ${app.name}` });
      }
    } catch (e) {
      pushToast({ tone: "error", title: `连接 ${app.name} 失败`, detail: formatError(e) });
    } finally {
      setBusyKey(null);
    }
  };

  const totalLinked = Math.max(integrationReadyCount, connectedKeys.length + mcpCount);

  return (
    <>
      <div className="border-t border-[var(--border-subtle)] px-2.5 py-2">
        <button
          type="button"
          onClick={() => {
            playSound("tick", soundEnabled);
            setOpen(true);
            void loadStatus();
          }}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2.5 py-2 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Plug className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="truncate text-xs font-medium text-[var(--fg-primary)]">连接应用</span>
          </div>
          <div className="flex items-center gap-1">
            {FEATURED_APPS.slice(0, 3).map((a) => (
              <span
                key={a.id}
                style={{ backgroundColor: a.color }}
                className="flex h-4 w-4 items-center justify-center rounded-[5px] text-[8.5px] font-bold text-white shadow-2xs"
              >
                {a.badge.slice(0, 1)}
              </span>
            ))}
            {totalLinked > 0 && (
              <span className="ml-0.5 rounded-full bg-emerald-500/15 px-1.5 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                {totalLinked}
              </span>
            )}
          </div>
        </button>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float anim-enter w-full max-w-md overflow-hidden rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fg-primary)]">连接外部应用与工具</h3>
                  <p className="text-[11px] text-[var(--fg-muted)]">授权后，你的智能体团队可直接协作读写外部工作流</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2 p-4">
              {FEATURED_APPS.map((app) => {
                const linked = connectedKeys.some((k) => k.includes(app.id));
                return (
                  <div
                    key={app.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        style={{ backgroundColor: app.color }}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white shadow-xs"
                      >
                        {app.badge}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--fg-primary)]">{app.name}</div>
                        <div className="truncate text-[11px] text-[var(--fg-muted)]">{app.desc}</div>
                      </div>
                    </div>
                    {linked ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        已连接
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyKey === app.id}
                        onClick={() => void handleConnect(app)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
                      >
                        连接
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-5 py-3 text-xs">
              <button
                type="button"
                onClick={async () => {
                  await getBridge()?.composio?.syncAccounts?.().catch(() => {});
                  await loadStatus();
                  pushToast({ tone: "success", title: "已同步应用连接状态" });
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                同步状态
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setSpace("capabilities", "integrations");
                }}
                className="cursor-pointer text-[11.5px] font-medium text-[var(--accent)] hover:underline"
              >
                打开全域应用集成中心（已就绪 {integrationReadyCount}）→
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
