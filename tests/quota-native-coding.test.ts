import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SmartRouter, classifyCircuitFailure } from "../core/smart-router";
import { ToolExecutor } from "../core/tool-executor";
import { ToolRegistry, toDynamicMcpFnName } from "../core/tool-registry";
import { buildOpencodeSdkConfig } from "../core/upstream-sdk-runner";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { BotRuntime } from "../core/bot-runtime";
import { ConsentCenter } from "../core/consent-center";
import { CALL_TOOL } from "../core/runtime/turn-helpers";
import type { Bot } from "../core/types";
import type { CodingAgentStatus } from "../core/coding-agents";

describe("额度感知分级熔断 · 增强原生编码 · 动态 MCP 升格 · 技能渐进披露 · SDK 桥接", () => {
  test("SmartRouter 严格区分硬额度耗尽/鉴权失效（30min 长冷却）与临时 429 限流（5min 短冷却），且 onlyHealthy 不重复挑死 CLI", () => {
    const router = new SmartRouter();
    const now = 1_000_000;

    expect(classifyCircuitFailure("Error 402: insufficient_quota / 余额不足")).toBe("quota_exhausted");
    expect(classifyCircuitFailure("401 Unauthorized: not logged in")).toBe("auth_failed");
    expect(classifyCircuitFailure("HTTP 429 Too Many Requests")).toBe("rate_limited");

    router.recordCliOutcome("codex", false, "Error: Spend Limit reached / 额度不足", now);
    router.recordCliOutcome("claude", false, "HTTP 429 rate limit exceeded", now);
    router.recordProviderOutcome("p-empty", false, "insufficient_quota: credit balance is too low", now);

    // 10 分钟后：临时 429 的 claude 已恢复，但硬额度耗尽的 codex 与 p-empty 仍在 30min 冷却中
    const after10m = now + 10 * 60_000;
    expect(router.isCliHealthy("claude", after10m)).toBe(true);
    expect(router.isCliHealthy("codex", after10m)).toBe(false);
    expect(router.getCliCircuit("codex", after10m).failureKind).toBe("quota_exhausted");
    expect(router.isProviderHealthy("p-empty", after10m)).toBe(false);
    expect(router.getProviderCircuit("p-empty", after10m).failureKind).toBe("quota_exhausted");

    // 全部 CLI 都处于熔断中时，onlyHealthy=true 返回 null，绝不反复撞死墙
    const probed: CodingAgentStatus[] = [
      { id: "codex", bin: "codex", label: "Codex", category: "flagship", installed: true, chat: true, agent: true, ready: true },
      { id: "claude", bin: "claude", label: "Claude", category: "flagship", installed: true, chat: true, agent: true, ready: true },
    ];
    const strictSel = router.selectCodingCliFromProbed(probed, { onlyHealthy: true, now: now + 60_000 });
    expect(strictSel.cli).toBeNull();
    expect(strictSel.healthyClis).toEqual([]);
  });

  test("原生 fs.edit 支持多段原子批量编辑（edits）、失败零落盘回滚与空白/缩进容错匹配", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-fs-edit-"));
    const exe = new ToolExecutor({ allowedRoots: [dir] });
    const file = join(dir, "demo.ts");
    writeFileSync(
      file,
      [
        "export function calc(a: number, b: number) {",
        "  const sum = a + b;",
        "  return sum;",
        "}",
        "",
        "export const VERSION = 'v1';",
        "",
      ].join("\n"),
      "utf8",
    );

    // 1. 多段原子编辑 + 缩进容错
    const okRes = await exe.run("fs.edit", {
      path: file,
      writeRoots: [dir],
      edits: [
        { old: "    const sum = a + b;\n    return sum;", new: "    const sum = a + b + 1;\n    return sum;" },
        { old: "export const VERSION = 'v1';", new: "export const VERSION = 'v2';" },
      ],
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.output).toContain("批量编辑");
    const after = readFileSync(file, "utf8");
    expect(after).toContain("  const sum = a + b + 1;\n  return sum;");
    expect(after).toContain("export const VERSION = 'v2';");

    // 2. 原子回滚：第 2 段匹配失败时，第 1 段修改绝不写入磁盘
    const failRes = await exe.run("fs.edit", {
      path: file,
      writeRoots: [dir],
      edits: [
        { old: "export const VERSION = 'v2';", new: "export const VERSION = 'v3';" },
        { old: "NON_EXISTENT_SNIPPET_XYZ", new: "BOOM" },
      ],
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.output).toContain("文件未改动");
    expect(readFileSync(file, "utf8")).toContain("export const VERSION = 'v2';");
  });

  test("runSkill 严格走渐进披露完整手册加载，绝不因正文含 git/curl/ls 示例行而截胡吞掉 SOP", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-skill-pd-"));
    const store = new Store(home);
    const providers = new ProviderCenter(store);
    const memory = new MemorySystem(home);
    const skills = new SkillRegistry(join(home, "skills"));
    const executor = new ToolExecutor({ allowedRoots: [home] }, undefined, memory);

    skills.save({
      key: "release-sop",
      name: "发布巡检手册",
      description: "代码发布前检查规范",
      body: [
        "## 工作步骤",
        "1. 先核对变更清单并检查分支状态：",
        "git status",
        "echo should-not-hijack-body",
        "2. 完整核验关键指标并生成中文发布报告。",
      ].join("\n"),
    });

    const bot: Bot = { id: "b1", name: "研发助手", role: "全栈开发", persona: "", providerId: "", petEnabled: false, createdAt: Date.now() };
    store.saveBot(bot);
    const rt = new BotRuntime({ store, providers, memory, skills, executor });

    const out = await (rt as any).runSkill(bot, "release-sop", { env: "prod" }, "帮我按规范做发布巡检");
    expect(out.output).toContain("完整操作手册已加载");
    expect(out.output).toContain("完整核验关键指标并生成中文发布报告");
    expect(out.output).toContain("git status");
    store.close();
  });

  test("ToolRegistry 支持动态 MCP 原生 JSON Schema 升格与反查回 mcp:<server>/<tool>", () => {
    const reg = new ToolRegistry();
    const fnName = toDynamicMcpFnName("codebase-memory", "search_graph");
    expect(fnName).toBe("mcp__codebase-memory__search_graph");

    const nativeList = reg.nativeTools(CALL_TOOL, undefined, [
      {
        toolName: "mcp:codebase-memory/search_graph",
        fnName,
        description: "[MCP:codebase-memory] 按模式检索代码图谱节点",
        inputSchema: {
          type: "object",
          properties: { name_pattern: { type: "string" } },
          required: ["name_pattern"],
        },
      },
    ]);

    expect(nativeList[0]?.name).toBe("call_tool");
    const promoted = nativeList.find((t) => t.name === fnName);
    expect(promoted).toBeDefined();
    expect((promoted?.inputSchema as any)?.required).toEqual(["name_pattern"]);
    expect(reg.resolveNativeName(fnName)).toBe("mcp:codebase-memory/search_graph");
  });

  test("OpenCode SDK 配置自动桥接宿主 MCP Servers，且在 AirGap 离线模式下拦截外部远程 MCP", () => {
    const online = buildOpencodeSdkConfig({
      provider: { baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-test", model: "deepseek-chat" },
      mcpServers: [
        { id: "graph", command: "codebase-memory-mcp", args: ["--stdio"], env: { LOG_LEVEL: "info" }, enabled: true },
        { id: "linear", url: "https://mcp.linear.app/sse", headers: { Authorization: "Bearer tok" }, enabled: true },
        { id: "local-http", url: "http://127.0.0.1:8787/mcp", enabled: true },
        { id: "disabled-srv", command: "foo", enabled: false },
      ],
    });
    expect(online.config.mcp?.graph).toEqual({
      type: "local",
      command: ["codebase-memory-mcp", "--stdio"],
      environment: { LOG_LEVEL: "info" },
      enabled: true,
    });
    expect(online.config.mcp?.linear).toEqual({
      type: "remote",
      url: "https://mcp.linear.app/sse",
      headers: { Authorization: "Bearer tok" },
      enabled: true,
    });
    expect(online.config.mcp?.["disabled-srv"]).toBeUndefined();

    // 离线隐私模式：保留 local stdio 与本机 127.0.0.1，拦截外网远程 MCP
    const airGap = buildOpencodeSdkConfig({
      provider: { baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder:14b" },
      airGap: true,
      mcpServers: [
        { id: "graph", command: "codebase-memory-mcp", enabled: true },
        { id: "linear", url: "https://mcp.linear.app/sse", enabled: true },
        { id: "local-http", url: "http://127.0.0.1:8787/mcp", enabled: true },
      ],
    });
    expect(airGap.config.mcp?.graph).toBeDefined();
    expect(airGap.config.mcp?.["local-http"]).toBeDefined();
    expect(airGap.config.mcp?.linear).toBeUndefined();
  });

  test("所有外部 API 供应商均额度耗尽且无健康 CLI 时，runCodingJob 零空转立即输出原生接管指令", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-quota-takeover-"));
    const proj = mkdtempSync(join(tmpdir(), "harness-proj-takeover-"));
    const store = new Store(home);
    const providers = new ProviderCenter(store);
    const p1 = providers.addProvider({
      kind: "openai-compat",
      name: "DeepSeek-Empty",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-empty",
      model: "deepseek-chat",
      isDefault: true,
    });
    const router = new SmartRouter();
    // 模拟唯一 API 供应商额度耗尽 + 所有常见 CLI 均额度耗尽
    router.recordProviderOutcome(p1.id, false, "402 insufficient_quota: 余额不足");
    for (const cli of ["claude", "codex", "cursor", "agy", "gemini", "opencode", "amp", "aider", "qwen", "cline", "kiro", "goose", "copilot", "auggie", "droid"] as const) {
      router.recordCliOutcome(cli, false, "Spend Limit reached / 额度耗尽");
    }

    const bot: Bot = {
      id: "b-code",
      name: "研发助手",
      role: "全栈研发",
      persona: "",
      providerId: p1.id,
      agentCwd: proj,
      petEnabled: false,
      createdAt: Date.now(),
    };
    store.saveBot(bot);
    const consent = new ConsentCenter(home);
    const rt = new BotRuntime({
      store,
      providers,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
      consent,
      smartRouter: router,
      harnessHome: home,
    });

    const res = await rt.runCodingJob(bot, { task: "修改 src/a.ts 修复空指针", cwd: proj }, { sources: [] });
    expect(res.ok).toBe(false);
    expect(res.output).toContain("CODING_ENGINE_FALLBACK_TO_NATIVE");
    expect(res.output).toContain("不要再重复调用 cli.agent");
    expect(res.output).toContain("fs.edit");
    store.close();
  });
});
