import { describe, expect, test } from "bun:test";
import { formatCallSummary, parseSpokenConsent, RunInspector } from "../core/run-inspector";
import { HostLock } from "../core/host-lock";

describe("运行检查器（M）", () => {
  test("记录工具与重连，不超容量", () => {
    const insp = new RunInspector();
    insp.push({ sessionId: "s1", botId: "b1", kind: "reconnect", title: "重连 1/2" });
    insp.fromToolBlock("s1", "b1", { tool: "fs.list", status: "running", args: { path: "/tmp" } });
    insp.fromToolBlock("s1", "b1", { tool: "fs.list", status: "ok", result: "ok" });
    const list = insp.list("s1");
    expect(list.length).toBe(3);
    expect(list[0].kind).toBe("reconnect");
    expect(list[1].title).toContain("fs.list");
  });

  test("listPage 报告截断", () => {
    const insp = new RunInspector();
    for (let i = 0; i < 5; i++) insp.push({ sessionId: "s2", botId: "b1", kind: "engine", title: `e${i}` });
    const page = insp.listPage("s2", 3);
    expect(page.total).toBe(5);
    expect(page.truncated).toBe(true);
    expect(page.events.length).toBe(3);
    expect(page.events[0].title).toBe("e2");
  });

  test("口头批准只认明确是/否", () => {
    expect(parseSpokenConsent("是")).toBe("allow-once");
    expect(parseSpokenConsent("允许")).toBe("allow-once");
    expect(parseSpokenConsent("yes")).toBe("allow-once");
    expect(parseSpokenConsent("拒绝")).toBe("deny");
    expect(parseSpokenConsent("no")).toBe("deny");
    expect(parseSpokenConsent("好的可以帮我打开吧")).toBe(null);
    expect(parseSpokenConsent("sure")).toBe(null);
    expect(parseSpokenConsent("嗯")).toBe("allow-once");
  });

  test("通话摘要一行", () => {
    const s = formatCallSummary({
      botName: "小狐",
      durationMs: 125_000,
      steps: ["读文件", "执行命令"],
      decisions: [{ action: "执行 rm", decision: "允许一次", viaVoice: true }],
    });
    expect(s).toContain("通话结束");
    expect(s).toContain("小狐");
    expect(s).toContain("2:05");
    expect(s).toContain("语音");
  });
});

describe("本机独占锁（N）", () => {
  test("两只 bot 冲突；用户接管优先", () => {
    const lock = new HostLock();
    expect(lock.tryAcquire("a").ok).toBe(true);
    const b = lock.tryAcquire("b");
    expect(b.ok).toBe(false);
    lock.takeover("a");
    expect(lock.tryAcquire("a").ok).toBe(false);
    expect(lock.release({ user: true })).toBe(true);
    expect(lock.tryAcquire("b").ok).toBe(true);
  });
});
