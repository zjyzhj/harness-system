/**
 * G17：Multica 式 Issue 任务看板引擎
 * - 单一事实源：issues.json（原子写）
 * - 强不变量：依赖防环（DFS）、前置未完成禁止启动、前置完成自动唤醒下游
 * - 支持显式小队交接（handoff）与 Review Gate（验收通过 / 批注打回）
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export type IssueStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done" | "blocked";
export type IssuePriority = "urgent" | "high" | "medium" | "low";

export interface IssueComment {
  id: string;
  authorId: string;
  authorName: string;
  kind: "comment" | "run_log" | "handoff" | "review" | "steer" | "blocker";
  body: string;
  createdAt: number;
}

export interface IssueItem {
  id: string;
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeBotId?: string;
  reviewerBotId?: string;
  /** 发起创建该看板任务的智能体（例如主控拆单派工），用于权限继承与完工自动收口 */
  createdByBotId?: string;
  /** 发起该看板任务的源对话会话 ID（用于里程碑回传，不污染普通流式步骤） */
  originSessionId?: string;
  /** 是否显式要求人工 Review Gate 拍板；缺省时由 AI 编排流水线或 Always 信任自动直通 */
  requireReview?: boolean;
  /** 自动独立审阅已执行的轮数（防开发与审阅官死循环往返打回，默认上限 2 轮） */
  reviewRound?: number;
  /** 同仓库多任务并发开发时是否自动分配独立 Git Worktree 分支防踩踏 */
  autoWorktree?: boolean;
  /** Paperclip Goal Ancestry：目标血统链（项目总目标 → 阶段目标 → 当前任务），防止子任务跑偏 */
  goalAncestry?: string[];
  /** Paperclip Atomic Checkout：当前持有执行权的运行 ID（防并发重复认领） */
  lockedByRunId?: string;
  lockedByBotId?: string;
  lockedAt?: number;
  parentId?: string;
  blockedBy: string[];
  repoPath?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  sessionId?: string;
  labels: string[];
  comments: IssueComment[];
  createdAt: number;
  updatedAt: number;
}

interface BoardFile {
  version: 1;
  nextSeq: number;
  issues: IssueItem[];
}

export type IssueChangeListener = (ev: { kind: "changed" | "wakeup"; issue: IssueItem; unlockedBy?: string }) => void;

export class IssueBoard {
  private file: string;
  private nextSeq = 1;
  private issues: IssueItem[] = [];
  private listeners = new Set<IssueChangeListener>();

  constructor(homeDir: string) {
    mkdirSync(homeDir, { recursive: true });
    this.file = join(homeDir, "issues.json");
    this.load();
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    const data = readJsonSafe<Partial<BoardFile>>(this.file, {});
    if (Array.isArray(data.issues)) this.issues = data.issues;
    if (typeof data.nextSeq === "number" && data.nextSeq >= 1) {
      this.nextSeq = Math.floor(data.nextSeq);
    } else {
      let max = 0;
      for (const it of this.issues) {
        const m = it.id.match(/^ISS-(\d+)$/);
        if (m) max = Math.max(max, Number(m[1]));
      }
      this.nextSeq = max + 1;
    }
  }

  private persist(): void {
    const payload: BoardFile = { version: 1, nextSeq: this.nextSeq, issues: this.issues };
    writeJsonAtomic(this.file, payload);
  }

  subscribe(fn: IssueChangeListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(ev: { kind: "changed" | "wakeup"; issue: IssueItem; unlockedBy?: string }): void {
    for (const fn of this.listeners) {
      try { fn(ev); } catch { /* ignore listener error */ }
    }
  }

  list(filter?: { status?: IssueStatus; assigneeBotId?: string; parentId?: string }): IssueItem[] {
    let out = [...this.issues];
    if (filter?.status) out = out.filter((x) => x.status === filter.status);
    if (filter?.assigneeBotId) out = out.filter((x) => x.assigneeBotId === filter.assigneeBotId);
    if (filter?.parentId) out = out.filter((x) => x.parentId === filter.parentId);
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): IssueItem | null {
    return this.issues.find((x) => x.id === id) ?? null;
  }

  /** 检查如果让 targetId 依赖 candidateBlockers 是否会产生循环依赖 */
  private wouldCreateCycle(targetId: string, candidateBlockers: string[]): boolean {
    if (candidateBlockers.includes(targetId)) return true;
    const visited = new Set<string>();
    const stack = [...candidateBlockers];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === targetId) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      const node = this.get(cur);
      if (node) {
        for (const dep of node.blockedBy) stack.push(dep);
      }
    }
    return false;
  }

  /** 检查某条 Issue 是否满足全部前置依赖 */
  canStart(id: string): { ok: true } | { ok: false; blockers: Array<{ id: string; title: string; status: IssueStatus }> } {
    const it = this.get(id);
    if (!it) return { ok: false, blockers: [] };
    const blockers = it.blockedBy
      .map((bid) => this.get(bid))
      .filter((b): b is IssueItem => !!b && b.status !== "done")
      .map((b) => ({ id: b.id, title: b.title, status: b.status }));
    if (blockers.length) return { ok: false, blockers };
    return { ok: true };
  }

  create(input: {
    title: string;
    description?: string;
    status?: IssueStatus;
    priority?: IssuePriority;
    assigneeBotId?: string;
    reviewerBotId?: string;
    createdByBotId?: string;
    originSessionId?: string;
    requireReview?: boolean;
    autoWorktree?: boolean;
    parentId?: string;
    blockedBy?: string[];
    repoPath?: string;
    labels?: string[];
    authorId?: string;
    authorName?: string;
  }): IssueItem {
    const title = String(input.title ?? "").trim();
    if (!title) throw new Error("任务标题不能为空");
    const id = `ISS-${this.nextSeq++}`;
    const blockedBy = [...new Set((input.blockedBy ?? []).map((x) => String(x).trim()).filter((x) => x && x !== id && !!this.get(x)))];
    if (this.wouldCreateCycle(id, blockedBy)) {
      throw new Error("前置依赖存在循环，无法创建");
    }
    const now = Date.now();
    const hasOpenBlocker = blockedBy.some((bid) => this.get(bid)?.status !== "done");
    let status: IssueStatus = input.status ?? (hasOpenBlocker ? "blocked" : "todo");
    if (status === "in_progress" && hasOpenBlocker) {
      status = "blocked";
    }
    const item: IssueItem = {
      id,
      title,
      description: String(input.description ?? "").trim(),
      status,
      priority: input.priority ?? "medium",
      assigneeBotId: input.assigneeBotId || undefined,
      reviewerBotId: input.reviewerBotId || undefined,
      createdByBotId: input.createdByBotId || undefined,
      originSessionId: input.originSessionId || undefined,
      ...(input.requireReview !== undefined ? { requireReview: Boolean(input.requireReview) } : {}),
      ...(input.autoWorktree !== undefined ? { autoWorktree: Boolean(input.autoWorktree) } : {}),
      parentId: input.parentId || undefined,
      blockedBy,
      repoPath: input.repoPath?.trim() || undefined,
      labels: [...new Set((input.labels ?? []).map((s) => String(s).trim()).filter(Boolean))],
      comments: [],
      createdAt: now,
      updatedAt: now,
    };
    this.issues.push(item);
    this.persist();
    this.emit({ kind: "changed", issue: item });
    return item;
  }

  update(
    id: string,
    patch: Partial<Pick<
      IssueItem,
      "title" | "description" | "priority" | "assigneeBotId" | "reviewerBotId" | "blockedBy" | "repoPath" | "worktreePath" | "worktreeBranch" | "sessionId" | "labels" | "requireReview" | "reviewRound" | "autoWorktree" | "goalAncestry"
    >> & { status?: IssueStatus },
  ): { ok: true; issue: IssueItem; unlocked: IssueItem[] } | { ok: false; error: string } {
    const it = this.get(id);
    if (!it) return { ok: false, error: `找不到任务 ${id}` };

    if (patch.blockedBy !== undefined) {
      const nextDeps = [...new Set(patch.blockedBy.map((x) => String(x).trim()).filter((x) => x && !!this.get(x)))];
      if (this.wouldCreateCycle(id, nextDeps)) {
        return { ok: false, error: `依赖设置会产生环路（${id}）` };
      }
      it.blockedBy = nextDeps;
    }

    if (patch.status === "in_progress") {
      const gate = this.canStart(id);
      if (!gate.ok) {
        const names = gate.blockers.map((b) => `${b.id}(${b.title})`).join("、");
        return { ok: false, error: `任务 ${id} 被前置任务阻塞，暂不能开始：${names}` };
      }
    }

    const prevStatus = it.status;
    if (patch.title !== undefined && patch.title.trim()) it.title = patch.title.trim();
    if (patch.description !== undefined) it.description = patch.description;
    if (patch.priority !== undefined) it.priority = patch.priority;
    if (patch.assigneeBotId !== undefined) it.assigneeBotId = patch.assigneeBotId || undefined;
    if (patch.reviewerBotId !== undefined) it.reviewerBotId = patch.reviewerBotId || undefined;
    if (patch.repoPath !== undefined) it.repoPath = patch.repoPath || undefined;
    if (patch.worktreePath !== undefined) it.worktreePath = patch.worktreePath || undefined;
    if (patch.worktreeBranch !== undefined) it.worktreeBranch = patch.worktreeBranch || undefined;
    if (patch.sessionId !== undefined) it.sessionId = patch.sessionId || undefined;
    if (patch.labels !== undefined) it.labels = [...new Set(patch.labels.map((s) => String(s).trim()).filter(Boolean))];
    if (patch.requireReview !== undefined) it.requireReview = Boolean(patch.requireReview);
    if (patch.reviewRound !== undefined) it.reviewRound = Math.max(0, Math.floor(patch.reviewRound));
    if (patch.autoWorktree !== undefined) it.autoWorktree = Boolean(patch.autoWorktree);
    if (patch.goalAncestry !== undefined) it.goalAncestry = patch.goalAncestry.map((s) => String(s).trim()).filter(Boolean).slice(0, 6);
    if (patch.status !== undefined) {
      it.status = patch.status;
      if (patch.status === "done" || patch.status === "blocked" || patch.status === "todo") {
        it.lockedByRunId = undefined;
        it.lockedByBotId = undefined;
        it.lockedAt = undefined;
      }
    }
    it.updatedAt = Date.now();

    const unlocked: IssueItem[] = [];
    if (prevStatus !== "done" && it.status === "done") {
      for (const candidate of this.issues) {
        if (candidate.id === it.id) continue;
        if (!candidate.blockedBy.includes(it.id)) continue;
        if (candidate.status === "done" || candidate.status === "in_progress") continue;
        if (this.canStart(candidate.id).ok) {
          candidate.status = candidate.assigneeBotId ? "in_progress" : "todo";
          candidate.updatedAt = Date.now();
          candidate.comments.push({
            id: `c_${randomUUID().slice(0, 8)}`,
            authorId: "system",
            authorName: "依赖调度器",
            kind: "handoff",
            body: `前置任务 ${it.id}（${it.title}）已完成，自动解锁${candidate.assigneeBotId ? "并唤醒指派成员开干" : "进入待办"}。`,
            createdAt: Date.now(),
          });
          unlocked.push(candidate);
        }
      }

      // 若存在主控统筹父单（parentId 或同源主控创建的统筹单），且其名下所有子任务均已 done，则自动收口父单
      for (const parent of this.issues) {
        if (parent.id === it.id || parent.status !== "in_progress") continue;
        const children = this.issues.filter(
          (c) =>
            c.id !== parent.id &&
            (c.parentId === parent.id ||
              (parent.assigneeBotId &&
                c.createdByBotId === parent.assigneeBotId &&
                c.assigneeBotId !== parent.assigneeBotId &&
                (!parent.originSessionId || !c.originSessionId || c.originSessionId === parent.originSessionId))),
        );
        if (children.length > 0 && children.every((c) => c.status === "done")) {
          parent.status = "done";
          parent.updatedAt = Date.now();
          parent.comments.push({
            id: `c_${randomUUID().slice(0, 8)}`,
            authorId: "system",
            authorName: "依赖调度器",
            kind: "review",
            body: `名下 ${children.length} 项关联子任务已全部交付完成，统筹总单自动收口归档 ✅`,
            createdAt: Date.now(),
          });
        }
      }
    }

    this.persist();
    this.emit({ kind: "changed", issue: it });
    for (const u of unlocked) {
      this.emit({ kind: "wakeup", issue: u, unlockedBy: it.id });
    }
    return { ok: true, issue: it, unlocked };
  }

  addComment(
    id: string,
    input: { authorId: string; authorName: string; kind?: IssueComment["kind"]; body: string },
  ): IssueComment | null {
    const it = this.get(id);
    if (!it) return null;
    const body = String(input.body ?? "").trim();
    if (!body) return null;
    const comment: IssueComment = {
      id: `c_${randomUUID().slice(0, 8)}`,
      authorId: input.authorId,
      authorName: input.authorName,
      kind: input.kind ?? "comment",
      body,
      createdAt: Date.now(),
    };
    it.comments.push(comment);
    it.updatedAt = Date.now();
    this.persist();
    this.emit({ kind: "changed", issue: it });
    return comment;
  }

  /** 显式小队交接：转派给下一个成员并记录交接说明 */
  handoff(
    id: string,
    opts: { fromId: string; fromName: string; toBotId: string; toBotName: string; note: string; nextStatus?: IssueStatus },
  ): { ok: true; issue: IssueItem } | { ok: false; error: string } {
    const it = this.get(id);
    if (!it) return { ok: false, error: `找不到任务 ${id}` };
    const nextStatus = opts.nextStatus ?? "in_progress";
    if (nextStatus === "in_progress") {
      const gate = this.canStart(id);
      if (!gate.ok) return { ok: false, error: `前置任务未完成，不能交接进入执行中` };
    }
    it.assigneeBotId = opts.toBotId;
    it.status = nextStatus;
    it.comments.push({
      id: `c_${randomUUID().slice(0, 8)}`,
      authorId: opts.fromId,
      authorName: opts.fromName,
      kind: "handoff",
      body: `交接给 @${opts.toBotName}：${opts.note.trim() || "请继续推进此任务"}`,
      createdAt: Date.now(),
    });
    it.updatedAt = Date.now();
    this.persist();
    this.emit({ kind: "changed", issue: it });
    return { ok: true, issue: it };
  }

  /** Review Gate：验收通过（→ done 并唤醒下游）或批注打回（→ in_progress 返工） */
  review(
    id: string,
    opts: { decision: "approve" | "request_changes"; note?: string; authorId?: string; authorName?: string },
  ): { ok: true; issue: IssueItem; unlocked: IssueItem[] } | { ok: false; error: string } {
    const it = this.get(id);
    if (!it) return { ok: false, error: `找不到任务 ${id}` };
    const authorId = opts.authorId ?? "user";
    const authorName = opts.authorName ?? "用户";
    if (opts.decision === "approve") {
      this.addComment(id, {
        authorId,
        authorName,
        kind: "review",
        body: opts.note?.trim() ? `验收通过：${opts.note.trim()}` : "验收通过 ✅",
      });
      return this.update(id, { status: "done" });
    }
    this.addComment(id, {
      authorId,
      authorName,
      kind: "review",
      body: `批注打回修改：${opts.note?.trim() || "请根据反馈调整实现"}`,
    });
    return this.update(id, { status: "in_progress" });
  }

  /**
   * Paperclip 原子任务认领（Atomic Checkout）：
   * - 校验前置依赖已满足、状态在 expectedStatuses 内、且未被其他活跃 runId 锁定
   * - 若已被并发认领，返回 409 Conflict，彻底杜绝多 Agent 重复干同一单
   */
  checkout(
    id: string,
    opts: {
      botId: string;
      runId: string;
      expectedStatuses?: IssueStatus[];
      leaseTtlMs?: number;
    },
  ):
    | { ok: true; issue: IssueItem }
    | { ok: false; status: 404 | 409 | 412; error: string; holderRunId?: string; holderBotId?: string } {
    const it = this.get(id);
    if (!it) return { ok: false, status: 404, error: `找不到任务 ${id}` };
    const expected = opts.expectedStatuses ?? ["todo", "backlog", "in_review", "blocked", "in_progress"];
    if (!expected.includes(it.status)) {
      return { ok: false, status: 409, error: `任务 ${id} 当前状态为 ${it.status}，不在可认领集合内` };
    }
    const gate = this.canStart(id);
    if (!gate.ok) {
      return {
        ok: false,
        status: 412,
        error: `任务 ${id} 被前置任务阻塞：${gate.blockers.map((b) => b.id).join("、")}`,
      };
    }
    const now = Date.now();
    const ttl = Math.max(30_000, opts.leaseTtlMs ?? 60 * 60_000);
    const lockAlive = Boolean(it.lockedByRunId && it.lockedAt && now - it.lockedAt < ttl);
    if (lockAlive && it.lockedByRunId !== opts.runId) {
      return {
        ok: false,
        status: 409,
        error: `409 Conflict：任务 ${id} 正由运行 ${it.lockedByRunId} 独占执行中，禁止重复认领`,
        holderRunId: it.lockedByRunId,
        holderBotId: it.lockedByBotId,
      };
    }
    it.lockedByRunId = opts.runId;
    it.lockedByBotId = opts.botId;
    it.lockedAt = now;
    it.assigneeBotId = opts.botId;
    it.status = "in_progress";
    it.updatedAt = now;
    this.persist();
    this.emit({ kind: "changed", issue: it });
    return { ok: true, issue: it };
  }

  releaseCheckout(id: string, runId?: string): boolean {
    const it = this.get(id);
    if (!it || !it.lockedByRunId) return false;
    if (runId && it.lockedByRunId !== runId) return false;
    it.lockedByRunId = undefined;
    it.lockedByBotId = undefined;
    it.lockedAt = undefined;
    it.updatedAt = Date.now();
    this.persist();
    return true;
  }

  remove(id: string): boolean {
    const idx = this.issues.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    const [removed] = this.issues.splice(idx, 1);
    // 清理其它任务对此单的依赖引用
    for (const it of this.issues) {
      if (it.blockedBy.includes(id)) {
        it.blockedBy = it.blockedBy.filter((b) => b !== id);
      }
    }
    this.persist();
    this.emit({ kind: "changed", issue: removed! });
    return true;
  }
}

/**
 * 判断一条处于 in_progress 但当前无活跃子进程的任务单是否为「主控统筹父单」（而非异常崩溃的僵尸进程）：
 * - 显式有未完成的子单（child.parentId === issue.id），或
 * - 该单负责人是主控（或创建了其它子单），且看板上仍有未完成的下游协作子任务。
 */
export function isUmbrellaCoordinatorIssue(
  issue: Pick<IssueItem, "id" | "status" | "assigneeBotId" | "originSessionId">,
  allIssues: ReadonlyArray<Pick<IssueItem, "id" | "status" | "parentId" | "assigneeBotId" | "createdByBotId" | "originSessionId">>,
  masterBotIds?: ReadonlySet<string>,
): boolean {
  if (issue.status !== "in_progress") return false;
  const hasExplicitActiveChild = allIssues.some(
    (c) => c.id !== issue.id && c.parentId === issue.id && c.status !== "done",
  );
  if (hasExplicitActiveChild) return true;
  if (!issue.assigneeBotId) return false;
  const isCreatorOfActiveSub = allIssues.some(
    (c) =>
      c.id !== issue.id &&
      c.createdByBotId === issue.assigneeBotId &&
      c.assigneeBotId !== issue.assigneeBotId &&
      c.status !== "done",
  );
  if (isCreatorOfActiveSub) return true;
  if (masterBotIds?.has(issue.assigneeBotId)) {
    return allIssues.some(
      (c) => c.id !== issue.id && c.assigneeBotId !== issue.assigneeBotId && c.status !== "done",
    );
  }
  return false;
}
