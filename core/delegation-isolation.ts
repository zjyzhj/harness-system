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
  fromBotId: string;
  toBotId: string;
  toBotName: string;
  preview: string;
  startedAt: number;
  lastActivityAt: number;
  idleTimeoutMs: number;
  maxTimeoutMs: number;
  controller: AbortController;
  cleanupTimers: () => void;
}

export interface DelegationSnapshot {
  runId: string;
  parentSessionId: string;
  fromBotId: string;
  toBotId: string;
  toBotName: string;
  preview: string;
  startedAt: number;
  lastActivityAt: number;
  idleTimeoutMs: number;
  maxTimeoutMs: number;
}

export interface DelegationRegistration {
  signal: AbortSignal;
  controller: AbortController;
  /** 每次收到子 Bot 文本/思考/工具块时调用，重置空闲失活计时器 */
  touch: () => void;
  /** 查询当前中止原因：人工取消 / 连续无进展超时 / 总时长达上限 */
  abortReason: () => DelegationAbortReason;
  cleanup: () => void;
}

export const DEFAULT_DELEGATION_IDLE_MS = 180_000;
export const DEFAULT_DELEGATION_MAX_MS = 30 * 60_000;

export class DelegationIsolationHub {
  private active = new Map<string, ActiveDelegation>();

  /** 为一次 bot.ask 委派注册完全独立的子 AbortController + 双时钟心跳超时 */
  register(params: {
    runId: string;
    parentSessionId?: string;
    fromBotId: string;
    toBotId: string;
    toBotName: string;
    preview: string;
    /** 兼容旧参数：单独传入 timeoutMs 时作为 idleTimeoutMs 使用 */
    timeoutMs?: number;
    /** 连续无任何输出/工具进展的空闲超时阈值（默认 180s） */
    idleTimeoutMs?: number;
    /** 绝对总运行时长兜底上限（默认 30 分钟） */
    maxTimeoutMs?: number;
    /** 返回 true 表示子任务正等待人工审批/浏览器接管或子 CLI 活跃，豁免空闲超时 */
    isPaused?: () => boolean;
  }): DelegationRegistration {
    const controller = new AbortController();
    const timeoutController = new AbortController();
    let reason: DelegationAbortReason = null;

    const idleMs = Math.max(50, params.idleTimeoutMs ?? params.timeoutMs ?? DEFAULT_DELEGATION_IDLE_MS);
    const maxMs = Math.max(idleMs, params.maxTimeoutMs ?? DEFAULT_DELEGATION_MAX_MS);

    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    let cleaned = false;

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

    maxTimer = setTimeout(() => {
      if (cleaned || controller.signal.aborted || timeoutController.signal.aborted) return;
      reason = "max_timeout";
      clearTimers();
      timeoutController.abort("max_timeout");
    }, maxMs);
    maxTimer.unref?.();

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
      fromBotId: params.fromBotId,
      toBotId: params.toBotId,
      toBotName: params.toBotName,
      preview: params.preview.slice(0, 120),
      startedAt: now,
      lastActivityAt: now,
      idleTimeoutMs: idleMs,
      maxTimeoutMs: maxMs,
      controller,
      cleanupTimers: clearTimers,
    };
    this.active.set(params.runId, entry);
    scheduleIdle();

    const signal = AbortSignal.any([controller.signal, timeoutController.signal]);

    const touch = () => {
      if (cleaned || signal.aborted) return;
      entry.lastActivityAt = Date.now();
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
        fromBotId: d.fromBotId,
        toBotId: d.toBotId,
        toBotName: d.toBotName,
        preview: d.preview,
        startedAt: d.startedAt,
        lastActivityAt: d.lastActivityAt,
        idleTimeoutMs: d.idleTimeoutMs,
        maxTimeoutMs: d.maxTimeoutMs,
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
