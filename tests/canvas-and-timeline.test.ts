import { describe, expect, test } from "bun:test";
import {
  collectSessionArtifacts,
  createFileArtifact,
  inferLanguageFromPath,
  isDirectMediaLang,
  normalizeLocalFilePath,
} from "../app/renderer-v2/src/lib/canvasArtifacts";
import {
  computeMarkdownStats,
  extractMarkdownHeadings,
  splitMarkdownSegments,
} from "../app/renderer-v2/src/lib/markdownCanvas";
import { buildSessionTimeline } from "../app/renderer-v2/src/lib/timelineBuilder";
import { RunInspector } from "../core/run-inspector";

describe("Canvas full-pipeline artifact collection", () => {
  test("aggregates codeblocks, disk checkpoints, and simulator images from session without fenced code", () => {
    const messages = [
      {
        id: 1,
        role: "user",
        content: "编译并截屏验收 iOS App",
        createdAt: 1000,
      },
      {
        id: 2,
        role: "assistant",
        content: [
          { type: "text", text: "已完成编译安装与浅/深色截屏验收。" },
          { type: "image", path: "/tmp/01-light-list.png", caption: "01-light-list.png" },
          { type: "image", path: "/tmp/02-dark-list.png", caption: "02-dark-list.png" },
        ],
        createdAt: 2000,
      },
    ];
    const checkpoints = [
      { id: "cp1", path: "/repo/Sources/App.swift", existed: false, added: 42, removed: 0, createdAt: 1500, undone: false },
      { id: "cp2", path: "/repo/Sources/App.swift", existed: true, added: 10, removed: 2, createdAt: 1800, undone: false },
      { id: "cp3", path: "/repo/preview.html", existed: false, added: 30, removed: 0, createdAt: 1900, undone: false },
      { id: "cp4", path: "/repo/reverted.ts", existed: true, added: 5, removed: 1, createdAt: 1950, undone: true },
    ];

    const artifacts = collectSessionArtifacts(messages, checkpoints);
    // 2 images + 2 deduplicated active checkpoints (cp4 undone excluded, cp1/cp2 deduplicated)
    expect(artifacts.length).toBe(4);
    expect(artifacts.some((a) => a.language === "image" && a.filePath === "/tmp/01-light-list.png")).toBe(true);
    expect(artifacts.some((a) => a.language === "swift" && a.filePath === "/repo/Sources/App.swift" && a.lazyFile)).toBe(true);
    expect(artifacts.some((a) => a.language === "html" && a.filePath === "/repo/preview.html" && a.lazyFile)).toBe(true);
    expect(artifacts.some((a) => a.filePath === "/repo/reverted.ts")).toBe(false);
  });

  test("extracts smart titles for HTML/Mermaid/Markdown fenced blocks", () => {
    const messages = [
      {
        id: 1,
        role: "assistant",
        content: [
          {
            type: "text",
            text: "```html\n<html><head><title>营收看板</title></head><body>Hi</body></html>\n```\n```mermaid\nsequenceDiagram\nA->>B: hello\n```\n```markdown\n# 架构设计\n正文\n```",
          },
        ],
        createdAt: 5000,
      },
    ];
    const artifacts = collectSessionArtifacts(messages);
    expect(artifacts.map((a) => a.title)).toEqual(["营收看板", "Mermaid 时序图 #2", "架构设计"]);
    expect(inferLanguageFromPath("/a/b/demo.tsx")).toBe("tsx");
    expect(inferLanguageFromPath("/a/b/shot.PNG")).toBe("image");
  });
});

describe("Action Timeline hydration & per-turn waterfall accuracy", () => {
  test("hydrates historical sessions even when in-memory runInspector is empty (post-restart)", () => {
    const messages = [
      { id: 1, role: "user", content: "检查工程并运行截屏", createdAt: 100_000 },
      {
        id: 2,
        role: "assistant",
        content: [
          { type: "thinking", text: "先读取配置并检查模拟器", ms: 600 },
          { type: "tool_call", callId: "c1", tool: "fs.read", status: "done", durationMs: 120, args: { path: "/app/Package.swift" } },
          { type: "tool_call", callId: "c2", tool: "bash.run", status: "done", durationMs: 2400, args: { command: "xcodebuild" } },
          { type: "tool_call", callId: "c3", tool: "bash.run", status: "error", durationMs: 300, result: "exit 1" },
          { type: "text", text: "验收完成" },
        ],
        createdAt: 104_000,
        meta: { model: "claude-sonnet", tokensUsed: 1800, latencyMs: 4000 },
      },
      // 20 minutes later, Turn 2!
      { id: 3, role: "user", content: "再跑一次测试", createdAt: 1_300_000 },
      {
        id: 4,
        role: "assistant",
        content: [
          { type: "tool_call", callId: "c4", tool: "bash.run", status: "done", durationMs: 500, args: { command: "bun test" } },
          { type: "text", text: "全部通过" },
        ],
        createdAt: 1_301_000,
        meta: { model: "claude-sonnet", tokensUsed: 500, latencyMs: 1000 },
      },
    ];

    const tl = buildSessionTimeline(messages, undefined, [], []);
    expect(tl.turns.length).toBe(2);
    expect(tl.totalTools).toBe(4);
    expect(tl.totalErrors).toBe(1);
    expect(tl.totalTokens).toBe(2300);

    // Crucial: 20-minute idle gap between Turn 1 and Turn 2 must NOT inflate Turn 1 duration!
    expect(tl.turns[0]!.totalDurationMs).toBe(4000);
    expect(tl.turns[1]!.totalDurationMs).toBe(1000);
    // Check Turn 1 tool bar width is proportional (~60% for 2400ms / 4000ms)
    const xcodeSpan = tl.turns[0]!.spans.find((s) => s.callId === "c2");
    expect(xcodeSpan).toBeDefined();
    expect(xcodeSpan!.widthPct).toBeCloseTo(60, 0);
  });

  test("deduplicates running + done inspector events by callId and settles real durationMs", () => {
    const insp = new RunInspector();
    const startEv = insp.push({
      sessionId: "s1",
      botId: "b1",
      at: 10_000,
      kind: "tool",
      title: "工具 bash.run",
      tool: "bash.run",
      callId: "call-99",
      status: "running",
    });
    const doneEv = insp.fromToolBlock("s1", "b1", {
      tool: "bash.run",
      callId: "call-99",
      status: "done",
      result: "ok",
    });
    expect(startEv.callId).toBe("call-99");
    expect(doneEv?.durationMs).toBeGreaterThan(0);

    const tl = buildSessionTimeline(
      [],
      undefined,
      [
        { id: "e1", kind: "tool", title: "工具 bash.run", tool: "bash.run", callId: "call-99", status: "running", at: 10_000 },
        { id: "e2", kind: "tool", title: "工具完成 bash.run", tool: "bash.run", callId: "call-99", status: "done", at: 11_500 },
      ],
      [],
    );
    expect(tl.turns.length).toBe(1);
    // Collapsed into 1 span instead of 2 duplicate rows, with computed 1500ms duration
    expect(tl.turns[0]!.spans.length).toBe(1);
    expect(tl.turns[0]!.spans[0]!.durationMs).toBe(1500);
  });
});

describe("Markdown Document Canvas engine (TOC, Mermaid split, stats, structured replies)", () => {
  test("extracts TOC headings while ignoring # comments inside fenced code blocks", () => {
    const md = [
      "# 系统架构设计",
      "引言段落",
      "```bash",
      "# 这是 shell 注释不应进入目录",
      "echo ok",
      "```",
      "## 核心模块",
      "### 数据流",
      "- [x] 完成解析",
      "- [ ] 补充导出",
    ].join("\n");

    const headings = extractMarkdownHeadings(md);
    expect(headings.map((h) => ({ id: h.id, level: h.level, text: h.text }))).toEqual([
      { id: "md-h-0", level: 1, text: "系统架构设计" },
      { id: "md-h-1", level: 2, text: "核心模块" },
      { id: "md-h-2", level: 3, text: "数据流" },
    ]);

    const stats = computeMarkdownStats(md);
    expect(stats.headings).toBe(3);
    expect(stats.tasksTotal).toBe(2);
    expect(stats.tasksDone).toBe(1);
    expect(stats.readMinutes).toBeGreaterThanOrEqual(1);
  });

  test("splits embedded Mermaid diagrams out of Markdown while keeping TOC offsets aligned", () => {
    const md = [
      "# 概述",
      "第一段正文",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "## 实施计划",
      "第二段正文",
    ].join("\n");

    const segs = splitMarkdownSegments(md);
    expect(segs.length).toBe(3);
    expect(segs[0]!.kind).toBe("md");
    expect(segs[0]!.kind === "md" && segs[0]!.headingOffset).toBe(0);
    expect(segs[1]!.kind).toBe("mermaid");
    expect(segs[2]!.kind).toBe("md");
    expect(segs[2]!.kind === "md" && segs[2]!.headingOffset).toBe(1);
  });

  test("auto-collects substantial structured assistant Markdown replies as Canvas documents", () => {
    const report = [
      "### 验收结果（事实）",
      "已在 iOS 模拟器完成编译安装、启动运行与浅/深色双模式截屏验收。",
      "",
      "| 检查项 | 状态 | 备注 |",
      "| --- | --- | --- |",
      "| 浅色主列表 | 通过 | 顶部标题、搜索栏、置顶分区渲染完整 |",
      "| 深色主列表 | 通过 | 跟随系统外观实时切换，无文字对比度异常 |",
      "",
      "### 当前验收范围边界",
      "本次截屏覆盖了主列表页的浅色与深色静态渲染；侧边栏文件夹视图、笔记编辑页、全文搜索高亮与设置弹窗尚未逐页点击截屏验收，后续可按需继续补跑交互测试。",
    ].join("\n");

    const artifacts = collectSessionArtifacts([
      { id: 10, role: "assistant", content: [{ type: "text", text: report }], createdAt: 9000 },
    ]);
    const doc = artifacts.find((a) => a.source === "document");
    expect(doc).toBeDefined();
    expect(doc?.language).toBe("markdown");
    expect(doc?.title).toBe("验收结果（事实）");
  });

  test("builds in-app file artifacts for code, PDF, video/audio, file:// URIs, and extracted textPath", () => {
    expect(normalizeLocalFilePath("file:///Users/demo/%E6%96%87%E6%A1%A3.md#L10-L20")).toBe("/Users/demo/文档.md");

    const pdf = createFileArtifact({ path: "/tmp/report.pdf", name: "季度报告.pdf" });
    expect(pdf.language).toBe("pdf");
    expect(isDirectMediaLang(pdf.language)).toBe(true);
    expect(pdf.lazyFile).toBe(false);
    expect(pdf.imageSrc).toBe("file:///tmp/report.pdf");

    const vid = createFileArtifact({ path: "/tmp/demo.mp4" });
    expect(vid.language).toBe("video");
    expect(isDirectMediaLang(vid.language)).toBe(true);
    expect(vid.lazyFile).toBe(false);

    const aud = createFileArtifact({ path: "/tmp/voice.m4a" });
    expect(aud.language).toBe("audio");
    expect(isDirectMediaLang(aud.language)).toBe(true);

    const docx = createFileArtifact({
      path: "/tmp/spec.docx",
      name: "spec.docx",
      textPath: "/tmp/.text/spec.docx.txt",
      size: 20480,
    });
    expect(docx.language).toBe("docx");
    expect(docx.lazyFile).toBe(true);
    expect(docx.textPath).toBe("/tmp/.text/spec.docx.txt");
    expect(docx.size).toBe(20480);

    const collected = collectSessionArtifacts([
      {
        id: 20,
        role: "user",
        content: [
          { type: "file", path: "/tmp/spec.docx", name: "spec.docx", textPath: "/tmp/.text/spec.docx.txt", size: 20480 },
          { type: "file", path: "/tmp/report.pdf", name: "report.pdf" },
        ],
        createdAt: 10000,
      },
    ]);
    const collectedDocx = collected.find((a) => a.filePath === "/tmp/spec.docx");
    const collectedPdf = collected.find((a) => a.filePath === "/tmp/report.pdf");
    expect(collectedDocx?.textPath).toBe("/tmp/.text/spec.docx.txt");
    expect(collectedDocx?.size).toBe(20480);
    expect(collectedPdf?.language).toBe("pdf");
    expect(collectedPdf?.lazyFile).toBe(false);
  });
});
