import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildIntegrationMcpConfig,
  getIntegrationSpec,
  resolveIntegrationStatuses,
} from "../core/integrations-catalog";
import { escapeAppleScriptString, parseDateOffsetSeconds } from "../core/macos-native-tools";
import { HarnessLocalMcpServer, LOCAL_MCP_TOOLS } from "../core/mcp-server-bridge";
import { McpClient } from "../core/mcp-client";
import { SkillRegistry } from "../core/skill-registry";

describe("Integrations Hub & macOS Native hardening", () => {
  test("resolveIntegrationStatuses marks errored MCP as error instead of ready", () => {
    const obsidian = getIntegrationSpec("mcp-obsidian")!;
    const cfg = buildIntegrationMcpConfig(obsidian, { pathArg: "/tmp/my-vault" });
    expect(cfg.args?.[2]).toBe("/tmp/my-vault");

    const statuses = resolveIntegrationStatuses({
      isMacos: true,
      macosEnabledMap: { macos_notes: false },
      mcpServers: [cfg],
      mcpLiveStatus: [{ id: "obsidian", connected: false, tools: 0, error: "找不到命令「npx」" }],
      existingSecretKeys: new Set(),
    });

    const obsSt = statuses.find((s) => s.id === "mcp-obsidian")!;
    expect(obsSt.status).toBe("error");
    expect(obsSt.ready).toBe(false);
    expect(obsSt.mcpError).toContain("npx");

    const notesSt = statuses.find((s) => s.id === "macos-notes")!;
    expect(notesSt.enabled).toBe(false);
    expect(notesSt.status).toBe("disabled");

    const sqlite = getIntegrationSpec("mcp-sqlite")!;
    expect(sqlite.mcp?.pathArgKind).toBe("file");
  });

  test("McpClient.reloadServer & disconnectServer only touch the target server without disrupting siblings", async () => {
    const client = new McpClient([
      { id: "keep-me", name: "Keep", command: "nonexistent-bin-1", enabled: false },
      { id: "target", name: "Target", command: "nonexistent-bin-2", enabled: false },
    ]);
    await client.init();
    const st = await client.reloadServer({ id: "target", name: "TargetUpdated", command: "nonexistent-bin-2", enabled: false });
    expect(st.name).toBe("TargetUpdated");
    expect(client.status().map((x) => x.id).sort()).toEqual(["keep-me", "target"]);
    client.disconnectServer("target");
    expect(client.status().map((x) => x.id)).toEqual(["keep-me"]);
  });

  test("escapeAppleScriptString & parseDateOffsetSeconds handle special characters and ISO dates", () => {
    expect(escapeAppleScriptString('say "hi"\nnext\\line')).toBe('say \\"hi\\"\\nnext\\\\line');
    const inOneHour = new Date(Date.now() + 3600_000).toISOString();
    const sec = parseDateOffsetSeconds(inOneHour, 0);
    expect(sec).toBeGreaterThan(3550);
    expect(sec).toBeLessThan(3650);
    expect(parseDateOffsetSeconds("not-a-date", 123)).toBe(123);
  });
});

describe("HarnessLocalMcpServer 2.0", () => {
  test("supports 2025-03-26 handshake, notifications/initialized (202), ping, 8 tools, and recentCalls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hmcp-test-"));
    const issues = [{ id: "iss-1", title: "Fix login", status: "todo", priority: "high" }];
    const srv = new HarnessLocalMcpServer({
      homeDir: dir,
      listBots: () => [{ id: "bot-1", name: "架构主控", role: "技术负责人", isMaster: true }],
      listIssues: () => issues,
      createIssue: (input) => ({ id: "iss-2", title: input.title, status: "todo" }),
      updateIssue: (id, patch) => {
        const it = issues.find((x) => x.id === id);
        if (!it) return null;
        if (patch.status) it.status = patch.status;
        if (patch.priority) it.priority = patch.priority;
        return it;
      },
      searchMemory: (q) => [{ botId: "bot-1", kind: "rule", content: `命中 ${q}` }],
      listPipelines: () => [{ id: "p-1", name: "代码审查", enabled: true, triggerKind: "git_change", runCount: 2, lastStatus: "ok" }],
      triggerPipeline: async (id, payload) => ({ ok: true, runId: `run-${id}`, status: "ok" + (payload ? "" : "") }),
    });

    try {
      const started = await srv.start(0);
      expect(started.ok).toBe(true);
      const st = srv.status();
      expect(st.tools.length).toBe(LOCAL_MCP_TOOLS.length);
      expect(st.tools.length).toBe(8);
      expect(st.clientSnippets.claudeCode).toContain("claude mcp add");

      const post = (body: unknown) =>
        fetch(st.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${st.token}` },
          body: JSON.stringify(body),
        });

      const initRes = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
      expect(initRes.status).toBe(200);
      const initJson = (await initRes.json()) as any;
      expect(initJson.result.protocolVersion).toBe("2025-03-26");

      // Notification must return 202 without error
      const notifRes = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
      expect(notifRes.status).toBe(202);

      // Ping must succeed
      const pingRes = await post({ jsonrpc: "2.0", id: 2, method: "ping" });
      expect(((await pingRes.json()) as any).result).toEqual({});

      // Call new tools
      const updRes = await post({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "harness_update_issue", arguments: { issueId: "iss-1", status: "done" } },
      });
      const updJson = (await updRes.json()) as any;
      expect(updJson.result.content[0].text).toContain('"status": "done"');

      const memRes = await post({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "harness_search_memory", arguments: { query: "发布规范" } },
      });
      const memJson = (await memRes.json()) as any;
      expect(memJson.result.content[0].text).toContain("发布规范");

      const pipeRes = await post({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "harness_trigger_pipeline", arguments: { pipelineId: "p-1", payload: "smoke" } },
      });
      expect(((await pipeRes.json()) as any).result.content[0].text).toContain("run-p-1");

      // Recent call log recorded
      const after = srv.status();
      expect(after.recentCalls.length).toBe(3);
      expect(after.recentCalls[0]!.tool).toBe("harness_trigger_pipeline");
      expect(after.recentCalls[0]!.ok).toBe(true);
    } finally {
      await srv.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("SkillRegistry save with always/requires/owner", () => {
  test("persists and reloads always, requires, and owner metadata", () => {
    const dir = mkdtempSync(join(tmpdir(), "skills-test-"));
    try {
      const reg = new SkillRegistry(dir);
      const saved = reg.save({
        name: "安全审阅",
        description: "提交前检查敏感密钥与高危命令",
        body: "# 安全审阅\n检查密钥泄漏。",
        owner: "bot-sec",
        always: true,
        requires: ["git", "curl"],
      });
      expect(saved.always).toBe(true);
      expect(saved.requires).toEqual(["git", "curl"]);
      expect(saved.owner).toBe("bot-sec");

      const reloaded = new SkillRegistry(dir);
      const got = reloaded.get(saved.key)!;
      expect(got).toBeTruthy();
      expect(got.always).toBe(true);
      expect(got.requires).toEqual(["git", "curl"]);
      expect(got.owner).toBe("bot-sec");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
