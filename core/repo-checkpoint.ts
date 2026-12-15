/**
 * 外部编码引擎（cli.agent / opencode-sdk / codex-sdk / claude-sdk）Git 改动快照桥接：
 * - 执行前捕获已脏/未跟踪文本文件基线与 HEAD 哈希
 * - 执行后比对工作区新增/修改的真实代码文件，自动录入 FileCheckpointStore
 * - 使外部 CLI 改码彻底纳入右侧 Diff 审查台与一键撤销/重做闭环
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FileCheckpointMeta, FileCheckpointStore } from "./file-checkpoint";

const MAX_FILE_BYTES = 400_000;
const SKIP_DIR_RE = /(?:^|\/)(?:\.git|node_modules|\.build|DerivedData|Pods|Carthage|dist|build|\.next|\.turbo|\.nuxt|coverage|__pycache__|\.venv|target)(?:\/|$)/i;
const SKIP_EXT_RE = /\.(?:png|jpe?g|gif|webp|ico|icns|pdf|zip|tar|gz|dmg|pkg|ipa|app|o|a|so|dylib|dll|exe|wasm|ttf|otf|woff2?|mp3|mp4|mov|wav|sqlite3?|db|xcuserstate|pbxuser|mode1v3|lock)$/i;

export interface RepoPreSnapshot {
  cwd: string;
  head: string | null;
  /** 执行前已处于 modified / untracked 状态的文本文件内容快照 */
  dirtyFiles: Map<string, string | null>;
}

export interface RepoCheckpointBatch {
  recorded: FileCheckpointMeta[];
  skipped: number;
}

function runGit(cwd: string, args: string[], timeoutMs = 10_000): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((done) => {
    execFile("git", args, { cwd, timeout: timeoutMs, maxBuffer: 6 * 1024 * 1024 }, (err, stdout) => {
      if (err) done({ ok: false, stdout: "" });
      else done({ ok: true, stdout: String(stdout ?? "") });
    });
  });
}

function shouldSkipRelPath(rel: string): boolean {
  const norm = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm || norm.endsWith("/")) return true;
  if (SKIP_DIR_RE.test(norm)) return true;
  if (SKIP_EXT_RE.test(norm)) return true;
  const base = norm.split("/").pop() ?? "";
  if (base === "package-lock.json" || base === "yarn.lock" || base === "pnpm-lock.yaml" || base === "bun.lockb" || base === "bun.lock") {
    return true;
  }
  return false;
}

function readSafeTextFile(absPath: string): string | null {
  try {
    if (!existsSync(absPath)) return null;
    const st = statSync(absPath);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    const buf = readFileSync(absPath);
    // 快速二进制探测（前 4KB 含 NUL 字节视为二进制跳过）
    const probeLen = Math.min(buf.length, 4096);
    for (let i = 0; i < probeLen; i++) {
      if (buf[i] === 0) return null;
    }
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function parsePorcelainStatus(stdout: string): Array<{ status: string; rel: string }> {
  const out: Array<{ status: string; rel: string }> = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    const status = rawLine.slice(0, 2);
    let rel = rawLine.slice(3).trim();
    if (!rel) continue;
    if (rel.includes(" -> ")) {
      rel = rel.split(" -> ").pop()!.trim();
    }
    if (rel.startsWith('"') && rel.endsWith('"')) {
      try {
        rel = JSON.parse(rel);
      } catch {
        rel = rel.slice(1, -1);
      }
    }
    out.push({ status, rel });
  }
  return out;
}

/** 在 cli.agent / SDK 施工前采集 Git 基线（非 Git 仓返回 null，零副作用） */
export async function captureRepoPreSnapshot(cwd: string): Promise<RepoPreSnapshot | null> {
  const absCwd = resolve(cwd);
  const inside = await runGit(absCwd, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.stdout.trim() !== "true") return null;

  const [headRes, statusRes] = await Promise.all([
    runGit(absCwd, ["rev-parse", "HEAD"]),
    runGit(absCwd, ["-c", "core.quotepath=false", "status", "--porcelain", "-uall"]),
  ]);
  const head = headRes.ok && headRes.stdout.trim() ? headRes.stdout.trim() : null;
  const dirtyFiles = new Map<string, string | null>();
  if (statusRes.ok) {
    const entries = parsePorcelainStatus(statusRes.stdout);
    for (const { rel } of entries.slice(0, 120)) {
      if (shouldSkipRelPath(rel)) continue;
      const abs = join(absCwd, rel);
      dirtyFiles.set(rel, readSafeTextFile(abs));
    }
  }
  return { cwd: absCwd, head, dirtyFiles };
}

/** 在 cli.agent / SDK 施工后扫描实际变更文件，自动写入 FileCheckpointStore */
export async function recordRepoPostCheckpoints(
  cwd: string,
  preSnap: RepoPreSnapshot | null,
  checkpoints: FileCheckpointStore,
  meta: { tool: string; botId?: string; sessionId?: string; maxFiles?: number; canonicalRoot?: string },
): Promise<RepoCheckpointBatch> {
  if (!preSnap) return { recorded: [], skipped: 0 };
  const absCwd = resolve(cwd);
  const recordRoot = meta.canonicalRoot ? resolve(meta.canonicalRoot) : absCwd;
  const statusRes = await runGit(absCwd, ["-c", "core.quotepath=false", "status", "--porcelain", "-uall"]);
  if (!statusRes.ok) return { recorded: [], skipped: 0 };

  const entries = parsePorcelainStatus(statusRes.stdout);
  const maxFiles = Math.max(1, Math.min(meta.maxFiles ?? 24, 60));
  const recorded: FileCheckpointMeta[] = [];
  let skipped = 0;

  for (const { status, rel } of entries) {
    if (shouldSkipRelPath(rel)) {
      skipped++;
      continue;
    }
    // 删除状态跳过（FileCheckpointStore 以写入/编辑文本回滚为主）
    if (status.includes("D")) continue;
    const absPath = join(absCwd, rel);
    const recordPath = join(recordRoot, rel);
    const after = readSafeTextFile(absPath);
    if (after === null) {
      skipped++;
      continue;
    }

    let before: string | null = null;
    if (preSnap.dirtyFiles.has(rel)) {
      before = preSnap.dirtyFiles.get(rel) ?? null;
    } else if (preSnap.head && !status.startsWith("??")) {
      const showRes = await runGit(absCwd, ["show", `${preSnap.head}:${rel}`]);
      before = showRes.ok ? showRes.stdout : null;
    } else if (preSnap.head) {
      // 未跟踪文件：执行前不存在
      before = null;
    }

    if (before === after) continue;
    if (recorded.length >= maxFiles) {
      skipped++;
      continue;
    }

    const cp = checkpoints.capture({
      path: recordPath,
      tool: meta.tool,
      botId: meta.botId,
      sessionId: meta.sessionId,
      before,
      after,
    });
    if (cp) recorded.push(cp);
  }

  return { recorded, skipped };
}
