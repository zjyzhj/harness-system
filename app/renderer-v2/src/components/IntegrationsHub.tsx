import React, { useEffect, useMemo, useState } from "react";
import {
  Blocks,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FolderOpen,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Monitor,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Webhook,
  Wrench,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

type IntegrationCategory =
  | "all"
  | "ready"
  | "macos_native"
  | "office_cn"
  | "engineering"
  | "browser_research"
  | "database_files";

interface IntegrationItem {
  id: string;
  name: string;
  vendor: string;
  category: Exclude<IntegrationCategory, "all" | "ready">;
  kind: "macos_native" | "mcp";
  badgeText: string;
  badgeColor: string;
  tagline: string;
  capabilities: string[];
  popular?: boolean;
  docsUrl?: string;
  macosModule?: string;
  mcp?: {
    serverId: string;
    name: string;
    command: string;
    args: string[];
    pathArgIndex?: number;
    pathArgKind?: "dir" | "file";
    pathArgLabel?: string;
    pathArgPlaceholder?: string;
  };
  secrets?: Array<{
    secretKey: string;
    envName?: string;
    label: string;
    placeholder: string;
    required?: boolean;
  }>;
  installed: boolean;
  enabled: boolean;
  ready: boolean;
  status: "ready" | "needs_secret" | "error" | "disabled" | "not_installed" | "unsupported";
  missingSecrets: string[];
  configuredSecrets: string[];
  mcpServerId?: string;
  mcpConnected?: boolean;
  mcpToolCount?: number;
  mcpError?: string;
  currentPathArg?: string;
}

const CAT_TABS: Array<{ id: IntegrationCategory; label: string }> = [
  { id: "all", label: "全部生态" },
  { id: "ready", label: "已就绪" },
  { id: "macos_native", label: "macOS 原生" },
  { id: "office_cn", label: "国内办公" },
  { id: "engineering", label: "研发与云" },
  { id: "browser_research", label: "浏览器采集" },
  { id: "database_files", label: "数据库与文件" },
];

const COMPOSIO_APPS = [
  { id: "gmail", name: "Gmail", badge: "GM", color: "#ea4335", desc: "OAuth 读写与草稿回复邮件" },
  { id: "github", name: "GitHub OAuth", badge: "GH", color: "#1f2937", desc: "免 PAT 一键授权仓库与 PR" },
  { id: "notion", name: "Notion OAuth", badge: "NT", color: "#334155", desc: "一键授权工作区页面与库" },
  { id: "slack", name: "Slack OAuth", badge: "SL", color: "#9333ea", desc: "频道读写与消息推送" },
  { id: "calendar", name: "Google Calendar", badge: "GC", color: "#2563eb", desc: "日程查询与自动邀约" },
  { id: "drive", name: "Google Drive", badge: "GD", color: "#16a34a", desc: "云端文档与表格检索" },
  { id: "linear", name: "Linear OAuth", badge: "LN", color: "#4f46e5", desc: "研发工单流转同步" },
  { id: "jira", name: "Jira OAuth", badge: "JR", color: "#0052cc", desc: "企业项目与需求管理" },
];

export function IntegrationsHub() {
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);

  const [viewMode, setViewMode] = useState<"store" | "computer" | "gateway">("store");
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [cat, setCat] = useState<IntegrationCategory>("all");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [secretDrafts, setSecretDrafts] = useState<Record<string, Record<string, string>>>({});
  const [pathDrafts, setPathDrafts] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; detail: string; latencyMs: number }>>({});

  // Computer Use & TCC state
  const [cuStatus, setCuStatus] = useState<any>(null);
  const [tcc, setTcc] = useState<any>(null);
  const [cuBusy, setCuBusy] = useState(false);

  // Gateway, Webhooks, Composio & Share Bridge state
  const [gateway, setGateway] = useState<any>(null);
  const [gwPort, setGwPort] = useState("8787");
  const [composioKeyInput, setComposioKeyInput] = useState("");
  const [savingComposioKey, setSavingComposioKey] = useState(false);
  const [webhooks, setWebhooks] = useState<Array<{ id: string; name: string; url: string; note?: string }>>([]);
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [whNote, setWhNote] = useState("");
  const [composio, setComposio] = useState<any>(null);
  const [shareBridge, setShareBridge] = useState<any>(null);

  const loadAll = async () => {
    setLoading(true);
    const api = getBridge();
    if (!api) { setLoading(false); return; }
    try {
      const [intRes, cuRes, tccRes, gwRes, whRes, compRes, sbRes] = await Promise.all([
        api.integrations?.list?.().catch(() => null),
        api.computerUse?.status?.().catch(() => null),
        api.system?.tcc?.().catch(() => null),
        api.connect?.gateway?.().catch(() => null),
        api.connectors?.listWebhooks?.().catch(() => []),
        api.composio?.status?.().catch(() => null),
        api.connect?.shareBridge?.().catch(() => null),
      ]);
      if (intRes?.items) {
        setItems(intRes.items as IntegrationItem[]);
      }
      setCuStatus(cuRes);
      setTcc(tccRes);
      setGateway(gwRes);
      if (gwRes?.port) setGwPort(String(gwRes.port));
      setWebhooks(Array.isArray(whRes) ? whRes : []);
      setComposio(compRes);
      setShareBridge(sbRes);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const readyCount = useMemo(() => items.filter((i) => i.ready).length, [items]);
  const errorCount = useMemo(() => items.filter((i) => i.status === "error").length, [items]);
  const macosCount = useMemo(() => items.filter((i) => i.category === "macos_native" && i.ready).length, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (cat === "ready" && !it.ready) return false;
      if (cat !== "all" && cat !== "ready" && it.category !== cat) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.vendor.toLowerCase().includes(q) ||
        it.tagline.toLowerCase().includes(q) ||
        it.capabilities.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [items, cat, query]);

  const handleInstallOrToggle = async (it: IntegrationItem) => {
    const api = getBridge();
    if (!api?.integrations) return;
    if (it.kind === "macos_native" && it.macosModule) {
      setBusyId(it.id);
      try {
        await api.integrations.toggleMacos(it.macosModule, !it.enabled);
        pushToast({ tone: "success", title: `${it.name} 已${it.enabled ? "停用" : "启用"}` });
        await loadAll();
      } catch (e) {
        pushToast({ tone: "error", title: "切换失败", detail: formatError(e) });
      } finally {
        setBusyId(null);
      }
      return;
    }

    const needsInput =
      !it.installed &&
      ((it.secrets && it.secrets.some((s) => s.required !== false && !it.configuredSecrets.includes(s.secretKey))) ||
        it.mcp?.pathArgIndex !== undefined);

    if (needsInput && expandedId !== it.id) {
      setExpandedId(it.id);
      if (it.currentPathArg && !pathDrafts[it.id]) {
        setPathDrafts((p) => ({ ...p, [it.id]: it.currentPathArg! }));
      }
      return;
    }

    setBusyId(it.id);
    try {
      const res = await api.integrations.install(it.id, {
        secrets: secretDrafts[it.id],
        pathArg: pathDrafts[it.id] ?? it.currentPathArg,
      });
      if (res?.ok) {
        pushToast({
          tone: "success",
          title: `已安装并挂载 ${it.name}`,
          detail: res.connected ? `已连通（${res.tools ?? 0} 个在线工具）` : res.error || "配置已写入，所需密钥保存后即时生效",
        });
        setExpandedId(null);
      } else {
        pushToast({ tone: "error", title: `安装 ${it.name} 失败`, detail: res?.error });
      }
      await loadAll();
    } catch (e) {
      pushToast({ tone: "error", title: `安装 ${it.name} 失败`, detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleUninstall = async (it: IntegrationItem) => {
    const api = getBridge();
    if (!api?.integrations) return;
    setBusyId(it.id);
    try {
      await api.integrations.uninstall(it.id);
      pushToast({ tone: "info", title: `已移除 ${it.name}` });
      await loadAll();
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (it: IntegrationItem) => {
    const api = getBridge();
    if (!api?.integrations) return;
    setBusyId(it.id);
    try {
      const r = await api.integrations.test(it.id);
      setTestResults((prev) => ({ ...prev, [it.id]: r }));
      pushToast({
        tone: r.ok ? "success" : "warn",
        title: r.ok ? `${it.name} 连通成功 (${r.latencyMs}ms)` : `${it.name} 检测未通过`,
        detail: r.detail.slice(0, 140),
      });
    } catch (e) {
      pushToast({ tone: "error", title: "测试失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveSecrets = async (it: IntegrationItem) => {
    const api = getBridge();
    if (!api?.integrations) return;
    setBusyId(it.id);
    try {
      const kv = secretDrafts[it.id] || {};
      const nextPath = pathDrafts[it.id] ?? it.currentPathArg;
      if (!it.installed && it.kind === "mcp") {
        const res = await api.integrations.install(it.id, { secrets: kv, pathArg: nextPath });
        pushToast({
          tone: res?.connected ? "success" : res?.ok ? "warn" : "error",
          title: res?.connected ? `${it.name} 已连通（${res.tools ?? 0} 个工具）` : `${it.name} 配置已写入`,
          detail: res?.error,
        });
      } else {
        const res = await api.integrations.saveSecrets(it.id, kv, { pathArg: nextPath });
        pushToast({
          tone: res?.error ? "warn" : "success",
          title: res?.error ? `${it.name} 已保存，但连接异常` : `${it.name} 密钥与路径已生效并热重载`,
          detail: res?.error || (res?.tools !== undefined ? `在线工具 ${res.tools} 个` : undefined),
        });
      }
      setSecretDrafts((prev) => ({ ...prev, [it.id]: {} }));
      setExpandedId(null);
      await loadAll();
    } catch (e) {
      pushToast({ tone: "error", title: "保存配置失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const toggleComputerUse = async (next: boolean) => {
    const api = getBridge();
    if (!api?.computerUse) return;
    setCuBusy(true);
    try {
      await api.computerUse.setEnabled(next);
      pushToast({ tone: "success", title: next ? "已开启 macOS 桌面操控引擎" : "已关闭 macOS 桌面操控" });
      await loadAll();
    } catch (e) {
      pushToast({ tone: "error", title: "操作失败", detail: formatError(e) });
    } finally {
      setCuBusy(false);
    }
  };

  const runComputerDoctor = async () => {
    const api = getBridge();
    if (!api?.computerUse) return;
    setCuBusy(true);
    try {
      const r = (await api.computerUse.doctor()) as any;
      const ok = Boolean(
        r?.ok ??
          (r?.platformOk && r?.runtimeReady && r?.permissions?.accessibility && r?.permissions?.screen),
      );
      const missing: string[] = [];
      if (r?.platformOk === false) missing.push("仅支持 macOS");
      if (r?.runtimeReady === false) missing.push("运行时未就绪");
      if (r?.permissions && !r.permissions.accessibility) missing.push("缺少辅助功能权限");
      if (r?.permissions && !r.permissions.screen) missing.push("缺少屏幕录制权限");
      const detail =
        typeof r?.detail === "string"
          ? r.detail.slice(0, 160)
          : r?.error || (missing.length ? missing.join("、") : "辅助功能、屏幕录制与运行时均已就绪");
      pushToast({
        tone: ok ? "success" : "warn",
        title: ok ? "电脑操控引擎自检通过" : "需要补齐权限或运行时",
        detail,
      });
      await loadAll();
    } catch (e) {
      pushToast({ tone: "error", title: "自检异常", detail: formatError(e) });
    } finally {
      setCuBusy(false);
    }
  };

  const toggleGateway = async (enabled: boolean) => {
    const api = getBridge();
    if (!api?.connect) return;
    try {
      const r = await api.connect.setGateway({ enabled, port: Number(gwPort) || 8787, host: "127.0.0.1" });
      if (r?.ok) {
        pushToast({ tone: "success", title: enabled ? `入站 HTTP 网关已启动 (:${gwPort})` : "入站 HTTP 网关已关闭" });
      } else {
        pushToast({ tone: "error", title: "网关切换失败", detail: r?.error });
      }
      await loadAll();
    } catch (e) {
      pushToast({ tone: "error", title: "网关操作失败", detail: formatError(e) });
    }
  };

  const addWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whUrl.trim()) return;
    try {
      await getBridge()?.connectors?.upsertWebhook({ name: whName.trim(), url: whUrl.trim(), note: whNote.trim() || undefined });
      setWhName("");
      setWhUrl("");
      setWhNote("");
      pushToast({ tone: "success", title: "出站 Webhook 端点已登记" });
      await loadAll();
    } catch (err) {
      pushToast({ tone: "error", title: "登记失败", detail: formatError(err) });
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶部全景控制台横幅 */}
      <div className="craft-card specular-card rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]">
              <Blocks className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">全域应用集成中心</h2>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-500 dark:text-emerald-400">
                  {readyCount} 已就绪
                </span>
                {errorCount > 0 && (
                  <span className="rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-400">
                    {errorCount} 连接异常
                  </span>
                )}
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--fg-secondary)]">
                  内置 {items.length} 款精选集成 · macOS 原生 {macosCount} 项可用
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                一键打通 macOS 原生应用（备忘录/日历/提醒/快捷指令）、国内办公（飞书/钉钉/Obsidian/Notion）、研发云生态、桌面键鼠操控与入站 Webhook 网关
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] transition-all hover:border-[var(--border-strong)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              刷新状态
            </button>
            <button
              type="button"
              onClick={() => setSpace("automation", "channels")}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <Globe className="h-3.5 w-3.5" />
              7 渠道双向遥控
            </button>
          </div>
        </div>

        {/* 三大子模块切换条 */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-3">
          {([
            ["store", "应用与 MCP 商店", Blocks, `${items.length}`],
            ["computer", "macOS 桌面操控与权限", Monitor, cuStatus?.enabled ? "已开启" : "待开启"],
            ["gateway", "入站网关 / Webhook / OAuth", Webhook, gateway?.running ? `:${gateway.port}` : "离线"],
          ] as const).map(([id, label, Icon, badge]) => (
            <button
              key={id}
              type="button"
              onClick={() => setViewMode(id)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
                viewMode === id
                  ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]"
                  : "bg-[var(--bg-elevated)]/45 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
              <span className="rounded-full bg-[var(--bg-canvas)]/70 px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                {badge}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ==================== 视图 1：24+ 应用与 MCP 一键商店 ==================== */}
      {viewMode === "store" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {CAT_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCat(t.id)}
                  className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-all ${
                    cat === t.id
                      ? "bg-[var(--accent)] text-white shadow-xs"
                      : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex w-60 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 focus-within:border-[var(--accent)]">
              <Search className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索 飞书 / GitHub / Notion / 备忘录..."
                className="min-w-0 flex-1 bg-transparent text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {filtered.map((it) => {
              const isExpanded = expandedId === it.id;
              const testRes = testResults[it.id];
              const isBusy = busyId === it.id;
              return (
                <div
                  key={it.id}
                  className={`craft-card rounded-2xl p-3.5 transition-all ${
                    it.ready
                      ? "ring-1 ring-emerald-500/30"
                      : it.status === "error"
                        ? "ring-1 ring-rose-500/35"
                        : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        style={{ backgroundColor: it.badgeColor }}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold text-white shadow-xs ring-1 ring-white/20"
                      >
                        {it.badgeText}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[var(--fg-primary)]">{it.name}</span>
                          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                            {it.vendor}
                          </span>
                          {it.kind === "macos_native" && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-400">
                              零密钥原生
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--fg-secondary)]">{it.tagline}</p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                        it.status === "ready"
                          ? "bg-emerald-500/15 text-emerald-500 dark:text-emerald-400"
                          : it.status === "error"
                            ? "bg-rose-500/15 text-rose-400"
                            : it.status === "needs_secret"
                              ? "bg-amber-500/15 text-amber-500 dark:text-amber-400"
                              : it.status === "disabled"
                                ? "bg-slate-500/15 text-[var(--fg-muted)]"
                                : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                      }`}
                    >
                      {it.status === "ready"
                        ? it.mcpConnected && it.mcpToolCount
                          ? `已连通 · ${it.mcpToolCount} 工具`
                          : "已就绪"
                        : it.status === "error"
                          ? "连接异常"
                          : it.status === "needs_secret"
                            ? `缺 ${it.missingSecrets.length} 个密钥`
                            : it.status === "disabled"
                              ? "已停用"
                              : "未安装"}
                    </span>
                  </div>

                  {/* 能力标签 */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1">
                    {it.capabilities.map((cap) => (
                      <span
                        key={cap}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]"
                      >
                        {cap}
                      </span>
                    ))}
                  </div>

                  {/* MCP 连接异常实时诊断条 */}
                  {it.status === "error" && it.mcpError && !testRes && (
                    <div className="mt-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                      <div className="line-clamp-2 whitespace-pre-wrap font-mono text-[10.5px]">{it.mcpError}</div>
                    </div>
                  )}

                  {/* 实测反馈条 */}
                  {testRes && (
                    <div
                      className={`mt-2.5 rounded-xl border px-2.5 py-1.5 text-[11px] ${
                        testRes.ok
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                          : "border-amber-500/35 bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      <div className="line-clamp-3 whitespace-pre-wrap font-mono text-[10.5px]">{testRes.detail}</div>
                    </div>
                  )}

                  {/* 内联配置抽屉（密钥写入 SecretStore + 目录路径） */}
                  {isExpanded && it.kind === "mcp" && (
                    <div className="mt-3 space-y-2 rounded-xl border border-[var(--border-strong)]/60 bg-[var(--bg-canvas)]/90 p-3">
                      {it.mcp?.pathArgIndex !== undefined && (
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[var(--fg-secondary)]">
                            {it.mcp.pathArgLabel || "本地路径"}
                          </label>
                          <div className="flex gap-1.5">
                            <input
                              value={pathDrafts[it.id] ?? it.currentPathArg ?? ""}
                              onChange={(e) => setPathDrafts((p) => ({ ...p, [it.id]: e.target.value }))}
                              placeholder={it.mcp.pathArgPlaceholder}
                              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                const isFile = it.mcp?.pathArgKind === "file" || it.id === "mcp-sqlite";
                                const picked = isFile
                                  ? await getBridge()?.pipelines?.pickFile?.()
                                  : await getBridge()?.pipelines?.pickDir?.();
                                if (picked) setPathDrafts((p) => ({ ...p, [it.id]: picked }));
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--fg-primary)]"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              {it.mcp?.pathArgKind === "file" || it.id === "mcp-sqlite" ? "选文件" : "选目录"}
                            </button>
                          </div>
                        </div>
                      )}
                      {(it.secrets ?? []).map((s) => {
                        const hasSaved = it.configuredSecrets.includes(s.secretKey);
                        return (
                          <div key={s.secretKey}>
                            <div className="mb-1 flex items-center justify-between text-[11px]">
                              <span className="font-medium text-[var(--fg-secondary)]">{s.label}</span>
                              {hasSaved && <span className="text-[10px] text-emerald-400">保险库已有记录</span>}
                            </div>
                            <input
                              type="password"
                              value={secretDrafts[it.id]?.[s.secretKey] ?? ""}
                              onChange={(e) =>
                                setSecretDrafts((prev) => ({
                                  ...prev,
                                  [it.id]: { ...(prev[it.id] || {}), [s.secretKey]: e.target.value },
                                }))
                              }
                              placeholder={hasSaved ? "留空保持现有密钥，或输入新值覆盖" : s.placeholder}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                            />
                          </div>
                        );
                      })}
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-[var(--fg-muted)]">密钥全部加密存于本机 SecretStore，绝不写明文</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedId(null)}
                            className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveSecrets(it)}
                            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold"
                          >
                            {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                            保存并启用
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 底部操作条 */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                    <div className="flex items-center gap-1.5">
                      {it.kind === "macos_native" ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleInstallOrToggle(it)}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-all ${
                            it.enabled
                              ? "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-rose-400"
                              : "btn-apex-primary"
                          }`}
                        >
                          {it.enabled ? "已启用（点击停用）" : "启用原生能力"}
                        </button>
                      ) : !it.installed ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleInstallOrToggle(it)}
                          className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                        >
                          {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                          一键安装
                        </button>
                      ) : (
                        <>
                          {(it.secrets?.length || it.mcp?.pathArgIndex !== undefined) && (
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : it.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)]"
                            >
                              <KeyRound className="h-3 w-3 text-[var(--accent)]" />
                              配置密钥/路径
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUninstall(it)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:border-rose-500/40 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                            移除
                          </button>
                        </>
                      )}

                      {(it.installed || it.kind === "macos_native") && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleTest(it)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2.5 py-1 text-[11px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                          实测连通
                        </button>
                      )}
                      {it.installed && it.kind === "mcp" && (
                        <button
                          type="button"
                          onClick={() => setSpace("capabilities", "mcp")}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          <Plug className="h-3 w-3" />
                          调试工具
                        </button>
                      )}
                    </div>

                    {it.docsUrl && (
                      <button
                        type="button"
                        onClick={() => void getBridge()?.browser?.openExternal?.(it.docsUrl!)}
                        className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--accent)]"
                      >
                        文档
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== 视图 2：macOS 桌面键鼠操控与 TCC 权限体检 ==================== */}
      {viewMode === "computer" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="craft-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-xs font-semibold text-[var(--fg-primary)]">macOS 桌面操控引擎（Computer Use）</h3>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  cuStatus?.enabled
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                }`}
              >
                {cuStatus?.enabled ? "已开启" : "未开启"}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-[var(--fg-secondary)]">
              基于内置 `macos-computer-use-kit`（辅助功能树 + 截屏感知），让智能体能够像真人一样看屏幕、点击任意原生桌面软件按钮、填写表单与切换窗口。
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={cuBusy}
                onClick={() => void toggleComputerUse(!cuStatus?.enabled)}
                className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
              >
                {cuBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {cuStatus?.enabled ? "关闭桌面操控" : "一键开启并安装运行时"}
              </button>
              <button
                type="button"
                disabled={cuBusy}
                onClick={() => void runComputerDoctor()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)]"
              >
                <Wrench className="h-3.5 w-3.5 text-[var(--accent)]" />
                运行环境自检
              </button>
            </div>
          </div>

          <div className="craft-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <h3 className="text-xs font-semibold text-[var(--fg-primary)]">macOS 系统权限体检（TCC）</h3>
            </div>
            <div className="space-y-2 text-xs">
              {[
                { key: "accessibility", label: "辅助功能（键鼠点击与窗口树读取）", pane: "accessibility", ok: !!tcc?.accessibility },
                { key: "screen", label: "屏幕录制（视觉看屏与作战监控）", pane: "screen", ok: !!(tcc?.screen ?? tcc?.screenRecording) },
                { key: "mic", label: "麦克风（语音指令与语音审批）", pane: "microphone", ok: !!tcc?.microphone },
              ].map((perm) => (
                <div
                  key={perm.key}
                  className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-3 py-2"
                >
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${perm.ok ? "bg-emerald-400" : "bg-amber-400"}`} />
                    <span className="text-[var(--fg-primary)]">{perm.label}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void getBridge()?.system?.openPrefs?.(perm.pane)}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
                  >
                    {perm.ok ? "已授权" : "前往授权"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== 视图 3：入站 HTTP 网关 / 出站 Webhook / Composio OAuth ==================== */}
      {viewMode === "gateway" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* 本地入站 HTTP 网关 */}
            <div className="craft-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-[var(--accent)]" />
                  <h3 className="text-xs font-semibold text-[var(--fg-primary)]">本地入站触发网关（Gateway Server）</h3>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                    gateway?.running ? "bg-emerald-500/15 text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                  }`}
                >
                  {gateway?.running ? `运行中 · 127.0.0.1:${gateway.port}` : "未启动"}
                </span>
              </div>
              <p className="text-xs text-[var(--fg-secondary)]">
                启动后，外部系统（n8n / Zapier / GitHub Actions / 飞书事件回调）可通过 HTTP POST 实时唤醒本机智能体或触发自动化流水线。
              </p>
              <div className="flex items-center gap-2">
                <input
                  value={gwPort}
                  onChange={(e) => setGwPort(e.target.value)}
                  className="w-24 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                  placeholder="8787"
                />
                <button
                  type="button"
                  onClick={() => void toggleGateway(!gateway?.running)}
                  className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                >
                  {gateway?.running ? "关闭网关" : "一键启动网关"}
                </button>
                {gateway?.running && (
                  <button
                    type="button"
                    onClick={async () => {
                      const r = (await getBridge()?.connect?.gatewayMsgToken?.()) as
                        | { ok?: boolean; token?: string; error?: string }
                        | undefined;
                      if (!r?.ok || !r.token) {
                        pushToast({ tone: "error", title: r?.error || "当前网关尚无可用令牌" });
                        return;
                      }
                      try {
                        await navigator.clipboard?.writeText?.(r.token);
                      } catch { /* main process clipboard already wrote it */ }
                      pushToast({ tone: "success", title: "已复制网关 Bearer Token" });
                    }}
                    className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--fg-primary)]"
                  >
                    复制调用令牌
                  </button>
                )}
              </div>
              {shareBridge?.base && (
                <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11px]">
                  <span className="flex items-center gap-1.5 text-[var(--fg-secondary)]">
                    <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                    云端短链桥：{shareBridge.base}
                  </span>
                </div>
              )}
            </div>

            {/* 出站 Webhook 端点管理 */}
            <div className="craft-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Webhook className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-xs font-semibold text-[var(--fg-primary)]">出站 Webhook 端点目录（{webhooks.length}）</h3>
              </div>
              <form onSubmit={addWebhook} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder="端点名称（如 n8n 审批流）"
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
                <input
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  placeholder="https://example.com/webhook"
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
                <input
                  value={whNote}
                  onChange={(e) => setWhNote(e.target.value)}
                  placeholder="备注（可选，鉴权支持 {{secret:NAME}}）"
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  className="btn-apex-primary cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
                >
                  + 登记出站 Webhook
                </button>
              </form>
              {webhooks.length > 0 && (
                <div className="max-h-32 space-y-1.5 overflow-y-auto">
                  {webhooks.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--fg-primary)]">{w.name}</div>
                        <div className="truncate font-mono text-[10px] text-[var(--fg-muted)]">{w.url}</div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.connectors?.removeWebhook(w.id);
                          await loadAll();
                        }}
                        className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Composio 云端 OAuth 8 大 SaaS 生态 */}
          <div className="craft-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                <div>
                  <h3 className="text-xs font-semibold text-[var(--fg-primary)]">云端 OAuth 一键授权生态（Composio Tool Router）</h3>
                  <p className="text-[11px] text-[var(--fg-muted)]">浏览器扫码/登录授权即用，免去手配 OAuth Client ID</p>
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await getBridge()?.composio?.syncAccounts?.();
                    await getBridge()?.composio?.ensureSession?.().catch(() => {});
                    await loadAll();
                    pushToast({ tone: "success", title: "已同步云端 OAuth 账号并刷新 Tool Router MCP" });
                  } catch (e) {
                    pushToast({ tone: "error", title: "同步授权失败", detail: formatError(e) });
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--fg-primary)]"
              >
                <RefreshCw className="h-3 w-3" />
                同步授权
              </button>
            </div>
            {!composio?.configured && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs">
                <input
                  type="password"
                  value={composioKeyInput}
                  onChange={(e) => setComposioKeyInput(e.target.value)}
                  placeholder="先输入 COMPOSIO_API_KEY（存入本机加密保险库）"
                  className="min-w-[220px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  disabled={!composioKeyInput.trim() || savingComposioKey}
                  onClick={async () => {
                    setSavingComposioKey(true);
                    try {
                      await getBridge()?.secrets?.set?.({
                        name: "COMPOSIO_API_KEY",
                        value: composioKeyInput.trim(),
                        label: "Composio API Key",
                      });
                      setComposioKeyInput("");
                      await loadAll();
                      pushToast({ tone: "success", title: "已保存 COMPOSIO_API_KEY，现可一键发起 OAuth 授权" });
                    } catch (e) {
                      pushToast({ tone: "error", title: "保存 Key 失败", detail: formatError(e) });
                    } finally {
                      setSavingComposioKey(false);
                    }
                  }}
                  className="btn-apex-primary cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-45"
                >
                  保存 Key
                </button>
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {COMPOSIO_APPS.map((app) => {
                const linked = (composio?.accounts ?? []).some((a: any) =>
                  String(a.toolkit || "").toLowerCase().includes(app.id),
                );
                return (
                  <div
                    key={app.id}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 p-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        style={{ backgroundColor: app.color }}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold text-white"
                      >
                        {app.badge}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[var(--fg-primary)]">{app.name}</div>
                        <div className="truncate text-[10px] text-[var(--fg-muted)]">{app.desc}</div>
                      </div>
                    </div>
                    {linked ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        已授权连通
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!composio?.configured) {
                            pushToast({ tone: "warn", title: "请先在上方填写 COMPOSIO_API_KEY" });
                            return;
                          }
                          try {
                            const r = (await getBridge()?.composio?.connectToolkit?.(app.id)) as any;
                            if (r?.warning) {
                              pushToast({ tone: "warn", title: `${app.name} 授权发起异常`, detail: String(r.warning) });
                            } else if (r?.url || r?.ok) {
                              pushToast({ tone: "info", title: `已在浏览器打开 ${app.name} 授权页`, detail: "完成后点右上角「同步授权」挂载工具" });
                            } else {
                              pushToast({ tone: "info", title: r?.message || "请先在安全保险库配置 COMPOSIO_API_KEY" });
                            }
                          } catch (e) {
                            pushToast({ tone: "error", title: "发起授权失败", detail: formatError(e) });
                          }
                        }}
                        className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)]/80 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        去授权
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
