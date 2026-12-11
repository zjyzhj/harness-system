/**
 * 极限智能路由引擎（Smart Cognitive & Mature-CLI Router）
 *
 * 三大核心职责：
 * 1. 三级认知模型路由（Fast / Coding / Oracle）：
 *    - Fast：高吞吐极速层（Explore 扫仓、摘要、自检、分诊）
 *    - Coding：高指令遵循编码层（代码实现、测试修复）
 *    - Oracle：顶级深度推理层（架构设计、疑难死锁会诊、跨部门独立安全审阅）
 * 2. 成熟 Coding CLI 能力矩阵与健康熔断容灾（Circuit Breaker & Cross-CLI Failover）：
 *    - 优先驱动本机已就绪的旗舰 Coding CLI（Claude Code / Codex / Cursor Agent / Antigravity agy / Gemini CLI / OpenCode 等）
 *    - 实时追踪每个 CLI / Provider 的限流（429 / Spend Limit / Quota）、鉴权失效与连续崩溃，自动熔断冷却并平滑切换至下一款健康 CLI
 * 3. 任务意图分流与部门智能分诊（Strategy Classifier & Department Triage）：
 *    - 自动识别「纯问答 / 探路分身 (Explore) / 轻量单文件微调 / 成熟 CLI 施工 / 并行 Worktree 分身 / 多部门看板 DAG」
 *    - 自动匹配当前工作区最契合的执行部门主管（Chief）与独立只读审阅官（Reviewer）
 */

import type { Bot, Provider } from "./types";
import { probeCodingAgents, type CodingAgentId, type CodingAgentStatus } from "./coding-agents";
import { isStrictReadOnlyBot } from "./bot-permission-profile";
import { managedSectionsOf, sectionOf } from "./section-chief";
import type { RouteCandidate } from "./budget-governor";

export type CognitiveTier = "fast" | "coding" | "oracle" | "chat";

export type EngineeringStrategyKind =
  | "chat_only"
  | "explore_subagent"
  | "light_native_edit"
  | "mature_cli_single"
  | "mature_cli_parallel"
  | "department_dag";

export interface HealthCircuitEntry {
  id: string;
  consecutiveFailures: number;
  trippedUntil: number;
  lastError?: string;
  lastFailedAt?: number;
  lastSucceededAt?: number;
  totalCalls: number;
  totalSuccesses: number;
}

export interface CliSelectionResult {
  cli: CodingAgentId | null;
  fellBackFrom?: CodingAgentId;
  reason: string;
  readyClis: CodingAgentId[];
  healthyClis: CodingAgentId[];
}

export interface StrategyClassification {
  strategy: EngineeringStrategyKind;
  tier: CognitiveTier;
  recommendedCli: CodingAgentId | null;
  reason: string;
  suggestSubagentMode?: "explore" | "cli_worker" | "verify" | "oracle";
  suggestParallelWorktree?: boolean;
}

export interface DepartmentTriageMatch {
  botId: string;
  botName: string;
  section: string;
  role: string;
  isChief: boolean;
  isReadOnlyReviewer: boolean;
  score: number;
  matchedSignals: string[];
}

export interface SmartRouterStatusSnapshot {
  preferMatureCliForCoding: boolean;
  enableSmartTierRouting: boolean;
  maxParallelSubagents: number;
  tiers: {
    fast: { providerId: string; name: string; model?: string; reason: string } | null;
    coding: { providerId: string; name: string; model?: string; reason: string } | null;
    oracle: { providerId: string; name: string; model?: string; reason: string } | null;
  };
  readyClis: Array<{
    id: string;
    label: string;
    healthy: boolean;
    cooldownSecLeft: number;
    lastError?: string;
    rankScore: number;
  }>;
  providerCircuits: Array<{
    id: string;
    healthy: boolean;
    cooldownSecLeft: number;
    lastError?: string;
  }>;
}

/** 旗舰与主流成熟 Coding CLI 能力基线评分（越高越优先承担重度多文件工程施工） */
const CLI_INTRINSIC_SCORE: Record<string, number> = {
  claude: 98,
  codex: 97,
  cursor: 96,
  agy: 95,
  amp: 90,
  opencode: 88,
  gemini: 87,
  aider: 84,
  qwen: 82,
  cline: 80,
  droid: 80,
  auggie: 79,
  kiro: 78,
  goose: 77,
  copilot: 76,
};

const HARD_CIRCUIT_ERROR_RE =
  /429|quota|Spend Limit|usage limit|额度|rate.?limit|overloaded|not logged in|未登录|login required|unauthorized|401|403|invalid api key|502|503|504|529|ETIMEDOUT|ECONNRESET|ENOENT|未安装/i;

export function isFailoverEligibleCliError(errText: string): boolean {
  if (!errText) return false;
  return HARD_CIRCUIT_ERROR_RE.test(errText) || /返回为空|connection refused|network error|timed out|超时/i.test(errText);
}

function isLocalCandidate(p: RouteCandidate): boolean {
  if (p.kind === "cli" && !p.baseUrl) return true;
  const u = (p.baseUrl || "").toLowerCase();
  return u.includes("127.0.0.1") || u.includes("localhost") || u.includes("0.0.0.0") || u.includes("[::1]");
}

function isUsableCandidate(p: RouteCandidate): boolean {
  if (p.kind === "cli") return true;
  if (isLocalCandidate(p)) return Boolean(p.baseUrl);
  if (p.kind === "openai-compat") return Boolean(p.apiKey && p.apiKey.trim());
  return true;
}

export function scoreProviderForTier(p: RouteCandidate, tier: CognitiveTier): number {
  const sig = `${p.name} ${p.model ?? ""} ${p.cliName ?? ""}`.toLowerCase();
  let score = p.isDefault ? 52 : 45;

  if (tier === "fast") {
    if (isLocalCandidate(p) && /qwen|llama|gemma|mistral|phi|ollama|mlx/i.test(sig)) score = 96;
    else if (/flash|haiku|mini|nano|lite|fast|turbo|deepseek-chat|glm-4-flash/i.test(sig)) score = 92;
    else if (/sonnet|gpt-4\.1|gpt-4o|deepseek-v3|qwen-plus/i.test(sig)) score = 65;
    else if (/o1|o3|o4|opus|deepseek-r1|reasoner|thinking/i.test(sig)) score = 20;
    return score;
  }

  if (tier === "oracle") {
    if (/^(?:.*\b)?(?:o1|o3|o4|opus|gpt-5|gemini-2\.5-pro|gemini-3-pro|deepseek-r1|reasoner|qwq)(?:\b|-|$)|thinking/i.test(sig)) {
      score = 99;
    } else if (/claude-4|sonnet-4|3-7-sonnet|gemini-3/i.test(sig)) {
      score = 91;
    } else if (p.kind === "cli" && /claude|codex|agy|cursor/i.test(sig)) {
      score = 88;
    } else if (/sonnet|gpt-4\.1|gpt-4o|deepseek-v3|qwen-max/i.test(sig)) {
      score = 72;
    } else if (/mini|flash|haiku|nano|lite|:7b|:3b/i.test(sig)) {
      score = 22;
    }
    return score;
  }

  if (tier === "coding") {
    if (/codex|claude-4|sonnet-4|3-7-sonnet|3-5-sonnet|deepseek-coder|qwen.*coder/i.test(sig)) {
      score = 97;
    } else if (/opus|gpt-5|gpt-4\.1|deepseek-v3|gemini-2\.5-pro|gemini-3/i.test(sig)) {
      score = 93;
    } else if (p.kind === "cli" && /claude|codex|cursor|agy|opencode|amp/i.test(sig)) {
      score = 91;
    } else if (/o1|o3|o4|deepseek-r1|reasoner/i.test(sig)) {
      score = 82;
    } else if (/flash|haiku|mini/i.test(sig)) {
      score = 48;
    }
    return score;
  }

  return score;
}

export class SmartRouter {
  private cliCircuits = new Map<string, HealthCircuitEntry>();
  private providerCircuits = new Map<string, HealthCircuitEntry>();
  private readonly cooldownMs: number;

  constructor(opts?: { cooldownMs?: number }) {
    this.cooldownMs = Math.max(15_000, opts?.cooldownMs ?? 5 * 60_000);
  }

  /** 记录某款 Coding CLI 的一次真实执行健康度（限流/未登录立即熔断冷却，连续 2 次异常也自动冷却） */
  recordCliOutcome(cliId: CodingAgentId, ok: boolean, errorText?: string, now = Date.now()): void {
    const key = cliId.trim().toLowerCase();
    if (!key) return;
    const cur = this.cliCircuits.get(key) ?? {
      id: key,
      consecutiveFailures: 0,
      trippedUntil: 0,
      totalCalls: 0,
      totalSuccesses: 0,
    };
    cur.totalCalls += 1;
    if (ok) {
      cur.consecutiveFailures = 0;
      cur.trippedUntil = 0;
      cur.lastSucceededAt = now;
      cur.totalSuccesses += 1;
    } else {
      cur.consecutiveFailures += 1;
      cur.lastFailedAt = now;
      cur.lastError = (errorText ?? "执行失败").slice(0, 240);
      if (HARD_CIRCUIT_ERROR_RE.test(errorText ?? "") || cur.consecutiveFailures >= 2) {
        cur.trippedUntil = now + this.cooldownMs;
      }
    }
    this.cliCircuits.set(key, cur);
  }

  /** 记录某个模型供应商（Provider）的一次调用健康度 */
  recordProviderOutcome(providerId: string, ok: boolean, errorText?: string, now = Date.now()): void {
    const key = providerId.trim();
    if (!key) return;
    const cur = this.providerCircuits.get(key) ?? {
      id: key,
      consecutiveFailures: 0,
      trippedUntil: 0,
      totalCalls: 0,
      totalSuccesses: 0,
    };
    cur.totalCalls += 1;
    if (ok) {
      cur.consecutiveFailures = 0;
      cur.trippedUntil = 0;
      cur.lastSucceededAt = now;
      cur.totalSuccesses += 1;
    } else {
      cur.consecutiveFailures += 1;
      cur.lastFailedAt = now;
      cur.lastError = (errorText ?? "调用失败").slice(0, 240);
      if (HARD_CIRCUIT_ERROR_RE.test(errorText ?? "") || cur.consecutiveFailures >= 2) {
        cur.trippedUntil = now + this.cooldownMs;
      }
    }
    this.providerCircuits.set(key, cur);
  }

  isCliHealthy(cliId: CodingAgentId, now = Date.now()): boolean {
    const entry = this.cliCircuits.get(cliId.trim().toLowerCase());
    if (!entry) return true;
    return entry.trippedUntil <= now;
  }

  isProviderHealthy(providerId: string, now = Date.now()): boolean {
    const entry = this.providerCircuits.get(providerId.trim());
    if (!entry) return true;
    return entry.trippedUntil <= now;
  }

  resetHealth(): void {
    this.cliCircuits.clear();
    this.providerCircuits.clear();
  }

  /** 按认知层级（fast / coding / oracle / chat）挑选最优健康模型供应商 */
  routeModelForTier<T extends RouteCandidate>(
    tier: CognitiveTier,
    candidates: T[],
    opts?: {
      preferredId?: string;
      airGapMode?: boolean;
      enableSmartTierRouting?: boolean;
      now?: number;
    },
  ): { provider: T | null; reason: string } {
    const now = opts?.now ?? Date.now();
    const airGap = !!opts?.airGapMode;
    const smartEnabled = opts?.enableSmartTierRouting !== false;
    const pool = (airGap ? candidates.filter(isLocalCandidate) : candidates).filter(isUsableCandidate);
    if (pool.length === 0) {
      return {
        provider: null,
        reason: airGap ? "离线隐私模式下暂无可用本机模型" : "暂无可用模型供应商",
      };
    }

    const healthyPool = pool.filter((p) => this.isProviderHealthy(p.id, now));
    const activePool = healthyPool.length > 0 ? healthyPool : pool;

    if (!smartEnabled || tier === "chat") {
      const pref = opts?.preferredId ? activePool.find((p) => p.id === opts.preferredId) : undefined;
      if (pref) return { provider: pref, reason: "绑定主力模型" };
      const def = activePool.find((p) => p.isDefault) ?? activePool[0]!;
      return { provider: def, reason: "默认主力模型" };
    }

    // 若调用方指定了 preferredId 且在 coding 层本身得分已属第一梯队（>= 88），优先尊重岗位显式绑定
    if (tier === "coding" && opts?.preferredId) {
      const pref = activePool.find((p) => p.id === opts.preferredId);
      if (pref && scoreProviderForTier(pref, "coding") >= 85) {
        return { provider: pref, reason: `岗位绑定高阶编码模型 (${pref.model || pref.name})` };
      }
    }

    const ranked = [...activePool].sort((a, b) => {
      const diff = scoreProviderForTier(b, tier) - scoreProviderForTier(a, tier);
      if (diff !== 0) return diff;
      if (opts?.preferredId) {
        if (a.id === opts.preferredId) return -1;
        if (b.id === opts.preferredId) return 1;
      }
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return 0;
    });

    const winner = ranked[0]!;
    const tierLabel =
      tier === "fast"
        ? "极速探索层 (Fast)"
        : tier === "oracle"
        ? "深度推理会诊层 (Oracle)"
        : "主力工程编码层 (Coding)";
    return {
      provider: winner,
      reason: `智能路由 → ${tierLabel}：${winner.name}${winner.model ? ` (${winner.model})` : ""}`,
    };
  }

  /** 对已就绪的 Coding CLI 按实力评分 + 偏好 + 健康熔断状态选出最佳执行器及备选容灾链 */
  selectCodingCliFromProbed(
    probed: CodingAgentStatus[],
    opts?: {
      preferred?: CodingAgentId | null;
      exclude?: CodingAgentId[];
      now?: number;
    },
  ): CliSelectionResult {
    const now = opts?.now ?? Date.now();
    const excludeSet = new Set((opts?.exclude ?? []).map((x) => x.trim().toLowerCase()));
    const readyList = probed.filter((x) => x.ready && x.agent);
    const readyClis = readyList.map((x) => x.id);
    const healthyList = readyList.filter((x) => this.isCliHealthy(x.id, now) && !excludeSet.has(x.id.toLowerCase()));
    const healthyClis = healthyList.map((x) => x.id);

    const candidates = healthyList.length > 0
      ? healthyList
      : readyList.filter((x) => !excludeSet.has(x.id.toLowerCase()));

    if (candidates.length === 0) {
      return {
        cli: null,
        reason: readyClis.length > 0 ? "所有已就绪 Coding CLI 均已被排除或处于限流熔断中" : "本机尚未探测到已安装且已登录就绪的 Coding CLI",
        readyClis,
        healthyClis,
      };
    }

    const prefNorm = opts?.preferred?.trim().toLowerCase();
    if (prefNorm) {
      const exactHealthy = healthyList.find((x) => x.id.toLowerCase() === prefNorm);
      if (exactHealthy) {
        return {
          cli: exactHealthy.id,
          reason: `命中首选就绪 CLI：${exactHealthy.label}`,
          readyClis,
          healthyClis,
        };
      }
    }

    const scoreOf = (item: CodingAgentStatus): number => {
      const base = CLI_INTRINSIC_SCORE[item.id.toLowerCase()] ?? (item.category === "flagship" ? 88 : 74);
      const defBonus = item.isDefault ? 6 : 0;
      return base + defBonus;
    };

    const sorted = [...candidates].sort((a, b) => {
      const diff = scoreOf(b) - scoreOf(a);
      if (diff !== 0) return diff;
      // 若全部熔断，优先挑选最早恢复冷却的那一款
      const aTrip = this.cliCircuits.get(a.id.toLowerCase())?.trippedUntil ?? 0;
      const bTrip = this.cliCircuits.get(b.id.toLowerCase())?.trippedUntil ?? 0;
      return aTrip - bTrip;
    });

    const chosen = sorted[0]!;
    const fellBackFrom =
      prefNorm && prefNorm !== chosen.id.toLowerCase() ? opts!.preferred!.trim() : undefined;
    return {
      cli: chosen.id,
      ...(fellBackFrom ? { fellBackFrom } : {}),
      reason: fellBackFrom
        ? `首选 CLI「${fellBackFrom}」未就绪或处于限流冷却，已自动切换至健康旗舰 CLI：${chosen.label}`
        : `智能优选成熟 Coding CLI：${chosen.label}`,
      readyClis,
      healthyClis,
    };
  }

  /** 实时探测本机并选出最优健康 Coding CLI */
  async selectBestCodingCli(opts?: {
    preferred?: CodingAgentId | null;
    exclude?: CodingAgentId[];
  }): Promise<CliSelectionResult> {
    const probed = await probeCodingAgents();
    return this.selectCodingCliFromProbed(probed, opts);
  }

  /**
   * 识别当前任务的工程复杂度与最佳执行策略：
   * - 有成熟 CLI 就绪且属于实质代码开发/重构/修构建时，直接导向 mature_cli_single 或 mature_cli_parallel；
   * - 纯探索代码结构导向 explore_subagent（保护主会话上下文不腐化）；
   * - 跨职能全流程大需求导向 department_dag。
   */
  classifyEngineeringStrategy(input: {
    query: string;
    hasProjectDir: boolean;
    readyClis: CodingAgentId[];
    preferMatureCli?: boolean;
    hasMultiDepartments?: boolean;
    hasActiveEngineeringTodo?: boolean;
  }): StrategyClassification {
    const q = input.query.trim();
    const preferCli = input.preferMatureCli !== false;
    const topCli = input.readyClis[0] ?? null;

    if (!q) {
      return { strategy: "chat_only", tier: "chat", recommendedCli: null, reason: "空查询" };
    }

    const isArchOrOracle =
      /架构评审|技术选型|死锁|内存泄漏|根因分析|安全审计|合规审查|App\s*Store\s*规范|红队|瓶颈诊断|为什么会卡死/i.test(q) &&
      !/直接改|帮我写完|落地实现|直接修好/i.test(q);
    if (isArchOrOracle) {
      return {
        strategy: "explore_subagent",
        tier: "oracle",
        recommendedCli: topCli,
        suggestSubagentMode: "oracle",
        reason: "命中深度架构/安全/疑难根因会诊场景 → 建议派生只读 Oracle 会诊分身并路由深度推理模型",
      };
    }

    const isPureExplore =
      /盘点|梳理一下|查一下.*调用链|全局搜|找一下.*在哪|读一下.*结构|架构是怎么样的|有哪些接口|分析一下代码库/i.test(q) &&
      !/修改|重构|实现|新增|修复|开发|落地/i.test(q);
    if (isPureExplore && input.hasProjectDir) {
      return {
        strategy: "explore_subagent",
        tier: "fast",
        recommendedCli: null,
        suggestSubagentMode: "explore",
        reason: "命中大仓只读探索场景 → 建议派生 Explore 瞬态分身隔离扫仓，避免原始代码撑爆主会话上下文",
      };
    }

    const isMultiDeptProject =
      input.hasMultiDepartments &&
      q.length >= 28 &&
      /(?:产品|选题|UI|UX|设计).*(?:开发|实现|工程|研发|测试|验收|安全|合规|提审)|从零开发|全流程|立项|多部门|完整项目/i.test(q);
    if (isMultiDeptProject) {
      return {
        strategy: "department_dag",
        tier: "oracle",
        recommendedCli: preferCli ? topCli : null,
        suggestSubagentMode: preferCli && topCli ? "cli_worker" : "explore",
        suggestParallelWorktree: true,
        reason: "命中跨职能长周期项目 → 建议按部门主管（Chief）分派或建立带独立审阅官（reviewer）的看板 DAG，研发层直接驱动成熟 Coding CLI 施工",
      };
    }

    const isParallelMultiModule =
      /(?:并行|同时|分别).*(?:模块|前端.*后端|服务端.*客户端|多个子任务|两个分支)/i.test(q) &&
      preferCli &&
      Boolean(topCli);
    if (isParallelMultiModule) {
      return {
        strategy: "mature_cli_parallel",
        tier: "coding",
        recommendedCli: topCli,
        suggestSubagentMode: "cli_worker",
        suggestParallelWorktree: true,
        reason: `命中多模块并行开发 → 建议用 subagent.parallel (mode="cli_worker", isolateWorktree=true) 并发驱动本机成熟 CLI (${topCli}) 在独立 Git Worktree 施工`,
      };
    }

    const isSubstantialCoding =
      /重构|实现|开发|新增功能|修复|修一下|bug|报错|编译失败|typecheck|单测|单元测试|接口|组件|页面|脚手架|迁移|优化代码|模块|推进.*(?:开发|实现|采集|构建|集成)|swift|xcode|react|typescript|python|rust|golang/i.test(
        q,
      ) || (Boolean(input.hasActiveEngineeringTodo) && input.hasProjectDir);
    const isLightSingleTweak =
      q.length < 45 && /改个字|文案|标题改成|改一下端口号|环境变量|README|注释/i.test(q);

    if (isLightSingleTweak) {
      return {
        strategy: "light_native_edit",
        tier: "coding",
        recommendedCli: null,
        reason: "命中单处轻量文案/配置微调 → 直接使用内置 fs.edit 秒级完成并保留快照回滚",
      };
    }

    if (isSubstantialCoding && preferCli && topCli) {
      return {
        strategy: "mature_cli_single",
        tier: "coding",
        recommendedCli: topCli,
        suggestSubagentMode: "cli_worker",
        reason: `命中实质代码工程任务 → 优先驱动本机成熟 Coding CLI (${topCli}) 闭环完成多文件编辑与编译自愈`,
      };
    }

    if (isSubstantialCoding) {
      return {
        strategy: "light_native_edit",
        tier: "coding",
        recommendedCli: null,
        reason: "命中代码任务（当前未启用或未检出就绪 CLI）→ 走内置编码模型 + todo 账本逐步验证",
      };
    }

    return {
      strategy: "chat_only",
      tier: "chat",
      recommendedCli: null,
      reason: "常规对话或非工程任务",
    };
  }

  /**
   * 语义分诊台：将需求匹配到最契合的部门主管（Chief）、执行专员与独立只读审阅官
   */
  triageDepartments(query: string, bots: Bot[], excludeBotId?: string): DepartmentTriageMatch[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];

    const DOMAIN_RULES: Array<{ label: string; queryRe: RegExp; botRe: RegExp }> = [
      {
        label: "UI/UX与产品设计",
        queryRe: /ui|ux|交互|视觉|设计|原型|排版|主题|配色|布局|组件样式|选题/i,
        botRe: /ui|ux|设计|视觉|交互|产品|选题|creative|design/i,
      },
      {
        label: "研发与客户端/全栈工程",
        queryRe: /代码|开发|实现|重构|bug|编译|报错|架构|接口|前端|后端|ios|swift|android|react|ts|python|工程/i,
        botRe: /研发|工程|开发|架构|程序员|客户端|ios|全栈|前端|后端|engineer|dev|coder/i,
      },
      {
        label: "测试验收与QA",
        queryRe: /测试|单测|验收|回归|用例|qa|自动化测试|压测|覆盖率/i,
        botRe: /测试|验收|qa|质量|test/i,
      },
      {
        label: "安全审计与提审合规",
        queryRe: /安全|漏洞|合规|隐私|权限|app\s*store|提审|审核|法务|风控|红队|越权/i,
        botRe: /安全|合规|审阅|审计|风控|法务|提审|红队|review|audit|security/i,
      },
      {
        label: "调研与文档运营",
        queryRe: /调研|竞品|搜索|报告|文案|翻译|运营|总结|文档/i,
        botRe: /调研|研究|情报|文案|翻译|文档|运营|research|writer/i,
      },
    ];

    const matches: DepartmentTriageMatch[] = [];
    for (const b of bots) {
      if (b.id === excludeBotId || b.isMaster) continue;
      const sec = sectionOf(b) || "未分组";
      const managed = managedSectionsOf(b);
      const profileText = `${b.name} ${b.role} ${sec} ${managed.join(" ")} ${(b.persona || "").slice(0, 160)}`.toLowerCase();
      let score = 0;
      const matchedSignals: string[] = [];

      for (const rule of DOMAIN_RULES) {
        if (rule.queryRe.test(q) && rule.botRe.test(profileText)) {
          score += 35;
          matchedSignals.push(rule.label);
        }
      }

      // 直接在 query 中点名了部门或成员名
      if (sec !== "未分组" && q.includes(sec.toLowerCase())) {
        score += 45;
        matchedSignals.push(`点名部门:${sec}`);
      }
      if (q.includes(b.name.toLowerCase())) {
        score += 55;
        matchedSignals.push(`点名成员:${b.name}`);
      }

      if (score <= 0) continue;
      if (b.chiefOfStaff) score += 12; // 同部门命中时优先推荐部门主管统筹
      if (b.agentCwd && /代码|开发|实现|bug|测试|工程/i.test(q)) score += 6;

      matches.push({
        botId: b.id,
        botName: b.name,
        section: sec,
        role: b.role,
        isChief: !!b.chiefOfStaff,
        isReadOnlyReviewer: isStrictReadOnlyBot(b),
        score,
        matchedSignals,
      });
    }

    return matches.sort((a, b) => b.score - a.score).slice(0, 5);
  }

  /** 生成供设置台与 router.status 工具直接查看的实时智能路由快照 */
  async snapshot(opts: {
    providers: Provider[];
    preferMatureCliForCoding: boolean;
    enableSmartTierRouting: boolean;
    maxParallelSubagents: number;
    airGapMode?: boolean;
    probedClis?: CodingAgentStatus[];
  }): Promise<SmartRouterStatusSnapshot> {
    const now = Date.now();
    const probed = opts.probedClis ?? (await probeCodingAgents());
    const pickTier = (tier: CognitiveTier) => {
      const r = this.routeModelForTier(tier, opts.providers, {
        airGapMode: opts.airGapMode,
        enableSmartTierRouting: opts.enableSmartTierRouting,
        now,
      });
      return r.provider
        ? { providerId: r.provider.id, name: r.provider.name, model: r.provider.model, reason: r.reason }
        : null;
    };

    const readyClis = probed
      .filter((c) => c.ready && c.agent)
      .map((c) => {
        const circuit = this.cliCircuits.get(c.id.toLowerCase());
        const cooldownSecLeft = circuit && circuit.trippedUntil > now ? Math.ceil((circuit.trippedUntil - now) / 1000) : 0;
        const rankScore = (CLI_INTRINSIC_SCORE[c.id.toLowerCase()] ?? 75) + (c.isDefault ? 6 : 0);
        return {
          id: c.id,
          label: c.label,
          healthy: cooldownSecLeft === 0,
          cooldownSecLeft,
          ...(circuit?.lastError ? { lastError: circuit.lastError } : {}),
          rankScore,
        };
      })
      .sort((a, b) => {
        if (a.healthy !== b.healthy) return a.healthy ? -1 : 1;
        return b.rankScore - a.rankScore;
      });

    const providerCircuits = Array.from(this.providerCircuits.values()).map((c) => {
      const cooldownSecLeft = c.trippedUntil > now ? Math.ceil((c.trippedUntil - now) / 1000) : 0;
      return {
        id: c.id,
        healthy: cooldownSecLeft === 0,
        cooldownSecLeft,
        ...(c.lastError ? { lastError: c.lastError } : {}),
      };
    });

    return {
      preferMatureCliForCoding: opts.preferMatureCliForCoding,
      enableSmartTierRouting: opts.enableSmartTierRouting,
      maxParallelSubagents: opts.maxParallelSubagents,
      tiers: {
        fast: pickTier("fast"),
        coding: pickTier("coding"),
        oracle: pickTier("oracle"),
      },
      readyClis,
      providerCircuits,
    };
  }
}
