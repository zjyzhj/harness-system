import { describe, expect, test } from "bun:test";
import QRCode from "qrcode";
import { PairStore, sanitizePairPayload } from "../core/pair-session";
import { PairServer } from "../core/pair-server";

describe("pair-session & pair-server R v2", () => {
  test("创建 / 认证 / 吊销 / 清理历史", () => {
    const store = new PairStore();
    const c1 = store.create("我的 iPhone", "http://192.168.1.8:58082");
    const c2 = store.create("我的 iPad", "http://192.168.1.8:58082");
    expect(c1.id).not.toBe(c2.id);
    expect(c1.pairUrl).toContain("t=");
    expect(store.authenticate(c1.token)?.id).toBe(c1.id);
    expect(store.revoke(c1.id)).toBe(true);
    expect(store.authenticate(c1.token)).toBe(null);
    expect(store.list().filter((x) => x.active).length).toBe(1);
    expect(store.pruneRevoked()).toBe(1);
    expect(store.list().length).toBe(1);
  });

  test("sanitize 去掉密钥与游标", () => {
    const clean = sanitizePairPayload({
      id: "s1",
      text: "hello",
      apiKey: "sk",
      resumeCursor: "abc",
      nested: { secret: "x", ok: 1 },
    });
    expect(clean.text).toBe("hello");
    expect((clean as any).apiKey).toBeUndefined();
    expect((clean as any).resumeCursor).toBeUndefined();
    expect((clean as any).nested.secret).toBeUndefined();
    expect((clean as any).nested.ok).toBe(1);
  });

  test("离线生成配对二维码 PNG DataURL", async () => {
    const qr = await QRCode.toDataURL("http://192.168.111.133:58082/pair?t=testToken123", {
      width: 220,
      margin: 2,
    });
    expect(qr.startsWith("data:image/png;base64,")).toBe(true);
    expect(qr.length).toBeGreaterThan(200);
  });

  test("PairServer 真实 HTTP 鉴权、手机端 H5、看板验收、新建会话与发消息闭环", async () => {
    const store = new PairStore();
    const reviews: Array<{ id: string; decision: string; note?: string }> = [];
    const sent: Array<{ botId: string; sessionId: string; text: string }> = [];

    const srv = new PairServer(store, {
      listInbox: () => ({ needs: [{ id: "n1", title: "审批 bash.run", consentId: "c1" }], info: [], done: [] }),
      listBots: () => [{ id: "b1", name: "代码执行手", section: "工程部", state: "idle", apiKey: "SHOULD_STRIP" }],
      listThreads: () => [{ id: "t1", title: "既有对话", runState: "idle" }],
      listMessages: () => [{ id: 1, role: "assistant", content: "你好", secret: "SHOULD_STRIP" }],
      respondConsent: (id, decision) => ({ ok: true, id, decision }),
      createThread: (botId, title) => ({ id: `th_${botId}`, title: title || "新对话" }),
      listBoard: () => ({
        issues: [{ id: "ISS-1", title: "修复网关", status: "in_review", priority: "high", assigneeName: "代码执行手" }],
      }),
      reviewIssue: (id, decision, note) => {
        reviews.push({ id, decision, note });
        return { ok: true };
      },
      sendChat: async (botId, sessionId, text) => {
        sent.push({ botId, sessionId, text });
        return { ok: true };
      },
    });

    const { port } = await srv.start("127.0.0.1", 0);
    try {
      const base = `http://127.0.0.1:${port}`;
      const pair = store.create("iPhone 16 Pro", base);

      // 1) 手机打开 /pair 页面
      const htmlRes = await fetch(pair.pairUrl);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain("任务看板");
      expect(html).toContain("新建对话");

      const authHeaders = { Authorization: `Bearer ${pair.token}`, "Content-Type": "application/json" };

      // 2) /api/bots 响应自动脱敏 apiKey
      const botsRes = await (await fetch(`${base}/api/bots`, { headers: authHeaders })).json();
      expect(botsRes[0].name).toBe("代码执行手");
      expect(botsRes[0].apiKey).toBeUndefined();

      // 3) /api/board & /api/board/review 看板查看与验收
      const boardRes = await (await fetch(`${base}/api/board`, { headers: authHeaders })).json();
      expect(boardRes.issues[0].id).toBe("ISS-1");
      const revRes = await fetch(`${base}/api/board/review`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ id: "ISS-1", decision: "approve" }),
      });
      expect(revRes.status).toBe(200);
      expect(reviews).toEqual([{ id: "ISS-1", decision: "approve", note: undefined }]);

      // 4) /api/threads/new 新建对话 + /api/chat/send 派活
      const newTh = await (
        await fetch(`${base}/api/threads/new`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ botId: "b1", title: "手机远程派活" }),
        })
      ).json();
      expect(newTh.id).toBe("th_b1");

      const chatRes = await fetch(`${base}/api/chat/send`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ botId: "b1", sessionId: newTh.id, text: "帮我检查构建状态" }),
      });
      expect(chatRes.status).toBe(200);
      expect(sent[0]?.text).toBe("帮我检查构建状态");

      // 5) 撤销后立即 401 拒绝访问
      store.revoke(pair.id);
      const afterRevoke = await fetch(`${base}/api/me`, { headers: authHeaders });
      expect(afterRevoke.status).toBe(401);
    } finally {
      await srv.stop();
    }
  });
});
