/**
 * 轻量零依赖多语言语法高亮器（用于已由 DOMPurify 净化/转义的 HTML 文本，或纯文本）。
 * 设计原则：单遍正则分词，绝不破坏 HTML 实体（&lt; &gt; &amp; &quot;），同时适配浅色与深色主题 CSS 变量。
 */

const KEYWORDS: Record<string, Set<string>> = {
  js: new Set([
    "const", "let", "var", "function", "return", "if", "else", "for", "while", "do", "switch", "case", "break",
    "continue", "default", "try", "catch", "finally", "throw", "new", "class", "extends", "implements", "interface",
    "type", "enum", "import", "export", "from", "as", "async", "await", "yield", "typeof", "instanceof", "in", "of",
    "void", "null", "undefined", "true", "false", "this", "super", "public", "private", "protected", "readonly",
    "static", "abstract", "declare", "namespace", "keyof", "infer", "satisfies",
  ]),
  py: new Set([
    "def", "class", "return", "if", "elif", "else", "for", "while", "break", "continue", "pass", "try", "except",
    "finally", "raise", "with", "as", "import", "from", "lambda", "yield", "async", "await", "and", "or", "not",
    "in", "is", "None", "True", "False", "self", "global", "nonlocal", "assert", "del", "match", "case",
  ]),
  sh: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "case", "esac", "function", "local",
    "export", "readonly", "return", "exit", "echo", "printf", "cd", "ls", "grep", "awk", "sed", "curl", "git",
    "bun", "npm", "npx", "pnpm", "yarn", "docker", "true", "false",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "ON", "GROUP", "BY", "ORDER", "ASC", "DESC",
    "LIMIT", "OFFSET", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "ALTER", "DROP",
    "INDEX", "AS", "AND", "OR", "NOT", "NULL", "IS", "IN", "EXISTS", "DISTINCT", "COUNT", "SUM", "AVG", "MAX", "MIN",
    "CASE", "WHEN", "THEN", "ELSE", "END", "HAVING", "UNION", "ALL",
  ]),
  rust: new Set([
    "fn", "let", "mut", "const", "struct", "enum", "impl", "trait", "for", "in", "while", "loop", "if", "else",
    "match", "return", "pub", "mod", "use", "crate", "self", "Self", "super", "where", "async", "await", "move",
    "ref", "type", "unsafe", "extern", "true", "false", "Some", "None", "Ok", "Err",
  ]),
  go: new Set([
    "func", "var", "const", "type", "struct", "interface", "package", "import", "return", "if", "else", "for",
    "range", "switch", "case", "default", "break", "continue", "go", "defer", "chan", "select", "map", "make",
    "new", "nil", "true", "false", "error",
  ]),
};

export function normalizeLang(raw?: string): string {
  const l = (raw ?? "").trim().toLowerCase();
  if (!l) return "";
  if (["ts", "tsx", "typescript", "js", "jsx", "javascript", "mjs", "cjs"].includes(l)) return "js";
  if (["py", "python"].includes(l)) return "py";
  if (["sh", "bash", "zsh", "shell"].includes(l)) return "sh";
  if (l === "sql") return "sql";
  if (l === "json" || l === "jsonc") return "json";
  if (l === "css" || l === "scss") return "css";
  if (l === "rs" || l === "rust") return "rust";
  if (l === "go" || l === "golang") return "go";
  if (l === "html" || l === "xml" || l === "svg") return "html";
  return l;
}

export function displayLangLabel(raw?: string): string {
  const l = (raw ?? "").trim().toLowerCase();
  if (!l) return "CODE";
  const map: Record<string, string> = {
    ts: "TypeScript",
    tsx: "TSX",
    typescript: "TypeScript",
    js: "JavaScript",
    jsx: "JSX",
    javascript: "JavaScript",
    py: "Python",
    python: "Python",
    sh: "Shell",
    bash: "Bash",
    zsh: "Zsh",
    json: "JSON",
    sql: "SQL",
    css: "CSS",
    html: "HTML",
    svg: "SVG",
    mermaid: "Mermaid",
    rs: "Rust",
    rust: "Rust",
    go: "Go",
    md: "Markdown",
    markdown: "Markdown",
    yaml: "YAML",
    yml: "YAML",
    csv: "CSV",
  };
  return map[l] ?? l.toUpperCase();
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * 对已经过 HTML 转义（DOMPurify 清洗输出）的代码内容进行语法着色。
 * 绝不引入非 span 标签或内联事件。
 */
export function highlightEscapedCode(escapedCode: string, rawLang?: string): string {
  if (!escapedCode) return "";
  const lang = normalizeLang(rawLang);
  if (!lang || lang === "text" || lang === "txt" || lang === "plain") return escapedCode;

  if (lang === "json") {
    return escapedCode.replace(
      /(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g,
      (m, str, colon, boolVal, num) => {
        if (str) {
          return colon
            ? `<span class="syn-type">${str}</span>${colon}`
            : `<span class="syn-str">${str}</span>`;
        }
        if (boolVal) return `<span class="syn-kw">${boolVal}</span>`;
        if (num) return `<span class="syn-num">${num}</span>`;
        return m;
      },
    );
  }

  if (lang === "html") {
    return escapedCode.replace(
      /(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?[a-zA-Z][\w:-]*)|(\/?&gt;)|(\s[a-zA-Z_:][\w:.-]*)(=)(&quot;[^&]*?&quot;|'[^']*?')/g,
      (m, com, tagOpen, tagClose, attr, eq, val) => {
        if (com) return `<span class="syn-com">${com}</span>`;
        if (tagOpen) return `<span class="syn-kw">${tagOpen}</span>`;
        if (tagClose) return `<span class="syn-kw">${tagClose}</span>`;
        if (attr) return `<span class="syn-type">${attr}</span>${eq}<span class="syn-str">${val}</span>`;
        return m;
      },
    );
  }

  if (lang === "css") {
    return escapedCode.replace(
      /(\/\*[\s\S]*?\*\/)|(&quot;.*?&quot;|'.*?')|(@[\w-]+)|([a-z-]+)(\s*:)|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|ms|s|deg)?\b)/g,
      (m, com, str, at, prop, colon, num) => {
        if (com) return `<span class="syn-com">${com}</span>`;
        if (str) return `<span class="syn-str">${str}</span>`;
        if (at) return `<span class="syn-kw">${at}</span>`;
        if (prop) return `<span class="syn-type">${prop}</span>${colon}`;
        if (num) return `<span class="syn-num">${num}</span>`;
        return m;
      },
    );
  }

  const kwSet = KEYWORDS[lang] ?? KEYWORDS.js!;
  const isHashComment = lang === "py" || lang === "sh";
  const isDashComment = lang === "sql";

  const tokenRe = isHashComment
    ? /(#[^\n]*)|(&quot;(?:\\.|[^&\n]|&(?!quot;))*?&quot;|'(?:\\.|[^'\n])*'|`[^`]*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_][\w]*)\b(?=\s*\()|\b([A-Z][A-Za-z0-9_]*)\b|\b([A-Za-z_][\w]*)\b/g
    : isDashComment
    ? /(--[^\n]*|\/\*[\s\S]*?\*\/)|(&quot;(?:\\.|[^&\n]|&(?!quot;))*?&quot;|'(?:\\.|[^'\n])*')|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_][\w]*)\b(?=\s*\()|\b([A-Za-z_][\w]*)\b/g
    : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(&quot;(?:\\.|[^&\n]|&(?!quot;))*?&quot;|'(?:\\.|[^'\n])*'|`(?:\\.|[^`])*`)|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)\b(?=\s*\()|\b([A-Z][A-Za-z0-9_]*)\b|\b([A-Za-z_$][\w$]*)\b/g;

  return escapedCode.replace(tokenRe, (m, com, str, num, fn, pascal, ident) => {
    if (com) return `<span class="syn-com">${com}</span>`;
    if (str) return `<span class="syn-str">${str}</span>`;
    if (num) return `<span class="syn-num">${num}</span>`;
    if (fn) {
      if (kwSet.has(lang === "sql" ? fn.toUpperCase() : fn)) return `<span class="syn-kw">${fn}</span>`;
      return `<span class="syn-fn">${fn}</span>`;
    }
    if (pascal) {
      if (kwSet.has(lang === "sql" ? pascal.toUpperCase() : pascal)) return `<span class="syn-kw">${pascal}</span>`;
      return `<span class="syn-type">${pascal}</span>`;
    }
    if (ident) {
      const check = lang === "sql" ? ident.toUpperCase() : ident;
      if (kwSet.has(check)) return `<span class="syn-kw">${ident}</span>`;
    }
    return m;
  });
}

export function highlightRawCode(rawCode: string, rawLang?: string): string {
  return highlightEscapedCode(escapeHtml(rawCode), rawLang);
}
