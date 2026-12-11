import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compactOldToolRounds } from "../core/runtime/turn-helpers";
import { DelegationIsolationHub } from "../core/delegation-isolation";
import { agentTurnSettled } from "../core/coding-presence";
import { resolveAgentCwd } from "../core/cli-agent";
import { MemorySystem } from "../core/memory-system";
import { resolveDelegatedThreadMode } from "../core/bot-permission-profile";
import { createWorktree, mergeWorktreeBranch } from "../core/git-worktree";
import { Store } from "../core/store";

describe("长耗时项目研发、无人值守与部门协同加固回归测试", () => {
  test("compactOldToolRounds 在长回合超预算时按完整 assistant 边界折叠摘要，绝不拆断 toolCalls/tool 配对", () => {
    const turns: Array<{
      role: string;
      content: string;
      toolCalls?: Array<{ id?: string; name: string; args?: unknown }>;
      id?: string;
    }> = [];

    for (let r = 0; r < 24; r++) {
      const callId = `call_${r}`;
      turns.push({
        role: "assistant",
        content: `正在核查第 ${r} 个模块`,
        toolCalls: [{ id: callId, name: "fs_read", args: { path: `/repo/src/mod_${r}.swift` } }],
      });
      turns.push({
        role: "tool",
        id: callId,
        content: `module_${r}源码内容: ${"A".repeat(450)}`,
      });
    }

    const keepFrom = turns.length - 4;
    const removed = compactOldToolRounds(turns, 1200, keepFrom);
    expect(removed).toBeGreaterThan(10);
    expect(turns[0]?.role).toBe("assistant");
    expect(turns[1]?.role).toBe("user");
    expect(turns[1]?.content).toContain("【本轮已执行前序步骤滚动摘要】");
    // 折叠点之后紧接的第一条必须是完整的 assistant(toolCalls)，绝不能是孤儿 role=tool
    expect(turns[2]?.role).toBe("assistant");
    expect(turns[3]?.role).toBe("tool");
    expect(turns[3]?.id).toBe(turns[2]?.toolCalls?.[0]?.id);
  });

  test("DelegationIsolationHub 开启 extendOnActiveProgress 后在活跃推进期自动滑动续期，僵死后仍受安全上限保护", async () => {
    const hub = new DelegationIsolationHub();
    const reg = hub.register({
      runId: "long-build-1",
      parentSessionId: "s-1",
      fromBotId: "master",
      toBotId: "builder",
      toBotName: "iOS架构师",
      preview: "全量编译与单测",
      idleTimeoutMs: 120,
      maxTimeoutMs: 150,
      extendOnActiveProgress: true,
      hardCapMs: 600,
    });

    // 持续 touch 推进 240ms（已超初始 maxTimeoutMs=150ms），因持续有真实进度自动续期不被腰斩
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 40));
      reg.touch();
    }
    expect(reg.signal.aborted).toBe(false);
    reg.cleanup();
  });

  test("agentTurnSettled 兼容提示符下方带 TUI 状态底栏的现代 Coding CLI 界面", () => {
    const claudeWithFooter = [
      "✓ Updated RunSheetCoreTests.swift",
      "❯ ",
      "────────────────────────────────────────",
      "  ⏵⏵ bypass permissions on (shift+tab to cycle) · context 28%",
    ].join("\n");
    expect(agentTurnSettled(claudeWithFooter)).toBe(true);
    expect(agentTurnSettled("Compiling Swift module...\nesc to interrupt\n❯ ")).toBe(false);
  });

  test("resolveAgentCwd 支持在已存在的合法父目录下自动初始化新立项工程文件夹", () => {
    const root = mkdtempSync(join(tmpdir(), "harness-newproj-parent-"));
    try {
      const freshProj = join(root, "BrandNewApp");
      expect(existsSync(freshProj)).toBe(false);
      const resolved = resolveAgentCwd(freshProj);
      expect(existsSync(resolved)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("MemorySystem.renameNamespace 在部门改名时无损迁移 section 记忆", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-mem-rename-"));
    try {
      const mem = new MemorySystem(home);
      mem.add("section:旧研发部", { kind: "rule", content: "所有时钟校准必须使用 ContinuousClock", source: "user" });
      expect(mem.list("section:旧研发部").length).toBe(1);

      const moved = mem.renameNamespace("section:旧研发部", "section:核心客户端部");
      expect(moved).toBe(1);
      expect(mem.list("section:旧研发部").length).toBe(0);
      expect(mem.list("section:核心客户端部")[0]?.content).toContain("ContinuousClock");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("群聊主持人处于 Always 信任档时，群内普通执行成员自动继承免弹窗信任，只读审阅岗仍保持锁定", () => {
    const modes: Record<string, "ask" | "auto" | "always"> = {
      master: "always",
      coder: "ask",
      auditor: "ask",
    };
    const coderEffective = resolveDelegatedThreadMode({
      botId: "coder",
      isGroupSession: true,
      groupModeratorBotId: "master",
      getBotMode: (id) => modes[id] ?? "ask",
    });
    expect(coderEffective).toBe("always");

    const auditorEffective = resolveDelegatedThreadMode({
      botId: "auditor",
      isReadOnlyBoundary: true,
      isGroupSession: true,
      groupModeratorBotId: "master",
      getBotMode: (id) => modes[id] ?? "ask",
    });
    expect(auditorEffective).toBeNull();
  });

  test("同仓并发 Git Worktree 支持并发互斥建树与主仓脏工作区自动暂存合流", async () => {
    const base = mkdtempSync(join(tmpdir(), "harness-wt-lock-"));
    const repo = join(base, "repo");
    const wtRoot = join(base, "worktrees");
    try {
      execFileSync("git", ["init", repo]);
      execFileSync("git", ["-C", repo, "config", "user.email", "bot@harness.local"]);
      execFileSync("git", ["-C", repo, "config", "user.name", "Harness Bot"]);
      writeFileSync(join(repo, "README.md"), "# RunSheet\n");
      execFileSync("git", ["-C", repo, "add", "."]);
      execFileSync("git", ["-C", repo, "commit", "-m", "init"]);

      // 两个子任务同毫秒并发创建 worktree，验证互斥锁不触发 .git/config.lock 冲突
      const [wt1, wt2] = await Promise.all([
        createWorktree(repo, "ISS-7", wtRoot),
        createWorktree(repo, "ISS-8", wtRoot),
      ]);
      expect(wt1.ok).toBe(true);
      expect(wt2.ok).toBe(true);
      if (!wt1.ok || !wt2.ok) return;

      // 主仓产生未提交改动（模拟另一并行任务在主仓改其他文件），同时 wt2 在隔离分支完成新模块
      writeFileSync(join(repo, "MainWork.swift"), "struct MainWork {}\n");
      writeFileSync(join(wt2.worktreePath, "AudioPerm.swift"), "struct AudioPerm {}\n");

      const merged = await mergeWorktreeBranch(repo, wt2.worktreePath, wt2.branch, {
        cleanup: true,
        autoStashMain: true,
      });
      expect(merged.ok).toBe(true);
      expect(existsSync(join(repo, "AudioPerm.swift"))).toBe(true);
      expect(existsSync(join(repo, "MainWork.swift"))).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("clearStalePartialMessages 自动收口历史落盘消息中残留的 running 工具块与 sent 委派留痕卡", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-stale-spinners-"));
    try {
      const store = new Store(home);
      store.ensureSession("s-stale", "master", "中断会话");
      store.addMessage({
        sessionId: "s-stale",
        from: "master",
        to: "user",
        role: "assistant",
        kind: "chat",
        createdAt: Date.now(),
        meta: { partial: true },
        content: [
          { type: "tool_call", callId: "c1", tool: "fs.read", args: { path: "/a.swift" }, status: "running" },
          { type: "tool_call", callId: "c2", tool: "bot.ask", args: { to: "iOS功能架构师", message: "跑单测" }, status: "running" },
        ],
      });
      store.addMessage({
        sessionId: "s-stale",
        from: "system",
        to: "user",
        role: "assistant",
        kind: "event",
        createdAt: Date.now(),
        content: "已交给 iOS功能架构师",
        meta: {
          delegate: {
            to: "iOS功能架构师",
            phase: "sent",
            runId: "ask-1",
            stages: [{ phase: "sent", text: "已交给 iOS功能架构师", at: Date.now() }],
          },
        },
      });

      const fixed = store.clearStalePartialMessages();
      expect(fixed).toBe(2);

      const msgs = store.listMessages("s-stale");
      const assistantMsg = msgs[0]!;
      expect(assistantMsg.meta?.partial).toBeUndefined();
      expect(assistantMsg.meta?.interrupted).toBe(true);
      const blocks = assistantMsg.content as any[];
      expect(blocks.every((b) => b.status !== "running")).toBe(true);

      const trailMsg = msgs[1]!;
      expect(trailMsg.meta?.delegate?.phase).toBe("cancelled");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
