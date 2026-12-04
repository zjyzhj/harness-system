import { describe, expect, test } from "bun:test";
import { MAX_LIVE_THREADS, ThreadGate } from "../core/thread-gate";
import { isUserThread, isUserThreadId } from "../core/user-thread";

describe("user-thread", () => {
  test("filters internal ids", () => {
    expect(isUserThreadId("s-1")).toBe(true);
    expect(isUserThreadId("sched-1")).toBe(false);
    expect(isUserThreadId("wh-1")).toBe(false);
    expect(isUserThreadId("b2b-a-b")).toBe(false);
    expect(isUserThreadId("group-x")).toBe(false);
    expect(isUserThreadId("plan-old")).toBe(false);
  });

  test("respects userThread flag and archived", () => {
    expect(isUserThread({ id: "s-1", userThread: true })).toBe(true);
    expect(isUserThread({ id: "s-1", userThread: false })).toBe(false);
    expect(isUserThread({ id: "sched-1", userThread: true })).toBe(true);
    expect(isUserThread({ id: "s-1", archived: true })).toBe(false);
  });
});

describe("ThreadGate", () => {
  test("allows up to MAX_LIVE then refuses", () => {
    const g = new ThreadGate();
    expect(g.tryBegin("b1", "s1").ok).toBe(true);
    expect(g.tryBegin("b1", "s2").ok).toBe(true);
    expect(g.tryBegin("b1", "s3").ok).toBe(true);
    const fourth = g.tryBegin("b1", "s4");
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) {
      expect(fourth.live).toBe(MAX_LIVE_THREADS);
      expect(fourth.error).toContain(String(MAX_LIVE_THREADS));
    }
    g.end("s2");
    expect(g.tryBegin("b1", "s4").ok).toBe(true);
    expect(g.liveCount("b1")).toBe(3);
  });

  test("per-bot isolation and waiting counts as live", () => {
    const g = new ThreadGate();
    expect(g.tryBegin("a", "s1").ok).toBe(true);
    expect(g.tryBegin("b", "s2").ok).toBe(true);
    expect(g.tryBegin("a", "s3", "waiting").ok).toBe(true);
    expect(g.stateOf("s3")).toBe("waiting");
    expect(g.liveCount("a")).toBe(2);
    g.setState("s1", "stopped");
    expect(g.stateOf("s1")).toBe("idle");
    expect(g.liveCount("a")).toBe(1);
  });

  test("idempotent begin on same session", () => {
    const g = new ThreadGate();
    expect(g.tryBegin("a", "s1").ok).toBe(true);
    expect(g.tryBegin("a", "s1", "waiting").ok).toBe(true);
    expect(g.liveCount("a")).toBe(1);
  });
});
