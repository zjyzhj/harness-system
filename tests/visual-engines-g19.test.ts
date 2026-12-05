import { describe, expect, test } from "bun:test";
import { highlightRawCode, displayLangLabel } from "../app/renderer-v2/src/lib/highlight";
import { parseUnifiedDiff, buildSplitDiffRows } from "../app/renderer-v2/src/lib/diffParser";
import { parseMermaidDiagram } from "../app/renderer-v2/src/lib/mermaidLite";
import { computeDagChain } from "../app/renderer-v2/src/lib/dagLayout";

describe("G19 可视化引擎（语法高亮 / Diff 解析 / Mermaid / DAG 链路）", () => {
  test("语法高亮器：正确着色 TS/JSON/Python 且严格转义 HTML 防止 XSS", () => {
    const tsHtml = highlightRawCode(`const n = 42; // 注释\nfunction greet(x: string) { return "<script>alert(1)</script>"; }`, "ts");
    expect(tsHtml).toContain('<span class="syn-kw">const</span>');
    expect(tsHtml).toContain('<span class="syn-num">42</span>');
    expect(tsHtml).toContain('<span class="syn-com">// 注释</span>');
    expect(tsHtml).toContain('<span class="syn-fn">greet</span>');
    expect(tsHtml).not.toContain("<script>");
    expect(tsHtml).toContain("&lt;script&gt;");

    const jsonHtml = highlightRawCode(`{"enabled": true, "count": 7}`, "json");
    expect(jsonHtml).toContain('<span class="syn-type">&quot;enabled&quot;</span>');
    expect(jsonHtml).toContain('<span class="syn-kw">true</span>');
    expect(jsonHtml).toContain('<span class="syn-num">7</span>');

    expect(displayLangLabel("tsx")).toBe("TSX");
    expect(displayLangLabel("py")).toBe("Python");
  });

  test("Diff 解析器：准确推算旧/新行号并构建双栏对齐行", () => {
    const lines = [
      "@@ -10,4 +10,5 @@",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 20;",
      "+const c = 30;",
      " export { a, b };",
    ];
    const parsed = parseUnifiedDiff(lines);
    expect(parsed[0]!.kind).toBe("hunk");
    expect(parsed[1]).toMatchObject({ kind: "ctx", oldLine: 10, newLine: 10 });
    expect(parsed[2]).toMatchObject({ kind: "del", oldLine: 11, newLine: null });
    expect(parsed[3]).toMatchObject({ kind: "add", oldLine: null, newLine: 11 });
    expect(parsed[4]).toMatchObject({ kind: "add", oldLine: null, newLine: 12 });
    expect(parsed[5]).toMatchObject({ kind: "ctx", oldLine: 12, newLine: 13 });

    const split = buildSplitDiffRows(parsed);
    // hunk + ctx(10) + del(11)/add(11) + null/add(12) + ctx(12/13)
    expect(split.length).toBe(5);
    expect(split[2]!.left?.oldLine).toBe(11);
    expect(split[2]!.right?.newLine).toBe(11);
    expect(split[3]!.left).toBeNull();
    expect(split[3]!.right?.newLine).toBe(12);
  });

  test("Mermaid 离线引擎：解析 Flowchart 与 SequenceDiagram 并生成合法坐标", () => {
    const flow = parseMermaidDiagram(`
      flowchart LR
      A[用户输入] -->|规划| B{路由判断}
      B --> C([执行工具])
      B -.-> D(人工接管)
    `);
    expect(flow?.kind).toBe("flowchart");
    if (flow?.kind === "flowchart") {
      expect(flow.nodes.length).toBe(4);
      expect(flow.edges.length).toBe(3);
      expect(flow.edges[0]!.label).toBe("规划");
      expect(flow.edges[2]!.dashed).toBe(true);
    }

    const seq = parseMermaidDiagram(`
      sequenceDiagram
      participant U as 用户
      participant B as 智能体
      U->>B: 发起任务
      B-->>U: 返回 Diff 审阅
    `);
    expect(seq?.kind).toBe("sequence");
    if (seq?.kind === "sequence") {
      expect(seq.participants.length).toBe(2);
      expect(seq.messages.length).toBe(2);
      expect(seq.messages[1]!.dashed).toBe(true);
    }
  });

  test("DAG 上下游链路追踪：悬浮中间节点高亮整条关键链且排除无关分支", () => {
    const issues = [
      { id: "I1", title: "设计", status: "done", priority: "high", blockedBy: [] },
      { id: "I2", title: "开发", status: "in_progress", priority: "high", blockedBy: ["I1"] },
      { id: "I3", title: "测试", status: "blocked", priority: "medium", blockedBy: ["I2"] },
      { id: "I9", title: "独立支线", status: "todo", priority: "low", blockedBy: [] },
    ];
    const chain = computeDagChain(issues, "I2");
    expect(chain.nodes.has("I1")).toBe(true);
    expect(chain.nodes.has("I2")).toBe(true);
    expect(chain.nodes.has("I3")).toBe(true);
    expect(chain.nodes.has("I9")).toBe(false);
    expect(chain.edges.has("I1->I2")).toBe(true);
    expect(chain.edges.has("I2->I3")).toBe(true);
  });
});
