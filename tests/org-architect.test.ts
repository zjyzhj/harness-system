import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  UNASSIGNED_SECTION_PLACEHOLDER,
  applyAiRefinePayload,
  attachExistingBotMatches,
  auditVariantBoundaries,
  buildVariantFromExistingWorkspace,
  compileMemberSystemPrompt,
  detectScenarioArchitectIntent,
  extractBalancedJsonObject,
  hardenVariantBoundaries,
  normalizeAiArchitectPayload,
  normalizeAiVariant,
  resolveProviderAndModelFromHint,
  type OrgBlueprintVariant,
} from "../core/org-architect";
import { isStrictReadOnlyBot } from "../core/bot-permission-profile";
import { formatTeamDepartmentRoster } from "../core/section-chief";
import { Store } from "../core/store";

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

  test("auditVariantBoundaries detects over-privileged reviewers & missing red-lines, and hardenVariantBoundaries fixes them", () => {
    const res = normalizeAiArchitectPayload(sampleAiPayload(), {
      scenario: "工程审查",
      providerId: "p1",
      providerName: "Claude",
      modelLabel: "claude-sonnet",
    })!;
    const bal = structuredClone(res.variants.find((v) => v.tier === "balanced")!);
    const reviewer = bal.members.find((m) => m.name === "Diff 审阅官")!;
    // 故意制造越权配置：审阅官开了 host 终端 + always 自动放行，且清空红线
    reviewer.boundary.computer = "host";
    reviewer.boundary.consentMode = "always";
    reviewer.boundary.forbidden = [];
    reviewer.boundary.humanGates = [];

    const before = auditVariantBoundaries(bal, []);
    expect(before.riskCount).toBeGreaterThanOrEqual(1);
    expect(before.score).toBeLessThan(80);
    expect(before.items.some((i) => i.id.startsWith("overpriv-rev-") && Boolean(i.fixable))).toBe(true);

    const { variant: hardened, fixes } = hardenVariantBoundaries(bal);
    expect(fixes.length).toBeGreaterThanOrEqual(2);
    const fixedReviewer = hardened.members.find((m) => m.name === "Diff 审阅官")!;
    expect(fixedReviewer.boundary.computer).toBe("off");
    expect(fixedReviewer.boundary.consentMode).toBe("ask");
    expect(fixedReviewer.boundary.disabledMcpServers).toContain("computer");
    expect(fixedReviewer.boundary.forbidden.length).toBeGreaterThanOrEqual(1);
    expect(fixedReviewer.boundary.humanGates.length).toBeGreaterThanOrEqual(1);

    const after = auditVariantBoundaries(hardened, []);
    expect(after.riskCount).toBe(0);
    expect(after.score).toBeGreaterThan(before.score);
  });

  test("buildVariantFromExistingWorkspace round-trips live workspace bots, structured prompts, groups, and routines", () => {
    const built = buildVariantFromExistingWorkspace({
      bots: [
        {
          id: "bot-1",
          name: "主控总监",
          role: "项目总负责人",
          persona: "沉稳统筹",
          section: "指挥中心",
          isMaster: true,
          managedSections: ["研发部"],
          computer: "off",
          reasoning: "auto",
          consentMode: "ask",
          allowBrowser: false,
          systemPrompt: [
            "统筹全局进度。",
            "【核心职责边界】",
            "- 拆解需求并分配子任务",
            "【严禁越界红线】",
            "- 严禁越过人工审批直接发布上线",
            "【人工拍板与审批门禁】",
            "- 上线前由用户最终拍板",
          ].join("\n"),
        },
        {
          id: "bot-2",
          name: "核心研发",
          role: "iOS 工程师",
          persona: "注重细节",
          section: "研发部",
          chiefOfStaff: true,
          computer: "host",
          agentCli: "codex",
          agentCwd: "/Volumes/zjySD/ios-app",
          consentMode: "auto",
          allowBrowser: true,
          disabledSkills: ["legacy-skill"],
        },
      ],
      groups: [
        { id: "g-1", name: "iOS 攻坚群", members: ["bot-1", "bot-2"], settings: { goal: "协同开发与验收", maxTurns: 8 } },
      ],
      routines: [
        { id: "r-1", name: "每日晨报", botId: "bot-1", cron: "0 9 * * 1-5", prompt: "汇总进展", enabled: true },
      ],
    });

    expect(built.departments.length).toBe(2);
    expect(built.members.length).toBe(2);
    expect(built.members[0]!.mergeStrategy).toBe("reuse_align");
    expect(built.members[0]!.boundary.forbidden).toContain("严禁越过人工审批直接发布上线");
    expect(built.members[0]!.boundary.humanGates).toContain("上线前由用户最终拍板");
    expect(built.members[1]!.boundary.agentCwd).toBe("/Volumes/zjySD/ios-app");
    expect(built.members[1]!.boundary.allowBrowser).toBe(true);
    expect(built.members[1]!.boundary.disabledSkills).toEqual(["legacy-skill"]);
    expect(built.groups[0]!.memberNames).toEqual(["主控总监", "核心研发"]);
    expect(built.routines[0]!.botName).toBe("主控总监");
  });

  test("extractBalancedJsonObject survives nested markdown code fences inside JSON strings and {prose} braces", () => {
    const payload = {
      rationale: "支持内部代码块",
      changeLog: ["更新提示词模板"],
      patch: {
        upsertMembers: [
          {
            name: "Swift 架构师",
            role: "iOS 研发",
            basePrompt: "输出代码示例：\n```swift\nstruct Deck { let id: Int }\n```\n严格遵循单调时钟。",
          },
        ],
      },
    };
    const raw = [
      "先为 {用户} 团队分析现状：",
      "```json",
      JSON.stringify(payload, null, 2),
      "```",
      "收尾说明：支持 `{{trigger.path}}` 变量。",
    ].join("\n");

    const extracted = extractBalancedJsonObject(raw);
    expect(extracted).not.toBeNull();
    expect(extracted?.rationale).toBe("支持内部代码块");
    const patch = extracted?.patch as { upsertMembers: Array<{ basePrompt: string }> };
    expect(patch.upsertMembers[0]!.basePrompt).toContain("```swift");
  });

  test("idempotent prompt round-trip across multiple workspace reloads without header stacking or handoffTo loss", () => {
    const firstBuilt = buildVariantFromExistingWorkspace({
      departments: [
        { name: "架构办", mission: "全局拆单与技术裁决", boundaryNote: "严禁直接推生产分支", color: "#2563eb" },
      ],
      bots: [
        {
          id: "b-1",
          name: "项目总控官",
          role: "架构总控",
          persona: "果断清晰",
          section: "架构办",
          isMaster: true,
          consentMode: "always",
          systemPrompt: "专注于拆解里程碑并把控交付质量。",
        },
        {
          id: "b-2",
          name: "红队合规审计长",
          role: "安全合规审阅专家",
          persona: "零容忍客观",
          section: "质量安全部",
          readOnlyBoundary: true,
          consentMode: "ask",
          systemPrompt: "核查隐私清单与越权漏洞。",
        },
        {
          id: "b-unassigned",
          name: "灵感速记员",
          role: "创意助理",
          persona: "轻快",
          consentMode: "ask",
        },
        {
          id: "b-hidden",
          name: "隐藏后台助手",
          role: "内部影子实例",
          persona: "静默",
          hidden: true,
        },
      ],
      pipelines: [
        {
          id: "pipe-live-1",
          name: "提交自动红队审查",
          enabled: false,
          trigger: { kind: "fs_watch", watchPath: "/Volumes/zjySD/repo" },
          steps: [{ id: "s1", title: "审计变更", botId: "b-2", promptTemplate: "审计 {{trigger.file}}" }],
        },
      ],
    });

    // 隐藏 Bot 自动排除；未分组 Bot 标记 unassignedSection=true；持久化部门与流水线完整还原
    expect(firstBuilt.members.map((m) => m.name)).toEqual(["项目总控官", "红队合规审计长", "灵感速记员"]);
    expect(firstBuilt.departments.find((d) => d.name === "架构办")?.mission).toBe("全局拆单与技术裁决");
    expect(firstBuilt.members.find((m) => m.name === "灵感速记员")?.unassignedSection).toBe(true);
    expect(firstBuilt.members.find((m) => m.name === "灵感速记员")?.section).toBe(UNASSIGNED_SECTION_PLACEHOLDER);
    expect(firstBuilt.pipelines.length).toBe(1);
    expect(firstBuilt.pipelines[0]!.existingPipelineId).toBe("pipe-live-1");
    expect(firstBuilt.pipelines[0]!.trigger.kind).toBe("folder_watch");

    // 建立交接连线并连续经历 2 轮「编译落盘 -> 重新导出 -> 再编译」，验证绝不叠头且交接关系 100% 保留
    firstBuilt.members[0]!.boundary.handoffTo = ["红队合规审计长"];
    const compiledOnce = compileMemberSystemPrompt(firstBuilt.members[0]!);
    const secondBuilt = buildVariantFromExistingWorkspace({
      bots: [
        {
          id: "b-1",
          name: "项目总控官",
          role: "架构总控",
          persona: "果断清晰",
          section: "架构办",
          isMaster: true,
          consentMode: "always",
          systemPrompt: compiledOnce,
        },
        {
          id: "b-2",
          name: "红队合规审计长",
          role: "安全合规审阅专家",
          persona: "零容忍客观",
          section: "质量安全部",
          readOnlyBoundary: true,
        },
      ],
    });

    expect(secondBuilt.members[0]!.boundary.handoffTo).toEqual(["红队合规审计长"]);
    const compiledTwice = compileMemberSystemPrompt(secondBuilt.members[0]!);
    expect(compiledTwice).toBe(compiledOnce);
    expect((compiledTwice.match(/你是「项目总控官」/g) ?? []).length).toBe(1);
  });

  test("17-bot workspace incremental patch mode & full-variant anti-drop protection keep all existing bots safe", () => {
    const seventeenBots = Array.from({ length: 17 }, (_, idx) => ({
      id: `bot-${idx + 1}`,
      name: idx === 0 ? "项目总控官" : idx === 16 ? "红队合规审计长" : `研发专员${idx}`,
      role: idx === 0 ? "技术总控" : idx === 16 ? "独立安全合规审阅" : "全栈研发工程师",
      persona: "专业严谨",
      section: idx === 0 ? "指挥办" : idx === 16 ? "合规审计部" : `工程${(idx % 3) + 1}组`,
      isMaster: idx === 0,
      readOnlyBoundary: idx === 16,
      consentMode: (idx === 0 ? "always" : idx === 16 ? "ask" : "auto") as "always" | "ask" | "auto",
    }));

    const liveVar = buildVariantFromExistingWorkspace({ bots: seventeenBots });
    expect(liveVar.members.length).toBe(17);

    // 1) 增量 patch 模式：仅输出 1 个新增法务岗 + 1 个局部修改，毫秒级合并且其余 16 人纹丝不动
    const patched = applyAiRefinePayload(
      liveVar,
      {
        rationale: "新增法务风控专员并收紧研发1组目录",
        changeLog: ["新增法务审查官"],
        patch: {
          upsertMembers: [
            {
              targetName: "研发专员1",
              boundary: { agentCwd: "/Volumes/zjySD/projects/RunSheet" },
            },
            {
              name: "法务合同审查官",
              role: "法务风控审计",
              section: "合规审计部",
              boundary: {
                consentMode: "ask",
                readOnlyBoundary: true,
                computer: "off",
                forbidden: ["严禁覆写合同原件"],
                humanGates: ["涉及赔偿条款需人工拍板"],
              },
            },
          ],
        },
      },
      { instruction: "新增一位法务合同审查官，并为研发专员1绑定目录" },
    )!;

    expect(patched.members.length).toBe(18);
    expect(patched.members.find((m) => m.name === "研发专员1")?.matchedExistingBotId).toBe("bot-2");
    expect(patched.members.find((m) => m.name === "研发专员1")?.boundary.agentCwd).toBe(
      "/Volumes/zjySD/projects/RunSheet",
    );
    expect(patched.members.find((m) => m.name === "法务合同审查官")?.boundary.readOnlyBoundary).toBe(true);

    // 2) 传统 variant 模式防丢人：模型因输出长度截断只吐了前 6 个人，但指令并未要求删人 -> 自动救回全部 17 人
    const truncatedVariant = {
      tier: "balanced",
      title: "部分截断方案",
      members: liveVar.members.slice(0, 6),
    };
    const rescued = applyAiRefinePayload(
      liveVar,
      { variant: truncatedVariant },
      { instruction: "补充一条每天早上9点的看板阻塞巡检例行" },
    )!;
    expect(rescued.members.length).toBe(17);

    // 3) 当用户明确要求“精简只留 2 人”时，尊重裁剪意图
    const trimmed = applyAiRefinePayload(
      liveVar,
      { variant: { tier: "lite", title: "双人精简组", members: [liveVar.members[0], liveVar.members[16]] } },
      { instruction: "精简为双人搭档，删除其余冗余成员" },
    )!;
    expect(trimmed.members.length).toBe(2);
  });

  test("Master Always trust is respected by boundary auditor and hardenVariantBoundaries without false downgrade", () => {
    const variant = buildVariantFromExistingWorkspace({
      bots: [
        {
          id: "m1",
          name: "项目总控官",
          role: "全局总主控",
          persona: "统筹全局",
          section: "总控办",
          isMaster: true,
          consentMode: "always",
          systemPrompt: "统筹\n【严禁越界红线】\n- 严禁未经确认强推远端\n【人工拍板与审批门禁】\n- 发版前请用户拍板",
        },
        {
          id: "e1",
          name: "iOS功能架构师",
          role: "iOS 工程师",
          persona: "扎实",
          section: "研发部",
          consentMode: "auto",
          readOnlyBoundary: false,
          systemPrompt: "编码\n【严禁越界红线】\n- 严禁删库\n【人工拍板与审批门禁】\n- 破坏性重构需确认",
        },
        {
          id: "r1",
          name: "红队合规审计长",
          role: "独立安全合规审阅官",
          persona: "严谨",
          section: "审计部",
          consentMode: "ask",
          readOnlyBoundary: true,
          computer: "off",
          systemPrompt: "审计\n【严禁越界红线】\n- 严禁改写业务代码\n【人工拍板与审批门禁】\n- 发现高危漏洞必须拦截",
        },
      ],
    });

    const report = auditVariantBoundaries(variant, []);
    expect(report.score).toBe(100);
    expect(report.riskCount).toBe(0);
    expect(report.warnCount).toBe(0);

    const { variant: hardened } = hardenVariantBoundaries(variant);
    expect(hardened.members.find((m) => m.isMaster)!.boundary.consentMode).toBe("always");
  });

  test("resolveProviderAndModelFromHint prevents CLI/generic hints from corrupting API bot.model with 404 names", () => {
    const providers = [
      { id: "p-deepseek", name: "DeepSeek API", kind: "openai-compat", model: "deepseek-chat", isDefault: true },
      { id: "p-agy", name: "本地 agy", kind: "cli", cliName: "agy", isDefault: false },
    ];

    // "codex" 不应写入 DeepSeek API 的 bot.model，而应转为 agentCli="codex"
    const codexHint = resolveProviderAndModelFromHint({ modelHint: "codex" }, providers);
    expect(codexHint.model).toBeUndefined();
    expect(codexHint.agentCli).toBe("codex");

    // "agy" 自动绑定到 p-agy CLI 供应商且不污染 model
    const agyHint = resolveProviderAndModelFromHint({ modelHint: "agy" }, providers);
    expect(agyHint.providerId).toBe("p-agy");
    expect(agyHint.model).toBeUndefined();

    // "local" 泛化词不写入 API model
    const localHint = resolveProviderAndModelFromHint({ modelHint: "local" }, providers);
    expect(localHint.model).toBeUndefined();

    // 真实 API 模型号正常保留
    const realModelHint = resolveProviderAndModelFromHint({ modelHint: "deepseek-reasoner" }, providers);
    expect(realModelHint.model).toBe("deepseek-reasoner");
  });

  test("Store persists first-class departments & org snapshots, injects mission into roster, and enforces explicit readOnlyBoundary", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-org-extreme-"));
    try {
      const store = new Store(dir);
      store.upsertDepartment({
        name: "质量安全部",
        mission: "独立红队证伪与隐私门禁",
        boundaryNote: "物理只读隔离，严禁改写业务代码",
        color: "#db2777",
      });
      store.saveOrgSnapshot({
        id: "snap-1",
        label: "重组前快照",
        createdAt: Date.now(),
        bots: [],
        departments: store.listDepartments(),
        groups: [],
        taskIds: ["t1"],
        pipelineIds: ["p1"],
      });

      const reloaded = new Store(dir);
      expect(reloaded.getDepartment("质量安全部")?.mission).toBe("独立红队证伪与隐私门禁");
      expect(reloaded.listOrgSnapshots().length).toBe(1);
      expect(reloaded.getOrgSnapshot("snap-1")?.label).toBe("重组前快照");

      const roster = formatTeamDepartmentRoster(
        { id: "m", name: "总控", section: "总控办", isMaster: true },
        [
          { id: "m", name: "总控", role: "主控", section: "总控办", isMaster: true },
          { id: "r", name: "审计长", role: "合规审计", section: "质量安全部", chiefOfStaff: true },
        ],
        reloaded.listDepartments(),
      );
      expect(roster).toContain("使命: 独立红队证伪与隐私门禁");
      expect(roster).toContain("边界: 物理只读隔离，严禁改写业务代码");

      // readOnlyBoundary 显式布尔优先级高于名字正则
      expect(isStrictReadOnlyBot({ name: "通用专员", role: "自定义助理", readOnlyBoundary: true })).toBe(true);
      expect(isStrictReadOnlyBot({ name: "安全研发工程师", role: "安全审阅与修复", readOnlyBoundary: false })).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
