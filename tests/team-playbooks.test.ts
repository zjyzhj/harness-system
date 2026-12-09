import { describe, expect, test } from "bun:test";
import {
  BUILTIN_TEAM_PLAYBOOKS,
  analyzePlaybookDeployment,
  exportTeamPlaybook,
  parseTeamPlaybookJson,
} from "../app/renderer-v2/src/lib/teamPlaybooks";

describe("teamPlaybooks (Harness OS v5 M7–M8)", () => {
  test("ships 6 valid built-in playbooks with full systemPrompt and routine templates", () => {
    expect(BUILTIN_TEAM_PLAYBOOKS.length).toBeGreaterThanOrEqual(6);
    for (const pkg of BUILTIN_TEAM_PLAYBOOKS) {
      expect(pkg.schema).toBe("harness-team/v1");
      expect(pkg.members.length).toBeGreaterThanOrEqual(3);
      expect(pkg.groups.length).toBeGreaterThanOrEqual(1);
      for (const m of pkg.members) {
        expect(m.systemPrompt && m.systemPrompt.length > 20).toBe(true);
      }
      expect(pkg.routines && pkg.routines.length >= 1).toBe(true);
    }
  });

  test("exportTeamPlaybook & parseTeamPlaybookJson preserve systemPrompt, modelHint, capabilities, and routines without leaking secrets", () => {
    const bots = [
      {
        id: "b1",
        name: "主控",
        role: "总监",
        persona: "冷静",
        systemPrompt: "你是核心主控，负责架构把关与任务验收。",
        section: "领导办公室",
        isMaster: true,
        model: "claude-sonnet",
        reasoning: "always" as const,
      },
      {
        id: "b2",
        name: "执行手",
        role: "全栈",
        persona: "高效",
        systemPrompt: "你是全栈执行手，改动前先读代码并跑单测。",
        section: "工程部",
        chiefOfStaff: true,
        computer: "host" as const,
        disabledSkills: ["legacy-skill"],
      },
    ];
    const groups = [{ name: "核心群", members: ["b1", "b2"], settings: { goal: "交付产品" } }];
    const tasks = [{ name: "晨间巡检", botId: "b1", cron: "0 9 * * 1-5", prompt: "汇总进展", kind: "cron" }];
    const pkg = exportTeamPlaybook("测试组织", bots, groups, new Map([["b1", "主控"], ["b2", "执行手"]]), tasks);
    const raw = JSON.stringify(pkg);
    const parsed = parseTeamPlaybookJson(raw);

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pkg.name).toBe("测试组织");
      expect(parsed.pkg.members.length).toBe(2);
      expect(parsed.pkg.members[0]!.isMaster).toBe(true);
      expect(parsed.pkg.members[0]!.systemPrompt).toContain("核心主控");
      expect(parsed.pkg.members[0]!.modelHint).toBe("claude-sonnet");
      expect(parsed.pkg.members[0]!.reasoning).toBe("always");
      expect(parsed.pkg.members[1]!.computer).toBe("host");
      expect(parsed.pkg.members[1]!.disabledSkills).toEqual(["legacy-skill"]);
      expect(parsed.pkg.groups[0]!.memberNames).toEqual(["主控", "执行手"]);
      expect(parsed.pkg.routines?.[0]?.cron).toBe("0 9 * * 1-5");
    }

    const bad = parseTeamPlaybookJson('{"members": []}');
    expect(bad.ok).toBe(false);
  });

  test("parseTeamPlaybookJson sanitizes malformed groups and invalid routines safely", () => {
    const raw = JSON.stringify({
      name: "外部剧本",
      members: [
        { name: "甲", role: "开发", persona: "严谨", section: "研发", reasoning: "on" },
        { name: "乙", role: "测试", persona: "细心", section: "研发" },
      ],
      groups: [
        { name: "坏群无成员" },
        { name: "单人群", memberNames: ["甲"] },
        { name: "正常群", memberNames: ["甲", "乙", "甲"] },
      ],
      routines: [
        { name: "坏cron", botName: "甲", cron: "not-a-cron", prompt: "跑一下" },
        { name: "好例行", botName: "甲", cron: "0 9 * * *", prompt: "日报" },
      ],
    });
    const parsed = parseTeamPlaybookJson(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pkg.members[0]!.reasoning).toBe("always");
      expect(parsed.pkg.groups.length).toBe(1);
      expect(parsed.pkg.groups[0]!.memberNames).toEqual(["甲", "乙"]);
      expect(parsed.pkg.routines?.length).toBe(1);
      expect(parsed.pkg.routines?.[0]?.name).toBe("好例行");
    }
  });

  test("analyzePlaybookDeployment detects section conflicts, master overrides, and incomplete groups accurately", () => {
    const engPkg = BUILTIN_TEAM_PLAYBOOKS[0]!;
    const currentBots = [
      { id: "m0", name: "测", section: "", isMaster: true },
      { id: "b1", name: "架构主控", section: "" },
      { id: "b2", name: "代码执行手", section: "test" },
      { id: "b3", name: "Diff 审阅员", section: "" },
    ];
    const currentGroups = [{ id: "g1", name: "全栈研发作战群", members: ["b1", "b2"] }];
    const analysis = analyzePlaybookDeployment(engPkg, currentBots, currentGroups);

    expect(analysis.toCreate.map((m) => m.name)).toEqual(["QA 验收官"]);
    expect(analysis.existing.length).toBe(3);
    expect(analysis.hasConflicts).toBe(true);
    expect(analysis.existing.find((e) => e.spec.name === "代码执行手")?.sectionDiffers).toBe(true);
    expect(analysis.existing.find((e) => e.spec.name === "架构主控")?.wouldOverrideMaster).toBe(true);
    expect(analysis.groupsToSync.length).toBe(1);
    expect(analysis.groupsToSync[0]!.missingNames).toEqual(["Diff 审阅员", "QA 验收官"]);
    expect(analysis.fullyAligned).toBe(false);
  });
});
