import { describe, expect, test } from "bun:test";
import { formatCliError, parseStreamLine, streamCliArgs } from "../core/adapters/cli";

describe("cursor stream-json 解析", () => {
  test("stream-partial-output 碎片增量要逐片追加，不能丢掉", () => {
    const frags = ["春天", "是", "万物", "复苏", "的", "季节", "。"];
    let acc = "";
    const deltas: string[] = [];
    for (const f of frags) {
      const line = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: f }] } });
      const r = parseStreamLine("cursor", line, acc);
      expect(r.delta).toBe(f);
      acc += r.delta!;
      deltas.push(r.delta!);
    }
    expect(acc).toBe("春天是万物复苏的季节。");
    expect(deltas).toEqual(frags);
  });

  test("全文快照只取相对 acc 的后缀", () => {
    let acc = "春天";
    const line = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "春天是万物复苏的季节。" }] } });
    const r = parseStreamLine("cursor", line, acc);
    expect(r.delta).toBe("是万物复苏的季节。");
  });

  test("完整重发与更短回退快照要跳过", () => {
    const acc = "春天是万物复苏的季节。";
    expect(parseStreamLine("cursor", JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: acc }] } }), acc)).toEqual({});
    expect(parseStreamLine("cursor", JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "春天" }] } }), acc)).toEqual({});
  });

  test("只有工具调用、没有正文时标 toolUse，不假装有增量", () => {
    const line = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Shell", input: {} }] } });
    expect(parseStreamLine("cursor", line, "先写一句")).toEqual({ toolUse: true });
  });

  test("thinking delta 单独返回", () => {
    const r = parseStreamLine("cursor", JSON.stringify({ type: "thinking", subtype: "delta", text: "正在构思" }), "");
    expect(r).toEqual({ thinking: "正在构思" });
  });

  test("codex / opencode / claude 全外部 CLI 实时流式思考与正文增量解析", () => {
    // 1. codex JSONL 实时流
    expect(streamCliArgs("codex", "你好", undefined, "gpt-5.2-codex")).toContain("--json");
    expect(
      parseStreamLine(
        "codex",
        JSON.stringify({ type: "item.completed", item: { type: "reasoning", text: "正在分析架构" } }),
        "",
      ),
    ).toEqual({ thinking: "正在分析架构" });
    expect(
      parseStreamLine(
        "codex",
        JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "已完成分析" } }),
        "",
      ),
    ).toEqual({ delta: "已完成分析" });
    expect(parseStreamLine("codex", JSON.stringify({ type: "turn.completed" }), "已完成分析")).toEqual({
      result: "已完成分析",
    });

    // 2. opencode JSONL 实时流
    expect(streamCliArgs("opencode", "你好", undefined, "openai/gpt-4.1")).toContain("json");
    expect(
      parseStreamLine("opencode", JSON.stringify({ type: "reasoning", part: { text: "先排查依赖" } }), ""),
    ).toEqual({ thinking: "先排查依赖" });
    expect(parseStreamLine("opencode", JSON.stringify({ type: "text", part: { text: "修复完毕" } }), "")).toEqual({
      delta: "修复完毕",
    });

    // 3. claude thinking_delta + text_delta + assistant 兜底
    expect(
      parseStreamLine(
        "claude",
        JSON.stringify({
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "推演边界条件" } },
        }),
        "",
      ),
    ).toEqual({ thinking: "推演边界条件" });
    expect(
      parseStreamLine(
        "claude",
        JSON.stringify({
          type: "assistant",
          message: { content: [{ type: "text", text: "兜底完整回答" }] },
        }),
        "",
      ),
    ).toEqual({ delta: "兜底完整回答" });

    // 4. 外部 CLI 报错友好中文指引
    expect(formatCliError("claude", 1, "Not logged in")).toContain("claude login");
    expect(formatCliError("agy", 1, "request timed out")).toContain("TUN");
  });
});
