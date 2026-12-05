import { describe, test, expect } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorktree, isGitRepo, listWorktrees, removeWorktree, worktreeDiffSummary } from "../core/git-worktree";

describe("G17 Git Worktree 并发隔离", () => {
  test("在真实 Git 仓库创建隔离 worktree、互不污染主工作区并可彻底回收", async () => {
    const root = mkdtempSync(join(tmpdir(), "harness-g17-wt-"));
    const repo = join(root, "demo-repo");
    const wtBase = join(root, "worktrees");

    execFileSync("git", ["init", repo], { stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@harness.local"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Harness Test"], { cwd: repo });
    writeFileSync(join(repo, "hello.txt"), "main-content\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo, stdio: "ignore" });

    expect(await isGitRepo(repo)).toBe(true);
    expect(await isGitRepo(wtBase)).toBe(false);

    const created = await createWorktree(repo, "ISS-42", wtBase);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.branch).toBe("harness/iss-42");
    expect(existsSync(created.worktreePath)).toBe(true);

    // 在 worktree 中改文件不应影响主仓库
    writeFileSync(join(created.worktreePath, "hello.txt"), "worktree-edited\n");
    expect(readFileSync(join(repo, "hello.txt"), "utf8")).toBe("main-content\n");

    const diff = await worktreeDiffSummary(created.worktreePath);
    expect(diff.files).toBe(1);
    expect(diff.summary).toContain("hello.txt");

    const list = await listWorktrees(repo);
    expect(list.length).toBe(2);

    const rm = await removeWorktree(repo, created.worktreePath, { deleteBranch: true, branch: created.branch });
    expect(rm.ok).toBe(true);
    expect(existsSync(created.worktreePath)).toBe(false);
  });
});
