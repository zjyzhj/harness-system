/**
 * G12：同一 bot 最多 3 条线程同时处于 running / waiting。
 * 状态只在内存；停止一条即可再开。
 */
import type { ThreadRunState } from "./types";

export const MAX_LIVE_THREADS = 3;

export type ThreadGateBegin =
  | { ok: true }
  | { ok: false; error: string; live: number };

export class ThreadGate {
  private bySession = new Map<string, { botId: string; state: ThreadRunState }>();

  liveCount(botId: string): number {
    let n = 0;
    for (const v of this.bySession.values()) {
      if (v.botId === botId && (v.state === "running" || v.state === "waiting")) n++;
    }
    return n;
  }

  stateOf(sessionId: string): ThreadRunState {
    return this.bySession.get(sessionId)?.state ?? "idle";
  }

  list(botId: string): Array<{ sessionId: string; state: ThreadRunState }> {
    const out: Array<{ sessionId: string; state: ThreadRunState }> = [];
    for (const [sessionId, v] of this.bySession) {
      if (v.botId === botId) out.push({ sessionId, state: v.state });
    }
    return out;
  }

  tryBegin(botId: string, sessionId: string, state: "running" | "waiting" = "running"): ThreadGateBegin {
    const cur = this.bySession.get(sessionId);
    if (cur && cur.botId === botId && (cur.state === "running" || cur.state === "waiting")) {
      cur.state = state;
      return { ok: true };
    }
    const live = this.liveCount(botId);
    if (live >= MAX_LIVE_THREADS) {
      return { ok: false, error: `已有 ${MAX_LIVE_THREADS} 条线程在跑或等批准，请先停掉其中一条`, live };
    }
    this.bySession.set(sessionId, { botId, state });
    return { ok: true };
  }

  setState(sessionId: string, state: ThreadRunState): void {
    const cur = this.bySession.get(sessionId);
    if (!cur) {
      if (state === "idle") return;
      return;
    }
    if (state === "idle" || state === "stopped") {
      this.bySession.delete(sessionId);
      return;
    }
    cur.state = state;
  }

  end(sessionId: string): void {
    this.bySession.delete(sessionId);
  }

  clear(): void {
    this.bySession.clear();
  }
}
