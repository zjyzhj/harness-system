/**
 * Wave 2：多模型分层路由 + 硬预算熔断器 + 飞行/演练安全总控（Budget Governor）
 */
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export interface GovernorConfig {
  /** 每日全局 Token 硬上限（0 表示不限制） */
  maxDailyTokens: number;
  /** 单会话连续调用硬上限（0 表示不限制） */
  maxSessionTurns: number;
  /** 单轮回复内工具连续调用轮数上限（0 表示不限制常规长任务，仅由防死循环熔断兜底） */
  maxToolRoundsPerTurn: number;
  /** 隐私飞行模式：强制本地模型 + 禁止外网检索/Webhook + 断网沙箱 */
  airGapMode: boolean;
  /** 影子演练模式：高风险写文件与 Shell 命令先预演，不直接改动磁盘 */
  dryRunMode: boolean;
  /** 高危操作唤起 macOS Touch ID 生物验证 */
  requireTouchIdHighRisk: boolean;
  /** 轻量任务（标题/摘要/自检）自动优先路由至本机 Ollama 或快速模型 */
  autoRouteFastModel: boolean;
  /** macOS Seatbelt (sandbox-exec) 物理沙箱执行 bash.run（飞行模式下自动强制开启） */
  seatbeltSandbox: boolean;
  /** 执行 bash.run / cli.agent 前自动拍摄 APFS CoW 工作区快照 */
  autoSnapshotBeforeShell: boolean;
  /** 子委派（bot.ask）连续无新输出判定卡死的空闲心跳超时（秒，默认 180s，范围 60~1800s） */
  delegationIdleTimeoutSec: number;
  /** 子委派（bot.ask）单次运行基准上限（分钟，默认 60 分钟，范围 5~480 分钟；活跃期自动滑动续期） */
  delegationMaxTimeoutMin: number;
  /** 主模型/CLI 连续重试仍失败（空返回/限流/5xx）时，自动降级切换至已配置的可用备用供应商 */
  autoFallbackProvider: boolean;
  /** 编码与工程任务优先驱动本机已就绪的成熟 Coding CLI（Codex/Claude/Cursor/Agy 等），无需手工逐行 fs.edit */
  preferMatureCliForCoding: boolean;
  /** 开启三级认知分层智能路由（Explore→极速模型 / Coding→主力编码模型或CLI / Oracle→顶级深度推理模型） */
  enableSmartTierRouting: boolean;
  /** 单批次并行瞬态 Subagent（subagent.parallel）最大并发数（1~8，默认 4） */
  maxParallelSubagents: number;
  /** 用户可选手动锁定 Fast 极速探路层的模型供应商 ID（空串表示自动智能优选） */
  fastProviderId?: string;
  /** 用户可选手动锁定 Coding 主力编码层的模型供应商 ID（空串表示自动智能优选） */
  codingProviderId?: string;
  /** 用户可选手动锁定 Oracle 深度推理层的模型供应商 ID（空串表示自动智能优选） */
  oracleProviderId?: string;
  /** 默认主力编码引擎：默认官方开源 opencode-ai + @opencode-ai/sdk（原生支持任意 Base URL + API Key），可切 codex-sdk / claude-sdk / local-cli */
  defaultCodingEngine?: "opencode-sdk" | "codex-sdk" | "claude-sdk" | "local-cli";
}

export const DEFAULT_GOVERNOR_CONFIG: GovernorConfig = {
  maxDailyTokens: 0,
  maxSessionTurns: 0,
  maxToolRoundsPerTurn: 0,
  airGapMode: false,
  dryRunMode: false,
  requireTouchIdHighRisk: false,
  autoRouteFastModel: true,
  seatbeltSandbox: false,
  autoSnapshotBeforeShell: false,
  delegationIdleTimeoutSec: 180,
  delegationMaxTimeoutMin: 60,
  autoFallbackProvider: true,
  preferMatureCliForCoding: true,
  enableSmartTierRouting: true,
  maxParallelSubagents: 4,
  fastProviderId: "",
  codingProviderId: "",
  oracleProviderId: "",
  defaultCodingEngine: "opencode-sdk",
};

export interface BudgetCheckResult {
  allowed: boolean;
  code?: "daily_budget" | "session_turns";
  reason?: string;
}

export interface RouteCandidate {
  id: string;
  name: string;
  kind?: "openai-compat" | "cli";
  apiKey?: string;
  cliName?: string;
  model?: string;
  baseUrl?: string;
  isDefault?: boolean;
}

function isLocalProvider(p: RouteCandidate): boolean {
  if (p.kind === "cli" && !p.baseUrl) return true;
  const u = (p.baseUrl || "").toLowerCase();
  return u.includes("127.0.0.1") || u.includes("localhost") || u.includes("0.0.0.0") || u.includes("[::1]");
}

function isConfiguredCandidate(p: RouteCandidate): boolean {
  if (p.kind === "cli") return true;
  if (isLocalProvider(p)) return true;
  // 若传入了 kind === "openai-compat"，要求至少配置了 apiKey；兼容纯测试 mock 未传 kind/apiKey 的场景
  if (p.kind === "openai-compat") return Boolean(p.apiKey && p.apiKey.trim());
  return true;
}

function isFastCheapModel(p: RouteCandidate): boolean {
  const m = `${p.name} ${p.model ?? ""}`.toLowerCase();
  return /mini|flash|haiku|small|lite|fast|qwen2\.5:7b|llama3\.2|ollama/.test(m);
}

export class BudgetGovernor {
  private file: string;

  constructor(homeDir: string) {
    this.file = join(homeDir, "governor.json");
  }

  get(): GovernorConfig {
    const saved = readJsonSafe<Partial<GovernorConfig>>(this.file, {});
    return { ...DEFAULT_GOVERNOR_CONFIG, ...saved };
  }

  update(patch: Partial<GovernorConfig>): GovernorConfig {
    const cur = this.get();
    const rawIdle = Number(patch.delegationIdleTimeoutSec ?? cur.delegationIdleTimeoutSec);
    const rawMax = Number(patch.delegationMaxTimeoutMin ?? cur.delegationMaxTimeoutMin);
    const next: GovernorConfig = {
      ...cur,
      ...patch,
      maxDailyTokens: Math.max(0, Math.floor(Number(patch.maxDailyTokens ?? cur.maxDailyTokens) || 0)),
      maxSessionTurns: Math.max(0, Math.floor(Number(patch.maxSessionTurns ?? cur.maxSessionTurns) || 0)),
      maxToolRoundsPerTurn: Math.max(0, Math.floor(Number(patch.maxToolRoundsPerTurn ?? cur.maxToolRoundsPerTurn) || 0)),
      delegationIdleTimeoutSec: Math.min(1800, Math.max(60, Math.floor(Number.isFinite(rawIdle) ? rawIdle : 180))),
      delegationMaxTimeoutMin: Math.min(480, Math.max(5, Math.floor(Number.isFinite(rawMax) ? rawMax : 60))),
      autoFallbackProvider: patch.autoFallbackProvider ?? cur.autoFallbackProvider ?? true,
      preferMatureCliForCoding: patch.preferMatureCliForCoding ?? cur.preferMatureCliForCoding ?? true,
      enableSmartTierRouting: patch.enableSmartTierRouting ?? cur.enableSmartTierRouting ?? true,
      maxParallelSubagents: Math.min(
        8,
        Math.max(1, Math.floor(Number(patch.maxParallelSubagents ?? cur.maxParallelSubagents ?? 4) || 4)),
      ),
      fastProviderId: String(patch.fastProviderId ?? cur.fastProviderId ?? "").trim(),
      codingProviderId: String(patch.codingProviderId ?? cur.codingProviderId ?? "").trim(),
      oracleProviderId: String(patch.oracleProviderId ?? cur.oracleProviderId ?? "").trim(),
      defaultCodingEngine: (
        ["opencode-sdk", "codex-sdk", "claude-sdk", "local-cli"].includes(
          String(patch.defaultCodingEngine ?? cur.defaultCodingEngine ?? "opencode-sdk"),
        )
          ? String(patch.defaultCodingEngine ?? cur.defaultCodingEngine ?? "opencode-sdk")
          : "opencode-sdk"
      ) as GovernorConfig["defaultCodingEngine"],
    };
    writeJsonAtomic(this.file, next);
    return next;
  }

  checkBeforeTurn(stats: { todayTokens: number; sessionTurns: number }): BudgetCheckResult {
    const cfg = this.get();
    if (cfg.maxDailyTokens > 0 && stats.todayTokens >= cfg.maxDailyTokens) {
      return {
        allowed: false,
        code: "daily_budget",
        reason: `今日累计 Token（${stats.todayTokens.toLocaleString()}）已触达预算熔断上限（${cfg.maxDailyTokens.toLocaleString()}），请在「设置 → 预算与安全治理」调高上限或解除熔断。`,
      };
    }
    if (cfg.maxSessionTurns > 0 && stats.sessionTurns >= cfg.maxSessionTurns) {
      return {
        allowed: false,
        code: "session_turns",
        reason: `当前会话调用轮次（${stats.sessionTurns}）已达熔断上限（${cfg.maxSessionTurns}），请新开会话或调整熔断阈值。`,
      };
    }
    return { allowed: true };
  }

  /** 分层路由：飞行模式仅放行本机供应商；支持轻量极速层（fast）、主力编码层（coding）与高阶推理层（oracle） */
  routeProvider<T extends RouteCandidate>(
    taskKind: "title" | "summary" | "selfcheck" | "explore" | "coding" | "oracle" | "chat",
    candidates: T[],
    preferredId?: string,
  ): { provider: T | null; reason: string } {
    const cfg = this.get();
    const pool = cfg.airGapMode ? candidates.filter(isLocalProvider) : candidates;
    if (pool.length === 0) {
      return {
        provider: null,
        reason: cfg.airGapMode ? "已开启隐私飞行模式，但尚未配置本机模型供应商（如 Ollama / LM Studio）" : "暂无可用模型供应商",
      };
    }

    const anchor =
      (preferredId ? pool.find((p) => p.id === preferredId) : undefined) ??
      pool.find((p) => p.isDefault);
    const rawUsable = pool.filter(isConfiguredCandidate);
    // 若当前活跃模型走的是本机 CLI 订阅额度，后台标题/摘要/探索不静默跨界扣云端付费 API Key（仅允许本机免费 Ollama 或 CLI）
    const usablePool =
      anchor?.kind === "cli"
        ? rawUsable.filter((p) => p.kind === "cli" || isLocalProvider(p))
        : rawUsable;
    const isLight = taskKind === "title" || taskKind === "summary" || taskKind === "selfcheck" || taskKind === "explore";
    if (isLight && (cfg.autoRouteFastModel || (taskKind === "explore" && cfg.enableSmartTierRouting))) {
      const fastLocal = usablePool.find((p) => isLocalProvider(p) && isFastCheapModel(p));
      if (fastLocal) return { provider: fastLocal, reason: "轻量/探索任务自动路由至本机极速模型" };
      const fastAny = usablePool.find(isFastCheapModel);
      if (fastAny) return { provider: fastAny, reason: "轻量/探索任务自动路由至高吞吐极速模型" };
    }

    if (cfg.enableSmartTierRouting && usablePool.length > 0) {
      if (taskKind === "oracle") {
        const oracleHit = usablePool.find((p) =>
          /o3|o4|opus|gpt-5|claude-4|sonnet-4|3-7-sonnet|gemini-2\.5-pro|gemini-3|deepseek-r1|reasoner|thinking|qwq/i.test(
            `${p.name} ${p.model ?? ""} ${p.cliName ?? ""}`,
          ),
        );
        if (oracleHit) return { provider: oracleHit, reason: "高阶架构/疑难会诊自动路由至顶级深度推理模型 (Oracle)" };
      }
      if (taskKind === "coding" && !preferredId) {
        const codingHit = usablePool.find((p) =>
          /codex|claude|sonnet|opus|gpt-5|gpt-4\.1|deepseek-coder|deepseek-v3|qwen.*coder|gemini-2\.5-pro|gemini-3|cursor|agy/i.test(
            `${p.name} ${p.model ?? ""} ${p.cliName ?? ""}`,
          ),
        );
        if (codingHit) return { provider: codingHit, reason: "工程编码任务自动路由至高遵循度编码模型" };
      }
    }

    const preferred = preferredId ? pool.find((p) => p.id === preferredId) : undefined;
    if (preferred) return { provider: preferred, reason: cfg.airGapMode ? "飞行模式本机模型" : "绑定主力模型" };
    const def = pool.find((p) => p.isDefault) ?? pool[0]!;
    return { provider: def, reason: cfg.airGapMode ? "飞行模式默认本机模型" : "默认主力模型" };
  }
}
