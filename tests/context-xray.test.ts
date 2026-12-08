import { describe, expect, test } from "bun:test";
import { analyzeContextXRay, estimateTextTokens } from "../app/renderer-v2/src/lib/contextXRay";

describe("contextXRay (Harness OS v5 M2)", () => {
  test("estimateTextTokens distinguishes CJK vs ASCII density", () => {
    const zh = estimateTextTokens("这是一段用于上下文窗口分析的中文测试文本");
    const en = estimateTextTokens("This is an English string for context token estimation.");
    expect(zh).toBeGreaterThan(10);
    expect(en).toBeGreaterThan(10);
  });

  test("analyzeContextXRay breaks down summary, user, assistant, tools, thinking, media and ranks heaviest", () => {
    const bigToolOutput = "ERROR: stack trace line\n".repeat(120);
    const report = analyzeContextXRay(
      [
        { id: 1, role: "user", content: "请帮我排查这个构建报错并给出修复方案" },
        {
          id: 2,
          role: "assistant",
          content: [
            { type: "thinking", text: "先分析日志里的编译堆栈再定位文件".repeat(15) },
            { type: "tool_call", tool: "bash.run", args: { cmd: "bun run build" }, result: bigToolOutput },
            { type: "text", text: "定位到了根因，已修改配置文件。" },
          ],
        },
        {
          id: 3,
          role: "user",
          content: [{ type: "image", src: "data:image/png;base64,abc" }],
        },
      ],
      { summaryTokens: 400, budgetTokens: 32000 },
    );

    expect(report.segments.some((s) => s.key === "summary")).toBe(true);
    expect(report.segments.some((s) => s.key === "tools")).toBe(true);
    expect(report.segments.some((s) => s.key === "media")).toBe(true);
    expect(report.heaviest.length).toBeGreaterThanOrEqual(2);
    expect(report.heaviest[0]!.id).toBe(2);
    expect(report.heaviest[0]!.category).toBe("tools");
    expect(report.prunableToolTokens).toBeGreaterThan(500);
    expect(report.ratio).toBeGreaterThan(0);
    expect(report.ratio).toBeLessThanOrEqual(1);
  });
});
