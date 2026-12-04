import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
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

const INDEXABLE_EXT = new Set([
  ".md", ".markdown", ".txt", ".rst", ".org",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".py", ".go", ".rs", ".java", ".swift", ".kt", ".c", ".cpp", ".h",
  ".json", ".yaml", ".yml", ".toml", ".ini", ".csv", ".sql", ".html", ".css",
]);

const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", ".next", ".nuxt",
  "out", "target", "__pycache__", ".venv", "venv", ".cache", ".turbo", "coverage",
]);

const MAX_FILE_BYTES = 512_000;
const MAX_FILES_PER_FOLDER = 600;
const CHUNK_LINES = 32;
const CHUNK_OVERLAP = 6;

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
          if (st.size > 0 && st.size <= MAX_FILE_BYTES) out.push(full);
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

  constructor(homeDir: string) {
    mkdirSync(homeDir, { recursive: true });
    this.indexPath = join(homeDir, "knowledge-index.json");
    this.data = this.load();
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
    const idx = this.data.folders.findIndex((f) => f.id === id);
    if (idx < 0) return false;
    const [removed] = this.data.folders.splice(idx, 1);
    for (const [k, meta] of Object.entries(this.data.files)) {
      if (meta.chunks.some((c) => c.folderId === removed.id)) {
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
        const text = readFileSync(abs, "utf8");
        if (text.includes("\0")) continue; // 跳过二进制文件
        const rel = relative(folder.path, abs) || basename(abs);
        const chunks = chunkTextByLines(folder.id, abs, rel, text);
        this.data.files[key] = { mtimeMs: st.mtimeMs, size: st.size, chunks };
        chunkCount += chunks.length;
      } catch { /* ignore unreadable */ }
    }

    // 清理已删除的文件缓存
    for (const key of Object.keys(this.data.files)) {
      if (key.startsWith(`${folder.id}::`) && !seen.has(key)) {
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

    const scored: KnowledgeSearchHit[] = [];
    for (const meta of Object.values(this.data.files)) {
      for (const ch of meta.chunks) {
        const folder = folderMap.get(ch.folderId);
        if (!folder) continue;
        const textLower = ch.text.toLowerCase();
        const pathLower = ch.relPath.toLowerCase();
        const docTokens = new Set(tokenizeHybrid(ch.text));
        let hits = 0;
        let tfBonus = 0;
        for (const tok of qTokens) {
          if (docTokens.has(tok)) {
            hits++;
            // 文件名命中额外加权
            if (pathLower.includes(tok)) tfBonus += 0.5;
          }
        }
        if (hits === 0) continue;
        let score = hits / qTokens.length + tfBonus * 0.2;
        if (textLower.includes(qLower)) score += 0.85;
        if (pathLower.includes(qLower)) score += 0.45;
        // 轻微惩罚超长块中稀疏匹配
        const density = hits / Math.max(1, Math.log2(docTokens.size + 4));
        score += density * 0.3;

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
