import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../core/store";

describe("Store user threads", () => {
  let home: string;
  let store: Store;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "hb-threads-"));
    store = new Store(home);
    store.saveBot({
      id: "b1",
      name: "测试",
      role: "t",
      persona: "",
      providerId: "p",
      model: "m",
      petEnabled: false,
      createdAt: Date.now(),
    });
  });

  afterEach(() => {
    try { rmSync(home, { recursive: true, force: true }); } catch { /* */ }
  });

  test("create and list user threads; hide internal", () => {
    const t = store.createUserThread("b1", { title: "调研" });
    store.ensureSession("sched-1", "b1", "例行");
    store.ensureSession("s-legacy", "b1", "旧对话");
    const list = store.listUserThreads("b1");
    expect(list.some((s) => s.id === t.id)).toBe(true);
    expect(list.some((s) => s.id === "s-legacy")).toBe(true);
    expect(list.some((s) => s.id === "sched-1")).toBe(false);
    expect(t.userThread).toBe(true);
  });

  test("folder delete clears folderId only", () => {
    const f = store.createThreadFolder("b1", "邮件");
    const t = store.createUserThread("b1", { title: "分拣", folderId: f.id });
    expect(store.listThreadFolders("b1")).toHaveLength(1);
    store.deleteThreadFolder(f.id);
    expect(store.listThreadFolders("b1")).toHaveLength(0);
    expect(store.getSession(t.id)?.folderId).toBeNull();
    expect(store.getSession(t.id)).toBeTruthy();
  });
});
