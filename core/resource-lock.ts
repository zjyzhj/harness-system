/**
 * G12-B5 + v5：跨线程通用本地共享资源互斥租约。
 * - 保留原 G12-B5 `ResourceLock`（键：cwd:<abs> / browser:<id> / host / desktop:<id>）供会话/桌面接管使用；
 * - 扩展 v5 `ResourceLockManager` & `globalResourceLocks`：支持任意自定义 `resourceKey`（repo / device / port / verify）
 *   的 FIFO 异步互斥队列、TTL 自动回收与 `withLock` 异常必释放临界区。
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
    if (cur.botId === botId) {
      this.holders.set(key, {
        ...cur,
        sessionId: sessionId ?? cur.sessionId,
      });
      return { ok: true, key };
    }
    return { ok: false, key, holder: cur, error: this.conflictMessage(key, cur, (id) => id) };
  }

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
      if (who.sessionId != null && cur.sessionId && cur.sessionId !== who.sessionId) return false;
      this.holders.delete(key);
      this.wakeNext(key);
      return true;
    }
    return false;
  }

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

// ---- v5 通用本地互斥资源锁管理器（任意 resourceKey 的 FIFO 排队与 withLock 临界区） ----

export interface ResourceLease {
  key: string;
  owner: string;
  acquiredAt: number;
  expiresAt: number;
  release: () => void;
}

interface ActiveLease {
  key: string;
  owner: string;
  acquiredAt: number;
  expiresAt: number;
  timer?: ReturnType<typeof setTimeout>;
  released: boolean;
}

interface Waiter {
  owner: string;
  ttlMs: number;
  resolve: (lease: ResourceLease) => void;
  reject: (err: Error) => void;
  waitTimer?: ReturnType<typeof setTimeout>;
}

export class ResourceLockManager {
  private active = new Map<string, ActiveLease>();
  private queues = new Map<string, Waiter[]>();

  private normalizeKey(raw: string): string {
    return String(raw || "").trim().toLowerCase() || "default";
  }

  private grant(key: string, owner: string, ttlMs: number): ResourceLease {
    const now = Date.now();
    const rec: ActiveLease = {
      key,
      owner,
      acquiredAt: now,
      expiresAt: now + ttlMs,
      released: false,
    };
    const release = () => {
      if (rec.released) return;
      rec.released = true;
      if (rec.timer) clearTimeout(rec.timer);
      if (this.active.get(key) === rec) {
        this.active.delete(key);
      }
      this.pump(key);
    };
    rec.timer = setTimeout(release, ttlMs);
    if (typeof (rec.timer as any)?.unref === "function") (rec.timer as any).unref();
    this.active.set(key, rec);
    return {
      key,
      owner,
      acquiredAt: rec.acquiredAt,
      expiresAt: rec.expiresAt,
      release,
    };
  }

  private pump(key: string): void {
    if (this.active.has(key)) return;
    const q = this.queues.get(key);
    if (!q || q.length === 0) {
      this.queues.delete(key);
      return;
    }
    const next = q.shift()!;
    if (q.length === 0) this.queues.delete(key);
    if (next.waitTimer) clearTimeout(next.waitTimer);
    next.resolve(this.grant(key, next.owner, next.ttlMs));
  }

  acquire(
    rawKey: string,
    opts?: { owner?: string; ttlMs?: number; waitTimeoutMs?: number; signal?: AbortSignal },
  ): Promise<ResourceLease> {
    const key = this.normalizeKey(rawKey);
    const owner = String(opts?.owner || "system").trim() || "system";
    const ttlMs = Math.max(2_000, Math.min(30 * 60_000, opts?.ttlMs ?? 5 * 60_000));
    const waitTimeoutMs = Math.max(500, Math.min(15 * 60_000, opts?.waitTimeoutMs ?? 3 * 60_000));

    if (opts?.signal?.aborted) {
      return Promise.reject(new Error(`获取资源锁「${key}」前任务已中止`));
    }
    const cur = this.active.get(key);
    if (!cur || cur.released || Date.now() >= cur.expiresAt) {
      if (cur && !cur.released) {
        cur.released = true;
        if (cur.timer) clearTimeout(cur.timer);
        this.active.delete(key);
      }
      return Promise.resolve(this.grant(key, owner, ttlMs));
    }

    return new Promise<ResourceLease>((resolve, reject) => {
      const waiter: Waiter = { owner, ttlMs, resolve, reject };
      const q = this.queues.get(key) ?? [];
      q.push(waiter);
      this.queues.set(key, q);

      const cancelWait = (reason: string) => {
        const list = this.queues.get(key);
        if (list) {
          const idx = list.indexOf(waiter);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) this.queues.delete(key);
        }
        if (waiter.waitTimer) clearTimeout(waiter.waitTimer);
        reject(new Error(reason));
      };

      waiter.waitTimer = setTimeout(
        () => cancelWait(`等待本地共享资源锁「${key}」超时（当前持有者：${this.active.get(key)?.owner ?? "未知"}）`),
        waitTimeoutMs,
      );
      if (typeof (waiter.waitTimer as any)?.unref === "function") (waiter.waitTimer as any).unref();

      if (opts?.signal) {
        opts.signal.addEventListener("abort", () => cancelWait(`等待资源锁「${key}」被中止`), { once: true });
      }
    });
  }

  async withLock<T>(
    rawKey: string,
    fn: (lease: ResourceLease) => Promise<T>,
    opts?: { owner?: string; ttlMs?: number; waitTimeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    const lease = await this.acquire(rawKey, opts);
    try {
      return await fn(lease);
    } finally {
      lease.release();
    }
  }

  isLocked(rawKey: string): boolean {
    const key = this.normalizeKey(rawKey);
    const cur = this.active.get(key);
    return Boolean(cur && !cur.released && Date.now() < cur.expiresAt);
  }

  listActive(): Array<{ key: string; owner: string; acquiredAt: number; expiresAt: number; queued: number }> {
    const out: Array<{ key: string; owner: string; acquiredAt: number; expiresAt: number; queued: number }> = [];
    for (const [key, rec] of this.active.entries()) {
      if (rec.released) continue;
      out.push({
        key,
        owner: rec.owner,
        acquiredAt: rec.acquiredAt,
        expiresAt: rec.expiresAt,
        queued: this.queues.get(key)?.length ?? 0,
      });
    }
    return out;
  }
}

export const globalResourceLocks = new ResourceLockManager();
