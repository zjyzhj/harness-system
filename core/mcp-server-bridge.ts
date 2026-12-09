/**
 * Wave 4：反向开放协议 —— Harness Bot 本地 MCP Server（JSON-RPC 2.0 over 127.0.0.1 HTTP）
 * - 让 Cursor / Claude Code / Antigravity / Raycast 直接将任务委派给你的 Harness Bot 编队与看板
 * - 仅绑定 127.0.0.1 回环地址，强制 Bearer Token 鉴权，杜绝局域网未授权访问
 */
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export interface McpBridgeDeps {
  homeDir: string;
  listBots: () => Array<{ id: string; name: string; role: string; isMaster?: boolean }>;
  listIssues: () => Array<{ id: string; title: string; status: string; priority: string; assigneeBotId?: string }>;
  createIssue: (input: { title: string; description?: string; priority?: string; assigneeBotId?: string; autoStart?: boolean }) => { id: string; title: string; status: string };
  updateIssue?: (id: string, patch: { status?: string; priority?: string; assigneeBotId?: string; title?: string; description?: string }) => { id: string; title: string; status: string; priority: string } | null;
  askBot?: (botId: string, prompt: string) => Promise<string>;
  searchMemory?: (query: string, botId?: string) => Array<{ botId: string; kind: string; content: string }>;
  listPipelines?: () => Array<{ id: string; name: string; enabled: boolean; triggerKind: string; runCount: number; lastStatus?: string }>;
  triggerPipeline?: (pipelineId: string, payload?: string) => Promise<{ ok: boolean; runId?: string; status?: string; error?: string }>;
  onCallLogged?: () => void;
}

export interface McpServerConfig {
  enabled: boolean;
  port: number;
  token: string;
}

export interface LocalMcpCallRecord {
  id: string;
  at: number;
  tool: string;
  ok: boolean;
  durationMs: number;
  summary: string;
  error?: string;
}

export const LOCAL_MCP_TOOLS = [
  {
    name: "harness_list_bots",
    description: "列出当前 Harness Bot 编队中的所有智能体成员与角色",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "harness_list_issues",
    description: "查看 Harness 任务看板（Agent Board）中的所有任务单与当前状态",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "harness_create_issue",
    description: "在 Harness 任务看板新建任务单，可选指派智能体并自动派工",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "任务标题" },
        description: { type: "string", description: "详细需求说明" },
        priority: { type: "string", enum: ["urgent", "high", "medium", "low"] },
        assigneeBotId: { type: "string", description: "指派的智能体 ID" },
        autoStart: { type: "boolean", description: "是否创建后立即自动派工" },
      },
      required: ["title"],
    },
  },
  {
    name: "harness_update_issue",
    description: "更新 Harness 任务看板指定任务单的状态、优先级或负责人",
    inputSchema: {
      type: "object",
      properties: {
        issueId: { type: "string", description: "任务单 ID" },
        status: { type: "string", enum: ["backlog", "todo", "in_progress", "in_review", "done", "cancelled"] },
        priority: { type: "string", enum: ["urgent", "high", "medium", "low"] },
        assigneeBotId: { type: "string", description: "指派的智能体 ID" },
      },
      required: ["issueId"],
    },
  },
  {
    name: "harness_ask_bot",
    description: "直接向指定 Harness 智能体发送一条协作指令并等待结果返回",
    inputSchema: {
      type: "object",
      properties: {
        botId: { type: "string", description: "智能体 ID 或名称（可先调用 harness_list_bots 获取）" },
        prompt: { type: "string", description: "任务指令" },
      },
      required: ["botId", "prompt"],
    },
  },
  {
    name: "harness_search_memory",
    description: "检索 Harness 智能体的长期记忆（规范、事实、项目偏好），可选按 botId 限定",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "检索关键词" },
        botId: { type: "string", description: "可选：限定智能体 ID" },
      },
      required: ["query"],
    },
  },
  {
    name: "harness_list_pipelines",
    description: "列出已配置的自动化事件流水线及其触发方式与最近运行状态",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "harness_trigger_pipeline",
    description: "触发一条 Harness 多智能体自动化流水线并返回执行结果",
    inputSchema: {
      type: "object",
      properties: {
        pipelineId: { type: "string", description: "流水线 ID（可先调用 harness_list_pipelines 获取）" },
        payload: { type: "string", description: "可选：传给流水线 {{payload}} 变量的文本" },
      },
      required: ["pipelineId"],
    },
  },
];

export class HarnessLocalMcpServer {
  private deps: McpBridgeDeps;
  private cfgFile: string;
  private server: Server | null = null;
  private activePort = 0;
  private recentCalls: LocalMcpCallRecord[] = [];

  constructor(deps: McpBridgeDeps) {
    this.deps = deps;
    this.cfgFile = join(deps.homeDir, "local-mcp-server.json");
  }

  getConfig(): McpServerConfig {
    const saved = readJsonSafe<Partial<McpServerConfig>>(this.cfgFile, {});
    const cfg: McpServerConfig = {
      enabled: !!saved.enabled,
      port: Number(saved.port) || 19742,
      token: saved.token && saved.token.length >= 16 ? saved.token : `hmcp_${randomBytes(18).toString("hex")}`,
    };
    if (!saved.token) writeJsonAtomic(this.cfgFile, cfg);
    return cfg;
  }

  status(): {
    running: boolean;
    enabled: boolean;
    port: number;
    endpoint: string;
    token: string;
    clientSnippet: string;
    clientSnippets: {
      cursor: string;
      claudeCode: string;
      antigravity: string;
      curl: string;
    };
    tools: Array<{ name: string; description: string }>;
    recentCalls: LocalMcpCallRecord[];
  } {
    const cfg = this.getConfig();
    const port = this.activePort || cfg.port;
    const endpoint = `http://127.0.0.1:${port}/mcp`;
    const cursor = JSON.stringify(
      {
        mcpServers: {
          "harness-bot": {
            url: endpoint,
            headers: { Authorization: `Bearer ${cfg.token}` },
          },
        },
      },
      null,
      2,
    );
    const claudeCode = `claude mcp add --transport http harness-bot ${endpoint} --header "Authorization: Bearer ${cfg.token}"`;
    const antigravity = JSON.stringify(
      {
        mcpServers: {
          "harness-bot": {
            serverUrl: endpoint,
            headers: { Authorization: `Bearer ${cfg.token}` },
          },
        },
      },
      null,
      2,
    );
    const curl = `curl -sS -X POST ${endpoint} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${cfg.token}" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;
    return {
      running: !!this.server,
      enabled: cfg.enabled,
      port,
      endpoint,
      token: cfg.token,
      clientSnippet: cursor,
      clientSnippets: { cursor, claudeCode, antigravity, curl },
      tools: LOCAL_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
      recentCalls: [...this.recentCalls],
    };
  }

  async setEnabled(enabled: boolean, port?: number): Promise<ReturnType<HarnessLocalMcpServer["status"]>> {
    const cur = this.getConfig();
    const targetPort = port && Number.isFinite(port) && port >= 1024 && port <= 65535 ? Math.round(port) : cur.port;
    const next: McpServerConfig = { ...cur, enabled, port: targetPort };
    writeJsonAtomic(this.cfgFile, next);
    if (enabled) {
      if (this.server && this.activePort !== targetPort) {
        await this.stop();
      }
      await this.start(next.port);
    } else {
      await this.stop();
    }
    return this.status();
  }

  rotateToken(): ReturnType<HarnessLocalMcpServer["status"]> {
    const cur = this.getConfig();
    const next: McpServerConfig = { ...cur, token: `hmcp_${randomBytes(18).toString("hex")}` };
    writeJsonAtomic(this.cfgFile, next);
    return this.status();
  }

  async start(port?: number): Promise<{ ok: boolean; port: number; error?: string }> {
    if (this.server) return { ok: true, port: this.activePort };
    const cfg = this.getConfig();
    const listenPort = port ?? cfg.port;

    return new Promise((resolveStart) => {
      const srv = createServer((req, res) => void this.handleHttp(req, res));
      srv.on("error", (err) => {
        resolveStart({ ok: false, port: listenPort, error: err.message });
      });
      srv.listen(listenPort, "127.0.0.1", () => {
        const addr = srv.address();
        this.server = srv;
        this.activePort = typeof addr === "object" && addr ? addr.port : listenPort;
        resolveStart({ ok: true, port: this.activePort });
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    this.activePort = 0;
    await new Promise<void>((done) => srv.close(() => done()));
  }

  private recordCall(rec: LocalMcpCallRecord) {
    this.recentCalls = [rec, ...this.recentCalls].slice(0, 25);
    this.deps.onCallLogged?.();
  }

  private verifyAuth(req: IncomingMessage): boolean {
    const cfg = this.getConfig();
    const header = String(req.headers.authorization ?? "");
    if (!header.startsWith("Bearer ")) return false;
    const provided = Buffer.from(header.slice(7).trim(), "utf8");
    const expected = Buffer.from(cfg.token, "utf8");
    if (provided.length !== expected.length) return false;
    return timingSafeEqual(provided, expected);
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (req.url === "/health" && req.method === "GET") {
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, service: "harness-local-mcp", tools: LOCAL_MCP_TOOLS.length }));
      return;
    }
    if (req.url !== "/mcp" || req.method !== "POST") {
      res.writeHead(404);
      res.end(JSON.stringify({ error: "Not Found" }));
      return;
    }
    if (!this.verifyAuth(req)) {
      res.writeHead(401);
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    let rpc: { jsonrpc?: string; id?: unknown; method?: string; params?: any };
    try {
      rpc = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      res.writeHead(400);
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
      return;
    }

    const isNotification =
      !Object.prototype.hasOwnProperty.call(rpc, "id") ||
      rpc.id === undefined ||
      String(rpc.method || "").startsWith("notifications/");

    if (isNotification && (rpc.method === "notifications/initialized" || String(rpc.method || "").startsWith("notifications/"))) {
      res.writeHead(202);
      res.end();
      return;
    }

    const reply = (result: unknown) => {
      res.writeHead(200);
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id ?? null, result }));
    };
    const fail = (code: number, message: string) => {
      res.writeHead(200);
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id ?? null, error: { code, message } }));
    };

    try {
      if (rpc.method === "initialize") {
        const clientProto = String(rpc.params?.protocolVersion ?? "");
        const negotiated = clientProto === "2024-11-05" || clientProto === "2025-03-26" ? clientProto : "2025-03-26";
        reply({
          protocolVersion: negotiated,
          serverInfo: { name: "harness-bot-mcp", version: "2.0.0" },
          capabilities: { tools: {} },
        });
        return;
      }
      if (rpc.method === "ping") {
        reply({});
        return;
      }
      if (rpc.method === "tools/list") {
        reply({ tools: LOCAL_MCP_TOOLS });
        return;
      }
      if (rpc.method === "tools/call") {
        const toolName = String(rpc.params?.name ?? "");
        const args = (rpc.params?.arguments ?? {}) as Record<string, any>;
        const t0 = Date.now();
        try {
          let payload: unknown;
          let summary = toolName;
          if (toolName === "harness_list_bots") {
            const list = this.deps.listBots();
            payload = list;
            summary = `返回 ${list.length} 个智能体`;
          } else if (toolName === "harness_list_issues") {
            const list = this.deps.listIssues();
            payload = list;
            summary = `返回 ${list.length} 条任务单`;
          } else if (toolName === "harness_create_issue") {
            if (!args.title) throw new Error("title is required");
            payload = this.deps.createIssue({
              title: String(args.title),
              description: args.description ? String(args.description) : undefined,
              priority: args.priority ? String(args.priority) : undefined,
              assigneeBotId: args.assigneeBotId ? String(args.assigneeBotId) : undefined,
              autoStart: !!args.autoStart,
            });
            summary = `新建任务「${String(args.title).slice(0, 36)}」`;
          } else if (toolName === "harness_update_issue") {
            if (!this.deps.updateIssue) throw new Error("updateIssue handler not configured");
            if (!args.issueId) throw new Error("issueId is required");
            const updated = this.deps.updateIssue(String(args.issueId), {
              status: args.status ? String(args.status) : undefined,
              priority: args.priority ? String(args.priority) : undefined,
              assigneeBotId: args.assigneeBotId ? String(args.assigneeBotId) : undefined,
            });
            if (!updated) throw new Error(`找不到任务单：${args.issueId}`);
            payload = updated;
            summary = `更新任务 ${updated.id} → ${updated.status}`;
          } else if (toolName === "harness_ask_bot") {
            if (!this.deps.askBot) throw new Error("askBot handler not configured");
            const answer = await this.deps.askBot(String(args.botId || ""), String(args.prompt || ""));
            payload = { answer };
            summary = `向 ${String(args.botId || "主控")} 派工完成`;
          } else if (toolName === "harness_search_memory") {
            if (!this.deps.searchMemory) throw new Error("searchMemory handler not configured");
            const hits = this.deps.searchMemory(String(args.query || ""), args.botId ? String(args.botId) : undefined);
            payload = { query: String(args.query || ""), hits };
            summary = `检索记忆「${String(args.query || "").slice(0, 24)}」命中 ${hits.length} 条`;
          } else if (toolName === "harness_list_pipelines") {
            const list = this.deps.listPipelines ? this.deps.listPipelines() : [];
            payload = list;
            summary = `返回 ${list.length} 条自动化流水线`;
          } else if (toolName === "harness_trigger_pipeline") {
            if (!this.deps.triggerPipeline) throw new Error("triggerPipeline handler not configured");
            if (!args.pipelineId) throw new Error("pipelineId is required");
            payload = await this.deps.triggerPipeline(
              String(args.pipelineId),
              args.payload ? String(args.payload) : undefined,
            );
            summary = `触发流水线 ${String(args.pipelineId)}`;
          } else {
            return fail(-32601, `Unknown tool: ${toolName}`);
          }
          this.recordCall({
            id: `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            at: Date.now(),
            tool: toolName,
            ok: true,
            durationMs: Date.now() - t0,
            summary,
          });
          reply({
            content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          });
        } catch (callErr) {
          const msg = callErr instanceof Error ? callErr.message : String(callErr);
          this.recordCall({
            id: `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            at: Date.now(),
            tool: toolName,
            ok: false,
            durationMs: Date.now() - t0,
            summary: `调用 ${toolName} 失败`,
            error: msg.slice(0, 180),
          });
          fail(-32000, msg);
        }
        return;
      }
      fail(-32601, `Method not found: ${rpc.method}`);
    } catch (e) {
      fail(-32000, e instanceof Error ? e.message : String(e));
    }
  }
}
