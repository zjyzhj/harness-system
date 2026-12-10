/**
 * G12-B5：跨线程资源租约。
 * 键：cwd:<abs> / browser:<id> / host / desktop:<id>
 * 后一条线程拿到冲突说明，不叠着改。
 */

export type ResourceKey =
  | `cwd:${string}`
  | `browser:${string}`
  | "host"
  | `desktop:${string}`
  | string;

export type ResourceHolder = {
  botId: string;
  sessionId?: string | null;
  since: number;
  /** 用户接管（主要给 host） */
  user?: boolean;
};

export type ResourceAcquire =
  | { ok: true; key: ResourceKey }
  | { ok: false; key: ResourceKey; holder: ResourceHolder; error: string };

function normCwd(cwd: string): string {
  return cwd.replace(/\/+$/, "") || cwd;
}

export function resourceKeyCwd(cwd: string): ResourceKey {
  return `cwd:${normCwd(cwd)}`;
}
export function resourceKeyBrowser(id: string): ResourceKey {
  return `browser:${id}`;
}
export function resourceKeyDesktop(id: string): ResourceKey {
  return `desktop:${id}`;
}
export const RESOURCE_KEY_HOST: ResourceKey = "host";

export class ResourceLock {
  private holders = new Map<ResourceKey, ResourceHolder>();
  private waiters = new Map<ResourceKey, Array<() => void>>();

  private wakeNext(key: ResourceKey): void {
    const q = this.waiters.get(key);
    if (!q?.length) return;
    // 唤醒队首等待者；若队首已超时放弃，由其回调或后续释放继续传递
    while (q.length > 0) {
      const fn = q.shift();
      if (!q.length) this.waiters.delete(key);
      if (fn) {
        fn();
        break;
      }
    }
  }

  status(key: ResourceKey): ResourceHolder | null {
    return this.holders.get(key) ?? null;
  }

  list(): Array<{ key: ResourceKey; holder: ResourceHolder }> {
    return [...this.holders.entries()].map(([key, holder]) => ({ key, holder }));
  }

  tryAcquire(
    key: ResourceKey,
    botId: string,
    sessionId?: string | null,
  ): ResourceAcquire {
    const cur = this.holders.get(key);
    if (!cur) {
      this.holders.set(key, { botId, sessionId: sessionId ?? null, since: Date.now() });
      return { ok: true, key };
    }
    if (cur.user) {
      return { ok: false, key, holder: cur, error: this.conflictMessage(key, cur, (id) => id) };
    }
    // 同一 bot 可续租（同线程或同 bot 换线程）
    if (cur.botId === botId) {
      this.holders.set(key, {
        ...cur,
        sessionId: sessionId ?? cur.sessionId,
      });
      return { ok: true, key };
    }
    return { ok: false, key, holder: cur, error: this.conflictMessage(key, cur, (id) => id) };
  }

  /**
   * 支持多工程师同目录并发 FIFO 排队等待获取租约：
   * - 若当前空闲或已由本 bot 持有 → 0ms 立即获得；
   * - 若用户正手动独占接管（cur.user）→ 立即返回冲突，不盲等；
   * - 若另一位队友正在写同一工程目录 → 按 FIFO 排队等待最多 waitMs（可随 AbortSignal 立即取消）。
   */
  async acquireWithWait(
    key: ResourceKey,
    botId: string,
    opts?: {
      sessionId?: string | null;
      waitMs?: number;
      signal?: AbortSignal;
      onWaitStart?: (holder: ResourceHolder) => void;
    },
  ): Promise<ResourceAcquire> {
    const immediate = this.tryAcquire(key, botId, opts?.sessionId);
    if (immediate.ok || immediate.holder.user) return immediate;

    const waitMs = Math.max(0, opts?.waitMs ?? 90_000);
    if (waitMs === 0 || opts?.signal?.aborted) return immediate;

    opts?.onWaitStart?.(immediate.holder);
    const deadline = Date.now() + waitMs;

    while (Date.now() < deadline && !opts?.signal?.aborted) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise<void>((resolveWait) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          opts?.signal?.removeEventListener("abort", onAbort);
          const q = this.waiters.get(key);
          if (q) {
            const idx = q.indexOf(onWake);
            if (idx >= 0) q.splice(idx, 1);
            if (!q.length) this.waiters.delete(key);
          }
          resolveWait();
        };
        const onWake = () => finish();
        const onAbort = () => finish();
        const timer = setTimeout(finish, Math.min(remaining, 15_000));
        const q = this.waiters.get(key) ?? [];
        q.push(onWake);
        this.waiters.set(key, q);
        opts?.signal?.addEventListener("abort", onAbort, { once: true });
      });

      if (opts?.signal?.aborted) break;
      const retry = this.tryAcquire(key, botId, opts?.sessionId);
      if (retry.ok || retry.holder.user) return retry;
    }

    return this.tryAcquire(key, botId, opts?.sessionId);
  }

  /** 用户独占（host 接管） */
  takeover(key: ResourceKey, botId?: string | null): void {
    this.holders.set(key, {
      botId: botId || "",
      sessionId: null,
      since: Date.now(),
      user: true,
    });
  }

  release(key: ResourceKey, who: { botId?: string | null; user?: boolean; sessionId?: string | null }): boolean {
    const cur = this.holders.get(key);
    if (!cur) return true;
    if (who.user) {
      this.holders.delete(key);
      this.wakeNext(key);
      return true;
    }
    if (cur.user) return false;
    if (who.botId && cur.botId === who.botId) {
      // 若指定 session，仅释放该 session 的租约
      if (who.sessionId != null && cur.sessionId && cur.sessionId !== who.sessionId) return false;
      this.holders.delete(key);
      this.wakeNext(key);
      return true;
    }
    return false;
  }

  /** 会话结束：释放该会话占住的全部键并唤醒排队队友 */
  releaseSession(sessionId: string): number {
    let n = 0;
    const freed: ResourceKey[] = [];
    for (const [key, h] of this.holders) {
      if (!h.user && h.sessionId === sessionId) {
        this.holders.delete(key);
        freed.push(key);
        n++;
      }
    }
    for (const key of freed) this.wakeNext(key);
    return n;
  }

  conflictMessage(key: ResourceKey, holder: ResourceHolder, botNameOf: (id: string) => string): string {
    const kind = key.startsWith("cwd:")
      ? "工作目录"
      : key.startsWith("browser:")
        ? "浏览器"
        : key.startsWith("desktop:")
          ? "桌面"
          : key === "host"
            ? "本机电脑"
            : "资源";
    if (holder.user) {
      return `你正在接管${kind}，bot 暂时不能操作。点「交还」后再让 bot 继续。`;
    }
    const name = botNameOf(holder.botId) || holder.botId;
    return `${kind}正被「${name}」占用，另一条线程不能同时改。请先停掉对方，或换一个资源。`;
  }

  clear(): void {
    this.holders.clear();
    for (const q of this.waiters.values()) {
      for (const fn of q.splice(0)) fn();
    }
    this.waiters.clear();
  }
}
