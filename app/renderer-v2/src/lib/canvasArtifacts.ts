export interface ArtifactLike {
  id?: string;
  title: string;
  language: string;
  code: string;
  filePath?: string;
  imageSrc?: string;
  /** 附件提取正文路径（用于 .docx/.xlsx 等二进制文档的只读文本预览兜底） */
  textPath?: string;
  /** 文件字节大小（可选，用于二进制文件信息卡片展示） */
  size?: number;
  source?: string;
}

export interface CanvasChatMsgLike {
  id?: number;
  role: "user" | "assistant" | "system" | string;
  content: string | any[];
  createdAt: number;
}

export interface CanvasCheckpointLike {
  id: string;
  path: string;
  existed: boolean;
  added: number;
  removed: number;
  createdAt?: number;
  undone?: boolean;
}

export type ArtifactSource = "codeblock" | "document" | "checkpoint" | "image" | "block" | "scratch";

export interface CanvasArtifact extends ArtifactLike {
  id: string;
  source: ArtifactSource;
  /** 磁盘绝对路径（用于 checkpoint / file / image 产物回写与定位） */
  filePath?: string;
  /** 图片展示 URL（file:// 或 data:image/...） */
  imageSrc?: string;
  /** 来源消息索引，方便回跳 */
  msgIdx?: number;
  /** 来源时间戳 */
  createdAt?: number;
  /** 是否需要先通过 system.readFile 懒加载源码 */
  lazyFile?: boolean;
  /** Diff 变更统计（仅 checkpoint 产物） */
  diffStats?: { added: number; removed: number; existed: boolean };
}

const EXT_LANG_MAP: Record<string, string> = {
  html: "html",
  htm: "html",
  svg: "svg",
  mmd: "mermaid",
  mermaid: "mermaid",
  json: "json",
  jsonl: "json",
  csv: "csv",
  tsv: "csv",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  ts: "ts",
  tsx: "tsx",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
  css: "css",
  scss: "css",
  less: "css",
  py: "python",
  swift: "swift",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  rb: "ruby",
  sh: "bash",
  zsh: "bash",
  bash: "bash",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  plist: "xml",
  txt: "text",
  log: "text",
  conf: "text",
  ini: "ini",
  env: "bash",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cc: "cpp",
  cs: "csharp",
  php: "php",
  vue: "html",
  svelte: "html",
  graphql: "graphql",
  gql: "graphql",
  proto: "protobuf",
  diff: "diff",
  patch: "diff",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  bmp: "image",
  ico: "image",
  avif: "image",
  pdf: "pdf",
  mp4: "video",
  mov: "video",
  m4v: "video",
  webm: "video",
  mkv: "video",
  avi: "video",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  aac: "audio",
  flac: "audio",
  ogg: "audio",
};

const VISUAL_LANGS = new Set(["html", "svg", "mermaid", "json", "csv", "markdown", "md", "image", "pdf", "video", "audio"]);
const DIRECT_MEDIA_LANGS = new Set(["image", "pdf", "video", "audio"]);

export function inferLanguageFromPath(filePath: string): string {
  const clean = stripFileHashAndQuery(filePath);
  const base = clean.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "text";
  const ext = base.slice(dot + 1).toLowerCase();
  return EXT_LANG_MAP[ext] ?? ext;
}

export function normalizeArtifactLang(lang: string): string {
  const l = (lang || "text").trim().toLowerCase();
  if (l === "htm") return "html";
  if (l === "mmd") return "mermaid";
  if (l === "md") return "markdown";
  return l;
}

export function isVisualArtifactLang(lang: string): boolean {
  return VISUAL_LANGS.has(normalizeArtifactLang(lang));
}

export function isDirectMediaLang(lang: string): boolean {
  return DIRECT_MEDIA_LANGS.has(normalizeArtifactLang(lang));
}

export function stripFileHashAndQuery(p: string): string {
  return String(p || "").trim().replace(/[?#].*$/, "");
}

/** 将 file:// URL 或本地路径归一化为本机文件路径 */
export function normalizeLocalFilePath(raw: string): string {
  let s = String(raw || "").trim();
  if (!s) return "";
  if (/^file:\/\//i.test(s)) {
    s = s.replace(/^file:\/\/(?:localhost)?/i, "");
    try {
      s = decodeURIComponent(s);
    } catch {
      /* keep raw */
    }
  }
  s = stripFileHashAndQuery(s);
  return s;
}

function smartCodeTitle(lang: string, code: string, fallbackIndex: number): string {
  const l = normalizeArtifactLang(lang);
  if (l === "html") {
    const titleMatch = code.match(/<title[^>]*>([^<]{1,60})<\/title>/i);
    if (titleMatch?.[1]?.trim()) return titleMatch[1].trim();
    const h1Match = code.match(/<h1[^>]*>([^<]{1,60})<\/h1>/i);
    if (h1Match?.[1]?.trim()) return h1Match[1].trim();
    return `HTML 实时页面 #${fallbackIndex}`;
  }
  if (l === "svg") return `SVG 矢量画布 #${fallbackIndex}`;
  if (l === "mermaid") {
    const first = code.trim().split(/\r?\n/)[0] ?? "";
    if (/sequenceDiagram/i.test(first)) return `Mermaid 时序图 #${fallbackIndex}`;
    return `Mermaid 架构图 #${fallbackIndex}`;
  }
  if (l === "markdown") {
    const h = code.match(/^#{1,3}\s+(.{1,48})/m);
    if (h?.[1]?.trim()) return h[1].trim();
    return `Markdown 文档 #${fallbackIndex}`;
  }
  if (l === "json") return `JSON 结构树 #${fallbackIndex}`;
  if (l === "csv") return `CSV 数据表 #${fallbackIndex}`;
  const fileHint = code.match(/^(?:\/\/|#|\/\*|<!--)\s*([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8})/);
  if (fileHint?.[1]) return fileHint[1];
  return `代码产物 (${l.toUpperCase()}) #${fallbackIndex}`;
}

export function toFileUrl(p: string): string {
  if (!p) return "";
  if (/^(?:data:|https?:|file:)/i.test(p)) return p;
  return `file://${encodeURI(p).replace(/#/g, "%23").replace(/\?/g, "%3F")}`;
}

/** 根据本地文件路径构建统一的画布产物描述（图片/PDF/音视频直出，文本/代码按需读取） */
export function createFileArtifact(opts: {
  path: string;
  name?: string;
  textPath?: string;
  size?: number;
  id?: string;
  msgIdx?: number;
  createdAt?: number;
}): CanvasArtifact {
  const fp = normalizeLocalFilePath(opts.path);
  const lang = inferLanguageFromPath(fp);
  const fallbackName = fp.split(/[\\/]/).slice(-2).join("/") || fp;
  const title = (opts.name && opts.name.trim()) || fallbackName;
  const isMedia = isDirectMediaLang(lang);
  return {
    id: opts.id || `file-${fp}`,
    source: lang === "image" ? "image" : "checkpoint",
    title,
    language: lang,
    code: isMedia ? fp : "",
    filePath: fp,
    imageSrc: isMedia ? toFileUrl(fp) : undefined,
    textPath: opts.textPath || undefined,
    size: typeof opts.size === "number" ? opts.size : undefined,
    lazyFile: !isMedia,
    msgIdx: opts.msgIdx,
    createdAt: opts.createdAt,
  };
}

function resolveImgFromBlock(b: any): { src: string; alt: string; path?: string } | null {
  if (!b || b.type !== "image") return null;
  const raw = b.dataUrl || b.url || b.src || (b.path ? toFileUrl(String(b.path)) : "");
  if (!raw) return null;
  const path = typeof b.path === "string" && b.path ? b.path : undefined;
  const alt = String(b.caption || b.alt || (path ? path.split(/[\\/]/).pop() : "") || "会话截图");
  return { src: String(raw), alt, path };
}

/**
 * 全链路聚合当前会话的全部画布产物：
 * 1. 所有助手消息（及实时流式输出）中的可视化/代码围栏块（HTML / SVG / Mermaid / JSON / CSV / Markdown / 代码）
 * 2. 独立 code / file ContentBlock
 * 3. 会话落盘文件（Checkpoints 中 fs.write / fs.edit 修改或新建的真实文件，点击即实时读取并支持直接回写保存）
 * 4. 会话图片/截图产物（如 iOS 模拟器截图、浏览器截图等）
 */
export function collectSessionArtifacts(
  messages: CanvasChatMsgLike[],
  checkpoints: CanvasCheckpointLike[] = [],
  liveBlocks?: any[],
): CanvasArtifact[] {
  const out: CanvasArtifact[] = [];
  const seenKeys = new Set<string>();
  let codeCounter = 0;

  const pushUnique = (item: CanvasArtifact, dedupeKey: string) => {
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    out.push(item);
  };

  const scanBlocks = (blocks: any[], msgIdx: number, createdAt: number, isAssistant: boolean) => {
    // 仅将结构化长文档（含明确多级标题或表格，排除普通口语化过程播报）聚合到画布；普通回复可随时点消息下方「画布」按钮手动打开
    if (isAssistant) {
      const fullAssistantText = blocks
        .filter((b) => b && b.type === "text" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("\n\n")
        .trim();
      const headingMatches = fullAssistantText.match(/^#{1,4}\s+\S/gm) ?? [];
      const hasMdTable = /\|.+\|\n\|[\s:-]+\|/.test(fullAssistantText);
      const startsWithNarration = /^(?:先查一下|我先|好的[，,。]|收到[，,。]|下面我|正在为你|让我先)/.test(fullAssistantText);
      const isStructuredDoc =
        fullAssistantText.length >= 240 &&
        ((headingMatches.length >= 2 || (headingMatches.length >= 1 && hasMdTable)) ||
          (!startsWithNarration && headingMatches.length >= 1 && fullAssistantText.length >= 900));
      if (isStructuredDoc) {
        const headingMatch = fullAssistantText.match(/^#{1,4}\s+(.{1,48})/m);
        const firstLine = fullAssistantText.split(/\r?\n/).find((l) => l.trim())?.replace(/^[#>*\-\s]+/, "").trim() ?? "";
        const docTitle =
          headingMatch?.[1]?.trim() ||
          (firstLine ? (firstLine.length > 32 ? `${firstLine.slice(0, 31)}…` : firstLine) : `Markdown 文档 #${msgIdx + 1}`);
        pushUnique(
          {
            id: `doc-${msgIdx >= 0 ? msgIdx : "live"}`,
            source: "document",
            title: docTitle,
            language: "markdown",
            code: fullAssistantText,
            msgIdx: msgIdx >= 0 ? msgIdx : undefined,
            createdAt,
          },
          `doc:${fullAssistantText.slice(0, 120)}:${fullAssistantText.length}`,
        );
      }
    }

    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if (!b || typeof b !== "object") continue;

      if (b.type === "text" && isAssistant && typeof b.text === "string") {
        const re = /```([a-zA-Z0-9_+-]*)\s*\n([\s\S]*?)```/g;
        let match: RegExpExecArray | null;
        while ((match = re.exec(b.text)) !== null) {
          const lang = normalizeArtifactLang(match[1] || "text");
          const code = (match[2] || "").trim();
          if (!code) continue;
          const lines = code.split("\n").length;
          const keep = isVisualArtifactLang(lang) || lines >= 4 || code.length >= 160;
          if (!keep) continue;
          codeCounter += 1;
          const id = `code-${msgIdx}-${bi}-${codeCounter}`;
          pushUnique(
            {
              id,
              source: "codeblock",
              title: smartCodeTitle(lang, code, codeCounter),
              language: lang,
              code,
              msgIdx: msgIdx >= 0 ? msgIdx : undefined,
              createdAt,
            },
            `code:${lang}:${code.slice(0, 120)}:${code.length}`,
          );
        }
      } else if (b.type === "code" && typeof b.code === "string" && b.code.trim()) {
        codeCounter += 1;
        const lang = normalizeArtifactLang(b.language || b.lang || "text");
        const code = b.code.trim();
        pushUnique(
          {
            id: `blk-code-${msgIdx}-${bi}`,
            source: "block",
            title: b.filename || b.title || smartCodeTitle(lang, code, codeCounter),
            language: lang,
            code,
            filePath: typeof b.path === "string" ? b.path : undefined,
            msgIdx: msgIdx >= 0 ? msgIdx : undefined,
            createdAt,
          },
          `code:${lang}:${code.slice(0, 120)}:${code.length}`,
        );
      } else if (b.type === "image") {
        const img = resolveImgFromBlock(b);
        if (img) {
          pushUnique(
            {
              id: `img-${msgIdx}-${bi}`,
              source: "image",
              title: img.alt,
              language: "image",
              code: img.path || img.src,
              imageSrc: img.src,
              filePath: img.path,
              msgIdx: msgIdx >= 0 ? msgIdx : undefined,
              createdAt,
            },
            `img:${img.path || img.src}`,
          );
        }
      } else if (b.type === "file" && typeof b.path === "string" && b.path.trim()) {
        const fp = normalizeLocalFilePath(b.path);
        const name = (typeof b.name === "string" && b.name.trim()) || fp.split(/[\\/]/).pop() || fp;
        const item = createFileArtifact({
          path: fp,
          name,
          textPath: typeof b.textPath === "string" ? b.textPath : undefined,
          size: typeof b.size === "number" ? b.size : undefined,
          id: `file-${msgIdx}-${bi}`,
          msgIdx: msgIdx >= 0 ? msgIdx : undefined,
          createdAt,
        });
        pushUnique(item, item.language === "image" ? `img:${fp}` : `file:${fp}`);
      }
    }
  };

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m) continue;
    const isAssistant = m.role === "assistant";
    if (Array.isArray(m.content)) {
      scanBlocks(m.content, i, m.createdAt || 0, isAssistant);
    } else if (isAssistant && typeof m.content === "string") {
      scanBlocks([{ type: "text", text: m.content }], i, m.createdAt || 0, true);
    }
  }

  if (Array.isArray(liveBlocks) && liveBlocks.length > 0) {
    scanBlocks(liveBlocks, -1, Date.now(), true);
  }

  // 合并 Checkpoints 落盘文件（每个路径保留最新一次有效变更）
  const latestCpByPath = new Map<string, CanvasCheckpointLike>();
  for (const cp of checkpoints) {
    if (!cp?.path || cp.undone) continue;
    const prev = latestCpByPath.get(cp.path);
    if (!prev || (cp.createdAt ?? 0) >= (prev.createdAt ?? 0)) {
      latestCpByPath.set(cp.path, cp);
    }
  }
  for (const cp of latestCpByPath.values()) {
    const lang = inferLanguageFromPath(cp.path);
    const shortName = cp.path.split(/[\\/]/).slice(-2).join("/");
    const item = createFileArtifact({
      path: cp.path,
      name: shortName,
      id: lang === "image" ? `cp-img-${cp.id}` : `cp-${cp.id}`,
      createdAt: cp.createdAt,
    });
    item.diffStats = { added: cp.added, removed: cp.removed, existed: cp.existed };
    pushUnique(item, lang === "image" ? `img:${cp.path}` : `file:${cp.path}`);
  }

  // 按优先级与时间排序：同一会话里，用户最想看的可视化/文档/截图排在前面，普通源码落盘文件按最新排在后面
  const priorityOf = (a: CanvasArtifact): number => {
    if (a.source === "scratch") return 4;
    if (a.source === "document" || a.source === "codeblock" || a.source === "block") {
      return isVisualArtifactLang(a.language) ? 3 : 2;
    }
    if (a.language === "image") return 3;
    if (isVisualArtifactLang(a.language)) return 2;
    return 1;
  };
  out.sort((a, b) => {
    const pDiff = priorityOf(b) - priorityOf(a);
    if (pDiff !== 0) return pDiff;
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });
  return out;
}

export const CANVAS_SCRATCH_TEMPLATES: Record<"html" | "svg" | "mermaid" | "markdown", CanvasArtifact> = {
  html: {
    id: "scratch-html",
    source: "scratch",
    title: "交互式 HTML 草稿画布",
    language: "html",
    code: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>交互原型画布</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #f8fafc; color: #0f172a; padding: 24px; }
    .card { max-width: 480px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 20px; box-shadow: 0 8px 24px rgba(15,23,42,.06); }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 16px; font-size: 13px; color: #475569; line-height: 1.6; }
    button { background: #2563eb; color: #fff; border: 0; border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
    button:hover { background: #1d4ed8; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Harness 实时交互画布</h1>
    <p>点击顶部「分屏」可边改代码边看实时渲染，支持桌面/平板/手机视口切换与 JS 运行报错自动捕获。</p>
    <button id="btn">点我测试交互 (0)</button>
  </div>
  <script>
    let n = 0;
    document.getElementById('btn').onclick = (e) => { e.target.textContent = '点我测试交互 (' + (++n) + ')'; };
  </script>
</body>
</html>`,
  },
  mermaid: {
    id: "scratch-mermaid",
    source: "scratch",
    title: "Mermaid 架构图草稿",
    language: "mermaid",
    code: `flowchart LR
  User[用户输入需求] --> Master[架构主控]
  Master --> Plan{任务拆解}
  Plan -->|代码| Coder[代码执行手]
  Plan -->|审阅| Reviewer[Diff 审阅员]
  Coder --> Canvas[实时画布验收]
  Reviewer --> Canvas`,
  },
  svg: {
    id: "scratch-svg",
    source: "scratch",
    title: "SVG 矢量草稿",
    language: "svg",
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" width="320" height="180">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#7c3aed"/>
    </linearGradient>
  </defs>
  <rect width="320" height="180" rx="20" fill="url(#g)"/>
  <circle cx="84" cy="90" r="34" fill="rgba(255,255,255,0.2)"/>
  <text x="140" y="84" fill="#ffffff" font-family="-apple-system,sans-serif" font-size="18" font-weight="700">Harness Canvas</text>
  <text x="140" y="108" fill="rgba(255,255,255,0.85)" font-family="-apple-system,sans-serif" font-size="12">矢量实时编辑 · 导出 SVG</text>
</svg>`,
  },
  markdown: {
    id: "scratch-markdown",
    source: "scratch",
    title: "Markdown 文档草稿",
    language: "markdown",
    code: `# 设计与验收文档

## 核心目标
- **实时预览**：左侧编辑 Markdown，右侧即时排版
- **双向联动**：支持一键让智能体基于当前内容继续润色或落地实现

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| 方案设计 | 已完成 | 完成架构与接口约定 |
| 编码实现 | 进行中 | 对接画布与时间轴 |`,
  },
};
