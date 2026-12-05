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
  askBot?: (botId: string, prompt: string) => Promise<string>;
}

export interface McpServerConfig {
  enabled: boolean;
  port: number;
  token: string;
}

const MCP_TOOLS = [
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
    name: "harness_ask_bot",
    description: "直接向指定 Harness 智能体发送一条协作指令并等待结果返回",
    inputSchema: {
      type: "object",
      properties: {
        botId: { type: "string", description: "智能体 ID（可先调用 harness_list_bots 获取）" },
        prompt: { type: "string", description: "任务指令" },
      },
      required: ["botId", "prompt"],
    },
  },
];

export class HarnessLocalMcpServer {
  private deps: McpBridgeDeps;
  private cfgFile: string;
  private server: Server | null = null;
  private activePort = 0;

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
  } {
    const cfg = this.getConfig();
    const port = this.activePort || cfg.port;
    const endpoint = `http://127.0.0.1:${port}/mcp`;
    const clientSnippet = JSON.stringify(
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
    return {
      running: !!this.server,
      enabled: cfg.enabled,
      port,
      endpoint,
      token: cfg.token,
      clientSnippet,
    };
  }

  async setEnabled(enabled: boolean, port?: number): Promise<ReturnType<HarnessLocalMcpServer["status"]>> {
    const cur = this.getConfig();
    const next: McpServerConfig = { ...cur, enabled, port: port ?? cur.port };
    writeJsonAtomic(this.cfgFile, next);
    if (enabled) await this.start(next.port);
    else await this.stop();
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
      res.end(JSON.stringify({ ok: true, service: "harness-local-mcp" }));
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
        reply({
          protocolVersion: "2024-11-05",
          serverInfo: { name: "harness-bot-mcp", version: "1.0.0" },
          capabilities: { tools: {} },
        });
        return;
      }
      if (rpc.method === "tools/list") {
        reply({ tools: MCP_TOOLS });
        return;
      }
      if (rpc.method === "tools/call") {
        const toolName = String(rpc.params?.name ?? "");
        const args = (rpc.params?.arguments ?? {}) as Record<string, any>;
        let payload: unknown;
        if (toolName === "harness_list_bots") {
          payload = this.deps.listBots();
        } else if (toolName === "harness_list_issues") {
          payload = this.deps.listIssues();
        } else if (toolName === "harness_create_issue") {
          if (!args.title) return fail(-32602, "title is required");
          payload = this.deps.createIssue({
            title: String(args.title),
            description: args.description ? String(args.description) : undefined,
            priority: args.priority ? String(args.priority) : undefined,
            assigneeBotId: args.assigneeBotId ? String(args.assigneeBotId) : undefined,
            autoStart: !!args.autoStart,
          });
        } else if (toolName === "harness_ask_bot") {
          if (!this.deps.askBot) return fail(-32601, "askBot handler not configured");
          const answer = await this.deps.askBot(String(args.botId || ""), String(args.prompt || ""));
          payload = { answer };
        } else {
          return fail(-32601, `Unknown tool: ${toolName}`);
        }
        reply({
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        });
        return;
      }
      fail(-32601, `Method not found: ${rpc.method}`);
    } catch (e) {
      fail(-32000, e instanceof Error ? e.message : String(e));
    }
  }
}
