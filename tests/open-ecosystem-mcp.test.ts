import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClient } from "../core/mcp-client";
import {
  OpenEcosystemClient,
  buildMcpPlanFromRegistryServer,
  materializeMcpServerConfig,
} from "../core/open-ecosystem";

const tempDirs: string[] = [];
const openClients: McpClient[] = [];

function makeTempDir(prefix = "harness-eco-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (openClients.length) openClients.pop()?.close();
  while (tempDirs.length) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("G22 Open Ecosystem Marketplace & Upgraded MCP Client", () => {
  test("1. buildMcpPlanFromRegistryServer & materializeMcpServerConfig parse npm/pypi/http packages and route secrets to {{secret:KEY}}", () => {
    const npmPlan = buildMcpPlanFromRegistryServer({
      name: "io.github.demo/postgres-mcp",
      version: "1.2.0",
      packages: [
        {
          registryType: "npm",
          identifier: "@demo/postgres-mcp",
          runtimeHint: "npx",
          runtimeArguments: [{ type: "positional", value: "-y" }],
          environmentVariables: [
            { name: "DATABASE_URL", description: "Postgres DSN", isRequired: true, isSecret: true },
            { name: "POOL_SIZE", default: "5" },
          ],
        },
      ],
    });
    expect(npmPlan).toBeDefined();
    expect(npmPlan!.command).toBe("npx");
    expect(npmPlan!.args).toEqual(["-y", "@demo/postgres-mcp"]);

    const mat = materializeMcpServerConfig(npmPlan!, { DATABASE_URL: "postgres://user:pass@host/db" });
    expect(mat.config.env?.DATABASE_URL).toBe("{{secret:DATABASE_URL}}");
    expect(mat.config.env?.POOL_SIZE).toBe("5");
    expect(mat.secretsToSave).toHaveLength(1);
    expect(mat.secretsToSave[0]?.key).toBe("DATABASE_URL");
    expect(mat.secretsToSave[0]?.value).toBe("postgres://user:pass@host/db");

    const httpPlan = buildMcpPlanFromRegistryServer({
      name: "ai.example/search-mcp",
      remotes: [
        {
          type: "streamable-http",
          url: "https://mcp.example.ai/mcp",
          headers: [{ name: "Authorization", isSecret: true, isRequired: true }],
        },
      ],
    });
    expect(httpPlan?.transport).toBe("http");
    expect(httpPlan?.url).toBe("https://mcp.example.ai/mcp");
    expect(httpPlan?.headers?.Authorization).toContain("{{secret:");
  });

  test("2. OpenEcosystemClient federated search covers MCP Registry, ClawHub, DSH 7986+ catalog (disk cached) & npm with per-source fault isolation", async () => {
    const home = makeTempDir();
    let dshFetchCount = 0;

    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("registry.modelcontextprotocol.io")) {
        return new Response(
          JSON.stringify({
            servers: [
              {
                server: {
                  name: "io.demo/github-mcp",
                  version: "2.0.0",
                  description: "Official GitHub MCP server",
                  packages: [{ registryType: "npm", identifier: "@modelcontextprotocol/server-github", runtimeHint: "npx" }],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("clawhub.ai/api/v1/search")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                displayName: "Gitcrawl",
                summary: "Archive GitHub issues locally",
                downloads: 2464,
                categories: ["research"],
                canonicalUrl: "/openclaw/skills/gitcrawl",
                install: { kind: "clawhub", reference: "openclaw/gitcrawl" },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("clawhub.ai/api/v1/skills/gitcrawl")) {
        return new Response(
          JSON.stringify({
            skill: {
              slug: "gitcrawl",
              displayName: "Gitcrawl",
              summary: "Search local GitHub archive",
              description: "---\nname: gitcrawl\ndescription: Local GitHub search\n---\n# Gitcrawl\nRun `gitcrawl search`.",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("dsh-plugin-catalog")) {
        dshFetchCount++;
        return new Response(
          JSON.stringify({
            format: 1,
            plugins: [
              {
                name: "dsh-plan-note",
                title: "0-0-user/dsh-plan-note",
                description: { zh: "给 DSH 计划评审加选区批注", en: "Plan review annotations" },
                repository: { url: "https://github.com/0-0-user/dsh-plan-note" },
                metadata: { category: "workflow" },
                versions: [{ version: "0.1.2", source: { type: "npm" } }],
              },
              {
                name: "dsh-git-lens",
                title: "dev/dsh-git-lens",
                description: { zh: "Git 变更透镜", en: "Git blame and history lens" },
                repository: { url: "https://github.com/dev/dsh-git-lens" },
                metadata: { category: "devtools" },
                versions: [{ version: "1.0.0", source: { type: "npm" } }],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("api.github.com")) {
        // 故意让 GitHub 限流 403，验证容错隔离不影响 MCP / ClawHub / DSH 返回结果！
        return new Response("rate limited", { status: 403 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const eco = new OpenEcosystemClient({ homeDir: home, fetcher: mockFetch });
    const res1 = await eco.search("git", { source: "all", limit: 10 });
    expect(res1.sourceStats.mcp_registry?.count).toBe(1);
    expect(res1.sourceStats.clawhub?.count).toBe(1);
    expect(res1.sourceStats.dsh_catalog?.count).toBe(1);
    expect(res1.sourceStats.dsh_catalog?.total).toBe(2);
    expect(res1.sourceStats.github?.error).toContain("403");
    expect(res1.items.length).toBe(3);

    // 二次查询 DSH 目录命中缓存，不重复下载 7986 条索引
    const dsh2 = await eco.searchDshCatalog("批注", 10);
    expect(dsh2.cached).toBe(true);
    expect(dsh2.items[0]?.name).toBe("dsh-plan-note");
    expect(dshFetchCount).toBe(1);

    // 拉取 ClawHub SKILL.md 正文
    const sk = await eco.fetchClawHubSkillMarkdown("gitcrawl");
    expect(sk.markdown).toContain("name: gitcrawl");
  });

  test("3. Upgraded McpClient supports Resources, Prompts, Ping latency, stderr diagnostics & stdio auto-reconnect", async () => {
    const dir = makeTempDir("mcp-mock-");
    const scriptPath = join(dir, "mock-mcp.mjs");
    writeFileSync(
      scriptPath,
      `
import readline from "node:readline";
process.stderr.write("[mock-mcp] booted pid=" + process.pid + "\\n");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const send = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
  if (msg.method === "initialize") {
    send({ protocolVersion: "2025-03-26", capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: "mock-full", version: "1.0.0" } });
  } else if (msg.method === "ping") {
    send({});
  } else if (msg.method === "tools/list") {
    send({ tools: [{ name: "echo_pid", description: "返回当前进程 PID", inputSchema: { type: "object", properties: { crashOnce: { type: "boolean" } } } }] });
  } else if (msg.method === "resources/list") {
    send({ resources: [{ uri: "memo://readme", name: "项目说明", mimeType: "text/plain" }] });
  } else if (msg.method === "resources/read") {
    send({ contents: [{ uri: msg.params.uri, text: "RESOURCE_BODY_OK" }] });
  } else if (msg.method === "prompts/list") {
    send({ prompts: [{ name: "code_review", description: "代码评审模板" }] });
  } else if (msg.method === "prompts/get") {
    send({ messages: [{ role: "user", content: { type: "text", text: "请按严格清单评审此 PR" } }] });
  } else if (msg.method === "tools/call") {
    send({ content: [{ type: "text", text: "PID:" + process.pid }] });
  }
});
`,
      "utf8",
    );

    const client = new McpClient([
      { id: "mock-full", name: "全协议模拟 MCP", command: process.execPath, args: [scriptPath], enabled: true },
    ]);
    openClients.push(client);
    await client.init();

    const st = client.status()[0]!;
    expect(st.tools).toBe(1);
    expect(st.resources).toBe(1);
    expect(st.prompts).toBe(1);
    expect(st.latencyMs).toBeGreaterThanOrEqual(0);
    expect(st.stderrTail).toContain("[mock-mcp] booted");

    const ping = await client.pingServer("mock-full");
    expect(ping.ok).toBe(true);
    expect(ping.resources).toBe(1);
    expect(ping.prompts).toBe(1);

    const resText = await client.readResource("mock-full", "memo://readme");
    expect(resText).toBe("RESOURCE_BODY_OK");

    const prText = await client.getPrompt("mock-full", "code_review");
    expect(prText).toContain("严格清单评审");

    const firstPid = await client.callTool("mock-full", "echo_pid", {});
    expect(firstPid).toContain("PID:");

    // 模拟子进程中途意外崩掉 → 下一次 callTool 自动重连并成功返回新 PID！
    (client as any).conns.get("mock-full")?.proc.kill();
    await new Promise((r) => setTimeout(r, 60));
    const secondPid = await client.callTool("mock-full", "echo_pid", {});
    expect(secondPid).toContain("PID:");
    expect(secondPid).not.toBe(firstPid);

    const diag = client.diagnostics("mock-full");
    expect(diag.recentCalls.length).toBeGreaterThanOrEqual(2);
    expect(diag.recentCalls[0]?.ok).toBe(true);
  });
});
