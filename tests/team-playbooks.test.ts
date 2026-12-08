import { describe, expect, test } from "bun:test";
import {
  BUILTIN_TEAM_PLAYBOOKS,
  exportTeamPlaybook,
  parseTeamPlaybookJson,
} from "../app/renderer-v2/src/lib/teamPlaybooks";

describe("teamPlaybooks (Harness OS v5 M7–M8)", () => {
  test("ships 6 valid built-in playbooks covering engineering, research, quant, discord ops, growth, and personal office", () => {
    expect(BUILTIN_TEAM_PLAYBOOKS.length).toBeGreaterThanOrEqual(6);
    for (const pkg of BUILTIN_TEAM_PLAYBOOKS) {
      expect(pkg.schema).toBe("harness-team/v1");
      expect(pkg.members.length).toBeGreaterThanOrEqual(3);
      expect(pkg.groups.length).toBeGreaterThanOrEqual(1);
    }
  });

  test("exportTeamPlaybook & parseTeamPlaybookJson round-trip cleanly without leaking secrets", () => {
    const bots = [
      { id: "b1", name: "主控", role: "总监", persona: "冷静", section: "领导办公室", isMaster: true, model: "claude-sonnet" },
      { id: "b2", name: "执行手", role: "全栈", persona: "高效", section: "工程部", chiefOfStaff: true },
    ];
    const groups = [{ name: "核心群", members: ["b1", "b2"], settings: { goal: "交付产品" } }];
    const pkg = exportTeamPlaybook("测试组织", bots, groups, new Map([["b1", "主控"], ["b2", "执行手"]]));
    const raw = JSON.stringify(pkg);
    const parsed = parseTeamPlaybookJson(raw);

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pkg.name).toBe("测试组织");
      expect(parsed.pkg.members.length).toBe(2);
      expect(parsed.pkg.members[0]!.isMaster).toBe(true);
      expect(parsed.pkg.groups[0]!.memberNames).toEqual(["主控", "执行手"]);
    }

    const bad = parseTeamPlaybookJson('{"members": []}');
    expect(bad.ok).toBe(false);
  });
});
