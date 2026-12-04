import { describe, test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../core/store";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { ConsentCenter } from "../core/consent-center";
import { ToolExecutor } from "../core/tool-executor";
import { BotRuntime, CALL_TOOL, hasNativeReasoning, shouldActionGround } from "../core/bot-runtime";
import { ProviderCenter } from "../core/provider-center";
import { readableText, resolveSearchConfig } from "../core/web-search";
import { BrowserPresence, type BrowserHost } from "../core/browser-presence";
import type { Bot, ContentBlock, Provider } from "../core/types";

describe("Phase 1+2：Bot 底层能力升级验证", () => {
  test("原生多工具 JSON Schema 导出 + 直接调用原生函数名（如 fs_read）+ 精确回显", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-cap-native-"));
    const sample = join(home, "hello.ts");
    writeFileSync(sample, "const a = 1;\nconst b = 2;\nexport const c = a + b;\n");
    const store = new Store(home);
    const reqs: any[] = [];
    class P extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        reqs.push(req);
        if (reqs.length === 1) {
          return {
            text: "",
            content: [{ type: "tool_call", callId: "tc_1", tool: "fs_read", args: { path: sample, startLine: 2, endLine: 3 } }],
          };
        }
        req._onChunk({ type: "text", text: "第 2–3 行已读取完成。" });
        return { text: "第 2–3 行已读取完成。", content: [{ type: "text", text: "第 2–3 行已读取完成。" }] };
      }
    }
    const providers = new P(store);
    providers.addProvider({ kind: "openai-compat", name: "API", baseUrl: "https://fake/v1", apiKey: "k", model: "claude-sonnet-4", isDefault: true });
    const bot: Bot = { id: "b1", name: "编码助手", role: "开发", persona: "", providerId: "", petEnabled: false, createdAt: 1 };
    store.saveBot(bot);
    const rt = new BotRuntime({
      store, providers, memory: new MemorySystem(home), skills: new SkillRegistry(join(home, "skills")),
      executor: new ToolExecutor({ allowedRoots: [home] }),
    });
    const res = await rt.handleStream({ bot, from: "user", text: "看看 hello.ts 第2到3行", sessionId: "s-1" }, { onBlock: () => {} });

    // tools[0] 仍保留 call_tool 兼容，其后是强类型原生工具 Schema
    expect(reqs[0].tools[0].name).toBe(CALL_TOOL.name);
    const fsReadSchema = reqs[0].tools.find((t: any) => t.name === "fs_read");
    expect(fsReadSchema).toBeDefined();
    expect(fsReadSchema.inputSchema.properties.startLine).toBeDefined();
    // 第二轮 tail 精确回显 fs_read 而非强行包成 call_tool
    expect(reqs[1].tail[0].toolCalls[0]).toMatchObject({ id: "tc_1", name: "fs_read" });
    // 工具卡片带 durationMs 与人话 summary
    const card = res.content?.find((b) => b.type === "tool_call") as Extract<ContentBlock, { type: "tool_call" }>;
    expect(card.tool).toBe("fs.read");
    expect(card.summary).toContain("hello.ts");
    expect(typeof card.durationMs).toBe("number");
    // 输出包含行号
    expect(reqs[1].tail[1].content).toContain("2 | const b = 2;");
    expect(reqs[1].tail[1].content).toContain("3 | export const c = a + b;");
  });

  test("同轮多个只读工具并发执行，耗时显著低于串行叠加", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-cap-par-"));
    const store = new Store(home);
    let round = 0;
    class P extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        round++;
        if (round === 1) {
          return {
            text: "",
            content: [
              { type: "tool_call", callId: "r1", tool: "ro.slow", args: { id: 1 } },
              { type: "tool_call", callId: "r2", tool: "ro.slow", args: { id: 2 } },
              { type: "tool_call", callId: "r3", tool: "ro.slow", args: { id: 3 } },
            ],
          };
        }
        req._onChunk({ type: "text", text: "全部查完" });
        return { text: "全部查完", content: [{ type: "text", text: "全部查完" }] };
      }
    }
    const providers = new P(store);
    providers.addProvider({ kind: "openai-compat", name: "API", baseUrl: "https://fake/v1", apiKey: "k", model: "deepseek-chat", isDefault: true });
    const bot: Bot = { id: "b1", name: "助手", role: "开发", persona: "", providerId: "", petEnabled: false, createdAt: 1 };
    store.saveBot(bot);
    const rt = new BotRuntime({
      store, providers, memory: new MemorySystem(home), skills: new SkillRegistry(join(home, "skills")),
      executor: new ToolExecutor({ allowedRoots: [home] }),
    });
    let active = 0, maxConcurrent = 0;
    rt.toolRegistry().register("ro.slow", "只读慢查询", async (ctx) => {
      active++;
      maxConcurrent = Math.max(maxConcurrent, active);
      await new Promise((r) => setTimeout(r, 60));
      active--;
      return { output: `ok-${ctx.args.id}` };
    }, { readOnly: true });

    const r = await rt.handleStream({ bot, from: "user", text: "并行查三个", sessionId: "s-par" }, { onBlock: () => {} });
    expect(maxConcurrent).toBe(3);
    expect(r.text).toBe("全部查完");
  });

  test("shouldActionGround 精准过滤日常长回复，仅拦截空口动作完成声明", () => {
    expect(shouldActionGround("好的", [], [])).toBe(false);
    expect(shouldActionGround("今天上海天气晴朗微风，昼夜温差较大，建议白天穿薄衬衫，晚上外出带一件轻薄风衣会更舒适。", [], [])).toBe(false);
    expect(shouldActionGround("React 和 Vue 的主要区别在于响应式实现方式、模板语法以及生态演进方向，你可以按团队习惯选择。", [], [])).toBe(false);
    expect(shouldActionGround("已经在 Cursor 里把登录逻辑改好了，你刷新看看。", [], [])).toBe(true);
    expect(shouldActionGround("已写入 README.md 并同步发到群里了。", [], [])).toBe(true);
  });

  test("hasNativeReasoning 识别自带推理能力的现代模型", () => {
    const p = (model: string): Provider => ({ id: "p", kind: "openai-compat", name: "p", isDefault: true, createdAt: 0, model });
    expect(hasNativeReasoning(p("deepseek-reasoner"))).toBe(true);
    expect(hasNativeReasoning(p("claude-sonnet-4"))).toBe(true);
    expect(hasNativeReasoning(p("gemini-2.5-pro"))).toBe(true);
    expect(hasNativeReasoning(p("grok-4"))).toBe(true);
    expect(hasNativeReasoning(p("o3-mini"))).toBe(true);
    expect(hasNativeReasoning(p("deepseek-chat"))).toBe(false);
    expect(hasNativeReasoning(p("gpt-4o"))).toBe(false);
  });

  test("fs.edit 唯一匹配防误改；replaceAll=true 允许全量替换", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cap-edit-"));
    const file = join(dir, "dup.ts");
    writeFileSync(file, "const a = 1;\nconst b = 1;\n");
    const ex = new ToolExecutor({ allowedRoots: [dir] });

    const amb = await ex.run("fs.edit", { path: file, old: "= 1;", new: "= 2;", writeRoots: [dir] });
    expect(amb.ok).toBe(false);
    expect(amb.output).toContain("2 处");
    expect(readFileSync(file, "utf8")).toBe("const a = 1;\nconst b = 1;\n");

    const all = await ex.run("fs.edit", { path: file, old: "= 1;", new: "= 2;", replaceAll: true, writeRoots: [dir] });
    expect(all.ok).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("const a = 2;\nconst b = 2;\n");
  });

  test("fs.search 支持大小写忽略与正则；bash.run 支持 cwd 且大输出不杀进程", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cap-search-"));
    const sub = join(dir, "sub");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "code.ts"), "export function FetchUserById() { return 42; }\n");
    const ex = new ToolExecutor({ allowedRoots: [dir], maxOutputBytes: 4000 });

    const s1 = await ex.run("fs.search", { path: dir, query: "fetchuserbyid" });
    expect(s1.ok).toBe(true);
    expect(s1.output).toContain("code.ts");

    const s2 = await ex.run("fs.search", { path: dir, query: "Fetch.*ById", regex: true });
    expect(s2.ok).toBe(true);
    expect(s2.output).toContain("FetchUserById");

    // bash.run 支持 cwd
    const cwdRes = await ex.run("bash.run", { command: "pwd", cwd: sub });
    expect(cwdRes.ok).toBe(true);
    expect(cwdRes.output).toContain("sub");

    // 大输出不 SIGKILL，保留开头与结尾窗口
    const bigRes = await ex.run("bash.run", { command: `node -e 'console.log("START_MARK"); for (let i=0;i<2000;i++) console.log("line_"+i+"_"+ "x".repeat(40)); console.log("END_MARK")'` });
    expect(bigRes.ok).toBe(true);
    expect(bigRes.output).toContain("START_MARK");
    expect(bigRes.output).toContain("END_MARK");
    expect(bigRes.output).toContain("中间省略");
  });

  test("web-search 配置解析与 readableText 主干提取 / SPA 检测", () => {
    const cfg = resolveSearchConfig({ tavilyKey: "tvly-test", searxngUrl: "https://sx.example" });
    expect(cfg.tavilyKey).toBe("tvly-test");
    expect(cfg.searxngUrl).toBe("https://sx.example");

    const article = readableText("<html><head><title>文档</title></head><body><nav>导航杂项</nav><main><h1>标题</h1><p>核心正文段落超过很多字……" + "内容".repeat(220) + "</p></main><footer>版权</footer></body></html>");
    expect(article.text).toContain("# 标题");
    expect(article.text).not.toContain("导航杂项");
    expect(article.spaHint).toBeUndefined();

    const spa = readableText('<html><head><title>App</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
    expect(spa.spaHint).toBe(true);
  });

  test("browser.screenshot 返回可视截屏图片块", async () => {
    const host: BrowserHost = {
      partitionOf: (id) => `persist:${id}`,
      open: async (_id, url) => ({ ok: true, url: url || "https://example.com", title: "Example" }),
      goto: async (_id, url) => ({ ok: true, url, title: "Example" }),
      snapshot: async () => ({ ok: true, snapshot: { url: "https://example.com", title: "Example", text: "", refs: {} } }),
      click: async () => ({ ok: true, detail: "ok" }),
      type: async () => ({ ok: true, detail: "ok" }),
      keys: async () => ({ ok: true, detail: "ok" }),
      read: async () => ({ ok: true, result: { url: "https://example.com", title: "Example", text: "hi" } }),
      screenshot: async () => ({ ok: true, dataUrl: "data:image/jpeg;base64,AAAA", url: "https://example.com", title: "Example" }),
      stop: async () => {},
    };
    const p = new BrowserPresence(host);
    await p.open("b1", "https://example.com");
    const shot = await p.screenshot("b1");
    expect(shot.ok).toBe(true);
    if (shot.ok) expect(shot.dataUrl).toStartWith("data:image/jpeg;base64,");
  });

  test("MCP Server 级通配授权：允许整个 mcp:<server> 后不再逐个工具弹窗", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cap-mcp-"));
    const c = new ConsentCenter(dir);
    let asked = 0;
    c.decider = async () => { asked++; return "allow-command" as const; };
    const r1 = await c.request("b1", "mcp:github/list_issues", "查 issues", { suggestAllowRule: "mcp:github" });
    expect(r1.granted).toBe(true);
    expect(asked).toBe(1);

    const r2 = await c.request("b1", "mcp:github/get_pr", "查 PR", { suggestAllowRule: "mcp:github" });
    expect(r2.granted).toBe(true);
    expect(asked).toBe(1);
  });

  test("MemorySystem 中文双字 bigram 模糊召回提升", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cap-mem-"));
    const m = new MemorySystem(dir);
    m.add("b1", { kind: "fact", content: "用户每天早上九点习惯喝一杯冰美式咖啡" });
    m.add("b1", { kind: "fact", content: "测试服务器部署在东京区域" });
    const hits = await m.retrieve("b1", "他早上喝什么咖啡", 2);
    expect(hits[0]?.content).toContain("冰美式咖啡");
  });
});
