/**
 * Harness OS v5 M4 — 委派任务信号隔离中心（DelegationIsolationHub）
 *
 * 1. 信号隔离：向主 Bot 纠偏/插队/仅停主控时，绝不误杀已委派出去的子 Bot。
 * 2. 双时钟心跳超时（对齐 Temporal / Claude Code / Codex 长任务最佳实践）：
 *    - 空闲心跳超时（idleTimeoutMs，默认 180s）：只要子 Bot 持续有文本/思考/工具输出（调用 touch()），
 *      或正处于人工审批/浏览器接管/活跃 Coding CLI 豁免期（isPaused() === true），自动续期绝不误杀；
 *    - 硬性总上限（maxTimeoutMs，默认 30 分钟）：兜底防止僵尸子任务永久泄漏。
 */

export type DelegationAbortReason = "user" | "idle_timeout" | "max_timeout" | null;

export interface ActiveDelegation {
  runId: string;
  parentSessionId: string;
  childSessionId?: string;
  fromBotId: string;
  toBotId: string;
  toBotName: string;
  preview: string;
  startedAt: number;
  lastActivityAt: number;
  idleTimeoutMs: number;
  maxTimeoutMs: number;
  currentTool?: string;
  currentToolSummary?: string;
  lastActivityPreview?: string;
  stepCount: number;
  controller: AbortController;
  cleanupTimers: () => void;
}

export interface DelegationSnapshot {
  runId: string;
  parentSessionId: string;
  childSessionId?: string;
  fromBotId: string;
  toBotId: string;
  toBotName: string;
  preview: string;
  startedAt: number;
  lastActivityAt: number;
  idleTimeoutMs: number;
  maxTimeoutMs: number;
  currentTool?: string;
  currentToolSummary?: string;
  lastActivityPreview?: string;
  stepCount: number;
}

export interface DelegationActivityUpdate {
  currentTool?: string | null;
  currentToolSummary?: string | null;
  preview?: string;
  stepDelta?: number;
}

export interface DelegationRegistration {
  signal: AbortSignal;
  controller: AbortController;
  /** 每次收到子 Bot 文本/思考/工具块时调用，重置空闲失活计时器并刷新实时活动摘要 */
  touch: (activity?: DelegationActivityUpdate) => void;
  /** 查询当前中止原因：人工取消 / 连续无进展超时 / 总时长达上限 */
  abortReason: () => DelegationAbortReason;
  cleanup: () => void;
}

export const DEFAULT_DELEGATION_IDLE_MS = 180_000;
export const DEFAULT_DELEGATION_MAX_MS = 60 * 60_000;
export const DEFAULT_DELEGATION_HARD_CAP_MS = 6 * 60 * 60_000;

/** 识别用户发送的纯进度/状态查询（无需苦等子 Bot 完工，秒回实时状态快照） */
export function isProgressQueryText(raw: string): boolean {
  const clean = String(raw || "").trim();
  if (!clean || clean.length > 28) return false;
  return /^(?:看下|看看|查下|查一下|查看|汇报|问下|问一下|报告|说下|说一下|同步下|同步一下)?(?:一下)?(?:当前|现在|目前|最新|实时)?(?:进度|进展|状态|情况|怎么样了|咋样了|到哪了|做到哪了|干到哪了|跑得怎么样|在干嘛|干嘛呢|在做什么|卡住了吗|卡死了吗|还活着吗|工作了吗|有没有在工作|有没有工作|好了吗|还要多久)[？?！!。.,，\s]*$/.test(clean);
}

export class DelegationIsolationHub {
  private active = new Map<string, ActiveDelegation>();

  /** 为一次 bot.ask 委派注册完全独立的子 AbortController + 双时钟心跳超时 */
  register(params: {
    runId: string;
    parentSessionId?: string;
    childSessionId?: string;
    fromBotId: string;
    toBotId: string;
    toBotName: string;
    preview: string;
    /** 兼容旧参数：单独传入 timeoutMs 时作为 idleTimeoutMs 使用 */
    timeoutMs?: number;
    /** 连续无任何输出/工具进展的空闲超时阈值（默认 180s） */
    idleTimeoutMs?: number;
    /** 绝对总运行时长兜底上限（默认 60 分钟） */
    maxTimeoutMs?: number;
    /** 若为 true，当到达 maxTimeoutMs 但子任务仍在持续产生真实进度（touch）时，自动滑动续期直至 hardCapMs（默认 6 小时），防止大型项目构建被中途腰斩 */
    extendOnActiveProgress?: boolean;
    /** 滑动续期的最终硬上限（默认 6 小时） */
    hardCapMs?: number;
    /** 返回 true 表示子任务正等待人工审批/浏览器接管或子 CLI 活跃，豁免空闲超时 */
    isPaused?: () => boolean;
  }): DelegationRegistration {
    const controller = new AbortController();
    const timeoutController = new AbortController();
    let reason: DelegationAbortReason = null;

    const idleMs = Math.max(50, params.idleTimeoutMs ?? params.timeoutMs ?? DEFAULT_DELEGATION_IDLE_MS);
    const maxMs = Math.max(idleMs, params.maxTimeoutMs ?? DEFAULT_DELEGATION_MAX_MS);
    const hardCapMs = Math.max(maxMs, params.hardCapMs ?? DEFAULT_DELEGATION_HARD_CAP_MS);

    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    let cleaned = false;
    let lastRealTouchAt = Date.now();

    const clearTimers = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (maxTimer) {
        clearTimeout(maxTimer);
        maxTimer = null;
      }
    };

    const scheduleIdle = () => {
      if (cleaned || controller.signal.aborted || timeoutController.signal.aborted) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (cleaned || controller.signal.aborted || timeoutController.signal.aborted) return;
        // 正在等用户拍板审批 / 浏览器人工接管 / Coding CLI 活跃期：自动续期，绝不误杀
        let paused = false;
        try {
          paused = Boolean(params.isPaused?.());
        } catch {
          paused = false;
        }
        if (paused) {
          entry.lastActivityAt = Date.now();
          scheduleIdle();
          return;
        }
        reason = "idle_timeout";
        clearTimers();
        timeoutController.abort("idle_timeout");
      }, idleMs);
      idleTimer.unref?.();
    };

    const scheduleMax = (delayMs: number) => {
      if (cleaned || controller.signal.aborted || timeoutController.signal.aborted) return;
      if (maxTimer) clearTimeout(maxTimer);
      maxTimer = setTimeout(() => {
        if (cleaned || controller.signal.aborted || timeoutController.signal.aborted) return;
        const totalElapsed = Date.now() - entry.startedAt;
        // 开启滑动续期后：若近期仍有真实输出推进（非永久僵死）且未超最终安全硬顶（6h），自动续期一个窗口
        if (
          params.extendOnActiveProgress &&
          totalElapsed < hardCapMs &&
          Date.now() - lastRealTouchAt < Math.max(idleMs, 60_000)
        ) {
          const nextSlice = Math.min(maxMs, Math.max(5_000, hardCapMs - totalElapsed));
          entry.maxTimeoutMs = totalElapsed + nextSlice;
          scheduleMax(nextSlice);
          return;
        }
        reason = "max_timeout";
        clearTimers();
        timeoutController.abort("max_timeout");
      }, delayMs);
      maxTimer.unref?.();
    };

    controller.signal.addEventListener(
      "abort",
      () => {
        if (!reason) reason = "user";
        clearTimers();
      },
      { once: true },
    );

    const now = Date.now();
    const entry: ActiveDelegation = {
      runId: params.runId,
      parentSessionId: params.parentSessionId || "",
      childSessionId: params.childSessionId || undefined,
      fromBotId: params.fromBotId,
      toBotId: params.toBotId,
      toBotName: params.toBotName,
      preview: params.preview.slice(0, 120),
      startedAt: now,
      lastActivityAt: now,
      idleTimeoutMs: idleMs,
      maxTimeoutMs: maxMs,
      stepCount: 0,
      controller,
      cleanupTimers: clearTimers,
    };
    this.active.set(params.runId, entry);
    scheduleIdle();
    scheduleMax(maxMs);

    const signal = AbortSignal.any([controller.signal, timeoutController.signal]);

    const touch = (activity?: DelegationActivityUpdate) => {
      if (cleaned || signal.aborted) return;
      const t = Date.now();
      lastRealTouchAt = t;
      entry.lastActivityAt = t;
      if (activity) {
        if (activity.currentTool !== undefined) {
          entry.currentTool = activity.currentTool || undefined;
        }
        if (activity.currentToolSummary !== undefined) {
          entry.currentToolSummary = activity.currentToolSummary || undefined;
        }
        if (activity.preview && activity.preview.trim()) {
          entry.lastActivityPreview = activity.preview.trim().slice(0, 160);
        }
        if (typeof activity.stepDelta === "number" && activity.stepDelta > 0) {
          entry.stepCount += activity.stepDelta;
        }
      }
      scheduleIdle();
    };

    const cleanup = () => {
      cleaned = true;
      clearTimers();
      this.active.delete(params.runId);
    };

    return {
      signal,
      controller,
      touch,
      abortReason: () => reason,
      cleanup,
    };
  }

  /** 仅列出某个父会话下仍在运行的子委派 */
  list(parentSessionId?: string): DelegationSnapshot[] {
    const out: DelegationSnapshot[] = [];
    for (const d of this.active.values()) {
      if (parentSessionId && d.parentSessionId !== parentSessionId) continue;
      out.push({
        runId: d.runId,
        parentSessionId: d.parentSessionId,
        childSessionId: d.childSessionId,
        fromBotId: d.fromBotId,
        toBotId: d.toBotId,
        toBotName: d.toBotName,
        preview: d.preview,
        startedAt: d.startedAt,
        lastActivityAt: d.lastActivityAt,
        idleTimeoutMs: d.idleTimeoutMs,
        maxTimeoutMs: d.maxTimeoutMs,
        currentTool: d.currentTool,
        currentToolSummary: d.currentToolSummary,
        lastActivityPreview: d.lastActivityPreview,
        stepCount: d.stepCount,
      });
    }
    return out.sort((a, b) => a.startedAt - b.startedAt);
  }

  /** 判断某 Bot 当前是否仍有未完成的下级子委派（用于保护 A → B → C 嵌套委派中的中层主管 B 不被空闲超时误杀） */
  hasActiveFrom(fromBotId: string): boolean {
    for (const d of this.active.values()) {
      if (d.fromBotId === fromBotId) return true;
    }
    return false;
  }

  /** 精准取消单个子委派，绝不影响父会话或其他并行子 Bot */
  cancelOne(runId: string, reason = "user_cancel_child"): boolean {
    const hit = this.active.get(runId);
    if (!hit) return false;
    hit.cleanupTimers();
    hit.controller.abort(reason);
    this.active.delete(runId);
    return true;
  }

  /** 仅在用户明确选择「级联停止全部」时，才中止某父会话下的所有子委派 */
  cancelByParent(parentSessionId: string, reason = "user_cancel_cascade"): number {
    let count = 0;
    for (const [runId, entry] of this.active.entries()) {
      if (entry.parentSessionId !== parentSessionId) continue;
      entry.cleanupTimers();
      entry.controller.abort(reason);
      this.active.delete(runId);
      count++;
    }
    return count;
  }
}
