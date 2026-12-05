import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileCheckpointStore, computeLineDiff } from "../core/file-checkpoint";
import { parseUnifiedDiff, computeInlineWordDiff } from "../app/renderer-v2/src/lib/diffParser";

describe("Diff 与撤销重做完美化回归测试", () => {
  test("多 Hunk 真实行号：修改大文件第 10 行与第 250 行，精确输出双 Hunk 且前端行号严格对齐", () => {
    const beforeLines = Array.from({ length: 300 }, (_, i) => `line_${i + 1}`);
    const afterLines = [...beforeLines];
    afterLines[9] = "line_10_modified";
    afterLines[249] = "line_250_modified";

    const diff = computeLineDiff(beforeLines.join("\n"), afterLines.join("\n"), 80, 3);
    expect(diff.added).toBe(2);
    expect(diff.removed).toBe(2);

    const hunks = diff.lines.filter((l) => l.startsWith("@@ "));
    expect(hunks.length).toBe(2);

    const parsed = parseUnifiedDiff(diff.lines);
    const mod10 = parsed.find((l) => l.kind === "add" && l.content === "line_10_modified");
    const mod250 = parsed.find((l) => l.kind === "add" && l.content === "line_250_modified");
    expect(mod10?.newLine).toBe(10);
    expect(mod250?.newLine).toBe(250);
  });

  test("词级行内 Diff 高亮：精准标出变更词，保留未改动前后缀", () => {
    const { left, right } = computeInlineWordDiff("const timeout = 3000;", "const timeout = 5000;");
    expect(left.filter((s) => s.changed).map((s) => s.text)).toEqual(["3000"]);
    expect(right.filter((s) => s.changed).map((s) => s.text)).toEqual(["5000"]);
  });

  test("长文件截断与按需展开完整 Diff（getFullDiff）", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cp-full-"));
    const cpStore = new FileCheckpointStore(join(dir, "home"));
    const file = join(dir, "big.ts");
    const content = Array.from({ length: 160 }, (_, i) => `export const v${i + 1} = ${i + 1};`).join("\n");
    writeFileSync(file, content, "utf8");

    const meta = cpStore.capture({ path: file, tool: "fs.write", sessionId: "s1", before: null, after: content })!;
    expect(meta.truncated).toBe(true);
    expect(meta.added).toBe(160);

    const full = cpStore.getFullDiff(meta.id);
    expect(full.ok).toBe(true);
    expect(full.truncated).toBe(false);
    expect(full.diffLines!.filter((l) => l.startsWith("+")).length).toBe(160);
  });

  test("外部修改冲突保护 + 无损 Redo + 强制覆盖选项", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cp-conflict-"));
    const cpStore = new FileCheckpointStore(join(dir, "home"));
    const file = join(dir, "app.ts");
    writeFileSync(file, "v0\n", "utf8");

    writeFileSync(file, "v1_ai\n", "utf8");
    const cp = cpStore.capture({ path: file, tool: "fs.edit", sessionId: "s1", before: "v0\n", after: "v1_ai\n" })!;

    // 模拟用户在 IDE 里又手动改了该文件
    writeFileSync(file, "v1_ai\n// user manual edit\n", "utf8");

    // 普通撤销应触发冲突保护，不得静默抹掉用户改动
    const blocked = cpStore.undo(cp.id);
    expect(blocked.ok).toBe(false);
    expect(blocked.conflict).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("user manual edit");

    // 显式 force: true 后允许覆盖回滚到 v0
    const forced = cpStore.undo(cp.id, { force: true });
    expect(forced.ok).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("v0\n");

    // 无损 Redo 恢复 AI 改动
    const redone = cpStore.redo(cp.id);
    expect(redone.ok).toBe(true);
    expect(redone.action).toBe("reapplied");
    expect(readFileSync(file, "utf8")).toBe("v1_ai\n");
  });

  test("undoBatch 严格倒序回滚：同一文件连续修改 3 次（v0→v1→v2→v3）无论传入顺序均精确回滚到 v0", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cp-batch-"));
    const cpStore = new FileCheckpointStore(join(dir, "home"));
    const ws = join(dir, "ws");
    mkdirSync(ws, { recursive: true });
    const file = join(ws, "multi.ts");

    writeFileSync(file, "v0", "utf8");
    writeFileSync(file, "v1", "utf8");
    const cp1 = cpStore.capture({ path: file, tool: "fs.edit", sessionId: "s1", before: "v0", after: "v1" })!;
    await Bun.sleep(5);

    writeFileSync(file, "v2", "utf8");
    const cp2 = cpStore.capture({ path: file, tool: "fs.edit", sessionId: "s1", before: "v1", after: "v2" })!;
    await Bun.sleep(5);

    writeFileSync(file, "v3", "utf8");
    const cp3 = cpStore.capture({ path: file, tool: "fs.edit", sessionId: "s1", before: "v2", after: "v3" })!;

    // 故意按 list() 的倒序传入 [cp3, cp2, cp1]（此前曾因二次 reverse 导致回到 v2 的 Bug）
    const res = cpStore.undoBatch([cp3.id, cp2.id, cp1.id]);
    expect(res.ok).toBe(true);
    expect(res.hasConflict).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("v0");
    expect(existsSync(file)).toBe(true);
  });
});
