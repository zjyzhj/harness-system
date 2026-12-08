import { describe, expect, test } from "bun:test";
import { buildTimeTravelFrames } from "../app/renderer-v2/src/lib/timeTravelReplay";
import { analyzeAutoDream, buildMemoryGraph } from "../app/renderer-v2/src/lib/memoryGraph";

describe("Wave 3 Frontier Engines (TimeTravel + MemoryGraph + AutoDream)", () => {
  test("buildTimeTravelFrames synchronizes messages, thinking, tool calls, and cumulative file diffs", () => {
    const frames = buildTimeTravelFrames(
      [
        { id: 1, role: "user", content: "重构鉴权模块", createdAt: 1000 },
        {
          id: 2,
          role: "assistant",
          createdAt: 2000,
          content: [
            { type: "thinking", text: "先读取 auth.ts 再评估改动范围" },
            {
              type: "tool_call",
              tool: "fs.edit",
              summary: "修改 auth.ts",
              status: "ok",
              durationMs: 120,
              checkpoint: { path: "src/auth.ts", added: 18, removed: 4 },
            },
            { type: "text", text: "已完成鉴权模块重构并验证通过。" },
          ],
        },
      ],
      [{ id: "cp1", path: "src/extra.ts", added: 5, removed: 1, createdAt: 1500 }],
    );

    expect(frames.length).toBe(4);
    expect(frames[0]!.kind).toBe("user");
    expect(frames[0]!.totalAdded).toBe(0);
    expect(frames[1]!.kind).toBe("thinking");
    expect(frames[1]!.totalAdded).toBe(5);
    expect(frames[2]!.kind).toBe("diff");
    expect(frames[2]!.totalAdded).toBe(23);
    expect(frames[2]!.totalRemoved).toBe(5);
    expect(frames[3]!.kind).toBe("reply");
  });

  test("buildMemoryGraph clusters kinds and links semantically overlapping nodes; analyzeAutoDream catches duplicates", () => {
    const mems = [
      { id: "1", kind: "rule", content: "每次提交代码前必须运行 bun test 单元测试" },
      { id: "2", kind: "rule", content: "每次提交代码前必须运行 bun test 单元测试保证通过" },
      { id: "3", kind: "preference", content: "界面设计偏爱极简暖白点阵和暗夜曜石风格" },
      { id: "4", kind: "fact", content: "项目技术栈使用 Bun 和 React 19 以及 Tailwind v4" },
    ];

    const graph = buildMemoryGraph(mems);
    expect(graph.nodes.length).toBe(4);
    expect(graph.edges.some((e) => (e.from === "1" && e.to === "2") || (e.from === "2" && e.to === "1"))).toBe(true);

    const dream = analyzeAutoDream(mems);
    expect(dream.total).toBe(4);
    expect(dream.duplicateIds).toContain("2");
    expect(dream.healthScore).toBeLessThan(100);
  });
});
