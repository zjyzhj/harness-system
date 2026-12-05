import { describe, test, expect } from "bun:test";
import { computeDagLayout } from "../app/renderer-v2/src/lib/dagLayout";

describe("G18 DAG 依赖拓扑布局引擎", () => {
  test("按最长前置链分配横向层级，正确标记已解锁与阻塞边", () => {
    const res = computeDagLayout([
      { id: "ISS-1", title: "基础设施", status: "done", priority: "high", blockedBy: [] },
      { id: "ISS-2", title: "鉴权服务", status: "in_progress", priority: "high", blockedBy: ["ISS-1"] },
      { id: "ISS-3", title: "前端登录", status: "blocked", priority: "medium", blockedBy: ["ISS-2"] },
      { id: "ISS-4", title: "独立文档", status: "todo", priority: "low", blockedBy: [] },
    ]);

    const byId = new Map(res.nodes.map((n) => [n.id, n]));
    expect(byId.get("ISS-1")?.layer).toBe(0);
    expect(byId.get("ISS-4")?.layer).toBe(0);
    expect(byId.get("ISS-2")?.layer).toBe(1);
    expect(byId.get("ISS-3")?.layer).toBe(2);
    expect(byId.get("ISS-2")!.x).toBeGreaterThan(byId.get("ISS-1")!.x);
    expect(byId.get("ISS-3")!.x).toBeGreaterThan(byId.get("ISS-2")!.x);

    expect(res.edges.length).toBe(2);
    const e12 = res.edges.find((e) => e.from === "ISS-1" && e.to === "ISS-2");
    const e23 = res.edges.find((e) => e.from === "ISS-2" && e.to === "ISS-3");
    expect(e12?.resolved).toBe(true);
    expect(e23?.resolved).toBe(false);
    expect(e12?.path.startsWith("M ")).toBe(true);
  });

  test("遇到残留环路引用不会死循环，仍输出稳定坐标", () => {
    const res = computeDagLayout([
      { id: "A", title: "A", status: "blocked", priority: "medium", blockedBy: ["B"] },
      { id: "B", title: "B", status: "blocked", priority: "medium", blockedBy: ["A"] },
    ]);
    expect(res.nodes.length).toBe(2);
    expect(res.width).toBeGreaterThan(0);
    expect(res.height).toBeGreaterThan(0);
  });
});
