/**
 * G12-N：本机 Mac（host）独占锁。
 * 底层委托 ResourceLock 的 `host` 键（B5）；对外 API 不变。
 */

import { RESOURCE_KEY_HOST, ResourceLock, type ResourceHolder } from "./resource-lock";

export type HostHolder =
  | { kind: "bot"; botId: string; sessionId?: string | null; since: number }
  | { kind: "user"; botId?: string | null; since: number };

export type HostLockStatus = {
  available: boolean;
  reason?: string;
  holder: HostHolder | null;
  computerUse?: {
    enabled: boolean;
    platformOk: boolean;
    needsPermission: boolean;
    permissions: { accessibility: boolean; screen: boolean };
    error?: string;
  };
};

function toHost(h: ResourceHolder | null): HostHolder | null {
  if (!h) return null;
  if (h.user) return { kind: "user", botId: h.botId || null, since: h.since };
  return { kind: "bot", botId: h.botId, sessionId: h.sessionId ?? null, since: h.since };
}

export class HostLock {
  constructor(private resources: ResourceLock = new ResourceLock()) {}

  /** 暴露底层锁，供 cwd/browser/desktop 共用同一实例 */
  get resourceLock(): ResourceLock {
    return this.resources;
  }

  status(): { holder: HostHolder | null } {
    return { holder: toHost(this.resources.status(RESOURCE_KEY_HOST)) };
  }

  tryAcquire(botId: string, sessionId?: string | null): { ok: true } | { ok: false; holder: HostHolder } {
    const r = this.resources.tryAcquire(RESOURCE_KEY_HOST, botId, sessionId);
    if (r.ok) return { ok: true };
    return { ok: false, holder: toHost(r.holder)! };
  }

  takeover(botId?: string | null): void {
    this.resources.takeover(RESOURCE_KEY_HOST, botId ?? null);
  }

  release(who: { botId?: string | null; user?: boolean }): boolean {
    return this.resources.release(RESOURCE_KEY_HOST, who);
  }

  conflictMessage(holder: HostHolder, botNameOf: (id: string) => string): string {
    const rh: ResourceHolder = holder.kind === "user"
      ? { botId: holder.botId || "", since: holder.since, user: true }
      : { botId: holder.botId, sessionId: holder.sessionId, since: holder.since };
    return this.resources.conflictMessage(RESOURCE_KEY_HOST, rh, botNameOf);
  }
}
