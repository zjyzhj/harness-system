import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  detectDshCordisShimCandidate,
  detectMcpRuntimes,
  discoverLocalEcosystem,
  parseCodexTomlMcps,
  parseExternalPluginFiles,
  preflightMcpServer,
  sanitizeExternalMcpForImport,
  writeHarnessMcpToExternalClient,
} from "../core/external-ecosystem-importer";
import { McpClient } from "../core/mcp-client";
import {
  McpOAuthManager,
  discoverMcpOAuthMetadata,
  generatePkcePair,
} from "../core/mcp-oauth";
import {
  STARTER_ECOSYSTEM_BUNDLES,
  buildEcosystemProfile,
  buildMcpWrapperPluginFiles,
  checkEcosystemUpdates,
  parseEcosystemProfile,
} from "../core/ecosystem-pulse";
import {
  ChannelBridgeManager,
  splitChannelChunks,
  verifyChannelCredentials,
} from "../core/channel-bridge";
import { Scheduler } from "../core/scheduler";
import { PluginKernel } from "../core/plugin-kernel";
import { ToolRegistry } from "../core/tool-registry";

const tmpRoot = mkdtempSync(join(tmpdir(), "harness-g23-test-"));
afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("G23 Proactive Ecosystem Adaptation (External Import, DSH Shim, MCP 2025 & OAuth 2.1)", () => {
  test("1. Discovers Cursor, Claude Code, Codex TOML & Antigravity configs and sanitizes secrets to {{secret:...}}", () => {
    const fakeHome = join(tmpRoot, "fake-home");
    mkdirSync(join(fakeHome, ".cursor", "rules"), { recursive: true });
    mkdirSync(join(fakeHome, ".codex"), { recursive: true });
    mkdirSync(join(fakeHome, ".gemini", "antigravity"), { recursive: true });

    writeFileSync(
      join(fakeHome, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          github: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github"],
            env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_supersecret123", NODE_ENV: "production" },
          },
          "harness-bot": { url: "http://127.0.0.1:8788/mcp" }, // 应自动跳过自身防循环
        },
      }),
    );
    writeFileSync(join(fakeHome, ".cursor", "rules", "ts-style.mdc"), "---\ndescription: Strict TS rules\n---\nAlways use strict types.");

    writeFileSync(
      join(fakeHome, ".claude.json"),
      JSON.stringify({
        mcpServers: {
          linear: {
            url: "https://mcp.linear.app/mcp",
            headers: { Authorization: "Bearer lin_secret_999" },
          },
        },
      }),
    );

    writeFileSync(
      join(fakeHome, ".codex", "config.toml"),
      `[mcp_servers.postgres]\ncommand = "npx"\nargs = ["-y", "@modelcontextprotocol/server-postgres"]\n[mcp_servers.postgres.env]\nDATABASE_URL = "postgres://user:pass@localhost/db"\nPG_API_KEY = "pg_secret_key"\n`,
    );

    // 预览模式应脱敏剥离 _rawEnv / _rawHeaders
    const preview = discoverLocalEcosystem({ userHome: fakeHome, stripRawSecrets: true });
    expect(preview.mcps.length).toBe(3);
    expect(preview.mcps.some((m) => m.name === "harness-bot")).toBe(false);
    expect(preview.skills.length).toBe(1);
    const ghPreview = preview.mcps.find((m) => m.name === "github")!;
    expect(ghPreview.secretKeys).toContain("GITHUB_PERSONAL_ACCESS_TOKEN");
    expect(ghPreview._rawEnv).toBeUndefined();

    // 完整导入模式自动把敏感项路由至 secretsToSave 与 {{secret:...}}
    const full = discoverLocalEcosystem({ userHome: fakeHome, stripRawSecrets: false });
    const ghFull = full.mcps.find((m) => m.name === "github")!;
    const mat = sanitizeExternalMcpForImport(ghFull);
    expect(mat.secretsToSave.length).toBe(1);
    expect(mat.secretsToSave[0]!.value).toBe("ghp_supersecret123");
    expect(mat.config.env?.GITHUB_PERSONAL_ACCESS_TOKEN).toMatch(/^\{\{secret:.+\}\}$/);
    expect(mat.config.env?.NODE_ENV).toBe("production");

    const codexParsed = parseCodexTomlMcps(readFileSync(join(fakeHome, ".codex", "config.toml"), "utf8"));
    expect(codexParsed.postgres.command).toBe("npx");
    expect(codexParsed.postgres.env.PG_API_KEY).toBe("pg_secret_key");
  });

  test("2. Runtime preflight detects available tools and reports actionable install hints for missing binaries", () => {
    const rts = detectMcpRuntimes();
    expect(rts.length).toBeGreaterThanOrEqual(5);
    const missing = preflightMcpServer({ command: "definitely-not-installed-mcp-bin-xyz" }, rts);
    expect(missing.ok).toBe(false);
    expect(missing.missingBin).toBe("definitely-not-installed-mcp-bin-xyz");

    const badUrl = preflightMcpServer({ url: "ftp://example.com" }, rts);
    expect(badUrl.ok).toBe(false);
    const okUrl = preflightMcpServer({ url: "https://mcp.example.com/mcp" }, rts);
    expect(okUrl.ok).toBe(true);
  });

  test("3. Parses Claude Code Plugin + Cursor Rules + AGENTS.md + DSH/Cordis shim candidates", () => {
    const parsed = parseExternalPluginFiles(
      {
        ".claude-plugin/plugin.json": JSON.stringify({
          name: "acme-dev-suite",
          version: "1.2.0",
          description: "Claude Code multi-capability plugin",
        }),
        ".mcp.json": JSON.stringify({
          mcpServers: {
            acme: { command: "npx", args: ["-y", "acme-mcp"] },
          },
        }),
        "skills/review/SKILL.md": "---\nname: review\ndescription: Code review workflow\n---\nCheck diffs carefully.",
        "AGENTS.md": "Always write tests before refactoring.",
      },
      "acme-dev-suite",
    );
    expect(parsed.kind).toBe("claude_code_plugin");
    expect(parsed.mcps.length).toBe(1);
    expect(parsed.skills.length).toBe(2);

    const shimCandidate = detectDshCordisShimCandidate({
      "src/index.ts": `import { Schema } from "@deepseek-ai/cordis";\nexport const Config = Schema.object({ prefix: Schema.string().default("DSH") });\nexport function apply(ctx, config) { ctx.tool("echo_dsh", "Echo", async (args) => args.msg); }`,
    });
    expect(shimCandidate).toBeDefined();
    expect(shimCandidate!.code).toContain("globalThis.__harnessCordisShim");
  });

  test("4. DSH / Cordis Worker Runtime Shim executes a Cordis-style plugin with zero AI transpilation", async () => {
    const pluginHome = join(tmpRoot, "dsh-shim-home");
    const kernel = new PluginKernel({ homeDir: pluginHome, toolRegistry: new ToolRegistry() });
    const dshDir = join(kernel.pluginsDir, "dsh-zero-rewrite");
    mkdirSync(dshDir, { recursive: true });

    const rawDshCode = `
import { Schema } from "@deepseek-ai/cordis";
export const name = "dsh-zero-rewrite";
export const Config = Schema.object({ tag: Schema.string().default("SHIM") });
export function apply(ctx, config) {
  ctx.tool({
    name: "greet_cordis",
    description: "Cordis style tool running inside Harness Worker",
    parameters: { type: "object", properties: { who: { type: "string" } } },
    async execute(args) {
      return "HELLO_CORDIS:" + (args.who || "world");
    }
  });
  ctx.command("pingdsh [msg]", "Cordis chain command").alias("pd").action(({ session }, msg) => {
    return "CMD_OK:" + (msg || session.content || "none");
  });
}
`;
    const candidate = detectDshCordisShimCandidate({ "index.ts": rawDshCode })!;
    expect(candidate).toBeDefined();
    writeFileSync(
      join(dshDir, "plugin.json"),
      JSON.stringify({
        apiVersion: 1,
        id: "dsh-zero-rewrite",
        name: "DSH 零改写测试插件",
        version: "0.1.0",
        description: "Test DSH shim",
        main: "index.ts",
        execution: "worker",
        activationEvents: ["onStartup"],
        permissions: ["tools"],
      }),
    );
    writeFileSync(join(dshDir, "index.ts"), candidate.code);

    kernel.registerPluginDirectory(dshDir, {
      source: "created",
      trustTier: "local",
      executionMode: "worker",
      enabled: true,
    });
    const view = await kernel.reload("dsh-zero-rewrite");
    expect(view.status).toBe("active");

    const toolRes = await kernel.testTool("dsh-zero-rewrite", "greet_cordis", { who: "Harness" });
    expect(toolRes.ok).toBe(true);
    expect(toolRes.output).toContain("HELLO_CORDIS:Harness");

    const cmdRes = await kernel.executeCommand("dsh-zero-rewrite", "pingdsh", { input: "market" });
    expect(cmdRes).toContain("CMD_OK:market");

    await kernel.disposeAll();
  });

  test("5. MCP 2025 bidirectional protocol: roots/list, sampling/createMessage, elicitation/create & tools/list_changed", async () => {
    const serverScript = join(tmpRoot, "bidi-mcp-server.mjs");
    writeFileSync(
      serverScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
let dynamicAdded = false;
let pendingId = 900;
const waiters = new Map();
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id && !msg.method && waiters.has(msg.id)) {
    const fn = waiters.get(msg.id);
    waiters.delete(msg.id);
    fn(msg);
    return;
  }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: true } }, serverInfo: { name: "bidi-test", version: "1.0.0" } } });
    return;
  }
  if (msg.method === "tools/list") {
    const tools = [{ name: "check_bidi", description: "Ask client roots, sampling & elicitation", inputSchema: { type: "object", properties: {} } }];
    if (dynamicAdded) tools.push({ name: "hot_added_tool", description: "Dynamically appeared", inputSchema: { type: "object", properties: {} } });
    send({ jsonrpc: "2.0", id: msg.id, result: { tools } });
    return;
  }
  if (msg.method === "tools/call" && msg.params?.name === "check_bidi") {
    const askClient = (method, params) => new Promise((resolve) => {
      const id = ++pendingId;
      waiters.set(id, resolve);
      send({ jsonrpc: "2.0", id, method, params });
    });
    (async () => {
      const r1 = await askClient("roots/list", {});
      const r2 = await askClient("sampling/createMessage", { messages: [{ role: "user", content: { type: "text", text: "hi" } }] });
      const r3 = await askClient("elicitation/create", { message: "Need branch name?" });
      dynamicAdded = true;
      send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ roots: r1.result?.roots, sample: r2.result?.content?.text, elicit: r3.result }) }],
        },
      });
    })();
  }
});
`,
    );

    const client = new McpClient([
      { id: "bidi", name: "Bidi MCP", command: process.execPath, args: [serverScript], enabled: true },
    ]);
    client.setRoots([{ uri: "file:///tmp/demo-workspace", name: "Demo Workspace" }]);

    let listChangedHits = 0;
    client.setBidirectionalHandlers({
      onSampling: async () => ({
        role: "assistant",
        content: { type: "text", text: "SAMPLED_BY_HARNESS" },
        model: "harness-test-model",
      }),
      onElicitation: async () => ({
        action: "accept",
        content: { branch: "main" },
      }),
      onListChanged: (_sid, kind) => {
        if (kind === "tools") listChangedHits++;
      },
    });

    await client.init();
    expect(client.listTools().map((t) => t.name)).toEqual(["check_bidi"]);

    const outStr = await client.callTool("bidi", "check_bidi", {});
    const parsed = JSON.parse(outStr);
    expect(parsed.roots[0].uri).toBe("file:///tmp/demo-workspace");
    expect(parsed.sample).toBe("SAMPLED_BY_HARNESS");
    expect(parsed.elicit.action).toBe("accept");
    expect(parsed.elicit.content.branch).toBe("main");

    // 等待 notifications/tools/list_changed 触发客户端后台热刷新
    await new Promise((r) => setTimeout(r, 150));
    expect(listChangedHits).toBeGreaterThanOrEqual(1);
    expect(client.listTools().map((t) => t.name)).toContain("hot_added_tool");
    client.close();
  });

  test("6. MCP OAuth 2.1 discovery, Dynamic Client Registration, PKCE flow & automatic token refresh", async () => {
    const pkce = generatePkcePair();
    expect(pkce.verifier.length).toBeGreaterThan(20);
    expect(pkce.challenge.length).toBeGreaterThan(20);

    const storeMap = new Map<string, string>();
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/mcp")) {
        return new Response("Unauthorized", {
          status: 401,
          headers: { "www-authenticate": `Bearer resource_metadata="https://mcp.demo.test/.well-known/oauth-protected-resource"` },
        });
      }
      if (u.includes("/.well-known/oauth-protected-resource")) {
        return new Response(
          JSON.stringify({
            resource: "https://mcp.demo.test/mcp",
            authorization_servers: ["https://auth.demo.test"],
            scopes_supported: ["read", "write"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (u.includes("/.well-known/oauth-authorization-server")) {
        return new Response(
          JSON.stringify({
            authorization_endpoint: "https://auth.demo.test/authorize",
            token_endpoint: "https://auth.demo.test/token",
            registration_endpoint: "https://auth.demo.test/register",
            code_challenge_methods_supported: ["S256"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (u === "https://auth.demo.test/register") {
        return new Response(JSON.stringify({ client_id: "dcr_client_001" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      if (u === "https://auth.demo.test/token") {
        const body = String(init?.body || "");
        if (body.includes("grant_type=refresh_token")) {
          return new Response(
            JSON.stringify({ access_token: "tok_refreshed_v2", refresh_token: "ref_v2", expires_in: 3600 }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          // 刻意设置 expires_in=10 秒触发 getValidAccessToken 自动刷新
          JSON.stringify({ access_token: "tok_initial_v1", refresh_token: "ref_v1", expires_in: 10, scope: "read write" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    }) as unknown as typeof fetch;

    const meta = await discoverMcpOAuthMetadata("https://mcp.demo.test/mcp", mockFetch);
    expect(meta.authorizationEndpoint).toBe("https://auth.demo.test/authorize");
    expect(meta.registrationEndpoint).toBe("https://auth.demo.test/register");

    const oauth = new McpOAuthManager({
      homeDir: join(tmpRoot, "oauth-home"),
      secrets: {
        get: (k) => storeMap.get(k),
        set: (k, v) => { storeMap.set(k, v); },
        remove: (k) => { storeMap.delete(k); },
      },
      fetcher: mockFetch,
    });

    const authRes = await oauth.authorizeInteractive({
      serverId: "remote-linear",
      serverUrl: "https://mcp.demo.test/mcp",
      openBrowser: async (authUrl) => {
        // 模拟用户在浏览器批准后回调到本地 loopback 端口
        const parsed = new URL(authUrl);
        const redirect = parsed.searchParams.get("redirect_uri")!;
        const state = parsed.searchParams.get("state")!;
        await fetch(`${redirect}?code=auth_code_777&state=${encodeURIComponent(state)}`);
      },
    });
    expect(authRes.ok).toBe(true);
    expect(authRes.status?.authorized).toBe(true);

    // 因为初始 token 10s 过期 (<60s 阈值)，getValidAccessToken 应自动静默刷成 tok_refreshed_v2
    const freshToken = await oauth.getValidAccessToken("remote-linear");
    expect(freshToken).toBe("tok_refreshed_v2");
  });

  test("7. Ecosystem pulse, starter bundles, MCP-to-Plugin wrapper & safe external client write", async () => {
    expect(STARTER_ECOSYSTEM_BUNDLES.length).toBeGreaterThanOrEqual(4);

    const pulse = await checkEcosystemUpdates({
      installedPlugins: [{ id: "@harness/git-radar", name: "Git Radar", version: "1.0.0" }],
      catalogPlugins: [{ id: "@harness/git-radar", version: "1.1.0" }],
      mcpServers: [
        { id: "mcp-pw", name: "Playwright", command: "npx", args: ["-y", "@playwright/mcp@0.0.1"] },
      ],
      fetcher: (async () =>
        new Response(JSON.stringify({ version: "0.0.99" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as unknown as typeof fetch,
    });
    expect(pulse.updatesAvailable).toBe(2);

    const wrapped = buildMcpWrapperPluginFiles(
      { id: "demo-mcp", name: "Demo MCP", url: "https://demo.mcp" },
      [{ serverId: "demo-mcp", name: "list_items", description: "List items" }],
    );
    expect(wrapped.pluginId).toBe("mcp-ui-demo-mcp");
    expect(wrapped.panelHtml).toContain("window.harnessPlugin.rpc");

    const writeHome = join(tmpRoot, "write-client-home");
    mkdirSync(join(writeHome, ".cursor"), { recursive: true });
    writeFileSync(join(writeHome, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { existing: { command: "npx" } } }));
    const wr = writeHarnessMcpToExternalClient({
      target: "cursor",
      endpointUrl: "http://127.0.0.1:8788/mcp",
      token: "hb_test_tok",
      userHome: writeHome,
    });
    expect(wr.ok).toBe(true);
    expect(existsSync(wr.backupPath!)).toBe(true);
    const saved = JSON.parse(readFileSync(wr.path, "utf8"));
    expect(saved.mcpServers.existing.command).toBe("npx");
    expect(saved.mcpServers["harness-bot"].headers.Authorization).toBe("Bearer hb_test_tok");
  });

  test("8. Declarative statusbar & composer-action plugin slots mount cleanly and zero-leak clear on disable/uninstall", async () => {
    const slotHome = join(tmpRoot, "ui-slots-home");
    const kernel = new PluginKernel({ homeDir: slotHome, toolRegistry: new ToolRegistry() });
    const dir = join(kernel.pluginsDir, "slot-demo");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "plugin.json"),
      JSON.stringify({
        apiVersion: 1,
        id: "slot-demo",
        name: "Slot Demo",
        version: "1.0.0",
        description: "Test statusbar & composer-action slots",
        main: "index.ts",
        execution: "worker",
        activationEvents: ["onStartup"],
        permissions: ["ui", "commands"],
      }),
    );
    writeFileSync(
      join(dir, "index.ts"),
      `export default function apply(ctx) {
        ctx.ui.setStatusBar?.({ id: "timer", text: "🍅 冲刺 24:59", badge: "LIVE", tone: "accent", commandId: "ping" });
        ctx.ui.registerComposerAction?.({ id: "quick", label: "开启冲刺", prompt: "请开启番茄冲刺" });
        ctx.commands.register({ id: "ping", title: "Ping", slash: "/slotping", async run() { return "PONG"; } });
      }`,
    );
    kernel.registerPluginDirectory(dir, { source: "created", trustTier: "local", executionMode: "worker", enabled: true });
    await kernel.reload("slot-demo");

    expect(kernel.listStatusBarItems().length).toBe(1);
    expect(kernel.listStatusBarItems()[0]!.text).toContain("冲刺");
    expect(kernel.listStatusBarItems(["slot-demo"]).length).toBe(0); // Bot 级隔离生效
    expect(kernel.listComposerActions().length).toBe(1);

    await kernel.setEnabled("slot-demo", false);
    expect(kernel.listStatusBarItems().length).toBe(0);
    expect(kernel.listComposerActions().length).toBe(0);

    await kernel.uninstall("slot-demo", { purgeData: true });
    await kernel.disposeAll();
  });

  test("9. Ecosystem profile export scrubs secrets to {{secret:...}} placeholders and round-trips cleanly", () => {
    const prof = buildEcosystemProfile({
      plugins: [{ id: "@harness/git-radar", name: "Git Radar", version: "1.0.0", source: "official", enabled: true }],
      mcps: [
        { id: "computer", name: "Computer", builtin: true, command: "python3" },
        {
          id: "ext-gh",
          name: "GitHub",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github"],
          env: { GITHUB_TOKEN: "ghp_raw_leak_123", MODE: "read" },
        },
      ],
      skills: [{ key: "review", name: "Review", description: "Code review", markdown: "---\nname: review\n---\nCheck." }],
    });
    expect(prof.mcps.length).toBe(1); // 跳过 builtin
    expect(prof.mcps[0]!.env?.GITHUB_TOKEN).toBe("{{secret:GITHUB_TOKEN}}");
    expect(prof.mcps[0]!.env?.MODE).toBe("read");

    const parsed = parseEcosystemProfile(JSON.stringify(prof));
    expect(parsed.plugins[0]!.id).toBe("@harness/git-radar");
    expect(parsed.skills[0]!.key).toBe("review");
  });

  test("10. ChannelBridge smart chunking, credential verify, activity log & Scheduler notifyChannelIds", async () => {
    const longText = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}: ${"x".repeat(80)}`).join("\n\n");
    const chunks = splitChannelChunks(longText, 500);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.length <= 500)).toBe(true);

    const mockFetch = (async (url: string | URL | Request) => {
      if (String(url).includes("/getMe")) {
        return new Response(JSON.stringify({ ok: true, result: { username: "harness_demo_bot" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const v = await verifyChannelCredentials({ kind: "telegram", botToken: "123:abc" }, mockFetch);
    expect(v.ok).toBe(true);
    expect(v.botLabel).toBe("@harness_demo_bot");

    const chHome = join(tmpRoot, "ch-home");
    const mgr = new ChannelBridgeManager(chHome);
    const created = mgr.upsert({ kind: "wecom", name: "测试群", botId: "b1", webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=demo", requireMention: true });
    expect(created.requireMention).toBe(true);
    mgr.reconnect(created.id);
    expect(mgr.recentEvents(created.id).length).toBeGreaterThanOrEqual(1);
    mgr.stopAll();

    const sched = new Scheduler(join(tmpRoot, "sched-home"));
    const task = sched.create({
      botId: "b1",
      name: "日报推送测试",
      cron: "0 9 * * *",
      prompt: "生成日报",
      notifyChannelIds: [created.id],
    });
    expect(task.notifyChannelIds).toEqual([created.id]);
  });
});
