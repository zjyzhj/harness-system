import { describe, test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IssueBoard } from "../core/issue-board";
import { Store } from "../core/store";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { ProviderCenter } from "../core/provider-center";
import { BotRuntime } from "../core/bot-runtime";
import type { Bot } from "../core/types";

describe("G17 IssueBoard（任务单 / 依赖唤醒 / 防环 / Review Gate）", () => {
  test("创建、持久化、前置阻塞禁止启动、前置完成后自动唤醒下游", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-g17-board-"));
    const board = new IssueBoard(dir);
    const wakeups: Array<{ id: string; by?: string }> = [];
    board.subscribe((ev) => {
      if (ev.kind === "wakeup") wakeups.push({ id: ev.issue.id, by: ev.unlockedBy });
    });

    const a = board.create({ title: "重构鉴权中间件", assigneeBotId: "dev", priority: "high" });
    const b = board.create({ title: "补齐鉴权 E2E 单测", assigneeBotId: "qa", blockedBy: [a.id] });
    expect(a.id).toBe("ISS-1");
    expect(b.id).toBe("ISS-2");
    expect(b.status).toBe("blocked");

    // 前置未完成禁止启动
    const blockedRes = board.update(b.id, { status: "in_progress" });
    expect(blockedRes.ok).toBe(false);

    // 依赖防环：不能让 A 依赖 B
    const cycleRes = board.update(a.id, { blockedBy: [b.id] });
    expect(cycleRes.ok).toBe(false);

    // A 进入审阅 → 人工打回 → 再次审阅 → 验收通过
    board.update(a.id, { status: "in_progress" });
    board.update(a.id, { status: "in_review" });
    const reject = board.review(a.id, { decision: "request_changes", note: "缺少刷新令牌校验" });
    expect(reject.ok).toBe(true);
    expect(board.get(a.id)?.status).toBe("in_progress");

    const approve = board.review(a.id, { decision: "approve", note: "LGTM" });
    expect(approve.ok).toBe(true);
    if (approve.ok) {
      expect(approve.unlocked.map((x) => x.id)).toEqual([b.id]);
    }
    expect(board.get(b.id)?.status).toBe("in_progress");
    expect(wakeups).toEqual([{ id: b.id, by: a.id }]);

    // 持久化重启校验
    const reloaded = new IssueBoard(dir);
    expect(reloaded.list().length).toBe(2);
    expect(reloaded.get(b.id)?.status).toBe("in_progress");
  });

  test("Bot 通过原生 issue.* 工具创建、交接任务单", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-g17-rt-"));
    const store = new Store(home);
    const board = new IssueBoard(home);
    const dispatched: string[] = [];
    const botA: Bot = { id: "lead", name: "架构主控", role: "主控", persona: "", providerId: "", petEnabled: false, isMaster: true, createdAt: Date.now() };
    const botB: Bot = { id: "dev", name: "代码手", role: "开发", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    store.saveBot(botA);
    store.saveBot(botB);

    let round = 0;
    class MockProviders extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        round++;
        let text = "任务单已建好并交接给代码手。";
        if (round === 1) {
          text = '```tool\n{"tool":"issue.create","args":{"title":"实现看板 API","assignee":"代码手","autoStart":true}}\n```';
        }
        req._onChunk?.({ type: "text", text });
        return { text, content: [{ type: "text", text }] };
      }
    }
    const providers = new MockProviders(store);
    providers.addProvider({ kind: "openai-compat", toolMode: "text", name: "mock", baseUrl: "https://fake/v1", apiKey: "x", model: "m", isDefault: true });

    const rt = new BotRuntime({
      store,
      providers,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
      issues: board,
      onIssueDispatch: (id) => dispatched.push(id),
    });

    await rt.handleStream({ bot: botA, from: "user", text: "给代码手派一个看板 API 任务", sessionId: "s-board" }, { onBlock: () => {} });
    expect(board.list().length).toBe(1);
    expect(board.list()[0]!.assigneeBotId).toBe("dev");
    expect(dispatched).toEqual(["ISS-1"]);
  });

  test("Live Steering：运行中注入实时纠偏不中断任务，下一轮立即收到纠偏指令", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-g17-steer-"));
    const store = new Store(home);
    const bot: Bot = { id: "b1", name: "助手", role: "助手", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    store.saveBot(bot);

    const seenUsers: string[] = [];
    let calls = 0;
    let rtRef: BotRuntime | null = null;

    class SteerProviders extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        calls++;
        seenUsers.push(String(req.user ?? ""));
        if (calls === 1) {
          // 模拟流式尾段用户突然注入纠偏指令
          rtRef?.steer("s-steer-1", "改用 TypeScript 严格模式输出");
          const text = "这是第一版草稿。";
          req._onChunk?.({ type: "text", text });
          return { text, content: [{ type: "text", text }] };
        }
        const text = "已按实时纠偏指令改用 TypeScript 严格模式输出。";
        req._onChunk?.({ type: "text", text });
        return { text, content: [{ type: "text", text }] };
      }
    }
    const providers = new SteerProviders(store);
    providers.addProvider({ kind: "openai-compat", toolMode: "text", name: "mock", baseUrl: "https://fake/v1", apiKey: "x", model: "m", isDefault: true });
    const rt = new BotRuntime({
      store,
      providers,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
    });
    rtRef = rt;

    const r = await rt.handleStream({ bot, from: "user", text: "写个解析函数", sessionId: "s-steer-1" }, { onBlock: () => {} });
    expect(calls).toBe(2);
    expect(seenUsers[1]).toContain("用户实时纠偏指令");
    expect(seenUsers[1]).toContain("改用 TypeScript 严格模式输出");
    expect(r.text).toContain("TypeScript 严格模式");
  });
});
