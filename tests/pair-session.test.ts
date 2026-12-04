import { describe, expect, test } from "bun:test";
import { PairStore, sanitizePairPayload } from "../core/pair-session";

describe("pair-session R", () => {
  test("创建 / 认证 / 吊销", () => {
    const store = new PairStore();
    const created = store.create("手机", "http://192.168.1.8:7788");
    expect(created.pairUrl).toContain("t=");
    expect(store.authenticate(created.token)?.id).toBe(created.id);
    expect(store.revoke(created.id)).toBe(true);
    expect(store.authenticate(created.token)).toBe(null);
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
});
