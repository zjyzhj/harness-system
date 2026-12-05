import { describe, expect, test } from "bun:test";
import { applyStreamBlockToDraft, createEmptyStreamDraft } from "../app/renderer-v2/src/lib/streamDraft";

describe("流式消息稳定性：多轮保序、局部撤回与字段兼容", () => {
  test("多轮 text → tool_call → text 严格保持真实块顺序，不拼成一坨也不重排", () => {
    let draft = createEmptyStreamDraft("s1", "bot-arch");
    draft = applyStreamBlockToDraft(draft, { type: "thinking", text: "先分析目录" });
    draft = applyStreamBlockToDraft(draft, { type: "thinking", text: "结构。" });
    draft = applyStreamBlockToDraft(draft, { type: "text", text: "我先检查一下" });
    draft = applyStreamBlockToDraft(draft, { type: "text", text: "运行环境。" });
    draft = applyStreamBlockToDraft(draft, {
      type: "tool_call",
      callId: "c1",
      tool: "fs.list",
      args: { path: "/tmp/demo" },
      status: "running",
      summary: "列出 /tmp/demo",
    });
    draft = applyStreamBlockToDraft(draft, {
      type: "tool_call",
      callId: "c1",
      tool: "fs.list",
      args: { path: "/tmp/demo" },
      status: "ok",
      result: "a.ts\nb.ts",
    });
    draft = applyStreamBlockToDraft(draft, { type: "text", text: "已经检查完毕。" });

    expect(draft.blocks.length).toBe(4);
    expect(draft.blocks[0]).toEqual({ type: "thinking", text: "先分析目录结构。" });
    expect(draft.blocks[1]).toEqual({ type: "text", text: "我先检查一下运行环境。" });
    expect(draft.blocks[2]).toMatchObject({
      type: "tool_call",
      callId: "c1",
      tool: "fs.list",
      status: "ok",
      summary: "列出 /tmp/demo",
      result: "a.ts\nb.ts",
      output: "a.ts\nb.ts",
    });
    expect(draft.blocks[3]).toEqual({ type: "text", text: "已经检查完毕。" });
  });

  test("retract 只撤回当前轮次尾部草稿正文，绝不抹除前面轮次已经出现的内容", () => {
    let draft = createEmptyStreamDraft("s2", "bot-arch");
    draft = applyStreamBlockToDraft(draft, { type: "text", text: "第一轮旁白：开始构建。" });
    draft = applyStreamBlockToDraft(draft, {
      type: "tool_call",
      callId: "c1",
      tool: "shell.exec",
      status: "ok",
      result: "BUILD SUCCEEDED",
    });
    // 第二轮输出了带截断的文本，随后被 retract 撤回
    draft = applyStreamBlockToDraft(draft, { type: "text", text: "准备执行下一步 ```tool" });
    draft = applyStreamBlockToDraft(draft, { type: "retract" });
    draft = applyStreamBlockToDraft(draft, { type: "text", text: "准备执行下一步。" });

    expect(draft.blocks.length).toBe(3);
    expect(draft.blocks[0]).toEqual({ type: "text", text: "第一轮旁白：开始构建。" });
    expect(draft.blocks[1]).toMatchObject({ type: "tool_call", callId: "c1" });
    expect(draft.blocks[2]).toEqual({ type: "text", text: "准备执行下一步。" });
  });
});
