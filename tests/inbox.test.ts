import { describe, expect, test } from "bun:test";
import { buildInbox, choiceExpiry, infoItemsFromMessages, needsCount, pendingChoiceItems, waitingRunItems } from "../core/inbox";
import type { ChatMessage } from "../core/types";

const msg = (partial: Partial<ChatMessage> & Pick<ChatMessage, "sessionId" | "content">): ChatMessage => ({
  from: "bot",
  to: "user",
  role: "assistant",
  kind: "chat",
  createdAt: Date.now(),
  id: partial.id ?? 1,
  ...partial,
});

describe("inbox", () => {
  test("pending choice and confirm become needs", () => {
    const open = msg({
      sessionId: "s1",
      id: 10,
      from: "b1",
      to: "user",
      content: [
        { type: "text", text: "请选" },
        { type: "choice", id: "c1", question: "发邮件吗？", options: ["是", "否"], mode: "confirm" },
      ],
    });
    const answered = msg({
      sessionId: "s1",
      id: 9,
      from: "b1",
      to: "user",
      createdAt: (open.createdAt || Date.now()) - 1000,
      content: [{ type: "choice", id: "c2", question: "颜色", options: ["红", "蓝"], answer: "红" }],
    });
    // 已答不影响；仅当前未答且其后无新消息
    const items = pendingChoiceItems([answered, open]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("confirm");
    expect(items[0].id).toBe("msg:s1:10:1");
    expect(items[0].botId).toBe("b1");
    expect(items[0].choiceId).toBe("c1");
  });

  test("consents merge; done moves info", () => {
    const inbox = buildInbox({
      consents: [{ id: "c-1", botId: "b1", botName: "助手", description: "跑 shell", sessionId: "s1", capLabel: "命令" }],
      messagesBySession: [],
      infoItems: [
        { id: "info-1", tab: "info", kind: "brief", botId: "b1", sessionId: "s1", title: "晨间简报", preview: "…", at: 1 },
        { id: "info-2", tab: "info", kind: "routine-result", botId: "b1", sessionId: "s1", title: "例行", preview: "ok", at: 2 },
      ],
      doneIds: ["info-1"],
    });
    expect(inbox.needs).toHaveLength(1);
    expect(inbox.needs[0].consentId).toBe("c-1");
    expect(needsCount(inbox)).toBe(1);
    expect(inbox.info.map((x) => x.id)).toEqual(["info-2"]);
    expect(inbox.done.map((x) => x.id)).toEqual(["info-1"]);
  });

  test("infoItemsFromMessages indexes routine results and skips quiet", () => {
    const items = infoItemsFromMessages([
      msg({
        sessionId: "s1",
        id: 1,
        kind: "event",
        from: "system",
        content: "⏰ 例行「日报」已跑完",
        meta: { scheduled: "日报" },
      }),
      msg({
        sessionId: "sched-1",
        id: 2,
        kind: "event",
        from: "system",
        content: "例行「日报」没有新内容",
        meta: { scheduled: "日报", quiet: true },
      }),
      msg({
        sessionId: "s1",
        id: 3,
        kind: "event",
        from: "system",
        content: "❌ 例行「周报」失败：超时",
        meta: { scheduled: "周报" },
      }),
    ], "b1");
    expect(items.map((x) => x.kind)).toEqual(["routine-result", "notice"]);
    expect(items[0].title).toContain("日报");
    expect(items[1].title).toContain("失败");
  });

  test("waitingRunItems become extra needs", () => {
    const inbox = buildInbox({
      consents: [],
      messagesBySession: [],
      extraNeeds: waitingRunItems([{ botId: "b1", botName: "助手", sessionId: "s-wait", title: "等待你确认" }]),
    });
    expect(inbox.needs).toHaveLength(1);
    expect(inbox.needs[0].kind).toBe("routine-wait");
    expect(inbox.needs[0].id).toBe("wait:s-wait");
    expect(inbox.needs[0].title).toBe("等你");
    expect(inbox.needs[0].preview).toBe("助手 · 等你");
  });

  test("choice expires when session continued or past TTL", () => {
    const open = msg({
      sessionId: "s1",
      id: 10,
      from: "b1",
      createdAt: Date.now() - 1000,
      content: [{ type: "choice", id: "c1", question: "选？", options: ["A", "B"] }],
    });
    const later = msg({
      sessionId: "s1",
      id: 11,
      from: "user",
      role: "user",
      createdAt: Date.now(),
      content: "继续聊",
    });
    expect(choiceExpiry(open, [open, later]).reason).toBe("continued");
    expect(pendingChoiceItems([open, later])).toHaveLength(0);
    expect(pendingChoiceItems([open])).toHaveLength(1);
    const consent = msg({
      sessionId: "s1",
      id: 12,
      from: "system",
      role: "assistant",
      kind: "event",
      createdAt: Date.now(),
      content: "🔐 你批准了一次 截图助手 执行 echo",
    });
    expect(choiceExpiry(open, [open, consent]).expired).toBe(false);
    expect(pendingChoiceItems([open, consent])).toHaveLength(1);

    const old = msg({
      sessionId: "s1",
      id: 20,
      from: "b1",
      createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
      content: [{ type: "choice", id: "c2", question: "旧问？", options: ["是"] }],
    });
    expect(choiceExpiry(old, [old]).reason).toBe("ttl");
    expect(pendingChoiceItems([old])).toHaveLength(0);
  });
});
