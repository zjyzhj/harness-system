import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolExecutor } from "../core/tool-executor";
import { ConsentCenter } from "../core/consent-center";
import { ChannelBridgeManager } from "../core/channel-bridge";
import { isSensitivePath } from "../core/runtime/tool-helpers";

const mockCipher = {
  encrypt: (v: string) => `enc:${Buffer.from(v).toString("base64")}`,
  decrypt: (c: string) => Buffer.from(c.slice(4), "base64").toString("utf8"),
};

describe("P1 安全底线加固", () => {
  test("敏感路径识别覆盖 ~/.harness-bot 与 .ssh/.env，但放行 workspace", () => {
    expect(isSensitivePath("/Users/test/.ssh/id_rsa")).toBe(true);
    expect(isSensitivePath("/Users/test/.harness-bot/secrets.json")).toBe(true);
    expect(isSensitivePath("/Users/test/.harness-bot/channel-bridges.json")).toBe(true);
    expect(isSensitivePath("/Users/test/.harness-bot/workspace/bots/a/note.md")).toBe(false);
    expect(isSensitivePath("/tmp/proj/.env")).toBe(true);
  });

  test("fs.read / fs.list 读取敏感路径必须人工授权，无人值守或无授权直接拒绝", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-p1-sec-"));
    const sshDir = join(dir, ".ssh");
    mkdirSync(sshDir, { recursive: true });
    const keyFile = join(sshDir, "id_rsa");
    writeFileSync(keyFile, "PRIVATE-KEY-CONTENT");

    // 1) 无授权中心直接拒绝
    const exNoConsent = new ToolExecutor({ allowedRoots: [dir] });
    const r0 = await exNoConsent.run("fs.read", { path: keyFile });
    expect(r0.ok).toBe(false);
    expect(r0.output).toContain("拒绝读取敏感路径");

    // 2) 有授权中心但用户拒绝
    const consent = new ConsentCenter(dir);
    consent.decider = () => "deny";
    const ex = new ToolExecutor({ allowedRoots: [dir], consent });
    const rDeny = await ex.run("fs.read", { path: keyFile, botId: "b1" });
    expect(rDeny.ok).toBe(false);
    expect(rDeny.output).toContain("拒绝读取敏感路径");

    // 3) 无人值守一律拒绝（即使 promptHandler 返回 allow）
    consent.decider = () => "allow-once";
    const rUnattended = await ex.run("fs.read", { path: keyFile, botId: "b1", unattended: true });
    expect(rUnattended.ok).toBe(false);
    expect(rUnattended.output).toContain("无人值守");

    // 4) 人工当面批准一次可读取
    const rAllow = await ex.run("fs.read", { path: keyFile, botId: "b1" });
    expect(rAllow.ok).toBe(true);
    expect(rAllow.output).toContain("PRIVATE-KEY-CONTENT");
  });

  test("fs.glob / fs.search 自动过滤敏感文件（如 .env）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-p1-glob-"));
    writeFileSync(join(dir, "app.ts"), "export const TOKEN = 'public-demo';\n");
    writeFileSync(join(dir, ".env"), "SECRET_TOKEN=super-secret-value\n");
    const ex = new ToolExecutor({ allowedRoots: [dir] });

    const g = await ex.run("fs.glob", { path: dir, pattern: "**/*" });
    expect(g.ok).toBe(true);
    expect(g.output).toContain("app.ts");
    expect(g.output).not.toContain(".env");

    const s = await ex.run("fs.search", { path: dir, query: "SECRET_TOKEN" });
    expect(s.ok).toBe(true);
    expect(s.output).not.toContain(".env");
    expect(s.output).not.toContain("super-secret-value");
  });

  test("ChannelBridgeManager 使用 KeyCipher 加密 botToken / signSecret 并 0600 落盘，自动迁移旧明文", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-p1-chan-"));
    // 写入旧明文文件
    writeFileSync(
      join(dir, "channel-bridges.json"),
      JSON.stringify([{
        id: "ch_legacy",
        kind: "telegram",
        name: "旧频道",
        botId: "b1",
        enabled: false,
        botToken: "123456:PLAIN-TG-TOKEN",
        signSecret: "PLAIN-SIGN-SECRET",
        createdAt: Date.now(),
      }]),
    );

    const mgr = new ChannelBridgeManager(dir, undefined, mockCipher);
    const raw = mgr.getRaw("ch_legacy");
    expect(raw?.botToken).toBe("123456:PLAIN-TG-TOKEN");
    expect(raw?.signSecret).toBe("PLAIN-SIGN-SECRET");

    const disk = readFileSync(join(dir, "channel-bridges.json"), "utf8");
    expect(disk).not.toContain("PLAIN-TG-TOKEN");
    expect(disk).not.toContain("PLAIN-SIGN-SECRET");
    expect(disk).toContain("enc:");
    expect(statSync(join(dir, "channel-bridges.json")).mode & 0o777).toBe(0o600);

    // 重新加载后仍可正常解密
    const mgr2 = new ChannelBridgeManager(dir, undefined, mockCipher);
    expect(mgr2.getRaw("ch_legacy")?.botToken).toBe("123456:PLAIN-TG-TOKEN");
  });
});
