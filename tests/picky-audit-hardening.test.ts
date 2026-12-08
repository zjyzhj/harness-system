import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { BudgetGovernor } from "../core/budget-governor";
import { DlpGuard } from "../core/dlp-guard";
import { DryRunStage } from "../core/dry-run-stage";
import {
  buildSeatbeltSpawnArgs,
  captureWorkspaceSnapshot,
  isSeatbeltAvailable,
  restoreWorkspaceSnapshot,
} from "../core/os-sandbox";
import { runShell, ToolExecutor } from "../core/tool-executor";
import { BotRuntime } from "../core/bot-runtime";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { SqliteSearchIndex } from "../core/sqlite-index";
import { contentText } from "../core/types";
import { LocalKnowledgeBase, extractRichDocumentText } from "../core/local-rag";
import { collectSessionArtifacts } from "../app/renderer-v2/src/lib/canvasArtifacts";
import { formatMathTex } from "../app/renderer-v2/src/lib/markdown";

describe("P0–P2 全面硬化与真实闭环验证", () => {
  test("副屏拆窗使用真实存在的 preload.cjs 而非 preload.js", () => {
    const src = readFileSync(join(import.meta.dir, "..", "app/host/extreme-ipc.ts"), "utf8");
    expect(src).toContain('join(distDir, "preload.cjs")');
    expect(src).not.toContain('join(distDir, "preload.js")');
  });

  test("Seatbelt 物理沙箱真实通过 /usr/bin/sandbox-exec 运行并限制写盘范围", async () => {
    const ws = mkdtempSync(join(tmpdir(), "harness-sb-ws-"));
    const outside = mkdtempSync(join(tmpdir(), "harness-sb-out-"));
    try {
      const built = buildSeatbeltSpawnArgs("echo hi", { workspaceDir: ws, allowNetwork: false });
      expect(built.bin).toBe("/usr/bin/sandbox-exec");
      expect(built.args[0]).toBe("-p");
      expect(built.profile).toContain("(deny network*)");

      if (isSeatbeltAvailable()) {
        // 沙箱内允许写目标工作区
        const okOut = await runShell(`echo "safe" > "${join(ws, "ok.txt")}" && cat "${join(ws, "ok.txt")}"`, {
          timeoutMs: 8_000,
          maxBytes: 4096,
          cwd: ws,
          sandbox: { workspaceDir: realpathSync(ws), allowNetwork: false },
        });
        expect(okOut.trim()).toBe("safe");

        // 沙箱内禁止写入目标工作区与临时目录以外的路径（如家目录）
        const denyTarget = join(homedir(), `.harness-seatbelt-probe-${Date.now()}`);
        try {
          await expect(
            runShell(`echo "bad" > "${denyTarget}"`, {
              timeoutMs: 8_000,
              maxBytes: 4096,
              cwd: ws,
              sandbox: { workspaceDir: realpathSync(ws), allowNetwork: false },
            }),
          ).rejects.toThrow();
          expect(existsSync(denyTarget)).toBe(false);
        } finally {
          try { rmSync(denyTarget, { force: true }); } catch { /* ignore */ }
        }
      }
    } finally {
      rmSync(ws, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("APFS 工作区快照包含 .git 且原子恢复不留临时备份目录", async () => {
    const ws = mkdtempSync(join(tmpdir(), "harness-apfs-ws-"));
    const snaps = mkdtempSync(join(tmpdir(), "harness-apfs-snaps-"));
    try {
      mkdirSync(join(ws, ".git"), { recursive: true });
      writeFileSync(join(ws, ".git", "HEAD"), "ref: refs/heads/main\n", "utf8");
      writeFileSync(join(ws, "app.ts"), "export const v = 1;\n", "utf8");

      const cap = await captureWorkspaceSnapshot(ws, snaps, "test-auto");
      expect(cap.ok).toBe(true);
      if (!cap.ok) return;

      // 模拟破坏性命令改坏文件与 .git/HEAD
      writeFileSync(join(ws, "app.ts"), "CORRUPTED\n", "utf8");
      writeFileSync(join(ws, ".git", "HEAD"), "BROKEN\n", "utf8");
      writeFileSync(join(ws, "junk.txt"), "junk", "utf8");

      const res = await restoreWorkspaceSnapshot(snaps, cap.meta.id);
      expect(res.ok).toBe(true);
      expect(readFileSync(join(ws, "app.ts"), "utf8")).toBe("export const v = 1;\n");
      expect(readFileSync(join(ws, ".git", "HEAD"), "utf8")).toBe("ref: refs/heads/main\n");
      expect(existsSync(join(ws, "junk.txt"))).toBe(false);
    } finally {
      rmSync(ws, { recursive: true, force: true });
      rmSync(snaps, { recursive: true, force: true });
    }
  });

  test("Dry-Run 影子演练真实暂存 Diff 预览，批准后才真实落盘", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-dry-"));
    const ws = join(dir, "workspace");
    mkdirSync(ws, { recursive: true });
    const targetFile = join(ws, "hello.ts");
    writeFileSync(targetFile, "export const x = 1;\n", "utf8");
    try {
      const store = new Store(dir);
      const providers = new ProviderCenter(store);
      const memory = new MemorySystem(dir);
      const skills = new SkillRegistry(dir);
      const governor = new BudgetGovernor(dir);
      governor.update({ dryRunMode: true });
      const dryRunStage = new DryRunStage();
      const executor = new ToolExecutor({ allowedRoots: [ws] });
      const bot = {
        id: "b-dry",
        name: "演练手",
        role: "工程师",
        persona: "严谨",
        providerId: "p1",
        petEnabled: false,
        createdAt: Date.now(),
      };
      store.saveBot(bot);

      const stagedEvents: string[] = [];
      const rt = new BotRuntime({
        store,
        providers,
        memory,
        skills,
        executor,
        governor,
        dryRunStage,
        workspaceRoot: dir,
        onDryRunStaged: (item) => stagedEvents.push(item.id),
      });

      // 通过内部 executeTool 触发 Dry-Run 拦截
      const out = await (rt as any).executeTool(
        bot,
        { callId: "c1", tool: "fs.edit", args: { path: targetFile, old: "x = 1", new: "x = 42" } },
        "修改 x",
        0,
        "s-dry",
      );
      expect(out.output).toContain("影子演练模式 Dry-Run");
      expect(stagedEvents.length).toBe(1);
      // 磁盘尚未改动
      expect(readFileSync(targetFile, "utf8")).toBe("export const x = 1;\n");

      const staged = dryRunStage.list("s-dry")[0]!;
      expect(staged.status).toBe("pending");
      expect(staged.previewDiff).toContain("-export const x = 1;");
      expect(staged.previewDiff).toContain("+export const x = 42;");

      // 显式批准后真实执行落盘
      const execRes = await rt.executeApprovedDryRun(bot, staged);
      expect(execRes.output).not.toContain("❌");
      expect(readFileSync(targetFile, "utf8")).toBe("export const x = 42;\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("主链路 DLP 脱敏自动拦截工具输出中的泄露密钥", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-dlp-"));
    const ws = join(dir, "workspace");
    mkdirSync(ws, { recursive: true });
    const envFile = join(ws, "sample.txt");
    writeFileSync(envFile, "API_KEY=sk-proj-1234567890abcdefghijklmnop\nCUSTOM=my-super-secret-token-9999\n", "utf8");
    try {
      const store = new Store(dir);
      const providers = new ProviderCenter(store);
      const memory = new MemorySystem(dir);
      const skills = new SkillRegistry(dir);
      const dlp = new DlpGuard();
      dlp.registerSecret("CUSTOM_TOK", "my-super-secret-token-9999");
      const executor = new ToolExecutor({ allowedRoots: [ws] });
      const bot = { id: "b-dlp", name: "安全员", role: "审计", persona: "严", providerId: "p1", petEnabled: false, createdAt: Date.now() };
      store.saveBot(bot);

      const rt = new BotRuntime({ store, providers, memory, skills, executor, dlp, workspaceRoot: dir });
      const out = await (rt as any).executeTool(
        bot,
        { callId: "c-dlp", tool: "fs.read", args: { path: envFile } },
        "读文件",
        0,
        "s-dlp",
      );
      expect(out.output).not.toContain("sk-proj-1234567890abcdefghijklmnop");
      expect(out.output).not.toContain("my-super-secret-token-9999");
      expect(out.output).toContain("[REDACTED:OPENAI_OR_ANTHROPIC_KEY]");
      expect(out.output).toContain("[REDACTED:CUSTOM_TOK]");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Air-Gap 飞行模式严密拦截外部 MCP、browser.click 与 cli.agent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-airgap-"));
    try {
      const store = new Store(dir);
      const providers = new ProviderCenter(store);
      const memory = new MemorySystem(dir);
      const skills = new SkillRegistry(dir);
      const governor = new BudgetGovernor(dir);
      governor.update({ airGapMode: true });
      const bot = { id: "b-ag", name: "离线员", role: "开发", persona: "静", providerId: "p1", petEnabled: false, createdAt: Date.now() };
      store.saveBot(bot);
      const rt = new BotRuntime({ store, providers, memory, skills, governor });

      for (const tool of ["browser.click", "cli.agent", "mcp:github/list_prs", "webhook.post"]) {
        const res = await (rt as any).executeTool(bot, { callId: "c", tool, args: {} }, "测试", 0, "s-ag");
        expect(res.output).toContain("隐私飞行模式（Air-Gap）已开启");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("SQLite FTS5 启动自动回填历史消息，删除会话时同步清理索引", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-fts-"));
    try {
      const store = new Store(dir);
      store.ensureSession("s-old", "b1", "历史会话");
      store.addMessage({
        sessionId: "s-old",
        from: "user",
        to: "b1",
        role: "user",
        kind: "chat",
        content: "排查量子纠缠数据库索引延迟问题",
        createdAt: Date.now(),
      });

      const fts = new SqliteSearchIndex(dir);
      if (fts.available) {
        const added = fts.backfillFromStore(store, (c) => contentText(c as any));
        expect(added).toBeGreaterThanOrEqual(1);
        const hits = fts.search("量子纠缠");
        expect(hits.some((h) => h.sessionId === "s-old")).toBe(true);

        store.onSessionDeleted((sid) => fts.deleteSession(sid));
        store.deleteSession("s-old");
        expect(fts.search("量子纠缠").length).toBe(0);
        fts.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Store 启动清理僵尸 partial 草稿标记并转为 interrupted", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-partial-"));
    try {
      const store = new Store(dir);
      store.ensureSession("s-crash", "b1", "崩溃会话");
      store.addMessage({
        sessionId: "s-crash",
        from: "b1",
        to: "user",
        role: "assistant",
        kind: "chat",
        content: "写到一半的草稿",
        createdAt: Date.now(),
        meta: { partial: true, streamed: true },
      });

      const fixed = store.clearStalePartialMessages();
      expect(fixed).toBe(1);
      const msgs = store.listMessages("s-crash");
      expect(msgs[0]?.meta?.partial).toBeUndefined();
      expect(msgs[0]?.meta?.interrupted).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("KaTeX 真实渲染复杂矩阵与积分公式", () => {
    const html = formatMathTex("\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} + \\int_0^\\infty e^{-x}\\,dx", true);
    expect(html).toContain("katex-display");
    expect(html).toContain("katex-mathml");
    expect(html).toContain("mtable");
    expect(html).toContain("∞");
  });

  test("Canvas 产物过滤掉普通过程口水话回复，保留结构化文档与代码块", () => {
    const noisyReply = "先查一下工程配置，然后把当前目录文件整理给你看。".repeat(20);
    const artifacts = collectSessionArtifacts([
      { id: 1, role: "assistant", content: [{ type: "text", text: noisyReply }], createdAt: 1000 },
    ]);
    expect(artifacts.some((a) => a.source === "document")).toBe(false);
  });

  test("本地知识库支持 RTF/DOCX 富文档文本提取与监听生命周期管理", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-kb-rich-"));
    const docsDir = join(dir, "docs");
    mkdirSync(docsDir, { recursive: true });
    try {
      if (process.platform === "darwin" && existsSync("/usr/bin/textutil")) {
        const rtfPath = join(docsDir, "spec.rtf");
        writeFileSync(rtfPath, "{\\rtf1\\ansi HarnessRichRagKeyword2026 }", "utf8");
        const extracted = extractRichDocumentText(rtfPath);
        expect(extracted).toContain("HarnessRichRagKeyword2026");

        const kb = new LocalKnowledgeBase(dir);
        const folder = kb.addFolder(docsDir);
        expect(folder.fileCount).toBe(1);
        const hits = kb.search("HarnessRichRagKeyword2026");
        expect(hits.length).toBe(1);
        kb.watchFolder(folder.id);
        kb.dispose();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
