import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { writeJsonAtomic } from "./atomic-fs";
import type { VectorEmbedder } from "./semantic-recall";

export interface KnowledgeFolder {
  id: string;
  name: string;
  path: string;
  kind?: "folder" | "file";
  projectId?: string;
  fileCount: number;
  chunkCount: number;
  extCounts?: Record<string, number>;
  watching?: boolean;
  indexedAt: number;
}

export interface KnowledgeChunk {
  id: string;
  folderId: string;
  path: string;
  relPath: string;
  startLine: number;
  endLine: number;
  text: string;
}

export interface KnowledgeSearchHit {
  folderId: string;
  folderName: string;
  path: string;
  relPath: string;
  startLine: number;
  endLine: number;
  score: number;
  matchMode?: "hybrid" | "bm25" | "semantic";
  snippet: string;
}

interface StoredFileMeta {
  mtimeMs: number;
  size: number;
  chunks: KnowledgeChunk[];
}

interface KnowledgeIndexFile {
  version: 1;
  folders: KnowledgeFolder[];
  files: Record<string, StoredFileMeta>;
}

interface KnowledgeVectorCache {
  embedderId: string;
  /** chunkId -> [sha1Prefix, base64(Float32Array)] */
  vectors: Record<string, [string, string]>;
}

const RICH_DOC_EXT = new Set([".docx", ".doc", ".rtf", ".odt", ".pdf"]);

const INDEXABLE_EXT = new Set([
  ".md", ".markdown", ".txt", ".rst", ".org",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".py", ".go", ".rs", ".java", ".swift", ".kt", ".c", ".cpp", ".h",
  ".json", ".yaml", ".yml", ".toml", ".ini", ".csv", ".sql", ".html", ".css",
  ...RICH_DOC_EXT,
]);

const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", ".next", ".nuxt",
  "out", "target", "__pycache__", ".venv", "venv", ".cache", ".turbo", "coverage",
]);

const MAX_FILE_BYTES = 512_000;
const MAX_RICH_DOC_BYTES = 20_000_000;
const MAX_FILES_PER_FOLDER = 5_000;
const CHUNK_LINES = 32;
const CHUNK_OVERLAP = 6;

const hashChunk = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 12);
const vecToB64 = (v: number[]) => Buffer.from(new Float32Array(v).buffer).toString("base64");
const b64ToVec = (s: string) => {
  const b = Buffer.from(s, "base64");
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
};

function dotProduct(a: Float32Array | number[], b: Float32Array | number[]): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}

/**
 * macOS 原生 PDFKit 提取任意压缩/中文 PDF 文本（零第三方依赖，经 argv 传参防注入）
 */
function extractPdfWithMacOsPdfKit(absPath: string): string | null {
  if (process.platform !== "darwin" || !existsSync("/usr/bin/osascript")) return null;
  const script = `
ObjC.import("PDFKit");
function run(argv) {
  var p = argv[0];
  if (!p) return "";
  var url = $.NSURL.fileURLWithPath(p);
  var doc = $.PDFDocument.alloc.initWithURL(url);
  if (!doc || doc.isNil()) return "";
  var s = doc.string;
  return s && !s.isNil() ? ObjC.unwrap(s) : "";
}
`;
  try {
    const out = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, absPath], {
      timeout: 12_000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const clean = out.trim();
    return clean.length >= 2 ? clean : null;
  } catch {
    return null;
  }
}

/** 从 .docx / .rtf / .doc / .odt / .pdf 提取可读纯文本（零第三方依赖，macOS 原生 textutil + PDFKit + 轻量回退） */
export function extractRichDocumentText(absPath: string): string | null {
  const ext = extname(absPath).toLowerCase();
  if (ext === ".docx" || ext === ".doc" || ext === ".rtf" || ext === ".odt") {
    if (process.platform === "darwin" && existsSync("/usr/bin/textutil")) {
      try {
        const out = execFileSync("/usr/bin/textutil", ["-convert", "txt", "-stdout", absPath], {
          timeout: 8_000,
          maxBuffer: 6 * 1024 * 1024,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
        return out.trim() || null;
      } catch {
        return null;
      }
    }
    return null;
  }
  if (ext === ".pdf") {
    // 1) 优先尝试本机 pdftotext（如 poppler）
    try {
      const out = execFileSync("pdftotext", ["-q", absPath, "-"], {
        timeout: 8_000,
        maxBuffer: 6 * 1024 * 1024,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (out.trim()) return out.trim();
    } catch { /* fallback to macOS PDFKit */ }
    // 2) macOS 原生 PDFKit（高精度支持压缩流与中文 CMap PDF）
    const pdfKitOut = extractPdfWithMacOsPdfKit(absPath);
    if (pdfKitOut) return pdfKitOut;
    // 3) 非 macOS 环境回退轻量 PDF 字面量提取
    try {
      const buf = readFileSync(absPath);
      const latin = buf.toString("latin1");
      const matches = latin.match(/\((?:\\.|[^\\()]){2,200}\)\s*Tj/g) ?? [];
      if (matches.length) {
        const text = matches
          .map((m) => m.replace(/\)\s*Tj$/, "").slice(1).replace(/\\([()\\])/g, "$1"))
          .join("\n")
          .trim();
        if (text.length >= 8) return text;
      }
    } catch { /* ignore */ }
    return null;
  }
  return null;
}

/** 中英文混合分词：英文/代码按词切分，连续中文按双字 bigram + 单字切分 */
export function tokenizeHybrid(text: string): string[] {
  const lower = text.toLowerCase();
  const out: string[] = [];
  const wordMatches = lower.match(/[a-z0-9_.-]{2,}/g);
  if (wordMatches) {
    for (const w of wordMatches) out.push(w);
  }
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        out.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i++) {
          out.push(run.slice(i, i + 2));
        }
      }
    }
  }
  return out;
}

function chunkTextByLines(folderId: string, absPath: string, relPath: string, content: string): KnowledgeChunk[] {
  const lines = content.split(/\r?\n/);
  const chunks: KnowledgeChunk[] = [];
  const step = Math.max(1, CHUNK_LINES - CHUNK_OVERLAP);
  for (let i = 0; i < lines.length; i += step) {
    const slice = lines.slice(i, i + CHUNK_LINES);
    const text = slice.join("\n").trim();
    if (!text) continue;
    const startLine = i + 1;
    const endLine = Math.min(lines.length, i + slice.length);
    chunks.push({
      id: `${folderId}:${relPath}:${startLine}`,
      folderId,
      path: absPath,
      relPath,
      startLine,
      endLine,
      text: text.slice(0, 2400),
    });
    if (i + CHUNK_LINES >= lines.length) break;
  }
  return chunks;
}

function collectFiles(root: string, maxFiles = MAX_FILES_PER_FOLDER): string[] {
  const out: string[] = [];
  const stack: string[] = [root];
  while (stack.length && out.length < maxFiles) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.name !== ".env.example") continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) stack.push(full);
      } else if (ent.isFile()) {
        const ext = extname(ent.name).toLowerCase();
        if (!INDEXABLE_EXT.has(ext)) continue;
        try {
          const st = statSync(full);
          const cap = RICH_DOC_EXT.has(ext) ? MAX_RICH_DOC_BYTES : MAX_FILE_BYTES;
          if (st.size > 0 && st.size <= cap) out.push(full);
        } catch { /* ignore */ }
        if (out.length >= maxFiles) break;
      }
    }
  }
  return out;
}

/**
 * 本地知识库 RAG v2：
 * - 支持文件夹与单个 PDF / Word / Markdown / 代码文件直入索引
 * - macOS 原生 PDFKit + textutil 零依赖提取富文档
 * - 增量扫描（mtime + size 缓存）+ fs.watch 实时监听重索引
 * - BM25 倒排索引 + 可选语义向量（multilingual-e5 / Ollama / OpenAI）RRF 混合检索
 */
export class LocalKnowledgeBase {
  private indexPath: string;
  private vectorCachePath: string;
  private data: KnowledgeIndexFile;
  private inverted = new Map<string, Set<string>>();
  private chunkById = new Map<string, KnowledgeChunk>();
  private chunkTF = new Map<string, Map<string, number>>();
  private chunkLen = new Map<string, number>();
  private totalTokens = 0;
  private watchers = new Map<string, FSWatcher>();
  private watchTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private embedderProvider: (() => VectorEmbedder | null) | null = null;
  private vecCacheId = "";
  private vecMap = new Map<string, { h: string; v: Float32Array }>();

  constructor(homeDir: string) {
    mkdirSync(homeDir, { recursive: true });
    this.indexPath = join(homeDir, "knowledge-index.json");
    this.vectorCachePath = join(homeDir, "knowledge-vectors.json");
    this.data = this.load();
    this.rebuildInvertedIndex();
    this.loadVectorCache();
  }

  /** 绑定语义向量提供者（与「设置 → 语义向量召回引擎」保持实时同步） */
  setEmbedderProvider(provider: (() => VectorEmbedder | null) | null): void {
    this.embedderProvider = provider;
  }

  semanticStatus(): {
    enabled: boolean;
    embedderId: string | null;
    vectorizedChunks: number;
    totalChunks: number;
  } {
    const emb = this.embedderProvider?.() ?? null;
    const matched = emb && this.vecCacheId === emb.id ? this.vecMap.size : 0;
    return {
      enabled: Boolean(emb),
      embedderId: emb?.id ?? null,
      vectorizedChunks: matched,
      totalChunks: this.chunkById.size,
    };
  }

  private loadVectorCache(): void {
    if (!existsSync(this.vectorCachePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.vectorCachePath, "utf8")) as KnowledgeVectorCache;
      if (parsed && typeof parsed.embedderId === "string" && parsed.vectors && typeof parsed.vectors === "object") {
        this.vecCacheId = parsed.embedderId;
        this.vecMap.clear();
        for (const [id, [h, b64]] of Object.entries(parsed.vectors)) {
          if (this.chunkById.has(id) && typeof h === "string" && typeof b64 === "string") {
            this.vecMap.set(id, { h, v: b64ToVec(b64) });
          }
        }
      }
    } catch { /* ignore corrupt cache */ }
  }

  private saveVectorCache(): void {
    if (!this.vecCacheId) return;
    const vectors: Record<string, [string, string]> = {};
    for (const [id, { h, v }] of this.vecMap) {
      vectors[id] = [h, Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64")];
    }
    writeJsonAtomic(this.vectorCachePath, { embedderId: this.vecCacheId, vectors } satisfies KnowledgeVectorCache);
  }

  /** 启动目录/文件变更监听（防抖 1.5s 自动增量重索引） */
  startWatching(onReindexed?: (folder: KnowledgeFolder) => void): void {
    for (const f of this.data.folders) {
      this.watchFolder(f.id, onReindexed);
    }
  }

  watchFolder(folderId: string, onReindexed?: (folder: KnowledgeFolder) => void): void {
    const folder = this.data.folders.find((f) => f.id === folderId);
    if (!folder || !existsSync(folder.path)) return;
    if (this.watchers.has(folderId)) return;
    try {
      const isDir = folder.kind !== "file" && statSync(folder.path).isDirectory();
      const w = watch(folder.path, { recursive: isDir && process.platform === "darwin" }, (_ev, filename) => {
        if (typeof filename === "string") {
          const top = filename.split(/[\\/]/)[0] ?? "";
          if (SKIP_DIRS.has(top) || top.startsWith(".")) return;
        }
        const prev = this.watchTimers.get(folderId);
        if (prev) clearTimeout(prev);
        this.watchTimers.set(
          folderId,
          setTimeout(() => {
            this.watchTimers.delete(folderId);
            try {
              const updated = this.reindexFolder(folderId);
              onReindexed?.(updated);
            } catch { /* ignore */ }
          }, 1500),
        );
      });
      w.on("error", () => this.unwatchFolder(folderId));
      this.watchers.set(folderId, w);
    } catch { /* platform/permission fallback */ }
  }

  unwatchFolder(folderId: string): void {
    const t = this.watchTimers.get(folderId);
    if (t) { clearTimeout(t); this.watchTimers.delete(folderId); }
    const w = this.watchers.get(folderId);
    if (w) {
      try { w.close(); } catch { /* ignore */ }
      this.watchers.delete(folderId);
    }
  }

  dispose(): void {
    for (const id of [...this.watchers.keys()]) this.unwatchFolder(id);
  }

  private indexChunk(ch: KnowledgeChunk): void {
    this.chunkById.set(ch.id, ch);
    const tokens = tokenizeHybrid(`${ch.relPath}\n${ch.text}`);
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
      let set = this.inverted.get(tok);
      if (!set) { set = new Set(); this.inverted.set(tok, set); }
      set.add(ch.id);
    }
    this.chunkTF.set(ch.id, tf);
    this.chunkLen.set(ch.id, tokens.length);
    this.totalTokens += tokens.length;
  }

  private removeChunkFromIndex(chunkId: string): void {
    const tf = this.chunkTF.get(chunkId);
    if (tf) {
      for (const tok of tf.keys()) {
        const set = this.inverted.get(tok);
        if (set) {
          set.delete(chunkId);
          if (set.size === 0) this.inverted.delete(tok);
        }
      }
      this.chunkTF.delete(chunkId);
    }
    const len = this.chunkLen.get(chunkId) ?? 0;
    this.totalTokens = Math.max(0, this.totalTokens - len);
    this.chunkLen.delete(chunkId);
    this.chunkById.delete(chunkId);
    this.vecMap.delete(chunkId);
  }

  private rebuildInvertedIndex(): void {
    this.inverted.clear();
    this.chunkById.clear();
    this.chunkTF.clear();
    this.chunkLen.clear();
    this.totalTokens = 0;
    for (const meta of Object.values(this.data.files)) {
      for (const ch of meta.chunks) this.indexChunk(ch);
    }
  }

  private load(): KnowledgeIndexFile {
    if (!existsSync(this.indexPath)) return { version: 1, folders: [], files: {} };
    try {
      const parsed = JSON.parse(readFileSync(this.indexPath, "utf8")) as KnowledgeIndexFile;
      if (parsed && Array.isArray(parsed.folders) && parsed.files && typeof parsed.files === "object") {
        return parsed;
      }
    } catch { /* fallback */ }
    return { version: 1, folders: [], files: {} };
  }

  private save(): void {
    writeJsonAtomic(this.indexPath, this.data);
  }

  listFolders(projectId?: string): KnowledgeFolder[] {
    return this.data.folders
      .filter((f) => !projectId || f.projectId === projectId)
      .map((f) => ({ ...f, watching: this.watchers.has(f.id) }));
  }

  addFolder(folderPath: string, opts?: { name?: string; projectId?: string }): KnowledgeFolder {
    const abs = resolve(folderPath);
    if (!existsSync(abs)) throw new Error(`路径不存在: ${abs}`);
    const st = statSync(abs);
    if (st.isFile()) return this.addFile(abs, opts);
    if (!st.isDirectory()) throw new Error(`路径既不是目录也不是文件: ${abs}`);

    let folder = this.data.folders.find((f) => f.path === abs);
    if (!folder) {
      folder = {
        id: `kb_${randomUUID().slice(0, 8)}`,
        name: opts?.name?.trim() || basename(abs) || abs,
        path: abs,
        kind: "folder",
        projectId: opts?.projectId || undefined,
        fileCount: 0,
        chunkCount: 0,
        extCounts: {},
        indexedAt: 0,
      };
      this.data.folders.push(folder);
    } else if (opts?.projectId !== undefined) {
      folder.projectId = opts.projectId || undefined;
    }
    return this.reindexFolder(folder.id);
  }

  /** 直接将单个文档/PDF/代码文件加入本地知识库 */
  addFile(filePath: string, opts?: { name?: string; projectId?: string }): KnowledgeFolder {
    const abs = resolve(filePath);
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      throw new Error(`文件不存在: ${abs}`);
    }
    const ext = extname(abs).toLowerCase();
    if (!INDEXABLE_EXT.has(ext)) {
      throw new Error(`暂不支持该文件格式 (${ext || "无扩展名"})，支持 PDF、Word、Markdown、TXT 及常见源码文件`);
    }
    let item = this.data.folders.find((f) => f.path === abs);
    if (!item) {
      item = {
        id: `kb_${randomUUID().slice(0, 8)}`,
        name: opts?.name?.trim() || basename(abs),
        path: abs,
        kind: "file",
        projectId: opts?.projectId || undefined,
        fileCount: 1,
        chunkCount: 0,
        extCounts: { [ext]: 1 },
        indexedAt: 0,
      };
      this.data.folders.push(item);
    } else if (opts?.projectId !== undefined) {
      item.projectId = opts.projectId || undefined;
    }
    return this.reindexFolder(item.id);
  }

  updateFolder(id: string, patch: { name?: string; projectId?: string | null }): KnowledgeFolder | null {
    const folder = this.data.folders.find((f) => f.id === id);
    if (!folder) return null;
    if (patch.name !== undefined && patch.name.trim()) folder.name = patch.name.trim();
    if (patch.projectId !== undefined) folder.projectId = patch.projectId || undefined;
    this.save();
    return { ...folder, watching: this.watchers.has(folder.id) };
  }

  removeFolder(id: string): boolean {
    this.unwatchFolder(id);
    const idx = this.data.folders.findIndex((f) => f.id === id);
    if (idx < 0) return false;
    const [removed] = this.data.folders.splice(idx, 1);
    for (const [k, meta] of Object.entries(this.data.files)) {
      if (meta.chunks.some((c) => c.folderId === removed.id)) {
        for (const c of meta.chunks) this.removeChunkFromIndex(c.id);
        delete this.data.files[k];
      }
    }
    this.save();
    this.saveVectorCache();
    return true;
  }

  reindexFolder(id: string): KnowledgeFolder {
    const folder = this.data.folders.find((f) => f.id === id);
    if (!folder) throw new Error(`找不到知识库目录: ${id}`);
    const isSingleFile = folder.kind === "file" || (existsSync(folder.path) && statSync(folder.path).isFile());
    if (isSingleFile) folder.kind = "file";
    const files = !existsSync(folder.path)
      ? []
      : isSingleFile
        ? [folder.path]
        : collectFiles(folder.path);

    const seen = new Set<string>();
    const extCounts: Record<string, number> = {};
    let chunkCount = 0;

    for (const abs of files) {
      const key = `${folder.id}::${abs}`;
      seen.add(key);
      const ext = extname(abs).toLowerCase() || ".txt";
      extCounts[ext] = (extCounts[ext] ?? 0) + 1;
      let st;
      try { st = statSync(abs); } catch { continue; }
      const prev = this.data.files[key];
      if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
        chunkCount += prev.chunks.length;
        continue;
      }
      try {
        const text = RICH_DOC_EXT.has(ext) ? extractRichDocumentText(abs) : readFileSync(abs, "utf8");
        if (!text || text.includes("\0")) continue;
        const rel = isSingleFile ? basename(abs) : (relative(folder.path, abs) || basename(abs));
        const chunks = chunkTextByLines(folder.id, abs, rel, text);
        if (prev) for (const c of prev.chunks) this.removeChunkFromIndex(c.id);
        this.data.files[key] = { mtimeMs: st.mtimeMs, size: st.size, chunks };
        for (const c of chunks) this.indexChunk(c);
        chunkCount += chunks.length;
      } catch { /* ignore unreadable */ }
    }

    for (const key of Object.keys(this.data.files)) {
      if (key.startsWith(`${folder.id}::`) && !seen.has(key)) {
        for (const c of this.data.files[key]!.chunks) this.removeChunkFromIndex(c.id);
        delete this.data.files[key];
      }
    }

    folder.fileCount = seen.size;
    folder.chunkCount = chunkCount;
    folder.extCounts = extCounts;
    folder.indexedAt = Date.now();
    this.save();
    return { ...folder, watching: this.watchers.has(folder.id) };
  }

  reindexAll(): KnowledgeFolder[] {
    return this.data.folders.map((f) => this.reindexFolder(f.id));
  }

  /** BM25 倒排索引快速检索 */
  search(query: string, opts?: { limit?: number; folderId?: string; projectId?: string }): KnowledgeSearchHit[] {
    const q = query.trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 6, 1), 20);
    const qTokens = [...new Set(tokenizeHybrid(q))];
    const qLower = q.toLowerCase();
    if (!qTokens.length) return [];

    const folderMap = this.eligibleFolders(opts);
    if (!folderMap.size) return [];

    const candidates = new Set<string>();
    for (const tok of qTokens) {
      const posting = this.inverted.get(tok);
      if (posting) for (const id of posting) candidates.add(id);
    }
    if (!candidates.size) return [];

    const N = Math.max(1, this.chunkById.size);
    const avgLen = Math.max(1, this.totalTokens / N);
    const k1 = 1.2;
    const b = 0.75;
    const scored: KnowledgeSearchHit[] = [];

    for (const chunkId of candidates) {
      const ch = this.chunkById.get(chunkId);
      if (!ch) continue;
      const folder = folderMap.get(ch.folderId);
      if (!folder) continue;
      const tfMap = this.chunkTF.get(chunkId);
      if (!tfMap) continue;
      const dl = this.chunkLen.get(chunkId) ?? avgLen;
      const pathLower = ch.relPath.toLowerCase();
      const textLower = ch.text.toLowerCase();

      let bm25 = 0;
      let matched = 0;
      let pathBonus = 0;
      for (const tok of qTokens) {
        const tf = tfMap.get(tok) ?? 0;
        if (!tf) continue;
        matched++;
        const df = this.inverted.get(tok)?.size ?? 1;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        bm25 += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgLen))));
        if (pathLower.includes(tok)) pathBonus += 0.35;
      }
      if (matched === 0) continue;

      let score = bm25 + (matched / qTokens.length) * 0.6 + pathBonus;
      if (textLower.includes(qLower)) score += 0.9;
      if (pathLower.includes(qLower)) score += 0.5;

      scored.push({
        folderId: folder.id,
        folderName: folder.name,
        path: ch.path,
        relPath: ch.relPath,
        startLine: ch.startLine,
        endLine: ch.endLine,
        score: Number(score.toFixed(3)),
        matchMode: "bm25",
        snippet: ch.text.slice(0, 680),
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  private eligibleFolders(opts?: { folderId?: string; projectId?: string }): Map<string, KnowledgeFolder> {
    const folderMap = new Map<string, KnowledgeFolder>();
    for (const f of this.data.folders) {
      if (opts?.folderId && f.id !== opts.folderId) continue;
      if (opts?.projectId && f.projectId && f.projectId !== opts.projectId) continue;
      folderMap.set(f.id, f);
    }
    return folderMap;
  }

  /**
   * 混合检索（BM25 词法倒排 + 语义向量 RRF 融合）：
   * - 未启用语义向量或向量计算异常时自动无感降级为 BM25
   * - 首次检索时懒向量化候选切片并落盘缓存，后续毫秒级命中
   */
  async searchHybrid(query: string, opts?: { limit?: number; folderId?: string; projectId?: string }): Promise<KnowledgeSearchHit[]> {
    const q = query.trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 8, 1), 20);
    const bm25Hits = this.search(q, { ...opts, limit: 20 });

    const emb = this.embedderProvider?.() ?? null;
    if (!emb) return bm25Hits.slice(0, limit);

    const folderMap = this.eligibleFolders(opts);
    if (!folderMap.size) return bm25Hits.slice(0, limit);

    try {
      if (this.vecCacheId !== emb.id) {
        this.vecCacheId = emb.id;
        this.vecMap.clear();
      }
      const eligibleChunks: KnowledgeChunk[] = [];
      for (const ch of this.chunkById.values()) {
        if (folderMap.has(ch.folderId)) eligibleChunks.push(ch);
      }
      if (!eligibleChunks.length) return bm25Hits.slice(0, limit);

      // 增量补算缺失的切片向量（单次上限 160 片，避免超大仓库首次检索卡顿）
      const missing = eligibleChunks
        .filter((ch) => this.vecMap.get(ch.id)?.h !== hashChunk(ch.text))
        .slice(0, 160);
      if (missing.length) {
        for (let i = 0; i < missing.length; i += 16) {
          const batch = missing.slice(i, i + 16);
          const vecs = await emb.embedMany(
            batch.map((c) => `${c.relPath}\n${c.text.slice(0, 900)}`),
            "passage",
          );
          batch.forEach((c, idx) => {
            const v = vecs[idx];
            if (v && v.length) {
              this.vecMap.set(c.id, { h: hashChunk(c.text), v: new Float32Array(v) });
            }
          });
        }
        this.saveVectorCache();
      }

      const [qv] = await emb.embedMany([q], "query");
      if (!qv || !qv.length) return bm25Hits.slice(0, limit);

      const minSem = Math.max(0.32, emb.minScore - 0.14);
      const semRanked: Array<{ ch: KnowledgeChunk; folder: KnowledgeFolder; sim: number }> = [];
      for (const ch of eligibleChunks) {
        const entry = this.vecMap.get(ch.id);
        if (!entry) continue;
        const sim = dotProduct(entry.v, qv);
        if (sim < minSem) continue;
        const folder = folderMap.get(ch.folderId);
        if (folder) semRanked.push({ ch, folder, sim });
      }
      semRanked.sort((a, b) => b.sim - a.sim);
      const topSem = semRanked.slice(0, 20);

      // Reciprocal Rank Fusion (RRF) 融合 BM25 与语义排序
      const RRF_K = 60;
      const fused = new Map<string, {
        hit: KnowledgeSearchHit;
        rrf: number;
        hasBm25: boolean;
        hasSem: boolean;
      }>();

      bm25Hits.forEach((h, idx) => {
        const key = `${h.folderId}:${h.relPath}:${h.startLine}`;
        fused.set(key, {
          hit: h,
          rrf: 1 / (RRF_K + idx + 1),
          hasBm25: true,
          hasSem: false,
        });
      });

      topSem.forEach(({ ch, folder, sim }, idx) => {
        const key = `${ch.folderId}:${ch.relPath}:${ch.startLine}`;
        const prev = fused.get(key);
        const add = 1.15 / (RRF_K + idx + 1);
        if (prev) {
          prev.rrf += add;
          prev.hasSem = true;
          prev.hit.matchMode = "hybrid";
          prev.hit.score = Number((prev.hit.score + sim * 1.5).toFixed(3));
        } else {
          fused.set(key, {
            hit: {
              folderId: folder.id,
              folderName: folder.name,
              path: ch.path,
              relPath: ch.relPath,
              startLine: ch.startLine,
              endLine: ch.endLine,
              score: Number((sim * 2.4).toFixed(3)),
              matchMode: "semantic",
              snippet: ch.text.slice(0, 680),
            },
            rrf: add,
            hasBm25: false,
            hasSem: true,
          });
        }
      });

      return [...fused.values()]
        .sort((a, b) => b.rrf - a.rrf || b.hit.score - a.hit.score)
        .slice(0, limit)
        .map((x) => x.hit);
    } catch {
      return bm25Hits.slice(0, limit);
    }
  }

  /** 格式化为模型可直接引用行号的上下文片段 */
  formatHitsForPrompt(hits: KnowledgeSearchHit[]): string {
    if (!hits.length) return "（本地知识库未找到相关片段）";
    return hits.map((h, i) =>
      `[${i + 1}] [${h.relPath}:L${h.startLine}-L${h.endLine}](app:file/${h.path})（来源：${h.folderName}，相关度 ${h.score}${h.matchMode === "hybrid" ? " · 混合召回" : h.matchMode === "semantic" ? " · 语义召回" : ""}）\n${h.snippet}`,
    ).join("\n\n");
  }
}
