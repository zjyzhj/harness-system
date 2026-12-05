import { renderSafeMarkdown } from "./markdown";

export interface MarkdownHeading {
  id: string;
  level: 1 | 2 | 3 | 4;
  text: string;
  line: number;
}

export interface MarkdownStats {
  chars: number;
  words: number;
  lines: number;
  headings: number;
  readMinutes: number;
  tasksTotal: number;
  tasksDone: number;
}

export type MarkdownSegment =
  | { kind: "md"; content: string; headingOffset: number }
  | { kind: "mermaid"; code: string; index: number };

/** 提取 Markdown 标题大纲（严格跳过围栏代码块内部的 # 注释） */
export function extractMarkdownHeadings(src: string): MarkdownHeading[] {
  const lines = src.split(/\r?\n/);
  const headings: MarkdownHeading[] = [];
  let inFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const hMatch = line.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (hMatch) {
      const level = hMatch[1]!.length as 1 | 2 | 3 | 4;
      const cleanText = hMatch[2]!
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .trim();
      if (cleanText) {
        headings.push({
          id: `md-h-${headings.length}`,
          level,
          text: cleanText,
          line: i + 1,
        });
      }
    }
  }
  return headings;
}

/** 计算 Markdown 文档字数、阅读时长与待办任务进度 */
export function computeMarkdownStats(src: string): MarkdownStats {
  const trimmed = src.trim();
  if (!trimmed) {
    return { chars: 0, words: 0, lines: 0, headings: 0, readMinutes: 1, tasksTotal: 0, tasksDone: 0 };
  }
  const lines = src.split(/\r?\n/);
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = (trimmed.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ").match(/[A-Za-z0-9_]+/g) || []).length;
  const words = cjk + latinWords;
  const headings = extractMarkdownHeadings(src).length;

  let tasksTotal = 0;
  let tasksDone = 0;
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const t = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+/);
    if (t) {
      tasksTotal += 1;
      if (t[1] === "x" || t[1] === "X") tasksDone += 1;
    }
  }

  return {
    chars: trimmed.length,
    words,
    lines: lines.length,
    headings,
    readMinutes: Math.max(1, Math.ceil(words / 350)),
    tasksTotal,
    tasksDone,
  };
}

/**
 * 将 Markdown 文档拆分为普通正文段与内嵌 ```mermaid``` 图表段，
 * 并为每段正文记录准确的标题偏移量，保证 TOC 锚点跳转一一对应。
 */
export function splitMarkdownSegments(src: string): MarkdownSegment[] {
  const re = /```(?:mermaid|mmd)\s*\n([\s\S]*?)```/gi;
  const segments: MarkdownSegment[] = [];
  let lastIdx = 0;
  let headingOffset = 0;
  let mermaidIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(src)) !== null) {
    const before = src.slice(lastIdx, match.index);
    if (before.trim()) {
      segments.push({ kind: "md", content: before, headingOffset });
      headingOffset += extractMarkdownHeadings(before).length;
    }
    const diagramCode = (match[1] ?? "").trim();
    if (diagramCode) {
      segments.push({ kind: "mermaid", code: diagramCode, index: mermaidIdx++ });
    }
    lastIdx = match.index + match[0].length;
  }

  const tail = src.slice(lastIdx);
  if (tail.trim() || segments.length === 0) {
    segments.push({ kind: "md", content: tail, headingOffset });
  }
  return segments;
}

/** 渲染单段 Markdown 并注入顺序标题锚点 id="md-h-N" 及友好任务复选框 */
export function renderMarkdownSegmentHtml(src: string, startHeadingIndex = 0): string {
  let hCursor = startHeadingIndex;
  const html = renderSafeMarkdown(src);
  return html
    .replace(/<h([1-4])(\s|>)/g, (_m, lvl: string, tail: string) => `<h${lvl} id="md-h-${hCursor++}"${tail}`)
    .replace(/<li>\s*\[ \]\s*/g, '<li class="md-task-item"><span class="md-task-box" aria-hidden="true">☐</span> ')
    .replace(/<li>\s*\[[xX]\]\s*/g, '<li class="md-task-item md-task-done"><span class="md-task-box" aria-hidden="true">☑</span> ');
}

function escapeTitle(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 生成可离线打开或打印/导出 PDF 的独立精美 HTML 文档 */
export function buildStandaloneMarkdownHtml(title: string, src: string): string {
  const bodyHtml = renderMarkdownSegmentHtml(src, 0);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeTitle(title)}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 40px 24px 72px;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif;
      color: #18181b;
      background: #ffffff;
      line-height: 1.75;
      font-size: 15px;
    }
    article { max-width: 780px; margin: 0 auto; }
    h1, h2, h3, h4 { color: #09090b; line-height: 1.35; margin: 1.4em 0 0.6em; font-weight: 700; }
    h1 { font-size: 1.75rem; border-bottom: 1px solid #e4e4e7; padding-bottom: 0.4rem; }
    h2 { font-size: 1.32rem; }
    h3 { font-size: 1.08rem; }
    p { margin: 0.75em 0; }
    ul, ol { padding-left: 1.4em; margin: 0.6em 0; }
    li { margin: 0.25em 0; }
    li.md-task-item { list-style: none; margin-left: -1.1em; }
    li.md-task-done { color: #71717a; text-decoration: line-through; }
    blockquote { margin: 1em 0; padding: 0.4em 1em; border-left: 3px solid #2563eb; background: #f8fafc; color: #3f3f46; border-radius: 0 8px 8px 0; }
    code { font-family: "SF Mono", ui-monospace, Menlo, monospace; font-size: 0.88em; background: #f4f4f5; padding: 0.12em 0.35em; border-radius: 4px; }
    .code-block-wrap { margin: 1em 0; border: 1px solid #e4e4e7; border-radius: 10px; overflow: hidden; background: #fafafa; }
    .code-block-header { display: flex; justify-content: space-between; align-items: center; padding: 6px 12px; background: #f4f4f5; border-bottom: 1px solid #e4e4e7; font-size: 11px; color: #71717a; font-family: ui-monospace, monospace; }
    .code-header-actions { display: none; }
    pre { margin: 0; padding: 12px 14px; overflow-x: auto; font-size: 12.5px; line-height: 1.6; }
    pre code { background: transparent; padding: 0; }
    .md-table-wrap { overflow-x: auto; margin: 1em 0; }
    table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    th, td { border: 1px solid #e4e4e7; padding: 7px 10px; text-align: left; }
    th { background: #f4f4f5; font-weight: 600; }
    hr { border: 0; border-top: 1px solid #e4e4e7; margin: 1.5em 0; }
    @media print {
      body { padding: 16px; }
      .code-block-wrap { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <article>${bodyHtml}</article>
</body>
</html>`;
}
