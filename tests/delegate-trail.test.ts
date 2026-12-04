import { describe, expect, test } from "bun:test";
import {
  appendDelegateStage,
  contentFromStages,
  findOpenDelegateMessage,
  foldDelegateTrailMessages,
  shouldStrikeDelegateStage,
  stagesOfDelegate,
} from "../core/delegate-trail";
import type { ChatMessage } from "../core/types";

function ev(
  id: number,
  content: string,
  delegate: NonNullable<ChatMessage["meta"]>["delegate"],
  createdAt = id * 1000,
): ChatMessage {
  return {
    id,
    sessionId: "s1",
    from: "system",
    to: "user",
    role: "assistant",
    kind: "event",
    content,
    createdAt,
    meta: { delegate },
  };
}

describe("delegate-trail", () => {
  test("append stages sent → cancelled → replied", () => {
    const a = appendDelegateStage(null, { to: "Kairos", phase: "sent", text: "已交给 Kairos", runId: "r1", at: 1 });
    expect(a.delegate.stages).toHaveLength(1);
    const msg = ev(1, a.content, a.delegate, 1);
    const b = appendDelegateStage(msg, { to: "Kairos", phase: "cancelled", text: "Kairos 已取消", at: 2 });
    expect(b.delegate.phase).toBe("cancelled");
    expect(b.delegate.stages).toHaveLength(2);
    const msg2 = ev(1, b.content, b.delegate, 1);
    const c = appendDelegateStage(msg2, { to: "Kairos", phase: "replied", text: "Kairos 回复了", at: 3 });
    expect(c.delegate.phase).toBe("replied");
    expect(c.delegate.stages?.map((s) => s.phase)).toEqual(["sent", "cancelled", "replied"]);
    expect(contentFromStages(c.delegate.stages!)).toContain("已交给 Kairos");
  });

  test("findOpenDelegateMessage skips closed runs", () => {
    const msgs = [
      ev(1, "已交给 A", { to: "A", phase: "sent" }),
      ev(2, "A 回复了", { to: "A", phase: "replied" }),
      ev(3, "已交给 B", { to: "B", phase: "cancelled" }),
    ];
    expect(findOpenDelegateMessage(msgs, "A")).toBeNull();
    expect(findOpenDelegateMessage(msgs, "B")?.id).toBe(3);
  });

  test("fold merges legacy scattered events", () => {
    const msgs = [
      ev(1, "已交给 Kairos", { to: "Kairos", phase: "sent" }),
      ev(2, "Kairos 已取消", { to: "Kairos", phase: "cancelled" }),
      ev(3, "Kairos 已取消: Stopped by user", { to: "Kairos", phase: "cancelled" }),
      ev(4, "Kairos 回复了", { to: "Kairos", phase: "replied" }),
      ev(5, "别的", { to: "Other", phase: "sent" }),
    ];
    const folded = foldDelegateTrailMessages(msgs);
    expect(folded).toHaveLength(2);
    expect(folded[0].meta?.delegate?.stages?.map((s) => s.phase)).toEqual([
      "sent",
      "cancelled",
      "cancelled",
      "replied",
    ]);
    expect(folded[0].id).toBe(1);
    expect(folded[1].meta?.delegate?.to).toBe("Other");
  });

  test("shouldStrikeDelegateStage only for superseded cancels", () => {
    const stages = [
      { phase: "sent" as const, text: "已交给 K", at: 1 },
      { phase: "cancelled" as const, text: "K 已取消", at: 2 },
      { phase: "cancelled" as const, text: "K 已取消 2", at: 3 },
      { phase: "replied" as const, text: "K 回复了", at: 4 },
    ];
    expect(shouldStrikeDelegateStage(stages[1], stages, 1)).toBe(true);
    expect(shouldStrikeDelegateStage(stages[2], stages, 2)).toBe(true);
    expect(shouldStrikeDelegateStage(stages[3], stages, 3)).toBe(false);

    const onlyCancel = [
      { phase: "sent" as const, text: "已交给 K", at: 1 },
      { phase: "cancelled" as const, text: "K 已取消", at: 2 },
    ];
    expect(shouldStrikeDelegateStage(onlyCancel[1], onlyCancel, 1)).toBe(false);
  });

  test("stagesOfDelegate falls back to single content line", () => {
    const m = ev(1, "已交给 X", { to: "X", phase: "sent" });
    expect(stagesOfDelegate(m)).toEqual([{ phase: "sent", text: "已交给 X", at: 1000 }]);
  });
});
