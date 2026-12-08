import { marked } from "marked";
import DOMPurify from "dompurify";
import katex from "katex";
import { displayLangLabel, highlightEscapedCode } from "./highlight";

marked.setOptions({
  gfm: true,
  breaks: true,
});

export function formatMathTex(expr: string, displayMode: boolean): string {
  const cleanExpr = String(expr || "").trim();
  if (!cleanExpr) return "";
  try {
    return katex.renderToString(cleanExpr, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: "htmlAndMathml",
    });
  } catch {
    return cleanExpr.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
}

/**
 * 将 Markdown 安全渲染为净化后的 HTML：
 * - 支持 app:<type>/<id> 软件内引用标签
 * - 支持完整 KaTeX 数学公式（$$...$$ 块级与 $...$ 行内，自动避开代码块和纯金额）
 * - 经 DOMPurify 严格清洗，禁止 script / on* 事件 / javascript: URI
 * - 为表格包一层横向滚动容器，为代码块注入语言头栏、语法高亮、复制按钮与长代码块一键折叠
 */
export function renderSafeMarkdown(src: string): string {
  if (!src) return "";

  // 1) 先暂存围栏代码块与行内代码，防止数学公式或 app: 引用误改代码原文
  const savedCode: string[] = [];
  const holdCode = (raw: string) => {
    const idx = savedCode.length;
    savedCode.push(raw);
    return `%%CODE_HOLD_${idx}%%`;
  };
  let prepped = src
    .replace(/```[\s\S]*?```/g, holdCode)
    .replace(/`[^`\n]+`/g, holdCode);

  // 2) 软件内引用标签
  prepped = prepped.replace(
    /\[([^\]]+)\]\(app:([a-z]+)(?:\/([^)\r\n]+))?\)/g,
    (_m, label: string, type: string, id?: string) => {
      const safeType = type.replace(/[^a-z]/g, "");
      const safeId = (id ?? "").trim().replace(/"/g, "&quot;");
      return `<a href="#app-ref" class="app-ref-pill" data-ref-type="${safeType}" data-ref-id="${safeId}">${label}</a>`;
    },
  );

  // 3) 暂存数学公式（块级 $$...$$ 与行内 $...$），使用 KaTeX 安全渲染后注入
  const mathSlots: string[] = [];
  const holdMath = (html: string) => {
    const idx = mathSlots.length;
    mathSlots.push(html);
    return `%%MATH_HOLD_${idx}%%`;
  };
  prepped = prepped.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) =>
    holdMath(`<div class="math-block overflow-x-auto">${formatMathTex(expr, true)}</div>`),
  );
  prepped = prepped.replace(/\$([^\s$][^$\n]*?[^\s$]|[^\s$0-9])\$/g, (m, expr: string) => {
    if (/^\d[\d,.\s]*$/.test(expr)) return m;
    return holdMath(`<span class="math-inline">${formatMathTex(expr, false)}</span>`);
  });

  // 3.5) 修复 CommonMark 在中文字符与中英文引号相邻时（如 把**"客观事实"**）无法识别加粗的经典缺陷
  prepped = prepped.replace(/\*\*(?=[^\s*])([^\n*]+?)(?<=[^\s*])\*\*/g, (m, inner: string) => {
    if (inner.includes("%%CODE_HOLD_") || inner.includes("%%MATH_HOLD_")) return m;
    return `<strong>${inner}</strong>`;
  });

  // 4) 还原代码段并交给 marked + DOMPurify
  prepped = prepped.replace(/%%CODE_HOLD_(\d+)%%/g, (_m, idx: string) => savedCode[Number(idx)] ?? "");

  const rawHtml = marked.parse(prepped, { async: false }) as string;
  const clean = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: [
      "p", "br", "strong", "em", "del", "code", "pre", "blockquote",
      "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
      "a", "table", "thead", "tbody", "tr", "th", "td", "hr", "span", "sub", "sup",
    ],
    ALLOWED_ATTR: ["href", "target", "rel", "class", "data-ref-type", "data-ref-id"],
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ["data-ref-type", "data-ref-id"],
  });

  // 5) 还原安全转义后的数学公式
  const withMath = clean.replace(/%%MATH_HOLD_(\d+)%%/g, (_m, idx: string) => mathSlots[Number(idx)] ?? "");

  // 6) 为表格包一层横向滚动容器，防止宽表格撑破消息卡片
  const withTables = withMath.replace(
    /<table>([\s\S]*?)<\/table>/g,
    '<div class="md-table-wrap"><table>$1</table></div>',
  );

  // 7) 为每个代码块注入语言标题栏、语法高亮、复制按钮，超长代码块（> 30 行）默认折叠并支持一键展开
  return withTables.replace(
    /<pre><code(?:\s+class="language-([a-zA-Z0-9_+-]+)")?>([\s\S]*?)<\/code><\/pre>/g,
    (_match, lang: string | undefined, innerEscaped: string) => {
      const safeLang = (lang ?? "").replace(/[^a-zA-Z0-9_+-]/g, "");
      const label = displayLangLabel(safeLang);
      const lineCount = innerEscaped.replace(/\n$/, "").split("\n").length;
      const isLong = lineCount > 30;
      const highlighted = highlightEscapedCode(innerEscaped, safeLang);
      const clsAttr = safeLang ? ` class="language-${safeLang}"` : "";
      const toggleBtn = isLong
        ? `<button type="button" class="code-toggle-btn" data-toggle-code="1" data-lines="${lineCount}">展开全部 (${lineCount} 行)</button>`
        : "";
      const canvasBtn = `<button type="button" class="code-canvas-btn" data-open-canvas="1" data-lang="${safeLang || "text"}">画布</button>`;
      return (
        `<div class="code-block-wrap${isLong ? " code-collapsed" : ""}">` +
        `<div class="code-block-header">` +
        `<span class="code-lang-badge">${label}${isLong ? ` · ${lineCount} 行` : ""}</span>` +
        `<div class="code-header-actions">` +
        toggleBtn +
        canvasBtn +
        `<button type="button" class="code-copy-btn" data-copy-code="1">复制</button>` +
        `</div>` +
        `</div>` +
        `<pre><code${clsAttr}>${highlighted}</code></pre>` +
        `</div>`
      );
    },
  );
}

/** 仅在 HTML 文本节点区间高亮搜索词，绝不破坏标签、属性或已有高亮结构 */
export function highlightSearchHtml(html: string, query: string): string {
  const q = query.trim();
  if (!q || !html) return html;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${escaped})`, "gi");
  return html.replace(/(<[^>]+>)|([^<]+)/g, (_m, tag?: string, text?: string) => {
    if (tag) return tag;
    if (!text) return "";
    return text.replace(re, '<mark class="msg-search-mark">$1</mark>');
  });
}
