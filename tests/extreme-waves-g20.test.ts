import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileCheckpointStore } from "../core/file-checkpoint";
import { createWorktree, mergeWorktreeBranch } from "../core/git-worktree";
import { SqliteSearchIndex, createDataSafetyBackup } from "../core/sqlite-index";
import { DurableRunJournal } from "../core/run-journal";
import { BudgetGovernor } from "../core/budget-governor";
import { DlpGuard } from "../core/dlp-guard";
import { buildSeatbeltProfile, captureWorkspaceSnapshot, restoreWorkspaceSnapshot } from "../core/os-sandbox";
import { SelfEvolveLoop, buildTimeCapsuleTrace } from "../core/self-evolve-loop";
import { HarnessLocalMcpServer } from "../core/mcp-server-bridge";

describe("G20 极限架构与体验升级（Wave 1–4 全链路回归）", () => {
  test("Wave 1：Hunk 级局部撤销仅回滚目标块并保留同文件其他修改 + 按文件净变更聚合", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-w1-hunk-"));
    const cpStore = new FileCheckpointStore(join(dir, "home"));
    const file = join(dir, "sample.ts");

    const base = Array.from({ length: 50 }, (_, i) => `const line_${i + 1} = ${i + 1};`);
    const edited = [...base];
    edited[4] = "const line_5 = 500;";
    edited[44] = "const line_45 = 4500;";

    writeFileSync(file, edited.join("\n"), "utf8");
    const cp = cpStore.capture({
      path: file,
      tool: "fs.edit",
      sessionId: "s-hunk",
      before: base.join("\n"),
      after: edited.join("\n"),
    })!;

    // 仅撤销第 2 个 Hunk（第 45 行），保留第 1 个 Hunk（第 5 行）
    const r = cpStore.revertHunk(cp.id, 1);
    expect(r.ok).toBe(true);
    expect(r.remainingAdded).toBe(1);
    expect(r.remainingRemoved).toBe(1);

    const disk = readFileSync(file, "utf8");
    expect(disk).toContain("const line_5 = 500;");
    expect(disk).toContain("const line_45 = 45;");
    expect(disk).not.toContain("const line_45 = 4500;");

    // 连续编辑同一文件后验证 netBySession 聚合
    await Bun.sleep(5);
    const edited2 = disk.replace("const line_5 = 500;", "const line_5 = 999;");
    writeFileSync(file, edited2, "utf8");
    cpStore.capture({ path: file, tool: "fs.edit", sessionId: "s-hunk", before: disk, after: edited2 });

    const nets = cpStore.netBySession("s-hunk");
    expect(nets.length).toBe(1);
    expect(nets[0]!.editCount).toBe(2);
    expect(nets[0]!.diffLines.some((l) => l.includes("const line_5 = 999;"))).toBe(true);
  });

  test("Wave 1：Git Worktree 预检并一键安全合并回主分支", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-w1-wt-"));
    const repo = join(dir, "repo");
    const wtBase = join(dir, "worktrees");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@harness.local"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Harness Test"], { cwd: repo });
    writeFileSync(join(repo, "README.md"), "# Init\n", "utf8");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo });

    const created = await createWorktree(repo, "ISS-77", wtBase);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    writeFileSync(join(created.worktreePath, "feature.ts"), "export const ok = true;\n", "utf8");
    const merged = await mergeWorktreeBranch(repo, created.worktreePath, created.branch, {
      commitMessage: "feat(ISS-77): add feature",
      cleanup: true,
    });
    expect(merged.ok).toBe(true);
    expect(existsSync(join(repo, "feature.ts"))).toBe(true);
    expect(existsSync(created.worktreePath)).toBe(false);
  });

  test("Wave 2：SQLite WAL + FTS5 中英文全文索引与热备 + 断点续跑日志 + 预算熔断与分层路由", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-w2-"));
    const home = join(dir, "home");
    mkdirSync(home, { recursive: true });

    // SQLite FTS5
    const idx = new SqliteSearchIndex(home);
    expect(idx.available).toBe(true);
    idx.indexMessage({
      sessionId: "s1",
      botId: "b1",
      msgId: 1,
      role: "assistant",
      createdAt: Date.now(),
      content: "已完成 Authentication 中间件重构并通过单元测试",
    });
    expect(idx.search("Authentication").length).toBe(1);
    expect(idx.search("中间件重构").length).toBe(1);
    expect(idx.stats().indexedDocs).toBe(1);
    idx.close();

    writeFileSync(join(home, "bots.json"), "[]", "utf8");
    const bak = createDataSafetyBackup(home, "test");
    expect(bak.ok).toBe(true);
    expect(bak.files).toContain("bots.json");

    // Durable Run Journal（模拟旧进程崩溃后重启检测中断任务）
    const oldJournal = new DurableRunJournal(home, 999991);
    const run = oldJournal.startRun({ kind: "issue", botId: "b1", sessionId: "issue-1", issueId: "ISS-1", prompt: "完成登录模块" });
    oldJournal.recordStep(run.runId, { phase: "tool", tool: "fs.edit", summary: "auth.ts" });

    const newJournal = new DurableRunJournal(home, process.pid);
    const interrupted = newJournal.listInterrupted();
    expect(interrupted.length).toBe(1);
    expect(newJournal.buildResumePrompt(interrupted[0]!)).toContain("fs.edit");
    newJournal.dismiss(run.runId);
    expect(newJournal.listInterrupted().length).toBe(0);

    // Budget Governor + 分层路由
    const gov = new BudgetGovernor(home);
    gov.update({ maxDailyTokens: 100_000, airGapMode: false, autoRouteFastModel: true });
    expect(gov.checkBeforeTurn({ todayTokens: 50_000, sessionTurns: 2 }).allowed).toBe(true);
    const hitCap = gov.checkBeforeTurn({ todayTokens: 120_000, sessionTurns: 2 });
    expect(hitCap.allowed).toBe(false);
    expect(hitCap.code).toBe("daily_budget");

    const providers = [
      { id: "p-cloud", name: "Claude Sonnet", model: "claude-sonnet-4", baseUrl: "https://api.anthropic.com", isDefault: true },
      { id: "p-local", name: "Ollama Local", model: "qwen2.5:7b", baseUrl: "http://127.0.0.1:11434/v1" },
    ];
    expect(gov.routeProvider("summary", providers).provider?.id).toBe("p-local");
    expect(gov.routeProvider("coding", providers).provider?.id).toBe("p-cloud");

    gov.update({ airGapMode: true });
    expect(gov.routeProvider("coding", providers).provider?.id).toBe("p-local");
  });

  test("Wave 3：出站 DLP 脱敏 + APFS CoW 工作区快照回滚破坏性操作 + Seatbelt 断网沙箱策略", async () => {
    // DLP
    const dlp = new DlpGuard();
    dlp.registerSecret("MY_DB_PASS", "SuperSecretPass999!");
    const scrubbed = dlp.scrub("token=sk-proj-1234567890abcdefghijklmno pass=SuperSecretPass999!");
    expect(scrubbed.redactedCount).toBe(2);
    expect(scrubbed.text).not.toContain("SuperSecretPass999!");
    expect(scrubbed.text).not.toContain("sk-proj-");

    // APFS / CoW 工作区快照与恢复
    const dir = mkdtempSync(join(tmpdir(), "harness-w3-snap-"));
    const ws = join(dir, "project");
    const snapRoot = join(dir, "snaps");
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(ws, "important.txt"), "precious data", "utf8");

    const cap = await captureWorkspaceSnapshot(ws, snapRoot, "before-rm");
    expect(cap.ok).toBe(true);
    if (!cap.ok) return;

    // 模拟破坏性 Shell 命令误删并写入垃圾文件
    rmSync(join(ws, "important.txt"));
    writeFileSync(join(ws, "junk.txt"), "bad", "utf8");
    expect(existsSync(join(ws, "important.txt"))).toBe(false);

    const rest = await restoreWorkspaceSnapshot(snapRoot, cap.meta.id);
    expect(rest.ok).toBe(true);
    expect(readFileSync(join(ws, "important.txt"), "utf8")).toBe("precious data");
    expect(existsSync(join(ws, "junk.txt"))).toBe(false);

    // Seatbelt Profile
    const sb = buildSeatbeltProfile({ workspaceDir: ws, allowNetwork: false });
    expect(sb).toContain("(deny network*)");
    expect(sb).toContain(".ssh");
    expect(sb).toContain(ws);
  });

  test("Wave 4：返工自进化闭环 + 脱敏时间胶囊导出 + 本地 MCP Server JSON-RPC 鉴权与调用", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-w4-"));
    const home = join(dir, "home");
    mkdirSync(home, { recursive: true });

    // Self-Evolve + Time-Capsule
    const evolve = new SelfEvolveLoop(home);
    const cand = evolve.recordCorrection({
      botId: "b1",
      kind: "diff_rework",
      note: "不要使用 any 类型，请声明清晰接口",
      path: "/repo/src/app.ts",
    });
    expect(cand).toBeTruthy();
    expect(evolve.listPending("b1").length).toBe(1);
    evolve.setStatus(cand!.id, "promoted");
    expect(evolve.listPending("b1").length).toBe(0);

    const dlp = new DlpGuard();
    dlp.registerSecret("API_KEY", "secret-token-xyz-999");
    const capsule = buildTimeCapsuleTrace({
      sessionId: "s1",
      title: "排障会话",
      messages: [{ role: "assistant", content: "泄露测试 secret-token-xyz-999" }],
      checkpoints: [],
      inspectorEvents: [],
      dlp,
    });
    expect(capsule.redactedSecretsCount).toBe(1);
    expect(JSON.stringify(capsule)).not.toContain("secret-token-xyz-999");

    // Local MCP Server
    const createdIssues: Array<{ id: string; title: string; status: string }> = [];
    const mcpSrv = new HarnessLocalMcpServer({
      homeDir: home,
      listBots: () => [{ id: "b1", name: "架构主控", role: "负责人", isMaster: true }],
      listIssues: () => createdIssues.map((x) => ({ ...x, priority: "medium" })),
      createIssue: (inp) => {
        const item = { id: `ISS-${createdIssues.length + 1}`, title: inp.title, status: "todo" };
        createdIssues.push(item);
        return item;
      },
    });
    const started = await mcpSrv.start(0);
    expect(started.ok).toBe(true);
    const st = mcpSrv.status();

    try {
      // 未带 Bearer Token 必须拒绝 401
      const unauth = await fetch(st.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(unauth.status).toBe(401);

      // 合法 Bearer Token 列出工具 & 远端建任务单
      const listRes = await fetch(st.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${st.token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      });
      const listJson = (await listRes.json()) as any;
      expect(listJson.result.tools.some((t: any) => t.name === "harness_create_issue")).toBe(true);

      const callRes = await fetch(st.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${st.token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "harness_create_issue", arguments: { title: "由外部 MCP 委派的任务" } },
        }),
      });
      const callJson = (await callRes.json()) as any;
      expect(callJson.result.content[0].text).toContain("ISS-1");
      expect(createdIssues.length).toBe(1);
    } finally {
      await mcpSrv.stop();
    }
  });
});
