import { describe, expect, test } from "bun:test";
import { formatThreadUsageTip, resolveThreadModel, resolveThreadPermission, sumThreadUsage } from "../core/thread-prefs";

describe("线程模型 / 权限 / 用量（I J K）", () => {
  test("无覆盖 → bot 的模型", () => {
    const r = resolveThreadModel({
      bot: { providerId: "p1", model: "m1" },
      session: null,
      getProvider: () => ({ id: "p1", model: "m1", apiKey: "k", baseUrl: "http://x" }),
    });
    expect(r.usingBot).toBe(true);
    expect(r.label).toBe("（bot 的模型）");
  });

  test("有效覆盖", () => {
    const r = resolveThreadModel({
      bot: { providerId: "p1", model: "m1" },
      session: { modelOverride: { providerId: "p2", model: "m2" } },
      getProvider: (id) => id === "p2" ? { id: "p2", model: "m2", apiKey: "k", baseUrl: "http://x", kind: "openai-compat" } : null,
    });
    expect(r.usingBot).toBe(false);
    expect(r.providerId).toBe("p2");
    expect(r.label).toBe("m2");
  });

  test("覆盖不可用 → fallback", () => {
    const r = resolveThreadModel({
      bot: { providerId: "p1", model: "m1" },
      session: { modelOverride: { providerId: "gone", model: "x" } },
      getProvider: () => null,
    });
    expect(r.fallback).toBe(true);
    expect(r.usingBot).toBe(true);
  });

  test("线程权限覆盖", () => {
    expect(resolveThreadPermission(null, "ask")).toBe("ask");
    expect(resolveThreadPermission("always", "ask")).toBe("always");
  });

  test("用量合计与悬停文案", () => {
    const u = sumThreadUsage([
      { meta: { usage: { input: 100, output: 20, calls: 1, cached: 40 } } },
      { meta: { usage: { input: 50, output: 10, calls: 1 } } },
      { meta: { tokensUsed: 30 } },
    ] as any);
    expect(u.input).toBe(180);
    expect(u.output).toBe(30);
    expect(u.cacheKnown).toBe(true);
    expect(formatThreadUsageTip(u)).toContain("缓存输入");
    expect(formatThreadUsageTip({ input: 10, output: 5, cached: 0, cacheKnown: false, calls: 0 })).toContain("未知");
  });
});
