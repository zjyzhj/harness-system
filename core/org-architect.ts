/**
 * Harness OS — AI 场景组织架构师（Scenario Org Architect）核心契约与纯函数校验层
 *
 * 严格约束：所有部门划分、角色搭配、群聊与自动化方案均必须由真实 AI 模型生成与调优，
 * 本模块不包含任何本地硬编码行业模板或启发式造数兜底，仅负责：
 * 1. 类型契约定义与 AI 输出 JSON 的平衡提取、严格校验与结构归一化
 * 2. 岗位职责边界、红线禁区、人工拍板门禁的护栏 System Prompt 编译（纵深防御防丢失）
 * 3. 与工作台现有智能体的两阶段唯一冲突/复用匹配分析
 * 4. 对话流/指挥舱中的多部门编组场景意图检测
 */

export type OrgConsentMode = "ask" | "auto" | "always";
export type OrgComputerMode = "off" | "host" | "desktop-local" | "desktop-cloud";
export type OrgReasoningMode = "auto" | "always" | "off";
export type OrgVariantTier = "lite" | "balanced" | "enterprise";
export type OrgMemberMergeStrategy = "create_new" | "reuse_align" | "reuse_keep";

export interface OrgDepartmentSpec {
  id: string;
  name: string;
  mission: string;
  boundaryNote: string;
  color: string;
}

export interface OrgRoleBoundarySpec {
  /** 核心职责范围 */
  responsibilities: string[];
  /** 严禁越界事项 / 红线禁区 */
  forbidden: string[];
  /** 必须交由用户人工拍板或审批的节点 */
  humanGates: string[];
  /** 上下游协作交接岗位名 */
  handoffTo: string[];
  /** 运行时权限审批级别 */
  consentMode: OrgConsentMode;
  /** 本机终端与文件系统挂载边界 */
  computer: OrgComputerMode;
  /** 是否启用专属活体浏览器 */
  allowBrowser: boolean;
  /** 偏好 Coding CLI ID（如 claude / codex / cursor / agy） */
  agentCli?: string;
  /** 绑定的工程工作目录 */
  agentCwd?: string;
  /** 按角色精准关闭的共享技能 key */
  disabledSkills: string[];
  /** 按角色精准关闭的插件 ID */
  disabledPlugins: string[];
  /** 按角色精准关闭的 MCP Server ID */
  disabledMcpServers: string[];
}

export interface OrgMemberDraft {
  id: string;
  enabled: boolean;
  name: string;
  role: string;
  persona: string;
  section: string;
  isMaster?: boolean;
  chiefOfStaff?: boolean;
  managedSections?: string[];
  providerId?: string;
  modelHint?: string;
  reasoning: OrgReasoningMode;
  /** 岗位基础专业指令（不含自动拼接的边界护栏段落） */
  basePrompt: string;
  /** 用户手动覆写完整 System Prompt 时生效；缺失的红线禁区与拍板门禁仍强制兜底追加 */
  customSystemPrompt?: string;
  boundary: OrgRoleBoundarySpec;
  /** 匹配到的工作台现有同名/同职能智能体 ID */
  matchedExistingBotId?: string;
  matchedExistingBotName?: string;
  matchedReason?: "exact_name" | "similar_role";
  /** 与现有智能体的冲突/合并策略 */
  mergeStrategy: OrgMemberMergeStrategy;
}

export interface OrgGroupDraft {
  id: string;
  enabled: boolean;
  name: string;
  goal: string;
  memberNames: string[];
  maxTurns: number;
}

export interface OrgRoutineDraft {
  id: string;
  enabled: boolean;
  name: string;
  botName: string;
  cron: string;
  prompt: string;
  /** 默认 false：落盘为暂停态，确认后才开启定时调度 */
  activateImmediately: boolean;
}

export interface OrgPipelineStepDraft {
  id: string;
  title: string;
  botName: string;
  promptTemplate: string;
}

export interface OrgPipelineTriggerDraft {
  kind: "folder_watch" | "git_change" | "webhook_inbound" | "schedule" | "manual";
  cron?: string;
  watchPath?: string;
  extensions?: string;
  debounceMs?: number;
}

export interface OrgPipelineDraft {
  id: string;
  enabled: boolean;
  name: string;
  description: string;
  trigger: OrgPipelineTriggerDraft;
  steps: OrgPipelineStepDraft[];
  createIssueOnFinish: boolean;
  /** 默认 false：安全暂停态落盘 */
  activateImmediately: boolean;
}

export interface OrgBlueprintVariant {
  id: string;
  tier: OrgVariantTier;
  title: string;
  badge: string;
  summary: string;
  accent: string;
  departments: OrgDepartmentSpec[];
  members: OrgMemberDraft[];
  groups: OrgGroupDraft[];
  routines: OrgRoutineDraft[];
  pipelines: OrgPipelineDraft[];
  recommendedPlugins: string[];
}

export interface OrgExistingBotSummary {
  id: string;
  name: string;
  role: string;
  persona?: string;
  section?: string;
  isMaster?: boolean;
}

export interface OrgEnvironmentContext {
  existingBots?: OrgExistingBotSummary[];
  providers?: Array<{ id: string; name: string; kind?: string; model?: string; cliName?: string; isDefault?: boolean }>;
  installedClis?: Array<{ id: string; label: string; installed: boolean; ready?: boolean }>;
  installedPlugins?: Array<{ id: string; name: string; description?: string; enabled: boolean }>;
  mcpServers?: Array<{ id: string; name: string; tools?: number; enabled?: boolean }>;
  skills?: Array<{ key: string; name?: string; description?: string }>;
  preferredCwd?: string;
  preferredTier?: OrgVariantTier;
  strictIsolation?: boolean;
}

export interface OrgArchitectResult {
  scenario: string;
  domainLabel: string;
  source: "llm";
  providerId: string;
  providerName: string;
  modelLabel: string;
  recommendedTier: OrgVariantTier;
  rationale: string;
  variants: OrgBlueprintVariant[];
  changeLog?: string[];
}

export interface OrgRefineResult {
  variant: OrgBlueprintVariant;
  source: "llm";
  providerId: string;
  providerName: string;
  modelLabel: string;
  changeLog: string[];
  rationale: string;
}

const DEPT_PALETTE = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#db2777",
  "#0891b2",
  "#4f46e5",
];

const TIER_ACCENT: Record<OrgVariantTier, string> = {
  lite: "#0891b2",
  balanced: "#2563eb",
  enterprise: "#7c3aed",
};

function slugifyId(prefix: string, seed: string, idx = 0): string {
  const clean = seed
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20);
  return `${prefix}-${clean || "item"}-${idx}`;
}

function uniqueStrings(items: Array<string | undefined | null>, max = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const v = String(raw ?? "").trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * 把成员的基础定位与可视化边界配置，实时编译为带明确护栏段落的完整 System Prompt。
 * 纵深防御：即使设置了 customSystemPrompt，任何未出现在正文中的红线禁区与人工拍板门禁也会强制追加。
 */
export function compileMemberSystemPrompt(
  member: Pick<
    OrgMemberDraft,
    | "name"
    | "role"
    | "persona"
    | "section"
    | "isMaster"
    | "chiefOfStaff"
    | "managedSections"
    | "basePrompt"
    | "customSystemPrompt"
    | "boundary"
  >,
): string {
  if (member.customSystemPrompt && member.customSystemPrompt.trim()) {
    const manual = member.customSystemPrompt.trim();
    const missingForbidden = member.boundary.forbidden.filter((f) => f.trim() && !manual.includes(f.trim()));
    const missingGates = member.boundary.humanGates.filter((g) => g.trim() && !manual.includes(g.trim()));
    if (missingForbidden.length === 0 && missingGates.length === 0) {
      return manual;
    }
    const extra: string[] = [manual, "", "【强制安全边界补充】"];
    for (const f of missingForbidden) extra.push(`- 严禁：${f}`);
    for (const g of missingGates) extra.push(`- 遇到以下节点必须暂停并请用户确认：${g}`);
    return extra.join("\n").trim();
  }

  const leadBadge = member.isMaster
    ? "你是全局总主控，统筹跨部门任务拆解、派工与最终质量把关。"
    : member.chiefOfStaff
      ? `你是「${member.section}」部门主管（Chief），统筹本部门分工与异常复核。`
      : `你隶属「${member.section || "协作团队"}」部门，专注在授权边界内交付高质量成果。`;

  const lines: string[] = [
    `你是「${member.name}」（${member.role}）。人设与工作风格：${member.persona}。`,
    leadBadge,
  ];

  if (member.basePrompt.trim()) {
    lines.push("", member.basePrompt.trim());
  }

  if (member.boundary.responsibilities.length > 0) {
    lines.push(
      "",
      "【核心职责边界】",
      ...member.boundary.responsibilities.map((r, i) => `${i + 1}. ${r}`),
    );
  }

  if (member.boundary.forbidden.length > 0) {
    lines.push(
      "",
      "【严禁越界红线】",
      ...member.boundary.forbidden.map((f) => `- 严禁：${f}`),
    );
  }

  if (member.boundary.humanGates.length > 0) {
    lines.push(
      "",
      "【人工拍板与审批门禁】",
      ...member.boundary.humanGates.map((g) => `- 遇到以下节点必须暂停并请用户确认：${g}`),
    );
  }

  const managed = uniqueStrings(member.managedSections ?? []);
  const handoffs = uniqueStrings(member.boundary.handoffTo ?? []);
  if (managed.length > 0 || handoffs.length > 0) {
    lines.push("", "【跨岗协作与交接契约】");
    if (managed.length > 0) {
      lines.push(`- 管辖与协调部门：${managed.join("、")}`);
    }
    if (handoffs.length > 0) {
      lines.push(`- 上下游标准交接对象：${handoffs.join("、")}（跨出本岗边界事项请主动移交对应专岗，勿越权代劳）`);
    }
  }

  return lines.join("\n").trim();
}

/**
 * 根据岗位权限边界与本机环境补充默认最小权限隔离（如 computer="off" 自动屏蔽内置 computer MCP）
 */
function inferDefaultIsolations(
  isReviewer: boolean,
  computer: OrgComputerMode,
  env?: OrgEnvironmentContext,
): Pick<OrgRoleBoundarySpec, "disabledPlugins" | "disabledMcpServers" | "disabledSkills"> {
  const strict = Boolean(env?.strictIsolation);
  const disabledPlugins: string[] = [];
  const disabledMcpServers: string[] = [];
  const disabledSkills: string[] = [];

  if (computer === "off" && (env?.mcpServers ?? []).some((s) => s.id === "computer")) {
    disabledMcpServers.push("computer");
  }

  if (isReviewer || strict) {
    for (const srv of env?.mcpServers ?? []) {
      if (srv.enabled === false) continue;
      if (isReviewer && /write|shell|exec|postgres|mysql|sqlite|deploy|trade|payment/i.test(`${srv.id} ${srv.name}`)) {
        disabledMcpServers.push(srv.id);
      }
    }
    for (const sk of env?.skills ?? []) {
      if (isReviewer && /deploy|publish|delete|shell|trade|payment/i.test(`${sk.key} ${sk.name ?? ""}`)) {
        disabledSkills.push(sk.key);
      }
    }
  }

  return {
    disabledPlugins: uniqueStrings(disabledPlugins),
    disabledMcpServers: uniqueStrings(disabledMcpServers),
    disabledSkills: uniqueStrings(disabledSkills),
  };
}

/**
 * 将 AI 生成的草案成员与工作台现有智能体进行冲突/复用匹配分析：
 * - 两阶段唯一认领（先精确同名匹配，再近似职能匹配），杜绝多个草案岗位撞上同一个存量 Bot
 * - preserveUserChoices=true 时（UI 交互编辑态），保留用户已手动勾选的 isMaster 与 mergeStrategy
 */
export function attachExistingBotMatches(
  variant: OrgBlueprintVariant,
  existingBots: OrgExistingBotSummary[] = [],
  opts?: { preserveUserChoices?: boolean },
): OrgBlueprintVariant {
  const preserve = Boolean(opts?.preserveUserChoices);
  const hasExistingMaster = existingBots.some((b) => b.isMaster);
  const claimedIds = new Set<string>();

  const exactMatchByMemberId = new Map<string, OrgExistingBotSummary>();
  for (const m of variant.members) {
    const exact = existingBots.find(
      (b) => !claimedIds.has(b.id) && b.name.trim().toLowerCase() === m.name.trim().toLowerCase(),
    );
    if (exact) {
      claimedIds.add(exact.id);
      exactMatchByMemberId.set(m.id, exact);
    }
  }

  const nextMembers = variant.members.map((m) => {
    const exact = exactMatchByMemberId.get(m.id);
    const similar =
      exact ??
      existingBots.find((b) => {
        if (claimedIds.has(b.id)) return false;
        const bRole = b.role.trim().toLowerCase();
        const mRole = m.role.trim().toLowerCase();
        return bRole.length >= 2 && mRole.length >= 2 && (bRole === mRole || bRole.includes(mRole) || mRole.includes(bRole));
      });

    if (similar && !exact) {
      claimedIds.add(similar.id);
    }

    if (!similar) {
      return {
        ...m,
        isMaster: preserve ? m.isMaster : hasExistingMaster ? false : m.isMaster,
        matchedExistingBotId: undefined,
        matchedExistingBotName: undefined,
        matchedReason: undefined,
        mergeStrategy: "create_new" as const,
      };
    }

    const reason: "exact_name" | "similar_role" = exact ? "exact_name" : "similar_role";
    const sameMatchedAsBefore = preserve && m.matchedExistingBotId === similar.id;
    const nextStrategy: OrgMemberMergeStrategy = sameMatchedAsBefore
      ? m.mergeStrategy
      : reason === "exact_name"
        ? "reuse_align"
        : "create_new";

    const nextIsMaster = preserve
      ? m.isMaster
      : hasExistingMaster && similar.isMaster
        ? true
        : hasExistingMaster
          ? false
          : m.isMaster;

    return {
      ...m,
      isMaster: nextIsMaster,
      matchedExistingBotId: similar.id,
      matchedExistingBotName: similar.name,
      matchedReason: reason,
      mergeStrategy: nextStrategy,
    };
  });

  return {
    ...variant,
    members: nextMembers,
  };
}

/**
 * 严格校验并归一化 AI 模型返回的单套搭配方案 JSON。
 * 若 AI 未产出至少 1 位有效成员，直接返回 null（绝不使用硬编码模板伪造）。
 */
export function normalizeAiVariant(
  raw: Record<string, unknown>,
  opts: {
    defaultTier?: OrgVariantTier;
    variantIndex?: number;
    previousVariant?: OrgBlueprintVariant;
    env?: OrgEnvironmentContext;
    preserveUserChoices?: boolean;
  } = {},
): OrgBlueprintVariant | null {
  const { defaultTier = "balanced", variantIndex = 0, previousVariant, env, preserveUserChoices = false } = opts;
  const tierRaw = String(raw.tier ?? previousVariant?.tier ?? defaultTier);
  const tier: OrgVariantTier =
    tierRaw === "lite" || tierRaw === "balanced" || tierRaw === "enterprise" ? tierRaw : defaultTier;

  const rawMembers = Array.isArray(raw.members) ? (raw.members as Array<Record<string, unknown>>) : [];
  if (rawMembers.length === 0) return null;

  const strict = Boolean(env?.strictIsolation);
  const seenNames = new Set<string>();
  const members: OrgMemberDraft[] = rawMembers
    .map((rm, idx): OrgMemberDraft | null => {
      const rawName = String(rm.name ?? "").trim().slice(0, 28);
      const role = String(rm.role ?? "").trim().slice(0, 36);
      if (!rawName || !role) return null;
      let name = rawName;
      if (seenNames.has(name)) name = `${rawName} ${idx + 1}`;
      seenNames.add(name);

      const section = String(rm.section ?? "核心协作部").trim().slice(0, 24) || "核心协作部";
      const rb = (rm.boundary && typeof rm.boundary === "object" ? rm.boundary : {}) as Record<string, unknown>;
      const isReviewer = /审阅|风控|审计|合规|质检|证伪|review|audit|qa/i.test(`${name} ${role}`);

      const consentRaw = String(rb.consentMode ?? rm.consentMode ?? (strict || isReviewer ? "ask" : "auto"));
      const consentMode: OrgConsentMode = strict
        ? "ask"
        : consentRaw === "ask" || consentRaw === "auto" || consentRaw === "always"
          ? consentRaw
          : "ask";

      const compRaw = String(rb.computer ?? rm.computer ?? "off");
      const computer: OrgComputerMode =
        compRaw === "host" || compRaw === "desktop-local" || compRaw === "desktop-cloud"
          ? strict && isReviewer
            ? "off"
            : compRaw
          : "off";

      const reasoningRaw = String(rm.reasoning ?? (rm.isMaster || isReviewer ? "always" : "auto"));
      const reasoning: OrgReasoningMode =
        reasoningRaw === "always" || reasoningRaw === "off" || reasoningRaw === "auto" ? reasoningRaw : "auto";

      const iso = inferDefaultIsolations(isReviewer, computer, env);

      return {
        id: slugifyId("mem", name, idx + 1),
        enabled: rm.enabled !== false,
        name,
        role,
        persona: String(rm.persona ?? "专业严谨、边界清晰、结论先行").trim().slice(0, 80),
        section,
        isMaster: Boolean(rm.isMaster),
        chiefOfStaff: Boolean(rm.chiefOfStaff),
        managedSections: Array.isArray(rm.managedSections)
          ? uniqueStrings(rm.managedSections.map((x) => String(x)))
          : undefined,
        modelHint: rm.modelHint ? String(rm.modelHint).trim() : undefined,
        reasoning,
        basePrompt: String(rm.basePrompt ?? rm.systemPrompt ?? `围绕当前场景履行「${role}」职责并严守边界。`)
          .trim()
          .slice(0, 1400),
        mergeStrategy: "create_new",
        boundary: {
          responsibilities:
            Array.isArray(rb.responsibilities) && rb.responsibilities.length > 0
              ? uniqueStrings(rb.responsibilities.map((x) => String(x)), 8)
              : [`负责「${role}」范围内的专业分析与交付`],
          forbidden:
            Array.isArray(rb.forbidden) && rb.forbidden.length > 0
              ? uniqueStrings(rb.forbidden.map((x) => String(x)), 8)
              : [isReviewer ? "严禁直接修改上游源码或原件，保持独立审查" : "严禁越出授权范围执行不可逆外部操作"],
          humanGates:
            Array.isArray(rb.humanGates) && rb.humanGates.length > 0
              ? uniqueStrings(rb.humanGates.map((x) => String(x)), 8)
              : ["涉及对外发布、删除覆盖或关键方向决策时必须请用户确认"],
          handoffTo: Array.isArray(rb.handoffTo) ? uniqueStrings(rb.handoffTo.map((x) => String(x)), 8) : [],
          consentMode,
          computer,
          allowBrowser: Boolean(rb.allowBrowser ?? rm.allowBrowser),
          agentCli: rb.agentCli ? String(rb.agentCli).trim() : undefined,
          agentCwd: rb.agentCwd ? String(rb.agentCwd).trim() : env?.preferredCwd,
          disabledSkills: Array.isArray(rb.disabledSkills)
            ? uniqueStrings(rb.disabledSkills.map((x) => String(x)))
            : iso.disabledSkills,
          disabledPlugins: Array.isArray(rb.disabledPlugins)
            ? uniqueStrings(rb.disabledPlugins.map((x) => String(x)))
            : iso.disabledPlugins,
          disabledMcpServers: Array.isArray(rb.disabledMcpServers)
            ? uniqueStrings([
                ...rb.disabledMcpServers.map((x) => String(x)),
                ...(computer === "off" && (env?.mcpServers ?? []).some((s) => s.id === "computer") ? ["computer"] : []),
              ])
            : iso.disabledMcpServers,
        },
      };
    })
    .filter((x): x is OrgMemberDraft => !!x);

  if (members.length === 0) return null;

  // 部门列表归一化：确保 AI 输出的所有成员所属 section 都有对应部门容器
  const rawDepts = Array.isArray(raw.departments) ? (raw.departments as Array<Record<string, unknown>>) : [];
  const deptMap = new Map<string, OrgDepartmentSpec>();
  rawDepts.forEach((rd, idx) => {
    const name = String(rd.name ?? "").trim().slice(0, 24);
    if (!name) return;
    deptMap.set(name, {
      id: slugifyId("dept", name, idx + 1),
      name,
      mission: String(rd.mission ?? `${name}专业职能履约`).trim().slice(0, 140),
      boundaryNote: String(rd.boundaryNote ?? "遵循最小权限与跨部门交接门禁").trim().slice(0, 140),
      color: DEPT_PALETTE[idx % DEPT_PALETTE.length]!,
    });
  });
  for (const m of members) {
    if (!deptMap.has(m.section)) {
      const idx = deptMap.size;
      deptMap.set(m.section, {
        id: slugifyId("dept", m.section, idx + 1),
        name: m.section,
        mission: `承担「${m.section}」核心职能与跨岗协同`,
        boundaryNote: "严格遵守岗位红线禁区与人工拍板门禁",
        color: DEPT_PALETTE[idx % DEPT_PALETTE.length]!,
      });
    }
  }

  const memberNameSet = new Set(members.map((m) => m.name));
  const rawGroups = Array.isArray(raw.groups) ? (raw.groups as Array<Record<string, unknown>>) : [];
  const groups: OrgGroupDraft[] = rawGroups
    .map((rg, idx): OrgGroupDraft | null => {
      const name = String(rg.name ?? "").trim().slice(0, 36);
      const names = Array.isArray(rg.memberNames)
        ? uniqueStrings(rg.memberNames.map((x) => String(x))).filter((n) => memberNameSet.has(n))
        : [];
      if (!name || names.length < 2) return null;
      return {
        id: slugifyId("grp", name, idx + 1),
        enabled: rg.enabled !== false,
        name,
        goal: String(rg.goal ?? "跨岗接力协同与质量把关").trim().slice(0, 160),
        memberNames: names,
        maxTurns: Math.max(2, Math.min(10, Number(rg.maxTurns ?? 6) || 6)),
      };
    })
    .filter((x): x is OrgGroupDraft => !!x);

  const rawRoutines = Array.isArray(raw.routines) ? (raw.routines as Array<Record<string, unknown>>) : null;
  const routines: OrgRoutineDraft[] = rawRoutines
    ? rawRoutines
        .map((rr, idx): OrgRoutineDraft | null => {
          const name = String(rr.name ?? "").trim().slice(0, 44);
          const botName = String(rr.botName ?? members[0]?.name ?? "").trim();
          const prompt = String(rr.prompt ?? "").trim();
          if (!name || !prompt || !memberNameSet.has(botName)) return null;
          return {
            id: slugifyId("rtn", name, idx + 1),
            enabled: rr.enabled !== false,
            name,
            botName,
            cron: String(rr.cron ?? "0 9 * * 1-5").trim(),
            prompt: prompt.slice(0, 400),
            activateImmediately: false,
          };
        })
        .filter((x): x is OrgRoutineDraft => !!x)
    : previousVariant?.routines ?? [];

  const rawPipelines = Array.isArray(raw.pipelines) ? (raw.pipelines as Array<Record<string, unknown>>) : null;
  const pipelines: OrgPipelineDraft[] = rawPipelines
    ? rawPipelines
        .map((rp, idx): OrgPipelineDraft | null => {
          const name = String(rp.name ?? "").trim().slice(0, 44);
          const rawSteps = Array.isArray(rp.steps) ? (rp.steps as Array<Record<string, unknown>>) : [];
          const steps: OrgPipelineStepDraft[] = rawSteps
            .map((st, sIdx): OrgPipelineStepDraft | null => {
              const title = String(st.title ?? "").trim().slice(0, 40);
              const botName = String(st.botName ?? members[0]?.name ?? "").trim();
              const promptTemplate = String(st.promptTemplate ?? "").trim();
              if (!title || !promptTemplate) return null;
              return {
                id: `st-${sIdx + 1}`,
                title,
                botName: memberNameSet.has(botName) ? botName : (members[0]?.name ?? botName),
                promptTemplate: promptTemplate.slice(0, 400),
              };
            })
            .filter((x): x is OrgPipelineStepDraft => !!x);
          if (!name || steps.length === 0) return null;
          const trigObj = (rp.trigger && typeof rp.trigger === "object" ? rp.trigger : {}) as Record<string, unknown>;
          const tKindRaw = String(trigObj.kind ?? "manual");
          const kind: OrgPipelineTriggerDraft["kind"] =
            tKindRaw === "folder_watch" ||
            tKindRaw === "git_change" ||
            tKindRaw === "webhook_inbound" ||
            tKindRaw === "schedule"
              ? tKindRaw
              : "manual";
          return {
            id: slugifyId("pipe", name, idx + 1),
            enabled: rp.enabled !== false,
            name,
            description: String(rp.description ?? "多智能体事件触发自动化协同").trim().slice(0, 140),
            trigger: {
              kind,
              cron: trigObj.cron ? String(trigObj.cron) : undefined,
              watchPath: trigObj.watchPath ? String(trigObj.watchPath) : undefined,
              extensions: trigObj.extensions ? String(trigObj.extensions) : undefined,
              debounceMs: Number(trigObj.debounceMs ?? 3000) || 3000,
            },
            steps,
            createIssueOnFinish: Boolean(rp.createIssueOnFinish),
            activateImmediately: false,
          };
        })
        .filter((x): x is OrgPipelineDraft => !!x)
    : previousVariant?.pipelines ?? [];

  const title =
    String(raw.title ?? previousVariant?.title ?? "").trim().slice(0, 44) ||
    `${tier === "lite" ? "轻量" : tier === "enterprise" ? "全编制" : "标准"} AI 组织方案`;

  const normalized: OrgBlueprintVariant = {
    id: previousVariant?.id ?? `var-${tier}-${variantIndex}`,
    tier,
    title,
    badge: String(raw.badge ?? `${deptMap.size} 部门 · ${members.length} 成员`).trim().slice(0, 36),
    summary: String(raw.summary ?? previousVariant?.summary ?? "由 AI 基于你的业务场景量身规划的部门与边界方案")
      .trim()
      .slice(0, 200),
    accent: previousVariant?.accent ?? TIER_ACCENT[tier],
    departments: Array.from(deptMap.values()),
    members,
    groups,
    routines,
    pipelines,
    recommendedPlugins: Array.isArray(raw.recommendedPlugins)
      ? uniqueStrings(raw.recommendedPlugins.map((x) => String(x)))
      : previousVariant?.recommendedPlugins ?? [],
  };

  return attachExistingBotMatches(normalized, env?.existingBots ?? [], { preserveUserChoices });
}

/**
 * 校验并归一化 AI 生成的完整多梯度组织方案响应
 */
export function normalizeAiArchitectPayload(
  parsed: Record<string, unknown>,
  meta: {
    scenario: string;
    providerId: string;
    providerName: string;
    modelLabel: string;
    env?: OrgEnvironmentContext;
  },
): OrgArchitectResult | null {
  const rawVars = Array.isArray(parsed.variants)
    ? (parsed.variants as Array<Record<string, unknown>>)
    : [];
  const defaultTiers: OrgVariantTier[] = ["lite", "balanced", "enterprise"];
  const variants: OrgBlueprintVariant[] = [];
  const seenTiers = new Set<OrgVariantTier>();

  rawVars.forEach((rv, idx) => {
    const fallbackTier = defaultTiers[idx % defaultTiers.length]!;
    const v = normalizeAiVariant(rv, {
      defaultTier: fallbackTier,
      variantIndex: idx,
      env: meta.env,
    });
    if (!v) return;
    // 若 AI 返回多个相同 tier，顺位分配未占用的 tier 便于 UI 对比切换
    let finalTier = v.tier;
    if (seenTiers.has(finalTier)) {
      const free = defaultTiers.find((t) => !seenTiers.has(t));
      if (free) finalTier = free;
    }
    seenTiers.add(finalTier);
    variants.push({ ...v, tier: finalTier, id: `var-${finalTier}-${idx}` });
  });

  if (variants.length === 0) return null;

  const recRaw = String(parsed.recommendedTier ?? "");
  const recommendedTier: OrgVariantTier =
    (recRaw === "lite" || recRaw === "balanced" || recRaw === "enterprise") &&
    variants.some((v) => v.tier === recRaw)
      ? recRaw
      : variants.find((v) => v.tier === "balanced")?.tier ?? variants[0]!.tier;

  return {
    scenario: meta.scenario,
    domainLabel: String(parsed.domainLabel ?? "定制业务场景").trim().slice(0, 36) || "定制业务场景",
    source: "llm",
    providerId: meta.providerId,
    providerName: meta.providerName,
    modelLabel: meta.modelLabel,
    recommendedTier,
    rationale: String(parsed.rationale ?? "已由 AI 按你的场景目标、部门分工与最小权限边界完成定制规划。")
      .trim()
      .slice(0, 280),
    variants,
  };
}

/**
 * 对话流/指挥舱中的「新场景组织编排」意图轻量检测器：
 * 只在用户明显描述「组建部门/搭配团队/跨角色新业务场景分工」时返回 true，绝不误伤普通问答
 */
export function detectScenarioArchitectIntent(text: string): {
  matched: boolean;
  reason?: string;
} {
  const clean = String(text || "").trim();
  if (clean.length < 8 || clean.startsWith("/")) return { matched: false };

  if (
    /(?:智能生成|组建|搭建|成立|配一套|拉一支|拉个|建几个|建个|设计一套|规划一套)[^。！？!\n]{0,36}(?:部门|团队|小队|组织|智能体组合|编队|班子|搭配)/.test(
      clean,
    ) ||
    /(?:部门|团队|多个智能体|多智能体)[^。！？!\n]{0,20}(?:怎么搭配|如何分工|怎么编排|边界|协同方案)/.test(clean)
  ) {
    return { matched: true, reason: "检测到团队/部门编组与角色搭配需求" };
  }

  const roleHits = [
    /架构|研发|开发|代码/,
    /审阅|质检|测试|风控|合规|审计/,
    /调研|情报|选品|数据/,
    /设计|内容|文案|运营|客服/,
  ].filter((re) => re.test(clean)).length;

  if (
    clean.length >= 26 &&
    roleHits >= 3 &&
    /场景|项目|业务|负责|分工|协作|配合|流程|部门/.test(clean)
  ) {
    return { matched: true, reason: "检测到跨多职能协同的复杂业务场景" };
  }

  return { matched: false };
}

/**
 * 从可能包含推理前后缀、```json 围栏或尾部 {{trigger.path}} 提示文本的模型输出中，
 * 安全平衡扫描并解析顶层 JSON 对象
 */
export function extractBalancedJsonObject(rawText: string): Record<string, unknown> | null {
  const str = String(rawText || "").trim();
  if (!str) return null;

  const fenced = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() || str;

  const start = candidate.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(start, i + 1)) as Record<string, unknown>;
        } catch {
          break;
        }
      }
    }
  }

  const lastEnd = candidate.lastIndexOf("}");
  if (lastEnd <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, lastEnd + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface OrgBoundaryAuditItem {
  id: string;
  level: "ok" | "warn" | "risk";
  title: string;
  detail: string;
  memberId?: string;
  fixable?: "tighten_overpriv" | "add_guardrails";
}

export interface OrgBoundaryAuditReport {
  score: number;
  grade: "excellent" | "good" | "warn";
  riskCount: number;
  warnCount: number;
  passCount: number;
  items: OrgBoundaryAuditItem[];
}

const AUDIT_REVIEWER_RE = /审阅|审查|风控|合规|审计|质检|证伪|安全|review|audit|qa|critic/i;
const AUDIT_EXECUTOR_RE = /代码|工程|开发|全栈|主程|执行|前端|后端|ios|android|脚本|运维|devops|coder|dev|eng/i;

/**
 * 实时边界健康体检与越权风险雷达：
 * 对任意组织草案（AI 新生成、手动调整、或从现有工作台载入）做分权制衡、权限过宽与红线完整度审计。
 */
export function auditVariantBoundaries(
  variant: OrgBlueprintVariant,
  existingBots: OrgExistingBotSummary[] = [],
): OrgBoundaryAuditReport {
  const active = variant.members.filter((m) => m.enabled);
  const items: OrgBoundaryAuditItem[] = [];
  let score = 100;

  if (active.length === 0) {
    return {
      score: 0,
      grade: "warn",
      riskCount: 1,
      warnCount: 0,
      passCount: 0,
      items: [{ id: "no-member", level: "risk", title: "尚未启用任何岗位", detail: "请至少勾选 1 位成员后再部署。" }],
    };
  }

  // 1. 审阅/合规/风控岗越权检查（不应开 host 终端或 always 全自动）
  for (const m of active) {
    const isRev = AUDIT_REVIEWER_RE.test(`${m.name} ${m.role}`) && !/qa|自动化测试|测试工程/i.test(`${m.name} ${m.role}`);
    if (isRev && (m.boundary.computer !== "off" || m.boundary.consentMode === "always")) {
      score -= 18;
      items.push({
        id: `overpriv-rev-${m.id}`,
        level: "risk",
        title: `独立审阅/合规岗「${m.name}」权限过宽`,
        detail: `建议设为只读隔离（computer=off）与每次询问（ask），防止审阅岗直接改写业务文件。`,
        memberId: m.id,
        fixable: "tighten_overpriv",
      });
    } else if (m.boundary.consentMode === "always") {
      score -= 10;
      items.push({
        id: `always-mode-${m.id}`,
        level: "warn",
        title: `岗位「${m.name}」开启了全自动信任 (always)`,
        detail: "建议改为「安全自动 (auto)」或「每次询问 (ask)」以保留关键写入审批防线。",
        memberId: m.id,
        fixable: "tighten_overpriv",
      });
    }
  }

  // 2. 执行与审阅分权制衡检查
  const executors = active.filter((m) => AUDIT_EXECUTOR_RE.test(`${m.name} ${m.role}`) || m.boundary.computer === "host");
  const reviewers = active.filter((m) => AUDIT_REVIEWER_RE.test(`${m.name} ${m.role}`));
  if (active.length >= 2) {
    if (reviewers.length === 0) {
      score -= 12;
      items.push({
        id: "no-reviewer",
        level: "warn",
        title: "缺少独立审阅 / 质检 / 风控岗位",
        detail: "建议增加 1 位只读审阅或合规把关岗，形成「执行 + 独立复核」制衡闭环。",
      });
    } else {
      const separated =
        executors.length === 0 ||
        reviewers.some((r) => executors.every((e) => e.id === r.id || e.section !== r.section));
      items.push({
        id: "separation-ok",
        level: separated ? "ok" : "warn",
        title: separated ? "执行与审阅已实现跨部门分权" : "执行与审阅仍在同一部门",
        detail: separated
          ? `已配置 ${reviewers.length} 位独立把关岗，汇报线与执行部门隔离。`
          : "精简编制可接受；若属高敏或长周期项目，建议将审阅/合规岗拆分至独立部门。",
      });
      if (!separated && active.length >= 4) score -= 5;
    }
  }

  // 3. 红线禁区与人工拍板门禁完整性
  const missingGuard = active.filter((m) => m.boundary.forbidden.length === 0 || m.boundary.humanGates.length === 0);
  if (missingGuard.length > 0) {
    score -= Math.min(18, missingGuard.length * 6);
    items.push({
      id: "missing-guardrails",
      level: "warn",
      title: `${missingGuard.length} 位岗位缺少红线禁区或人工拍板节点`,
      detail: `涉及：${missingGuard.map((m) => m.name).join("、")}，建议补齐以防模型越界执行不可逆操作。`,
      memberId: missingGuard[0]?.id,
      fixable: "add_guardrails",
    });
  } else {
    items.push({
      id: "guardrails-complete",
      level: "ok",
      title: "全员职责红线与人工拍板门禁完备",
      detail: `${active.length} 位启用成员均已配置明确的禁区红线与审批门禁。`,
    });
  }

  // 4. 主控接替影响提示
  const existingMaster = existingBots.find((b) => b.isMaster);
  const incomingMaster = active.find((m) => m.isMaster && m.matchedExistingBotId !== existingMaster?.id);
  if (existingMaster && incomingMaster) {
    items.push({
      id: "master-override",
      level: "warn",
      title: `部署后将由「${incomingMaster.name}」接替现有主控「${existingMaster.name}」`,
      detail: "若不希望更换全局主控，请取消勾选该岗的「设为全局总主控」。",
      memberId: incomingMaster.id,
    });
  }

  // 5. 启用群聊有效性检查
  const activeNames = new Set(active.map((m) => m.name));
  const brokenGroups = variant.groups.filter(
    (g) => g.enabled && g.memberNames.filter((n) => activeNames.has(n)).length < 2,
  );
  if (brokenGroups.length > 0) {
    score -= 6;
    items.push({
      id: "group-too-small",
      level: "warn",
      title: `${brokenGroups.length} 个已勾选协同群不足 2 位启用成员`,
      detail: `「${brokenGroups.map((g) => g.name).join("、")}」部署时将被跳过，请在搭配页补全群成员。`,
    });
  }

  score = Math.max(0, Math.min(100, score));
  const riskCount = items.filter((i) => i.level === "risk").length;
  const warnCount = items.filter((i) => i.level === "warn").length;
  const passCount = items.filter((i) => i.level === "ok").length;
  const grade: OrgBoundaryAuditReport["grade"] =
    riskCount === 0 && score >= 88 ? "excellent" : riskCount === 0 && score >= 70 ? "good" : "warn";

  return { score, grade, riskCount, warnCount, passCount, items };
}

/** 一键收紧草案中的越权风险并补齐缺失的安全红线 */
export function hardenVariantBoundaries(variant: OrgBlueprintVariant): {
  variant: OrgBlueprintVariant;
  fixes: string[];
} {
  const next = structuredClone(variant);
  const fixes: string[] = [];
  next.members = next.members.map((m) => {
    if (!m.enabled) return m;
    const isRev = AUDIT_REVIEWER_RE.test(`${m.name} ${m.role}`) && !/qa|自动化测试|测试工程/i.test(`${m.name} ${m.role}`);
    const nextComputer: OrgComputerMode = isRev ? "off" : m.boundary.computer;
    const nextConsent: OrgConsentMode = isRev
      ? "ask"
      : m.boundary.consentMode === "always"
        ? "auto"
        : m.boundary.consentMode;
    const nextDisabledMcps = uniqueStrings([
      ...m.boundary.disabledMcpServers,
      ...(nextComputer === "off" ? ["computer"] : []),
    ]);

    if (nextComputer !== m.boundary.computer || nextConsent !== m.boundary.consentMode) {
      fixes.push(
        isRev
          ? `已收紧审阅/合规岗「${m.name}」为只读隔离 (computer=off) 与每次询问 (ask)`
          : `已将「${m.name}」审批模式从全自动放行收紧为安全自动 (auto)`,
      );
    }
    const addedForbid = m.boundary.forbidden.length === 0;
    const addedGate = m.boundary.humanGates.length === 0;
    if (addedForbid || addedGate) {
      fixes.push(`已为「${m.name}」补齐缺失的${addedForbid ? "红线禁区" : ""}${addedForbid && addedGate ? "与" : ""}${addedGate ? "人工拍板门禁" : ""}`);
    }

    return {
      ...m,
      boundary: {
        ...m.boundary,
        computer: nextComputer,
        consentMode: nextConsent,
        disabledMcpServers: nextDisabledMcps,
        forbidden:
          m.boundary.forbidden.length > 0
            ? m.boundary.forbidden
            : [isRev ? "严禁直接修改业务源码或原件，保持独立审查" : "严禁越出授权目录执行不可逆外部操作或外发敏感数据"],
        humanGates:
          m.boundary.humanGates.length > 0
            ? m.boundary.humanGates
            : ["涉及对外发布、删除覆盖、扣费或关键方向决策前必须请用户拍板"],
      },
    };
  });
  return { variant: next, fixes };
}

/** 从一段现有 systemPrompt 中反解结构化护栏段落（便于载入现有工作台组织后继续可视化编辑） */
function extractPromptSections(prompt?: string): {
  basePrompt: string;
  responsibilities: string[];
  forbidden: string[];
  humanGates: string[];
} {
  const raw = String(prompt || "").trim();
  if (!raw) return { basePrompt: "", responsibilities: [], forbidden: [], humanGates: [] };

  const respMatch = raw.match(/【核心职责边界】([\s\S]*?)(?=\n【|$)/);
  const forbidMatch = raw.match(/【严禁越界红线】([\s\S]*?)(?=\n【|$)/);
  const gateMatch = raw.match(/【人工拍板与审批门禁】([\s\S]*?)(?=\n【|$)/);

  const parseBullets = (block?: string) =>
    (block || "")
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-•*]|\d+\.)\s*/, "").replace(/^(?:严禁：|遇到以下节点必须暂停并请用户确认：)/, "").trim())
      .filter(Boolean)
      .slice(0, 8);

  const baseCut = raw.split(/\n【(?:核心职责边界|严禁越界红线|人工拍板与审批门禁|跨岗协作与交接契约)】/)[0]?.trim() || raw;
  return {
    basePrompt: baseCut.slice(0, 1200),
    responsibilities: parseBullets(respMatch?.[1]),
    forbidden: parseBullets(forbidMatch?.[1]),
    humanGates: parseBullets(gateMatch?.[1]),
  };
}

/**
 * 将当前工作台已有的部门、智能体、群聊与例行任务装入 OrgBlueprintVariant，
 * 让用户可以直接在架构师中可视化体检边界，或让 AI 增量重组优化现有组织！
 */
export function buildVariantFromExistingWorkspace(input: {
  bots: Array<{
    id: string;
    name: string;
    role: string;
    persona: string;
    section?: string;
    systemPrompt?: string;
    isMaster?: boolean;
    chiefOfStaff?: boolean;
    managedSections?: string[];
    providerId?: string;
    model?: string;
    reasoning?: OrgReasoningMode;
    computer?: OrgComputerMode;
    agentCli?: string;
    agentCwd?: string;
    disabledSkills?: string[];
    disabledPlugins?: string[];
    disabledMcpServers?: string[];
    consentMode?: OrgConsentMode;
    allowBrowser?: boolean;
  }>;
  groups?: Array<{ id: string; name: string; members: string[]; settings?: { goal?: string; maxTurns?: number } }>;
  routines?: Array<{ id: string; name: string; botId: string; cron?: string; prompt?: string; enabled?: boolean }>;
}): OrgBlueprintVariant {
  const botById = new Map(input.bots.map((b) => [b.id, b]));
  const deptMap = new Map<string, OrgDepartmentSpec>();

  const members: OrgMemberDraft[] = input.bots.map((b, idx) => {
    const sec = (b.section || "").trim() || (b.isMaster ? "指挥中枢" : "未分组协作池");
    if (!deptMap.has(sec)) {
      deptMap.set(sec, {
        id: slugifyId("dept", sec, deptMap.size + 1),
        name: sec,
        mission: `当前工作台已有部门「${sec}」`,
        boundaryNote: "已从现有工作台载入，可直接可视化编辑边界或让 AI 重组优化",
        color: DEPT_PALETTE[deptMap.size % DEPT_PALETTE.length]!,
      });
    }
    const parsedPrompt = extractPromptSections(b.systemPrompt);
    const computer: OrgComputerMode = b.computer || "off";
    return {
      id: `live-${b.id}`,
      enabled: true,
      name: b.name,
      role: b.role || "通用助手",
      persona: b.persona || "专业可靠",
      section: sec,
      isMaster: Boolean(b.isMaster),
      chiefOfStaff: Boolean(b.chiefOfStaff),
      managedSections: b.managedSections ? [...b.managedSections] : undefined,
      providerId: b.providerId,
      modelHint: b.model,
      reasoning: b.reasoning || "auto",
      basePrompt: parsedPrompt.basePrompt || `在「${sec}」履行「${b.role || b.name}」职责。`,
      matchedExistingBotId: b.id,
      matchedExistingBotName: b.name,
      matchedReason: "exact_name",
      mergeStrategy: "reuse_align",
      boundary: {
        responsibilities:
          parsedPrompt.responsibilities.length > 0
            ? parsedPrompt.responsibilities
            : [`负责「${b.role || b.name}」专业任务与交付`],
        forbidden: parsedPrompt.forbidden,
        humanGates: parsedPrompt.humanGates,
        handoffTo: [],
        consentMode: b.consentMode || "ask",
        computer,
        allowBrowser: Boolean(b.allowBrowser),
        agentCli: b.agentCli,
        agentCwd: b.agentCwd,
        disabledSkills: [...(b.disabledSkills ?? [])],
        disabledPlugins: [...(b.disabledPlugins ?? [])],
        disabledMcpServers: [...(b.disabledMcpServers ?? [])],
      },
    };
  });

  const groups: OrgGroupDraft[] = (input.groups ?? [])
    .map((g, idx) => {
      const names = g.members.map((id) => botById.get(id)?.name).filter((n): n is string => Boolean(n));
      if (names.length < 2) return null;
      return {
        id: `live-grp-${g.id || idx}`,
        enabled: true,
        name: g.name,
        goal: g.settings?.goal || "协同执行与质量验收",
        memberNames: names,
        maxTurns: g.settings?.maxTurns || 6,
      };
    })
    .filter((x): x is OrgGroupDraft => Boolean(x));

  const routines: OrgRoutineDraft[] = (input.routines ?? [])
    .map((r, idx) => {
      const owner = botById.get(r.botId)?.name;
      if (!owner || !r.cron || !r.prompt) return null;
      return {
        id: `live-rtn-${r.id || idx}`,
        enabled: true,
        name: r.name,
        botName: owner,
        cron: r.cron,
        prompt: r.prompt,
        activateImmediately: Boolean(r.enabled),
      };
    })
    .filter((x): x is OrgRoutineDraft => Boolean(x));

  return {
    id: `var-workspace-${Date.now().toString(36)}`,
    tier: "balanced",
    title: "当前工作台现有组织（可诊断与 AI 重组）",
    badge: `${deptMap.size} 部门 · ${members.length} 成员 · 现网快照`,
    summary: "已完整载入你当前工作台的部门编制、权限档位、工具隔离与协同群；可直接体检边界或在下方让 AI 诊断重组。",
    accent: "#2563eb",
    departments: Array.from(deptMap.values()),
    members,
    groups,
    routines,
    pipelines: [],
    recommendedPlugins: [],
  };
}
