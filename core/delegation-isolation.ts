/**
 * Harness OS v5 M4 — 委派任务信号隔离中心（DelegationIsolationHub）
 * 彻底解决「向主 Bot 纠偏/插队/仅停主控时，误杀已委派出去的子 Bot」的多智能体协作顽疾。
 */

export interface ActiveDelegation {
  runId: string;
  parentSessionId: string;
  fromBotId: string;
  toBotId: string;
  toBotName: string;
  preview: string;
  startedAt: number;
  controller: AbortController;
}

export interface DelegationSnapshot {
  runId: string;
  parentSessionId: string;
  fromBotId: string;
  toBotId: string;
  toBotName: string;
  preview: string;
  startedAt: number;
}

export class DelegationIsolationHub {
  private active = new Map<string, ActiveDelegation>();

  /** 为一次 bot.ask 委派注册完全独立的子 AbortController（与父会话软停止/纠偏隔离） */
  register(params: {
    runId: string;
    parentSessionId?: string;
    fromBotId: string;
    toBotId: string;
    toBotName: string;
    preview: string;
    timeoutMs?: number;
  }): { signal: AbortSignal; controller: AbortController; cleanup: () => void } {
    const controller = new AbortController();
    const entry: ActiveDelegation = {
      runId: params.runId,
      parentSessionId: params.parentSessionId || "",
      fromBotId: params.fromBotId,
      toBotId: params.toBotId,
      toBotName: params.toBotName,
      preview: params.preview.slice(0, 120),
      startedAt: Date.now(),
      controller,
    };
    this.active.set(params.runId, entry);

    const timeoutSig = AbortSignal.timeout(params.timeoutMs ?? 120_000);
    const signal = AbortSignal.any([controller.signal, timeoutSig]);

    const cleanup = () => {
      this.active.delete(params.runId);
    };
    return { signal, controller, cleanup };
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
      });
    }
    return out.sort((a, b) => a.startedAt - b.startedAt);
  }

  /** 精准取消单个子委派，绝不影响父会话或其他并行子 Bot */
  cancelOne(runId: string, reason = "user_cancel_child"): boolean {
    const hit = this.active.get(runId);
    if (!hit) return false;
    hit.controller.abort(reason);
    this.active.delete(runId);
    return true;
  }

  /** 仅在用户明确选择「级联停止全部」时，才中止某父会话下的所有子委派 */
  cancelByParent(parentSessionId: string, reason = "user_cancel_cascade"): number {
    let count = 0;
    for (const [runId, entry] of this.active.entries()) {
      if (entry.parentSessionId !== parentSessionId) continue;
      entry.controller.abort(reason);
      this.active.delete(runId);
      count++;
    }
    return count;
  }
}
