import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { ResourceLockManager } from "../core/resource-lock";
import { bindCapabilitiesForTask } from "../core/capability-binder";
import {
  MissionContractStore,
  computeReadyWave,
  writeCleanRoomHandoff,
} from "../core/mission-contract";
import { runVerifyPipeline } from "../core/verify-pipeline";
import { DecisionInboxStore } from "../core/decision-inbox";
import { AutopilotEngine, isPathWithinScopedLease } from "../core/autopilot-engine";
import { ConsentCenter } from "../core/consent-center";
import { TurnRoiTracker } from "../core/execution-guard";
import { analyzeOrgHealth } from "../core/org-optimizer";
import { normalizeAiArchitectPayload, applyAiRefinePayload } from "../core/org-architect";
import { BotRuntime } from "../core/bot-runtime";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import type { Bot } from "../core/types";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `harness-v5-${prefix}-`));
}

describe("Harness Bot v5 通用长程自治操作系统内核回归测试", () => {
  test("1. ResourceLockManager 严格 FIFO 互斥串行 + 异常必释放 + 不同资源真并行", async () => {
    const locks = new ResourceLockManager();
    const order: string[] = [];

    const p1 = locks.withLock("device:shared", async () => {
      order.push("p1:start");
      await new Promise((r) => setTimeout(r, 35));
      order.push("p1:end");
      return "ok1";
    }, { owner: "botA" });

    const p2 = locks.withLock("device:shared", async () => {
      order.push("p2:start");
      await new Promise((r) => setTimeout(r, 10));
      order.push("p2:end");
      return "ok2";
    }, { owner: "botB" });

    const pOther = locks.withLock("browser:other", async () => {
      order.push("other:run");
      return "other";
    }, { owner: "botC" });

    const [r1, r2, r3] = await Promise.all([p1, p2, pOther]);
    expect([r1, r2, r3]).toEqual(["ok1", "ok2", "other"]);
    expect(order.indexOf("p1:end")).toBeLessThan(order.indexOf("p2:start"));
    expect(locks.isLocked("device:shared")).toBe(false);

    // 异常释放测试
    await expect(
      locks.withLock("repo:test", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(locks.isLocked("repo:test")).toBe(false);
  });

  test("2. CapabilityBinder 零硬编码动态发现并绑定本机 Skills 与 MCP，遵守禁用隔离", () => {
    const bound = bindCapabilitiesForTask({
      taskText: "请审查电商新品视觉海报构图与浏览器页面排版细节",
      roleText: "视觉体验审阅官",
      disabledSkills: ["blocked-skill"],
      inventory: {
        skills: [
          { key: "ui-ux-pro-max", name: "UI/UX 视觉设计规范", description: "负责页面排版、视觉海报构图、对比度与交互走查" },
          { key: "blocked-skill", name: "视觉海报助手", description: "视觉海报排版" },
          { key: "sql-tuning", name: "数据库慢查询调优", description: "Postgres 索引分析" },
        ],
        mcpServers: [
          { id: "chrome-devtools", name: "浏览器调试", description: "浏览器页面截屏与元素审查", tools: ["screenshot", "snapshot"] },
          { id: "slack", name: "团队聊天", description: "消息通知" },
        ],
      },
    });
    expect(bound.skills.map((s) => s.key)).toEqual(["ui-ux-pro-max"]);
    expect(bound.mcpServers.map((m) => m.id)).toEqual(["chrome-devtools"]);
    expect(bound.promptBlock).toContain("skill:ui-ux-pro-max");
    expect(bound.promptBlock).toContain("mcp:chrome-devtools/*");
  });

  test("3. 通用 verifyRecipe（exec + artifact + visual 多模态验收）全程走 ResourceLock 且零领域硬编码", async () => {
    const dir = makeTempDir("verify");
    try {
      const missions = new MissionContractStore(join(dir, "home"));
      const ws = join(dir, "ws");
      mkdirSync(ws, { recursive: true });
      writeFileSync(join(ws, "report.md"), "# 竞品研报\n数据来源 https://example.com\n完整分析正文超过200字。".repeat(4));
      writeFileSync(join(ws, "preview.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]));

      const contract = missions.init({
        sessionId: "s-verify",
        title: "通用多模态验收测试",
        goal: "核验文档、脚本断言与视觉产物",
        domain: "general",
        workspaceDir: ws,
        deliverables: [
          {
            id: "D1",
            title: "研报与视觉预览",
            kind: "artifact",
            ownedPaths: ["report.md", "preview.png"],
            rubric: ["无文字截断", "高对比度清晰层次"],
            verifyRecipe: [
              { kind: "artifact", paths: ["report.md"] },
              { kind: "exec", label: "词数核验", command: "wc -c report.md", expectRegex: "\\d+", resourceKey: "ws:check" },
              { kind: "visual", visualPaths: ["preview.png"], rubric: ["无文字截断"] },
            ],
          },
        ],
      });

      // 第一次：多模态评估器检出视觉瑕疵 → 必须阻断 L2
      const failReport = await runVerifyPipeline({
        contract,
        workspaceDir: ws,
        maxLevel: "L2",
        evaluateVisual: async (inp) => {
          expect(inp.visualPaths[0]).toContain("preview.png");
          return { ok: false, score: 52, summary: "顶部标题重叠", defects: ["顶部标题重叠"] };
        },
      });
      expect(failReport.ok).toBe(false);
      expect(failReport.l2?.ok).toBe(false);
      expect(failReport.topErrors.join("\n")).toContain("顶部标题重叠");

      // 第二次：修复后多模态评估器通过 → 全绿 L2
      const passReport = await runVerifyPipeline({
        contract,
        workspaceDir: ws,
        maxLevel: "L2",
        evaluateVisual: async () => ({ ok: true, score: 94, summary: "排版清晰无截断" }),
      });
      expect(passReport.ok).toBe(true);
      expect(passReport.highestLevelPassed).toBe("L2");
      expect(passReport.screenshots.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("4. Wave 并行调度 + 非阻塞 DAG 绕行 + Clean-Room handoff.md 落盘", () => {
    const dir = makeTempDir("wave");
    try {
      const missions = new MissionContractStore(join(dir, "home"));
      const ws = join(dir, "ws");
      mkdirSync(ws, { recursive: true });
      const c = missions.init({
        sessionId: "s-wave",
        title: "大项目多波次",
        goal: "分波次推进多模块",
        domain: "general",
        workspaceDir: ws,
        deliverables: [
          { id: "D1", title: "模块A", ownedPaths: ["modA/"] },
          { id: "D2", title: "模块B", ownedPaths: ["modB/"] },
          { id: "D3", title: "集成验收", dependsOn: ["D1", "D2"], ownedPaths: ["dist/"] },
        ],
      });

      // 初始波次：D1 与 D2 路径互不冲突可同时并行，D3 因依赖被阻塞
      const w1 = computeReadyWave(c, 3);
      expect(w1.ready.map((d) => d.id)).toEqual(["D1", "D2"]);
      expect(w1.blocked.map((d) => d.id)).toEqual(["D3"]);

      // D1 命中人工拍板挂起 → 非阻塞绕行：D2 依然处于 ready！
      const c2 = missions.markAwaitingDecision("s-wave", "D1", "dec_1", ws)!;
      const w2 = computeReadyWave(c2, 3);
      expect(w2.awaitingHuman.map((d) => d.id)).toEqual(["D1"]);
      expect(w2.ready.map((d) => d.id)).toEqual(["D2"]);

      const handoff = writeCleanRoomHandoff(c2, { waveIndex: 2, gitHead: "abc1234" });
      expect(handoff.content.length).toBeLessThanOrEqual(1500);
      expect(handoff.filePath && existsSync(handoff.filePath)).toBe(true);
      expect(readFileSync(handoff.filePath!, "utf8")).toContain("dec_1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("5. AutopilotEngine：Clean-Room 接力完工 + 客观增量看门狗防空烧 + ScopedLease 租约 + 防休眠开关", async () => {
    const dir = makeTempDir("autopilot");
    try {
      const home = join(dir, "home");
      const ws = join(dir, "ws");
      mkdirSync(home, { recursive: true });
      mkdirSync(ws, { recursive: true });
      writeFileSync(join(ws, "a.md"), "成品 A 内容完整".repeat(20));
      writeFileSync(join(ws, "b.md"), "成品 B 内容完整".repeat(20));

      const missions = new MissionContractStore(home);
      const c = missions.init({
        sessionId: "s-ap-ok",
        title: "过夜自动交付",
        goal: "自动完成两项交付",
        domain: "general",
        workspaceDir: ws,
        deliverables: [
          { id: "D1", title: "产出 A", ownedPaths: ["a.md"] },
          { id: "D2", title: "产出 B", dependsOn: ["D1"], ownedPaths: ["b.md"] },
        ],
      });

      const powerEvents: boolean[] = [];
      const seenCleanSids: string[] = [];
      const ap = new AutopilotEngine({
        missions,
        onPowerLockChange: (active) => powerEvents.push(active),
        executeWave: async (wave) => {
          seenCleanSids.push(wave.cleanSessionId);
          const target = wave.deliverables[0]!;
          missions.applyEvaluations(wave.rootSessionId, [{ id: target.id, passes: true, evidence: `${target.id} OK` }], { workspaceDir: ws });
          return { ok: true, summary: `${target.id} done` };
        },
      });

      const lease = ap.grantLease({ missionId: c.missionId, allowedRoots: [ws] });
      expect(isPathWithinScopedLease(lease, join(ws, "a.md"))).toBe(true);
      expect(isPathWithinScopedLease(lease, "/etc/passwd")).toBe(false);

      // 验证 ConsentCenter 范围租约自动放行租约内写文件，越界仍拦截
      const consent = new ConsentCenter(home);
      consent.setScopedLeaseChecker((cap, p) => Boolean(p && cap === "fs" && isPathWithinScopedLease(lease, p)));
      const inRoot = await consent.requestFsWrite("bot1", join(ws, "sub"), "写入工作区");
      const outRoot = await consent.requestFsWrite("bot1", "/tmp/outside-dir", "写入越界目录");
      expect(inRoot.granted).toBe(true);
      expect(outRoot.granted).toBe(false);

      ap.start({ rootSessionId: "s-ap-ok", botId: "bot1", workspaceDir: ws, maxWaves: 6, backoffBaseMs: 10 });
      const doneState = await ap.waitForCompletion(c.missionId);
      expect(doneState?.status).toBe("completed");
      expect(seenCleanSids.length).toBe(2);
      expect(seenCleanSids[0]).not.toBe(seenCleanSids[1]); // 每波次独立 Clean-Room 会话
      expect(powerEvents[0]).toBe(true);
      expect(powerEvents[powerEvents.length - 1]).toBe(false);
      expect(doneState?.deliverySummary).toContain("全部交付翻绿完成");

      // 看门狗防空烧测试：连续 2 波次 0 客观进展 → 自动 escalateMode 后优雅驻停 parked_stalled
      const cStall = missions.init({
        sessionId: "s-ap-stall",
        title: "僵死防空烧测试",
        goal: "验证 0 增量驻停",
        domain: "general",
        workspaceDir: ws,
        deliverables: [{ id: "S1", title: "卡住的项", ownedPaths: ["a.md"] }],
      });
      const escalations: boolean[] = [];
      const apStall = new AutopilotEngine({
        missions,
        executeWave: async (w) => {
          escalations.push(w.escalateMode);
          return { ok: true, summary: "空转无产出" };
        },
      });
      apStall.start({ rootSessionId: "s-ap-stall", botId: "bot1", workspaceDir: ws, maxWaves: 6, backoffBaseMs: 10 });
      const stalled = await apStall.waitForCompletion(cStall.missionId);
      expect(stalled?.status).toBe("parked_stalled");
      expect(escalations).toEqual([false, true]); // 第 2 波次自动策略升级，之后优雅驻停
      expect(stalled?.parkReason).toContain("客观推进看门狗触发");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("6. 活组织架构师 v5（单最优方案 + 契约草案 + 能力自动绑定 + refine 保留）与 OrgOptimizer 自进化诊断", () => {
    const payload = {
      domainLabel: "内容增长全案",
      recommendedTier: "lite",
      rationale: "2 人核心 + 1 独立合规终审，复用本机技能",
      variant: {
        tier: "lite",
        title: "增长铁三角",
        executionHorizon: "long_running",
        departments: [{ name: "增长部", mission: "产出爆款内容" }],
        members: [
          { name: "增长总控", role: "项目统筹", section: "增长部", roleKind: "coordinator", isMaster: true, basePrompt: "统筹推进" },
          { name: "视觉文案主力", role: "视觉排版与内容", section: "增长部", roleKind: "producer", basePrompt: "负责视觉海报排版与种草" },
          { name: "合规终审官", role: "合规审计", section: "风控部", roleKind: "evaluator", boundary: { readOnlyBoundary: true, consentMode: "ask", computer: "off" } },
        ],
        initialContract: {
          title: "秋季上新交付包",
          goal: "完成调研与合规定稿",
          domain: "commerce",
          deliverables: [
            { id: "D1", title: "竞品简报", kind: "research", rubric: ["含定价对比"] },
            { id: "D2", title: "合规种草稿", kind: "artifact", dependsOn: ["D1"], rubric: ["零违禁词"] },
          ],
        },
      },
    };
    const norm = normalizeAiArchitectPayload(payload, {
      scenario: "秋季上新全案",
      providerId: "p1",
      providerName: "Cursor",
      modelLabel: "cursor",
      env: {
        skills: [{ key: "ui-ux-pro-max", name: "视觉排版规范", description: "视觉海报排版与布局美学" }],
      },
    });
    expect(norm).not.toBeNull();
    expect(norm!.variants.length).toBe(1);
    const v = norm!.variants[0]!;
    expect(v.executionHorizon).toBe("long_running");
    expect(v.initialContract?.deliverables.length).toBe(2);
    expect(v.members[1]?.boundSkills).toContain("ui-ux-pro-max");

    // refine 补丁保留并更新 roleKind + activationTags
    const refined = applyAiRefinePayload(v, {
      patch: {
        upsertMembers: [{ targetName: "视觉文案主力", roleKind: "specialist", activationTags: ["海报", "视觉"] }],
      },
    });
    expect(refined?.members[1]?.roleKind).toBe("specialist");
    expect(refined?.members[1]?.activationTags).toEqual(["海报", "视觉"]);

    // OrgOptimizer 自进化诊断
    const health = analyzeOrgHealth(
      [
        { id: "b1", name: "红队审阅官", role: "合规审计", persona: "", providerId: "p", systemPrompt: "", petEnabled: false, createdAt: 1, readOnlyBoundary: false, computer: "host" },
        { id: "b2", name: "音视频权限专员", role: "媒体与隐私工程专家", persona: "", providerId: "p", systemPrompt: "", petEnabled: false, createdAt: 1 },
        { id: "b3", name: "核心执行手", role: "研发", persona: "", providerId: "p", systemPrompt: "", petEnabled: false, createdAt: 1, roleKind: "producer" },
      ] as Bot[],
      [{ botId: "b3", productiveCalls: 2, coordCalls: 1, productiveMs: 2000, coordMs: 100, specialistSkips: 0, stuckTriggers: 0, timeoutCount: 0, permissionBlocks: 4 }],
    );
    expect(health.suggestions.some((s) => s.kind === "tighten_evaluator" && s.targetBotId === "b1")).toBe(true);
    expect(health.suggestions.some((s) => s.kind === "convert_dormant" && s.targetBotId === "b2")).toBe(true);
    expect(health.suggestions.some((s) => s.kind === "reduce_permission_friction" && s.targetBotId === "b3")).toBe(true);
  });

  test("7. 全树穿透 ROI 汇总 + human.decision 一等公民工具 + 拍板回调解除挂起", async () => {
    // 7a. 全树穿透 ROI 汇总：总控委派后吸收子执行岗真实产出时长
    const parentTracker = new TurnRoiTracker();
    parentTracker.record("bot.ask", { to: "主力" }, 60_000);
    expect(parentTracker.snapshot().productivePct).toBe(0);
    parentTracker.recordChildRollup({ productiveMs: 55_000, productiveCalls: 3 });
    expect(parentTracker.snapshot().productivePct).toBeGreaterThanOrEqual(85);
    expect(parentTracker.snapshot().rollupProductiveMs).toBe(55_000);

    // 7b. BotRuntime 端到端调用 human.decision 写入收件箱并挂起交付项，resolve 后自动解除挂起
    const dir = makeTempDir("rt-dec");
    try {
      const home = join(dir, "home");
      const ws = join(dir, "ws");
      mkdirSync(home, { recursive: true });
      mkdirSync(ws, { recursive: true });
      const store = new Store(home);
      let turn = 0;
      class MockProviders extends ProviderCenter {
        override async streamComplete(_p: any, req: any): Promise<any> {
          turn++;
          if (turn === 1) {
            return {
              text: "",
              content: [
                {
                  type: "tool_call",
                  callId: "c1",
                  tool: "mission.init",
                  args: {
                    title: "宣传口径决策测试",
                    goal: "测试异步拍板",
                    domain: "commerce",
                    workspaceDir: ws,
                    deliverables: [
                      { id: "D1", title: "主标题口径", ownedPaths: ["copy.md"] },
                      { id: "D2", title: "内部简报", ownedPaths: ["brief.md"] },
                    ],
                  },
                },
                {
                  type: "tool_call",
                  callId: "c2",
                  tool: "human.decision",
                  args: {
                    title: "是否保留「续命杯」标题",
                    context: "合规官标为中危",
                    deliverableId: "D1",
                    options: [
                      { id: "A", label: "改为秋日低甜杯" },
                      { id: "B", label: "仅探店口吻保留" },
                    ],
                  },
                },
              ],
            };
          }
          const txt = "已发起异步拍板卡片并挂起 D1，先继续推进 D2。";
          req._onChunk?.({ type: "text", text: txt });
          return { text: txt, content: [{ type: "text", text: txt }] };
        }
      }
      const providers = new MockProviders(store);
      providers.addProvider({ kind: "openai-compat", toolMode: "native", name: "Mock", baseUrl: "https://fake/v1", apiKey: "k", model: "m", isDefault: true });

      const bot: Bot = {
        id: "bot-lead",
        name: "总控官",
        role: "协调",
        persona: "稳健",
        providerId: "",
        systemPrompt: "你是总控官",
        petEnabled: false,
        createdAt: 1,
        isMaster: true,
        roleKind: "coordinator",
        agentCwd: ws,
      };
      store.saveBot(bot);

      const decisions = new DecisionInboxStore(home);
      let createdNotified = 0;
      const rt = new BotRuntime({
        store,
        providers,
        memory: new MemorySystem(home),
        skills: new SkillRegistry(join(home, "skills")),
        workspaceRoot: ws,
        harnessHome: home,
        decisions,
        onDecisionCreated: () => { createdNotified++; },
      });

      const res = await rt.handleStream({ bot, from: "user", text: "测试拍板", sessionId: "s-dec-1", history: [] }, { onBlock: () => {} });
      expect(res.text).toContain("D1");
      expect(createdNotified).toBe(1);

      const pending = decisions.list({ status: "pending", sessionId: "s-dec-1" });
      expect(pending.length).toBe(1);
      expect(pending[0]!.deliverableId).toBe("D1");

      const contractBefore = rt.getMissionStore()!.get("s-dec-1", ws)!;
      expect(contractBefore.deliverables[0]!.awaitingDecisionId).toBe(pending[0]!.id);

      // 模拟用户在异步拍板收件箱点选 A → 解除 D1 挂起
      const resolved = decisions.resolve(pending[0]!.id, "A", "走稳妥口径");
      expect(resolved?.status).toBe("resolved");
      rt.getMissionStore()!.clearAwaitingDecision("s-dec-1", pending[0]!.id, "A: 改为秋日低甜杯", ws);
      const contractAfter = rt.getMissionStore()!.get("s-dec-1", ws)!;
      expect(contractAfter.deliverables[0]!.awaitingDecisionId).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
