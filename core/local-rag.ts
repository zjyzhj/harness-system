import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { writeJsonAtomic } from "./atomic-fs";

export interface KnowledgeFolder {
  id: string;
  name: string;
  path: string;
  projectId?: string;
  fileCount: number;
  chunkCount: number;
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
const MAX_RICH_DOC_BYTES = 10_000_000;
const MAX_FILES_PER_FOLDER = 5_000;
const CHUNK_LINES = 32;
const CHUNK_OVERLAP = 6;

/** 从 .docx / .rtf / .doc / .odt / .pdf 提取可读纯文本（零第三方依赖，macOS 原生 textutil + 轻量 PDF 文本提取） */
export function extractRichDocumentText(absPath: string): string | null {
  const ext = extname(absPath).toLowerCase();
  if (ext === ".docx" || ext === ".doc" || ext === ".rtf" || ext === ".odt") {
    if (process.platform === "darwin" && existsSync("/usr/bin/textutil")) {
      try {
        const out = execFileSync("/usr/bin/textutil", ["-convert", "txt", "-stdout", absPath], {
          timeout: 6_000,
          maxBuffer: 4 * 1024 * 1024,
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
        maxBuffer: 4 * 1024 * 1024,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (out.trim()) return out.trim();
    } catch { /* fallback */ }
    // 2) 回退轻量 PDF 字面量文本提取（兼容未压缩文本流 PDF）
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
 * 本地文件夹知识库 RAG：
 * - 增量扫描（mtime + size 缓存，未改文件跳过）
 * - 按行号分段（精确定位 file:startLine-endLine）
 * - 混合中英文检索（英文词 + 中文双字 bigram + 路径加权 + 短语加权）
 */
export class LocalKnowledgeBase {
  private indexPath: string;
  private data: KnowledgeIndexFile;
  /** 倒排索引：token -> Set<chunkId>，避免每次 search() 全量重分词 */
  private inverted = new Map<string, Set<string>>();
  private chunkById = new Map<string, KnowledgeChunk>();
  private chunkTF = new Map<string, Map<string, number>>();
  private chunkLen = new Map<string, number>();
  private totalTokens = 0;
  private watchers = new Map<string, FSWatcher>();
  private watchTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(homeDir: string) {
    mkdirSync(homeDir, { recursive: true });
    this.indexPath = join(homeDir, "knowledge-index.json");
    this.data = this.load();
    this.rebuildInvertedIndex();
  }

  /** 启动目录文件变更监听（防抖 1.5s 自动增量重索引，文档修改后不再过期） */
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
      const w = watch(folder.path, { recursive: process.platform === "darwin" }, (_ev, filename) => {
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
    return this.data.folders.filter((f) => !projectId || f.projectId === projectId);
  }

  addFolder(folderPath: string, opts?: { name?: string; projectId?: string }): KnowledgeFolder {
    const abs = resolve(folderPath);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) {
      throw new Error(`目录不存在或不是文件夹: ${abs}`);
    }
    let folder = this.data.folders.find((f) => f.path === abs);
    if (!folder) {
      folder = {
        id: `kb_${randomUUID().slice(0, 8)}`,
        name: opts?.name?.trim() || basename(abs) || abs,
        path: abs,
        projectId: opts?.projectId,
        fileCount: 0,
        chunkCount: 0,
        indexedAt: 0,
      };
      this.data.folders.push(folder);
    } else if (opts?.projectId !== undefined) {
      folder.projectId = opts.projectId;
    }
    return this.reindexFolder(folder.id);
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
    return true;
  }

  reindexFolder(id: string): KnowledgeFolder {
    const folder = this.data.folders.find((f) => f.id === id);
    if (!folder) throw new Error(`找不到知识库目录: ${id}`);
    const files = existsSync(folder.path) ? collectFiles(folder.path) : [];
    const seen = new Set<string>();
    let chunkCount = 0;

    for (const abs of files) {
      const key = `${folder.id}::${abs}`;
      seen.add(key);
      let st;
      try { st = statSync(abs); } catch { continue; }
      const prev = this.data.files[key];
      if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
        chunkCount += prev.chunks.length;
        continue;
      }
      try {
        const ext = extname(abs).toLowerCase();
        const text = RICH_DOC_EXT.has(ext) ? extractRichDocumentText(abs) : readFileSync(abs, "utf8");
        if (!text || text.includes("\0")) continue; // 跳过空/二进制文件
        const rel = relative(folder.path, abs) || basename(abs);
        const chunks = chunkTextByLines(folder.id, abs, rel, text);
        if (prev) for (const c of prev.chunks) this.removeChunkFromIndex(c.id);
        this.data.files[key] = { mtimeMs: st.mtimeMs, size: st.size, chunks };
        for (const c of chunks) this.indexChunk(c);
        chunkCount += chunks.length;
      } catch { /* ignore unreadable */ }
    }

    // 清理已删除的文件缓存
    for (const key of Object.keys(this.data.files)) {
      if (key.startsWith(`${folder.id}::`) && !seen.has(key)) {
        for (const c of this.data.files[key]!.chunks) this.removeChunkFromIndex(c.id);
        delete this.data.files[key];
      }
    }

    folder.fileCount = seen.size;
    folder.chunkCount = chunkCount;
    folder.indexedAt = Date.now();
    this.save();
    return { ...folder };
  }

  reindexAll(): KnowledgeFolder[] {
    return this.data.folders.map((f) => this.reindexFolder(f.id));
  }

  search(query: string, opts?: { limit?: number; folderId?: string; projectId?: string }): KnowledgeSearchHit[] {
    const q = query.trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 6, 1), 20);
    const qTokens = [...new Set(tokenizeHybrid(q))];
    const qLower = q.toLowerCase();
    if (!qTokens.length) return [];

    const folderMap = new Map<string, KnowledgeFolder>();
    for (const f of this.data.folders) {
      if (opts?.folderId && f.id !== opts.folderId) continue;
      if (opts?.projectId && f.projectId && f.projectId !== opts.projectId) continue;
      folderMap.set(f.id, f);
    }
    if (!folderMap.size) return [];

    // 倒排索引召回候选集 + BM25 打分（不再全量扫盘重分词）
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
        snippet: ch.text.slice(0, 680),
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  /** 格式化为模型可直接引用行号的上下文片段 */
  formatHitsForPrompt(hits: KnowledgeSearchHit[]): string {
    if (!hits.length) return "（本地知识库未找到相关片段）";
    return hits.map((h, i) =>
      `[${i + 1}] [${h.relPath}:L${h.startLine}-L${h.endLine}](app:file/${h.path})（来源目录：${h.folderName}，相关度 ${h.score}）\n${h.snippet}`,
    ).join("\n\n");
  }
}
