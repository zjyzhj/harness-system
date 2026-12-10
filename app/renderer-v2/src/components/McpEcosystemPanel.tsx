import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Blocks,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Edit3,
  FileJson,
  Globe,
  Loader2,
  Play,
  Plug,
  Plus,
  Power,
  RefreshCw,
  Terminal,
  Trash2,
  Wrench,
  X,
  Activity,
  Search,
  ExternalLink,
  BookOpen,
  MessageSquareCode,
  KeyRound,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { LocalMcpServerCard } from "./ExtremePanels";
import { InstallProgressCard, type InstallProgressState } from "./InstallProgressCard";

interface McpServerRow {
  id: string;
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  builtin?: boolean;
  enabled?: boolean;
  tools?: number;
  resources?: number;
  prompts?: number;
  latencyMs?: number;
  stderrTail?: string;
  error?: string;
  connected?: boolean;
}

interface McpToolRow {
  serverId: string;
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

const ZERO_KEY_PRESETS = [
  {
    id: "playwright",
    name: "Playwright 浏览器自动化",
    command: "npx",
    args: ["-y", "@playwright/mcp@latest"],
    desc: "免密钥高可靠网页自动化、DOM 快照与 E2E 回归",
  },
  {
    id: "chrome-devtools",
    name: "Chrome DevTools",
    command: "npx",
    args: ["-y", "chrome-devtools-mcp@latest"],
    desc: "直连本机 Chrome 读 Console、DOM 与网络面板",
  },
  {
    id: "context7",
    name: "Context7 实时文档",
    command: "npx",
    args: ["-y", "@upstash/context7-mcp@latest"],
    desc: "免密钥实时查最新版开源库官方文档与范例",
  },
  {
    id: "memory-graph",
    name: "Knowledge Graph 知识图谱",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    desc: "免密钥持久化实体-关系知识图谱，跨会话共享",
  },
];

function parseKvLines(text: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (k) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

function formatKvLines(map?: Record<string, string>): string {
  if (!map) return "";
  return Object.entries(map)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function parseCommandArgs(raw: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function buildSampleArgs(schema?: Record<string, unknown>): string {
  const props = (schema?.properties as Record<string, { type?: string; default?: unknown; enum?: unknown[] }> | undefined) ?? {};
  const required = new Set(Array.isArray(schema?.required) ? (schema.required as string[]) : []);
  const sample: Record<string, unknown> = {};
  for (const [k, def] of Object.entries(props)) {
    if (!required.has(k) && Object.keys(sample).length >= 3) continue;
    if (def.default !== undefined) sample[k] = def.default;
    else if (Array.isArray(def.enum) && def.enum.length > 0) sample[k] = def.enum[0];
    else if (def.type === "number" || def.type === "integer") sample[k] = 0;
    else if (def.type === "boolean") sample[k] = false;
    else if (def.type === "array") sample[k] = [];
    else if (def.type === "object") sample[k] = {};
    else sample[k] = "";
  }
  return JSON.stringify(sample, null, 2);
}

export function McpEcosystemPanel() {
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);

  const [servers, setServers] = useState<McpServerRow[]>([]);
  const [tools, setTools] = useState<McpToolRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);

  // Expanded server tools inspector & Playground + Resources / Prompts / Diagnostics
  const [expandedServerId, setExpandedServerId] = useState<string | null>(null);
  const [inspectTab, setInspectTab] = useState<"tools" | "resources" | "prompts" | "diag">("tools");
  const [serverResources, setServerResources] = useState<Array<{ uri: string; name: string; description?: string; mimeType?: string }>>([]);
  const [serverPrompts, setServerPrompts] = useState<Array<{ name: string; description?: string; arguments?: any[] }>>([]);
  const [serverDiag, setServerDiag] = useState<{ stderr?: string; calls: any[] }>({ calls: [] });
  const [inspectPreview, setInspectPreview] = useState<string | null>(null);
  const [activeToolKey, setActiveToolKey] = useState<string | null>(null);
  const [toolArgsDraft, setToolArgsDraft] = useState<string>("{}");
  const [runningTool, setRunningTool] = useState(false);
  const [toolRunOutput, setToolRunOutput] = useState<{ ok: boolean; text: string; latencyMs: number } | null>(null);

  // 开源 MCP 官方注册表实时市场（直连 registry.modelcontextprotocol.io + npm）
  const [mcpViewTab, setMcpViewTab] = useState<"installed" | "market">("installed");
  const [marketQuery, setMarketQuery] = useState("");
  const [marketSource, setMarketSource] = useState<"mcp_registry" | "npm">("mcp_registry");
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketItems, setMarketItems] = useState<any[]>([]);
  const [marketEnvModal, setMarketEnvModal] = useState<{ item: any; values: Record<string, string> } | null>(null);

  // G23 主动生态适配：本机 AI 工具一键导入 + 运行环境预检 + 远程 OAuth 2.1 状态 + 双向写入外部工具
  const [runtimes, setRuntimes] = useState<Array<{ bin: string; label: string; available: boolean; version?: string; installHint: string }>>([]);
  const [oauthMap, setOauthMap] = useState<Record<string, { authorized: boolean; expired: boolean; expiresAt?: number; scope?: string }>>({});
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discovered, setDiscovered] = useState<{ sources: any[]; mcps: any[]; skills: any[] } | null>(null);
  const [selectedImportMcps, setSelectedImportMcps] = useState<Set<string>>(new Set());
  const [selectedImportSkills, setSelectedImportSkills] = useState<Set<string>>(new Set());
  const [importingLocal, setImportingLocal] = useState(false);
  const [installJob, setInstallJob] = useState<InstallProgressState | null>(null);

  useEffect(() => {
    const api = getBridge();
    if (!api?.onPluginInstallProgress) return;
    const off = api.onPluginInstallProgress((ev: any) => {
      if (!ev?.jobId || ev.kind !== "mcp") return;
      setInstallJob((prev) => ({
        jobId: ev.jobId,
        targetName: ev.targetName || prev?.targetName || "MCP",
        kind: "mcp",
        step: ev.step ?? 1,
        totalSteps: ev.totalSteps ?? 3,
        percent: ev.percent ?? 25,
        label: ev.label || "正在接入 MCP…",
        detail: ev.detail,
        status: ev.status || "running",
        startedAt: prev && prev.jobId === ev.jobId ? prev.startedAt : Date.now(),
        installCmd: ev.result?.installCmd || prev?.installCmd,
        result: ev.result ?? prev?.result,
      }));
    });
    return () => { off(); };
  }, []);

  // Add / Edit / JSON Import Drawer
  const [editorMode, setEditorMode] = useState<"closed" | "form" | "json">("closed");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [transport, setTransport] = useState<"stdio" | "http">("stdio");
  const [formId, setFormId] = useState("");
  const [formName, setFormName] = useState("");
  const [formCmd, setFormCmd] = useState("npx");
  const [formArgs, setFormArgs] = useState("");
  const [formEnv, setFormEnv] = useState("");
  const [formUrl, setFormUrl] = useState("");
  const [formHeaders, setFormHeaders] = useState("");
  const [jsonInput, setJsonInput] = useState("");
  const [savingForm, setSavingForm] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const api = getBridge();
      if (!api?.mcp) return;
      const [srvList, toolList, rtList, oauthStatuses] = await Promise.all([
        (api.mcp.serversAll?.() ?? api.mcp.servers()).catch(() => []),
        api.mcp.list?.().catch(() => []),
        api.plugins?.detectRuntimes?.().catch(() => []),
        api.plugins?.mcpOAuthStatuses?.().catch(() => ({})),
      ]);
      setServers(Array.isArray(srvList) ? (srvList as McpServerRow[]) : []);
      setTools(Array.isArray(toolList) ? (toolList as McpToolRow[]) : []);
      if (Array.isArray(rtList)) setRuntimes(rtList);
      if (oauthStatuses && typeof oauthStatuses === "object") setOauthMap(oauthStatuses as Record<string, any>);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const stats = useMemo(() => {
    const connected = servers.filter((s) => s.connected).length;
    const errored = servers.filter((s) => s.enabled !== false && Boolean(s.error)).length;
    return { total: servers.length, connected, errored, toolCount: tools.length };
  }, [servers, tools]);

  const toolsByServer = useMemo(() => {
    const map = new Map<string, McpToolRow[]>();
    for (const t of tools) {
      const list = map.get(t.serverId) ?? [];
      list.push(t);
      map.set(t.serverId, list);
    }
    return map;
  }, [tools]);

  const saveServerList = async (nextServers: McpServerRow[], successTitle: string) => {
    const api = getBridge();
    if (!api?.mcp) return;
    const payload = nextServers.map(({ tools: _t, error: _e, connected: _c, ...cfg }) => cfg);
    await api.mcp.saveServers(payload);
    await load();
    pushToast({ tone: "success", title: successTitle });
  };

  const handleToggleServer = async (srv: McpServerRow) => {
    setBusyId(srv.id);
    try {
      const nextEnabled = srv.enabled === false;
      const next = servers.map((s) => (s.id === srv.id ? { ...s, enabled: nextEnabled } : s));
      await saveServerList(next, `${srv.name} 已${nextEnabled ? "启用并重连" : "停用"}`);
    } catch (e) {
      pushToast({ tone: "error", title: "切换失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleReconnectAll = async () => {
    setBusyId("__all__");
    try {
      await saveServerList(servers, "已重新握手所有已启用 MCP 服务");
    } catch (e) {
      pushToast({ tone: "error", title: "重连失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveServer = async (srv: McpServerRow) => {
    setBusyId(srv.id);
    try {
      const next = servers.filter((s) => s.id !== srv.id);
      await saveServerList(next, `已移除 MCP 服务「${srv.name}」`);
      if (expandedServerId === srv.id) setExpandedServerId(null);
    } catch (e) {
      pushToast({ tone: "error", title: "移除失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
      setConfirmDelId(null);
    }
  };

  const openCreateForm = () => {
    setEditingId(null);
    setTransport("stdio");
    setFormId("");
    setFormName("");
    setFormCmd("npx");
    setFormArgs("-y ");
    setFormEnv("");
    setFormUrl("");
    setFormHeaders("");
    setEditorMode("form");
  };

  const openEditForm = (srv: McpServerRow) => {
    setEditingId(srv.id);
    setTransport(srv.url ? "http" : "stdio");
    setFormId(srv.id);
    setFormName(srv.name);
    setFormCmd(srv.command || "npx");
    setFormArgs((srv.args ?? []).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" "));
    setFormEnv(formatKvLines(srv.env));
    setFormUrl(srv.url || "");
    setFormHeaders(formatKvLines(srv.headers));
    setEditorMode("form");
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formName.trim();
    const cleanId = (formId.trim() || cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || `mcp-${Date.now().toString(36)}`).slice(0, 48);
    if (!cleanName) return;
    if (transport === "stdio" && !formCmd.trim()) {
      pushToast({ tone: "warn", title: "请填写启动命令（如 npx / uvx / python3）" });
      return;
    }
    if (transport === "http" && !/^https?:\/\//i.test(formUrl.trim())) {
      pushToast({ tone: "warn", title: "HTTP MCP 地址须以 http:// 或 https:// 开头" });
      return;
    }
    setSavingForm(true);
    try {
      const cfg: McpServerRow =
        transport === "http"
          ? {
              id: cleanId,
              name: cleanName,
              url: formUrl.trim(),
              headers: parseKvLines(formHeaders),
              enabled: true,
            }
          : {
              id: cleanId,
              name: cleanName,
              command: formCmd.trim(),
              args: parseCommandArgs(formArgs),
              env: parseKvLines(formEnv),
              enabled: true,
            };
      const filtered = servers.filter((s) => s.id !== (editingId || cleanId) && s.id !== cleanId);
      await saveServerList([...filtered, cfg], editingId ? `已更新并重连「${cleanName}」` : `已接入 MCP 服务「${cleanName}」`);
      setEditorMode("closed");
      setEditingId(null);
    } catch (err) {
      pushToast({ tone: "error", title: "保存 MCP 配置失败", detail: formatError(err) });
    } finally {
      setSavingForm(false);
    }
  };

  const handleImportJson = async () => {
    const raw = jsonInput.trim();
    if (!raw) return;
    setSavingForm(true);
    try {
      const parsed = JSON.parse(raw) as Record<string, any>;
      const sourceMap: Record<string, any> =
        parsed.mcpServers && typeof parsed.mcpServers === "object"
          ? parsed.mcpServers
          : parsed.command || parsed.url || parsed.serverUrl
            ? { [String(parsed.id || parsed.name || `mcp-${Date.now().toString(36)}`)]: parsed }
            : parsed;

      const imported: McpServerRow[] = [];
      for (const [key, entry] of Object.entries(sourceMap)) {
        if (!entry || typeof entry !== "object") continue;
        const url = entry.url || entry.serverUrl;
        const command = entry.command;
        if (!url && !command) continue;
        const id = String(entry.id || key).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 48);
        imported.push({
          id,
          name: String(entry.name || key),
          ...(url
            ? { url: String(url), headers: entry.headers && typeof entry.headers === "object" ? entry.headers : undefined }
            : {
                command: String(command),
                args: Array.isArray(entry.args) ? entry.args.map(String) : [],
                env: entry.env && typeof entry.env === "object" ? entry.env : undefined,
              }),
          enabled: entry.enabled !== false,
        });
      }
      if (imported.length === 0) {
        pushToast({ tone: "warn", title: "未识别到有效的 MCP Server 配置", detail: "请粘贴含 mcpServers 或 command/url 的 JSON" });
        return;
      }
      const importedIds = new Set(imported.map((x) => x.id));
      const merged = [...servers.filter((s) => !importedIds.has(s.id) || s.builtin), ...imported.filter((x) => x.id !== "computer")];
      await saveServerList(merged, `已导入并连接 ${imported.length} 个 MCP 服务`);
      setJsonInput("");
      setEditorMode("closed");
    } catch (err) {
      pushToast({ tone: "error", title: "JSON 解析失败", detail: formatError(err) });
    } finally {
      setSavingForm(false);
    }
  };

  const handleRunTool = async (tool: McpToolRow) => {
    const api = getBridge();
    if (!api?.mcp?.call) return;
    let parsedArgs: Record<string, unknown> = {};
    try {
      const v = JSON.parse(toolArgsDraft.trim() || "{}");
      if (v && typeof v === "object" && !Array.isArray(v)) parsedArgs = v;
      else throw new Error("参数必须是 JSON 对象");
    } catch (e) {
      setToolRunOutput({ ok: false, text: `参数 JSON 语法错误：${formatError(e)}`, latencyMs: 0 });
      return;
    }
    setRunningTool(true);
    const t0 = Date.now();
    try {
      const out = await api.mcp.call(tool.serverId, tool.name, parsedArgs);
      const text = typeof out === "string" ? out : JSON.stringify(out, null, 2);
      setToolRunOutput({ ok: !text.startsWith("❌"), text, latencyMs: Date.now() - t0 });
    } catch (e) {
      setToolRunOutput({ ok: false, text: formatError(e), latencyMs: Date.now() - t0 });
    } finally {
      setRunningTool(false);
    }
  };

  const loadServerInspector = async (serverId: string) => {
    const api = getBridge();
    if (!api?.mcp) return;
    try {
      const [res, pr, diag] = await Promise.all([
        api.mcp.resources?.(serverId).catch(() => []),
        api.mcp.prompts?.(serverId).catch(() => []),
        api.mcp.diagnostics?.(serverId).catch(() => ({ stderrByServer: {} as Record<string, string>, recentCalls: [] })),
      ]);
      setServerResources(Array.isArray(res) ? res : []);
      setServerPrompts(Array.isArray(pr) ? pr : []);
      setServerDiag({
        stderr: (diag?.stderrByServer as Record<string, string> | undefined)?.[serverId],
        calls: Array.isArray(diag?.recentCalls) ? diag.recentCalls : [],
      });
    } catch { /* ignore */ }
  };

  const handlePingServer = async (srv: McpServerRow) => {
    const api = getBridge();
    if (!api?.mcp?.ping) return;
    setBusyId(`ping:${srv.id}`);
    try {
      const r = await api.mcp.ping(srv.id);
      await load();
      pushToast({
        tone: r.ok ? "success" : "error",
        title: r.ok
          ? `🩺 ${srv.name} 心跳正常 · ${r.latencyMs}ms（${r.tools} 工具 · ${r.resources} 资源 · ${r.prompts} 模板）`
          : `⚠️ ${srv.name} 心跳异常`,
        detail: r.error || undefined,
      });
    } catch (e) {
      pushToast({ tone: "error", title: "心跳体检失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleReloadSingle = async (srv: McpServerRow) => {
    const api = getBridge();
    if (!api?.mcp?.reloadServer) return;
    setBusyId(`reload:${srv.id}`);
    try {
      const st = await api.mcp.reloadServer(srv);
      await load();
      if (expandedServerId === srv.id) await loadServerInspector(srv.id);
      pushToast({
        tone: st?.error ? "error" : "success",
        title: st?.error ? `重连「${srv.name}」失败` : `已单服增量重连「${srv.name}」（${st?.tools ?? 0} 工具）`,
        detail: st?.error || undefined,
      });
    } catch (e) {
      pushToast({ tone: "error", title: "单服重连异常", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const searchOpenMcpMarket = async (q = marketQuery, src = marketSource) => {
    const api = getBridge();
    if (!api?.plugins?.ecosystemSearch) return;
    setMarketLoading(true);
    try {
      const res = await api.plugins.ecosystemSearch(q, { source: src, limit: 24 });
      setMarketItems((res?.items ?? []).filter((x: any) => x.kind === "mcp" && x.mcpPlan));
    } catch (e) {
      pushToast({ tone: "error", title: "搜索开源 MCP 市场失败", detail: formatError(e) });
    } finally {
      setMarketLoading(false);
    }
  };

  useEffect(() => {
    if (mcpViewTab !== "market") return;
    const t = setTimeout(() => {
      void searchOpenMcpMarket(marketQuery, marketSource);
    }, 260);
    return () => clearTimeout(t);
  }, [mcpViewTab, marketQuery, marketSource]);

  const installMarketMcp = async (item: any, envValues?: Record<string, string>) => {
    const api = getBridge();
    if (!api?.plugins?.installOpenMcp) return;
    if (!envValues && (item.mcpPlan?.envVars ?? []).length > 0) {
      const defaults: Record<string, string> = {};
      for (const ev of item.mcpPlan.envVars) {
        if (ev.defaultValue) defaults[ev.name] = ev.defaultValue;
      }
      setMarketEnvModal({ item, values: defaults });
      return;
    }
    const jobId = `mcp-${item.uid}-${Date.now().toString(36)}`;
    setInstallJob({
      jobId,
      targetName: item.name,
      kind: "mcp",
      step: 1,
      totalSteps: 3,
      percent: 15,
      label: "正在校验本机环境并准备接入…",
      status: "running",
      startedAt: Date.now(),
    });
    setBusyId(item.uid);
    try {
      const r = await api.plugins.installOpenMcp(item.mcpPlan, envValues ?? {}, { jobId });
      setMarketEnvModal(null);
      await load();
      if (r?.ok) {
        setMarketItems((prev) => prev.map((x) => (x.uid === item.uid ? { ...x, alreadyInstalled: true } : x)));
      } else {
        setInstallJob((prev) =>
          prev ? { ...prev, status: "error", percent: 100, label: r?.error || "接入失败", installCmd: r?.installCmd } : null,
        );
        pushToast({ tone: "error", title: "接入失败", detail: r?.error });
      }
    } catch (e) {
      setInstallJob((prev) => (prev ? { ...prev, status: "error", percent: 100, label: formatError(e) } : null));
      pushToast({ tone: "error", title: "接入异常", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleScanLocalTools = async () => {
    const api = getBridge();
    if (!api?.plugins?.discoverLocalEcosystem) return;
    setDiscoverOpen(true);
    setDiscoverLoading(true);
    try {
      const res = await api.plugins.discoverLocalEcosystem();
      setDiscovered(res);
      setSelectedImportMcps(new Set((res?.mcps ?? []).filter((m: any) => !m.alreadyImported).map((m: any) => m.uid)));
      setSelectedImportSkills(new Set((res?.skills ?? []).filter((s: any) => !s.alreadyImported).map((s: any) => s.uid)));
    } catch (e) {
      pushToast({ tone: "error", title: "扫描本机外部 AI 工具失败", detail: formatError(e) });
    } finally {
      setDiscoverLoading(false);
    }
  };

  const handleImportSelectedLocal = async () => {
    const api = getBridge();
    if (!api?.plugins?.importLocalEcosystem) return;
    if (selectedImportMcps.size === 0 && selectedImportSkills.size === 0) {
      pushToast({ tone: "warn", title: "请至少勾选一项 MCP 或技能" });
      return;
    }
    setImportingLocal(true);
    try {
      const r = await api.plugins.importLocalEcosystem({
        mcpUids: [...selectedImportMcps],
        skillUids: [...selectedImportSkills],
      });
      await load();
      const mcpOk = (r?.importedMcps ?? []).filter((x: any) => x.connected).length;
      const secTotal = (r?.importedMcps ?? []).reduce((a: number, b: any) => a + (b.secretsCount ?? 0), 0);
      pushToast({
        tone: "success",
        title: `已导入 ${(r?.importedMcps ?? []).length} 个 MCP（${mcpOk} 已连通）与 ${(r?.importedSkills ?? []).length} 项技能`,
        detail: secTotal > 0 ? `自动脱敏并存入 macOS 钥匙串 ${secTotal} 项敏感密钥` : undefined,
      });
      setDiscoverOpen(false);
    } catch (e) {
      pushToast({ tone: "error", title: "一键导入失败", detail: formatError(e) });
    } finally {
      setImportingLocal(false);
    }
  };

  const handleOAuthLogin = async (srv: McpServerRow) => {
    const api = getBridge();
    if (!api?.plugins?.mcpOAuthStart || !srv.url) return;
    setBusyId(`oauth:${srv.id}`);
    pushToast({ tone: "info", title: `正在打开浏览器进行 OAuth 2.1 授权：${srv.name}`, detail: "请在浏览器中确认登录后返回桌面端" });
    try {
      const r = await api.plugins.mcpOAuthStart({ serverId: srv.id, serverUrl: srv.url });
      await load();
      if (r?.ok) {
        pushToast({ tone: "success", title: `✅ ${srv.name} OAuth 2.1 授权成功，令牌已存入钥匙串并自动重连` });
      } else {
        pushToast({ tone: "error", title: "OAuth 授权未完成", detail: r?.error });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "OAuth 2.1 授权失败", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleWrapMcpAsPlugin = async (srv: McpServerRow) => {
    const api = getBridge();
    if (!api?.plugins?.wrapMcpAsPlugin) return;
    setBusyId(`wrap:${srv.id}`);
    try {
      const r = await api.plugins.wrapMcpAsPlugin(srv.id);
      if (r?.ok) {
        pushToast({
          tone: "success",
          title: `✨ 已将「${srv.name}」升维为带右侧舞台面板的 Worker 插件`,
          action: { label: "前往插件市场", onClick: () => setSpace("capabilities", "plugins") },
        });
      } else {
        pushToast({ tone: "error", title: "升维失败", detail: r?.error });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "升维异常", detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  const handleWriteExternalClient = async (target: "cursor" | "claude_code" | "claude_desktop" | "windsurf" | "antigravity" | "vscode", label: string) => {
    const api = getBridge();
    if (!api?.extreme?.localMcpWriteClient) return;
    setBusyId(`write:${target}`);
    try {
      const r = await api.extreme.localMcpWriteClient(target);
      pushToast({ tone: "success", title: `已写入 ${label} MCP 配置`, detail: r?.message || r?.path });
    } catch (e) {
      pushToast({ tone: "error", title: `写入 ${label} 配置失败`, detail: formatError(e) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶部全景控制横幅 */}
      <div className="craft-card specular-card rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]">
              <Plug className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">MCP 生态工作台 & 开源市场</h2>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-500 dark:text-emerald-400">
                  {stats.connected}/{stats.total} 已连通
                </span>
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-secondary)]">
                  {stats.toolCount} 在线工具
                </span>
                {stats.errored > 0 && (
                  <span className="rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-400">
                    {stats.errored} 连接异常
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                对齐 MCP 2025-06-18（双向 Roots/Sampling/热刷新 + OAuth 2.1）· 一键导入 Cursor/Claude/Windsurf/Codex 配置 · 实时直连官方注册表
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleScanLocalTools()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-500 hover:bg-emerald-500/20"
            >
              <Blocks className="h-3.5 w-3.5" />
              从本机工具一键导入
            </button>
            <button
              type="button"
              onClick={() => void handleReconnectAll()}
              disabled={loading || busyId === "__all__"}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading || busyId === "__all__" ? "animate-spin" : ""}`} />
              全部重连
            </button>
            <button
              type="button"
              onClick={() => setEditorMode(editorMode === "json" ? "closed" : "json")}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
            >
              <FileJson className="h-3.5 w-3.5 text-[var(--accent)]" />
              粘贴 JSON 导入
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              新增自定义 MCP
            </button>
          </div>
        </div>

        {/* 本机 MCP 运行环境预检状态条 */}
        {runtimes.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[var(--fg-muted)]">运行环境预检：</span>
            {runtimes
              .filter((r) => ["npx", "uvx", "python3", "docker", "bun"].includes(r.bin))
              .map((rt) => (
                <button
                  key={rt.bin}
                  type="button"
                  title={rt.available ? `${rt.label} (${rt.version || "可用"})` : `缺失 ${rt.bin}，点击复制安装命令：${rt.installHint}`}
                  onClick={() => {
                    if (!rt.available) {
                      void navigator.clipboard?.writeText(rt.installHint);
                      pushToast({ tone: "info", title: `已复制 ${rt.bin} 安装命令`, detail: rt.installHint });
                    }
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px] ${
                    rt.available
                      ? "bg-emerald-500/12 text-emerald-500"
                      : "bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
                  }`}
                >
                  <span>{rt.available ? "●" : "○"}</span>
                  <span>{rt.bin}</span>
                  {!rt.available && <span className="opacity-80">缺(点复制)</span>}
                </button>
              ))}
          </div>
        )}

        {/* 切换：已接服务与调试台 vs 全网开源 MCP 市场 */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
          <button
            type="button"
            onClick={() => setMcpViewTab("installed")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition-all ${
              mcpViewTab === "installed"
                ? "bg-[var(--accent)] text-white"
                : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
            }`}
          >
            <Plug className="h-3.5 w-3.5" />
            已接服务与协议调试 ({servers.length})
          </button>
          <button
            type="button"
            onClick={() => setMcpViewTab("market")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition-all ${
              mcpViewTab === "market"
                ? "bg-[var(--accent)] text-white"
                : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            发现开源 MCP 市场（直连官方注册表 + npm）
          </button>
        </div>
      </div>

      {/* 开源 MCP 市场实时检索区 */}
      {mcpViewTab === "market" && (
        <div className="space-y-3">
          <div className="craft-card space-y-3 rounded-2xl p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMarketSource("mcp_registry")}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium ${
                    marketSource === "mcp_registry"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)]"
                  }`}
                >
                  🔌 MCP 官方注册表 (registry.modelcontextprotocol.io)
                </button>
                <button
                  type="button"
                  onClick={() => setMarketSource("npm")}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium ${
                    marketSource === "npm"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)]"
                  }`}
                >
                  📦 npm 开源 MCP 包
                </button>
              </div>
              <div className="flex min-w-64 flex-1 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 sm:max-w-sm">
                <Search className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                <input
                  value={marketQuery}
                  onChange={(e) => setMarketQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void searchOpenMcpMarket();
                  }}
                  placeholder="搜开源 MCP：github, postgres, notion, figma, slack…"
                  className="w-full bg-transparent text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={() => void searchOpenMcpMarket()}
                  className="cursor-pointer rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
                >
                  搜索
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--fg-muted)]">热门速搜：</span>
              {["github", "filesystem", "postgres", "sqlite", "notion", "figma", "slack", "browser", "search"].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMarketQuery(k)}
                  className={`cursor-pointer rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                    marketQuery === k ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)]"
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>

          {marketLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--fg-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              正在实时查询开源 MCP 注册表…
            </div>
          ) : marketItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--fg-muted)]">
              暂未检索到匹配的开源 MCP 服务，可尝试更换英文关键词。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {marketItems.map((item) => {
                const isBusy = busyId === item.uid;
                return (
                  <div key={item.uid} className="craft-card flex flex-col justify-between rounded-2xl p-4 text-xs">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--fg-primary)]">{item.name}</span>
                        <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                          {item.mcpPlan?.transport === "http" ? "HTTP" : item.mcpPlan?.command || "stdio"}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                        {item.id} · v{item.version}
                      </div>
                      <p className="mt-2 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--fg-secondary)]">
                        {item.description}
                      </p>
                      {(item.mcpPlan?.envVars ?? []).length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1 text-[10px] text-[var(--fg-muted)]">
                          <span>环境变量：</span>
                          {item.mcpPlan.envVars.slice(0, 4).map((e: any) => (
                            <span key={e.name} className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">
                              {e.name}{e.required ? "*" : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5">
                      {(item.repositoryUrl || item.homepage) ? (
                        <a
                          href={item.repositoryUrl || item.homepage}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--accent)]"
                        >
                          <ExternalLink className="h-3 w-3" />
                          文档/源码
                        </a>
                      ) : <span />}

                      {item.alreadyInstalled ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-400">
                          <Check className="h-3 w-3" />
                          已接入
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void installMarketMcp(item)}
                          className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                          {isBusy ? "接入中…" : "一键接入 MCP"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 自定义 MCP 表单 / JSON 导入抽屉 */}
      {editorMode === "form" && (
        <form onSubmit={(e) => void handleSubmitForm(e)} className="craft-card space-y-3 rounded-2xl border-[var(--accent)]/40 p-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
              <Wrench className="h-4 w-4 text-[var(--accent)]" />
              <span>{editingId ? `编辑 MCP 服务：${formName}` : "新增自定义 MCP 服务端"}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setTransport("stdio")}
                  className={`cursor-pointer rounded-md px-2.5 py-0.5 font-medium ${transport === "stdio" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)]"}`}
                >
                  <Terminal className="mr-1 inline h-3 w-3" />
                  本地 stdio
                </button>
                <button
                  type="button"
                  onClick={() => setTransport("http")}
                  className={`cursor-pointer rounded-md px-2.5 py-0.5 font-medium ${transport === "http" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)]"}`}
                >
                  <Globe className="mr-1 inline h-3 w-3" />
                  Streamable HTTP
                </button>
              </div>
              <button type="button" onClick={() => setEditorMode("closed")} className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">显示名称 *</label>
              <input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="如：公司内部工单 MCP"
                required
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">服务 ID（留空自动生成）</label>
              <input
                value={formId}
                onChange={(e) => setFormId(e.target.value)}
                disabled={Boolean(editingId)}
                placeholder="如：internal-jira"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)] disabled:opacity-50"
              />
            </div>
          </div>

          {transport === "stdio" ? (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">启动命令 (command) *</label>
                  <input
                    value={formCmd}
                    onChange={(e) => setFormCmd(e.target.value)}
                    placeholder="npx / uvx / node / python3"
                    required
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="sm:col-span-8">
                  <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">启动参数 (args，空格分隔，支持引号与 ~/ 路径)</label>
                  <input
                    value={formArgs}
                    onChange={(e) => setFormArgs(e.target.value)}
                    placeholder='-y @modelcontextprotocol/server-filesystem ~/Documents'
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                  环境变量（每行一条 <code className="font-mono">KEY=VALUE</code>，敏感值可写 <code className="font-mono">{"{{secret:KEY_NAME}}"}</code> 自动从保险库注入）
                </label>
                <textarea
                  value={formEnv}
                  onChange={(e) => setFormEnv(e.target.value)}
                  rows={2}
                  placeholder={"API_KEY={{secret:MY_API_KEY}}\nNODE_ENV=production"}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">MCP Endpoint URL *</label>
                <input
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://mcp.example.com/mcp 或 http://127.0.0.1:8080/mcp"
                  required
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                  HTTP 请求头（每行一条 <code className="font-mono">Header=Value</code>，支持 <code className="font-mono">{"{{secret:KEY}}"}</code>）
                </label>
                <textarea
                  value={formHeaders}
                  onChange={(e) => setFormHeaders(e.target.value)}
                  rows={2}
                  placeholder={"Authorization=Bearer {{secret:REMOTE_MCP_TOKEN}}"}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setEditorMode("closed")} className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              取消
            </button>
            <button
              type="submit"
              disabled={savingForm}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 font-semibold disabled:opacity-50"
            >
              {savingForm && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存并握手连接
            </button>
          </div>
        </form>
      )}

      {editorMode === "json" && (
        <div className="craft-card space-y-3 rounded-2xl border-[var(--accent)]/40 p-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
              <FileJson className="h-4 w-4 text-[var(--accent)]" />
              <span>一键导入标准 mcpServers JSON（兼容 Cursor / Claude Desktop / Antigravity）</span>
            </div>
            <button type="button" onClick={() => setEditorMode("closed")} className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              <X className="h-4 w-4" />
            </button>
          </div>
          <textarea
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            rows={6}
            placeholder={`{\n  "mcpServers": {\n    "my-server": {\n      "command": "npx",\n      "args": ["-y", "@upstash/context7-mcp@latest"]\n    }\n  }\n}`}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditorMode("closed")} className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              取消
            </button>
            <button
              type="button"
              disabled={savingForm || !jsonInput.trim()}
              onClick={() => void handleImportJson()}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 font-semibold disabled:opacity-50"
            >
              {savingForm && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              解析并接入
            </button>
          </div>
        </div>
      )}

      {/* 已挂载 MCP 服务端列表 */}
      {mcpViewTab === "installed" && (
      <>
      <div className="space-y-2.5">
        {servers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-strong)] py-8 text-center text-xs text-[var(--fg-muted)]">
            尚未挂载任何 MCP 服务端，点击上方「新增自定义 MCP」或下方预设即可接入
          </div>
        ) : (
          servers.map((srv) => {
            const isEnabled = srv.enabled !== false;
            const isBusy = busyId === srv.id;
            const srvTools = toolsByServer.get(srv.id) ?? [];
            const isExpanded = expandedServerId === srv.id;
            const cmdLine = srv.url || [srv.command, ...(srv.args ?? [])].filter(Boolean).join(" ");
            return (
              <div
                key={srv.id}
                className={`craft-card rounded-2xl p-4 text-xs transition-all ${
                  srv.connected
                    ? "ring-1 ring-emerald-500/25"
                    : isEnabled && srv.error
                      ? "ring-1 ring-rose-500/35"
                      : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                          srv.connected
                            ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
                            : !isEnabled
                              ? "bg-slate-500/60"
                              : srv.error
                                ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.65)]"
                                : "bg-amber-400"
                        }`}
                      />
                      <span className="font-semibold text-[var(--fg-primary)]">{srv.name || srv.id}</span>
                      <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                        {srv.url ? "HTTP" : "stdio"}
                      </span>
                      {srv.builtin && (
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-400">
                          软件内置
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium ${
                          srv.connected
                            ? "bg-emerald-500/15 text-emerald-400"
                            : !isEnabled
                              ? "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                              : srv.error
                                ? "bg-rose-500/15 text-rose-400"
                                : "bg-amber-500/15 text-amber-400"
                        }`}
                      >
                        {srv.connected
                          ? `已连通 · ${srv.tools ?? srvTools.length} 工具${srv.resources ? ` · ${srv.resources} 资源` : ""}${srv.prompts ? ` · ${srv.prompts} 模板` : ""}${srv.latencyMs !== undefined ? ` · ${srv.latencyMs}ms` : ""}`
                          : !isEnabled
                            ? "已停用"
                            : srv.error
                              ? "连接异常"
                              : "待握手"}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-[var(--fg-muted)]" title={cmdLine}>
                      {cmdLine}
                    </div>
                    {isEnabled && srv.error && (
                      <div className="mt-2 flex items-start gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="break-all font-mono">{srv.error}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleServer(srv)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        isEnabled
                          ? "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-emerald-400 hover:text-amber-400"
                          : "bg-[var(--accent-soft)] text-[var(--accent)]"
                      }`}
                    >
                      {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Power className="h-3 w-3" />}
                      {isEnabled ? "已启用" : "启用"}
                    </button>

                    <button
                      type="button"
                      disabled={busyId === `ping:${srv.id}` || !isEnabled}
                      onClick={() => void handlePingServer(srv)}
                      title="发送 MCP ping 心跳并测延迟"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-emerald-500/50 hover:text-emerald-400 disabled:opacity-40"
                    >
                      <Activity className="h-3 w-3" />
                      Ping
                    </button>

                    {srv.url && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === `oauth:${srv.id}`}
                          onClick={() => void handleOAuthLogin(srv)}
                          title={oauthMap[srv.id]?.authorized ? "已通过 OAuth 2.1 授权（点击可重新授权）" : "通过 MCP OAuth 2.1 + PKCE 浏览器一键登录"}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] disabled:opacity-40 ${
                            oauthMap[srv.id]?.authorized && !oauthMap[srv.id]?.expired
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                              : "border-amber-500/35 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                          }`}
                        >
                          <KeyRound className="h-3 w-3" />
                          {busyId === `oauth:${srv.id}` ? "授权中…" : oauthMap[srv.id]?.authorized ? "OAuth 已授" : "OAuth 登录"}
                        </button>
                        {oauthMap[srv.id]?.authorized && (
                          <button
                            type="button"
                            onClick={async () => {
                              await getBridge()?.plugins?.mcpOAuthRevoke?.(srv.id);
                              await load();
                              pushToast({ tone: "info", title: `已退出「${srv.name}」的 OAuth 2.1 授权并清除钥匙串令牌` });
                            }}
                            title="撤销此远程 MCP 的 OAuth 授权并从钥匙串移除令牌"
                            className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[10.5px] text-[var(--fg-muted)] hover:border-rose-500/40 hover:text-rose-400"
                          >
                            退登
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      disabled={busyId === `wrap:${srv.id}`}
                      onClick={() => void handleWrapMcpAsPlugin(srv)}
                      title="MCP-to-Plugin 一键升维：为该 MCP 生成带右侧舞台可视化控制台面板的 Worker 插件"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
                    >
                      <Blocks className="h-3 w-3" />
                      升维插件
                    </button>

                    <button
                      type="button"
                      disabled={busyId === `reload:${srv.id}`}
                      onClick={() => void handleReloadSingle(srv)}
                      title="仅增量重连此 MCP 服务（不中断其他在线服务）"
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
                    >
                      <RefreshCw className={`h-3 w-3 ${busyId === `reload:${srv.id}` ? "animate-spin" : ""}`} />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const nextId = isExpanded ? null : srv.id;
                        setExpandedServerId(nextId);
                        setInspectTab("tools");
                        setInspectPreview(null);
                        setActiveToolKey(null);
                        setToolRunOutput(null);
                        if (nextId) void loadServerInspector(nextId);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2.5 py-1 text-[11px] text-[var(--fg-primary)] hover:border-[var(--accent)]"
                    >
                      <Code2 className="h-3 w-3 text-[var(--accent)]" />
                      透视与调试 ({srvTools.length})
                      {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>

                    {!srv.builtin && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditForm(srv)}
                          title="编辑 MCP 配置"
                          className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onMouseLeave={() => { if (confirmDelId === srv.id) setConfirmDelId(null); }}
                          onClick={() => {
                            if (confirmDelId !== srv.id) {
                              setConfirmDelId(srv.id);
                              return;
                            }
                            void handleRemoveServer(srv);
                          }}
                          title={confirmDelId === srv.id ? "再次点击确认删除" : "移除 MCP 服务"}
                          className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] transition-colors ${
                            confirmDelId === srv.id
                              ? "bg-rose-600 text-white"
                              : "p-1.5 text-rose-500 hover:bg-rose-500/10"
                          }`}
                        >
                          {confirmDelId === srv.id ? "确认?" : <Trash2 className="h-3.5 w-3.5" />}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* 展开的协议全透视（Tools / Resources / Prompts / Stderr 与调用遥测） */}
                {isExpanded && (
                  <div className="mt-3 space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {(
                        [
                          ["tools", `Tools 试调 (${srvTools.length})`, Code2],
                          ["resources", `Resources 资源 (${serverResources.length})`, BookOpen],
                          ["prompts", `Prompts 模板 (${serverPrompts.length})`, MessageSquareCode],
                          ["diag", `Stderr 诊断与遥测 (${serverDiag.calls.length})`, Activity],
                        ] as const
                      ).map(([tid, label, Icon]) => (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => {
                            setInspectTab(tid);
                            setInspectPreview(null);
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                            inspectTab === tid
                              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "bg-[var(--bg-canvas)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          {label}
                        </button>
                      ))}
                    </div>

                    {inspectTab === "resources" && (
                      <div className="space-y-2">
                        {serverResources.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-[11px] text-[var(--fg-muted)]">
                            该 MCP 服务端未暴露 Resources 资源列表
                          </div>
                        ) : (
                          serverResources.map((r) => (
                            <div key={r.uri} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-2.5 text-[11px]">
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-[var(--fg-primary)]">{r.name}</div>
                                <div className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">{r.uri}</div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const content = await getBridge()?.mcp?.readResource?.(srv.id, r.uri);
                                    setInspectPreview(String(content ?? ""));
                                  } catch (e) {
                                    setInspectPreview(`❌ 读取资源失败：${formatError(e)}`);
                                  }
                                }}
                                className="cursor-pointer rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--accent)]"
                              >
                                读取正文
                              </button>
                            </div>
                          ))
                        )}
                        {inspectPreview !== null && (
                          <pre className="max-h-48 overflow-auto rounded-xl bg-[var(--bg-canvas)] p-3 font-mono text-[11px] whitespace-pre-wrap text-[var(--fg-primary)]">
                            {inspectPreview}
                          </pre>
                        )}
                      </div>
                    )}

                    {inspectTab === "prompts" && (
                      <div className="space-y-2">
                        {serverPrompts.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-[11px] text-[var(--fg-muted)]">
                            该 MCP 服务端未暴露 Prompts 提示词模板
                          </div>
                        ) : (
                          serverPrompts.map((p) => (
                            <div key={p.name} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-2.5 text-[11px]">
                              <div className="min-w-0">
                                <div className="truncate font-mono font-semibold text-[var(--fg-primary)]">{p.name}</div>
                                <div className="truncate text-[10.5px] text-[var(--fg-muted)]">{p.description || "无描述"}</div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const text = await getBridge()?.mcp?.getPrompt?.(srv.id, p.name, {});
                                    setInspectPreview(String(text ?? ""));
                                  } catch (e) {
                                    setInspectPreview(`❌ 拉取 Prompt 失败：${formatError(e)}`);
                                  }
                                }}
                                className="cursor-pointer rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--accent)]"
                              >
                                预览模板
                              </button>
                            </div>
                          ))
                        )}
                        {inspectPreview !== null && (
                          <pre className="max-h-48 overflow-auto rounded-xl bg-[var(--bg-canvas)] p-3 font-mono text-[11px] whitespace-pre-wrap text-[var(--fg-primary)]">
                            {inspectPreview}
                          </pre>
                        )}
                      </div>
                    )}

                    {inspectTab === "diag" && (
                      <div className="space-y-2.5 text-[11px]">
                        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                          <div className="mb-1 font-semibold text-[var(--fg-secondary)]">子进程 Stderr 诊断尾</div>
                          <pre className="max-h-32 overflow-auto font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-muted)]">
                            {serverDiag.stderr || srv.stderrTail || "无 stderr 异常输出"}
                          </pre>
                        </div>
                        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                          <div className="mb-1 font-semibold text-[var(--fg-secondary)]">近期工具调用遥测</div>
                          {serverDiag.calls.length === 0 ? (
                            <div className="text-[var(--fg-muted)]">暂无调用记录</div>
                          ) : (
                            <div className="space-y-1 font-mono text-[10.5px]">
                              {serverDiag.calls.slice(0, 12).map((c) => (
                                <div key={c.id} className="flex items-center justify-between gap-2">
                                  <span className={c.ok ? "text-emerald-400" : "text-rose-400"}>
                                    {c.ok ? "✓" : "✗"} {c.tool}
                                  </span>
                                  <span className="text-[var(--fg-muted)]">{c.durationMs}ms</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {inspectTab === "tools" && (srvTools.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-[11px] text-[var(--fg-muted)]">
                        {isEnabled
                          ? "暂未发现可用工具（若上方有报错请先排查依赖或密钥，再点「全部重连」）"
                          : "该 MCP 服务当前已停用，启用后将自动发现工具"}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                        {srvTools.map((t) => {
                          const tKey = `${t.serverId}/${t.name}`;
                          const isSelected = activeToolKey === tKey;
                          return (
                            <div
                              key={tKey}
                              className={`rounded-xl border p-2.5 transition-all ${
                                isSelected
                                  ? "border-[var(--accent)] bg-[var(--accent-soft)]/30"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate font-mono text-[11.5px] font-semibold text-[var(--fg-primary)]">
                                    mcp:{t.serverId}/{t.name}
                                  </div>
                                  <div className="mt-0.5 line-clamp-2 text-[10.5px] text-[var(--fg-muted)]">
                                    {t.description || "无工具描述"}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isSelected) {
                                      setActiveToolKey(null);
                                      setToolRunOutput(null);
                                    } else {
                                      setActiveToolKey(tKey);
                                      setToolArgsDraft(buildSampleArgs(t.inputSchema));
                                      setToolRunOutput(null);
                                    }
                                  }}
                                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
                                >
                                  <Play className="h-2.5 w-2.5" />
                                  {isSelected ? "收起" : "试调"}
                                </button>
                              </div>

                              {isSelected && (
                                <div className="mt-2.5 space-y-2 border-t border-[var(--border-subtle)] pt-2">
                                  <div className="text-[10px] text-[var(--fg-muted)]">调用参数（JSON）</div>
                                  <textarea
                                    value={toolArgsDraft}
                                    onChange={(e) => setToolArgsDraft(e.target.value)}
                                    rows={4}
                                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-2 font-mono text-[10.5px] outline-none focus:border-[var(--accent)]"
                                  />
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] text-[var(--fg-muted)]">将真实调用本地 MCP 进程</span>
                                    <button
                                      type="button"
                                      disabled={runningTool}
                                      onClick={() => void handleRunTool(t)}
                                      className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-50"
                                    >
                                      {runningTool ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                                      运行测试
                                    </button>
                                  </div>
                                  {toolRunOutput && (
                                    <div
                                      className={`rounded-lg border p-2 font-mono text-[10.5px] ${
                                        toolRunOutput.ok
                                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                          : "border-rose-500/35 bg-rose-500/10 text-rose-300"
                                      }`}
                                    >
                                      <div className="mb-1 flex items-center justify-between text-[10px] opacity-80">
                                        <span>{toolRunOutput.ok ? "调用成功" : "调用失败"}</span>
                                        <span>{toolRunOutput.latencyMs}ms</span>
                                      </div>
                                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">{toolRunOutput.text}</pre>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* 反向开放：Harness Bot 本地 MCP Server */}
      <LocalMcpServerCard />

      {/* 零密钥极速预设 + 跳转到 29 款带密钥向导的全域应用商店 */}
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--fg-secondary)]">零密钥即装即用预设</h3>
          <button
            type="button"
            onClick={() => setSpace("capabilities", "integrations")}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
          >
            <Blocks className="h-3.5 w-3.5" />
            需要飞书 / GitHub / Notion / 数据库等带密钥向导的 29 款集成？前往全域应用集成中心 →
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {ZERO_KEY_PRESETS.map((preset) => {
            const installed = servers.some((r) => r.id === preset.id || r.name === preset.name);
            return (
              <div
                key={preset.id}
                className="craft-card flex items-center justify-between gap-2 rounded-xl p-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[var(--fg-primary)]">{preset.name}</div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{preset.desc}</div>
                </div>
                <button
                  type="button"
                  disabled={installed || busyId === preset.id}
                  onClick={async () => {
                    setBusyId(preset.id);
                    try {
                      await saveServerList(
                        [...servers, { id: preset.id, name: preset.name, command: preset.command, args: preset.args, enabled: true }],
                        `已接入 MCP：${preset.name}`,
                      );
                    } catch (e) {
                      pushToast({ tone: "error", title: "接入失败", detail: formatError(e) });
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] disabled:opacity-50"
                >
                  {busyId === preset.id ? <Loader2 className="h-3 w-3 animate-spin" /> : installed ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                  {installed ? "已安装" : "一键接入"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 双向互操作：一键将 Harness Bot 本地 MCP 写入外部主流 AI 工具 */}
      <div className="craft-card space-y-2.5 rounded-2xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-[var(--fg-primary)]">双向互操作 · 一键把 Harness Bot 写入外部 AI 工具</div>
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              自动开启本地 MCP 服务并以原子合并方式写入目标工具配置（保留全部已有 MCP 并自动生成 .harness-bak 备份）
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["cursor", "写入 Cursor"],
                ["claude_code", "写入 Claude Code"],
                ["claude_desktop", "写入 Claude Desktop"],
                ["windsurf", "写入 Windsurf"],
                ["antigravity", "写入 Antigravity"],
                ["vscode", "写入 VS Code"],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                disabled={busyId === `write:${t}`}
                onClick={() => void handleWriteExternalClient(t, label)}
                className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
              >
                {busyId === `write:${t}` ? "写入中…" : label}
              </button>
            ))}
          </div>
        </div>
      </div>
      </>
      )}

      {/* 本机其他 AI 工具配置一键发现与脱敏导入弹窗 */}
      {discoverOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setDiscoverOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float max-h-[84vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-[var(--fg-primary)]">从本机其他 AI 工具一键发现与脱敏导入</div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                  自动扫描 Cursor / Claude Desktop / Claude Code / Windsurf / Codex / VS Code / Antigravity；敏感密钥自动转存 macOS 钥匙串
                </div>
              </div>
              <button type="button" onClick={() => setDiscoverOpen(false)} className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            {discoverLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[var(--fg-muted)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在扫描本机已安装的 AI 工具配置…
              </div>
            ) : discovered ? (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  {discovered.sources.map((src: any) => (
                    <span
                      key={src.source}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                        src.found
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-[var(--bg-elevated)] text-[var(--fg-muted)] opacity-60"
                      }`}
                    >
                      {src.label} {src.found ? `(${src.mcpCount} MCP · ${src.skillCount} 技能)` : "未检测到"}
                    </span>
                  ))}
                </div>

                <div>
                  <div className="mb-2 font-semibold text-[var(--fg-primary)]">发现的 MCP 服务 ({discovered.mcps.length})</div>
                  {discovered.mcps.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-[var(--fg-muted)]">
                      暂未在其他工具中发现可导入的 MCP 配置
                    </div>
                  ) : (
                    <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                      {discovered.mcps.map((m: any) => {
                        const checked = selectedImportMcps.has(m.uid);
                        return (
                          <label
                            key={m.uid}
                            className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = new Set(selectedImportMcps);
                                  if (e.target.checked) next.add(m.uid);
                                  else next.delete(m.uid);
                                  setSelectedImportMcps(next);
                                }}
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                                  <span className="truncate">{m.name}</span>
                                  <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                                    {m.sourceLabel}
                                  </span>
                                  {m.secretKeys?.length > 0 && (
                                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">
                                      🔒 {m.secretKeys.length} 项密钥将自动转存钥匙串
                                    </span>
                                  )}
                                  {m.alreadyImported && (
                                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                                      已存在
                                    </span>
                                  )}
                                </div>
                                <div className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                                  {m.url || [m.command, ...(m.args ?? [])].join(" ")}
                                </div>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {discovered.skills.length > 0 && (
                  <div>
                    <div className="mb-2 font-semibold text-[var(--fg-primary)]">发现的技能与规则 ({discovered.skills.length})</div>
                    <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                      {discovered.skills.map((sk: any) => {
                        const checked = selectedImportSkills.has(sk.uid);
                        return (
                          <label
                            key={sk.uid}
                            className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = new Set(selectedImportSkills);
                                  if (e.target.checked) next.add(sk.uid);
                                  else next.delete(sk.uid);
                                  setSelectedImportSkills(next);
                                }}
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                                  <span className="truncate">{sk.name}</span>
                                  <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                                    {sk.sourceLabel}
                                  </span>
                                  {sk.alreadyImported && (
                                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                                      已导入
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[10.5px] text-[var(--fg-muted)]">{sk.description}</div>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setDiscoverOpen(false)}
                    className="cursor-pointer rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={importingLocal || (selectedImportMcps.size === 0 && selectedImportSkills.size === 0)}
                    onClick={() => void handleImportSelectedLocal()}
                    className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 font-semibold disabled:opacity-50"
                  >
                    {importingLocal && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    一键脱敏导入（{selectedImportMcps.size} MCP · {selectedImportSkills.size} 技能）
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
      {/* 市场 MCP 环境变量与 Keychain 密钥弹窗 */}
      {marketEnvModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setMarketEnvModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float max-h-[82vh] w-full max-w-md space-y-3.5 overflow-y-auto rounded-2xl p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--fg-primary)]">
                <KeyRound className="h-4 w-4 text-amber-500" />
                接入开源 MCP · {marketEnvModal.item.name}
              </div>
              <button
                type="button"
                onClick={() => setMarketEnvModal(null)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {(marketEnvModal.item.mcpPlan?.envVars ?? []).map((ev: any) => (
              <div key={ev.name}>
                <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                  <code>{ev.name}</code> {ev.required ? <span className="text-rose-400">*</span> : "(可选)"}
                </label>
                <input
                  type={ev.secret ? "password" : "text"}
                  value={marketEnvModal.values[ev.name] ?? ""}
                  onChange={(e) =>
                    setMarketEnvModal((prev) =>
                      prev ? { ...prev, values: { ...prev.values, [ev.name]: e.target.value } } : null,
                    )
                  }
                  placeholder={ev.description || ev.defaultValue || `输入 ${ev.name}`}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
                />
              </div>
            ))}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMarketEnvModal(null)}
                className="cursor-pointer rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyId === marketEnvModal.item.uid}
                onClick={() => void installMarketMcp(marketEnvModal.item, marketEnvModal.values)}
                className="btn-apex-primary cursor-pointer rounded-xl px-4 py-2 font-semibold disabled:opacity-50"
              >
                {busyId === marketEnvModal.item.uid ? "握手中…" : "存入钥匙串并立即接入"}
              </button>
            </div>
          </div>
        </div>
      )}
      <InstallProgressCard
        job={installJob}
        onDismiss={() => setInstallJob(null)}
        onManage={() => {
          setMcpViewTab("installed");
          if (installJob?.result?.serverId) {
            setExpandedServerId(installJob.result.serverId);
            void loadServerInspector(installJob.result.serverId);
          }
        }}
        onCopyCmd={(cmd) => {
          void navigator.clipboard?.writeText(cmd);
          pushToast({ tone: "info", title: "已复制安装命令", detail: cmd });
        }}
      />
    </div>
  );
}
