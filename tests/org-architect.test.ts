import { describe, expect, test } from "bun:test";
import {
  attachExistingBotMatches,
  compileMemberSystemPrompt,
  detectScenarioArchitectIntent,
  extractBalancedJsonObject,
  normalizeAiArchitectPayload,
  normalizeAiVariant,
  type OrgBlueprintVariant,
} from "../core/org-architect";

function sampleAiPayload(): Record<string, unknown> {
  return {
    domainLabel: "全栈研发与红队审计",
    recommendedTier: "balanced",
    rationale: "执行与独立审阅按部门隔离，最小权限防越权",
    variants: [
      {
        tier: "lite",
        title: "轻量双人敏捷组",
        badge: "1 部门 · 2 成员",
        summary: "主程编码 + 独立审阅把关",
        departments: [{ name: "敏捷研发组", mission: "快速交付与独立审查", boundaryNote: "审阅岗只读" }],
        members: [
          {
            name: "全栈主程",
            role: "全栈工程师",
            persona: "严谨务实",
            section: "敏捷研发组",
            isMaster: true,
            boundary: {
              responsibilities: ["负责需求拆解与代码落地"],
              forbidden: ["严禁跳过单测强推主分支"],
              humanGates: ["跨模块重构需确认"],
              handoffTo: ["独立审阅官"],
              consentMode: "auto",
              computer: "host",
              allowBrowser: false,
              agentCli: "codex",
            },
          },
          {
            name: "独立审阅官",
            role: "代码安全审阅专家",
            persona: "挑剔客观",
            section: "敏捷研发组",
            boundary: {
              responsibilities: ["审查边界漏洞与回归风险"],
              forbidden: ["严禁直接修改业务源码"],
              humanGates: ["发现 P0 安全问题立即拦截"],
              handoffTo: ["全栈主程"],
              consentMode: "ask",
              computer: "off",
              allowBrowser: false,
            },
          },
        ],
        groups: [
          {
            name: "敏捷研发闭环群",
            goal: "编码与审阅协同",
            memberNames: ["全栈主程", "独立审阅官"],
            maxTurns: 4,
          },
        ],
      },
      {
        tier: "balanced",
        title: "标准制衡双部门",
        badge: "3 部门 · 4 成员 · 推荐",
        summary: "架构统筹 + 工程落地 + 独立安全与测试部门",
        departments: [
          { name: "架构办", mission: "统筹拆单", boundaryNote: "不直接改业务代码" },
          { name: "研发工程部", mission: "编码自测", boundaryNote: "限绑定工作区" },
          { name: "质量安全部", mission: "独立审阅与测试", boundaryNote: "只读审阅隔离" },
        ],
        members: [
          {
            name: "架构主控",
            role: "技术负责人",
            section: "架构办",
            isMaster: true,
            managedSections: ["研发工程部", "质量安全部"],
            boundary: { consentMode: "ask", computer: "off", allowBrowser: false },
          },
          {
            name: "代码执行手",
            role: "全栈工程师",
            section: "研发工程部",
            chiefOfStaff: true,
            boundary: { consentMode: "auto", computer: "host", allowBrowser: false, agentCli: "codex" },
          },
          {
            name: "Diff 审阅官",
            role: "安全审阅专家",
            section: "质量安全部",
            chiefOfStaff: true,
            boundary: {
              responsibilities: ["红队代码审计"],
              forbidden: ["严禁改写工程代码"],
              humanGates: ["高危鉴权变更必须人工复核"],
              handoffTo: ["架构主控", "代码执行手"],
              consentMode: "ask",
              computer: "off",
              allowBrowser: false,
            },
          },
          {
            name: "QA 验收工程师",
            role: "自动化测试工程师",
            section: "质量安全部",
            boundary: { consentMode: "auto", computer: "host", allowBrowser: true },
          },
        ],
        groups: [
          {
            name: "研发质检作战群",
            goal: "架构拆单 → 编码 → 独立审计与测试",
            memberNames: ["架构主控", "代码执行手", "Diff 审阅官", "QA 验收工程师"],
            maxTurns: 6,
          },
        ],
        routines: [
          {
            name: "每日代码健康巡检",
            botName: "Diff 审阅官",
            cron: "0 9 * * 1-5",
            prompt: "排查近期提交风险",
          },
        ],
        pipelines: [
          {
            name: "Git 提交自动审查",
            description: "新提交触发双岗审阅",
            trigger: { kind: "git_change", watchPath: "/Volumes/zjySD/demo-repo" },
            steps: [
              { title: "Diff 审阅", botName: "Diff 审阅官", promptTemplate: "检查 {{trigger.path}}" },
            ],
          },
        ],
      },
    ],
  };
}

describe("orgArchitect (AI-Only Scenario Department & Guardrail Engine)", () => {
  test("strictly rejects empty or malformed AI payloads without fabricating local templates", () => {
    expect(
      normalizeAiArchitectPayload(
        { domainLabel: "空返回", variants: [] },
        { scenario: "任意场景", providerId: "p1", providerName: "OpenAI", modelLabel: "gpt-4.1" },
      ),
    ).toBeNull();

    expect(
      normalizeAiVariant(
        { tier: "balanced", title: "无成员方案", members: [] },
        { defaultTier: "balanced" },
      ),
    ).toBeNull();
  });

  test("normalizes AI-generated multi-tier payload with real provider metadata, least-privilege MCP isolation, and strict mode", () => {
    const res = normalizeAiArchitectPayload(sampleAiPayload(), {
      scenario: "重构多模块后端服务",
      providerId: "cli-codex",
      providerName: "Codex CLI",
      modelLabel: "Codex CLI · codex",
      env: {
        preferredCwd: "/Volumes/zjySD/demo-repo",
        mcpServers: [
          { id: "computer", name: "Desktop Computer", enabled: true },
          { id: "postgres-prod-write", name: "Postgres Write", enabled: true },
          { id: "docs-reader", name: "Docs Reader", enabled: true },
        ],
      },
    });

    expect(res).not.toBeNull();
    expect(res!.source).toBe("llm");
    expect(res!.providerId).toBe("cli-codex");
    expect(res!.modelLabel).toBe("Codex CLI · codex");
    expect(res!.variants.length).toBe(2);

    const balanced = res!.variants.find((v) => v.tier === "balanced")!;
    const coder = balanced.members.find((m) => m.name === "代码执行手")!;
    const reviewer = balanced.members.find((m) => m.name === "Diff 审阅官")!;

    expect(coder.boundary.computer).toBe("host");
    expect(coder.boundary.agentCwd).toBe("/Volumes/zjySD/demo-repo");
    expect(reviewer.boundary.computer).toBe("off");
    expect(reviewer.boundary.disabledMcpServers).toContain("computer");
    expect(reviewer.boundary.disabledMcpServers).toContain("postgres-prod-write");
    expect(reviewer.boundary.disabledMcpServers).not.toContain("docs-reader");
    expect(balanced.routines[0]!.activateImmediately).toBe(false);
    expect(balanced.pipelines[0]!.activateImmediately).toBe(false);
  });

  test("compileMemberSystemPrompt enforces responsibilities, forbidden red-lines, human gates, and defense-in-depth on custom overrides", () => {
    const res = normalizeAiArchitectPayload(sampleAiPayload(), {
      scenario: "工程审查",
      providerId: "p1",
      providerName: "Claude",
      modelLabel: "claude-sonnet",
    })!;
    const reviewer = res.variants[1]!.members.find((m) => m.name === "Diff 审阅官")!;

    const compiled = compileMemberSystemPrompt(reviewer);
    expect(compiled).toContain("你是「Diff 审阅官」");
    expect(compiled).toContain("【核心职责边界】");
    expect(compiled).toContain("【严禁越界红线】");
    expect(compiled).toContain("【人工拍板与审批门禁】");
    expect(compiled).toContain("【跨岗协作与交接契约】");

    const enforced = compileMemberSystemPrompt({
      ...reviewer,
      customSystemPrompt: "手动覆写的专属系统指令",
      boundary: {
        ...reviewer.boundary,
        forbidden: ["严禁外传客户订单隐私"],
        humanGates: ["发现 P0 必须人工拍板"],
      },
    });
    expect(enforced).toContain("手动覆写的专属系统指令");
    expect(enforced).toContain("【强制安全边界补充】");
    expect(enforced).toContain("严禁外传客户订单隐私");
    expect(enforced).toContain("发现 P0 必须人工拍板");
  });

  test("attachExistingBotMatches claims existing bots uniquely and preserves explicit user choices in edit mode", () => {
    const existing = [
      { id: "b-master", name: "老总控", role: "总监", isMaster: true },
      { id: "b-eng-1", name: "代码执行手", role: "工程师" },
    ];
    const res = normalizeAiArchitectPayload(sampleAiPayload(), {
      scenario: "工程团队",
      providerId: "p1",
      providerName: "OpenAI",
      modelLabel: "gpt-4.1",
      env: { existingBots: existing },
    })!;
    const bal = res.variants.find((v) => v.tier === "balanced")!;

    // 已有老总控时，初次生成的草案主控默认不静默抢占
    expect(bal.members.find((m) => m.name === "架构主控")!.isMaster).toBe(false);

    // 存量单名「工程师」只能被精确同名的「代码执行手」认领，不能被「QA 验收工程师」重复认领
    const matchedIds = bal.members.map((m) => m.matchedExistingBotId).filter(Boolean);
    expect(matchedIds).toEqual(["b-eng-1"]);

    // 用户在界面中显式选择接替主控并改为 create_new，重跑 preserveUserChoices=true 不得冲掉用户选择
    const edited: OrgBlueprintVariant = structuredClone(bal);
    edited.members[0]!.isMaster = true;
    edited.members.find((m) => m.name === "代码执行手")!.mergeStrategy = "create_new";

    const preserved = attachExistingBotMatches(edited, existing, { preserveUserChoices: true });
    expect(preserved.members[0]!.isMaster).toBe(true);
    expect(preserved.members.find((m) => m.name === "代码执行手")!.mergeStrategy).toBe("create_new");
  });

  test("normalizeAiVariant honors explicit empty routines/pipelines arrays during AI refine deletions", () => {
    const res = normalizeAiArchitectPayload(sampleAiPayload(), {
      scenario: "工程团队",
      providerId: "p1",
      providerName: "OpenAI",
      modelLabel: "gpt-4.1",
    })!;
    const prev = res.variants.find((v) => v.tier === "balanced")!;
    expect(prev.routines.length).toBe(1);
    expect(prev.pipelines.length).toBe(1);

    const refined = normalizeAiVariant(
      {
        tier: "balanced",
        title: prev.title,
        members: prev.members,
        groups: prev.groups,
        routines: [],
        pipelines: [],
      },
      { previousVariant: prev, preserveUserChoices: true },
    )!;
    expect(refined.routines.length).toBe(0);
    expect(refined.pipelines.length).toBe(0);
  });

  test("extractBalancedJsonObject parses fenced JSON cleanly even with trailing {{var}} prose", () => {
    const messyLlm = [
      "思考完毕，推荐为 {用户} 采用以下配置：",
      "```json",
      '{"rationale":"分权制衡","changeLog":["移除例行"],"variant":{"tier":"lite","title":"测试组"}}',
      "```",
      "提示：流水线模板支持 `{{trigger.path}}` 与 `{{step.1}}` 占位符。",
    ].join("\n");
    const extracted = extractBalancedJsonObject(messyLlm);
    expect(extracted?.rationale).toBe("分权制衡");
  });

  test("detectScenarioArchitectIntent triggers on team/department prompts without false positives", () => {
    expect(detectScenarioArchitectIntent("帮我组建一个跨境选品与合规审核部门").matched).toBe(true);
    expect(
      detectScenarioArchitectIntent(
        "遇到一个新项目场景：需要前端研发写代码、测试做验收、设计出方案、运营写文案，怎么分工配合",
      ).matched,
    ).toBe(true);
    expect(detectScenarioArchitectIntent("今天北京天气怎么样？").matched).toBe(false);
    expect(detectScenarioArchitectIntent("/org 组建研发部").matched).toBe(false);
  });
});
