import { describe, expect, test, afterEach } from "bun:test";
import {
  applyCodingCliPrefs,
  buildCodingAgentArgs,
  cliAgentToolDescription,
  expandArgsTemplate,
  formatCodingAgentsPromptLine,
  getCodingAgent,
  invalidateCodingAgentsCache,
  listCodingAgentBackends,
  parseCodingAgentId,
  registerCodingAgent,
  resetCodingAgentExtrasForTests,
  splitCliArgs,
} from "../core/coding-agents";
import { agentCliArgs } from "../core/cli-agent";
import { cliArgs, parseStreamLine, streamCliArgs } from "../core/adapters/cli";
import { parseAgentOutput } from "../core/coding-thread";

afterEach(() => {
  resetCodingAgentExtrasForTests();
  invalidateCodingAgentsCache();
});

describe("coding-agents 注册表", () => {
  test("内置含可派工三家，参数与 cli-agent 一致", () => {
    const ids = listCodingAgentBackends().filter((b) => b.agent).map((b) => b.id);
    expect(ids).toContain("cursor");
    expect(ids).toContain("claude");
    expect(ids).toContain("codex");
    const c = buildCodingAgentArgs("cursor", "fix", "/repo");
    expect(c).toEqual(agentCliArgs("cursor", "fix", "/repo"));
    expect(c).toContain("--force");
  });

  test("registerCodingAgent 扩展后 parse / 工具说明跟上", () => {
    registerCodingAgent({
      id: "demo-agent",
      bin: "demo-agent-bin",
      label: "Demo",
      chat: false,
      agent: true,
      order: 5,
      buildAgentArgs: (p, cwd) => ["--cwd", cwd, p],
    });
    expect(parseCodingAgentId("demo-agent")).toBe("demo-agent");
    expect(buildCodingAgentArgs("demo-agent", "hi", "/x")).toEqual(["--cwd", "/x", "hi"]);
    const desc = cliAgentToolDescription([]);
    expect(desc).toContain("demo-agent");
  });

  test("提示词在无快照时不背死名单", () => {
    const line = formatCodingAgentsPromptLine([]);
    expect(line).toMatch(/尚未探测|实时探测/);
  });

  test("format 区分可派工 / 未就绪", () => {
    const line = formatCodingAgentsPromptLine([
      { id: "cursor", bin: "cursor-agent", label: "Cursor", installed: true, agent: true, chat: true, ready: true, version: "1.0" },
      { id: "claude", bin: "claude", label: "Claude", installed: true, agent: true, chat: true, ready: false, account: "未登录" },
    ]);
    expect(line).toContain("可外包");
    expect(line).toContain("未就绪");
  });

  test("内置全面覆盖 15 款全球热门 Coding CLI 及完整派工/流式/对话参数", () => {
    const all = listCodingAgentBackends();
    const expectedIds = [
      "cursor", "agy", "claude", "codex", "gemini", "opencode", "qwen",
      "aider", "copilot", "amp", "cline", "kiro", "goose", "auggie", "droid",
    ];
    for (const id of expectedIds) {
      const b = getCodingAgent(id);
      expect(b).toBeDefined();
      expect(b!.agent).toBe(true);
      expect(b!.installCmd).toBeTruthy();
      const args = buildCodingAgentArgs(id, "fix bug", "/tmp/repo");
      expect(args.join(" ")).toContain("fix bug");
      const chatArgs = cliArgs(id, "hello");
      expect(chatArgs.join(" ")).toContain("hello");
    }
    expect(all.length).toBeGreaterThanOrEqual(15);

    // 验证 Gemini / Qwen 流式解析与 OpenCode JSON 输出解析
    expect(streamCliArgs("gemini", "hi", undefined, "gemini-2.5-pro")).toContain("stream-json");
    expect(parseStreamLine("gemini", JSON.stringify({ type: "message", role: "assistant", content: "你好", delta: true }), "")).toEqual({ delta: "你好" });
    expect(parseStreamLine("qwen", JSON.stringify({ type: "result", response: "完成" }), "")).toEqual({ result: "完成" });
    const oc = parseAgentOutput(
      `${JSON.stringify({ type: "text", sessionID: "ses_abc", part: { text: "已修复测试" } })}\n`,
      0,
    );
    expect(oc.sessionId).toBe("ses_abc");
    expect(oc.text).toBe("已修复测试");
  });

  test("用户配置覆盖（路径 / 附加参数）与自定义 CLI 模板展开", () => {
    expect(splitCliArgs('--model "claude-sonnet-4" --max-turns 8')).toEqual(["--model", "claude-sonnet-4", "--max-turns", "8"]);
    expect(expandArgsTemplate("run --dir {cwd} --task {prompt}", "重构路由", "/proj")).toEqual([
      "run", "--dir", "/proj", "--task", "重构路由",
    ]);

    applyCodingCliPrefs({
      defaultAgentCli: "opencode",
      overrides: {
        claude: { binOverride: "/custom/bin/claude", extraArgs: "--model opus" },
      },
      customClis: [
        {
          id: "my-coder",
          label: "自研研发代理",
          bin: "/opt/my-coder",
          argsTemplate: "exec --workspace {cwd} {prompt}",
        },
      ],
    });

    expect(getCodingAgent("claude")?.bin).toBe("/custom/bin/claude");
    const claudeArgs = buildCodingAgentArgs("claude", "hello", "/repo");
    expect(claudeArgs.slice(-3)).toEqual(["--model", "opus", "hello"]);
    expect(parseCodingAgentId("my-coder")).toBe("my-coder");
    expect(buildCodingAgentArgs("my-coder", "写单测", "/repo")).toEqual(["exec", "--workspace", "/repo", "写单测"]);
  });
});
