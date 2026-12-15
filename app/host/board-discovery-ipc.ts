/**
 * G17：任务看板（IssueBoard）+ 自动派工 / 依赖唤醒 + Git Worktree + Live Steering + 零配置本机探测 IPC
 */
import { ipcMain } from "electron";
import { join } from "node:path";
import type { BotRuntime } from "../../core/bot-runtime";
import { DelegationIsolationHub, isProgressQueryText, type DelegationSnapshot } from "../../core/delegation-isolation";
import { isUmbrellaCoordinatorIssue, type IssueBoard, type IssueItem, type IssuePriority, type IssueStatus } from "../../core/issue-board";
import type { DurableRunJournal } from "../../core/run-journal";
import type { SelfEvolveLoop } from "../../core/self-evolve-loop";
import { createWorktree, isGitRepo, listWorktrees, removeWorktree, worktreeDiffSummary, mergeWorktreeBranch } from "../../core/git-worktree";
import { scanLocalRuntimes, type LocalModelCandidate } from "../../core/auto-discover";
import type { ProviderCenter } from "../../core/provider-center";
import type { Store } from "../../core/store";

const MAX_AUTO_REVIEW_ROUNDS = 2;

export interface IssueLiveRunSnapshot {
  issueId: string;
  botId: string;
  sessionId: string;
  startedAt: number;
  lastEventAt: number;
  phase?: "executing" | "reviewing";
  currentTool?: string;
  stepCount: number;
  preview?: string;
}

export interface BoardDiscoveryIpcDeps {
  home: string;
  board: IssueBoard;
  store: Store;
  providers: ProviderCenter;
  getRuntime: () => BotRuntime;
  getRunJournal?: () => DurableRunJournal | null;
  getSelfEvolve?: () => SelfEvolveLoop | null;
  /** 读取双时钟心跳超时配置（默认 180s 无输出僵死 / 45m 总硬顶） */
  getTimeoutConfig?: () => { idleTimeoutMs: number; maxTimeoutMs: number };
  /** 判断该 Bot 当前是否处于人工审批、浏览器接管、Coding CLI 活跃或下级委派等待（自动暂停无心跳计时） */
  isBotPaused?: (botId: string, sessionId: string) => boolean;
  setBotStatus?: (botId: string, state: "running" | "idle" | "error", task?: string, sessionId?: string) => void;
  /** 绑定看板后台执行的会话与发起主控委派关系，使权限审批 sessionId 准确落位且继承主控 Always 信任 */
  bindIssueExecutionContext?: (botId: string, sessionId: string | null, creatorBotId?: string) => void;
  /** 判断看板任务执行完后是否免人工 Review Gate 直接进 done 并自动解锁唤醒下游 */
  shouldAutoApproveIssue?: (issue: IssueItem) => boolean;
  /** 子任务全部收口或阻塞时的轻量级里程碑通知（绝不刷屏干扰主对话） */
  onIssueMilestone?: (ev: {
    kind: "all_children_done" | "review_needed";
    issue: IssueItem;
    botName: string;
    unlockedIds: string[];
  }) => void;
  onIssueBlocked?: (info: { issueId: string; title: string; botName: string; sessionId: string; error: string }) => void;
  /** 查询当前是否有任何在途看板任务或审阅（供系统防休眠锁感知） */
  onLiveRunCountChanged?: (activeCount: number) => void;
  /** 当看板自动创建了隔离 Git Worktree 时，同步继承源仓库目录信任，避免 Auto 模式在隔离目录意外弹窗 */
  inheritWorktreeTrust?: (botId: string, repoPath: string, worktreePath: string) => void;
  /** 查询某父会话下正在运行的子 Bot 委派快照（用于实时进度秒回与定向子 Bot 纠偏） */
  listDelegations?: (parentSessionId?: string) => DelegationSnapshot[];
  /** 查询某 Bot 编码终端实时状态（用于进度快照展示 CLI 实时进展） */
  getCodingSnapshot?: (botId: string) => { phase?: string; cwd?: string; lastActiveAt?: number; screenTail?: string; screen?: string } | null | undefined;
  /** 判定某会话是否正在运行中（补足 runtime 之外的 inflight 判定） */
  isSessionRunning?: (sessionId: string) => boolean;
  sendUi: (channel: string, payload: unknown) => void;
}

export { isProgressQueryText };

function formatElapsedShort(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  if (min < 60) return `${min}m ${rem}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

/** 从独立审阅官的自然语言/结构化结论中判定「通过」或「打回修改」（空输出或报错绝不误放行） */
export function parsePeerReviewVerdict(rawText: string): { decision: "approve" | "request_changes"; summary: string } {
  const clean = String(rawText || "").trim();
  if (!clean || /^\s*❌/.test(clean) || /CLI 返回为空|CLI 调用失败|未安装|连接中断/.test(clean)) {
    return {
      decision: "request_changes",
      summary: clean.slice(0, 600) || "审阅官输出为空或调用异常，拒绝盲目自动放行",
    };
  }
  const tail = clean.slice(-800);
  const explicitReject =
    /【审阅结论[:：]\s*(?:打回|不通过|需修改|拒绝)】|VERDICT\s*[:：]\s*REQUEST_CHANGES|DECISION\s*[:：]\s*REQUEST_CHANGES/i.test(clean) ||
    /(?:审阅不通过|验收不通过|打回修改|打回重修|阻塞项尚未解决)/.test(tail);
  const explicitApprove =
    /【审阅结论[:：]\s*(?:通过|批准|LGTM)】|VERDICT\s*[:：]\s*APPROVE|DECISION\s*[:：]\s*APPROVE/i.test(clean);

  const decision: "approve" | "request_changes" =
    explicitReject && !explicitApprove ? "request_changes" : explicitReject ? "request_changes" : "approve";
  return {
    decision,
    summary: clean.slice(0, 1200) || (decision === "approve" ? "独立审阅通过 ✅" : "独立审阅发现需整改问题"),
  };
}

/** 清洗看板卡片实时流式预览，彻底剔除原始 ```tool / JSON 协议片段与思考标签 */
function sanitizeLivePreview(rawText: string): string {
  const cleaned = String(rawText || "")
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, " ")
    .replace(/```(?:tool|json|tool_call)?[\s\S]*?(?:```|$)/gi, " ")
    .replace(/\{"(?:path|cmd|command|offset|limit|args|tool|query|content)"[^}]*\}?/gi, " ")
    .replace(/```+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || /^[\s{}[\]":,.-]+$/.test(cleaned)) return "";
  return cleaned.slice(-140);
}

export function registerBoardDiscoveryIpc(deps: BoardDiscoveryIpcDeps) {
  const { home, board, store, providers, getRuntime, getRunJournal, setBotStatus, sendUi } = deps;
  const liveRuns = new Map<string, IssueLiveRunSnapshot & { ctrl: AbortController; targetRepo?: string }>();
  const boardWatchdog = new DelegationIsolationHub();
  const worktreeBase = join(home, "worktrees");

  const serializeLiveRuns = (): IssueLiveRunSnapshot[] =>
    Array.from(liveRuns.values()).map(({ ctrl: _ctrl, targetRepo: _repo, ...rest }) => rest);

  const emitLiveRuns = () => {
    deps.onLiveRunCountChanged?.(liveRuns.size);
    sendUi("issues:live", serializeLiveRuns());
  };

  /**
   * 若任务单绑定了并发隔离 Git Worktree，在进入 done 解锁下游前自动将其合并回主分支：
   * - 无冲突合并 → 自动回收 worktree 并清空字段，确保下游依赖任务在主仓库拿到完整代码；
   * - 发生真实代码冲突 → 保留 worktree 分支、写明冲突详情并停在 in_review，绝不让下游在残缺代码上盲跑。
   */
  async function tryAutoMergeIssueWorktree(issueId: string): Promise<{ ok: boolean; error?: string }> {
    const cur = board.get(issueId);
    if (!cur?.worktreePath || !cur?.repoPath || !cur?.worktreeBranch) {
      return { ok: true };
    }
    const res = await mergeWorktreeBranch(cur.repoPath, cur.worktreePath, cur.worktreeBranch, {
      commitMessage: `feat(${cur.id}): ${cur.title}`,
      cleanup: true,
      autoStashMain: true,
    }).catch((e) => ({ ok: false as const, summary: undefined, error: e instanceof Error ? e.message : String(e) }));

    if (res.ok) {
      board.update(issueId, { worktreePath: "", worktreeBranch: "" });
      board.addComment(issueId, {
        authorId: "system",
        authorName: "并发合流引擎",
        kind: "comment",
        body: `🔀 ${res.summary || `已自动将隔离分支 ${cur.worktreeBranch} 无冲突合并回主仓库`}`,
      });
      return { ok: true };
    }
    const errMsg = res.error || "自动合并 Worktree 分支存在冲突";
    board.addComment(issueId, {
      authorId: "system",
      authorName: "并发合流引擎",
      kind: "blocker",
      body: `⚠️ 隔离分支 ${cur.worktreeBranch} 自动合入主仓库时检测到冲突（已安全保留分支在 ${cur.worktreePath}）：\n${errMsg}`,
    });
    return { ok: false, error: errMsg };
  }

  const checkAllSiblingsDone = (issue: IssueItem, botName: string, unlockedIds: string[]) => {
    if (!issue.originSessionId) return;
    const siblings = board.list().filter((x) => x.originSessionId === issue.originSessionId);
    if (siblings.length > 0 && siblings.every((x) => x.status === "done")) {
      deps.onIssueMilestone?.({
        kind: "all_children_done",
        issue: board.get(issue.id) ?? issue,
        botName,
        unlockedIds,
      });
    }
  };

  /**
   * 跨部门自动独立审阅引擎（Review Gate）：
   * 当任务单配置了 reviewerBotId 且执行岗完工后，自动拉起独立审阅官核验产物与代码：
   * - 审阅通过 → 自动推进至 done 并唤醒下游依赖（若同时勾了人工 requireReview 则保留 in_review 供用户终审）；
   * - 审阅打回 → 若未达 MAX_AUTO_REVIEW_ROUNDS 上限，自动附批注打回给执行岗重修；达上限则挂起请人工/主控裁决，绝不死循环烧 Token。
   */
  async function dispatchIssueReview(issueId: string): Promise<{ ok: boolean; error?: string }> {
    const it = board.get(issueId);
    if (!it || !it.reviewerBotId) return { ok: false, error: "该任务未指定独立审阅官" };
    if (liveRuns.has(issueId)) return { ok: true };
    const reviewer = store.getBot(it.reviewerBotId);
    if (!reviewer) return { ok: false, error: `找不到审阅官 ${it.reviewerBotId}` };

    const roundNum = (it.reviewRound ?? 0) + 1;
    if (roundNum > MAX_AUTO_REVIEW_ROUNDS) return { ok: false, error: "已达自动审阅往返上限" };

    const baseSid = it.sessionId || `issue-${it.id.toLowerCase()}`;
    const revSid = `${baseSid}-review-r${roundNum}`;
    store.ensureSession(revSid, reviewer.id, `[审阅 ${it.id} #${roundNum}] ${it.title}`);
    board.update(issueId, { status: "in_review", reviewRound: roundNum });

    const timeoutCfg = deps.getTimeoutConfig?.() ?? { idleTimeoutMs: 180_000, maxTimeoutMs: 60 * 60_000 };
    const iso = boardWatchdog.register({
      runId: `rev-${issueId}-r${roundNum}-${Date.now()}`,
      parentSessionId: it.originSessionId,
      fromBotId: it.assigneeBotId || "board",
      toBotId: reviewer.id,
      toBotName: reviewer.name,
      preview: `审阅 [${it.id}] ${it.title}`,
      idleTimeoutMs: timeoutCfg.idleTimeoutMs,
      maxTimeoutMs: timeoutCfg.maxTimeoutMs,
      extendOnActiveProgress: true,
      isPaused: () => Boolean(deps.isBotPaused?.(reviewer.id, revSid)),
    });

    const now = Date.now();
    const liveEntry: IssueLiveRunSnapshot & { ctrl: AbortController; targetRepo?: string } = {
      issueId,
      botId: reviewer.id,
      sessionId: revSid,
      startedAt: now,
      lastEventAt: now,
      phase: "reviewing",
      stepCount: 0,
      preview: `独立审阅官 @${reviewer.name} 正在进行第 ${roundNum} 轮验收审查…`,
      ctrl: iso.controller,
    };
    liveRuns.set(issueId, liveEntry);
    deps.bindIssueExecutionContext?.(reviewer.id, revSid, it.createdByBotId);
    setBotStatus?.(reviewer.id, "running", `[独立审阅 ${it.id}] ${it.title}`, revSid);
    emitLiveRuns();

    const targetDir = it.worktreePath || it.repoPath || "";
    const recentLogs = it.comments
      .slice(-6)
      .map((c) => `- [${c.authorName}/${c.kind}] ${c.body}`)
      .join("\n");
    const reviewPrompt = [
      `【独立质量/合规审阅派工 · ${it.id}（第 ${roundNum}/${MAX_AUTO_REVIEW_ROUNDS} 轮）】${it.title}`,
      it.description ? `原始需求与验收标准：\n${it.description}` : "",
      targetDir ? `待审阅代码/工件目录：${targetDir}` : "",
      recentLogs ? `执行岗交付记录与历史批注：\n${recentLogs}` : "",
      `请你以独立审阅官身份客观核查真实文件改动、边界条件、安全合规或只读巡检结果（请勿越俎代庖直接改写业务源码）。`,
      `核查完毕后，必须在回复末尾明确给出以下二选一结论标记：`,
      `- 若全部达标，末尾写：【审阅结论：通过】并简述核验依据；`,
      `- 若存在未完成项、Bug 或违规，末尾写：【审阅结论：打回】并列出具体可执行的修改清单。`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const rt = getRuntime();
    let lastLiveEmit = 0;
    const effectiveReviewer = targetDir
      ? { ...reviewer, agentCwd: targetDir, agentDirs: [...new Set([targetDir, ...(reviewer.agentDirs ?? [])])] }
      : reviewer;

    void (async () => {
      try {
        const res = await rt.handleStream(
          {
            bot: effectiveReviewer,
            from: "user",
            text: reviewPrompt,
            sessionId: revSid,
            history: [],
          },
          {
            signal: iso.signal,
            onBlock: (b) => {
              iso.touch();
              const tNow = Date.now();
              liveEntry.lastEventAt = tNow;
              if (b.type === "tool_call") {
                liveEntry.currentTool = (b as any).tool;
                if ((b as any).status !== "running") liveEntry.stepCount += 1;
              } else if (b.type === "text" && (b as any).text) {
                const candidate = sanitizeLivePreview(`${liveEntry.preview ?? ""} ${String((b as any).text)}`);
                if (candidate) liveEntry.preview = candidate;
              }
              sendUi("chat:stream", { ...b, sessionId: revSid, botId: reviewer.id });
              if (tNow - lastLiveEmit >= 450 || b.type === "tool_call") {
                lastLiveEmit = tNow;
                emitLiveRuns();
              }
            },
          },
        );

        if (iso.controller.signal.aborted) return;
        if (iso.signal.aborted) {
          const why = iso.abortReason() === "max_timeout" ? "审阅超时达硬上限" : "审阅连续无心跳僵死";
          board.addComment(issueId, {
            authorId: "system",
            authorName: "审阅守护器",
            kind: "review",
            body: `⚠️ 独立审阅官 @${reviewer.name} 中止（${why}），任务保留在待审阅队列供人工/重试拍板。`,
          });
          return;
        }

        // 若审阅官在对话中已主动调用 issue.review 工具完成了状态流转，不重复判分
        if (res.toolCalls.some((c) => c.tool === "issue.review")) {
          return;
        }

        const verdict = parsePeerReviewVerdict(res.text);
        const latest = board.get(issueId);
        if (!latest) return;

        if (verdict.decision === "approve") {
          const autoPass = deps.shouldAutoApproveIssue ? deps.shouldAutoApproveIssue(latest) : !latest.requireReview;
          if (!autoPass) {
            board.addComment(issueId, {
              authorId: reviewer.id,
              authorName: reviewer.name,
              kind: "review",
              body: `✅ AI 独立审阅通过（第 ${roundNum} 轮，等待用户最终拍板）：\n${verdict.summary}`,
            });
            deps.onIssueMilestone?.({
              kind: "review_needed",
              issue: board.get(issueId) ?? latest,
              botName: reviewer.name,
              unlockedIds: [],
            });
          } else {
            const merged = await tryAutoMergeIssueWorktree(issueId);
            if (!merged.ok) {
              deps.onIssueMilestone?.({
                kind: "review_needed",
                issue: board.get(issueId) ?? latest,
                botName: reviewer.name,
                unlockedIds: [],
              });
              return;
            }
            const approved = board.review(issueId, {
              decision: "approve",
              authorId: reviewer.id,
              authorName: reviewer.name,
              note: `（第 ${roundNum} 轮独立审阅）${verdict.summary}`,
            });
            const unlockedIds = approved.ok ? approved.unlocked.map((u) => u.id) : [];
            checkAllSiblingsDone(board.get(issueId) ?? latest, reviewer.name, unlockedIds);
          }
        } else {
          if (roundNum < MAX_AUTO_REVIEW_ROUNDS && latest.assigneeBotId) {
            const rejected = board.review(issueId, {
              decision: "request_changes",
              authorId: reviewer.id,
              authorName: reviewer.name,
              note: `（第 ${roundNum} 轮独立审阅打回）${verdict.summary}`,
            });
            if (rejected.ok) {
              // 等 finally 释放当前 liveRuns 槽位后立即自动拉起执行岗返工
              setTimeout(() => {
                void dispatchIssue(
                  issueId,
                  `独立审阅官 @${reviewer.name}（第 ${roundNum} 轮审阅）批注打回，请严格对照以下审查意见逐项修复并重新验证：\n\n${verdict.summary}`,
                );
              }, 30);
            }
          } else {
            board.addComment(issueId, {
              authorId: reviewer.id,
              authorName: reviewer.name,
              kind: "review",
              body: `⚠️ 第 ${roundNum} 轮独立审阅仍未通过（已达自动打回上限 ${MAX_AUTO_REVIEW_ROUNDS} 轮，转交人工/总控裁决）：\n${verdict.summary}`,
            });
            deps.onIssueMilestone?.({
              kind: "review_needed",
              issue: board.get(issueId) ?? latest,
              botName: reviewer.name,
              unlockedIds: [],
            });
          }
        }
      } catch (e) {
        if (!iso.controller.signal.aborted) {
          const errMsg = e instanceof Error ? e.message : String(e);
          board.addComment(issueId, {
            authorId: "system",
            authorName: "审阅执行器",
            kind: "blocker",
            body: `独立审阅异常：${errMsg}`,
          });
        }
      } finally {
        iso.cleanup();
        liveRuns.delete(issueId);
        deps.bindIssueExecutionContext?.(reviewer.id, null, it.createdByBotId);
        setBotStatus?.(reviewer.id, "idle");
        emitLiveRuns();
        sendUi("chat:stream", { type: "stream_end", sessionId: revSid, botId: reviewer.id });
        sendUi("issues:changed", { id: issueId });
      }
    })();

    return { ok: true };
  }

  /** 自动派工：为任务单创建/复用会话并拉起指派的 Bot 异步执行（含双时钟心跳防僵死、同仓并发自动 Worktree 隔离、完工自动转独立审阅） */
  async function dispatchIssue(issueId: string, extraInstruction?: string): Promise<{ ok: boolean; sessionId?: string; error?: string }> {
    let it = board.get(issueId);
    if (!it) return { ok: false, error: `找不到任务 ${issueId}` };
    if (!it.assigneeBotId) return { ok: false, error: `任务 ${issueId} 尚未指派负责的智能体` };
    const gate = board.canStart(issueId);
    if (!gate.ok) {
      return { ok: false, error: `前置任务未完成：${gate.blockers.map((b) => b.id).join("、")}` };
    }
    const bot = store.getBot(it.assigneeBotId);
    if (!bot) return { ok: false, error: `找不到智能体 ${it.assigneeBotId}` };
    if (liveRuns.has(issueId)) {
      return { ok: true, sessionId: it.sessionId };
    }

    // Paperclip 原子任务认领（409 Conflict 防多 Agent 并发双写同一单）
    const checkoutRunId = `iss-${issueId}-${Date.now()}`;
    const checkoutRes = board.checkout(issueId, { botId: bot.id, runId: checkoutRunId });
    if (!checkoutRes.ok) {
      return { ok: false, error: checkoutRes.error };
    }
    it = checkoutRes.issue;

    // 同仓并发防踩踏：若开启了 autoWorktree，或检测到另一条正在执行的任务正操作同一 Git 仓库，自动分配隔离 Worktree 分支
    const candidateRepo = (it.repoPath || bot.agentCwd || "").trim();
    if (!it.worktreePath && candidateRepo) {
      const concurrentOnSameRepo = Array.from(liveRuns.values()).some(
        (lr) => lr.issueId !== issueId && lr.phase !== "reviewing" && lr.targetRepo === candidateRepo,
      );
      if ((it.autoWorktree || concurrentOnSameRepo) && (await isGitRepo(candidateRepo).catch(() => false))) {
        const wtRes = await createWorktree(candidateRepo, it.id, worktreeBase).catch(() => null);
        if (wtRes?.ok) {
          deps.inheritWorktreeTrust?.(bot.id, candidateRepo, wtRes.worktreePath);
          if (it.reviewerBotId) {
            deps.inheritWorktreeTrust?.(it.reviewerBotId, candidateRepo, wtRes.worktreePath);
          }
          board.update(it.id, {
            repoPath: candidateRepo,
            worktreePath: wtRes.worktreePath,
            worktreeBranch: wtRes.branch,
          });
          board.addComment(it.id, {
            authorId: "system",
            authorName: "并发隔离引擎",
            kind: "comment",
            body: `${concurrentOnSameRepo ? "检测到队友正并发修改同一仓库，" : ""}已自动创建隔离 Git Worktree：${wtRes.worktreePath}（分支 ${wtRes.branch}）`,
          });
          it = board.get(issueId) ?? it;
        }
      }
    }

    const sid = it.sessionId || `issue-${it.id.toLowerCase()}`;
    store.ensureSession(sid, bot.id, `[${it.id}] ${it.title}`);
    if (it.status !== "in_progress" || it.sessionId !== sid) {
      board.update(issueId, { status: "in_progress", sessionId: sid });
    }

    const timeoutCfg = deps.getTimeoutConfig?.() ?? { idleTimeoutMs: 180_000, maxTimeoutMs: 60 * 60_000 };
    const iso = boardWatchdog.register({
      runId: checkoutRunId,
      parentSessionId: it.originSessionId,
      fromBotId: it.createdByBotId || "board",
      toBotId: bot.id,
      toBotName: bot.name,
      preview: `[${it.id}] ${it.title}`,
      idleTimeoutMs: timeoutCfg.idleTimeoutMs,
      maxTimeoutMs: timeoutCfg.maxTimeoutMs,
      extendOnActiveProgress: true,
      isPaused: () => Boolean(deps.isBotPaused?.(bot.id, sid)),
    });

    const now = Date.now();
    const liveEntry: IssueLiveRunSnapshot & { ctrl: AbortController; targetRepo?: string } = {
      issueId,
      botId: bot.id,
      sessionId: sid,
      startedAt: now,
      lastEventAt: now,
      phase: "executing",
      stepCount: 0,
      ctrl: iso.controller,
      targetRepo: it.worktreePath || candidateRepo || undefined,
    };
    liveRuns.set(issueId, liveEntry);
    deps.bindIssueExecutionContext?.(bot.id, sid, it.createdByBotId);
    setBotStatus?.(bot.id, "running", `[${it.id}] ${it.title}`, sid);
    emitLiveRuns();

    const workDirHint = it.worktreePath
      ? `\n\n【独立 Git Worktree 隔离目录】请在 ${it.worktreePath}（分支 ${it.worktreeBranch || "harness"}）内执行所有文件读写与命令，勿改动源仓库工作区。`
      : it.repoPath
      ? `\n\n【关联仓库路径】${it.repoPath}`
      : "";
    const recentComments = it.comments.slice(-6).map((c) => `- [${c.authorName}/${c.kind}] ${c.body}`).join("\n");
    const prompt = [
      `【看板任务派工 · ${it.id}】${it.title}`,
      it.description ? `任务说明：\n${it.description}` : "",
      recentComments ? `近期评论与批注：\n${recentComments}` : "",
      extraInstruction ? `本轮特别要求：\n${extraInstruction}` : "",
      workDirHint,
      `\n完成后请清晰汇报：1) 做了哪些改动/结果；2) 验证情况；3) 如需人工审阅或存在阻塞请明确说明。`,
    ].filter(Boolean).join("\n\n");

    const journal = getRunJournal?.() ?? null;
    const jRun = journal?.startRun({ kind: "issue", botId: bot.id, sessionId: sid, issueId: it.id, prompt }) ?? null;
    const rt = getRuntime();
    let lastLiveEmit = 0;
    const effectiveWorkDir = (it.worktreePath || it.repoPath || bot.agentCwd || "").trim();
    const effectiveBot = effectiveWorkDir
      ? {
          ...bot,
          agentCwd: effectiveWorkDir,
          agentDirs: [...new Set([effectiveWorkDir, ...(bot.agentDirs ?? [])])],
        }
      : bot;

    void (async () => {
      let pendingAutoReview = false;
      try {
        const res = await rt.handleStream(
          {
            bot: effectiveBot,
            from: "user",
            text: prompt,
            sessionId: sid,
            history: store.listMessages(sid).filter((m) => m.kind !== "event").slice(-24),
          },
          {
            signal: iso.signal,
            onBlock: (b) => {
              iso.touch();
              const tNow = Date.now();
              liveEntry.lastEventAt = tNow;
              if (b.type === "tool_call") {
                liveEntry.currentTool = (b as any).tool;
                if ((b as any).status !== "running") {
                  liveEntry.stepCount += 1;
                  if (jRun) journal?.recordStep(jRun.runId, { phase: "tool", tool: (b as any).tool });
                }
              } else if (b.type === "text" && (b as any).text) {
                const candidate = sanitizeLivePreview(`${liveEntry.preview ?? ""} ${String((b as any).text)}`);
                if (candidate) liveEntry.preview = candidate;
              }
              sendUi("chat:stream", { ...b, sessionId: sid, botId: bot.id });
              if (tNow - lastLiveEmit >= 450 || b.type === "tool_call") {
                lastLiveEmit = tNow;
                emitLiveRuns();
              }
            },
          },
        );
        if (iso.controller.signal.aborted) {
          if (jRun) journal?.finishRun(jRun.runId, "cancelled");
          return;
        }
        if (iso.signal.aborted) {
          const why =
            iso.abortReason() === "max_timeout"
              ? `已达 ${Math.round(timeoutCfg.maxTimeoutMs / 60_000)} 分钟运行硬上限`
              : `连续 ${Math.round(timeoutCfg.idleTimeoutMs / 1000)} 秒无心跳输出（疑似僵死）`;
          const partial = (res.text || "").trim().slice(0, 900);
          const errMsg = `${why}${partial ? `\n已保留中止前进度摘要：\n${partial}` : "（已落盘的文件修改均完整保留，可直接点断点续跑）"}`;
          if (jRun) journal?.finishRun(jRun.runId, "failed", why);
          board.addComment(issueId, {
            authorId: "system",
            authorName: "心跳守护器",
            kind: "blocker",
            body: `⏱ 任务执行超时保护触发：${errMsg}`,
          });
          board.update(issueId, { status: "blocked" });
          deps.onIssueBlocked?.({ issueId, title: it.title, botName: bot.name, sessionId: sid, error: why });
          return;
        }
        const summary = (res.text || "").trim().slice(0, 1200) || "已完成本轮执行";
        board.addComment(issueId, {
          authorId: bot.id,
          authorName: bot.name,
          kind: "run_log",
          body: summary,
        });
        const latest = board.get(issueId);
        if (latest && (latest.status === "in_progress" || latest.status === "in_review")) {
          const needsPeerReview =
            Boolean(latest.reviewerBotId) &&
            latest.reviewerBotId !== bot.id &&
            (latest.reviewRound ?? 0) < MAX_AUTO_REVIEW_ROUNDS;
          if (needsPeerReview) {
            board.update(issueId, { status: "in_review" });
            pendingAutoReview = true;
          } else {
            const autoPass = deps.shouldAutoApproveIssue ? deps.shouldAutoApproveIssue(latest) : false;
            if (autoPass) {
              const merged = await tryAutoMergeIssueWorktree(issueId);
              if (merged.ok) {
                const r = board.update(issueId, { status: "done" });
                const unlockedIds = r.ok ? r.unlocked.map((u) => u.id) : [];
                checkAllSiblingsDone(board.get(issueId) ?? latest, bot.name, unlockedIds);
              } else {
                board.update(issueId, { status: "in_review" });
                deps.onIssueMilestone?.({
                  kind: "review_needed",
                  issue: board.get(issueId) ?? latest,
                  botName: bot.name,
                  unlockedIds: [],
                });
              }
            } else if (latest.status === "in_progress") {
              board.update(issueId, { status: "in_review" });
              deps.onIssueMilestone?.({
                kind: "review_needed",
                issue: board.get(issueId) ?? latest,
                botName: bot.name,
                unlockedIds: [],
              });
            }
          }
        }
        if (jRun) journal?.finishRun(jRun.runId, "completed");
        sendUi("messages:new", { sessionId: sid, from: bot.id, to: "user" });
      } catch (e) {
        if (iso.controller.signal.aborted) {
          if (jRun) journal?.finishRun(jRun.runId, "cancelled");
        } else {
          const errMsg = e instanceof Error ? e.message : String(e);
          if (jRun) journal?.finishRun(jRun.runId, "failed", errMsg);
          board.addComment(issueId, {
            authorId: "system",
            authorName: "执行器",
            kind: "blocker",
            body: `执行异常：${errMsg}`,
          });
          board.update(issueId, { status: "blocked" });
          deps.onIssueBlocked?.({ issueId, title: it.title, botName: bot.name, sessionId: sid, error: errMsg });
        }
      } finally {
        iso.cleanup();
        board.releaseCheckout(issueId, checkoutRunId);
        liveRuns.delete(issueId);
        deps.bindIssueExecutionContext?.(bot.id, null, it.createdByBotId);
        setBotStatus?.(bot.id, "idle");
        emitLiveRuns();
        sendUi("chat:stream", { type: "stream_end", sessionId: sid, botId: bot.id });
        sendUi("issues:changed", { id: issueId });
        if (pendingAutoReview) {
          setTimeout(() => {
            void dispatchIssueReview(issueId);
          }, 30);
        }
      }
    })();

    return { ok: true, sessionId: sid };
  }

  // 订阅看板变更：推送前端刷新；收到依赖唤醒且已指派成员时自动派工
  board.subscribe((ev) => {
    sendUi("issues:changed", { kind: ev.kind, id: ev.issue.id, unlockedBy: ev.unlockedBy });
    if (ev.kind === "wakeup" && ev.issue.status === "in_progress" && ev.issue.assigneeBotId) {
      void dispatchIssue(ev.issue.id, `前置任务 ${ev.unlockedBy ?? ""} 已完成，现在自动唤醒你接力执行。`);
    }
  });

  // ---- Issues IPC ----
  ipcMain.handle("issues:list", (_e, filter?: { status?: IssueStatus; assigneeBotId?: string; parentId?: string }) => board.list(filter));
  ipcMain.handle("issues:get", (_e, id: string) => board.get(String(id || "")));
  ipcMain.handle("issues:create", (_e, input: {
    title: string;
    description?: string;
    status?: IssueStatus;
    priority?: IssuePriority;
    assigneeBotId?: string;
    reviewerBotId?: string;
    parentId?: string;
    blockedBy?: string[];
    repoPath?: string;
    autoWorktree?: boolean;
    requireReview?: boolean;
    labels?: string[];
    autoStart?: boolean;
  }) => {
    const created = board.create(input);
    if (input.autoStart && created.assigneeBotId && created.status !== "blocked") {
      void dispatchIssue(created.id);
    }
    return created;
  });
  ipcMain.handle("issues:update", (_e, id: string, patch: any) => {
    const r = board.update(String(id || ""), patch ?? {});
    if (r.ok && patch?.status === "in_progress" && r.issue.assigneeBotId && patch?.autoDispatch !== false) {
      void dispatchIssue(r.issue.id);
    }
    return r;
  });
  ipcMain.handle("issues:comment", (_e, id: string, body: string, kind?: "comment" | "review" | "steer" | "blocker") =>
    board.addComment(String(id || ""), { authorId: "user", authorName: "你", kind: kind ?? "comment", body: String(body || "") }));
  ipcMain.handle("issues:handoff", (_e, id: string, toBotId: string, note: string) => {
    const bot = store.getBot(String(toBotId || ""));
    if (!bot) return { ok: false, error: "找不到目标智能体" };
    const r = board.handoff(String(id || ""), {
      fromId: "user",
      fromName: "你",
      toBotId: bot.id,
      toBotName: bot.name,
      note: String(note || ""),
      nextStatus: "in_progress",
    });
    if (r.ok) void dispatchIssue(r.issue.id, `交接说明：${note}`);
    return r;
  });
  ipcMain.handle("issues:review", async (_e, id: string, decision: "approve" | "request_changes", note?: string) => {
    const issueId = String(id || "");
    if (decision === "approve") {
      await tryAutoMergeIssueWorktree(issueId);
    }
    const r = board.review(issueId, { decision, note });
    if (r.ok && decision === "request_changes" && r.issue.assigneeBotId) {
      void dispatchIssue(r.issue.id, `人工审阅批注打回，请按以下意见修改：\n${note || "请完善实现"}`);
    }
    return r;
  });
  ipcMain.handle("issues:remove", (_e, id: string) => board.remove(String(id || "")));
  ipcMain.handle("issues:run", (_e, id: string, extra?: string) => dispatchIssue(String(id || ""), extra));
  ipcMain.handle("issues:liveRuns", () => serializeLiveRuns());
  ipcMain.handle("issues:stop", (_e, id: string) => {
    const issueId = String(id || "");
    const live = liveRuns.get(issueId);
    if (live) {
      live.ctrl.abort();
      liveRuns.delete(issueId);
      setBotStatus?.(live.botId, "idle");
      emitLiveRuns();
      sendUi("chat:stream", { type: "stream_end", sessionId: live.sessionId, botId: live.botId });
    }
    const it = board.get(issueId);
    if (it && it.status === "in_progress") {
      board.addComment(issueId, {
        authorId: "user",
        authorName: "你",
        kind: "comment",
        body: live ? "已手动停止当前执行，退回待办队列。" : "清理中断状态，退回待办队列。",
      });
      board.update(issueId, { status: "todo" });
    }
    return { ok: true, wasLive: !!live };
  });
  ipcMain.handle("issues:resume", (_e, id: string) =>
    dispatchIssue(
      String(id || ""),
      "上一轮执行因应用重启或中断未能收尾。请先检查当前工作区已落盘的文件和本会话历史上下文，不要重复已完成的工作，直接从断点继续完成并提交审阅。",
    ));
  ipcMain.handle("issues:resumeInterrupted", async () => {
    const all = board.list();
    const masterIds = new Set(store.listBots().filter((b) => b.isMaster).map((b) => b.id));
    const execTargets = all.filter(
      (it) =>
        it.status === "in_progress" &&
        Boolean(it.assigneeBotId) &&
        !liveRuns.has(it.id) &&
        !isUmbrellaCoordinatorIssue(it, all, masterIds),
    );
    const reviewTargets = all.filter(
      (it) =>
        it.status === "in_review" &&
        Boolean(it.reviewerBotId) &&
        !it.requireReview &&
        (it.reviewRound ?? 0) < MAX_AUTO_REVIEW_ROUNDS &&
        !liveRuns.has(it.id),
    );
    const resumedIds: string[] = [];
    for (const it of execTargets) {
      const r = await dispatchIssue(
        it.id,
        "上一轮执行因应用重启或中断未能收尾。请先检查当前工作区已落盘的文件和本会话历史上下文，不要重复已完成的工作，直接从断点继续推进并收尾交付。",
      );
      if (r.ok) resumedIds.push(it.id);
    }
    for (const it of reviewTargets) {
      const r = await dispatchIssueReview(it.id);
      if (r.ok) resumedIds.push(it.id);
    }
    return { ok: true, count: resumedIds.length, resumedIds };
  });

  // ---- Git Worktree IPC ----
  ipcMain.handle("issues:provisionWorktree", async (_e, id: string, repoPath?: string) => {
    const it = board.get(String(id || ""));
    if (!it) return { ok: false, error: "找不到任务" };
    const repo = (repoPath || it.repoPath || "").trim();
    if (!repo) return { ok: false, error: "请先指定 Git 仓库路径" };
    const res = await createWorktree(repo, it.id, worktreeBase);
    if (!res.ok) return res;
    board.update(it.id, { repoPath: repo, worktreePath: res.worktreePath, worktreeBranch: res.branch });
    board.addComment(it.id, {
      authorId: "system",
      authorName: "Worktree",
      kind: "comment",
      body: `已创建隔离工作树：${res.worktreePath}（分支 ${res.branch}）`,
    });
    return res;
  });
  ipcMain.handle("issues:worktreeDiff", async (_e, id: string) => {
    const it = board.get(String(id || ""));
    if (!it?.worktreePath) return { files: 0, summary: "未挂载独立 worktree" };
    return worktreeDiffSummary(it.worktreePath);
  });
  ipcMain.handle("issues:mergeWorktree", async (_e, id: string, opts?: { dryRun?: boolean; cleanup?: boolean }) => {
    const it = board.get(String(id || ""));
    if (!it?.repoPath || !it?.worktreePath || !it?.worktreeBranch) {
      return { ok: false, error: "该任务未关联 Git Worktree 分支" };
    }
    const res = await mergeWorktreeBranch(it.repoPath, it.worktreePath, it.worktreeBranch, {
      commitMessage: `feat(${it.id}): ${it.title}`,
      dryRun: opts?.dryRun,
      cleanup: opts?.cleanup,
    });
    if (res.ok && !opts?.dryRun) {
      board.addComment(it.id, {
        authorId: "user",
        authorName: "你",
        kind: "comment",
        body: res.summary || `已将 ${it.worktreeBranch} 合并回主分支`,
      });
      if (opts?.cleanup) {
        board.update(it.id, { worktreePath: "", worktreeBranch: "" });
      }
      sendUi("issues:changed", { id: it.id });
    }
    return res;
  });
  ipcMain.handle("issues:removeWorktree", async (_e, id: string, deleteBranch?: boolean) => {
    const it = board.get(String(id || ""));
    if (!it?.repoPath || !it?.worktreePath) return { ok: false, error: "该任务未关联 worktree" };
    const r = await removeWorktree(it.repoPath, it.worktreePath, { deleteBranch: !!deleteBranch, branch: it.worktreeBranch });
    if (r.ok) {
      board.update(it.id, { worktreePath: "", worktreeBranch: "" });
    }
    return r;
  });
  ipcMain.handle("worktree:list", (_e, repoPath: string) => listWorktrees(String(repoPath || "")));
  ipcMain.handle("worktree:isGit", (_e, dir: string) => isGitRepo(String(dir || "")));

  // ---- Live Steering IPC（诚实状态反馈 + 进度秒查 + 委派子 Bot 直达纠偏） ----
  ipcMain.handle(
    "chat:steer",
    (
      _e,
      sessionId: string,
      text: string,
      opts?: { target?: "auto" | "master" | "children" | string },
    ) => {
      const sid = String(sessionId || "").trim();
      const clean = String(text || "").trim();
      if (!sid || !clean) {
        return { ok: false, queued: 0, error: "纠偏内容不能为空" };
      }

      const rt = getRuntime();
      const masterAct = rt.getSessionActivity(sid);
      const activeChildren = (deps.listDelegations?.(sid) ?? []).filter((d) => !!d.runId);
      const isMasterRunning = masterAct.active || Boolean(deps.isSessionRunning?.(sid));

      if (!isMasterRunning && activeChildren.length === 0) {
        return {
          ok: false,
          queued: 0,
          error: "当前会话已结束或未在运行，请直接发送消息",
        };
      }

      const now = Date.now();
      const target = String(opts?.target || "auto").trim() || "auto";

      // 1) 纯进度查询（例如「进度」「怎么样了」「有没有工作」）：立刻返回实时进度快照，不再假装注入后死等
      if (isProgressQueryText(clean)) {
        const lines: string[] = [];
        lines.push("\n> 📊 **实时进度快照**");
        if (activeChildren.length > 0) {
          lines.push(`> 主控当前正在等待 ${activeChildren.length} 个协作子任务返回：`);
          for (const d of activeChildren) {
            const elapsed = formatElapsedShort(now - d.startedAt);
            const idleAgo = formatElapsedShort(now - d.lastActivityAt);
            const childAct = d.childSessionId ? rt.getSessionActivity(d.childSessionId) : null;
            const coding = deps.getCodingSnapshot?.(d.toBotId);
            const toolLabel = d.currentTool || childAct?.currentTool?.tool || (coding && (coding.phase === "busy" || coding.phase === "starting") ? "coding.cli" : "");
            const stepLabel = d.stepCount > 0 ? `已完成 ${d.stepCount} 步` : "推进中";
            const statusBits = [
              `已运行 ${elapsed}`,
              stepLabel,
              toolLabel ? `当前：\`${toolLabel}\`` : "模型思考/整理中",
              `最近活跃 ${idleAgo} 前`,
            ];
            lines.push(`> - **@${d.toBotName}**：${statusBits.join(" · ")}`);
            const latestSnippet = (
              childAct?.currentTool?.latestProgress ||
              d.lastActivityPreview ||
              d.currentToolSummary ||
              childAct?.currentTool?.summary ||
              (coding?.screenTail ? coding.screenTail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-1)[0] : "") ||
              ""
            ).replace(/\s+/g, " ").trim();
            if (latestSnippet) {
              lines.push(`>   最新动态：${latestSnippet.slice(0, 140)}`);
            }
          }
          lines.push("> 💡 可点击上方子任务胶囊直接进入对方协作会话看实况，或发送具体指令向子 Bot 纠偏。");
        } else {
          const ct = masterAct.currentTool;
          const toolInfo = ct
            ? `正在执行 \`${ct.tool}\`（已耗时 ${formatElapsedShort(now - ct.startedAt)}${ct.progressCount > 0 ? ` · 已推进 ${ct.progressCount} 条动态` : ""}）${ct.summary ? `：${ct.summary.slice(0, 80)}` : ""}`
            : "模型正在思考/生成回复中";
          lines.push(`> - **主控状态**：${toolInfo}`);
          if (ct?.latestProgress) {
            lines.push(`> - **实时进展**：${ct.latestProgress.slice(0, 140)}`);
          }
          if (masterAct.pendingSteers > 0) {
            lines.push(`> - **待注入纠偏**：当前已有 ${masterAct.pendingSteers} 条指令等待本步完成后注入`);
          }
        }
        lines.push("");
        sendUi("chat:stream", {
          type: "text",
          text: lines.join("\n"),
          sessionId: sid,
        });
        return {
          ok: true,
          queued: masterAct.pendingSteers,
          mode: "status_snapshot" as const,
          deliveredTo: activeChildren.length ? activeChildren.map((d) => `@${d.toBotName}`) : ["主控"],
          message: "已返回实时进度快照",
        };
      }

      // 2) 有活跃子委派且目标指向子 Bot（默认 auto / children / 指定 runId 或 childSessionId）
      const matchingChildren =
        target === "master"
          ? []
          : target === "auto" || target === "children"
            ? activeChildren
            : activeChildren.filter((d) => d.runId === target || d.childSessionId === target || d.toBotId === target);

      const steerableChildren = matchingChildren.filter((d) => !!d.childSessionId);
      if (steerableChildren.length > 0) {
        let totalQueued = 0;
        const names: string[] = [];
        const toolNotes: string[] = [];
        for (const child of steerableChildren) {
          const cSid = child.childSessionId!;
          const cr = rt.steer(cSid, clean);
          if (cr.ok) {
            totalQueued += cr.queued;
            names.push(`@${child.toBotName}`);
            deps.getSelfEvolve?.()?.recordCorrection({ botId: child.toBotId, kind: "steer", note: clean });
            const cTool = child.currentTool || rt.getSessionActivity(cSid).currentTool?.tool;
            if (cTool) toolNotes.push(`@${child.toBotName} 当前正执行 \`${cTool}\``);
            sendUi("chat:stream", {
              type: "text",
              text: `\n> 🧭 **收到用户实时纠偏（本步完成后注入）**：${clean}\n`,
              sessionId: cSid,
              botId: child.toBotId,
            });
          }
        }
        // 同步记录一份给主控，确保子 Bot 返回后主控汇总口径与新指令保持一致
        if (isMasterRunning && names.length > 0) {
          rt.steer(
            sid,
            `[同步记录] 用户在委派执行期间已向 ${names.join("、")} 下达实时纠偏：「${clean}」。待子任务返回汇总时请一并遵循。`,
          );
        }
        if (names.length > 0) {
          const waitHint = toolNotes.length
            ? `（${toolNotes.join("，")}，当前步骤结束后下一轮立即注入，不打断运行）`
            : "（将在当前步骤完成后下一轮立即注入，不打断运行）";
          sendUi("chat:stream", {
            type: "text",
            text: `\n> 🧭 **已向 ${names.join("、")} 排队实时纠偏**${waitHint}：${clean}\n`,
            sessionId: sid,
          });
          return {
            ok: true,
            queued: totalQueued,
            mode: isMasterRunning ? ("steered_both" as const) : ("steered_children" as const),
            deliveredTo: names,
            message: `已向 ${names.join("、")} 排队纠偏（当前步骤完成后生效）`,
          };
        }
      }

      // 3) 仅纠偏主控（或当前没有活跃子委派）
      const r = rt.steer(sid, clean);
      if (r.ok) {
        const masterBotId = store.getSession(sid)?.botId;
        if (masterBotId) {
          deps.getSelfEvolve?.()?.recordCorrection({ botId: masterBotId, kind: "steer", note: clean });
        }
        const waitingNote =
          activeChildren.length > 0
            ? `（主控正等待 ${activeChildren.map((d) => `@${d.toBotName}`).join("、")} 返回，返回后立即注入主控）`
            : masterAct.currentTool
              ? `（当前正在执行 \`${masterAct.currentTool.tool}\`，本步完成后下一轮注入）`
              : "（本轮模型输出完成后下一轮注入）";
        sendUi("chat:stream", {
          type: "text",
          text: `\n> 🧭 **已暂存主控纠偏**${waitingNote}：${clean}\n`,
          sessionId: sid,
        });
      }
      return {
        ...r,
        mode: "steered_master" as const,
        deliveredTo: ["主控"],
        message:
          activeChildren.length > 0
            ? "已暂存主控纠偏（将在子 Bot 返回后注入主控）"
            : "已排队主控纠偏（将在本步完成后注入）",
      };
    },
  );

  // ---- 零配置本机模型 / CLI 自动发现 IPC ----
  ipcMain.handle("discovery:scan", () => scanLocalRuntimes());
  ipcMain.handle("discovery:importProvider", (_e, candidate: LocalModelCandidate) => {
    const existing = providers.list().find((p) => p.baseUrl === candidate.baseUrl && p.model === candidate.model);
    if (existing) return { ok: true, provider: existing, existed: true };
    const created = providers.addProvider({
      kind: "openai-compat",
      name: candidate.name,
      baseUrl: candidate.baseUrl,
      apiKey: candidate.source === "ollama" ? "ollama" : "lm-studio",
      model: candidate.model,
      isDefault: providers.list().length === 0,
    });
    sendUi("app:changed", "providers");
    return { ok: true, provider: created, existed: false };
  });

  return { dispatchIssue, dispatchIssueReview };
}
