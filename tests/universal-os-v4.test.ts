import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractStreamSessionId, sanitizeCliArgs, streamCliArgs } from "../core/adapters/cli";
import { BotRuntime } from "../core/bot-runtime";
import { offloadLargeOutput } from "../core/context-offload";
import { TurnRoiTracker, checkPrematureCompletion, checkSpecialistActivation } from "../core/execution-guard";
import { IssueBoard } from "../core/issue-board";
import { MemorySystem } from "../core/memory-system";
import { matchMicroagents, saveMicroagent } from "../core/microagents";
import { MissionContractStore, formatMissionAnchor, projectContractToTodoSteps } from "../core/mission-contract";
import { ProviderCenter } from "../core/provider-center";
import { SkillRegistry } from "../core/skill-registry";
import { Store } from "../core/store";
import { StuckDetector } from "../core/stuck-detector";
import type { Bot } from "../core/types";
import { detectCodingVerifyCommands, runVerifyPipeline } from "../core/verify-pipeline";

describe("Harness Bot v4 通用多智能体操作系统内核回归测试", () => {
  test("1. CLI NUL 字节防崩净化 + Clean-Exit 自适应 --resume 参数与会话号提取", () => {
    const dirty = ["hello\0world", "normal", "a\0b\0c"];
    expect(sanitizeCliArgs(dirty)).toEqual(["helloworld", "normal", "abc"]);
    expect(streamCliArgs("cursor", "继续", undefined, "sonnet", "ses-123")).toContain("--resume");
    expect(streamCliArgs("cursor", "继续", undefined, "sonnet", "ses-123")).toContain("ses-123");
    expect(streamCliArgs("agy", "继续", undefined, undefined, "conv-9")).toContain("--resume");
    expect(extractStreamSessionId(JSON.stringify({ type: "system", session_id: "cur-888" }))).toBe("cur-888");
    expect(extractStreamSessionId(JSON.stringify({ event: "init", conversation_id: "agy-777" }))).toBe("agy-777");
  });

  test("2. OpenHands 5 模式 StuckDetector 精准识别全 5 类卡死与空转", () => {
    // 1) repeating_action_observation
    const d1 = new StuckDetector();
    for (let i = 0; i < 4; i++) d1.recordTool("fs.list", { path: "/a" }, "empty", false);
    expect(d1.check()).toMatchObject({ stuck: true, pattern: "repeating_action_observation" });

    // 2) repeating_error
    const d2 = new StuckDetector();
    for (let i = 0; i < 3; i++) d2.recordTool("bash.run", { command: `cmd${i}` }, "❌ exit 1", true);
    expect(d2.check()).toMatchObject({ stuck: true, pattern: "repeating_error" });

    // 3) monologue
    const d3 = new StuckDetector();
    for (let i = 0; i < 3; i++) d3.recordMonologue("我正在考虑下一步");
    expect(d3.check()).toMatchObject({ stuck: true, pattern: "monologue" });

    // 4) alternating_loop (A -> B -> A -> B -> A -> B)
    const d4 = new StuckDetector();
    for (let i = 0; i < 3; i++) {
      d4.recordTool("fs.read", { path: "a.ts" }, "content a", false);
      d4.recordTool("fs.read", { path: "b.ts" }, "content b", false);
    }
    expect(d4.check()).toMatchObject({ stuck: true, pattern: "alternating_loop" });

    // 5) context_overflow
    const d5 = new StuckDetector();
    d5.recordContextError("maximum context length exceeded");
    d5.recordContextError("token limit exceeded");
    expect(d5.check()).toMatchObject({ stuck: true, pattern: "context_overflow" });
  });

  test("3. Manus Context Offloading：大输出无损落盘并保留头尾摘要与文件指针", () => {
    const ws = mkdtempSync(join(tmpdir(), "harness-offload-"));
    const huge = `HEAD_MARKER_123\n${"竞品调研原始数据条目。\n".repeat(700)}TAIL_MARKER_999`;
    const res = offloadLargeOutput(huge, { workspaceRoot: ws, sessionId: "s-off-1", toolName: "web.fetch" });
    expect(res.offloaded).toBe(true);
    expect(res.filePath).toBeTruthy();
    expect(existsSync(res.filePath!)).toBe(true);
    expect(readFileSync(res.filePath!, "utf8")).toBe(huge);
    expect(res.text).toContain("HEAD_MARKER_123");
    expect(res.text).toContain("TAIL_MARKER_999");
    expect(res.text).toContain("Context Offload");
  });

  test("4. 通用 MissionContract（Default-FAIL + 自动投影 Todo + keep_first 锚点）+ 0ms Microagents", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-mission-"));
    const store = new MissionContractStore(home);
    const c = store.init({
      sessionId: "s-research-1",
      title: "2026 跨境宠物智能硬件选品研报",
      goal: "输出 3 款高毛利蓝海 SKU 及竞品定价与合规清单",
      domain: "research",
      deliverables: [
        { id: "D1", title: "竞品数据表与价格带分析", kind: "research", acceptanceCriteria: ["含至少 5 个真实竞品链接"] },
        { id: "D2", title: "合规风险与最终推荐报告", kind: "artifact", acceptanceCriteria: ["明确认证与利润测算"] },
      ],
    });
    expect(c.deliverables.every((d) => d.passes === false)).toBe(true);
    expect(projectContractToTodoSteps(c)[0]!.status).toBe("in_progress");
    expect(formatMissionAnchor(c)).toContain("0/2 已通过");

    const evaled = store.applyEvaluations("s-research-1", [{ id: "D1", passes: true, evidence: "report-d1.md" }])!;
    expect(evaled.deliverables[0]!.passes).toBe(true);
    expect(evaled.deliverables[1]!.passes).toBe(false);
    expect(projectContractToTodoSteps(evaled)[0]!.status).toBe("done");

    // 0ms Microagents：同时支持内置与自定义保存的行业微专家胶囊
    saveMicroagent(home, {
      id: "custom-finance",
      name: "跨境税务合规胶囊",
      domain: "commerce",
      triggers: ["VAT", "欧代", "CE认证"],
      rules: "出口欧盟硬件必须核查 CE/RoHS 与 VAT 注册号。",
    });
    const m1 = matchMicroagents({ text: "请帮我分析这份跨境合同的违约金与 VAT 税务风险", harnessHome: home });
    expect(m1.matched.some((m) => m.id === "legal-compliance")).toBe(true);
    expect(m1.matched.some((m) => m.id === "custom-finance")).toBe(true);
    expect(m1.promptBlock).toContain("触发式领域微专家规范");
  });

  test("5. 通用 L0→L1→L2 VerifyPipeline（非代码文档/调研核验 + 多语言栈自动探测）", async () => {
    const root = mkdtempSync(join(tmpdir(), "harness-verify-"));
    const home = join(root, "home");
    const ws = join(root, "docs");
    mkdirSync(ws, { recursive: true });
    const store = new MissionContractStore(home);

    const reportPath = join(ws, "market.md");
    writeFileSync(reportPath, "# 选品研报\n目前数据 TODO 待补充\n", "utf8");
    const c = store.init({
      sessionId: "s-vf-1",
      title: "选品研报",
      goal: "输出有来源的选品研报",
      domain: "research",
      workspaceDir: ws,
      deliverables: [{ id: "D1", title: "市场分析", kind: "research", ownedPaths: ["market.md"] }],
    });

    const bad = await runVerifyPipeline({ contract: c, workspaceDir: ws, domain: "research" });
    expect(bad.l0.ok).toBe(true);
    expect(bad.l1?.ok).toBe(false);
    expect(bad.topErrors.join("\n")).toContain("占位词");

    writeFileSync(reportPath, `# 选品研报\n${"核心市场规模与毛利测算数据说明。".repeat(20)}\n数据来源：https://example.com/report-2026 [1]\n`, "utf8");
    const good = await runVerifyPipeline({ contract: c, workspaceDir: ws, domain: "research" });
    expect(good.ok).toBe(true);
    expect(good.highestLevelPassed).toBe("L1");

    // 验证代码工程自动栈探测
    const swiftDir = join(root, "swift-proj");
    mkdirSync(swiftDir, { recursive: true });
    writeFileSync(join(swiftDir, "Package.swift"), "// swift-tools-version: 5.9\n", "utf8");
    expect(detectCodingVerifyCommands(swiftDir)).toMatchObject({ stack: "swiftpm", l0: "swift build", l1: "swift test" });
  });

  test("6. Paperclip 原子任务认领（409 Conflict 防双写）+ ExecutionGuard 专岗门禁/ROI/Stop门禁", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-paperclip-"));
    const board = new IssueBoard(home);
    const iss = board.create({ title: "竞品价格采集", assigneeBotId: "b1", status: "todo" });

    const r1 = board.checkout(iss.id, { botId: "b1", runId: "run-A" });
    expect(r1.ok).toBe(true);
    const r2 = board.checkout(iss.id, { botId: "b2", runId: "run-B" });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.status).toBe(409);

    expect(board.releaseCheckout(iss.id, "run-A")).toBe(true);
    const r3 = board.checkout(iss.id, { botId: "b2", runId: "run-B" });
    expect(r3.ok).toBe(true);

    // 专岗 activationTags 门禁：纯离线清单严禁唤醒音视频权限专员
    const avBot: Bot = {
      id: "av",
      name: "音视频权限专员",
      role: "媒体与隐私工程专家",
      persona: "",
      providerId: "",
      petEnabled: false,
      createdAt: Date.now(),
    };
    expect(checkSpecialistActivation(avBot, "请审查 ClearCue 纯离线文本清单的空态文案").allowed).toBe(false);
    expect(checkSpecialistActivation(avBot, "请审查相机与麦克风 AVCaptureDevice 权限弹窗").allowed).toBe(true);

    // ROI 反空转拦截
    const roi = new TurnRoiTracker();
    for (let i = 0; i < 5; i++) roi.record("bot.ask", {}, 1000);
    expect(roi.checkBeforeTool("group.send", { mode: "discuss" }).block).toContain("ROI 反空转拦截");
    expect(roi.snapshot().productivePct).toBe(0);

    // Stop 提前宣称完工门禁
    const mStore = new MissionContractStore(home);
    const mc = mStore.init({
      sessionId: "s-stop",
      title: "交付测试",
      goal: "全部通过",
      deliverables: [{ id: "D1", title: "报告定稿" }],
    });
    expect(checkPrematureCompletion(mc, "太好了，所有任务已全部完成！").blocked).toBe(true);
    expect(checkPrematureCompletion(mc, "目前 D1 仍在推进中，预计下一步验收。").blocked).toBe(false);
  });

  test("7. BotRuntime 端到端闭环：专岗门禁 0ms 跳过 + group.send 默认 notify + group.compile_to_mission", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-v4-e2e-"));
    const workspace = join(home, "workspace");
    mkdirSync(workspace, { recursive: true });
    const store = new Store(home);
    const master: Bot = { id: "m", name: "总控", role: "总控", isMaster: true, persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    const avBot: Bot = { id: "av", name: "音视频权限专员", role: "媒体与隐私专家", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    store.saveBot(master);
    store.saveBot(avBot);

    let askCalled = 0;
    const groupCalls: Array<{ mode?: string; message: string }> = [];
    let step = 0;

    class MockProviders extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        step++;
        if (step === 1) {
          return {
            text: "",
            content: [
              { type: "tool_call", callId: "c-av", tool: "bot.ask", args: { to: "音视频权限专员", message: "核查纯离线文本清单空态按钮" } },
              { type: "tool_call", callId: "c-grp", tool: "group.send", args: { group: "交付群", message: "里程碑 1 已推进" } },
              { type: "tool_call", callId: "c-comp", tool: "group.compile_to_mission", args: { group: "交付群" } },
            ],
          };
        }
        const txt = "已完成契约编译，并已自动跳过无关的音视频专员。";
        req._onChunk?.({ type: "text", text: txt });
        return { text: txt, content: [{ type: "text", text: txt }] };
      }
    }

    const providers = new MockProviders(store);
    providers.addProvider({ kind: "openai-compat", toolMode: "native", name: "mock", baseUrl: "https://fake/v1", apiKey: "x", model: "m", isDefault: true });

    const rt = new BotRuntime({
      store,
      providers,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
      harnessHome: home,
      workspaceRoot: workspace,
      askBot: async () => {
        askCalled++;
        return "不应被调用";
      },
      groupPost: async (_from, grp, msg, _sig, opts) => {
        groupCalls.push({ mode: opts?.mode, message: msg });
        return { ok: true, group: grp, replies: [], reason: "0ms notify", mode: opts?.mode };
      },
      getGroupDecisions: () => ({
        groupId: "g1",
        groupName: "交付群",
        decisions: ["输出跨境选品对比表", "补充欧盟 CE 合规清单"],
      }),
    });

    await rt.handleStream({ bot: master, from: "user", text: "推进交付", sessionId: "s-v4-e2e" }, { onBlock: () => {} });

    // 音视频专员被 0ms 物理拦截，未真实唤醒
    expect(askCalled).toBe(0);
    // group.send 默认走 0ms notify
    expect(groupCalls).toEqual([{ mode: "notify", message: "里程碑 1 已推进" }]);
    // 群决议成功编译为通用 MissionContract 并自动投影到 TodoLedger
    const contract = rt.getMissionStore()?.get("s-v4-e2e");
    expect(contract?.deliverables).toHaveLength(2);
    expect(rt.getTodoLedger().get("s-v4-e2e")?.steps).toHaveLength(2);

    store.close();
  });
});
