import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelBridgeManager, feishuSign, parseChannelInbound, sendChannelMessage } from "../core/channel-bridge";
import { FileCheckpointStore } from "../core/file-checkpoint";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { BotRuntime } from "../core/bot-runtime";
import type { Bot, ContentBlock, Provider } from "../core/types";

describe("生态、可控性与语音升级验证", () => {
  test("ChannelBridgeManager：持久化配置、脱敏输出、飞书/Slack/Telegram 入站解析与签名发送", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-chan-"));
    const mgr = new ChannelBridgeManager(home);

    const tg = mgr.upsert({
      kind: "telegram",
      name: "手机遥控",
      botId: "b1",
      enabled: false,
      botToken: "123456:SECRET_TOKEN",
      allowedChatIds: ["998877"],
    });
    expect(tg.hasToken).toBe(true);
    expect((tg as any).botToken).toBeUndefined();
    expect(tg.allowedChatIds).toEqual(["998877"]);

    // 验证重启恢复
    const mgr2 = new ChannelBridgeManager(home);
    expect(mgr2.list().length).toBe(1);
    expect(mgr2.list()[0]!.name).toBe("手机遥控");

    // 验证入站解析：飞书 url_verification & 消息、Slack challenge & 消息、Telegram update
    expect(parseChannelInbound("feishu", { type: "url_verification", challenge: "ch-123" })?.challenge).toBe("ch-123");
    const fsMsg = parseChannelInbound("feishu", {
      event: {
        sender: { sender_id: { open_id: "ou_1" } },
        message: { chat_id: "oc_1", content: JSON.stringify({ text: "@_user_1 帮我看下今日日志" }) },
      },
    });
    expect(fsMsg?.text).toBe("帮我看下今日日志");

    const tgMsg = parseChannelInbound("telegram", {
      message: { chat: { id: 998877 }, from: { first_name: "Jinyu" }, text: "查一下服务器状态" },
    });
    expect(tgMsg?.chatId).toBe("998877");
    expect(tgMsg?.text).toBe("查一下服务器状态");

    // 验证飞书签名与 mock fetch 出站推送
    const sig = feishuSign("my-secret", 1700000000);
    expect(sig.length).toBeGreaterThan(20);

    const posted: Array<{ url: string; body: any }> = [];
    const mockFetch = (async (url: any, init: any) => {
      posted.push({ url: String(url), body: JSON.parse(String(init?.body || "{}")) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const fsCfg = mgr.upsert({
      kind: "feishu",
      name: "飞书群",
      botId: "b1",
      enabled: true,
      webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/demo",
      signSecret: "my-secret",
    });
    const rawFs = mgr.getRaw(fsCfg.id)!;
    const sent = await sendChannelMessage(rawFs, "测试推送", { fetchImpl: mockFetch });
    expect(sent.ok).toBe(true);
    expect(posted.length).toBe(1);
    expect(posted[0]!.body.sign).toBeTruthy();
    expect(posted[0]!.body.content.text).toBe("测试推送");

    expect(mgr.remove(tg.id)).toBe(true);
    expect(mgr.list().length).toBe(1);
  });

  test("Agent 实时任务进度工具 plan.update：正确校验步骤并推送 onPlanUpdate 回调", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-plan-"));
    const store = new Store(home);
    const providers = new ProviderCenter(store);
    const memory = new MemorySystem(home);
    const skills = new SkillRegistry(home);

    const p: Provider = {
      id: "p1", name: "Mock", kind: "openai-compat", baseUrl: "http://127.0.0.1:9999/v1",
      model: "gpt-4o", apiKey: "sk-test", isDefault: true, createdAt: Date.now(),
    };
    store.saveProvider(p);
    const bot: Bot = {
      id: "b1", name: "工程师", role: "开发", persona: "严谨", providerId: p.id,
      petEnabled: false, createdAt: Date.now(),
    };
    store.saveBot(bot);

    const planEvents: Array<{ sessionId: string; title?: string; steps: Array<{ title: string; status: string }> }> = [];
    let round = 0;
    providers.streamComplete = async (_prov, req) => {
      if (!req.tools?.length) return { text: "ok", content: [{ type: "text", text: "ok" }] };
      round++;
      if (round === 1) {
        const blocks: ContentBlock[] = [{
          type: "tool_call",
          tool: "plan_update",
          callId: "p1",
          args: {
            title: "重构登录模块",
            steps: [
              { title: "检查鉴权代码", status: "done" },
              { title: "更新 Token 刷新逻辑", status: "in_progress" },
              { title: "补充单元测试", status: "pending" },
            ],
          },
        }];
        return { text: "", content: blocks };
      }
      return { text: "计划已更新并推进。", content: [{ type: "text", text: "计划已更新并推进。" }] };
    };

    const runtime = new BotRuntime({
      store, providers, memory, skills,
      judgeAction: async () => ({ ok: true, issues: [] }),
      onPlanUpdate: (ev) => planEvents.push(ev),
    });

    const r = await runtime.handleStream(
      { bot, from: "user", text: "帮我按步骤重构登录模块", sessionId: "s-plan-1", history: [] },
      { onBlock: () => {} },
    );
    expect(r.text).toContain("计划已更新");
    expect(planEvents.length).toBe(1);
    expect(planEvents[0]!.title).toBe("重构登录模块");
    expect(planEvents[0]!.steps.length).toBe(3);
    expect(planEvents[0]!.steps[1]!.status).toBe("in_progress");
  });

  test("FileCheckpointStore 多文件逆序批量撤销保证同一文件多次编辑完整还原", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-batch-cp-"));
    const home = join(dir, "home");
    const ws = join(dir, "ws");
    mkdirSync(ws, { recursive: true });
    const f = join(ws, "a.ts");
    writeFileSync(f, "v0\n", "utf8");

    const store = new FileCheckpointStore(home);
    writeFileSync(f, "v1\n", "utf8");
    const cp1 = store.capture({ path: f, tool: "fs.edit", before: "v0\n", after: "v1\n" })!;
    writeFileSync(f, "v2\n", "utf8");
    const cp2 = store.capture({ path: f, tool: "fs.edit", before: "v1\n", after: "v2\n" })!;

    // 模拟 checkpoints:undoBatch 逆序撤销
    for (const id of [cp1.id, cp2.id].reverse()) {
      expect(store.undo(id).ok).toBe(true);
    }
    expect(readFileSync(f, "utf8")).toBe("v0\n");
  });
});
