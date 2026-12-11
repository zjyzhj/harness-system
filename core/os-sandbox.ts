/**
 * Wave 3：macOS 原生 APFS 写时复制（CoW）瞬间工作区快照 + Seatbelt 物理沙箱执行器
 * - 支持自动/手动 APFS clonefile 零额外空间快照，失败快速中止绝不留半成品
 * - 恢复采用同盘原子暂存 + 失败自动回滚策略，绝不先清空目录再盲拷
 * - 提供真实 macOS /usr/bin/sandbox-exec 启动封装，Air-Gap 模式下物理阻断出站网络
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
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

/** 跳过重型构建缓存与依赖目录；保留 .git 以便连 git reset --hard 等破坏性命令也能恢复 */
const SKIP_TOP_DIRS = new Set(["node_modules", "dist", "build", ".next", ".turbo"]);
const isTempRestoreDir = (name: string) => name.startsWith(".harness-restore-tmp-");

/** 若目标工作区位于外置磁盘（如 /Volumes/zjySD），优先在同卷建立 .harness-snapshots 载荷目录，使 APFS clonefile (cp -cR) 秒级零空间生效而非跨盘全量慢拷 */
function resolveSameVolumePayloadDir(absWs: string, snapRoot: string, snapId: string): string {
  const defaultPayload = join(snapRoot, snapId, "files");
  try {
    const wsDev = statSync(absWs).dev;
    const rootDev = statSync(snapRoot).dev;
    if (wsDev === rootDev) return defaultPayload;
    const m = absWs.match(/^(\/Volumes\/[^/]+)(?:\/|$)/);
    if (m?.[1] && existsSync(m[1])) {
      const volSnapDir = join(m[1], ".harness-snapshots", snapId, "files");
      mkdirSync(volSnapDir, { recursive: true });
      if (statSync(volSnapDir).dev === wsDev) {
        return volSnapDir;
      }
    }
  } catch {
    /* 外置卷根不可写时平滑回退默认快照目录 */
  }
  mkdirSync(defaultPayload, { recursive: true });
  return defaultPayload;
}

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
  mkdirSync(snapDir, { recursive: true });
  const payloadDir = resolveSameVolumePayloadDir(absWs, snapRoot, id);

  const entries = readdirSync(absWs).filter((name) => !SKIP_TOP_DIRS.has(name) && !isTempRestoreDir(name));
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
    if (stdRes.ok) {
      copiedCount++;
    } else {
      // 失败即中止并清理半成品快照，杜绝残缺备份导致后续恢复丢数据
      try { rmSync(payloadDir, { recursive: true, force: true }); } catch { /* ignore */ }
      try { rmSync(snapDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return { ok: false, error: `快照 ${name} 失败：${stdRes.stderr || "复制中断"}` };
    }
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

  // 事务安全恢复：先将当前工作区顶层项原子移入同目录临时备份夹，待新文件全部还原成功后再清理；
  // 任何一步复制失败则立刻从临时备份夹回滚，杜绝数据蒸发。
  const backupDir = join(targetDir, `.harness-restore-tmp-${Date.now().toString(36)}_${randomUUID().slice(0, 4)}`);
  mkdirSync(backupDir, { recursive: true });
  const movedNames: string[] = [];
  const copiedNames: string[] = [];

  const rollbackFromBackup = () => {
    for (const name of copiedNames) {
      try { rmSync(join(targetDir, name), { recursive: true, force: true }); } catch { /* ignore */ }
    }
    for (const name of movedNames) {
      try { renameSync(join(backupDir, name), join(targetDir, name)); } catch { /* ignore */ }
    }
    try { rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
  };

  try {
    for (const name of readdirSync(targetDir)) {
      if (SKIP_TOP_DIRS.has(name) || isTempRestoreDir(name)) continue;
      renameSync(join(targetDir, name), join(backupDir, name));
      movedNames.push(name);
    }

    for (const name of readdirSync(meta.snapshotPath)) {
      if (SKIP_TOP_DIRS.has(name) || isTempRestoreDir(name)) continue;
      const src = join(meta.snapshotPath, name);
      const dst = join(targetDir, name);
      let ok = false;
      let errMsg = "";
      if (process.platform === "darwin") {
        const cow = await runCmd("cp", ["-cR", src, dst]);
        if (cow.ok) ok = true;
      }
      if (!ok) {
        const r = await runCmd("cp", ["-R", src, dst]);
        ok = r.ok;
        errMsg = r.stderr;
      }
      if (!ok) {
        rollbackFromBackup();
        return { ok: false, error: `恢复 ${name} 失败（已自动回滚原目录）：${errMsg}` };
      }
      copiedNames.push(name);
    }

    // 全部还原成功，安全移除临时备份夹
    try { rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
    return { ok: true, restoredDir: targetDir };
  } catch (e) {
    rollbackFromBackup();
    return { ok: false, error: `恢复快照异常（已自动回滚原目录）：${e instanceof Error ? e.message : String(e)}` };
  }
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
      if (old.snapshotPath && existsSync(old.snapshotPath)) {
        rmSync(old.snapshotPath, { recursive: true, force: true });
      }
    } catch { /* ignore */ }
    try {
      rmSync(join(snapRoot, old.id), { recursive: true, force: true });
    } catch { /* ignore */ }
  }
}

export const SEATBELT_BIN = "/usr/bin/sandbox-exec";

export function isSeatbeltAvailable(): boolean {
  return process.platform === "darwin" && existsSync(SEATBELT_BIN);
}

/**
 * 生成 macOS Seatbelt (sandbox-exec) SBPL 安全沙箱策略：
 * - 允许读取系统基础运行时与目标工作区
 * - 严格禁止读取 ~/.ssh / ~/.aws / ~/.gnupg / ~/.kube 等敏感凭证目录
 * - 仅允许向工作区与临时目录写入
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
    '  (subpath "/private/var/folders")',
    '  (literal "/dev/null")',
    '  (literal "/dev/tty")',
    ")",
    opts.allowNetwork ? ";; 允许常规网络访问" : ";; Air-Gap 飞行模式：物理禁止一切网络访问\n(deny network*)",
    `;; workspace=${basename(opts.workspaceDir)}`,
  ].join("\n");
}

/** 生成真正通过 macOS /usr/bin/sandbox-exec 执行 shell 命令的 spawn 参数 */
export function buildSeatbeltSpawnArgs(
  cmd: string,
  opts: { workspaceDir: string; allowNetwork: boolean },
): { bin: string; args: string[]; profile: string } {
  const profile = buildSeatbeltProfile(opts);
  return {
    bin: SEATBELT_BIN,
    args: ["-p", profile, "/bin/sh", "-c", cmd],
    profile,
  };
}
