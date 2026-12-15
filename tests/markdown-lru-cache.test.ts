import { beforeEach, describe, expect, mock, test } from "bun:test";

// Bun 无浏览器 DOM，测试环境中为 dompurify 提供轻量透传桩以验证真实 marked + KaTeX + LRU 路径
mock.module("dompurify", () => ({
  default: {
    sanitize: (html: string) => html,
  },
}));

const {
  clearMarkdownCache,
  getMarkdownCacheStats,
  MARKDOWN_CACHE_MAX_ENTRIES,
  renderSafeMarkdown,
} = await import("../app/renderer-v2/src/lib/markdown");

describe("renderSafeMarkdown 全局 LRU 缓存", () => {
  beforeEach(() => {
    clearMarkdownCache();
  });

  test("重复渲染相同 Markdown 命中缓存并返回完全一致的 HTML", () => {
    const src = "## 标题\n\n一段 **加粗** 与 `inline()` 测试。";
    const first = renderSafeMarkdown(src);
    expect(first).toContain("<h2>标题</h2>");
    expect(first).toContain("<strong>加粗</strong>");
    const afterFirst = getMarkdownCacheStats();
    expect(afterFirst.size).toBe(1);
    expect(afterFirst.misses).toBe(1);
    expect(afterFirst.hits).toBe(0);

    const second = renderSafeMarkdown(src);
    const afterSecond = getMarkdownCacheStats();
    expect(second).toBe(first);
    expect(afterSecond.size).toBe(1);
    expect(afterSecond.hits).toBe(1);
    expect(afterSecond.misses).toBe(1);
  });

  test("容量上限为 300~500 条并严格按最近使用顺序淘汰最久未用项", () => {
    expect(MARKDOWN_CACHE_MAX_ENTRIES).toBeGreaterThanOrEqual(300);
    expect(MARKDOWN_CACHE_MAX_ENTRIES).toBeLessThanOrEqual(500);

    for (let i = 0; i < MARKDOWN_CACHE_MAX_ENTRIES; i++) {
      renderSafeMarkdown(`msg-${i}`);
    }
    expect(getMarkdownCacheStats().size).toBe(MARKDOWN_CACHE_MAX_ENTRIES);

    // 触碰 msg-0 使其刷新为最近使用，再写入一条新消息，被淘汰的应是 msg-1 而非 msg-0
    renderSafeMarkdown("msg-0");
    renderSafeMarkdown("msg-overflow");

    expect(getMarkdownCacheStats().size).toBe(MARKDOWN_CACHE_MAX_ENTRIES);

    const beforeCheck = getMarkdownCacheStats();
    renderSafeMarkdown("msg-0");
    expect(getMarkdownCacheStats().hits).toBe(beforeCheck.hits + 1);

    const beforeEvicted = getMarkdownCacheStats();
    renderSafeMarkdown("msg-1");
    expect(getMarkdownCacheStats().misses).toBe(beforeEvicted.misses + 1);
  });

  test("流式输出尾部传 cache: false 时不写入缓存、不冲刷历史消息缓存", () => {
    renderSafeMarkdown("settled-message");
    expect(getMarkdownCacheStats().size).toBe(1);

    const html = renderSafeMarkdown("streaming-prefix-1", { cache: false });
    expect(html).toContain("streaming-prefix-1");
    expect(getMarkdownCacheStats().size).toBe(1);

    // 已经落盘的缓存条目即使传 cache: false 仍可零开销命中
    const before = getMarkdownCacheStats();
    renderSafeMarkdown("settled-message", { cache: false });
    expect(getMarkdownCacheStats().hits).toBe(before.hits + 1);
  });

  test("将 Markdown 中的 file:// 本地链接转换为软件内文件引用标签", () => {
    const html = renderSafeMarkdown("请查看 [设计文档](file:///Users/demo/design.md#L12) 与 [配置](app:file/tmp/a.json)");
    expect(html).toContain('class="app-ref-pill"');
    expect(html).toContain('data-ref-type="file"');
    expect(html).toContain('data-ref-id="file:///Users/demo/design.md#L12"');
    expect(html).toContain('data-ref-id="tmp/a.json"');
  });
});
