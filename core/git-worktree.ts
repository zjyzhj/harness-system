/**
 * G17：Git Worktree 并发隔离引擎（对标 Conductor）
 * - 为并行改仓任务创建独立 git worktree + 专属分支，彻底避免多 Bot 互相覆盖工作区
 * - 全部 git 命令均经 execFile 参数数组调用，零 shell 拼接注入风险
 */
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

/** 按主仓库维度串行化 git worktree / branch / merge 元数据变更，防止多任务同毫秒唤醒争抢 .git/config.lock 或 index.lock */
const repoGitLocks = new Map<string, Promise<unknown>>();

async function withRepoGitLock<T>(repoDir: string, fn: () => Promise<T>): Promise<T> {
  const key = resolve(repoDir);
  const prev = repoGitLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((r) => {
    release = r;
  });
  const chained = prev.then(() => current, () => current);
  repoGitLocks.set(key, chained);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (repoGitLocks.get(key) === chained) {
      repoGitLocks.delete(key);
    }
  }
}

function runGit(cwd: string, args: string[], timeoutMs = 20_000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile("git", args, { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        done({ ok: false, stdout: String(stdout ?? ""), stderr: String(stderr || err.message) });
      } else {
        done({ ok: true, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      }
    });
  });
}

function safeSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "task";
}

export async function isGitRepo(dir: string): Promise<boolean> {
  const abs = resolve(dir);
  if (!existsSync(abs)) return false;
  const r = await runGit(abs, ["rev-parse", "--is-inside-work-tree"]);
  return r.ok && r.stdout.trim() === "true";
}

export interface WorktreeInfo {
  path: string;
  head?: string;
  branch?: string;
}

export async function listWorktrees(repoPath: string): Promise<WorktreeInfo[]> {
  const abs = resolve(repoPath);
  const r = await runGit(abs, ["worktree", "list", "--porcelain"]);
  if (!r.ok) return [];
  const out: WorktreeInfo[] = [];
  let cur: WorktreeInfo | null = null;
  for (const line of r.stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      if (cur) out.push(cur);
      cur = { path: line.slice(9).trim() };
    } else if (cur && line.startsWith("HEAD ")) {
      cur.head = line.slice(5).trim();
    } else if (cur && line.startsWith("branch ")) {
      cur.branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
    }
  }
  if (cur) out.push(cur);
  return out;
}

export async function createWorktree(
  repoPath: string,
  taskId: string,
  worktreeBaseDir: string,
): Promise<{ ok: true; worktreePath: string; branch: string } | { ok: false; error: string }> {
  const absRepo = resolve(repoPath);
  if (absRepo === "/" || absRepo === homedir()) {
    return { ok: false, error: "拒绝在根目录或家目录创建 worktree" };
  }
  return withRepoGitLock(absRepo, async () => {
    if (!(await isGitRepo(absRepo))) {
      return { ok: false, error: `不是有效的 Git 仓库：${absRepo}` };
    }

    mkdirSync(worktreeBaseDir, { recursive: true });
    const repoSlug = safeSlug(basename(absRepo));
    const taskSlug = safeSlug(taskId);
    const branch = `harness/${taskSlug}`;
    const worktreePath = join(worktreeBaseDir, `${repoSlug}-${taskSlug}`);

    const bootstrapDeps = (wtDir: string) => {
      try {
        const srcNm = join(absRepo, "node_modules");
        const dstNm = join(wtDir, "node_modules");
        let dstExists = false;
        try {
          lstatSync(dstNm);
          dstExists = true;
        } catch {
          dstExists = false;
        }
        if (existsSync(srcNm) && !dstExists) {
          symlinkSync(srcNm, dstNm, "dir");
        }
      } catch {
        /* 软链依赖失败不阻塞 worktree 使用 */
      }
    };

    // 若已存在同路径 worktree 直接复用
    const existing = await listWorktrees(absRepo);
    const found = existing.find((w) => resolve(w.path) === resolve(worktreePath));
    if (found) {
      bootstrapDeps(found.path);
      return { ok: true, worktreePath: found.path, branch: found.branch || branch };
    }

    // 分支已存在则直接 checkout，否则基于当前 HEAD 新建分支
    const branchCheck = await runGit(absRepo, ["rev-parse", "--verify", `refs/heads/${branch}`]);
    const args = branchCheck.ok
      ? ["worktree", "add", worktreePath, branch]
      : ["worktree", "add", "-b", branch, worktreePath, "HEAD"];

    const addRes = await runGit(absRepo, args);
    if (!addRes.ok) {
      return { ok: false, error: addRes.stderr.trim() || "创建 git worktree 失败" };
    }
    bootstrapDeps(worktreePath);
    return { ok: true, worktreePath, branch };
  });
}

export async function worktreeDiffSummary(worktreePath: string): Promise<{ files: number; summary: string }> {
  const abs = resolve(worktreePath);
  const status = await runGit(abs, ["status", "--short"]);
  const stat = await runGit(abs, ["diff", "--stat"]);
  const lines = status.stdout.split(/\r?\n/).filter((l) => l.trim());
  const summary = [stat.stdout.trim(), lines.length ? `变更文件:\n${lines.join("\n")}` : "工作树干净，无未提交改动"]
    .filter(Boolean)
    .join("\n\n");
  return { files: lines.length, summary };
}

export async function removeWorktree(
  repoPath: string,
  worktreePath: string,
  opts?: { deleteBranch?: boolean; branch?: string },
): Promise<{ ok: boolean; error?: string }> {
  const absRepo = resolve(repoPath);
  const absWt = resolve(worktreePath);
  return withRepoGitLock(absRepo, async () => {
    const r = await runGit(absRepo, ["worktree", "remove", "--force", absWt]);
    if (!r.ok) return { ok: false, error: r.stderr.trim() || "移除 worktree 失败" };
    if (opts?.deleteBranch && opts.branch?.startsWith("harness/")) {
      await runGit(absRepo, ["branch", "-D", opts.branch]);
    }
    return { ok: true };
  });
}

/**
 * 将独立 Worktree 分支安全合并回主仓库当前分支（支持主仓脏工作区自动临时暂存恢复、冲突预检与自动中止防脏仓库）。
 */
export async function mergeWorktreeBranch(
  repoPath: string,
  worktreePath: string,
  branch: string,
  opts?: { commitMessage?: string; dryRun?: boolean; cleanup?: boolean; autoStashMain?: boolean },
): Promise<{ ok: boolean; commits?: number; conflict?: boolean; summary?: string; error?: string }> {
  const absRepo = resolve(repoPath);
  const absWt = resolve(worktreePath);
  if (!branch || !branch.startsWith("harness/")) {
    return { ok: false, error: "仅允许合并 harness/* 隔离分支" };
  }
  return withRepoGitLock(absRepo, async () => {
    if (!(await isGitRepo(absRepo))) {
      return { ok: false, error: `不是有效的 Git 仓库：${absRepo}` };
    }

    // 若因上一任务软链了 node_modules 且未在 .gitignore，先移除软链防止把 node_modules 软链提交进分支
    try {
      const wtNm = join(absWt, "node_modules");
      if (lstatSync(wtNm).isSymbolicLink()) {
        await runGit(absWt, ["rm", "--cached", "-f", "--ignore-unmatch", "node_modules"]);
      }
    } catch {
      /* ignore */
    }

    // 若 worktree 内还有未提交改动，且不是 dryRun，则先在隔离分支内提交
    if (existsSync(absWt)) {
      const wtStatus = await runGit(absWt, ["status", "--porcelain"]);
      const dirtyLines = wtStatus.ok
        ? wtStatus.stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l && !l.endsWith(" node_modules"))
        : [];
      const hasDirtyWt = dirtyLines.length > 0;
      if (hasDirtyWt && !opts?.dryRun) {
        const addR = await runGit(absWt, ["add", "-A"]);
        if (!addR.ok) return { ok: false, error: addR.stderr.trim() || "暂存 worktree 改动失败" };
        await runGit(absWt, ["reset", "-q", "HEAD", "--", "node_modules"]).catch(() => null);
        const msg = opts?.commitMessage?.trim() || `chore(harness): apply ${branch}`;
        const cmtR = await runGit(absWt, ["commit", "-m", msg]);
        if (!cmtR.ok && !cmtR.stdout.includes("nothing to commit") && !cmtR.stderr.includes("nothing to commit")) {
          return { ok: false, error: cmtR.stderr.trim() || "提交 worktree 改动失败" };
        }
      }
    }

    const aheadR = await runGit(absRepo, ["rev-list", "--count", `HEAD..${branch}`]);
    const commits = aheadR.ok ? Number.parseInt(aheadR.stdout.trim(), 10) || 0 : 0;
    if (commits === 0) {
      if (opts?.cleanup && !opts?.dryRun && existsSync(absWt)) {
        await runGit(absRepo, ["worktree", "remove", "--force", absWt]);
        await runGit(absRepo, ["branch", "-D", branch]);
      }
      return { ok: true, commits: 0, summary: "隔离分支相对主分支暂无新提交，无需合并" };
    }

    const mainStatus = await runGit(absRepo, ["status", "--porcelain"]);
    const mainIsDirty = mainStatus.ok && mainStatus.stdout.trim().length > 0;
    let stashedMain = false;
    if (mainIsDirty) {
      if (!opts?.autoStashMain || opts?.dryRun) {
        return {
          ok: false,
          conflict: true,
          error: "主仓库存在未提交改动，请先提交或暂存后再合并 Worktree 分支。",
        };
      }
      const stashTag = `harness-autostash-${Date.now()}`;
      const stashR = await runGit(absRepo, ["stash", "push", "-u", "-m", stashTag]);
      if (!stashR.ok || stashR.stdout.includes("No local changes")) {
        return {
          ok: false,
          conflict: true,
          error: "主仓库存在未提交改动且无法自动暂存，已保留隔离分支待合并。",
        };
      }
      stashedMain = true;
    }

    try {
      if (opts?.dryRun) {
        const testMerge = await runGit(absRepo, ["merge", "--no-commit", "--no-ff", branch]);
        await runGit(absRepo, ["merge", "--abort"]);
        if (!testMerge.ok) {
          return {
            ok: false,
            commits,
            conflict: true,
            error: `预检发现合并冲突：\n${(testMerge.stderr || testMerge.stdout).trim().slice(0, 400)}`,
          };
        }
        return {
          ok: true,
          commits,
          summary: `预检通过：可无冲突合并 ${commits} 个提交`,
        };
      }

      const mergeR = await runGit(absRepo, ["merge", "--no-ff", branch, "-m", opts?.commitMessage?.trim() || `Merge ${branch}`]);
      if (!mergeR.ok) {
        await runGit(absRepo, ["merge", "--abort"]);
        return {
          ok: false,
          commits,
          conflict: true,
          error: `合并冲突，已自动中止并保持主仓库干净：\n${(mergeR.stderr || mergeR.stdout).trim().slice(0, 400)}`,
        };
      }

      if (opts?.cleanup && existsSync(absWt)) {
        await runGit(absRepo, ["worktree", "remove", "--force", absWt]);
        await runGit(absRepo, ["branch", "-D", branch]);
      }
      return {
        ok: true,
        commits,
        summary: `已成功将 ${branch}（${commits} 个提交）合并回主分支${opts?.cleanup ? "并回收隔离目录" : ""}`,
      };
    } finally {
      if (stashedMain) {
        const popR = await runGit(absRepo, ["stash", "pop"]);
        if (!popR.ok) {
          // 若 pop 有冲突，恢复干净索引并把暂存留在 git stash list 顶部不丢失用户改动
          await runGit(absRepo, ["checkout", "--", "."]).catch(() => null);
        }
      }
    }
  });
}
