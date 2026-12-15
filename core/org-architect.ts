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
import { bindCapabilitiesForTask } from "./capability-binder";
import type { DeliverableKind, MissionDomain, VerifyRecipeStep } from "./mission-contract";

export type OrgVariantTier = "lite" | "balanced" | "enterprise";
export type OrgExecutionHorizon = "quick" | "long_running" | "recurring";

export interface OrgInitialContractDraft {
  title: string;
  goal: string;
  domain: MissionDomain;
  deliverables: Array<{
    id: string;
    title: string;
    kind: DeliverableKind;
    dependsOn?: string[];
    rubric?: string[];
    ownedPaths?: string[];
    ownerRole?: string;
    verifyRecipe?: VerifyRecipeStep[];
  }>;
}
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
  /**
   * 物理只读审阅/风控/合规边界（与桌面 GUI 操控 computer 解耦）：
   * true = 物理禁止改写外部源码、禁写仓 CLI、终端挂载内核只读沙箱，且不继承主控 Always 写提权；
   * false = 允许工程与终端读写（受审批档保护）。
   */
  readOnlyBoundary?: boolean;
  /** 宿主机/容器桌面 GUI 键鼠操控后端（off = 关闭屏幕键鼠操控；host = 挂载本机 GUI） */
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
  /** 通用执行角色定位（协调官 / 生产主力 / 独立终审官 / 按需专岗） */
  roleKind?: "coordinator" | "producer" | "evaluator" | "specialist";
  /** 按需激活触发标签（未命中当前任务关键词时 0ms 跳过，杜绝无关专岗空转） */
  activationTags?: string[];
  /** 系统自动从本机环境发现并匹配的高相关 Skills / MCP */
  boundSkills?: string[];
  boundMcps?: string[];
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
  /** 从现网导出时原本未分配任何部门（部署时若仍停留在占位未分组池则保持 section=null，不污染现网字段） */
  unassignedSection?: boolean;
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
  /** 从现网导出的已有定时例行 ID（部署时幂等更新或跳过） */
  existingRoutineId?: string;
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
  /** 从现网导出的已有事件流水线 ID（部署时原地更新而非重复新建） */
  existingPipelineId?: string;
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
  /** AI 自动推理的运行形态（快战 / 长程无人值守 Autopilot / 周期常驻运营） */
  executionHorizon?: OrgExecutionHorizon;
  /** 随组织方案一并生成的首份可执行 MissionContract 契约草案（部署即可一键开工） */
  initialContract?: OrgInitialContractDraft;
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

export const UNASSIGNED_SECTION_PLACEHOLDER = "未分组";

const CLI_ENGINE_IDS = new Set([
  "claude",
  "claude-code",
  "codex",
  "cursor",
  "agy",
  "antigravity",
  "gemini",
  "opencode",
  "qwen",
  "aider",
  "copilot",
  "amp",
  "cline",
  "kiro",
  "goose",
  "auggie",
  "droid",
]);

const GENERIC_MODEL_HINTS = new Set([
  "local",
  "ollama",
  "lmstudio",
  "auto",
  "default",
  "fast",
  "reasoning",
  "think",
  "cli",
  "api",
]);

/** 判断岗位是否属于纯独立审阅/合规/风控角色（排除需要跑测试脚本的 QA/自动化测试工程岗） */
export function isPureReviewerRole(name: string, role: string): boolean {
  const text = `${name || ""} ${role || ""}`;
  return (
    /审阅|审查|风控|合规|审计|红队|法务|证伪|review|reviewer|auditor|compliance|critic/i.test(text) &&
    !/qa|自动化测试|测试工程|安全研发|安全开发/i.test(text)
  );
}

/**
 * 智能解析草案中的 providerId / modelHint 与本机真实已配置供应商：
 * - 若 modelHint 是 CLI 引擎名（如 codex / claude / agy）或泛化词（如 local / auto），自动路由到匹配的 Provider 或 agentCli，
 *   绝不将 "codex" / "local" 等非模型 ID 脏写进 API 供应商的 bot.model（防止运行时 404 model_not_found）。
 */
export function resolveProviderAndModelFromHint(
  input: { providerId?: string; modelHint?: string; agentCli?: string },
  providers: Array<{
    id: string;
    name: string;
    kind?: string;
    model?: string;
    cliName?: string;
    isDefault?: boolean;
  }> = [],
): { providerId?: string; model?: string; agentCli?: string } {
  const explicitProv = input.providerId
    ? providers.find((p) => p.id === input.providerId)
    : undefined;
  const rawHint = String(input.modelHint ?? "").trim();
  const lowerHint = rawHint.toLowerCase();
  const normalizedCliHint =
    lowerHint === "claude-code" ? "claude" : lowerHint === "antigravity" ? "agy" : lowerHint;
  const isCliWord = CLI_ENGINE_IDS.has(lowerHint);
  const isGenericWord = GENERIC_MODEL_HINTS.has(lowerHint);

  let matchedProv = explicitProv;
  if (!matchedProv && rawHint) {
    matchedProv =
      providers.find((p) => p.id.toLowerCase() === lowerHint) ??
      providers.find((p) => p.cliName && p.cliName.toLowerCase() === normalizedCliHint) ??
      (lowerHint === "local" || lowerHint === "ollama" || lowerHint === "lmstudio"
        ? providers.find((p) => /ollama|lmstudio|local|本地|127\.0\.0\.1|localhost/i.test(`${p.name} ${p.model || ""}`))
        : undefined) ??
      providers.find(
        (p) =>
          p.name.toLowerCase().includes(lowerHint) ||
          (p.model && p.model.toLowerCase() === lowerHint),
      );
  }

  const resolvedCli =
    input.agentCli?.trim() ||
    (isCliWord ? normalizedCliHint : undefined);

  if (!rawHint || isCliWord || isGenericWord) {
    return {
      providerId: matchedProv?.id ?? explicitProv?.id,
      model: undefined,
      agentCli: resolvedCli,
    };
  }

  const targetProv = matchedProv ?? providers.find((p) => p.isDefault) ?? providers[0];
  if (targetProv?.kind === "cli") {
    return {
      providerId: matchedProv?.id ?? explicitProv?.id,
      model: undefined,
      agentCli: resolvedCli,
    };
  }

  // 若 hint 只是供应商品牌词（如 "deepseek" / "openai" / "anthropic"）而非具体模型号，只绑定 providerId 不覆盖 model
  if (/^(?:deepseek|openai|anthropic|openrouter|moonshot|kimi|glm|zhipu|siliconflow|doubao)$/i.test(rawHint)) {
    return {
      providerId: matchedProv?.id ?? explicitProv?.id,
      model: undefined,
      agentCli: resolvedCli,
    };
  }

  return {
    providerId: matchedProv?.id ?? explicitProv?.id,
    model: rawHint,
    agentCli: resolvedCli,
  };
}

/** 剥离由 compileMemberSystemPrompt 自动生成的前置身份头（支持多层历史叠头幂等剥离） */
export function stripCompiledPromptHeader(rawBase: string): string {
  let cur = String(rawBase || "").trim();
  for (let i = 0; i < 6; i++) {
    const before = cur;
    cur = cur
      .replace(/^你是「[^」\n]+」（[^）\n]+）。人设与工作风格：[^\n]*\n*/u, "")
      .replace(
        /^(?:你是全局总主控，统筹跨部门任务拆解、派工与最终质量把关。|你是全局交付总控（ROI-First）[^\n]*|你是「[^」\n]*」部门主管（Chief）[^\n]*|你隶属「[^」\n]*」部门[^\n]*)\n*/u,
        "",
      )
      .trim();
    if (cur === before) break;
  }
  return cur;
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
    ? "你是全局交付总控（ROI-First），统筹目标拆解、交付契约冻结与最终质量把关；严禁官僚空转、严禁碎片化派单、严禁强行唤醒与当前任务无关的专岗。"
    : member.chiefOfStaff
      ? `你是「${member.section}」部门主管（Chief），统筹本部门实质交付与质量复核。`
      : `你隶属「${member.section || "协作团队"}」部门，专注在授权边界内一次高质量交付成果。`;

  const lines: string[] = [
    `你是「${member.name}」（${member.role}）。人设与工作风格：${member.persona}。`,
    leadBadge,
  ];

  const cleanBase = stripCompiledPromptHeader(member.basePrompt);
  if (cleanBase) {
    lines.push("", cleanBase);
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
  const actTags = uniqueStrings((member as OrgMemberDraft).activationTags ?? []);
  if (managed.length > 0 || handoffs.length > 0 || actTags.length > 0) {
    lines.push("", "【跨岗协作与交接契约】");
    if (managed.length > 0) {
      lines.push(`- 管辖与协调部门：${managed.join("、")}`);
    }
    if (actTags.length > 0) {
      lines.push(`- 按需激活条件：仅当任务涉及【${actTags.join(" / ")}】时启用本专岗，无关任务直接跳过零空转`);
    }
    if (handoffs.length > 0) {
      lines.push(`- 上下游协作对象：${handoffs.join("、")}（按需协作：目标清晰的小改动直接闭环完成，仅实质超出本岗权限边界或需对抗验收时再一次性完整交接）`);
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
      const isReviewer = isPureReviewerRole(name, role);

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

      const readOnlyBoundary: boolean =
        typeof rb.readOnlyBoundary === "boolean"
          ? rb.readOnlyBoundary
          : typeof rm.readOnlyBoundary === "boolean"
            ? rm.readOnlyBoundary
            : isReviewer && computer === "off";

      const reasoningRaw = String(rm.reasoning ?? (rm.isMaster || isReviewer ? "always" : "auto"));
      const reasoning: OrgReasoningMode =
        reasoningRaw === "always" || reasoningRaw === "off" || reasoningRaw === "auto" ? reasoningRaw : "auto";

      const iso = inferDefaultIsolations(isReviewer || readOnlyBoundary, readOnlyBoundary ? "off" : computer, env);
      const rkRaw = String(rm.roleKind ?? "").trim();
      const roleKind: OrgMemberDraft["roleKind"] =
        rkRaw === "coordinator" || rkRaw === "producer" || rkRaw === "evaluator" || rkRaw === "specialist"
          ? rkRaw
          : rm.isMaster
            ? "coordinator"
            : isReviewer || readOnlyBoundary
              ? "evaluator"
              : undefined;
      const activationTags = Array.isArray(rm.activationTags)
        ? uniqueStrings(rm.activationTags.map((x) => String(x)), 12)
        : undefined;
      const autoBound = bindCapabilitiesForTask({
        taskText: `${String(raw.title ?? "")} ${String(raw.summary ?? "")} ${String(rm.basePrompt ?? "")}`,
        roleText: `${name} ${role}`,
        readOnly: readOnlyBoundary,
        disabledSkills: Array.isArray(rb.disabledSkills) ? rb.disabledSkills.map(String) : iso.disabledSkills,
        disabledMcpServers: Array.isArray(rb.disabledMcpServers) ? rb.disabledMcpServers.map(String) : iso.disabledMcpServers,
        inventory: {
          skills: env?.skills,
          mcpServers: (env?.mcpServers ?? []).map((m) => ({ id: m.id, name: m.name, enabled: m.enabled })),
          installedClis: env?.installedClis,
        },
      });
      const boundSkills = uniqueStrings([
        ...(Array.isArray(rm.boundSkills) ? rm.boundSkills.map(String) : []),
        ...autoBound.skills.map((s) => s.key),
      ], 6);
      const boundMcps = uniqueStrings([
        ...(Array.isArray(rm.boundMcps) ? rm.boundMcps.map(String) : []),
        ...autoBound.mcpServers.map((m) => m.id),
      ], 6);

      return {
        id: slugifyId("mem", name, idx + 1),
        enabled: rm.enabled !== false,
        name,
        role,
        persona: String(rm.persona ?? "专业严谨、边界清晰、结论先行").trim().slice(0, 80),
        section,
        roleKind,
        activationTags: activationTags?.length ? activationTags : undefined,
        ...(boundSkills.length ? { boundSkills } : {}),
        ...(boundMcps.length ? { boundMcps } : {}),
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
          readOnlyBoundary,
          computer: readOnlyBoundary && strict ? "off" : computer,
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
        maxTurns: Math.max(2, Math.min(30, Number(rg.maxTurns ?? 4) || 4)),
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
          const tKindRaw = String(trigObj.kind ?? "manual").trim();
          const normalizedKind =
            tKindRaw === "fs_watch" || tKindRaw === "file_watch" ? "folder_watch" : tKindRaw;
          const kind: OrgPipelineTriggerDraft["kind"] =
            normalizedKind === "folder_watch" ||
            normalizedKind === "git_change" ||
            normalizedKind === "webhook_inbound" ||
            normalizedKind === "schedule"
              ? normalizedKind
              : "manual";
          return {
            id: slugifyId("pipe", name, idx + 1),
            existingPipelineId: rp.existingPipelineId ? String(rp.existingPipelineId) : undefined,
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

  const horizonRaw = String(raw.executionHorizon ?? previousVariant?.executionHorizon ?? "").trim();
  const executionHorizon: OrgExecutionHorizon | undefined =
    horizonRaw === "quick" || horizonRaw === "long_running" || horizonRaw === "recurring"
      ? horizonRaw
      : routines.length > 0 || pipelines.length > 0
        ? "recurring"
        : undefined;

  let initialContract: OrgInitialContractDraft | undefined = previousVariant?.initialContract;
  const rawInit = raw.initialContract && typeof raw.initialContract === "object" ? (raw.initialContract as Record<string, unknown>) : null;
  if (rawInit && Array.isArray(rawInit.deliverables) && rawInit.deliverables.length > 0) {
    const domRaw = String(rawInit.domain ?? "general").trim();
    const domain: MissionDomain =
      domRaw === "research" || domRaw === "content" || domRaw === "commerce" || domRaw === "audit" || domRaw === "ops" || domRaw === "coding"
        ? domRaw
        : "general";
    const deliverables = (rawInit.deliverables as Array<Record<string, unknown>>)
      .map((d, idx) => {
        const dTitle = String(d?.title ?? "").trim().slice(0, 120);
        if (!dTitle) return null;
        const kRaw = String(d?.kind ?? (domain === "coding" ? "code" : domain === "research" ? "research" : "artifact"));
        const kind: DeliverableKind =
          kRaw === "code" || kRaw === "research" || kRaw === "action" || kRaw === "decision" ? kRaw : "artifact";
        return {
          id: String(d?.id ?? `D${idx + 1}`).trim() || `D${idx + 1}`,
          title: dTitle,
          kind,
          ...(Array.isArray(d?.dependsOn) ? { dependsOn: uniqueStrings(d.dependsOn.map(String), 6) } : {}),
          ...(Array.isArray(d?.rubric) ? { rubric: uniqueStrings(d.rubric.map(String), 6) } : {}),
          ...(Array.isArray(d?.ownedPaths) ? { ownedPaths: uniqueStrings(d.ownedPaths.map(String), 6) } : {}),
          ...(d?.ownerRole ? { ownerRole: String(d.ownerRole).trim() } : {}),
        };
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    if (deliverables.length > 0) {
      initialContract = {
        title: String(rawInit.title ?? title).trim().slice(0, 80) || title,
        goal: String(rawInit.goal ?? raw.summary ?? title).trim().slice(0, 320),
        domain,
        deliverables,
      };
    }
  }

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
    ...(executionHorizon ? { executionHorizon } : {}),
    ...(initialContract ? { initialContract } : {}),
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
  const rawVars: Array<Record<string, unknown>> = Array.isArray(parsed.variants) && parsed.variants.length > 0
    ? (parsed.variants as Array<Record<string, unknown>>)
    : parsed.variant && typeof parsed.variant === "object"
      ? [parsed.variant as Record<string, unknown>]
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

function scanBalancedJsonFrom(source: string, searchFrom = 0): Record<string, unknown> | null {
  let cursor = searchFrom;
  while (cursor < source.length) {
    const start = source.indexOf("{", cursor);
    if (start < 0) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let closedIdx = -1;

    for (let i = start; i < source.length; i++) {
      const ch = source[i]!;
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
          closedIdx = i;
          break;
        }
      }
    }

    if (closedIdx > start) {
      try {
        const parsed = JSON.parse(source.slice(start, closedIdx + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        /* 前言中可能出现 {用户} 等非 JSON 花括号，继续向后寻找真正的 JSON 对象起点 */
      }
    }
    cursor = start + 1;
  }
  return null;
}

/**
 * 从可能包含推理前后缀、```json 围栏、JSON 字符串内嵌套 ``` 代码块或尾部 {{trigger.path}} 提示文本的模型输出中，
 * 安全平衡扫描并解析顶层 JSON 对象（绝不被字符串内部的 ``` 围栏提前截断）
 */
export function extractBalancedJsonObject(rawText: string): Record<string, unknown> | null {
  const str = String(rawText || "").trim();
  if (!str) return null;

  // 优先从首个 ```json / ``` 开围栏之后扫描（不做非贪婪 ``` 截断，避免被内部 prompt 的代码块截断）
  const openFence = /```(?:json)?\s*/i.exec(str);
  if (openFence) {
    const fromFence = scanBalancedJsonFrom(str, openFence.index + openFence[0].length);
    if (fromFence) return fromFence;
  }

  return scanBalancedJsonFrom(str, 0);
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

  // 1. 审阅/合规/风控岗越权检查 & 主控 Always 信任对齐
  for (const m of active) {
    const isRev = isPureReviewerRole(m.name, m.role);
    if (
      isRev &&
      (m.boundary.readOnlyBoundary === false || m.boundary.computer !== "off" || m.boundary.consentMode === "always")
    ) {
      score -= 18;
      items.push({
        id: `overpriv-rev-${m.id}`,
        level: "risk",
        title: `独立审阅/合规岗「${m.name}」权限过宽`,
        detail: `建议设为物理只读隔离（readOnlyBoundary=true, computer=off）与每次询问（ask），防止审阅岗改写业务源码。`,
        memberId: m.id,
        fixable: "tighten_overpriv",
      });
    } else if (m.boundary.consentMode === "always") {
      if (m.isMaster) {
        items.push({
          id: `master-always-${m.id}`,
          level: "ok",
          title: `总主控「${m.name}」已启用全自动信任协同`,
          detail: "主控会话与主持群聊内委派的子执行岗可免弹窗顺畅推进；独立只读审阅岗仍受物理边界隔离保护。",
          memberId: m.id,
        });
      } else {
        score -= 10;
        items.push({
          id: `always-mode-${m.id}`,
          level: "warn",
          title: `子岗位「${m.name}」单独开启了全自动信任 (always)`,
          detail: "子执行岗通常只需「安全自动 (auto)」（主控 Always 委派时会自动继承免弹窗），可收紧以保留独立直聊防线。",
          memberId: m.id,
          fixable: "tighten_overpriv",
        });
      }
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
    const isRev = isPureReviewerRole(m.name, m.role);
    const nextReadOnly = isRev ? true : m.boundary.readOnlyBoundary;
    const nextComputer: OrgComputerMode = isRev ? "off" : m.boundary.computer;
    const nextConsent: OrgConsentMode = isRev
      ? "ask"
      : m.boundary.consentMode === "always" && !m.isMaster
        ? "auto"
        : m.boundary.consentMode;
    const nextDisabledMcps = uniqueStrings([
      ...m.boundary.disabledMcpServers,
      ...(nextComputer === "off" || nextReadOnly ? ["computer"] : []),
    ]);

    if (
      nextReadOnly !== m.boundary.readOnlyBoundary ||
      nextComputer !== m.boundary.computer ||
      nextConsent !== m.boundary.consentMode
    ) {
      fixes.push(
        isRev
          ? `已收紧审阅/合规岗「${m.name}」为物理只读隔离与每次询问 (ask)`
          : `已将子岗位「${m.name}」审批模式从全自动放行收紧为安全自动 (auto)`,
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
        readOnlyBoundary: nextReadOnly,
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

/** 从一段现有 systemPrompt 中无损反解结构化护栏段落（幂等剥离自动生成身份头 + 还原上下游交接契约 handoffTo） */
export function extractPromptSections(prompt?: string): {
  basePrompt: string;
  responsibilities: string[];
  forbidden: string[];
  humanGates: string[];
  handoffTo: string[];
} {
  const raw = String(prompt || "").trim();
  if (!raw) return { basePrompt: "", responsibilities: [], forbidden: [], humanGates: [], handoffTo: [] };

  const respMatch = raw.match(/【核心职责边界】([\s\S]*?)(?=\n【|$)/);
  const forbidMatch = raw.match(/【严禁越界红线】([\s\S]*?)(?=\n【|$)/);
  const gateMatch = raw.match(/【人工拍板与审批门禁】([\s\S]*?)(?=\n【|$)/);
  const handoffBlockMatch = raw.match(/【(?:跨岗|按需)协作与交接契约】([\s\S]*?)(?=\n【|$)/);

  const parseBullets = (block?: string) =>
    (block || "")
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-•*]|\d+\.)\s*/, "").replace(/^(?:严禁：|遇到以下节点必须暂停并请用户确认：)/, "").trim())
      .filter(Boolean)
      .slice(0, 8);

  let handoffTo: string[] = [];
  if (handoffBlockMatch?.[1]) {
    const lineMatch = handoffBlockMatch[1].match(/上下游(?:标准交接|协作)对象：\s*([^\n（(]+)/);
    if (lineMatch?.[1]) {
      handoffTo = uniqueStrings(
        lineMatch[1]
          .split(/[、,，/]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        8,
      );
    }
  }

  const rawHead = raw.split(/\n【(?:核心职责边界|严禁越界红线|人工拍板与审批门禁|(?:跨岗|按需)协作与交接契约|强制安全边界补充)】/)[0]?.trim() || "";
  const baseCut = stripCompiledPromptHeader(rawHead);
  return {
    basePrompt: baseCut.slice(0, 1200),
    responsibilities: parseBullets(respMatch?.[1]),
    forbidden: parseBullets(forbidMatch?.[1]),
    humanGates: parseBullets(gateMatch?.[1]),
    handoffTo,
  };
}

/**
 * 将当前工作台已有的部门（含持久化使命/边界/配色）、智能体、群聊、例行任务与事件流水线无损装入 OrgBlueprintVariant，
 * 让用户可以直接在架构师中可视化体检边界，或让 AI 增量重组优化现有组织！
 */
export function buildVariantFromExistingWorkspace(input: {
  bots: Array<{
    id: string;
    name: string;
    role: string;
    persona: string;
    section?: string;
    hidden?: boolean;
    systemPrompt?: string;
    isMaster?: boolean;
    chiefOfStaff?: boolean;
    managedSections?: string[];
    providerId?: string;
    model?: string;
    reasoning?: OrgReasoningMode;
    computer?: OrgComputerMode;
    readOnlyBoundary?: boolean;
    roleKind?: OrgMemberDraft["roleKind"];
    activationTags?: string[];
    agentCli?: string;
    agentCwd?: string;
    disabledSkills?: string[];
    disabledPlugins?: string[];
    disabledMcpServers?: string[];
    consentMode?: OrgConsentMode;
    allowBrowser?: boolean;
  }>;
  departments?: Array<{
    name: string;
    mission?: string;
    boundaryNote?: string;
    color?: string;
  }>;
  groups?: Array<{ id: string; name: string; members: string[]; settings?: { goal?: string; maxTurns?: number } }>;
  routines?: Array<{ id: string; name: string; botId: string; cron?: string; prompt?: string; enabled?: boolean }>;
  pipelines?: Array<{
    id: string;
    name: string;
    description?: string;
    enabled?: boolean;
    trigger: {
      kind: string;
      cron?: string;
      watchPath?: string;
      extensions?: string;
      debounceMs?: number;
    };
    steps: Array<{ id?: string; title: string; botId: string; promptTemplate: string }>;
    createIssueOnFinish?: boolean;
  }>;
}): OrgBlueprintVariant {
  const visibleBots = input.bots.filter((b) => !b.hidden);
  const botById = new Map(visibleBots.map((b) => [b.id, b]));
  const deptMap = new Map<string, OrgDepartmentSpec>();
  const savedDeptByName = new Map(
    (input.departments ?? [])
      .filter((d) => String(d?.name || "").trim())
      .map((d) => [d.name.trim(), d]),
  );

  // 先挂载已持久化的一等公民部门（含暂时无人的空部门壳）
  for (const [secName, meta] of savedDeptByName.entries()) {
    deptMap.set(secName, {
      id: slugifyId("dept", secName, deptMap.size + 1),
      name: secName,
      mission: meta.mission?.trim() || `承担「${secName}」专业职能与协同履约`,
      boundaryNote: meta.boundaryNote?.trim() || "遵循岗位最小权限与跨部门交接门禁",
      color: meta.color?.trim() || DEPT_PALETTE[deptMap.size % DEPT_PALETTE.length]!,
    });
  }

  const members: OrgMemberDraft[] = visibleBots.map((b) => {
    const rawSec = (b.section || "").trim();
    const unassignedSection = rawSec.length === 0;
    const sec = rawSec || UNASSIGNED_SECTION_PLACEHOLDER;
    if (!deptMap.has(sec)) {
      const savedMeta = savedDeptByName.get(sec);
      deptMap.set(sec, {
        id: slugifyId("dept", sec, deptMap.size + 1),
        name: sec,
        mission:
          savedMeta?.mission?.trim() ||
          (unassignedSection ? "当前尚未归入特定部门的独立智能体（保持原未分组态或拖拽分配部门）" : `当前工作台已有部门「${sec}」`),
        boundaryNote:
          savedMeta?.boundaryNote?.trim() ||
          (unassignedSection ? "未手动改部门前，落盘将保持原未分组状态，不污染现网部门字段" : "已从现有工作台载入，可直接可视化编辑边界或让 AI 重组优化"),
        color: savedMeta?.color?.trim() || (unassignedSection ? "#64748b" : DEPT_PALETTE[deptMap.size % DEPT_PALETTE.length]!),
      });
    }
    const parsedPrompt = extractPromptSections(b.systemPrompt);
    const computer: OrgComputerMode =
      b.computer === "host" || b.computer === "desktop-local" || b.computer === "desktop-cloud"
        ? b.computer
        : "off";
    const inferredPureRev = isPureReviewerRole(b.name, b.role);
    const readOnlyBoundary =
      typeof b.readOnlyBoundary === "boolean"
        ? b.readOnlyBoundary
        : computer === "off" && inferredPureRev;

    return {
      id: `live-${b.id}`,
      enabled: true,
      name: b.name,
      role: b.role || "通用助手",
      persona: b.persona || "专业可靠",
      section: sec,
      unassignedSection,
      roleKind: b.roleKind,
      activationTags: b.activationTags?.length ? [...b.activationTags] : undefined,
      isMaster: Boolean(b.isMaster),
      chiefOfStaff: Boolean(b.chiefOfStaff),
      managedSections: b.managedSections ? [...b.managedSections] : undefined,
      providerId: b.providerId,
      modelHint: b.model,
      reasoning: b.reasoning || "auto",
      basePrompt: parsedPrompt.basePrompt || `围绕当前工作职责履行「${b.role || b.name}」专业任务。`,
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
        handoffTo: parsedPrompt.handoffTo,
        consentMode: b.consentMode || "ask",
        readOnlyBoundary,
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

  const validMemberNames = new Set(members.map((m) => m.name));
  for (const m of members) {
    m.boundary.handoffTo = m.boundary.handoffTo.filter((n) => validMemberNames.has(n) && n !== m.name);
  }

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
        maxTurns: Math.max(2, Math.min(30, g.settings?.maxTurns || 6)),
      };
    })
    .filter((x): x is OrgGroupDraft => Boolean(x));

  const routines: OrgRoutineDraft[] = (input.routines ?? [])
    .map((r, idx): OrgRoutineDraft | null => {
      const owner = botById.get(r.botId)?.name;
      if (!owner || !r.cron || !r.prompt) return null;
      return {
        id: `live-rtn-${r.id || idx}`,
        ...(r.id ? { existingRoutineId: r.id } : {}),
        enabled: true,
        name: r.name,
        botName: owner,
        cron: r.cron,
        prompt: r.prompt,
        activateImmediately: Boolean(r.enabled),
      };
    })
    .filter((x): x is OrgRoutineDraft => Boolean(x));

  const pipelines: OrgPipelineDraft[] = (input.pipelines ?? [])
    .map((p, idx): OrgPipelineDraft | null => {
      const steps: OrgPipelineStepDraft[] = (p.steps ?? [])
        .map((st, sIdx): OrgPipelineStepDraft | null => {
          const owner = botById.get(st.botId)?.name ?? members[0]?.name;
          if (!owner || !st.title || !st.promptTemplate) return null;
          return {
            id: st.id || `st-${sIdx + 1}`,
            title: st.title,
            botName: owner,
            promptTemplate: st.promptTemplate,
          };
        })
        .filter((x): x is OrgPipelineStepDraft => Boolean(x));
      if (!p.name || steps.length === 0) return null;
      const tk = p.trigger?.kind === "fs_watch" ? "folder_watch" : p.trigger?.kind;
      const kind: OrgPipelineTriggerDraft["kind"] =
        tk === "folder_watch" || tk === "git_change" || tk === "webhook_inbound" || tk === "schedule"
          ? tk
          : "manual";
      return {
        id: `live-pipe-${p.id || idx}`,
        existingPipelineId: p.id || undefined,
        enabled: true,
        name: p.name,
        description: p.description || "现网事件驱动自动化流水线",
        trigger: {
          kind,
          cron: p.trigger?.cron,
          watchPath: p.trigger?.watchPath,
          extensions: p.trigger?.extensions,
          debounceMs: p.trigger?.debounceMs || 3000,
        },
        steps,
        createIssueOnFinish: Boolean(p.createIssueOnFinish),
        activateImmediately: Boolean(p.enabled),
      };
    })
    .filter((x): x is OrgPipelineDraft => Boolean(x));

  return {
    id: `var-workspace-${Date.now().toString(36)}`,
    tier: "balanced",
    title: "当前工作台现有组织（可诊断与 AI 重组）",
    badge: `${deptMap.size} 部门 · ${members.length} 成员 · 现网快照`,
    summary: "已完整载入你当前工作台的部门编制、权限档位、工具隔离、协同群与流水线；可直接体检边界或在下方让 AI 增量重组。",
    accent: "#2563eb",
    departments: Array.from(deptMap.values()),
    members,
    groups,
    routines,
    pipelines,
    recommendedPlugins: [],
  };
}

const DESTRUCTIVE_REORG_INTENT_RE =
  /删|移除|去掉|裁撤|裁减|精简|缩减|合并掉|只留|只保留|保留\s*\d+\s*[位人个]|双人|两人|2\s*人/i;

/**
 * 面向 10+ / 17+ 大规模智能体工作台的增量 Patch 与全量双模融合引擎：
 * 1. 若 AI 返回 `patch`（增量操作指令）：只对指定新增/修改/停用的部门、成员、群聊、例行与流水线做原子合并，
 *    其余未触碰的现役智能体 100% 原样保留（速度提升 3~5 倍且零丢人）；
 * 2. 若 AI 返回传统完整 `variant`：执行标准归一化，并在用户未要求裁撤/精简成员时自动救援被长输出截断漏掉的现役成员。
 */
export function applyAiRefinePayload(
  current: OrgBlueprintVariant,
  parsed: Record<string, unknown>,
  opts: {
    instruction?: string;
    env?: OrgEnvironmentContext;
  } = {},
): OrgBlueprintVariant | null {
  const instruction = String(opts.instruction ?? "").trim();
  const env = opts.env;
  const allowMemberDrop = DESTRUCTIVE_REORG_INTENT_RE.test(instruction);

  const patchObj =
    parsed.patch && typeof parsed.patch === "object" && !Array.isArray(parsed.patch)
      ? (parsed.patch as Record<string, unknown>)
      : parsed.operations && typeof parsed.operations === "object" && !Array.isArray(parsed.operations)
        ? (parsed.operations as Record<string, unknown>)
        : null;

  if (patchObj) {
    const next = structuredClone(current);
    if (typeof patchObj.title === "string" && patchObj.title.trim()) {
      next.title = patchObj.title.trim().slice(0, 44);
    }
    if (typeof patchObj.summary === "string" && patchObj.summary.trim()) {
      next.summary = patchObj.summary.trim().slice(0, 200);
    }

    // 1. 部门增改与重命名
    if (Array.isArray(patchObj.upsertDepartments)) {
      for (const rawDept of patchObj.upsertDepartments as Array<Record<string, unknown>>) {
        if (!rawDept || typeof rawDept !== "object") continue;
        const name = String(rawDept.name ?? "").trim().slice(0, 24);
        if (!name) continue;
        const targetName = String(rawDept.targetName ?? name).trim();
        const existingIdx = next.departments.findIndex(
          (d) => d.name.toLowerCase() === targetName.toLowerCase() || d.name.toLowerCase() === name.toLowerCase(),
        );
        if (existingIdx >= 0) {
          const prevDept = next.departments[existingIdx]!;
          const oldName = prevDept.name;
          next.departments[existingIdx] = {
            ...prevDept,
            name,
            mission: typeof rawDept.mission === "string" && rawDept.mission.trim() ? rawDept.mission.trim().slice(0, 140) : prevDept.mission,
            boundaryNote:
              typeof rawDept.boundaryNote === "string" && rawDept.boundaryNote.trim()
                ? rawDept.boundaryNote.trim().slice(0, 140)
                : prevDept.boundaryNote,
            color: typeof rawDept.color === "string" && rawDept.color.trim() ? rawDept.color.trim() : prevDept.color,
          };
          if (oldName !== name) {
            next.members = next.members.map((m) => ({
              ...m,
              section: m.section === oldName ? name : m.section,
              unassignedSection: m.section === oldName ? false : m.unassignedSection,
              managedSections: m.managedSections?.map((s) => (s === oldName ? name : s)),
            }));
          }
        } else {
          next.departments.push({
            id: slugifyId("dept", name, next.departments.length + 1),
            name,
            mission: String(rawDept.mission ?? `承担「${name}」专业职能履约`).trim().slice(0, 140),
            boundaryNote: String(rawDept.boundaryNote ?? "遵循最小权限与跨部门交接门禁").trim().slice(0, 140),
            color:
              typeof rawDept.color === "string" && rawDept.color.trim()
                ? rawDept.color.trim()
                : DEPT_PALETTE[next.departments.length % DEPT_PALETTE.length]!,
          });
        }
      }
    }

    if (Array.isArray(patchObj.removeDepartments)) {
      const toRemove = new Set(
        (patchObj.removeDepartments as unknown[]).map((x) => String(x || "").trim()).filter(Boolean),
      );
      if (toRemove.size > 0 && next.departments.length > toRemove.size) {
        next.departments = next.departments.filter((d) => !toRemove.has(d.name));
        const fallback = next.departments[0]?.name || "核心协作部";
        next.members = next.members.map((m) => ({
          ...m,
          section: toRemove.has(m.section) ? fallback : m.section,
          managedSections: m.managedSections?.filter((s) => !toRemove.has(s)),
        }));
      }
    }

    // 2. 批量边界收紧快捷指令（如“全员改为每次询问”）
    if (patchObj.globalBoundaryOverride && typeof patchObj.globalBoundaryOverride === "object") {
      const g = patchObj.globalBoundaryOverride as Record<string, unknown>;
      next.members = next.members.map((m) => {
        if (!m.enabled) return m;
        const isRev = isPureReviewerRole(m.name, m.role);
        const nb = { ...m.boundary };
        if (g.consentMode === "ask" || g.consentMode === "auto" || g.consentMode === "always") {
          nb.consentMode = isRev && g.consentMode === "always" ? "ask" : g.consentMode;
        }
        if (typeof g.readOnlyBoundary === "boolean") {
          nb.readOnlyBoundary = isRev ? true : g.readOnlyBoundary;
        }
        if (g.computer === "off" || g.computer === "host") {
          nb.computer = isRev || nb.readOnlyBoundary ? "off" : g.computer;
        }
        if (typeof g.allowBrowser === "boolean") {
          nb.allowBrowser = g.allowBrowser;
        }
        if (Array.isArray(g.appendForbidden)) {
          nb.forbidden = uniqueStrings([...nb.forbidden, ...g.appendForbidden.map((x) => String(x))], 8);
        }
        if (Array.isArray(g.appendHumanGates)) {
          nb.humanGates = uniqueStrings([...nb.humanGates, ...g.appendHumanGates.map((x) => String(x))], 8);
        }
        return { ...m, boundary: nb };
      });
    }

    // 3. 成员停用 / 移除
    if (Array.isArray(patchObj.disableMembers)) {
      const dis = new Set((patchObj.disableMembers as unknown[]).map((x) => String(x || "").trim().toLowerCase()));
      next.members = next.members.map((m) => (dis.has(m.name.toLowerCase()) ? { ...m, enabled: false } : m));
    }
    if (Array.isArray(patchObj.removeMembers)) {
      const rem = new Set((patchObj.removeMembers as unknown[]).map((x) => String(x || "").trim().toLowerCase()));
      const remaining = next.members.filter((m) => !rem.has(m.name.toLowerCase()));
      if (remaining.length > 0) {
        next.members = remaining;
      }
    }

    // 4. 成员增量新增或局部修改（精准保留原 ID / providerId / mergeStrategy / 未修改字段）
    if (Array.isArray(patchObj.upsertMembers)) {
      for (const rm of patchObj.upsertMembers as Array<Record<string, unknown>>) {
        if (!rm || typeof rm !== "object") continue;
        const targetKey = String(rm.targetName ?? rm.name ?? "").trim().toLowerCase();
        const existingIdx = targetKey
          ? next.members.findIndex((m) => m.name.trim().toLowerCase() === targetKey || m.id.toLowerCase() === targetKey)
          : -1;

        if (existingIdx >= 0) {
          const prev = next.members[existingIdx]!;
          const oldName = prev.name;
          const nextName = typeof rm.name === "string" && rm.name.trim() ? rm.name.trim().slice(0, 28) : prev.name;
          const nextRole = typeof rm.role === "string" && rm.role.trim() ? rm.role.trim().slice(0, 36) : prev.role;
          const nextSec =
            typeof rm.section === "string" && rm.section.trim() ? rm.section.trim().slice(0, 24) : prev.section;
          const rb = (rm.boundary && typeof rm.boundary === "object" ? rm.boundary : {}) as Record<string, unknown>;
          const nb: OrgRoleBoundarySpec = {
            ...prev.boundary,
            ...(Array.isArray(rb.responsibilities)
              ? { responsibilities: uniqueStrings(rb.responsibilities.map((x) => String(x)), 8) }
              : {}),
            ...(Array.isArray(rb.forbidden)
              ? { forbidden: uniqueStrings(rb.forbidden.map((x) => String(x)), 8) }
              : {}),
            ...(Array.isArray(rb.humanGates)
              ? { humanGates: uniqueStrings(rb.humanGates.map((x) => String(x)), 8) }
              : {}),
            ...(Array.isArray(rb.handoffTo)
              ? { handoffTo: uniqueStrings(rb.handoffTo.map((x) => String(x)), 8) }
              : {}),
            ...(rb.consentMode === "ask" || rb.consentMode === "auto" || rb.consentMode === "always"
              ? { consentMode: env?.strictIsolation ? "ask" : rb.consentMode }
              : {}),
            ...(typeof rb.readOnlyBoundary === "boolean" ? { readOnlyBoundary: rb.readOnlyBoundary } : {}),
            ...(rb.computer === "off" ||
            rb.computer === "host" ||
            rb.computer === "desktop-local" ||
            rb.computer === "desktop-cloud"
              ? { computer: rb.computer }
              : {}),
            ...(typeof rb.allowBrowser === "boolean" ? { allowBrowser: rb.allowBrowser } : {}),
            ...(rb.agentCli !== undefined
              ? { agentCli: rb.agentCli ? String(rb.agentCli).trim() : undefined }
              : {}),
            ...(rb.agentCwd !== undefined
              ? { agentCwd: rb.agentCwd ? String(rb.agentCwd).trim() : undefined }
              : {}),
            ...(Array.isArray(rb.disabledSkills)
              ? { disabledSkills: uniqueStrings(rb.disabledSkills.map((x) => String(x))) }
              : {}),
            ...(Array.isArray(rb.disabledPlugins)
              ? { disabledPlugins: uniqueStrings(rb.disabledPlugins.map((x) => String(x))) }
              : {}),
            ...(Array.isArray(rb.disabledMcpServers)
              ? { disabledMcpServers: uniqueStrings(rb.disabledMcpServers.map((x) => String(x))) }
              : {}),
          };

          const nextIsMaster = typeof rm.isMaster === "boolean" ? rm.isMaster : prev.isMaster;
          if (nextIsMaster) {
            next.members = next.members.map((m, i) => (i === existingIdx ? m : { ...m, isMaster: false }));
          }

          next.members[existingIdx] = {
            ...prev,
            name: nextName,
            role: nextRole,
            persona:
              typeof rm.persona === "string" && rm.persona.trim() ? rm.persona.trim().slice(0, 80) : prev.persona,
            section: nextSec,
            unassignedSection: nextSec !== prev.section ? false : prev.unassignedSection,
            enabled: typeof rm.enabled === "boolean" ? rm.enabled : prev.enabled,
            isMaster: nextIsMaster,
            roleKind:
              rm.roleKind === "coordinator" || rm.roleKind === "producer" || rm.roleKind === "evaluator" || rm.roleKind === "specialist"
                ? rm.roleKind
                : prev.roleKind,
            activationTags: Array.isArray(rm.activationTags)
              ? uniqueStrings(rm.activationTags.map((x) => String(x)), 12)
              : prev.activationTags,
            boundSkills: Array.isArray(rm.boundSkills)
              ? uniqueStrings(rm.boundSkills.map((x) => String(x)), 6)
              : prev.boundSkills,
            boundMcps: Array.isArray(rm.boundMcps)
              ? uniqueStrings(rm.boundMcps.map((x) => String(x)), 6)
              : prev.boundMcps,
            chiefOfStaff: typeof rm.chiefOfStaff === "boolean" ? rm.chiefOfStaff : prev.chiefOfStaff,
            managedSections: Array.isArray(rm.managedSections)
              ? uniqueStrings(rm.managedSections.map((x) => String(x)))
              : prev.managedSections,
            modelHint: typeof rm.modelHint === "string" ? rm.modelHint.trim() || undefined : prev.modelHint,
            reasoning:
              rm.reasoning === "auto" || rm.reasoning === "always" || rm.reasoning === "off"
                ? rm.reasoning
                : prev.reasoning,
            basePrompt:
              typeof rm.basePrompt === "string" && rm.basePrompt.trim()
                ? stripCompiledPromptHeader(rm.basePrompt).slice(0, 1400)
                : prev.basePrompt,
            boundary: nb,
          };

          if (oldName !== nextName) {
            next.members = next.members.map((m) => ({
              ...m,
              boundary: {
                ...m.boundary,
                handoffTo: m.boundary.handoffTo.map((n) => (n === oldName ? nextName : n)),
              },
            }));
            next.groups = next.groups.map((g) => ({
              ...g,
              memberNames: g.memberNames.map((n) => (n === oldName ? nextName : n)),
            }));
            next.routines = next.routines.map((r) => (r.botName === oldName ? { ...r, botName: nextName } : r));
            next.pipelines = next.pipelines.map((p) => ({
              ...p,
              steps: p.steps.map((st) => (st.botName === oldName ? { ...st, botName: nextName } : st)),
            }));
          }
        } else {
          // 新增成员：借用 normalizeAiVariant 单成员归一化保证最小权限护栏一致
          const single = normalizeAiVariant(
            { tier: next.tier, title: next.title, members: [rm] },
            { defaultTier: next.tier, env },
          );
          const added = single?.members[0];
          if (added) {
            let uniqueName = added.name;
            let suffix = 2;
            while (next.members.some((m) => m.name.toLowerCase() === uniqueName.toLowerCase())) {
              uniqueName = `${added.name} ${suffix++}`;
            }
            next.members.push({
              ...added,
              id: slugifyId("mem", uniqueName, next.members.length + 1),
              name: uniqueName,
            });
          }
        }
      }
    }

    // 自动补齐新成员引用的未知部门
    for (const m of next.members) {
      if (!next.departments.some((d) => d.name === m.section)) {
        next.departments.push({
          id: slugifyId("dept", m.section, next.departments.length + 1),
          name: m.section,
          mission: `承担「${m.section}」核心职能与跨岗协同`,
          boundaryNote: "严格遵守岗位红线禁区与人工拍板门禁",
          color: DEPT_PALETTE[next.departments.length % DEPT_PALETTE.length]!,
        });
      }
    }

    const activeNames = new Set(next.members.map((m) => m.name));

    // 5. 群聊 / 例行 / 流水线增量合并
    if (patchObj.clearGroups === true) next.groups = [];
    if (Array.isArray(patchObj.removeGroups)) {
      const rg = new Set((patchObj.removeGroups as unknown[]).map((x) => String(x || "").trim().toLowerCase()));
      next.groups = next.groups.filter((g) => !rg.has(g.name.toLowerCase()));
    }
    if (Array.isArray(patchObj.upsertGroups)) {
      for (const rawG of patchObj.upsertGroups as Array<Record<string, unknown>>) {
        const gName = String(rawG?.name ?? "").trim().slice(0, 36);
        const mNames = Array.isArray(rawG?.memberNames)
          ? uniqueStrings(rawG.memberNames.map((x) => String(x))).filter((n) => activeNames.has(n))
          : [];
        if (!gName || mNames.length < 2) continue;
        const gIdx = next.groups.findIndex((g) => g.name.toLowerCase() === gName.toLowerCase());
        const item: OrgGroupDraft = {
          id: gIdx >= 0 ? next.groups[gIdx]!.id : slugifyId("grp", gName, next.groups.length + 1),
          enabled: rawG.enabled !== false,
          name: gName,
          goal: String(rawG.goal ?? "跨岗接力协同与质量把关").trim().slice(0, 160),
          memberNames: mNames,
          maxTurns: Math.max(2, Math.min(30, Number(rawG.maxTurns ?? 6) || 6)),
        };
        if (gIdx >= 0) next.groups[gIdx] = item;
        else next.groups.push(item);
      }
    }

    if (patchObj.clearRoutines === true) next.routines = [];
    if (Array.isArray(patchObj.removeRoutines)) {
      const rr = new Set((patchObj.removeRoutines as unknown[]).map((x) => String(x || "").trim().toLowerCase()));
      next.routines = next.routines.filter((r) => !rr.has(r.name.toLowerCase()));
    }
    if (Array.isArray(patchObj.upsertRoutines)) {
      for (const rawR of patchObj.upsertRoutines as Array<Record<string, unknown>>) {
        const rName = String(rawR?.name ?? "").trim().slice(0, 44);
        const botName = String(rawR?.botName ?? next.members[0]?.name ?? "").trim();
        const prompt = String(rawR?.prompt ?? "").trim().slice(0, 400);
        if (!rName || !prompt || !activeNames.has(botName)) continue;
        const rIdx = next.routines.findIndex((r) => r.name.toLowerCase() === rName.toLowerCase());
        const item: OrgRoutineDraft = {
          id: rIdx >= 0 ? next.routines[rIdx]!.id : slugifyId("rtn", rName, next.routines.length + 1),
          existingRoutineId: rIdx >= 0 ? next.routines[rIdx]!.existingRoutineId : undefined,
          enabled: rawR.enabled !== false,
          name: rName,
          botName,
          cron: String(rawR.cron ?? "0 9 * * 1-5").trim(),
          prompt,
          activateImmediately: false,
        };
        if (rIdx >= 0) next.routines[rIdx] = item;
        else next.routines.push(item);
      }
    }

    if (patchObj.clearPipelines === true) next.pipelines = [];
    if (Array.isArray(patchObj.removePipelines)) {
      const rp = new Set((patchObj.removePipelines as unknown[]).map((x) => String(x || "").trim().toLowerCase()));
      next.pipelines = next.pipelines.filter((p) => !rp.has(p.name.toLowerCase()));
    }
    if (Array.isArray(patchObj.upsertPipelines)) {
      const singlePipeVar = normalizeAiVariant(
        {
          tier: next.tier,
          title: next.title,
          members: next.members,
          pipelines: patchObj.upsertPipelines,
        },
        { defaultTier: next.tier, env },
      );
      for (const pipe of singlePipeVar?.pipelines ?? []) {
        const pIdx = next.pipelines.findIndex((p) => p.name.toLowerCase() === pipe.name.toLowerCase());
        if (pIdx >= 0) {
          next.pipelines[pIdx] = {
            ...pipe,
            id: next.pipelines[pIdx]!.id,
            existingPipelineId: next.pipelines[pIdx]!.existingPipelineId,
          };
        } else {
          next.pipelines.push(pipe);
        }
      }
    }

    if (Array.isArray(patchObj.recommendedPlugins)) {
      next.recommendedPlugins = uniqueStrings(
        (patchObj.recommendedPlugins as unknown[]).map((x) => String(x)).filter((x) => x.startsWith("@harness/")),
        6,
      );
    }

    next.badge = `${next.departments.length} 部门 · ${next.members.filter((m) => m.enabled).length} 成员`;
    return next.members.length > 0 ? next : null;
  }

  // 兼容完整 variant 返回模式（带大团队现役成员防截断丢失保护）
  if (!parsed.variant || typeof parsed.variant !== "object") return null;
  const normalized = normalizeAiVariant(parsed.variant as Record<string, unknown>, {
    defaultTier: current.tier,
    previousVariant: current,
    env,
    preserveUserChoices: true,
  });
  if (!normalized) return null;

  const prevByName = new Map(current.members.map((m) => [m.name.toLowerCase(), m]));
  normalized.members = normalized.members.map((m) => {
    const prev = prevByName.get(m.name.toLowerCase());
    if (!prev) return m;
    return {
      ...m,
      id: prev.id,
      providerId: prev.providerId,
      mergeStrategy: prev.mergeStrategy,
      unassignedSection: m.section === prev.section ? prev.unassignedSection : false,
    };
  });

  // 防丢人护栏：当用户指令并未要求删除/精简成员时，自动补回模型因长 JSON 输出漏吐的现役成员
  if (!allowMemberDrop && current.members.length > normalized.members.length) {
    const presentNames = new Set(normalized.members.map((m) => m.name.toLowerCase()));
    const presentExistingIds = new Set(
      normalized.members.map((m) => m.matchedExistingBotId).filter((x): x is string => Boolean(x)),
    );
    for (const prev of current.members) {
      const alreadyByName = presentNames.has(prev.name.toLowerCase());
      const alreadyById = prev.matchedExistingBotId ? presentExistingIds.has(prev.matchedExistingBotId) : false;
      if (!alreadyByName && !alreadyById) {
        normalized.members.push(structuredClone(prev));
        if (!normalized.departments.some((d) => d.name === prev.section)) {
          const origDept = current.departments.find((d) => d.name === prev.section);
          normalized.departments.push(
            origDept
              ? structuredClone(origDept)
              : {
                  id: slugifyId("dept", prev.section, normalized.departments.length + 1),
                  name: prev.section,
                  mission: `承担「${prev.section}」核心职能`,
                  boundaryNote: "保持现有岗位边界",
                  color: DEPT_PALETTE[normalized.departments.length % DEPT_PALETTE.length]!,
                },
          );
        }
      }
    }
    normalized.badge = `${normalized.departments.length} 部门 · ${normalized.members.filter((m) => m.enabled).length} 成员`;
  }

  return normalized;
}
