import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { writeJsonAtomic } from "./atomic-fs";

export interface FileDiffSummary {
  added: number;
  removed: number;
  lines: string[];
  truncated: boolean;
}

export interface FileCheckpointRecord {
  id: string;
  path: string;
  tool: string;
  botId?: string;
  sessionId?: string;
  existed: boolean;
  before: string | null;
  after: string;
  added: number;
  removed: number;
  diffLines: string[];
  truncated: boolean;
  createdAt: number;
  undone?: boolean;
  undoneAt?: number;
}

export interface FileCheckpointMeta {
  id: string;
  path: string;
  tool: string;
  existed: boolean;
  added: number;
  removed: number;
  diffLines: string[];
  truncated: boolean;
  createdAt: number;
  undone?: boolean;
}

const MAX_SNAP_BYTES = 512_000;
const MAX_CHECKPOINTS = 120;

/**
 * 轻量行级 Diff 计算（前后缀收敛 + 有界 LCS），生成标准 +/-/上下文行。
 * 针对常见文件修改极快，大文件自动截断到 maxLines 行以保证 UI 顺滑。
 */
export function computeLineDiff(before: string, after: string, maxLines = 48): FileDiffSummary {
  const a = before === "" ? [] : before.split(/\r?\n/);
  const b = after === "" ? [] : after.split(/\r?\n/);

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  if (aMid.length === 0 && bMid.length === 0) {
    return { added: 0, removed: 0, lines: [], truncated: false };
  }

  const raw: Array<{ op: " " | "+" | "-"; text: string }> = [];
  if (prefix > 0) {
    const ctxStart = Math.max(0, prefix - 2);
    for (let i = ctxStart; i < prefix; i++) raw.push({ op: " ", text: a[i] });
  }

  // 中段规模不大时用精确 LCS，极大时退化为块替换以保证毫秒级完成
  if (aMid.length * bMid.length <= 250_000) {
    const n = aMid.length;
    const m = bMid.length;
    const dp = new Int32Array((n + 1) * (m + 1));
    const stride = m + 1;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * stride + j] = aMid[i] === bMid[j]
          ? dp[(i + 1) * stride + (j + 1)] + 1
          : Math.max(dp[(i + 1) * stride + j], dp[i * stride + (j + 1)]);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (aMid[i] === bMid[j]) {
        raw.push({ op: " ", text: aMid[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        raw.push({ op: "-", text: aMid[i++] });
      } else {
        raw.push({ op: "+", text: bMid[j++] });
      }
    }
    while (i < n) raw.push({ op: "-", text: aMid[i++] });
    while (j < m) raw.push({ op: "+", text: bMid[j++] });
  } else {
    for (const line of aMid) raw.push({ op: "-", text: line });
    for (const line of bMid) raw.push({ op: "+", text: line });
  }

  if (suffix > 0) {
    const tailStart = a.length - suffix;
    const tailEnd = Math.min(a.length, tailStart + 2);
    for (let i = tailStart; i < tailEnd; i++) raw.push({ op: " ", text: a[i] });
  }

  let added = 0;
  let removed = 0;
  for (const r of raw) {
    if (r.op === "+") added++;
    else if (r.op === "-") removed++;
  }

  const lines: string[] = [];
  let truncated = false;
  for (const r of raw) {
    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }
    lines.push(`${r.op}${r.text}`);
  }
  return { added, removed, lines, truncated };
}

/**
 * 文件改动快照库：在 fs.write / fs.edit 前记录原文，支持行级 Diff 展示与一键撤销。
 */
export class FileCheckpointStore {
  private dir: string;

  constructor(homeDir: string) {
    this.dir = join(homeDir, "checkpoints");
    mkdirSync(this.dir, { recursive: true });
  }

  capture(input: {
    path: string;
    tool: string;
    botId?: string;
    sessionId?: string;
    before: string | null;
    after: string;
  }): FileCheckpointMeta | null {
    const beforeSize = input.before ? Buffer.byteLength(input.before, "utf8") : 0;
    const afterSize = Buffer.byteLength(input.after, "utf8");
    if (beforeSize > MAX_SNAP_BYTES || afterSize > MAX_SNAP_BYTES) return null;

    const diff = computeLineDiff(input.before ?? "", input.after);
    const id = `cp_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const record: FileCheckpointRecord = {
      id,
      path: input.path,
      tool: input.tool,
      botId: input.botId,
      sessionId: input.sessionId,
      existed: input.before !== null,
      before: input.before,
      after: input.after,
      added: diff.added,
      removed: diff.removed,
      diffLines: diff.lines,
      truncated: diff.truncated,
      createdAt: Date.now(),
    };

    writeJsonAtomic(join(this.dir, `${id}.json`), record);
    this.prune();

    return {
      id: record.id,
      path: record.path,
      tool: record.tool,
      existed: record.existed,
      added: record.added,
      removed: record.removed,
      diffLines: record.diffLines,
      truncated: record.truncated,
      createdAt: record.createdAt,
    };
  }

  get(id: string): FileCheckpointRecord | null {
    const safe = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safe) return null;
    const p = join(this.dir, `${safe}.json`);
    if (!existsSync(p)) return null;
    try {
      return JSON.parse(readFileSync(p, "utf8")) as FileCheckpointRecord;
    } catch {
      return null;
    }
  }

  list(sessionId?: string, limit = 30): FileCheckpointMeta[] {
    if (!existsSync(this.dir)) return [];
    const files = readdirSync(this.dir).filter((f) => f.endsWith(".json")).sort().reverse();
    const out: FileCheckpointMeta[] = [];
    for (const f of files) {
      if (out.length >= limit) break;
      try {
        const rec = JSON.parse(readFileSync(join(this.dir, f), "utf8")) as FileCheckpointRecord;
        if (sessionId && rec.sessionId !== sessionId) continue;
        out.push({
          id: rec.id,
          path: rec.path,
          tool: rec.tool,
          existed: rec.existed,
          added: rec.added,
          removed: rec.removed,
          diffLines: rec.diffLines,
          truncated: rec.truncated,
          createdAt: rec.createdAt,
          undone: rec.undone,
        });
      } catch { /* ignore corrupted */ }
    }
    return out;
  }

  undo(id: string): { ok: boolean; path?: string; action?: "restored" | "deleted"; error?: string } {
    const rec = this.get(id);
    if (!rec) return { ok: false, error: "未找到该文件快照（可能已被清理）" };
    try {
      if (!rec.existed) {
        if (existsSync(rec.path)) unlinkSync(rec.path);
        rec.undone = true;
        rec.undoneAt = Date.now();
        writeJsonAtomic(join(this.dir, `${rec.id}.json`), rec);
        return { ok: true, path: rec.path, action: "deleted" };
      }
      mkdirSync(dirname(rec.path), { recursive: true });
      writeFileSync(rec.path, rec.before ?? "", "utf8");
      rec.undone = true;
      rec.undoneAt = Date.now();
      writeJsonAtomic(join(this.dir, `${rec.id}.json`), rec);
      return { ok: true, path: rec.path, action: "restored" };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private prune(): void {
    try {
      const files = readdirSync(this.dir).filter((f) => f.endsWith(".json")).sort();
      if (files.length <= MAX_CHECKPOINTS) return;
      for (const f of files.slice(0, files.length - MAX_CHECKPOINTS)) {
        try { unlinkSync(join(this.dir, f)); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }
}
