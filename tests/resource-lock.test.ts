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

  test("acquireWithWait：同工程目录多工程师并发按 FIFO 排队等待，前序释放瞬间自动唤醒接力", async () => {
    const lock = new ResourceLock();
    const key = resourceKeyCwd("/tmp/shared-repo");
    const order: string[] = [];

    expect(lock.tryAcquire(key, "eng-A", "s-A").ok).toBe(true);
    order.push("A-acquired");

    let waitNotified = false;
    const pB = (async () => {
      const got = await lock.acquireWithWait(key, "eng-B", {
        sessionId: "s-B",
        waitMs: 1500,
        onWaitStart: (h) => {
          if (h.botId === "eng-A") waitNotified = true;
        },
      });
      expect(got.ok).toBe(true);
      order.push("B-acquired");
      lock.release(key, { botId: "eng-B", sessionId: "s-B" });
    })();

    await new Promise((r) => setTimeout(r, 45));
    expect(waitNotified).toBe(true);
    expect(order).toEqual(["A-acquired"]);

    order.push("A-releasing");
    lock.release(key, { botId: "eng-A", sessionId: "s-A" });
    await pB;
    expect(order).toEqual(["A-acquired", "A-releasing", "B-acquired"]);
    expect(lock.status(key)).toBeNull();
  });
});
