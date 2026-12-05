/**
 * Wave 3：macOS 原生 APFS 写时复制（CoW）瞬间工作区快照 + Seatbelt 沙箱 Profile 生成器
 * - 解决「shell.exec / cli.agent 改坏多个文件无法回滚」的终极事务痛点
 * - 全部子进程调用严格使用 execFile 参数数组，绝不拼接 shell 字符串
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

function runCmd(cmd: string, args: string[], timeoutMs = 25_000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) done({ ok: false, stdout: String(stdout ?? ""), stderr: String(stderr || err.message) });
      else done({ ok: true, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

export interface WorkspaceSnapshotMeta {
  id: string;
  label: string;
  workspaceDir: string;
  snapshotPath: string;
  cow: boolean;
  fileCount: number;
  createdAt: number;
}

const SKIP_TOP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", ".turbo"]);

export async function captureWorkspaceSnapshot(
  workspaceDir: string,
  snapRoot: string,
  label = "pre-shell",
): Promise<{ ok: true; meta: WorkspaceSnapshotMeta } | { ok: false; error: string }> {
  const absWs = resolve(workspaceDir);
  if (!existsSync(absWs) || !statSync(absWs).isDirectory()) {
    return { ok: false, error: `工作目录不存在：${absWs}` };
  }
  if (absWs === "/" || absWs === homedir()) {
    return { ok: false, error: "拒绝快照根目录或家目录" };
  }

  mkdirSync(snapRoot, { recursive: true });
  const id = `wsnap_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
  const snapDir = join(snapRoot, id);
  const payloadDir = join(snapDir, "files");
  mkdirSync(payloadDir, { recursive: true });

  const entries = readdirSync(absWs).filter((name) => !SKIP_TOP_DIRS.has(name));
  let cowUsed = false;
  let copiedCount = 0;

  for (const name of entries) {
    const src = join(absWs, name);
    const dst = join(payloadDir, name);
    if (process.platform === "darwin") {
      // APFS clonefile 零额外空间瞬间写时复制
      const cowRes = await runCmd("cp", ["-cR", src, dst]);
      if (cowRes.ok) {
        cowUsed = true;
        copiedCount++;
        continue;
      }
    }
    const stdRes = await runCmd("cp", ["-R", src, dst]);
    if (stdRes.ok) copiedCount++;
  }

  const meta: WorkspaceSnapshotMeta = {
    id,
    label,
    workspaceDir: absWs,
    snapshotPath: payloadDir,
    cow: cowUsed,
    fileCount: copiedCount,
    createdAt: Date.now(),
  };
  writeJsonAtomic(join(snapDir, "meta.json"), meta);
  pruneWorkspaceSnapshots(snapRoot, 12);
  return { ok: true, meta };
}

export async function restoreWorkspaceSnapshot(
  snapRoot: string,
  snapshotId: string,
): Promise<{ ok: boolean; restoredDir?: string; error?: string }> {
  const safeId = snapshotId.replace(/[^a-zA-Z0-9_-]/g, "");
  const metaPath = join(snapRoot, safeId, "meta.json");
  if (!existsSync(metaPath)) return { ok: false, error: `找不到工作区快照 ${safeId}` };
  const meta = readJsonSafe<WorkspaceSnapshotMeta | null>(metaPath, null);
  if (!meta || !existsSync(meta.snapshotPath)) return { ok: false, error: "快照元数据损坏" };

  const targetDir = resolve(meta.workspaceDir);
  mkdirSync(targetDir, { recursive: true });

  // 清除目标目录下非保留项，然后从快照还原
  for (const name of readdirSync(targetDir)) {
    if (SKIP_TOP_DIRS.has(name)) continue;
    rmSync(join(targetDir, name), { recursive: true, force: true });
  }
  for (const name of readdirSync(meta.snapshotPath)) {
    const src = join(meta.snapshotPath, name);
    const dst = join(targetDir, name);
    if (process.platform === "darwin") {
      const cow = await runCmd("cp", ["-cR", src, dst]);
      if (cow.ok) continue;
    }
    const r = await runCmd("cp", ["-R", src, dst]);
    if (!r.ok) return { ok: false, error: `恢复 ${name} 失败：${r.stderr}` };
  }

  return { ok: true, restoredDir: targetDir };
}

export function listWorkspaceSnapshots(snapRoot: string): WorkspaceSnapshotMeta[] {
  if (!existsSync(snapRoot)) return [];
  const out: WorkspaceSnapshotMeta[] = [];
  for (const name of readdirSync(snapRoot)) {
    const mp = join(snapRoot, name, "meta.json");
    if (!existsSync(mp)) continue;
    const m = readJsonSafe<WorkspaceSnapshotMeta | null>(mp, null);
    if (m) out.push(m);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function pruneWorkspaceSnapshots(snapRoot: string, keep = 12): void {
  const all = listWorkspaceSnapshots(snapRoot);
  for (const old of all.slice(keep)) {
    try {
      rmSync(join(snapRoot, old.id), { recursive: true, force: true });
    } catch { /* ignore */ }
  }
}

/**
 * 生成 macOS Seatbelt (sandbox-exec) SBPL 安全沙箱策略：
 * - 允许读取系统基础运行时与目标工作区
 * - 严格禁止读取 ~/.ssh / ~/.aws / ~/.gnupg 等敏感凭证目录
 * - 仅允许向工作区与 /tmp 写入
 * - allowNetwork=false（飞行模式）时物理阻断一切出站网络
 */
export function buildSeatbeltProfile(opts: { workspaceDir: string; allowNetwork: boolean }): string {
  const esc = (p: string) => resolve(p).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const home = homedir();
  const ws = esc(opts.workspaceDir);
  const denyPaths = [
    join(home, ".ssh"),
    join(home, ".aws"),
    join(home, ".gnupg"),
    join(home, ".kube"),
  ].map((p) => `  (subpath "${esc(p)}")`);

  return [
    "(version 1)",
    "(allow default)",
    ";; 拒绝读取高危本机凭证目录",
    "(deny file-read*",
    ...denyPaths,
    ")",
    ";; 限制写操作仅在目标工作区与临时目录内",
    "(deny file-write*)",
    "(allow file-write*",
    `  (subpath "${ws}")`,
    '  (subpath "/tmp")',
    '  (subpath "/private/tmp")',
    '  (literal "/dev/null")',
    ")",
    opts.allowNetwork ? ";; 允许常规网络访问" : ";; Air-Gap 飞行模式：物理禁止一切网络访问\n(deny network*)",
    `;; workspace=${basename(opts.workspaceDir)}`,
  ].join("\n");
}
