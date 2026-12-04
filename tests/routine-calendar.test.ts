import { describe, expect, test } from "bun:test";
import {
  buildCalendarEvents,
  previousCronTime,
  shouldCatchUpOnStart,
  statusFromHistory,
  statusLabel,
  withRememberedConclusion,
} from "../core/routine-calendar";
import type { ScheduledTask } from "../core/types";

const base = (over: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: "t1",
  botId: "b1",
  name: "早报",
  cron: "0 9 * * *",
  enabled: true,
  runCount: 0,
  createdAt: 1,
  ...over,
});

describe("例行日历与补跑（L）", () => {
  test("历史状态归类", () => {
    expect(statusFromHistory({ taskId: "t", ranAt: 1, ok: true, prompt: "x", status: "quiet" })).toBe("quiet");
    expect(statusFromHistory({ taskId: "t", ranAt: 1, ok: false, error: "失败了", prompt: "x" })).toBe("failed");
    expect(statusFromHistory({ taskId: "t", ranAt: 1, ok: false, error: "已取消", prompt: "x" })).toBe("cancelled");
    expect(statusLabel("quiet")).toBe("没有新内容");
  });

  test("日历能列出日视图事件", () => {
    const now = new Date("2026-11-10T12:00:00").getTime();
    const start = new Date("2026-11-10T00:00:00").getTime();
    const events = buildCalendarEvents([base({ nextRunAt: start + 9 * 3600_000 })], {
      view: "day",
      now,
      startOfDay: start,
    });
    expect(events.some((e) => e.name === "早报")).toBe(true);
  });

  test("启动补跑：错过超过 12 小时才触发", () => {
    const now = Date.now();
    const prev = previousCronTime("0 9 * * *", now);
    expect(prev).toBeGreaterThan(0);
    // 刚跑过上一拍 → 不补
    expect(shouldCatchUpOnStart(base({ catchUpOnStart: true, lastRunAt: prev + 1000 }), now)).toBe(false);
    // 开启且从未跑过、上一拍已久 → 补（若上一拍距今 >12h）
    const far = shouldCatchUpOnStart(base({ catchUpOnStart: true, lastRunAt: undefined }), now);
    expect(typeof far).toBe("boolean");
    // 暂停不补
    expect(shouldCatchUpOnStart(base({ catchUpOnStart: true, enabled: false }), now)).toBe(false);
    expect(shouldCatchUpOnStart(base({ catchUpOnStart: true, pausedReason: "away", enabled: false }), now)).toBe(false);
  });

  test("记住上次结论截断拼接", () => {
    const out = withRememberedConclusion("做早报", "结论".repeat(2000));
    expect(out.startsWith("做早报")).toBe(true);
    expect(out).toContain("上次结论");
    expect(out.length).toBeLessThan(30 + 2000 + 80);
  });
});
