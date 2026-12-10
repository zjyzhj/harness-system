import { describe, test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IssueBoard, isUmbrellaCoordinatorIssue } from "../core/issue-board";
import { ConsentCenter } from "../core/consent-center";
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

  test("主控拆单协同闭环：统筹总单识别不误报僵尸、子单调 in_review 自动直通解锁下游、全部子单完工自动收口总单", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-g17-umbrella-"));
    const store = new Store(home);
    const board = new IssueBoard(home);
    const consent = new ConsentCenter(home);
    consent.setPermissionMode("lead", "always");

    const dispatched: string[] = [];
    const lead: Bot = { id: "lead", name: "项目总控官", role: "首席幕僚", persona: "", providerId: "", petEnabled: false, isMaster: true, createdAt: Date.now() };
    const ios: Bot = { id: "ios", name: "iOS架构师", role: "全栈开发", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    const qa: Bot = { id: "qa", name: "QA验收官", role: "自动化测试", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    store.saveBot(lead);
    store.saveBot(ios);
    store.saveBot(qa);

    const providers = new ProviderCenter(store);
    const rt = new BotRuntime({
      store,
      providers,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
      issues: board,
      consent,
      onIssueDispatch: (id) => dispatched.push(id),
    });

    const reg = rt.toolRegistry();
    // 1. 主控建立自己的统筹总单（in_progress）
    await reg.run({
      bot: lead,
      tool: "issue.create",
      args: { title: "[项目总控] RunSheet MVP", assignee: "项目总控官", autoStart: true },
      originalText: "",
      depth: 0,
      sessionId: "s-lead-1",
    });
    const umbrella = board.get("ISS-1")!;
    expect(umbrella.status).toBe("in_progress");

    // 2. 主控拆出 M1 与依赖 M1 的 M2（自动绑定 parentId = ISS-1、createdByBotId = lead、originSessionId = s-lead-1）
    await reg.run({
      bot: lead,
      tool: "issue.create",
      args: { title: "[M1] 架构建仓", assignee: "iOS架构师", autoStart: true },
      originalText: "",
      depth: 0,
      sessionId: "s-lead-1",
    });
    await reg.run({
      bot: lead,
      tool: "issue.create",
      args: { title: "[M2] QA 验收", assignee: "QA验收官", blockedBy: ["ISS-2"] },
      originalText: "",
      depth: 0,
      sessionId: "s-lead-1",
    });

    const m1 = board.get("ISS-2")!;
    const m2 = board.get("ISS-3")!;
    expect(m1.parentId).toBe("ISS-1");
    expect(m1.createdByBotId).toBe("lead");
    expect(m1.originSessionId).toBe("s-lead-1");
    expect(m2.status).toBe("blocked");

    // 统筹总单在子任务未完成时被准确识别为 coordinating，绝不误判为中断僵尸
    expect(isUmbrellaCoordinatorIssue(board.get("ISS-1")!, board.list(), new Set(["lead"]))).toBe(true);

    // 3. 子成员完工时即使习惯性传了 status: "in_review"，流水线也自动直通 done 并立即解锁 M2！
    const upd1 = await reg.run({
      bot: ios,
      tool: "issue.update",
      args: { id: "ISS-2", status: "in_review", comment: "单测全绿，移交下游 QA" },
      originalText: "",
      depth: 0,
      sessionId: "issue-iss-2",
    });
    expect(upd1.output).toContain("done");
    expect(board.get("ISS-2")?.status).toBe("done");
    expect(board.get("ISS-3")?.status).toBe("in_progress");

    // 4. 下游 M2 也完成后，统筹总单 ISS-1 自动收口为 done
    await reg.run({
      bot: qa,
      tool: "issue.update",
      args: { id: "ISS-3", status: "done", comment: "QA 全矩阵通过" },
      originalText: "",
      depth: 0,
      sessionId: "issue-iss-3",
    });
    expect(board.get("ISS-3")?.status).toBe("done");
    expect(board.get("ISS-1")?.status).toBe("done");
    expect(isUmbrellaCoordinatorIssue(board.get("ISS-1")!, board.list(), new Set(["lead"]))).toBe(false);

    store.close();
  });

  test("跨部门独立审阅闭环：issue.create 按部门绑定 reviewer，执行岗完工强制进 in_review 唤醒审阅官，审阅通过才解锁下游", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-g17-peer-review-"));
    const store = new Store(home);
    const board = new IssueBoard(home);
    const reviewDispatched: string[] = [];
    const devDispatched: string[] = [];

    const lead: Bot = { id: "lead", name: "总控", role: "主控", persona: "", providerId: "", petEnabled: false, isMaster: true, section: "指挥办", createdAt: 1 };
    const dev: Bot = { id: "dev", name: "核心研发", role: "iOS工程师", persona: "", providerId: "", petEnabled: false, section: "研发部", chiefOfStaff: true, createdAt: 2 };
    const rev: Bot = { id: "rev", name: "合规审阅官", role: "AppStore合规与安全审阅", persona: "", providerId: "", petEnabled: false, section: "质量合规部", chiefOfStaff: true, computer: "off", createdAt: 3 };
    const releaseBot: Bot = { id: "rel", name: "发布专员", role: "打包交付", persona: "", providerId: "", petEnabled: false, section: "研发部", createdAt: 4 };
    for (const b of [lead, dev, rev, releaseBot]) store.saveBot(b);

    const rt = new BotRuntime({
      store,
      providers: new ProviderCenter(store),
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
      issues: board,
      onIssueDispatch: (id) => devDispatched.push(id),
      onIssueReviewDispatch: (id) => reviewDispatched.push(id),
    });
    const reg = rt.toolRegistry();

    // 1. 主控建单：按部门名指派 assignee="研发部"、reviewer="质量合规部"，并建下游依赖单
    const c1 = await reg.run({
      bot: lead,
      tool: "issue.create",
      args: {
        title: "实现相机与麦克风权限链路",
        assignee: "研发部",
        reviewer: "质量合规部",
        autoWorktree: true,
        autoStart: true,
      },
      originalText: "",
      depth: 0,
    });
    expect(c1.output).toContain("指派给 核心研发");
    expect(c1.output).toContain("独立审阅官：合规审阅官");

    await reg.run({
      bot: lead,
      tool: "issue.create",
      args: { title: "构建 RC 提审包", assignee: "发布专员", blockedBy: ["ISS-1"] },
      originalText: "",
      depth: 0,
    });
    expect(board.get("ISS-2")?.status).toBe("blocked");

    // 2. 执行岗试图直接标 done 绕过审阅 → 被自动拦截转入 in_review 并唤醒审阅官！
    const devDoneAttempt = await reg.run({
      bot: dev,
      tool: "issue.update",
      args: { id: "ISS-1", status: "done", comment: "代码已提交" },
      originalText: "",
      depth: 0,
    });
    expect(devDoneAttempt.output).toContain("进入独立审阅（in_review）");
    expect(board.get("ISS-1")?.status).toBe("in_review");
    expect(board.get("ISS-2")?.status).toBe("blocked");
    expect(reviewDispatched).toEqual(["ISS-1"]);

    // 3. 执行岗试图调用 issue.review 自己给自己点 approve → 严格拒绝自审
    const selfApprove = await reg.run({
      bot: dev,
      tool: "issue.review",
      args: { id: "ISS-1", decision: "approve", note: "我自己审过了" },
      originalText: "",
      depth: 0,
    });
    expect(selfApprove.output).toContain("不能自己审批通过自己的任务单");

    // 4. 独立审阅官第一轮打回 request_changes → 自动回退 in_progress 并重新派给核心研发
    const rejectOut = await reg.run({
      bot: rev,
      tool: "issue.review",
      args: { id: "ISS-1", decision: "request_changes", note: "缺少麦克风拒绝授权时的降级提示" },
      originalText: "",
      depth: 0,
    });
    expect(rejectOut.output).toContain("批注打回");
    expect(board.get("ISS-1")?.status).toBe("in_progress");
    expect(devDispatched).toContain("ISS-1");

    // 5. 研发修复后独立审阅官二审通过 approve → ISS-1 进 done 并自动解锁唤醒下游 ISS-2！
    const approveOut = await reg.run({
      bot: rev,
      tool: "issue.review",
      args: { id: "ISS-1", decision: "approve", note: "权限用途描述与降级弹窗均符合 App Store 规范" },
      originalText: "",
      depth: 0,
    });
    expect(approveOut.output).toContain("已审阅通过 ISS-1");
    expect(board.get("ISS-1")?.status).toBe("done");
    expect(board.get("ISS-2")?.status).toBe("in_progress");

    store.close();
  });
});
