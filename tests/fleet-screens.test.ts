import { describe, expect, test } from "bun:test";
import { buildFleetScreenData, computeEngineeringOverlays } from "../app/renderer-v2/src/lib/fleetTelemetry";

describe("fleetTelemetry (Harness OS v5 M3)", () => {
  test("computeEngineeringOverlays aggregates Worktree branches, net diffs, ignores undone, and detects multi-bot same-file conflicts", () => {
    const res = computeEngineeringOverlays(
      ["b1", "b2", "b3"],
      [
        { id: "ISS-1", title: "重构登录", status: "in_progress", assigneeBotId: "b1", worktreeBranch: "wt/iss-1" },
        { id: "ISS-2", title: "加单测", status: "in_review", assigneeBotId: "b2", worktreeBranch: "wt/iss-2" },
      ],
      [
        { id: "c1", path: "src/auth.ts", botId: "b1", added: 40, removed: 10 },
        { id: "c2", path: "src/auth.ts", botId: "b2", added: 12, removed: 3 },
        { id: "c3", path: "src/ui.ts", botId: "b1", added: 20, removed: 0 },
        { id: "c4", path: "src/reverted.ts", botId: "b3", added: 99, removed: 0, undone: true },
      ],
    );

    expect(res.b1!.branch).toBe("wt/iss-1");
    expect(res.b1!.added).toBe(60);
    expect(res.b1!.removed).toBe(10);
    expect(res.b1!.conflictFiles).toEqual(["src/auth.ts"]);
    expect(res.b2!.conflictFiles).toEqual(["src/auth.ts"]);
    expect(res.b3!.added).toBe(0);
    expect(res.b3!.fileCount).toBe(0);
  });

  test("buildFleetScreenData prioritizes browser > terminal (ANSI stripped) > stream > idle", () => {
    const br = buildFleetScreenData({
      botId: "b1",
      browser: { open: true, url: "https://github.com", title: "GitHub", takeover: true, takeoverReason: "2FA" },
      terminal: { active: true, text: "npm test" },
    });
    expect(br.kind).toBe("browser");
    expect(br.takeover).toBe(true);
    expect(br.live).toBe(true);

    const term = buildFleetScreenData({
      botId: "b2",
      terminal: { active: true, program: "claude", cwd: "/repo", text: "\x1b[32mPASS\x1b[0m tests/a.test.ts\n" },
    });
    expect(term.kind).toBe("terminal");
    expect(term.terminalLines?.[0]).toBe("PASS tests/a.test.ts");

    const stream = buildFleetScreenData({ botId: "b3", running: true, streamPreview: "正在分析架构…" });
    expect(stream.kind).toBe("stream");
    expect(stream.live).toBe(true);

    const idle = buildFleetScreenData({ botId: "b4" });
    expect(idle.kind).toBe("idle");
    expect(idle.live).toBe(false);
  });
});
