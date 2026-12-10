import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { ToolInvocation } from "./types";
import { isPrivateHost, safeFetch } from "./web-search";

export interface McpServerConfig {
  id: string;
  name: string;
  /** stdio 启动命令（command + args） */
  command?: string;
  args?: string[];
  /** HTTP/SSE 端点（如本机 grok 网关） */
  url?: string;
  headers?: Record<string, string>;
  /** stdio 进程额外的环境变量；不会把 app 自身的环境（含各种密钥）整份传下去。值里可写 {{secret:NAME}}，连接时才解密填入 */
  env?: Record<string, string>;
  /** 软件内置：设置里不可删除 */
  builtin?: boolean;
  /** false = 用户关掉；仍留在配置里但不连接 */
  enabled?: boolean;
}

const PASS_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"];

export function mcpEnv(extra?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  const merged = { ...env, ...(extra ?? {}) };
  // Dock 启动的 Electron PATH 常缺 uvx / homebrew，MCP 子进程补全
  const home = homedir();
  const extras = [join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const cur = (merged.PATH ?? "").split(delimiter).filter(Boolean);
  merged.PATH = [...extras, ...cur].filter((p, i, a) => p && a.indexOf(p) === i).join(delimiter);
  return merged;
}

export interface McpToolInfo {
  serverId: string;
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpResourceInfo {
  serverId: string;
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptInfo {
  serverId: string;
  name: string;
  description?: string;
  arguments?: Array<{ name: string; description?: string; required?: boolean }>;
}

export interface McpCallTelemetry {
  id: string;
  serverId: string;
  tool: string;
  ok: boolean;
  durationMs: number;
  at: number;
  error?: string;
}

export interface McpRootInfo {
  uri: string;
  name?: string;
}

export interface McpSamplingRequest {
  messages: Array<{ role: "user" | "assistant"; content: { type: string; text?: string } }>;
  systemPrompt?: string;
  maxTokens?: number;
  modelPreferences?: Record<string, unknown>;
}

export interface McpSamplingResponse {
  role: "assistant";
  content: { type: "text"; text: string };
  model: string;
  stopReason?: string;
}

export interface McpElicitationRequest {
  message: string;
  requestedSchema?: Record<string, unknown>;
}

export interface McpElicitationResponse {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, unknown>;
}

const PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "harness-bot", version: "1.0.0" };
const REQUEST_TIMEOUT_MS = 30_000;

interface StdioConn {
  proc: ChildProcess;
  pending: Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>;
  stderr: string;
  ready: Promise<void>;
}

/** 把 MCP 工具结果里的内容块拼成文本（兼容 text / embedded resource / image） */
function resultText(result: any): string {
  const content = result?.content;
  if (!Array.isArray(content)) return JSON.stringify(result ?? null);
  const text = content
    .map((c: any) => {
      if (c?.type === "text") return String(c.text ?? "");
      if (c?.type === "resource" && c.resource) {
        return c.resource.text
          ? `[Resource ${c.resource.uri ?? ""}]\n${String(c.resource.text)}`
          : `[Resource ${c.resource.uri ?? ""}]`;
      }
      if (c?.type === "image") {
        return `[Image ${c.mimeType || "image/png"}, ${String(c.data || "").length} base64 chars]`;
      }
      return JSON.stringify(c);
    })
    .join("\n");
  return result?.isError ? `❌ ${text}` : text;
}

/** MCP 客户端：stdio 或 Streamable HTTP；支持 Tools / Resources / Prompts、心跳延迟体检、Stderr 诊断与断线自动重连 */
export class McpClient {
  private toolsByServer = new Map<string, McpToolInfo[]>();
  private resourcesByServer = new Map<string, McpResourceInfo[]>();
  private promptsByServer = new Map<string, McpPromptInfo[]>();
  private capsByServer = new Map<string, Record<string, any>>();
  private conns = new Map<string, StdioConn>();
  private httpSessions = new Map<string, Promise<string | null>>();
  private httpSseAborts = new Map<string, AbortController>();
  private errors = new Map<string, string>();
  private stderrByServer = new Map<string, string>();
  private latencyByServer = new Map<string, number>();
  private recentCalls: McpCallTelemetry[] = [];
  private seq = 0;
  private roots: McpRootInfo[] = [];
  private authTokenProvider: ((serverId: string) => Promise<string | undefined>) | null = null;
  private onSampling: ((serverId: string, req: McpSamplingRequest) => Promise<McpSamplingResponse>) | null = null;
  private onElicitation: ((serverId: string, req: McpElicitationRequest) => Promise<McpElicitationResponse>) | null = null;
  private onListChanged: ((serverId: string, kind: "tools" | "resources" | "prompts") => void) | null = null;

  private fillSecrets: (m: Record<string, string>) => Record<string, string> = (m) => m;

  constructor(private servers: McpServerConfig[]) {}

  /** env / headers 里的 {{secret:NAME}} 用这个函数换成真值（只在启动进程、发请求时用，不落盘） */
  setSecretFiller(fn: (m: Record<string, string>) => Record<string, string>) {
    this.fillSecrets = fn;
  }

  /** 注册 OAuth 2.1 Access Token 自动供给器（用于远程 HTTP MCP 自动附带并刷新 Bearer Token） */
  setAuthTokenProvider(fn: (serverId: string) => Promise<string | undefined>) {
    this.authTokenProvider = fn;
  }

  /** 暴露给 MCP Server 的授权工作区 Roots，并主动向已连接 stdio 服务推送 notifications/roots/list_changed */
  setRoots(roots: McpRootInfo[]) {
    this.roots = roots.map((r) => ({ uri: r.uri, ...(r.name ? { name: r.name } : {}) }));
    const note = `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/roots/list_changed" })}\n`;
    for (const conn of this.conns.values()) {
      try {
        conn.proc.stdin?.write(note);
      } catch {
        /* ignore closed pipe */
      }
    }
  }

  getRoots(): McpRootInfo[] {
    return [...this.roots];
  }

  /** 注册 MCP 2025 双向协议处理器：sampling / elicitation / list_changed 热刷新 */
  setBidirectionalHandlers(handlers: {
    onSampling?: (serverId: string, req: McpSamplingRequest) => Promise<McpSamplingResponse>;
    onElicitation?: (serverId: string, req: McpElicitationRequest) => Promise<McpElicitationResponse>;
    onListChanged?: (serverId: string, kind: "tools" | "resources" | "prompts") => void;
  }) {
    if (handlers.onSampling) this.onSampling = handlers.onSampling;
    if (handlers.onElicitation) this.onElicitation = handlers.onElicitation;
    if (handlers.onListChanged) this.onListChanged = handlers.onListChanged;
  }

  private clientCapabilities(): Record<string, unknown> {
    return {
      roots: { listChanged: true },
      ...(this.onSampling ? { sampling: {} } : {}),
      ...(this.onElicitation ? { elicitation: {} } : {}),
    };
  }

  /** 处理 MCP Server 主动推送的 list_changed 通知，静默热刷缓存并通知宿主 UI */
  private handleServerNotification(s: McpServerConfig, method: string) {
    if (method === "notifications/tools/list_changed") {
      void this.request(s, "tools/list", {})
        .then((res) => {
          this.toolsByServer.set(
            s.id,
            (res?.tools ?? []).map((t: any) => ({
              serverId: s.id,
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          );
          this.onListChanged?.(s.id, "tools");
        })
        .catch(() => {});
    } else if (method === "notifications/resources/list_changed") {
      void this.request(s, "resources/list", {})
        .then((res) => {
          this.resourcesByServer.set(
            s.id,
            Array.isArray(res?.resources)
              ? res.resources.map((r: any) => ({
                  serverId: s.id,
                  uri: String(r.uri ?? ""),
                  name: String(r.name ?? r.uri ?? ""),
                  description: r.description ? String(r.description) : undefined,
                  mimeType: r.mimeType ? String(r.mimeType) : undefined,
                }))
              : [],
          );
          this.onListChanged?.(s.id, "resources");
        })
        .catch(() => {});
    } else if (method === "notifications/prompts/list_changed") {
      void this.request(s, "prompts/list", {})
        .then((res) => {
          this.promptsByServer.set(
            s.id,
            Array.isArray(res?.prompts)
              ? res.prompts.map((p: any) => ({
                  serverId: s.id,
                  name: String(p.name ?? ""),
                  description: p.description ? String(p.description) : undefined,
                  arguments: Array.isArray(p.arguments) ? p.arguments : undefined,
                }))
              : [],
          );
          this.onListChanged?.(s.id, "prompts");
        })
        .catch(() => {});
    }
  }

  /** 处理 MCP Server 发来的双向 JSON-RPC 请求（roots/list, ping, sampling/createMessage, elicitation/create） */
  private async handleServerRequest(s: McpServerConfig, conn: StdioConn, msg: { id: number | string; method: string; params?: any }) {
    const reply = (payload: { result?: unknown; error?: { code: number; message: string } }) => {
      try {
        conn.proc.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...payload })}\n`);
      } catch {
        /* ignore closed stdin */
      }
    };
    try {
      if (msg.method === "roots/list") {
        reply({ result: { roots: this.roots } });
        return;
      }
      if (msg.method === "ping") {
        reply({ result: {} });
        return;
      }
      if (msg.method === "sampling/createMessage") {
        if (!this.onSampling) {
          reply({ error: { code: -32601, message: "Client sampling handler not configured" } });
          return;
        }
        const res = await this.onSampling(s.id, msg.params ?? {});
        reply({ result: res });
        return;
      }
      if (msg.method === "elicitation/create") {
        if (!this.onElicitation) {
          reply({ result: { action: "decline" } });
          return;
        }
        const res = await this.onElicitation(s.id, msg.params ?? {});
        reply({ result: res });
        return;
      }
      reply({ error: { code: -32601, message: `Method not supported by client: ${msg.method}` } });
    } catch (e) {
      reply({ error: { code: -32000, message: e instanceof Error ? e.message : String(e) } });
    }
  }

  private async request(s: McpServerConfig, method: string, params: unknown): Promise<any> {
    return s.url ? this.httpRequest(s, method, params) : this.stdioRequest(s, method, params);
  }

  private async initOne(s: McpServerConfig): Promise<void> {
    if (s.enabled === false) {
      this.toolsByServer.set(s.id, []);
      this.resourcesByServer.set(s.id, []);
      this.promptsByServer.set(s.id, []);
      this.errors.delete(s.id);
      this.latencyByServer.delete(s.id);
      return;
    }
    const t0 = Date.now();
    try {
      const result = await this.request(s, "tools/list", {});
      this.toolsByServer.set(
        s.id,
        (result?.tools ?? []).map((t: any) => ({
          serverId: s.id,
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      );
      this.latencyByServer.set(s.id, Date.now() - t0);
      this.errors.delete(s.id);

      // 严格按 MCP 2025-03-26 协议：仅当服务端 initialize 握手声明了 resources / prompts 能力时才探测，避免向纯工具服务端发无响应请求
      const caps = this.capsByServer.get(s.id) ?? {};
      const [resList, prList] = await Promise.all([
        caps.resources ? this.request(s, "resources/list", {}).catch(() => null) : Promise.resolve(null),
        caps.prompts ? this.request(s, "prompts/list", {}).catch(() => null) : Promise.resolve(null),
      ]);
      this.resourcesByServer.set(
        s.id,
        Array.isArray(resList?.resources)
          ? resList.resources.map((r: any) => ({
              serverId: s.id,
              uri: String(r.uri ?? ""),
              name: String(r.name ?? r.uri ?? ""),
              description: r.description ? String(r.description) : undefined,
              mimeType: r.mimeType ? String(r.mimeType) : undefined,
            }))
          : [],
      );
      this.promptsByServer.set(
        s.id,
        Array.isArray(prList?.prompts)
          ? prList.prompts.map((p: any) => ({
              serverId: s.id,
              name: String(p.name ?? ""),
              description: p.description ? String(p.description) : undefined,
              arguments: Array.isArray(p.arguments) ? p.arguments : undefined,
            }))
          : [],
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[mcp] server ${s.name} 初始化失败: ${msg}`);
      this.toolsByServer.set(s.id, []);
      this.resourcesByServer.set(s.id, []);
      this.promptsByServer.set(s.id, []);
      this.errors.set(s.id, msg);
    }
  }

  async init(): Promise<void> {
    await Promise.all(this.servers.map((s) => this.initOne(s)));
  }

  /** 断开并移除单个 MCP Server，不干扰其他正在运行的 MCP 进程 */
  disconnectServer(serverId: string): void {
    const conn = this.conns.get(serverId);
    if (conn) {
      try { conn.proc.kill(); } catch { /* ignore */ }
      this.conns.delete(serverId);
    }
    this.httpSessions.delete(serverId);
    this.httpSseAborts.get(serverId)?.abort();
    this.httpSseAborts.delete(serverId);
    this.toolsByServer.delete(serverId);
    this.resourcesByServer.delete(serverId);
    this.promptsByServer.delete(serverId);
    this.capsByServer.delete(serverId);
    this.errors.delete(serverId);
    this.stderrByServer.delete(serverId);
    this.latencyByServer.delete(serverId);
    this.servers = this.servers.filter((x) => x.id !== serverId);
  }

  /** 单 Server 增量热重载 / 探测：仅重启目标 MCP，绝不中断其他在线 MCP 进程 */
  async reloadServer(
    server: McpServerConfig,
  ): Promise<McpServerConfig & { tools: number; resources: number; prompts: number; latencyMs?: number; stderrTail?: string; error?: string }> {
    const conn = this.conns.get(server.id);
    if (conn) {
      try { conn.proc.kill(); } catch { /* ignore */ }
      this.conns.delete(server.id);
    }
    this.httpSessions.delete(server.id);
    this.toolsByServer.delete(server.id);
    this.resourcesByServer.delete(server.id);
    this.promptsByServer.delete(server.id);
    this.errors.delete(server.id);
    this.stderrByServer.delete(server.id);
    const idx = this.servers.findIndex((x) => x.id === server.id);
    if (idx >= 0) this.servers[idx] = server;
    else this.servers.push(server);
    await this.initOne(server);
    return {
      ...server,
      tools: this.toolsByServer.get(server.id)?.length ?? 0,
      resources: this.resourcesByServer.get(server.id)?.length ?? 0,
      prompts: this.promptsByServer.get(server.id)?.length ?? 0,
      latencyMs: this.latencyByServer.get(server.id),
      stderrTail: this.stderrByServer.get(server.id),
      error: this.errors.get(server.id),
    };
  }

  /** 换一组 server 配置：关掉旧进程后重新连接 */
  async reload(servers: McpServerConfig[]): Promise<void> {
    this.close();
    this.servers = servers;
    this.toolsByServer.clear();
    this.resourcesByServer.clear();
    this.promptsByServer.clear();
    this.errors.clear();
    this.stderrByServer.clear();
    this.latencyByServer.clear();
    await this.init();
  }

  /** 心跳延迟体检：发送 MCP ping（不支持 ping 时回落 tools/list） */
  async pingServer(serverId: string): Promise<{
    ok: boolean;
    latencyMs: number;
    tools: number;
    resources: number;
    prompts: number;
    stderrTail?: string;
    error?: string;
  }> {
    const s = this.servers.find((x) => x.id === serverId);
    if (!s) return { ok: false, latencyMs: 0, tools: 0, resources: 0, prompts: 0, error: `MCP server ${serverId} 不存在` };
    if (s.enabled === false) {
      return { ok: false, latencyMs: 0, tools: 0, resources: 0, prompts: 0, error: "当前服务已停用" };
    }
    const t0 = Date.now();
    try {
      try {
        await this.request(s, "ping", {});
      } catch {
        const list = await this.request(s, "tools/list", {});
        this.toolsByServer.set(
          s.id,
          (list?.tools ?? []).map((t: any) => ({
            serverId: s.id,
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        );
      }
      const latencyMs = Date.now() - t0;
      this.latencyByServer.set(s.id, latencyMs);
      this.errors.delete(s.id);
      return {
        ok: true,
        latencyMs,
        tools: this.toolsByServer.get(s.id)?.length ?? 0,
        resources: this.resourcesByServer.get(s.id)?.length ?? 0,
        prompts: this.promptsByServer.get(s.id)?.length ?? 0,
        stderrTail: this.stderrByServer.get(s.id),
      };
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      this.errors.set(s.id, err);
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        tools: this.toolsByServer.get(s.id)?.length ?? 0,
        resources: this.resourcesByServer.get(s.id)?.length ?? 0,
        prompts: this.promptsByServer.get(s.id)?.length ?? 0,
        stderrTail: this.stderrByServer.get(s.id),
        error: err,
      };
    }
  }

  /** 每个 server 的连接状态、工具/资源/提示词数与延迟 */
  status(): (McpServerConfig & {
    tools: number;
    resources: number;
    prompts: number;
    latencyMs?: number;
    stderrTail?: string;
    error?: string;
  })[] {
    return this.servers.map((s) => ({
      ...s,
      tools: this.toolsByServer.get(s.id)?.length ?? 0,
      resources: this.resourcesByServer.get(s.id)?.length ?? 0,
      prompts: this.promptsByServer.get(s.id)?.length ?? 0,
      latencyMs: this.latencyByServer.get(s.id),
      stderrTail: this.stderrByServer.get(s.id),
      error: this.errors.get(s.id),
    }));
  }

  listTools(): McpToolInfo[] {
    return [...this.toolsByServer.values()].flat();
  }

  listResources(serverId?: string): McpResourceInfo[] {
    if (serverId) return [...(this.resourcesByServer.get(serverId) ?? [])];
    return [...this.resourcesByServer.values()].flat();
  }

  async readResource(serverId: string, uri: string): Promise<string> {
    const s = this.servers.find((x) => x.id === serverId);
    if (!s) throw new Error(`MCP server ${serverId} 不存在`);
    const res = await this.request(s, "resources/read", { uri });
    const contents = Array.isArray(res?.contents) ? res.contents : [];
    if (!contents.length) return JSON.stringify(res ?? null, null, 2);
    return contents
      .map((c: any) => (c.text !== undefined ? String(c.text) : `[Binary ${c.mimeType || "octet-stream"}]`))
      .join("\n\n");
  }

  listPrompts(serverId?: string): McpPromptInfo[] {
    if (serverId) return [...(this.promptsByServer.get(serverId) ?? [])];
    return [...this.promptsByServer.values()].flat();
  }

  async getPrompt(serverId: string, name: string, args: Record<string, string> = {}): Promise<string> {
    const s = this.servers.find((x) => x.id === serverId);
    if (!s) throw new Error(`MCP server ${serverId} 不存在`);
    const res = await this.request(s, "prompts/get", { name, arguments: args });
    const msgs = Array.isArray(res?.messages) ? res.messages : [];
    if (!msgs.length) return JSON.stringify(res ?? null, null, 2);
    return msgs
      .map((m: any) => {
        const body = typeof m.content === "string" ? m.content : m.content?.text ?? JSON.stringify(m.content);
        return `[${m.role || "user"}]\n${body}`;
      })
      .join("\n\n");
  }

  diagnostics(serverId?: string): {
    stderrByServer: Record<string, string>;
    recentCalls: McpCallTelemetry[];
  } {
    const stderrMap: Record<string, string> = {};
    if (serverId) {
      const tail = this.stderrByServer.get(serverId);
      if (tail) stderrMap[serverId] = tail;
    } else {
      for (const [k, v] of this.stderrByServer) stderrMap[k] = v;
    }
    return {
      stderrByServer: stderrMap,
      recentCalls: serverId
        ? this.recentCalls.filter((c) => c.serverId === serverId)
        : [...this.recentCalls],
    };
  }

  private recordCall(entry: McpCallTelemetry) {
    this.recentCalls.unshift(entry);
    if (this.recentCalls.length > 60) this.recentCalls.length = 60;
  }

  async callTool(serverId: string, toolName: string, args: Record<string, unknown>): Promise<string> {
    const s = this.servers.find((x) => x.id === serverId);
    if (!s) throw new Error(`MCP server ${serverId} 不存在`);
    const params = { name: toolName, arguments: args };
    const t0 = Date.now();
    try {
      const raw = await this.request(s, "tools/call", params);
      const out = resultText(raw);
      this.recordCall({
        id: `mc_${Date.now().toString(36)}_${this.seq}`,
        serverId,
        tool: toolName,
        ok: !out.startsWith("❌"),
        durationMs: Date.now() - t0,
        at: Date.now(),
      });
      return out;
    } catch (firstErr) {
      // stdio 子进程偶发退出时自动重连重试一次，避免单次瞬断导致长期不可用
      if (!s.url && !this.conns.has(s.id)) {
        try {
          const retryRaw = await this.stdioRequest(s, "tools/call", params);
          const retryOut = resultText(retryRaw);
          this.recordCall({
            id: `mc_${Date.now().toString(36)}_${this.seq}`,
            serverId,
            tool: toolName,
            ok: !retryOut.startsWith("❌"),
            durationMs: Date.now() - t0,
            at: Date.now(),
          });
          return retryOut;
        } catch (retryErr) {
          firstErr = retryErr;
        }
      }
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      this.recordCall({
        id: `mc_${Date.now().toString(36)}_${this.seq}`,
        serverId,
        tool: toolName,
        ok: false,
        durationMs: Date.now() - t0,
        at: Date.now(),
        error: msg.slice(0, 240),
      });
      throw firstErr;
    }
  }

  // ---- stdio ----
  private connect(s: McpServerConfig): StdioConn {
    const existing = this.conns.get(s.id);
    if (existing) return existing;
    if (!s.command) throw new Error(`${s.name} 没有配置启动命令`);
    const rawArgs = s.args ?? [];
    const filledArgMap = rawArgs.length
      ? this.fillSecrets(Object.fromEntries(rawArgs.map((a, i) => [String(i), a])))
      : {};
    const resolvedArgs = rawArgs.map((a, i) => {
      const v = filledArgMap[String(i)] ?? a;
      if (v === "~") return homedir();
      if (v.startsWith("~/")) return join(homedir(), v.slice(2));
      return v;
    });
    const proc = spawn(s.command, resolvedArgs, { stdio: ["pipe", "pipe", "pipe"], env: mcpEnv(s.env ? this.fillSecrets(s.env) : undefined) });
    const conn: StdioConn = { proc, pending: new Map(), stderr: "", ready: Promise.resolve() };
    this.conns.set(s.id, conn);
    const failAll = (err: Error) => {
      for (const p of conn.pending.values()) { clearTimeout(p.timer); p.reject(err); }
      conn.pending.clear();
      if (this.conns.get(s.id) === conn) this.conns.delete(s.id);
    };
    let buf = "";
    proc.stdout!.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; }
        // 1) Server -> Client 双向请求（roots/list, sampling/createMessage, elicitation/create, ping）
        if (typeof msg.method === "string" && msg.id !== undefined) {
          void this.handleServerRequest(s, conn, msg);
          continue;
        }
        // 2) Server -> Client 通知（notifications/tools/list_changed 等）
        if (typeof msg.method === "string" && msg.id === undefined) {
          this.handleServerNotification(s, msg.method);
          continue;
        }
        // 3) 正常 Client -> Server 响应
        const p = typeof msg.id === "number" ? conn.pending.get(msg.id) : undefined;
        if (!p) continue;
        conn.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    });
    proc.stderr!.on("data", (chunk: Buffer) => {
      conn.stderr = (conn.stderr + chunk.toString()).slice(-3000);
      this.stderrByServer.set(s.id, conn.stderr);
    });
    proc.on("error", (e: NodeJS.ErrnoException) => failAll(new Error(e.code === "ENOENT" ? `找不到命令「${s.command}」` : e.message)));
    proc.on("exit", (code, signal) => {
      const tail = conn.stderr.trim().split("\n").slice(-3).join(" ").slice(0, 300);
      failAll(new Error(`进程已退出（${signal ?? `code ${code}`}）${tail ? `：${tail}` : ""}`));
    });
    conn.ready = this.rawStdio(conn, "initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: this.clientCapabilities(),
      clientInfo: CLIENT_INFO,
    }).then((initRes) => {
      if (initRes?.capabilities && typeof initRes.capabilities === "object") {
        this.capsByServer.set(s.id, initRes.capabilities);
      }
      proc.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    });
    conn.ready.catch(() => {});
    return conn;
  }

  private rawStdio(conn: StdioConn, method: string, params: unknown): Promise<any> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { conn.pending.delete(id); reject(new Error(`${method} 超时`)); }, REQUEST_TIMEOUT_MS);
      conn.pending.set(id, { resolve, reject, timer });
      conn.proc.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  private async stdioRequest(s: McpServerConfig, method: string, params: unknown): Promise<any> {
    const conn = this.connect(s);
    await conn.ready;
    return this.rawStdio(conn, method, params);
  }

  // ---- Streamable HTTP ----
  private async httpPost(s: McpServerConfig, body: unknown, session: string | null): Promise<{ res: Response; data: any }> {
    const url = s.url!;
    let allowPrivate = false;
    try {
      allowPrivate = await isPrivateHost(new URL(url).hostname);
    } catch { /* 无效 URL 交给 safeFetch */ }
    const filledHeaders = s.headers ? this.fillSecrets(s.headers) : {};
    const hasAuthHeader = Object.keys(filledHeaders).some((k) => k.toLowerCase() === "authorization");
    let oauthHeader: Record<string, string> = {};
    if (!hasAuthHeader && this.authTokenProvider) {
      const token = await this.authTokenProvider(s.id).catch(() => undefined);
      if (token) oauthHeader = { Authorization: `Bearer ${token}` };
    }
    const res = await safeFetch(url, {
      method: "POST",
      allowPrivate,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL_VERSION,
        ...(session ? { "Mcp-Session-Id": session } : {}),
        ...oauthHeader,
        ...filledHeaders,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 401) {
      const wwwAuth = res.headers.get("www-authenticate") || "";
      throw new Error(
        wwwAuth
          ? `HTTP 401 未授权（该远程 MCP 支持 OAuth 2.1，请点击「OAuth 登录」完成授权）`
          : `HTTP 401 未授权（请检查 API Key 或点击「OAuth 登录」）`,
      );
    }
    if (!res.ok && res.status !== 202) throw new Error(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`);
    const text = await res.text();
    if (!text.trim()) return { res, data: null };
    if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      const events = text.split(/\r?\n\r?\n/).map((ev) => ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n")).filter(Boolean);
      const msgs = events.map((e) => { try { return JSON.parse(e); } catch { return null; } }).filter(Boolean);
      for (const m of msgs) {
        if (typeof m?.method === "string" && m.id === undefined) {
          this.handleServerNotification(s, m.method);
        }
      }
      return { res, data: msgs.find((m: any) => m.id === (body as any).id) ?? msgs.at(-1) ?? null };
    }
    return { res, data: JSON.parse(text) };
  }

  private httpSession(s: McpServerConfig): Promise<string | null> {
    let p = this.httpSessions.get(s.id);
    if (!p) {
      p = (async () => {
        const { res, data } = await this.httpPost(
          s,
          {
            jsonrpc: "2.0",
            id: ++this.seq,
            method: "initialize",
            params: { protocolVersion: PROTOCOL_VERSION, capabilities: this.clientCapabilities(), clientInfo: CLIENT_INFO },
          },
          null,
        );
        if (data?.error) throw new Error(data.error.message ?? "initialize 失败");
        const initCaps = data?.result?.capabilities ?? data?.capabilities;
        if (initCaps && typeof initCaps === "object") {
          this.capsByServer.set(s.id, initCaps);
        }
        const session = res.headers.get("mcp-session-id");
        await this.httpPost(s, { jsonrpc: "2.0", method: "notifications/initialized" }, session).catch(() => {});
        // 若服务端支持 listChanged，静默尝试建立 Streamable HTTP GET SSE 长连订阅实时推送
        if (initCaps?.tools?.listChanged || initCaps?.resources?.listChanged || initCaps?.prompts?.listChanged) {
          void this.startHttpSseListener(s, session);
        }
        return session;
      })();
      p.catch(() => this.httpSessions.delete(s.id));
      this.httpSessions.set(s.id, p);
    }
    return p;
  }

  /** Streamable HTTP 2025 后台 GET SSE 长连接（服务端不支持 405 时静默退出，零报错副作用） */
  private async startHttpSseListener(s: McpServerConfig, session: string | null): Promise<void> {
    if (!s.url) return;
    this.httpSseAborts.get(s.id)?.abort();
    const ac = new AbortController();
    this.httpSseAborts.set(s.id, ac);
    try {
      let allowPrivate = false;
      try { allowPrivate = await isPrivateHost(new URL(s.url).hostname); } catch { /* ignore */ }
      const filledHeaders = s.headers ? this.fillSecrets(s.headers) : {};
      const hasAuthHeader = Object.keys(filledHeaders).some((k) => k.toLowerCase() === "authorization");
      let oauthHeader: Record<string, string> = {};
      if (!hasAuthHeader && this.authTokenProvider) {
        const token = await this.authTokenProvider(s.id).catch(() => undefined);
        if (token) oauthHeader = { Authorization: `Bearer ${token}` };
      }
      const res = await safeFetch(s.url, {
        method: "GET",
        allowPrivate,
        headers: {
          Accept: "text/event-stream",
          "MCP-Protocol-Version": PROTOCOL_VERSION,
          ...(session ? { "Mcp-Session-Id": session } : {}),
          ...oauthHeader,
          ...filledHeaders,
        },
        signal: ac.signal,
      });
      if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/event-stream") || !res.body) {
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (!ac.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let splitIdx: number;
        while ((splitIdx = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, splitIdx);
          buf = buf.slice(splitIdx + 2);
          const dataLines = chunk.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
          if (!dataLines) continue;
          try {
            const msg = JSON.parse(dataLines);
            if (typeof msg?.method === "string" && msg.id === undefined) {
              this.handleServerNotification(s, msg.method);
            }
          } catch {
            /* ignore non-json SSE ping */
          }
        }
      }
    } catch {
      /* 服务端不支持 GET SSE 或连接正常关闭时静默忽略 */
    } finally {
      if (this.httpSseAborts.get(s.id) === ac) this.httpSseAborts.delete(s.id);
    }
  }

  private async httpRequest(s: McpServerConfig, method: string, params: unknown): Promise<any> {
    const session = await this.httpSession(s);
    const { data } = await this.httpPost(s, { jsonrpc: "2.0", id: ++this.seq, method, params }, session);
    if (data?.error) throw new Error(data.error.message ?? JSON.stringify(data.error));
    return data?.result ?? data;
  }

  close() {
    for (const c of this.conns.values()) c.proc.kill();
    for (const ac of this.httpSseAborts.values()) ac.abort();
    this.conns.clear();
    this.httpSessions.clear();
    this.httpSseAborts.clear();
  }
}
