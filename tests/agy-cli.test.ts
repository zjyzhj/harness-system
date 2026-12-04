import { describe, expect, test } from "bun:test";
import { CLI_BINS, builtinCliBin, resolveCliBin } from "../core/cli-bins";
import { cliArgs, parseStreamLine, streamCliArgs } from "../core/adapters/cli";
import {
  buildCodingAgentArgs,
  listCodingAgentBackends,
  parseCodingAgentId,
} from "../core/coding-agents";
import { parseAgentOutput } from "../core/coding-thread";
import { detectBrand } from "../core/app-identity";
import { agentCliArgs } from "../core/cli-agent";

describe("Antigravity (agy) CLI 接入", () => {
  test("cli-bins / coding-agents 注册 agy 且参数顺序把 -p 放末尾", () => {
    expect(CLI_BINS.agy).toBe("agy");
    expect(builtinCliBin("agy")).toBe("agy");
    expect(resolveCliBin("agy")).toContain("agy");
    expect(parseCodingAgentId("agy")).toBe("agy");

    const ids = listCodingAgentBackends().filter((b) => b.agent).map((b) => b.id);
    expect(ids).toContain("agy");

    const args = buildCodingAgentArgs("agy", "修复登录 bug", "/repo");
    expect(args).toEqual(agentCliArgs("agy", "修复登录 bug", "/repo"));
    expect(args).toContain("--dangerously-skip-permissions");
    expect(args).toContain("--output-format");
    expect(args.slice(-2)).toEqual(["-p", "修复登录 bug"]);

    const resumed = buildCodingAgentArgs("agy", "继续", "/repo", { resumeId: "conv-123" });
    expect(resumed).toContain("--resume");
    expect(resumed).toContain("conv-123");
    expect(resumed.slice(-2)).toEqual(["-p", "继续"]);
  });

  test("聊天流式与非流式参数把选项放在 -p 之前", () => {
    const s = streamCliArgs("agy", "你好", undefined, "gemini-3-pro");
    expect(s).toEqual(["--output-format", "stream-json", "--disable-slash-commands", "--model", "gemini-3-pro", "-p", "你好"]);

    const plain = cliArgs("agy", "你好", undefined, "gemini-3-pro");
    expect(plain).toEqual(["--output-format", "text", "--disable-slash-commands", "--model", "gemini-3-pro", "-p", "你好"]);
  });

  test("parseStreamLine 准确解析 agy 真实 NDJSON 流（init / step_update / result / error）", () => {
    const initLine = JSON.stringify({ event: "init", conversation_id: "9824249e-9ff4-4428-8ae2-89f2746ef0e5" });
    expect(parseStreamLine("agy", initLine, "")).toEqual({});

    const thinkLine = JSON.stringify({
      event: "step_update",
      step_update: { step_type: "thinking", thinking_delta: "先想一下" },
    });
    expect(parseStreamLine("agy", thinkLine, "")).toEqual({ thinking: "先想一下" });

    const delta1 = JSON.stringify({
      event: "step_update",
      step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "pong" },
    });
    expect(parseStreamLine("agy", delta1, "")).toEqual({ delta: "pong" });

    const doneLine = JSON.stringify({
      event: "result",
      result: { conversation_id: "9824249e-9ff4-4428-8ae2-89f2746ef0e5", status: "SUCCESS", response: "pong\n" },
    });
    expect(parseStreamLine("agy", doneLine, "pong")).toEqual({ result: "pong\n" });

    const errLine = JSON.stringify({
      event: "result",
      result: { status: "ERROR", error: "quota exceeded" },
    });
    expect(parseStreamLine("agy", errLine, "")).toEqual({ error: "quota exceeded" });
  });

  test("parseAgentOutput 从 agy JSON / stream-json 中提取 response 与 conversation_id", () => {
    const singleJson = JSON.stringify({
      conversation_id: "conv-abc",
      status: "SUCCESS",
      response: "已完成修改",
    });
    expect(parseAgentOutput(singleJson, 0)).toEqual({
      text: "已完成修改",
      sessionId: "conv-abc",
      resumeMissing: false,
    });

    const streamJson = [
      JSON.stringify({ event: "init", conversation_id: "conv-xyz" }),
      JSON.stringify({ event: "result", result: { conversation_id: "conv-xyz", status: "SUCCESS", response: "全部搞定" } }),
    ].join("\n");
    expect(parseAgentOutput(streamJson, 0)).toEqual({
      text: "全部搞定",
      sessionId: "conv-xyz",
      resumeMissing: false,
    });
  });

  test("app-identity 识别 agy / antigravity 品牌", () => {
    expect(detectBrand("/Users/me/.local/bin/agy")).toBe("agy");
    expect(detectBrand("Antigravity")).toBe("agy");
  });
});
