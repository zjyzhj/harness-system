import { describe, test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { BotRuntime } from "../core/bot-runtime";
import { GroupRegistry } from "../core/group-registry";
import { GroupSessionRunner } from "../core/group-session";
import type { Bot, ContentBlock, Provider } from "../core/types";

function makeBot(id: string, name: string, role: string, providerId: string, isMaster = false): Bot {
  return {
    id,
    name,
    role,
    persona: `${name}，负责${role}`,
    providerId,
    isMaster,
    petEnabled: false,
    createdAt: Date.now(),
  };
}

function addMockProvider(store: Store): Provider {
  const p: Provider = {
    id: "p-mock",
    name: "MockLLM",
    kind: "openai-compat",
    baseUrl: "http://127.0.0.1:9999/v1",
    model: "gpt-4o",
    apiKey: "sk-test",
    isDefault: true,
    createdAt: Date.now(),
  };
  store.saveProvider(p);
  return p;
}

describe("群聊系统与 Bot 间协作升级验证", () => {
  test("群聊并发头脑风暴（mode=parallel）+ 并发分派（dispatch）+ 共识白板编辑", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-grp-up-"));
    const store = new Store(home);
    const providers = new ProviderCenter(store);
    const memory = new MemorySystem(home);
    const skills = new SkillRegistry(home);
    const groups = new GroupRegistry(home);

    const p = addMockProvider(store);

    const b1 = makeBot("b1", "架构师", "后端架构", p.id, true);
    const b2 = makeBot("b2", "前端", "界面交互", p.id);
    const b3 = makeBot("b3", "测试", "质量保障", p.id);
    store.saveBot(b1);
    store.saveBot(b2);
    store.saveBot(b3);

    let maxInFlight = 0;
    let inFlight = 0;

    // 模拟每次模型回复耗时 50ms，检验是否真正并发
    providers.streamComplete = async (_prov, req) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 50));
      inFlight--;
      const text = `收到！建议采用模块化方案。\n定了：接口统一使用 JSON`;
      req._onChunk?.({ type: "text", text });
      return { text, content: [{ type: "text", text }] };
    };
    providers.complete = async () => ({
      text: JSON.stringify({
        summary: "三方达成共识，采用模块化 JSON 方案。",
        decisions: ["接口统一使用 JSON"],
        tasks: [
          { owner: "架构师", task: "设计 API 文档" },
          { owner: "前端", task: "搭建交互界面" },
          { owner: "测试", task: "编写集成用例" },
        ],
        open: [],
      }),
    });

    const runtime = new BotRuntime({ store, providers, memory, skills, groups });
    const runner = new GroupSessionRunner({ store, groups, runtime, providers });

    const g = groups.create("产品研发群", "user", [b1.id, b2.id, b3.id]);
    groups.update(g.id, { settings: { mode: "parallel", moderator: b1.id, goal: "快速出方案" } });

    const hooks = {
      onProgress: () => {},
      onStream: () => {},
      setRunning: () => {},
      setIdle: () => {},
    };

    const t0 = Date.now();
    const res = await runner.chat(g.id, "请大家独立给出新版本方案", undefined, hooks);
    const elapsed = Date.now() - t0;

    expect(res.ok).toBe(true);
    expect(res.turns).toBe(3);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(elapsed).toBeLessThan(145); // 3×50ms 串行至少 150ms+，并发远低于此
    expect(res.conclusion?.type).toBe("conclusion");
    expect(runner.boardOf(res.sessionId)).toContain("接口统一使用 JSON");

    // 检验结论卡并发分派（3 项任务并发跑）
    const conclusionMsg = [...store.listMessages(res.sessionId)].reverse().find(
      (m) => Array.isArray(m.content) && (m.content as ContentBlock[]).some((b) => b.type === "conclusion"),
    );
    expect(conclusionMsg?.id).toBeDefined();

    maxInFlight = 0;
    const td0 = Date.now();
    const disp = await runner.dispatch(g.id, res.sessionId, conclusionMsg!.id as number, [0, 1, 2], hooks);
    const dispElapsed = Date.now() - td0;
    expect(disp.ok).toBe(true);
    expect(disp.count).toBe(3);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(dispElapsed).toBeLessThan(145);

    // 检验共识白板手动增删与清空
    const added = runner.updateBoard(res.sessionId, { add: "周五前完成联调" });
    expect(added).toContain("周五前完成联调");
    const removed = runner.updateBoard(res.sessionId, { remove: "接口统一使用 JSON" });
    expect(removed).not.toContain("接口统一使用 JSON");
    const cleared = runner.updateBoard(res.sessionId, { clear: true });
    expect(cleared.length).toBe(0);
  });

  test("Bot 间协作：真实循环检测（拦截 A→B→A）+ context 交接 + bot.broadcast 多 Bot 并发咨询", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-b2b-up-"));
    const store = new Store(home);
    const providers = new ProviderCenter(store);
    const memory = new MemorySystem(home);
    const skills = new SkillRegistry(home);

    const p = addMockProvider(store);

    const a = makeBot("ba", "主控", "协调", p.id, true);
    const b = makeBot("bb", "安全官", "安全审计", p.id);
    const c = makeBot("bc", "性能官", "性能优化", p.id);
    store.saveBot(a);
    store.saveBot(b);
    store.saveBot(c);

    const receivedMsgs: Array<{ to: string; msg: string; chain?: string[] }> = [];
    let maxAskConcurrency = 0;
    let curAsk = 0;

    let roundA = 0;
    providers.streamComplete = async (_prov, req) => {
      if (!req.tools?.length) return { text: "ok", content: [{ type: "text", text: "ok" }] };
      roundA++;
      // 第 1 轮：测试 bot.broadcast 并发咨询 安全官 + 性能官
      if (roundA === 1) {
        const blocks: ContentBlock[] = [{
          type: "tool_call",
          tool: "bot_broadcast",
          callId: "bc1",
          args: { targets: ["安全官", "性能官"], message: "评审登录方案", context: "使用 JWT + Refresh Token", expect: "列出核心风险" },
        }];
        return { text: "", content: blocks };
      }
      const text = "已汇总两位专家的并发评审结论。";
      req._onChunk?.({ type: "text", text });
      return { text, content: [{ type: "text", text }] };
    };

    providers.complete = async () => ({ text: JSON.stringify({ ok: true, issues: [] }) });

    const runtime = new BotRuntime({
      store,
      providers,
      memory,
      skills,
      judgeAction: async () => ({ ok: true, issues: [] }),
      askBot: async (_from, target, message, _depth, _parentSid, _sig, callChain) => {
        receivedMsgs.push({ to: target, msg: message, chain: callChain });
        curAsk++;
        maxAskConcurrency = Math.max(maxAskConcurrency, curAsk);
        await new Promise((r) => setTimeout(r, 55));
        curAsk--;
        return `${target} 回复：${target}已评审（收到背景：${message.includes("JWT") ? "是" : "否"}）`;
      },
    });

    const t0 = Date.now();
    const res = await runtime.handleStream(
      { bot: a, from: "user", text: "请两位专家并发评审登录方案", sessionId: "s-b2b-1", history: [] },
      { onBlock: () => {} },
    );
    const elapsed = Date.now() - t0;

    expect(res.text).toContain("已汇总");
    expect(receivedMsgs.length).toBe(2);
    expect(receivedMsgs.every((x) => x.msg.includes("【交接背景】") && x.msg.includes("JWT"))).toBe(true);
    expect(receivedMsgs.every((x) => x.msg.includes("【期望输出】"))).toBe(true);
    expect(maxAskConcurrency).toBe(2);
    expect(elapsed).toBeLessThan(105); // 2×55ms 串行 >110ms，并发 ~55-75ms

    // 真实环检测：当 callChain 已有 [ba, bb] 时，bb 再调用 bot.ask("主控") 应被立即拦截
    let roundLoop = 0;
    const loopToolOutputs: string[] = [];
    providers.streamComplete = async (_prov, req) => {
      roundLoop++;
      if (roundLoop === 1) {
        return {
          text: "",
          content: [{ type: "tool_call", tool: "bot_ask", callId: "loop1", args: { to: "主控", message: "回问主控" } }],
        };
      }
      const text = "收到循环拦截，我直接基于现有资料回答。";
      req._onChunk?.({ type: "text", text });
      return { text, content: [{ type: "text", text }] };
    };

    const loopRes = await runtime.handleStream(
      { bot: b, from: a.id, text: "帮我检查一下", sessionId: "b2b-ba-bb", history: [] },
      {
        depth: 1,
        callChain: [a.id, b.id],
        onBlock: (blk) => {
          if (blk.type === "tool_call" && blk.result) loopToolOutputs.push(blk.result);
        },
      },
    );
    expect(loopRes.text).toContain("直接基于现有资料回答");
    expect(loopToolOutputs.some((o) => o.includes("循环委派"))).toBe(true);
  });
});
