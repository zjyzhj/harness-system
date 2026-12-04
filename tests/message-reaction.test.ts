import { describe, expect, test } from "bun:test";
import { pendingChoice, reactionEffect, toggleReaction } from "../core/message-reaction";
import { branchMessagesBefore, branchSessionTitle } from "../core/thread-branch";

describe("消息反应（G）", () => {
  test("再点同一个取消，换一个替换", () => {
    expect(toggleReaction(undefined, "👍")).toBe("👍");
    expect(toggleReaction("👍", "👍")).toBeUndefined();
    expect(toggleReaction("👍", "❤️")).toBe("❤️");
    expect(toggleReaction("👍", "💩")).toBe("👍");
  });

  test("未答 choice：👍 继续 / 👎 停下", () => {
    const choice = pendingChoice([
      { type: "text", text: "选一个" },
      { type: "choice", id: "c1", question: "继续吗？", options: ["A", "B"] },
    ]);
    expect(choice?.id).toBe("c1");
    expect(reactionEffect({ next: "👍", choice, alreadyDelivered: false })).toEqual({
      kind: "choice", choiceId: "c1", answer: "👍 继续", sendText: "继续",
    });
    expect(reactionEffect({ next: "👎", choice, alreadyDelivered: false }).kind).toBe("choice");
    expect(reactionEffect({ next: "👍", choice, alreadyDelivered: true }).kind).toBe("noop");
  });

  test("confirm：👍 确认 / 👎 取消", () => {
    const choice = { type: "choice" as const, id: "x", question: "执行？", options: [], mode: "confirm" as const };
    const up = reactionEffect({ next: "👍", choice });
    expect(up).toMatchObject({ kind: "choice", answer: "确认" });
    const down = reactionEffect({ next: "👎", choice });
    expect(down).toMatchObject({ kind: "choice", answer: "取消" });
  });

  test("未决同意：👍 允许一次 / 👎 拒绝", () => {
    expect(reactionEffect({ next: "👍", choice: null, hasPendingConsent: true })).toEqual({
      kind: "consent", decision: "allow-once",
    });
    expect(reactionEffect({ next: "👎", choice: null, hasPendingConsent: true })).toEqual({
      kind: "consent", decision: "deny",
    });
  });

  test("其它表情是反馈；取消 👍 收回排队", () => {
    expect(reactionEffect({ next: "❤️", choice: null })).toEqual({ kind: "feedback", emoji: "❤️" });
    expect(reactionEffect({ next: undefined, prev: "👍", choice: null }).kind).toBe("cancel-queued");
  });
});

describe("消息分叉（H）", () => {
  test("截取根消息之前的历史", () => {
    const msgs = [
      { id: 1, role: "user" },
      { id: 2, role: "assistant" },
      { id: 3, role: "user" },
      { id: 4, role: "assistant" },
    ];
    const { before, root, index } = branchMessagesBefore(msgs, 3);
    expect(index).toBe(2);
    expect(root?.id).toBe(3);
    expect(before.map((m) => m.id)).toEqual([1, 2]);
  });

  test("分支标题", () => {
    expect(branchSessionTitle("  改一下方案  ")).toBe("分支 · 改一下方案");
  });
});
