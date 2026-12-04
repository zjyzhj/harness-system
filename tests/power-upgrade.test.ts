import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { FileCheckpointStore, computeLineDiff } from "../core/file-checkpoint";
import { ToolExecutor } from "../core/tool-executor";
import { Store } from "../core/store";
import { getSessionContextStats, compactSession } from "../core/session-context";
import { LocalKnowledgeBase, tokenizeHybrid } from "../core/local-rag";

describe("Power Upgrade：文件 Diff 快照 / 上下文压缩 / 本地 RAG / 数学公式", () => {
  test("FileCheckpointStore + ToolExecutor：自动记录红绿 Diff 并支持一键撤销修改与新建", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cp-"));
    const home = join(dir, "home");
    const ws = join(dir, "ws");
    mkdirSync(ws, { recursive: true });
    const file = join(ws, "demo.ts");
    writeFileSync(file, "const a = 1;\nconst b = 2;\n", "utf8");

    const cpStore = new FileCheckpointStore(home);
    const exec = new ToolExecutor({ allowedRoots: [ws], checkpoints: cpStore });

    // 编辑已有文件
    const editRes = await exec.run("fs.edit", {
      path: file,
      old: "const b = 2;",
      new: "const b = 42;\nconst c = 99;",
      botId: "b1",
      sessionId: "s1",
    });
    expect(editRes.ok).toBe(true);
    expect(editRes.checkpoint).toBeTruthy();
    expect(editRes.checkpoint!.added).toBe(2);
    expect(editRes.checkpoint!.removed).toBe(1);
    expect(editRes.checkpoint!.diffLines.some((l) => l.startsWith("+const b = 42;"))).toBe(true);
    expect(editRes.checkpoint!.diffLines.some((l) => l.startsWith("-const b = 2;"))).toBe(true);

    // 一键撤销恢复原文
    const undoEdit = cpStore.undo(editRes.checkpoint!.id);
    expect(undoEdit.ok).toBe(true);
    expect(undoEdit.action).toBe("restored");
    expect(readFileSync(file, "utf8")).toBe("const a = 1;\nconst b = 2;\n");

    // 写入全新文件 → 一键撤销时删除该新建文件
    const fresh = join(ws, "new-file.txt");
    const writeRes = await exec.run("fs.write", { path: fresh, content: "hello\nworld\n", botId: "b1", sessionId: "s1" });
    expect(writeRes.ok).toBe(true);
    expect(existsSync(fresh)).toBe(true);
    expect(writeRes.checkpoint?.existed).toBe(false);

    const undoNew = cpStore.undo(writeRes.checkpoint!.id);
    expect(undoNew.ok).toBe(true);
    expect(undoNew.action).toBe("deleted");
    expect(existsSync(fresh)).toBe(false);

    // 确认 computeLineDiff 无变更时返回空
    const same = computeLineDiff("abc\n123", "abc\n123");
    expect(same.added).toBe(0);
    expect(same.removed).toBe(0);
    expect(same.lines.length).toBe(0);
  });

  test("Session Context Stats & /compact：准确统计占用并压缩早期消息（含离线兜底）", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-ctx-"));
    const store = new Store(home);
    const sid = "sess-compact-1";
    store.ensureSession(sid, "b1", "测试压缩");
    for (let i = 1; i <= 10; i++) {
      store.addMessage({
        sessionId: sid,
        from: i % 2 === 1 ? "user" : "b1",
        to: i % 2 === 1 ? "b1" : "user",
        role: i % 2 === 1 ? "user" : "assistant",
        kind: "chat",
        content: `第 ${i} 条长消息内容：讨论系统架构、性能优化、缓存策略与部署方案，包含足够多的文字用于估算上下文占用。`.repeat(5),
        createdAt: Date.now() + i * 1000,
      });
    }

    const before = getSessionContextStats(store, sid, "claude-sonnet-4");
    expect(before.totalMessages).toBe(10);
    expect(before.liveMessages).toBe(10);
    expect(before.budgetTokens).toBe(64_000);
    expect(before.liveTokens).toBeGreaterThan(200);
    expect(before.canCompact).toBe(true);

    // 不传 LLM summarize，验证确定性兜底摘要同样工作
    const r = await compactSession(store, sid, { keepRecent: 4 });
    expect(r.ok).toBe(true);
    expect(r.compactedMessages).toBe(6);
    expect(r.savedTokens!).toBeGreaterThan(0);

    const after = getSessionContextStats(store, sid, "claude-sonnet-4");
    expect(after.liveMessages).toBe(4);
    expect(after.compactedMessages).toBe(6);
    expect(after.hasSummary).toBe(true);
    expect(after.liveTokens).toBeLessThan(before.liveTokens);
  });

  test("LocalKnowledgeBase：增量索引本地目录并支持中英文混合检索与精确行号引用", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-kb-"));
    const home = join(dir, "home");
    const docs = join(dir, "docs");
    mkdirSync(join(docs, "arch"), { recursive: true });
    writeFileSync(
      join(docs, "arch/payment.md"),
      [
        "# 支付网关设计",
        "",
        "## 幂等性保证",
        "所有扣款请求必须携带 idempotency_key，并在 Redis 中锁定 24 小时防止重复扣款。",
        "如果上游超时，采用指数退避重试策略。",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(docs, "notes.txt"),
      "今日午餐吃了牛肉面，下午去公园散步。",
      "utf8",
    );

    expect(tokenizeHybrid("幂等性 idempotency_key")).toContain("idempotency_key");
    expect(tokenizeHybrid("幂等性")).toContain("幂等");

    const kb = new LocalKnowledgeBase(home);
    const added = kb.addFolder(docs, { name: "团队文档" });
    expect(added.fileCount).toBe(2);
    expect(added.chunkCount).toBeGreaterThanOrEqual(2);

    const hits = kb.search("支付 幂等性 idempotency_key");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.relPath).toBe("arch/payment.md");
    expect(hits[0]!.startLine).toBe(1);
    expect(hits[0]!.endLine).toBeGreaterThanOrEqual(4);

    const prompt = kb.formatHitsForPrompt(hits);
    expect(prompt).toContain("arch/payment.md:L1-L");
    expect(prompt).toContain("app:file/");

    // 增量重扫不丢数据
    const reindexed = kb.reindexFolder(added.id);
    expect(reindexed.fileCount).toBe(2);

    // 移除目录清理索引
    expect(kb.removeFolder(added.id)).toBe(true);
    expect(kb.listFolders().length).toBe(0);
    expect(kb.search("幂等性").length).toBe(0);
  });

  test("common-render：数学公式渲染且不误伤货币金额与行内代码", () => {
    const src = readFileSync(join(import.meta.dir, "../app/renderer/common-render.js"), "utf8");
    const sandbox: Record<string, any> = {};
    runInNewContext(src, sandbox);
    const { renderMarkdown, esc } = sandbox;

    const out = renderMarkdown(esc("价格是 $100 和 $200，公式是 $E = mc^2$，代码 `$a+b$`。\n\n$$\n\\frac{\\alpha + \\beta}{2}\n$$"));
    expect(out).toContain("$100");
    expect(out).toContain("math-inline");
    expect(out).toContain("<sup>2</sup>");
    expect(out).toContain("<code>$a+b$</code>");
    expect(out).toContain("math-block");
    expect(out).toContain("math-frac");
    expect(out).toContain("α");
    expect(out).toContain("β");
  });
});
