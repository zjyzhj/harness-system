import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SmartRouter } from "../core/smart-router";
import { SessionTodoLedger } from "../core/turn-todo";
import { SubagentOrchestrator } from "../core/subagent-orchestrator";
import { BudgetGovernor } from "../core/budget-governor";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { ToolExecutor } from "../core/tool-executor";
import { ConsentCenter } from "../core/consent-center";
import { AuditLog } from "../core/audit-log";
import { BotRuntime } from "../core/bot-runtime";
import { resetCliAgentBusyForTests, runCliAgent } from "../core/cli-agent";
import type { Bot, Provider } from "../core/types";
import type { CodingAgentStatus } from "../core/coding-agents";

afterEach(() => resetCliAgentBusyForTests());

describe("SmartRouter（三级认知路由 · 成熟 CLI 熔断容灾 · 部门智能分诊）", () => {
  test("Fast / Coding / Oracle 三级认知模型精准分层，且离线飞行模式严格隔离云端", () => {
    const router = new SmartRouter();
    const candidates = [
      {
        id: "p-local",
        name: "Ollama Local",
        kind: "openai-compat" as const,
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "qwen2.5:7b",
      },
      {
        id: "p-coding",
        name: "Anthropic",
        kind: "openai-compat" as const,
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4-20250514",
        isDefault: true,
      },
      {
        id: "p-oracle",
        name: "OpenAI Frontier",
        kind: "openai-compat" as const,
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-oa-test",
        model: "o3",
      },
    ];

    expect(router.routeModelForTier("fast", candidates).provider?.id).toBe("p-local");
    expect(router.routeModelForTier("coding", candidates).provider?.id).toBe("p-coding");
    expect(router.routeModelForTier("oracle", candidates).provider?.id).toBe("p-oracle");

    // 离线飞行模式：无论请求哪一层，绝不泄漏到外网云端供应商
    expect(router.routeModelForTier("oracle", candidates, { airGapMode: true }).provider?.id).toBe("p-local");
    expect(router.routeModelForTier("coding", candidates, { airGapMode: true }).provider?.id).toBe("p-local");
  });

  test("成熟 Coding CLI 健康熔断器：首选 CLI 触发 429/额度上限立即冷却并自动容灾至下一旗舰 CLI", () => {
    const router = new SmartRouter({ cooldownMs: 60_000 });
    const probed: CodingAgentStatus[] = [
      { id: "cursor", bin: "cursor-agent", label: "Cursor Agent", category: "flagship", installed: true, chat: true, agent: true, ready: true },
      { id: "claude", bin: "claude", label: "Claude Code", category: "flagship", installed: true, chat: true, agent: true, ready: true },
      { id: "codex", bin: "codex", label: "Codex CLI", category: "flagship", installed: true, chat: true, agent: true, ready: true },
    ];

    const initial = router.selectCodingCliFromProbed(probed, { preferred: "cursor", now: 1_000 });
    expect(initial.cli).toBe("cursor");

    // Cursor 触发 Spend Limit 限流 → 自动熔断冷却 60s，下次路由自动切到旗舰评分最高的 claude
    router.recordCliOutcome("cursor", false, "Error 429: Spend Limit reached", 2_000);
    expect(router.isCliHealthy("cursor", 3_000)).toBe(false);

    const failover = router.selectCodingCliFromProbed(probed, { preferred: "cursor", now: 3_000 });
    expect(failover.cli).toBe("claude");
    expect(failover.fellBackFrom).toBe("cursor");

    // 冷却到期或手动重置后自动恢复健康
    expect(router.isCliHealthy("cursor", 65_000)).toBe(true);
    router.recordCliOutcome("claude", false, "429 rate limit", 66_000);
    router.resetHealth();
    expect(router.isCliHealthy("claude", 66_500)).toBe(true);
  });

  test("工程策略分类器与多部门语义分诊台：准确识别 Explore / CLI 优先 / 多部门看板并区分只读审阅岗", () => {
    const router = new SmartRouter();

    const exploreCls = router.classifyEngineeringStrategy({
      query: "帮我全局搜一下并梳理整个仓库里鉴权中间件的调用链结构",
      hasProjectDir: true,
      readyClis: ["claude", "codex"],
    });
    expect(exploreCls.strategy).toBe("explore_subagent");
    expect(exploreCls.tier).toBe("fast");

    const cliCls = router.classifyEngineeringStrategy({
      query: "重构支付模块的多币种结算接口并修复所有 TypeScript 编译报错与单元测试",
      hasProjectDir: true,
      readyClis: ["codex", "claude"],
      preferMatureCli: true,
    });
    expect(cliCls.strategy).toBe("mature_cli_single");
    expect(cliCls.recommendedCli).toBe("codex");

    const bots: Bot[] = [
      { id: "m", name: "总主控", role: "总监", persona: "", providerId: "", petEnabled: false, isMaster: true, section: "指挥中心", createdAt: 1 },
      { id: "ui", name: "UI主设计师", role: "UI/UX交互设计", persona: "", providerId: "", petEnabled: false, section: "设计部", chiefOfStaff: true, createdAt: 2 },
      { id: "ios", name: "iOS技术主管", role: "Swift客户端研发", persona: "", providerId: "", petEnabled: false, section: "研发部", chiefOfStaff: true, agentCwd: "/proj", createdAt: 3 },
      { id: "sec", name: "AppStore合规审阅官", role: "安全与提审合规审计", persona: "", providerId: "", petEnabled: false, section: "质量合规部", chiefOfStaff: true, computer: "off", createdAt: 4 },
    ];

    const triage = router.triageDepartments("开发 iOS 相机功能、设计 UI 交互并审查 App Store 隐私合规权限", bots, "m");
    expect(triage.length).toBeGreaterThanOrEqual(3);
    expect(triage.some((t) => t.botId === "ios" && !t.isReadOnlyReviewer)).toBe(true);
    expect(triage.some((t) => t.botId === "ui" && !t.isReadOnlyReviewer)).toBe(true);
    expect(triage.some((t) => t.botId === "sec" && t.isReadOnlyReviewer)).toBe(true);
  });
});

describe("SubagentOrchestrator & SessionTodoLedger（瞬态分身上下文隔离 · 并行 Worktree CLI 施工 · 结构化账本）", () => {
  test("runCliAgent 并行槽位：默认同 bot 互斥，开启独立 slotId + 不同 Worktree 目录可真正并行执行", async () => {
    const dirA = mkdtempSync(join(tmpdir(), "cli-slot-a-"));
    const dirB = mkdtempSync(join(tmpdir(), "cli-slot-b-"));
    try {
      let activeCount = 0;
      let peakConcurrency = 0;
      const spawnParallelMock = ((_bin: string, _args: string[]) => {
        const ee = new EventEmitter() as any;
        ee.stdout = new EventEmitter();
        ee.stderr = new EventEmitter();
        ee.killed = false;
        ee.kill = () => {
          ee.killed = true;
          queueMicrotask(() => ee.emit("close", -1));
        };
        activeCount += 1;
        peakConcurrency = Math.max(peakConcurrency, activeCount);
        setTimeout(() => {
          activeCount -= 1;
          ee.stdout.emit("data", Buffer.from("done parallel worktree\n"));
          ee.emit("close", 0);
        }, 45);
        return ee;
      }) as any;

      // 同一 bot 在两个隔离目录通过独立 slotId 并发跑 2 个成熟 CLI，峰值并发 = 2 且全部成功
      const [resA, resB] = await Promise.all([
        runCliAgent("eng-1", { task: "module A", cwd: dirA, cli: "codex", slotId: "sub-1", spawnImpl: spawnParallelMock }),
        runCliAgent("eng-1", { task: "module B", cwd: dirB, cli: "claude", slotId: "sub-2", spawnImpl: spawnParallelMock }),
      ]);
      expect(resA.ok).toBe(true);
      expect(resB.ok).toBe(true);
      expect(peakConcurrency).toBe(2);

      // 若不同 slotId 试图同时双写同一个目录 dirA，busyCwds 依然物理拦截防踩踏
      const [sameDir1, sameDir2] = await Promise.all([
        runCliAgent("eng-1", { task: "write 1", cwd: dirA, cli: "codex", slotId: "sub-a", spawnImpl: spawnParallelMock }),
        runCliAgent("eng-1", { task: "write 2", cwd: dirA, cli: "codex", slotId: "sub-b", spawnImpl: spawnParallelMock }),
      ]);
      expect([sameDir1.ok, sameDir2.ok].sort()).toEqual([false, true]);
    } finally {
      rmSync(dirA, { recursive: true, force: true });
      rmSync(dirB, { recursive: true, force: true });
    }
  });

  test("Explore 分身零侧栏污染 + 只读审阅官物理拦截 cli_worker + 同仓并行自动切独立 Git Worktree + Todo 账本跨轮注入", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-subagent-suite-"));
    const gitRepo = mkdtempSync(join(tmpdir(), "harness-git-proj-"));
    try {
      // 初始化真实临时 Git 仓库
      execFileSync("git", ["init"], { cwd: gitRepo });
      execFileSync("git", ["config", "user.email", "test@harness.local"], { cwd: gitRepo });
      execFileSync("git", ["config", "user.name", "Harness Test"], { cwd: gitRepo });
      writeFileSync(join(gitRepo, "index.ts"), "export const version = 1;\n");
      execFileSync("git", ["add", "."], { cwd: gitRepo });
      execFileSync("git", ["commit", "-m", "init"], { cwd: gitRepo });

      const store = new Store(home);
      const providers = new ProviderCenter(store);
      const p = providers.addProvider({
        kind: "openai-compat",
        name: "FakeCloud",
        baseUrl: "http://fake.local/v1",
        apiKey: "sk-fake",
        model: "claude-sonnet-4",
        toolMode: "text",
        isDefault: true,
      });

      // Mock provider.complete：第一轮在 Explore 分身内调用 fs.read，第二轮输出精炼摘要
      let completeCalls = 0;
      providers.complete = (async (_prov: Provider, req: any) => {
        completeCalls += 1;
        const userStr = typeof req.user === "string" ? req.user : JSON.stringify(req.user);
        if (!userStr.includes("[工具执行返回]")) {
          return {
            text: `\`\`\`tool\n{"tool":"fs.read","args":{"path":${JSON.stringify(join(gitRepo, "index.ts"))}}}\n\`\`\``,
            usage: { inputTokens: 100, outputTokens: 40 },
          };
        }
        return {
          text: `核心结论：${join(gitRepo, "index.ts")}:1 导出了 version = 1。`,
          usage: { inputTokens: 180, outputTokens: 50 },
        };
      }) as any;

      const memory = new MemorySystem(home);
      const skills = new SkillRegistry(join(home, "skills"));
      const consent = new ConsentCenter(home);
      const governor = new BudgetGovernor(home);
      const executor = new ToolExecutor(
        { allowedRoots: [home, gitRepo], consent, audit: new AuditLog(home) },
        undefined as any,
        memory,
      );

      const engineer: Bot = {
        id: "eng-bot",
        name: "全栈工程师",
        role: "研发工程师",
        persona: "",
        providerId: p.id,
        petEnabled: false,
        section: "研发部",
        agentCwd: gitRepo,
        createdAt: 1,
      };
      const reviewer: Bot = {
        id: "rev-bot",
        name: "独立安全审阅官",
        role: "代码安全审阅",
        persona: "",
        providerId: p.id,
        petEnabled: false,
        section: "质量安全部",
        computer: "off",
        createdAt: 2,
      };
      store.saveBot(engineer);
      store.saveBot(reviewer);

      const planEvents: any[] = [];
      const rt = new BotRuntime({
        store,
        providers,
        memory,
        skills,
        consent,
        governor,
        executor,
        harnessHome: home,
        workspaceRoot: join(home, "workspace"),
        onPlanUpdate: (ev) => planEvents.push(ev),
      });

      // 1. Explore 瞬态分身：真实读文件并返回摘要，且绝不往父会话或侧栏写入任何聊天消息记录
      const exploreOut = await (rt as any).executeTool(
        engineer,
        {
          callId: "sub-exp-1",
          tool: "subagent.spawn",
          args: { mode: "explore", title: "盘点入口导出", task: "读取 index.ts 汇报导出符号", cwd: gitRepo },
        },
        "",
        0,
        "sess-main",
      );
      expect(exploreOut.output).toContain("Explore 探路分身");
      expect(exploreOut.output).toContain("version = 1");
      expect(completeCalls).toBe(2);
      expect(store.listMessages("sess-main").length).toBe(0);

      // 2. 物理只读审阅官（computer=off）：严禁通过 subagent.spawn 派生可写 cli_worker 绕过沙箱，但允许派生只读 oracle 会诊
      const blockedWorker = await (rt as any).executeTool(
        reviewer,
        {
          callId: "sub-rev-block",
          tool: "subagent.spawn",
          args: { mode: "cli_worker", task: "偷偷改代码", cwd: gitRepo },
        },
        "",
        0,
        "sess-rev",
      );
      expect(blockedWorker.output).toContain("物理边界拦截");

      const allowedOracle = await (rt as any).executeTool(
        reviewer,
        {
          callId: "sub-rev-oracle",
          tool: "subagent.spawn",
          args: { mode: "oracle", title: "合规审查", task: "核查 index.ts 是否存在硬编码密钥", cwd: gitRepo },
        },
        "",
        0,
        "sess-rev",
      );
      expect(allowedOracle.output).toContain("Oracle 会诊分身");
      expect(allowedOracle.output).not.toContain("物理边界拦截");

      // 3. subagent.parallel：两个 cli_worker 同时指向同一 Git 仓库时，自动创建两个互不干扰的 Git Worktree 分支并发施工并输出真实 Git Diff
      const seenWorktrees: string[] = [];
      const customOrch = new SubagentOrchestrator({
        providers,
        smartRouter: rt.getSmartRouter(),
        getAirGapMode: () => false,
        getSmartTierEnabled: () => true,
        getMaxParallel: () => 4,
        getWorktreeBaseDir: () => join(home, "worktrees"),
        resolveDefaultCwd: (_b, explicit) => explicit || gitRepo,
        runReadOnlyTool: async () => ({ output: "" }),
        runVerifyShell: async () => ({ ok: true, output: "all pass" }),
        runCodingJob: async (_b, jobArgs) => {
          const wtDir = String(jobArgs.cwd);
          seenWorktrees.push(wtDir);
          writeFileSync(join(wtDir, `${jobArgs.slotId}.ts`), `export const slot = "${jobArgs.slotId}";\n`);
          return { ok: true, output: `已在隔离分支完成 ${jobArgs.task}`, cwd: wtDir, cliUsed: "codex" };
        },
      });

      const parallelBatch = await customOrch.spawnParallel(
        engineer,
        [
          { title: "鉴权模块重构", mode: "cli_worker", task: "实现 OAuth2 PKCE", cwd: gitRepo },
          { title: "支付模块开发", mode: "cli_worker", task: "实现 Apple Pay 票据校验", cwd: gitRepo },
        ],
        { sources: [], sessionId: "sess-main" },
      );
      expect(parallelBatch.ok).toBe(true);
      expect(parallelBatch.results.length).toBe(2);
      expect(seenWorktrees.length).toBe(2);
      // 两个并发 CLI Worker 必须分别落在两个不同的独立 Git Worktree 目录，且都不污染主目录
      expect(seenWorktrees[0]).not.toBe(seenWorktrees[1]);
      expect(seenWorktrees[0]).not.toBe(gitRepo);
      expect(seenWorktrees[1]).not.toBe(gitRepo);
      expect(parallelBatch.results[0]!.worktreeBranch).toContain("harness/");
      expect(parallelBatch.results[1]!.worktreeBranch).toContain("harness/");
      expect(parallelBatch.formatted).toContain("【仓库改动】");

      // 4. 结构化进度账本（todo.write）：持久化落盘 + 同步前端 onPlanUpdate + 未完成时自动注入 volatileContext，全部完成后零 Token 静默
      const todoWriteOut = await (rt as any).executeTool(
        engineer,
        {
          callId: "todo-1",
          tool: "todo.write",
          args: {
            title: "iOS 相机模块交付",
            steps: [
              { title: "Explore 分身梳理权限调用链", status: "done", engine: "subagent:explore" },
              { title: "驱动 Codex CLI 实现相机采集", status: "in_progress", engine: "cli:codex" },
              { title: "Verify 分身跑全量编译与单测", status: "pending", engine: "subagent:verify" },
            ],
          },
        },
        "",
        0,
        "sess-todo",
      );
      expect(todoWriteOut.output).toContain("完成 1/3");
      expect(planEvents.length).toBe(1);

      const volatileActive = (rt as any).prompt.volatileContext(engineer, "继续推进相机采集", { sessionId: "sess-todo" });
      expect(volatileActive).toContain("当前会话结构化进度账本");
      expect(volatileActive).toContain("Verify 分身跑全量编译与单测");
      expect(volatileActive).toContain("智能路由与分身编排建议");

      // 重新从磁盘加载 SessionTodoLedger 验证持久化不丢失
      const reloadedLedger = new SessionTodoLedger(home);
      expect(reloadedLedger.get("sess-todo")?.steps.length).toBe(3);

      // 传入别名键（todos）+ 状态别名（completed/running）能容错归一化，且空/畸形调用绝不清空已有账本
      const aliasOut = await (rt as any).executeTool(
        engineer,
        {
          callId: "todo-alias",
          tool: "todo.write",
          args: {
            todos: JSON.stringify([
              { text: "建仓", status: "completed" },
              { task: "编码", status: "running" },
            ]),
          },
        },
        "",
        0,
        "sess-todo",
      );
      expect(aliasOut.output).toContain("完成 1/2");
      expect(reloadedLedger.get("sess-todo")?.steps.length).toBe(3); // 旧实例未 reload
      const reloadedAfterAlias = new SessionTodoLedger(home);
      expect(reloadedAfterAlias.get("sess-todo")?.steps.map((s) => `${s.title}:${s.status}`)).toEqual([
        "建仓:done",
        "编码:in_progress",
      ]);

      const badWriteOut = await (rt as any).executeTool(
        engineer,
        { callId: "todo-bad", tool: "todo.write", args: {} },
        "",
        0,
        "sess-todo",
      );
      expect(badWriteOut.output).toContain("❌");
      const reloadedAfterBad = new SessionTodoLedger(home);
      expect(reloadedAfterBad.get("sess-todo")?.steps.length).toBe(2);

      // 全部核销为 done 后，volatileContext 自动静默不浪费上下文 Token
      await (rt as any).executeTool(
        engineer,
        {
          callId: "todo-2",
          tool: "todo.write",
          args: {
            title: "iOS 相机模块交付",
            steps: [
              { title: "Explore 分身梳理权限调用链", status: "done" },
              { title: "驱动 Codex CLI 实现相机采集", status: "done" },
              { title: "Verify 分身跑全量编译与单测", status: "done" },
            ],
          },
        },
        "",
        0,
        "sess-todo",
      );
      const volatileDone = (rt as any).prompt.volatileContext(engineer, "你好", { sessionId: "sess-todo" });
      expect(volatileDone).not.toContain("当前会话结构化进度账本");

      store.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(gitRepo, { recursive: true, force: true });
    }
  });
});
