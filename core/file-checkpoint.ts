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

export interface CheckpointActionResult {
  ok: boolean;
  path?: string;
  action?: "restored" | "deleted" | "reapplied";
  conflict?: boolean;
  error?: string;
}

const MAX_SNAP_BYTES = 512_000;
const MAX_CHECKPOINTS = 120;

interface DiffOp {
  op: " " | "+" | "-";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

/**
 * 标准多 Hunk 行级 Unified Diff 计算（前后缀收敛 + 有界 LCS）：
 * - 生成精准 @@ -oldStart,oldCount +newStart,newCount @@ 块头，确保任意行号文件都严格对齐
 * - 相邻间隔超过 2*contextLines 的变更自动拆分为多个独立 Hunk，自动折叠无关上下文
 */
export function computeLineDiff(before: string, after: string, maxLines = 80, contextLines = 3): FileDiffSummary {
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

  // 构建带精准 1-based 行号的完整操作流（仅含前缀尾部上下文 + 中段 + 后缀头部上下文）
  const ops: DiffOp[] = [];
  const preStart = Math.max(0, prefix - contextLines);
  for (let idx = preStart; idx < prefix; idx++) {
    ops.push({ op: " ", oldLine: idx + 1, newLine: idx + 1, text: a[idx]! });
  }

  let oldCur = prefix + 1;
  let newCur = prefix + 1;

  if (aMid.length * bMid.length <= 250_000) {
    const n = aMid.length;
    const m = bMid.length;
    const dp = new Int32Array((n + 1) * (m + 1));
    const stride = m + 1;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * stride + j] = aMid[i] === bMid[j]
          ? dp[(i + 1) * stride + (j + 1)]! + 1
          : Math.max(dp[(i + 1) * stride + j]!, dp[i * stride + (j + 1)]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (aMid[i] === bMid[j]) {
        ops.push({ op: " ", oldLine: oldCur++, newLine: newCur++, text: aMid[i]! });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
        ops.push({ op: "-", oldLine: oldCur++, newLine: null, text: aMid[i++]! });
      } else {
        ops.push({ op: "+", oldLine: null, newLine: newCur++, text: bMid[j++]! });
      }
    }
    while (i < n) ops.push({ op: "-", oldLine: oldCur++, newLine: null, text: aMid[i++]! });
    while (j < m) ops.push({ op: "+", oldLine: null, newLine: newCur++, text: bMid[j++]! });
  } else {
    for (const line of aMid) ops.push({ op: "-", oldLine: oldCur++, newLine: null, text: line });
    for (const line of bMid) ops.push({ op: "+", oldLine: null, newLine: newCur++, text: line });
  }

  const tailCount = Math.min(suffix, contextLines);
  for (let k = 0; k < tailCount; k++) {
    const aIdx = a.length - suffix + k;
    ops.push({ op: " ", oldLine: oldCur++, newLine: newCur++, text: a[aIdx]! });
  }

  let added = 0;
  let removed = 0;
  const changeIndexes: number[] = [];
  ops.forEach((o, idx) => {
    if (o.op === "+") {
      added++;
      changeIndexes.push(idx);
    } else if (o.op === "-") {
      removed++;
      changeIndexes.push(idx);
    }
  });

  if (changeIndexes.length === 0) {
    return { added: 0, removed: 0, lines: [], truncated: false };
  }

  // 按 contextLines 折叠无关上下文，拆分为多个标准 Unified Hunk
  const hunks: Array<{ start: number; end: number }> = [];
  for (const ci of changeIndexes) {
    const s = Math.max(0, ci - contextLines);
    const e = Math.min(ops.length - 1, ci + contextLines);
    const last = hunks[hunks.length - 1];
    if (last && s <= last.end + 1) {
      last.end = Math.max(last.end, e);
    } else {
      hunks.push({ start: s, end: e });
    }
  }

  const lines: string[] = [];
  let truncated = false;

  for (const h of hunks) {
    const slice = ops.slice(h.start, h.end + 1);
    const firstOld = slice.find((o) => o.oldLine !== null)?.oldLine ?? Math.max(1, prefix + 1);
    const firstNew = slice.find((o) => o.newLine !== null)?.newLine ?? Math.max(1, prefix + 1);
    const oldCount = slice.filter((o) => o.op !== "+").length;
    const newCount = slice.filter((o) => o.op !== "-").length;
    const header = `@@ -${firstOld},${oldCount} +${firstNew},${newCount} @@`;

    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }
    lines.push(header);

    for (const o of slice) {
      if (lines.length >= maxLines) {
        truncated = true;
        break;
      }
      lines.push(`${o.op}${o.text}`);
    }
    if (truncated) break;
  }

  return { added, removed, lines, truncated };
}

/**
 * 文件改动快照库：
 * - 在 fs.write / fs.edit 前记录原文，生成带精准行号的标准 Hunk Diff
 * - 支持冲突检测的 Undo、无损 Redo、严格倒序（新→旧）批量回滚、以及按需展开完整 Diff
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

    const diff = computeLineDiff(input.before ?? "", input.after, 80, 3);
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

  /** 按需计算并返回完整未截断 Diff（供前端展开长文件审阅） */
  getFullDiff(id: string): {
    ok: boolean;
    id?: string;
    path?: string;
    diffLines?: string[];
    added?: number;
    removed?: number;
    truncated?: boolean;
    error?: string;
  } {
    const rec = this.get(id);
    if (!rec) return { ok: false, error: "未找到该文件快照" };
    const full = computeLineDiff(rec.before ?? "", rec.after, 4000, 3);
    return {
      ok: true,
      id: rec.id,
      path: rec.path,
      diffLines: full.lines,
      added: full.added,
      removed: full.removed,
      truncated: full.truncated,
    };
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

  undo(id: string, opts?: { force?: boolean }): CheckpointActionResult {
    const rec = this.get(id);
    if (!rec) return { ok: false, error: "未找到该文件快照（可能已被清理）" };
    if (rec.undone) {
      return { ok: true, path: rec.path, action: rec.existed ? "restored" : "deleted" };
    }
    try {
      // 冲突保护：校验当前磁盘内容是否仍与快照落盘后的 rec.after 一致，防止误覆写用户手改内容
      if (!opts?.force) {
        if (existsSync(rec.path)) {
          const current = readFileSync(rec.path, "utf8");
          if (current !== rec.after) {
            return {
              ok: false,
              conflict: true,
              path: rec.path,
              error: "文件在本次改动后已被外部修改，已暂停撤销以防覆盖你的改动；如确认覆盖请点「强制撤销」。",
            };
          }
        } else if (rec.existed) {
          return {
            ok: false,
            conflict: true,
            path: rec.path,
            error: "文件已被外部删除，确认强制恢复到快照前的内容？",
          };
        }
      }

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

  /** 无损重做：将已撤销的快照重新应用到磁盘（同样具备外部修改冲突保护） */
  redo(id: string, opts?: { force?: boolean }): CheckpointActionResult {
    const rec = this.get(id);
    if (!rec) return { ok: false, error: "未找到该文件快照（可能已被清理）" };
    if (!rec.undone) {
      return { ok: true, path: rec.path, action: "reapplied" };
    }
    try {
      if (!opts?.force) {
        if (rec.existed) {
          if (existsSync(rec.path)) {
            const current = readFileSync(rec.path, "utf8");
            if (current !== (rec.before ?? "")) {
              return {
                ok: false,
                conflict: true,
                path: rec.path,
                error: "文件在撤销后又被外部修改，是否强制重新应用 AI 改动？",
              };
            }
          }
        } else if (existsSync(rec.path)) {
          return {
            ok: false,
            conflict: true,
            path: rec.path,
            error: "目标路径已存在同名文件，是否强制覆盖重做？",
          };
        }
      }

      mkdirSync(dirname(rec.path), { recursive: true });
      writeFileSync(rec.path, rec.after, "utf8");
      rec.undone = false;
      rec.undoneAt = undefined;
      writeJsonAtomic(join(this.dir, `${rec.id}.json`), rec);
      return { ok: true, path: rec.path, action: "reapplied" };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * 批量回滚：严格按 createdAt 倒序（最新 → 最旧）依次撤销，
   * 保证同一文件经历 v0 → v1 → v2 → v3 多次修改后 100% 干净还原至 v0。
   */
  undoBatch(ids: string[], opts?: { force?: boolean }): {
    ok: boolean;
    hasConflict: boolean;
    results: Array<{ id: string } & CheckpointActionResult>;
  } {
    const uniqueIds = Array.from(new Set((ids ?? []).map(String).filter(Boolean)));
    const ordered = uniqueIds
      .map((id, idx) => ({ id, idx, createdAt: this.get(id)?.createdAt ?? 0 }))
      .sort((a, b) => b.createdAt - a.createdAt || b.idx - a.idx);

    const results = ordered.map(({ id }) => ({ id, ...this.undo(id, opts) }));
    return {
      ok: results.every((r) => r.ok),
      hasConflict: results.some((r) => r.conflict),
      results,
    };
  }

  /**
   * Hunk 级局部撤销（类似 Git staging 的单块回滚）：
   * 仅撤销指定 hunkIndex 对应的修改块，保留同一文件里其他所有你认可的改动。
   */
  revertHunk(
    id: string,
    hunkIndex: number,
    opts?: { force?: boolean },
  ): CheckpointActionResult & { remainingAdded?: number; remainingRemoved?: number } {
    const rec = this.get(id);
    if (!rec) return { ok: false, error: "未找到该文件快照" };
    if (rec.undone) return { ok: false, error: "该快照已整体撤销" };
    if (!existsSync(rec.path)) return { ok: false, conflict: true, error: "目标文件在磁盘上不存在" };

    const full = computeLineDiff(rec.before ?? "", rec.after, 4000, 3);
    const hunks: Array<{ oldStart: number; newStart: number; lines: string[] }> = [];
    for (const line of full.lines) {
      const hm = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
      if (hm) {
        hunks.push({
          oldStart: Number.parseInt(hm[1]!, 10) || 1,
          newStart: Number.parseInt(hm[2]!, 10) || 1,
          lines: [],
        });
      } else if (hunks.length > 0) {
        hunks[hunks.length - 1]!.lines.push(line);
      }
    }

    const target = hunks[hunkIndex];
    if (!target) return { ok: false, error: `找不到第 ${hunkIndex + 1} 个变更块` };

    const expectedAfterLines = target.lines
      .filter((l) => l.startsWith(" ") || l.startsWith("+"))
      .map((l) => l.slice(1));
    const restoreBeforeLines = target.lines
      .filter((l) => l.startsWith(" ") || l.startsWith("-"))
      .map((l) => l.slice(1));

    try {
      const diskRaw = readFileSync(rec.path, "utf8");
      const eol = diskRaw.includes("\r\n") ? "\r\n" : "\n";
      const diskLines = diskRaw === "" ? [] : diskRaw.split(/\r?\n/);

      // 在目标行号附近（优先精确位置，兼容前序块局部回滚后的行号偏移）定位匹配片段
      const preferredIdx = Math.max(0, target.newStart - 1);
      const matchesAt = (pos: number) => {
        if (pos < 0 || pos + expectedAfterLines.length > diskLines.length) return false;
        for (let k = 0; k < expectedAfterLines.length; k++) {
          if (diskLines[pos + k] !== expectedAfterLines[k]) return false;
        }
        return true;
      };

      let foundAt = -1;
      if (matchesAt(preferredIdx)) {
        foundAt = preferredIdx;
      } else {
        for (let delta = 1; delta <= 60; delta++) {
          if (matchesAt(preferredIdx - delta)) { foundAt = preferredIdx - delta; break; }
          if (matchesAt(preferredIdx + delta)) { foundAt = preferredIdx + delta; break; }
        }
      }

      if (foundAt < 0 && !opts?.force) {
        return {
          ok: false,
          conflict: true,
          path: rec.path,
          error: "该代码块在磁盘上已被修改，无法安全局部撤销；请改用整文件撤销或强制覆盖。",
        };
      }

      const spliceAt = foundAt >= 0 ? foundAt : Math.min(preferredIdx, diskLines.length);
      diskLines.splice(spliceAt, expectedAfterLines.length, ...restoreBeforeLines);
      const updated = diskLines.join(eol);
      writeFileSync(rec.path, updated, "utf8");

      // 更新快照残余差异；若已完全回归原文则标记为 undone
      rec.after = updated;
      const rem = computeLineDiff(rec.before ?? "", updated, 80, 3);
      rec.added = rem.added;
      rec.removed = rem.removed;
      rec.diffLines = rem.lines;
      rec.truncated = rem.truncated;
      if (rem.added === 0 && rem.removed === 0) {
        rec.undone = true;
        rec.undoneAt = Date.now();
      }
      writeJsonAtomic(join(this.dir, `${rec.id}.json`), rec);

      return {
        ok: true,
        path: rec.path,
        action: "restored",
        remainingAdded: rem.added,
        remainingRemoved: rem.removed,
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * 按文件聚合净变更（Net File Diff）：
   * 同一会话内某个文件被编辑多次（v0 → v1 → v2 → v3）时，汇总呈现 v0 → v3 的净差异。
   */
  netBySession(sessionId: string): Array<{
    path: string;
    checkpointIds: string[];
    existed: boolean;
    added: number;
    removed: number;
    diffLines: string[];
    truncated: boolean;
    editCount: number;
    latestAt: number;
  }> {
    if (!existsSync(this.dir)) return [];
    const files = readdirSync(this.dir).filter((f) => f.endsWith(".json")).sort();
    const groups = new Map<string, FileCheckpointRecord[]>();
    for (const f of files) {
      try {
        const rec = JSON.parse(readFileSync(join(this.dir, f), "utf8")) as FileCheckpointRecord;
        if (sessionId && rec.sessionId !== sessionId) continue;
        if (rec.undone) continue;
        const arr = groups.get(rec.path) ?? [];
        arr.push(rec);
        groups.set(rec.path, arr);
      } catch { /* ignore */ }
    }

    const out: Array<{
      path: string;
      checkpointIds: string[];
      existed: boolean;
      added: number;
      removed: number;
      diffLines: string[];
      truncated: boolean;
      editCount: number;
      latestAt: number;
    }> = [];

    for (const [path, recs] of groups.entries()) {
      recs.sort((a, b) => a.createdAt - b.createdAt);
      const first = recs[0]!;
      const last = recs[recs.length - 1]!;
      const net = computeLineDiff(first.before ?? "", last.after, 120, 3);
      out.push({
        path,
        checkpointIds: recs.map((r) => r.id),
        existed: first.existed,
        added: net.added,
        removed: net.removed,
        diffLines: net.lines,
        truncated: net.truncated,
        editCount: recs.length,
        latestAt: last.createdAt,
      });
    }
    return out.sort((a, b) => b.latestAt - a.latestAt);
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
