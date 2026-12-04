import { describe, expect, test } from "bun:test";
import { foldGroupBusy, parseHoldCommand, resolveHoldBotIds, withHeldBotIds } from "../core/group-hold";

describe("群内搁置口令（D）", () => {
  test("解析停 / 暂停 / 搁置 / 恢复", () => {
    expect(parseHoldCommand("停 @翻译")).toEqual({ kind: "hold", names: ["翻译"] });
    expect(parseHoldCommand("暂停 写作助手")).toEqual({ kind: "hold", names: ["写作助手"] });
    expect(parseHoldCommand("搁置 @甲 @乙")).toEqual({ kind: "hold", names: ["甲", "乙"] });
    expect(parseHoldCommand("恢复 @翻译")).toEqual({ kind: "resume", names: ["翻译"] });
    expect(parseHoldCommand("继续 甲、乙")).toEqual({ kind: "resume", names: ["甲", "乙"] });
    expect(parseHoldCommand("今天天气怎么样")).toBeNull();
    expect(parseHoldCommand("@翻译 你来说")).toBeNull();
  });

  test("按群成员解析名字", () => {
    const bots = [
      { id: "a", name: "翻译助手" },
      { id: "b", name: "写作" },
      { id: "c", name: "外人" },
    ];
    expect(resolveHoldBotIds(["翻译"], bots, ["a", "b"])).toEqual(["a"]);
    expect(resolveHoldBotIds(["外人"], bots, ["a", "b"])).toEqual([]);
    expect(withHeldBotIds(["a"], ["b"], true).sort()).toEqual(["a", "b"]);
    expect(withHeldBotIds(["a", "b"], ["a"], false)).toEqual(["b"]);
  });

  test("忙了…折叠中间笔记", () => {
    const { folded, hadWork, emptyFinal } = foldGroupBusy([
      { type: "thinking", text: "先查一下" },
      { type: "tool_call", text: "" },
      { type: "text", text: "结论：可以。" },
    ]);
    expect(hadWork).toBe(true);
    expect(emptyFinal).toBe(false);
    expect(folded[0]).toEqual({ type: "text", text: "忙了…" });
    expect(folded[1]).toEqual({ type: "text", text: "结论：可以。" });
  });

  test("没有最终回复标没有摘要", () => {
    const { folded, emptyFinal } = foldGroupBusy([
      { type: "tool_call" },
      { type: "text", text: "  " },
    ]);
    expect(emptyFinal).toBe(true);
    expect(folded.some((b) => b.text === "没有摘要")).toBe(true);
  });
});
