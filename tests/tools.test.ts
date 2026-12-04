import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolExecutor } from "../core/tool-executor";
import { Store } from "../core/store";
import { MemorySystem } from "../core/memory-system";

let root: string;
let store: Store;
let memory: MemorySystem;
let exe: ToolExecutor;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "harness-tool-test-"));
  store = new Store(join(root, "home"));
  memory = new MemorySystem(join(root, "home"));
  exe = new ToolExecutor({ allowedRoots: [root] }, undefined, memory);
});

afterAll(() => store.close());

describe("tool-executor", () => {
  test("fs.write + fs.read 往返", async () => {
    const p = join(root, "notes", "a.txt");
    const w = await exe.run("fs.write", { path: p, content: "hello 世界" });
    expect(w.ok).toBe(true);
    expect(readFileSync(p, "utf8")).toBe("hello 世界");
    const r = await exe.run("fs.read", { path: p });
    expect(r.ok).toBe(true);
    expect(r.output).toContain("hello");
  });

  test("fs.read 可读工作区外路径（不再用工程白名单拦浏览）", async () => {
    const outside = mkdtempSync(join(tmpdir(), "harness-fs-out-"));
    writeFileSync(join(outside, "note.txt"), "outside-ok");
    const r = await exe.run("fs.read", { path: join(outside, "note.txt") });
    expect(r.ok).toBe(true);
    expect(r.output).toContain("outside-ok");
  });

  test("bash.run 执行白名单命令", async () => {
    const r = await exe.run("bash.run", { command: "echo hello-bash" });
    expect(r.ok).toBe(true);
    expect(r.output).toContain("hello-bash");
  });

  test("bash.run 拒绝危险命令", async () => {
    const r = await exe.run("bash.run", { command: "rm -rf /" });
    expect(r.ok).toBe(false);
    expect(r.output).toContain("禁止");
  });

  test("bash.run 拒绝白名单外命令", async () => {
    const r = await exe.run("bash.run", { command: "sudo anything" });
    expect(r.ok).toBe(false);
    expect(r.output).toContain("白名单");
  });

  test("fs.list 列出目录", async () => {
    const r = await exe.run("fs.list", { path: root });
    expect(r.ok).toBe(true);
    expect(r.output).toContain("notes");
  });

  test("fs.list / fs.read 不依赖工程名单 / extraRoots", async () => {
    const project = mkdtempSync(join(tmpdir(), "harness-proj-"));
    writeFileSync(join(project, "README.md"), "# hi");
    const listed = await exe.run("fs.list", { path: project });
    expect(listed.ok).toBe(true);
    expect(listed.output).toContain("README.md");
    const read = await exe.run("fs.read", { path: join(project, "README.md") });
    expect(read.ok).toBe(true);
    expect(read.output).toContain("# hi");
  });

  test("fs.write 不因 extraRoots 扩大写面", async () => {
    const project = mkdtempSync(join(tmpdir(), "harness-proj-w-"));
    const r = await exe.run("fs.write", { path: join(project, "x.txt"), content: "nope", extraRoots: [project] });
    expect(r.ok).toBe(false);
    expect(r.output).toMatch(/可写范围|可写工作区|白名单/);
  });

  test("fs.write 经 writeRoots 可写工程外路径（G15）", async () => {
    const project = mkdtempSync(join(tmpdir(), "harness-proj-wr-"));
    const p = join(project, "ok.txt");
    const r = await exe.run("fs.write", { path: p, content: "native-write", writeRoots: [project] });
    expect(r.ok).toBe(true);
    expect(readFileSync(p, "utf8")).toBe("native-write");
  });

  test("fs.edit 局部替换（G15）", async () => {
    const project = mkdtempSync(join(tmpdir(), "harness-proj-ed-"));
    const p = join(project, "a.ts");
    writeFileSync(p, "const x = 1;\n");
    const r = await exe.run("fs.edit", { path: p, old: "const x = 1;", new: "const x = 2;", writeRoots: [project] });
    expect(r.ok).toBe(true);
    expect(readFileSync(p, "utf8")).toContain("const x = 2;");
  });

  test("fs.glob / fs.search / fs.mkdir / fs.delete（G16）", async () => {
    const project = mkdtempSync(join(tmpdir(), "harness-proj-g16-"));
    writeFileSync(join(project, "hello.ts"), "export const hello = 1;\n");
    writeFileSync(join(project, "note.md"), "# hi\n");
    const g = await exe.run("fs.glob", { path: project, pattern: "**/*.ts" });
    expect(g.ok).toBe(true);
    expect(g.output).toContain("hello.ts");
    const s = await exe.run("fs.search", { path: project, query: "export const hello" });
    expect(s.ok).toBe(true);
    expect(s.output).toContain("hello.ts");
    const dir = join(project, "nested", "box");
    const m = await exe.run("fs.mkdir", { path: dir, writeRoots: [project] });
    expect(m.ok).toBe(true);
    expect(existsSync(dir)).toBe(true);
    const victim = join(project, "note.md");
    const d = await exe.run("fs.delete", { path: victim, writeRoots: [project] });
    expect(d.ok).toBe(true);
    expect(existsSync(victim)).toBe(false);
  });

  test("memory.add/search 经工具写入", async () => {
    const r1 = await exe.run("memory.add", { botId: "bt1", content: "用户喜欢 Swift", kind: "fact" });
    expect(r1.ok).toBe(true);
    const r2 = await exe.run("memory.search", { botId: "bt1", query: "Swift" });
    expect(r2.ok).toBe(true);
    expect(r2.output).toContain("Swift");
  });

  test("web.fetch 对坏 URL 报错", async () => {
    const r = await exe.run("web.fetch", { url: "not-a-url" });
    expect(r.ok).toBe(false);
  });
});
