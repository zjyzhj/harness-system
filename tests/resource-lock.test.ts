import { describe, expect, test } from "bun:test";
import { HostLock } from "../core/host-lock";
import {
  ResourceLock,
  resourceKeyCwd,
  resourceKeyBrowser,
  resourceKeyDesktop,
  RESOURCE_KEY_HOST,
} from "../core/resource-lock";

describe("resource-lock B5", () => {
  test("同 cwd 第二 bot 冲突；不同键可并存", () => {
    const lock = new ResourceLock();
    const a = lock.tryAcquire(resourceKeyCwd("/tmp/proj"), "b1", "s1");
    expect(a.ok).toBe(true);
    const b = lock.tryAcquire(resourceKeyCwd("/tmp/proj"), "b2", "s2");
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.error).toContain("工作目录");
    expect(lock.tryAcquire(resourceKeyBrowser("b2"), "b2", "s2").ok).toBe(true);
    expect(lock.tryAcquire(resourceKeyDesktop("d1"), "b2", "s2").ok).toBe(true);
  });

  test("同 bot 可续租；releaseSession 清会话", () => {
    const lock = new ResourceLock();
    expect(lock.tryAcquire(RESOURCE_KEY_HOST, "b1", "s1").ok).toBe(true);
    expect(lock.tryAcquire(RESOURCE_KEY_HOST, "b1", "s9").ok).toBe(true);
    expect(lock.releaseSession("s9")).toBe(1);
    expect(lock.status(RESOURCE_KEY_HOST)).toBe(null);
  });

  test("HostLock 委托同一 ResourceLock", () => {
    const resources = new ResourceLock();
    const host = new HostLock(resources);
    expect(host.tryAcquire("a").ok).toBe(true);
    expect(resources.tryAcquire(RESOURCE_KEY_HOST, "b").ok).toBe(false);
    host.takeover("a");
    expect(host.status().holder?.kind).toBe("user");
    expect(host.release({ user: true })).toBe(true);
    expect(host.tryAcquire("b").ok).toBe(true);
  });
});
