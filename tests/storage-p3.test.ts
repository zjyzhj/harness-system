import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../core/store";
import { LocalKnowledgeBase } from "../core/local-rag";
import { buildToolFilter } from "../core/runtime/tool-groups";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { ProviderCenter } from "../core/provider-center";

describe("P3-A 存储真懒加载 LRU 与本地知识库倒排索引", () => {
  test("Store 重启时不预加载全部会话 jsonl，按需读取并受 LRU 上限约束", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-p3-store-"));
    const s1 = new Store(home);
    for (let i = 0; i < 30; i++) {
      const sid = `s-${i}`;
      s1.ensureSession(sid, "b1", `会话 ${i}`);
      for (let j = 0; j < 20; j++) {
        s1.addMessage({ sessionId: sid, from: "user", to: "b1", role: "user", kind: "chat", content: `消息 ${i}-${j}`, createdAt: Date.now() });
      }
    }

    // 模拟冷启动：不应加载任何会话到内存缓存
    const t0 = performance.now();
    const s2 = new Store(home);
    const elapsed = performance.now() - t0;
    expect(s2.cachedSessionCount()).toBe(0);
    expect(elapsed).toBeLessThan(150);

    // 未加载的会话追加新消息后，不会丢失旧消息且 nextMsgId 单调递增
    const added = s2.addMessage({ sessionId: "s-0", from: "user", to: "b1", role: "user", kind: "chat", content: "重启后新消息", createdAt: Date.now() });
    expect((added as any).id).toBeGreaterThan(600);
    const msgs = s2.listMessages("s-0");
    expect(msgs.length).toBe(21);
    expect(msgs.at(-1)?.content).toBe("重启后新消息");
    expect(s2.cachedSessionCount()).toBe(1);

    // 依次读取全部 30 个会话，LRU 上限应控制在 24 以内
    for (let i = 0; i < 30; i++) s2.listMessages(`s-${i}`);
    expect(s2.cachedSessionCount()).toBeLessThanOrEqual(24);
  });

  test("LocalKnowledgeBase 倒排索引 + BM25 在增量更新与删除后仍准确召回", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-p3-rag-"));
    const docs = join(home, "docs");
    mkdirSync(docs, { recursive: true });
    writeFileSync(join(docs, "auth.md"), "# 认证机制\n使用 safeStorage 与 macOS 钥匙串加密存储所有 API Token。\n");
    writeFileSync(join(docs, "ui.md"), "# 界面规范\n采用 React 19 与 Tailwind CSS 构建主控台。\n");

    const kb = new LocalKnowledgeBase(home);
    const folder = kb.addFolder(docs, { name: "设计文档" });
    expect(folder.fileCount).toBe(2);

    const h1 = kb.search("钥匙串 safeStorage");
    expect(h1.length).toBeGreaterThan(0);
    expect(h1[0]!.relPath).toBe("auth.md");

    // 增量修改后重索引应替换旧词条
    writeFileSync(join(docs, "ui.md"), "# 界面规范\n新增虚拟滚动与安全 DOMPurify 过滤。\n");
    kb.reindexFolder(folder.id);
    const h2 = kb.search("DOMPurify 虚拟滚动");
    expect(h2.length).toBeGreaterThan(0);
    expect(h2[0]!.relPath).toBe("ui.md");

    // 移除目录后不再命中
    kb.removeFolder(folder.id);
    expect(kb.search("safeStorage")).toEqual([]);
  });

  test("buildToolFilter 按运行时挂载能力动态裁剪无关工具组", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-p3-tools-"));
    const store = new Store(home);
    const bot = { id: "solo", name: "单兵", role: "助手", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    store.saveBot(bot);
    const allow = buildToolFilter(bot, {
      store,
      providers: new ProviderCenter(store),
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
    });
    expect(allow("fs.read")).toBe(true);
    expect(allow("memory.add")).toBe(true);
    expect(allow("browser.open")).toBe(false);
    expect(allow("kb.search")).toBe(false);
    expect(allow("mcp.list")).toBe(false);
    expect(allow("webhook.post")).toBe(false);
    expect(allow("bot.ask")).toBe(false);
  });
});
