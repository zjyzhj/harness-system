import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trimSystemPromptForCli } from "../core/adapters/cli";
import { BotRuntime } from "../core/bot-runtime";
import { FileCheckpointStore } from "../core/file-checkpoint";
import { IssueBoard } from "../core/issue-board";
import { MemorySystem } from "../core/memory-system";
import { ProviderCenter } from "../core/provider-center";
import { captureRepoPreSnapshot, recordRepoPostCheckpoints } from "../core/repo-checkpoint";
import { DurableRunJournal } from "../core/run-journal";
import { SkillRegistry } from "../core/skill-registry";
import { Store } from "../core/store";
import type { Bot } from "../core/types";

describe("Bot 全链路 10 大闭环回归测试", () => {
  test("闭环 #3：外部 CLI / SDK Git 改动快照自动录入 FileCheckpointStore 并支持一键精准撤销", async () => {
    const root = mkdtempSync(join(tmpdir(), "harness-repo-cp-"));
    const repo = join(root, "demo-repo");
    const home = join(root, "home");
    mkdirSync(repo, { recursive: true });
    mkdirSync(home, { recursive: true });

    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
    git("init");
    git("config", "user.name", "Harness Test");
    git("config", "user.email", "test@harness.local");
    writeFileSync(join(repo, "app.ts"), "export const version = 1;\n", "utf8");
    git("add", ".");
    git("commit", "-m", "init");

    const pre = await captureRepoPreSnapshot(repo);
    expect(pre).not.toBeNull();

    // 模拟外部 CLI 修改已跟踪文件 + 新建代码文件 + 生成应过滤的 node_modules 产物
    writeFileSync(join(repo, "app.ts"), "export const version = 2;\nexport const ready = true;\n", "utf8");
    writeFileSync(join(repo, "feature.ts"), "export const feature = 'clearcue';\n", "utf8");
    mkdirSync(join(repo, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(repo, "node_modules", "pkg", "index.js"), "module.exports = 1;\n", "utf8");

    const checkpoints = new FileCheckpointStore(home);
    const batch = await recordRepoPostCheckpoints(repo, pre, checkpoints, {
      tool: "cli.agent:opencode-sdk",
      botId: "b-ios",
      sessionId: "s-cp-1",
    });

    const paths = batch.recorded.map((c) => c.path);
    expect(paths).toContain(join(repo, "app.ts"));
    expect(paths).toContain(join(repo, "feature.ts"));
    expect(paths.some((p) => p.includes("node_modules"))).toBe(false);

    // 验证一键撤销精准还原被外部 CLI 改动的文件
    const appCp = batch.recorded.find((c) => c.path === join(repo, "app.ts"))!;
    const undoRes = checkpoints.undo(appCp.id);
    expect(undoRes.ok).toBe(true);
    expect(readFileSync(join(repo, "app.ts"), "utf8")).toBe("export const version = 1;\n");
  });

  test("闭环 #4：DurableRunJournal 同 callId 流式进度刷新绝不刷盘洗空 40 步历史缓冲", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-journal-dedup-"));
    const journal = new DurableRunJournal(home, 99999);
    const run = journal.startRun({ kind: "chat", botId: "b1", sessionId: "s1", prompt: "长任务测试" });

    for (let i = 0; i < 30; i++) {
      journal.recordStep(run.runId, { phase: "tool", tool: "bot.ask", callId: "call-1", status: "running", summary: `进度 ${i}` });
    }
    journal.recordStep(run.runId, { phase: "tool", tool: "bot.ask", callId: "call-1", status: "ok", summary: "已完成委派" });
    journal.recordStep(run.runId, { phase: "tool", tool: "cli.agent", callId: "call-2", status: "running", summary: "开始编译" });

    // 模拟崩溃重启（不同 PID 加载）
    const reopened = new DurableRunJournal(home, 100000);
    const interrupted = reopened.listInterrupted();
    expect(interrupted).toHaveLength(1);
    const steps = interrupted[0]!.steps;
    // started + call-1(已原地升级为 ok) + call-2(running) = 仅 3 条有效步骤，而不是 32 条垃圾
    expect(steps).toHaveLength(3);
    expect(steps[1]!.callId).toBe("call-1");
    expect(steps[1]!.status).toBe("ok");
    expect(steps[2]!.callId).toBe("call-2");
  });

  test("闭环 #7：trimSystemPromptForCli 按优先级保底核心红线与工具契约，绝不拦腰截断", () => {
    const bigStatus = `【软件现状】\n${"状态快照行\n".repeat(5000)}`;
    const bigTeam = `【团队】\n${"- 成员：测试岗\n".repeat(2500)}`;
    const core = [
      "【核心职责边界】严守 iOS 架构与 AppStore 规范",
      "【严禁越界红线】严禁在未过审前跳过红队放行",
      bigTeam,
      bigStatus,
      "【可用工具与技能】cli.agent / bot.ask / todo.write / issue.update",
      "【交互原则】严格基于工具真实结果作答",
    ].join("\n");

    expect(core.length).toBeGreaterThan(35_000);
    const trimmed = trimSystemPromptForCli(core, "cursor");
    expect(trimmed.length).toBeLessThanOrEqual(32_000);
    expect(trimmed).toContain("【核心职责边界】严守 iOS 架构与 AppStore 规范");
    expect(trimmed).toContain("【严禁越界红线】严禁在未过审前跳过红队放行");
    expect(trimmed).toContain("【可用工具与技能】cli.agent / bot.ask / todo.write / issue.update");
    expect(trimmed).toContain("【交互原则】严格基于工具真实结果作答");
  });

  test("闭环 #6 + #8 + #10：bot.broadcast 强感知、todo/issue 验证硬门禁、长回执零截断自动归档", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-closure-rt-"));
    const workspace = join(home, "workspace");
    mkdirSync(workspace, { recursive: true });
    const store = new Store(home);
    const board = new IssueBoard(home);

    const master: Bot = { id: "m1", name: "主控", role: "总控", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    const peerA: Bot = { id: "p1", name: "设计A", role: "设计", section: "产品部", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    const peerB: Bot = { id: "p2", name: "审计B", role: "审计", section: "产品部", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    store.saveBot(master);
    store.saveBot(peerA);
    store.saveBot(peerB);

    // 预建一条已历经 3 轮审阅仍未通过的任务单（验证执行岗不能再靠 reviewRound >= 2 绕过审阅）
    const iss = board.create({
      title: "ClearCue 核心页",
      assigneeBotId: master.id,
      reviewerBotId: peerB.id,
      status: "in_progress",
    });
    board.update(iss.id, { reviewRound: 3 });

    const longReply = `# 完整设计规格\n${"核心交互细节内容段落。".repeat(600)}\n尾部关键结论：MUST_KEEP_TAIL_VERDICT`;
    const broadcastProgress: string[] = [];
    const seenPayloads: string[] = [];
    let callNum = 0;

    class MockProviders extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        callNum++;
        seenPayloads.push(JSON.stringify({ tail: req.tail }));
        if (callNum === 1) {
          // 1) 触发 bot.broadcast（1 成功 + 1 取消）+ bot.ask（超长 6000+ 字触发归档）+ 故意失败的 bash.run
          return {
            text: "",
            content: [
              { type: "tool_call", callId: "c-bc", tool: "bot.broadcast", args: { section: "产品部", message: "请评审方案" } },
              { type: "tool_call", callId: "c-long", tool: "bot.ask", args: { to: "设计A", message: "输出完整设计规格" } },
              { type: "tool_call", callId: "c-fail-bash", tool: "bash.run", args: { command: "false" } },
            ],
          };
        }
        if (callNum === 2) {
          // 2) 在 bash.run 失败后，故意企图虚标“编译与测试验收”为 done，并企图绕过审阅官把任务单标 done
          return {
            text: "",
            content: [
              {
                type: "tool_call",
                callId: "c-todo-fake",
                tool: "todo.write",
                args: { title: "验收", steps: [{ id: "v1", title: "编译与测试验收", status: "done" }] },
              },
              {
                type: "tool_call",
                callId: "c-iss-bypass",
                tool: "issue.update",
                args: { id: iss.id, status: "done" },
              },
            ],
          };
        }
        if (callNum === 3) {
          // 3) 真正跑绿一次 bash.run
          return {
            text: "",
            content: [{ type: "tool_call", callId: "c-ok-bash", tool: "bash.run", args: { command: "true" } }],
          };
        }
        if (callNum === 4) {
          // 4) 跑绿后再标“编译与测试验收”为 done，应放行
          return {
            text: "",
            content: [
              {
                type: "tool_call",
                callId: "c-todo-real",
                tool: "todo.write",
                args: { title: "验收", steps: [{ id: "v1", title: "编译与测试验收", status: "done" }] },
              },
            ],
          };
        }
        const finalText = "全部闭环验证完成。";
        req._onChunk?.({ type: "text", text: finalText });
        return { text: finalText, content: [{ type: "text", text: finalText }] };
      }
    }

    const providers = new MockProviders(store);
    providers.addProvider({
      kind: "openai-compat",
      toolMode: "native",
      name: "mock",
      baseUrl: "https://fake/v1",
      apiKey: "x",
      model: "m",
      isDefault: true,
    });

    const mockExecutor: any = {
      run: async (_tool: string, args: Record<string, unknown>) => {
        if (args.command === "false") return { output: "❌ 命令退出码 1：编译失败" };
        return { output: "BUILD SUCCEEDED" };
      },
    };

    const rt = new BotRuntime({
      store,
      providers,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
      issues: board,
      executor: mockExecutor,
      workspaceRoot: workspace,
      askBot: async (_from, target, message, _d, _sid, _sig, _chain, onProgress) => {
        onProgress?.(`正在处理 ${target}`);
        if (message.includes("完整设计规格")) return `设计A 回复：${longReply}`;
        if (target === "审计B") return "审计B 回复：（已取消）";
        return "设计A 回复：方案结构合理";
      },
    });

    const cardResults: Record<string, string> = {};
    await rt.handleStream(
      { bot: master, from: "user", text: "跑闭环", sessionId: "s-closure-1" },
      {
        onBlock: (b) => {
          if (b.type === "tool_call" && b.callId === "c-bc" && b.status === "running" && b.result) {
            broadcastProgress.push(b.result);
          }
          if (b.type === "tool_call" && (b.status === "ok" || b.status === "error") && b.callId) {
            cardResults[b.callId] = String(b.result ?? "");
          }
        },
      },
    );

    // 验证闭环 #6：bot.broadcast 有实时进度 + 明确指出失败/中断成员与强感知提醒
    expect(broadcastProgress.some((p) => p.includes("[@设计A]") || p.includes("[@审计B]"))).toBe(true);
    expect(cardResults["c-bc"]).toContain("成功 1/2");
    expect(cardResults["c-bc"]).toContain("@审计B");
    expect(cardResults["c-bc"]).toContain("⚠️ 系统强感知提醒");

    // 验证闭环 #10：超长回执保留头尾关键结论 + 落盘完整原件无截断
    expect(cardResults["c-long"]).toContain("MUST_KEEP_TAIL_VERDICT");
    expect(cardResults["c-long"]).toContain("完整交付原件");
    const archiveMatch = cardResults["c-long"]?.match(/已自动归档：([^\s，\]]+\.md)/);
    expect(archiveMatch?.[1]).toBeTruthy();
    expect(existsSync(archiveMatch![1]!)).toBe(true);
    expect(readFileSync(archiveMatch![1]!, "utf8")).toContain("MUST_KEEP_TAIL_VERDICT");

    // 验证闭环 #8a：编译失败后企图虚标 todo.write 为 done 被门禁降回 in_progress
    expect(seenPayloads[2]).toContain("验证门禁拦截");
    expect(seenPayloads[2]).toContain("自动降回 in_progress");

    // 验证闭环 #8b：执行岗企图绕过未批准的独立审阅官标 done 被拦截并升级转人工终审
    expect(cardResults["c-iss-bypass"]).toContain("门禁拦截");
    const updatedIss = board.get(iss.id)!;
    expect(updatedIss.status).toBe("in_review");
    expect(updatedIss.requireReview).toBe(true);

    // 验证闭环 #8c：真正跑绿 bash.run 后再次标 done 成功放行
    const finalPlan = rt.getTodoLedger().get("s-closure-1")!;
    expect(finalPlan.steps[0]?.status).toBe("done");

    store.close();
  });
});
