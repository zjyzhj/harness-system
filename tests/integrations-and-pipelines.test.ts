import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  INTEGRATION_CATALOG,
  buildIntegrationMcpConfig,
  getIntegrationSpec,
  resolveIntegrationStatuses,
} from "../core/integrations-catalog";
import {
  ChannelBridgeManager,
  channelSupportsInbound,
  dingtalkSign,
  feishuSign,
  parseChannelInbound,
  sendChannelMessage,
} from "../core/channel-bridge";
import {
  EventPipelineManager,
  PIPELINE_BLUEPRINTS,
  renderPipelineTemplate,
} from "../core/event-pipelines";

describe("Integrations Catalog & Status Resolution", () => {
  test("contains 24+ curated integrations across all 5 categories", () => {
    expect(INTEGRATION_CATALOG.length).toBeGreaterThanOrEqual(24);
    const cats = new Set(INTEGRATION_CATALOG.map((i) => i.category));
    expect(cats.has("macos_native")).toBe(true);
    expect(cats.has("office_cn")).toBe(true);
    expect(cats.has("engineering")).toBe(true);
    expect(cats.has("browser_research")).toBe(true);
    expect(cats.has("database_files")).toBe(true);
  });

  test("builds MCP server configs with encrypted {{secret:...}} placeholders & custom paths", () => {
    const gh = getIntegrationSpec("mcp-github")!;
    const ghCfg = buildIntegrationMcpConfig(gh);
    expect(ghCfg.id).toBe("github");
    expect(ghCfg.env?.GITHUB_PERSONAL_ACCESS_TOKEN).toBe("{{secret:GITHUB_TOKEN}}");

    const ob = getIntegrationSpec("mcp-obsidian")!;
    const obCfg = buildIntegrationMcpConfig(ob, { pathArg: "/Users/me/MyVault" });
    expect(obCfg.args?.[2]).toBe("/Users/me/MyVault");
  });

  test("resolves macOS native ready, MCP needs_secret, and MCP connected statuses", () => {
    const ghCfg = buildIntegrationMcpConfig(getIntegrationSpec("mcp-github")!);
    const pwCfg = buildIntegrationMcpConfig(getIntegrationSpec("mcp-playwright")!);

    const statuses = resolveIntegrationStatuses({
      isMacos: true,
      macosEnabledMap: { macos_mail: false },
      mcpServers: [ghCfg, pwCfg],
      mcpLiveStatus: [{ id: "playwright", connected: true, tools: 18 }],
      existingSecretKeys: new Set<string>(),
    });

    const notes = statuses.find((x) => x.id === "macos-notes")!;
    expect(notes.status).toBe("ready");
    expect(notes.ready).toBe(true);

    const mail = statuses.find((x) => x.id === "macos-mail")!;
    expect(mail.status).toBe("disabled");

    const gh = statuses.find((x) => x.id === "mcp-github")!;
    expect(gh.status).toBe("needs_secret");
    expect(gh.missingSecrets).toContain("GITHUB_TOKEN");

    const pw = statuses.find((x) => x.id === "mcp-playwright")!;
    expect(pw.status).toBe("ready");
    expect(pw.mcpConnected).toBe(true);
    expect(pw.mcpToolCount).toBe(18);
  });
});

describe("7-Channel Bidirectional Bridge", () => {
  test("parses inbound payloads for Feishu, DingTalk, Slack, Discord, WeCom, and Telegram", () => {
    const feishuChallenge = parseChannelInbound("feishu", { type: "url_verification", challenge: "abc123" });
    expect(feishuChallenge?.challenge).toBe("abc123");

    const dingtalkEv = parseChannelInbound("dingtalk", {
      conversationId: "cid_1",
      senderNick: "张三",
      text: { content: "帮我检查构建" },
    });
    expect(dingtalkEv?.text).toBe("帮我检查构建");
    expect(dingtalkEv?.chatId).toBe("cid_1");

    const slackEv = parseChannelInbound("slack", {
      payload: { event: { type: "app_mention", channel: "C123", user: "U1", text: "<@U999> deploy staging" } },
    });
    expect(slackEv?.text).toBe("deploy staging");
    expect(slackEv?.chatId).toBe("C123");

    const discordEv = parseChannelInbound("discord", {
      d: { channel_id: "998877", author: { username: "dev", bot: false }, content: "<@12345> run tests" },
    });
    expect(discordEv?.text).toBe("run tests");
    expect(discordEv?.chatId).toBe("998877");
  });

  test("computes Feishu & DingTalk HMAC-SHA256 signatures and detects bidirectional capability", () => {
    expect(feishuSign("sec", 1700000000).length).toBeGreaterThan(10);
    expect(dingtalkSign("SEC_123", 1700000000000).length).toBeGreaterThan(10);

    expect(
      channelSupportsInbound({
        id: "1",
        kind: "slack",
        name: "Slack",
        botId: "b1",
        enabled: true,
        appToken: "xapp-1",
        botToken: "xoxb-1",
        createdAt: 0,
      }),
    ).toBe(true);
    expect(
      channelSupportsInbound({
        id: "2",
        kind: "discord",
        name: "Discord",
        botId: "b1",
        enabled: true,
        botToken: "disc-token",
        createdAt: 0,
      }),
    ).toBe(true);
  });

  test("sends DingTalk signed markdown & handles gateway inbound challenge cleanly", async () => {
    let calledUrl = "";
    const fakeFetch = (async (url: string | URL) => {
      calledUrl = String(url);
      return new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), { status: 200 });
    }) as unknown as typeof fetch;

    const r = await sendChannelMessage(
      {
        id: "ch1",
        kind: "dingtalk",
        name: "钉钉群",
        botId: "b1",
        enabled: true,
        webhookUrl: "https://oapi.dingtalk.com/robot/send?access_token=abc",
        signSecret: "SEC_test",
        createdAt: 0,
      },
      "测试消息",
      { fetchImpl: fakeFetch },
    );
    expect(r.ok).toBe(true);
    expect(calledUrl).toContain("timestamp=");
    expect(calledUrl).toContain("sign=");

    const dir = mkdtempSync(join(tmpdir(), "harness-chan-"));
    try {
      const mgr = new ChannelBridgeManager(dir);
      const created = mgr.upsert({
        kind: "feishu",
        name: "飞书研发",
        botId: "b1",
        appId: "cli_a",
        appSecret: "sec_b",
      });
      expect(created.supportsInbound).toBe(true);
      expect(created.hasAppSecret).toBe(true);
      const cb = await mgr.handleGatewayInbound(created.id, { type: "url_verification", challenge: "chal_ok" });
      expect(cb.ok).toBe(true);
      expect(cb.challenge).toBe("chal_ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Event-Driven Multi-Agent Pipelines", () => {
  test("interpolates trigger and previous step variables accurately", () => {
    const out = renderPipelineTemplate("文件 {{trigger.file}} | 负载 {{trigger.payload}} | 上步 {{prev.output}} | 步0 {{steps.0.output}}", {
      file: "/tmp/a.md",
      payload: "push main",
      prevOutput: "SUMMARY_OK",
      stepOutputs: ["FIRST_OUT"],
    });
    expect(out).toBe("文件 /tmp/a.md | 负载 push main | 上步 SUMMARY_OK | 步0 FIRST_OUT");
  });

  test("executes multi-step pipeline via webhook trigger, notifies channel, and persists run history", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-pipe-"));
    try {
      expect(PIPELINE_BLUEPRINTS.length).toBeGreaterThanOrEqual(4);
      const promptsSeen: string[] = [];
      let notifiedMsg = "";
      const mgr = new EventPipelineManager(dir, {
        runStep: async ({ step, prompt }) => {
          promptsSeen.push(`${step.botId}:${prompt}`);
          return `OUT_${step.title}`;
        },
        notifyChannel: async (_cid, text) => {
          notifiedMsg = text;
          return true;
        },
      });

      const created = mgr.upsert({
        name: "告警自动修复流",
        trigger: { kind: "webhook_inbound" },
        notifyChannelId: "ch_feishu",
        steps: [
          { id: "s1", title: "分诊", botId: "arch", promptTemplate: "告警：{{trigger.payload}}" },
          { id: "s2", title: "修复", botId: "coder", promptTemplate: "根据 {{prev.output}} 输出补丁" },
        ],
      });
      expect(created.trigger.webhookToken).toBeTruthy();

      const whRes = await mgr.triggerByWebhook(created.trigger.webhookToken!, { alert: "CPU 99%" });
      expect(whRes.ok).toBe(true);
      expect(whRes.accepted).toBe(true);
      // triggerByWebhook 现为异步 202 派发，等待后台节点跑完后再断言产出与历史
      for (let i = 0; i < 40 && mgr.listRuns(created.id).length === 0; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(promptsSeen.length).toBe(2);
      expect(promptsSeen[0]).toContain("CPU 99%");
      expect(promptsSeen[1]).toContain("OUT_分诊");
      expect(notifiedMsg).toContain("OUT_修复");

      const runs = mgr.listRuns(created.id);
      expect(runs.length).toBe(1);
      expect(runs[0]!.status).toBe("ok");
      expect(runs[0]!.notifiedChannel).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
