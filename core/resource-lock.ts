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
      return true;
    }
    if (cur.user) return false;
    if (who.botId && cur.botId === who.botId) {
      // 若指定 session，仅释放该 session 的租约
      if (who.sessionId != null && cur.sessionId && cur.sessionId !== who.sessionId) return false;
      this.holders.delete(key);
      return true;
    }
    return false;
  }

  /** 会话结束：释放该会话占住的全部键 */
  releaseSession(sessionId: string): number {
    let n = 0;
    for (const [key, h] of this.holders) {
      if (!h.user && h.sessionId === sessionId) {
        this.holders.delete(key);
        n++;
      }
    }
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
  }
}
