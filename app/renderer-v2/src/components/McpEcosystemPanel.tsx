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
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { LocalMcpServerCard } from "./ExtremePanels";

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

  // Expanded server tools inspector & Playground
  const [expandedServerId, setExpandedServerId] = useState<string | null>(null);
  const [activeToolKey, setActiveToolKey] = useState<string | null>(null);
  const [toolArgsDraft, setToolArgsDraft] = useState<string>("{}");
  const [runningTool, setRunningTool] = useState(false);
  const [toolRunOutput, setToolRunOutput] = useState<{ ok: boolean; text: string; latencyMs: number } | null>(null);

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
      const [srvList, toolList] = await Promise.all([
        (api.mcp.serversAll?.() ?? api.mcp.servers()).catch(() => []),
        api.mcp.list?.().catch(() => []),
      ]);
      setServers(Array.isArray(srvList) ? (srvList as McpServerRow[]) : []);
      setTools(Array.isArray(toolList) ? (toolList as McpToolRow[]) : []);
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
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">MCP 生态工作台</h2>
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
                统一纳管 stdio 与 Streamable HTTP MCP 服务端：支持状态自检、展开调试任意工具、一键导入 Cursor / Claude Desktop 配置与反向开放本机编队
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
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
      </div>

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
                          ? `已连通 · ${srv.tools ?? srvTools.length} 工具`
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
                      onClick={() => {
                        setExpandedServerId(isExpanded ? null : srv.id);
                        setActiveToolKey(null);
                        setToolRunOutput(null);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2.5 py-1 text-[11px] text-[var(--fg-primary)] hover:border-[var(--accent)]"
                    >
                      <Code2 className="h-3 w-3 text-[var(--accent)]" />
                      工具与调试 ({srvTools.length})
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

                {/* 展开的工具列表与在线 Playground */}
                {isExpanded && (
                  <div className="mt-3 space-y-2 border-t border-[var(--border-subtle)] pt-3">
                    {srvTools.length === 0 ? (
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
                    )}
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
    </div>
  );
}
