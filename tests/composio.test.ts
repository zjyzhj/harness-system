import { describe, expect, test } from "bun:test";
import {
  canAddAccount,
  isAllowedComposioUrl,
  mintAuthLink,
  COMPOSIO_MAX_ACCOUNTS,
  accountsForToolkit,
  bumpInboundStat,
} from "../core/composio";

describe("composio Q", () => {
  test("Q3 只允许官方或用户白名单主机", () => {
    expect(isAllowedComposioUrl("https://mcp.composio.dev/x").ok).toBe(true);
    expect(isAllowedComposioUrl("https://evil.example/mcp").ok).toBe(false);
    expect(isAllowedComposioUrl("https://my.router.local/mcp", ["my.router.local"]).ok).toBe(true);
  });

  test("Q2 每工具包最多 5 账号；授权链接不含密钥明文", () => {
    const accounts = Array.from({ length: COMPOSIO_MAX_ACCOUNTS }, (_, i) => ({
      id: `a${i}`, toolkit: "gmail", label: `g${i}`, connectedAt: i,
    }));
    expect(canAddAccount(accounts, "gmail").ok).toBe(false);
    expect(canAddAccount(accounts, "github").ok).toBe(true);
    expect(accountsForToolkit(accounts, "gmail").length).toBe(5);
    const link = mintAuthLink({ toolkit: "gmail", apiKeyHint: "sk-secret-value" });
    expect(link.url).toContain("app.composio.dev");
    expect(link.url).not.toContain("sk-secret-value");
    expect(link.expiresAt).toBeGreaterThan(Date.now());
  });

  test("Q4 入站计数", () => {
    const s = bumpInboundStat(undefined, "overflow", 2);
    expect(s.overflow).toBe(2);
    expect(bumpInboundStat(s, "pulled").pulled).toBe(1);
  });
});
