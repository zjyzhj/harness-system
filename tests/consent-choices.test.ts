import { describe, expect, test } from "bun:test";
import { consentDecisionChoices, consentHeadline } from "../core/consent-center";

describe("无主窗同意框与决策卡同一组按钮", () => {
  test("普通命令", () => {
    expect(consentDecisionChoices({ command: "ls", cap: "bash:read" }).map((c) => c.label)).toEqual([
      "允许一次",
      "总是允许 ls",
      "拒绝",
    ]);
  });

  test("解析失败的 $() 改走写入规则，不把占位符写成永久命令", () => {
    expect(consentDecisionChoices({
      command: "$()",
      suggestAllowRule: "npm test",
      cap: "bash:dev",
    }).map((c) => [c.label, c.decision])).toEqual([
      ["允许一次", "allow-once"],
      ["总是允许（写入规则）", "allow-command"],
      ["拒绝", "deny"],
    ]);
  });

  test("目录、空白命令、以后不再问", () => {
    expect(consentDecisionChoices({ rememberPath: "/tmp/work", command: "ls" }).map((c) => c.label)).toEqual([
      "允许一次",
      "总是允许此目录",
      "拒绝",
    ]);
    expect(consentDecisionChoices({ cap: "notify" }).map((c) => c.label)).toEqual([
      "允许一次",
      "以后不再问",
      "拒绝",
    ]);
    expect(consentDecisionChoices({ command: "   ", suggestAllowRule: "build" }).some((c) => c.label.includes("$()"))).toBe(false);
    expect(consentDecisionChoices({ command: "   ", suggestAllowRule: "build" }).map((c) => c.label)).toContain("总是允许（写入规则）");
    expect(consentHeadline({ command: "ls", cap: "bash:read" })).toBe("想执行 ls");
    expect(consentHeadline({ cap: "term:open", rememberPath: "/tmp/work" })).toBe("想在工程目录打开终端");
    expect(consentHeadline({ cap: "notify" })).toBe("想执行一条命令");
    expect(consentHeadline({ command: "$()", cap: "bash:dev" })).toBe("想执行一条命令");
  });
});
