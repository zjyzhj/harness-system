import { contentText, type Bot, type ChatMessage, type ContentBlock, type MemoryEntry, type MessageMeta, type Provider, type RuntimeResult, type ToolCall, type ToolInvocation } from "./types";
import { resolveThreadModel } from "./thread-prefs";
import { fetchPage, isPrivateHost, PrivateAddressError, webSearch } from "./web-search";
import { editImage, generateImages } from "./image-tool";
import { textTokens } from "./store";
import { ToolRegistry, toDynamicMcpFnName, type DynamicNativeToolSpec } from "./tool-registry";
import { trimHistoryToBudget } from "./context-budget";
import { OfflinePersona } from "./offline-persona";
import { supportsNativeTools, type CompletionResult, type WireTurn } from "./adapters/openai-compat";
import { looksSecret, normalizeEnvKey } from "./env-store";
import { defaultAvatar } from "./avatar";
import { ruleParse, buildSystemPrompt, inferArchetypeColor } from "./agent-registry";
import { applyBotPermissionProfile, inferSmartProjectWriteRoot, isStrictReadOnlyBot } from "./bot-permission-profile";
import { realPathLoose } from "./tool-executor";
import { resolveDepartmentTarget, sectionOf } from "./section-chief";
import { seedBotWelcome } from "./bot-onboard";
import { seedGroupWelcome } from "./group-onboard";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize, resolve as pathResolve } from "node:path";
import type { RuntimeDeps, ToolOutcome, RuntimeOptions, TurnCtx } from "./runtime/types";
import { addSource, QUIET_TOOLS, CONTINUE_HINT, THINK_PROMPT, stripToolBlocks, toolBlockCutoff, BOT_ASK_CONCURRENCY, abortable, mapPool, untrusted, thinkingModelOf, hasNativeReasoning, needsReasoning, contextWindowOf, historyBudgetOf, turnBudgetOf, shrinkToolResults, compactOldToolRounds, looksLikeRule, buildActionGroundingFacts, ACTION_GROUNDING_SYSTEM, shouldActionGround, parseVerdict, CALL_TOOL, toolRoundEcho, parseToolBlocks, canonicalizeTool, TOOL_ALIASES, GROUNDING_RISK_TOOLS, MCP_STDIO_ALLOW, checkMcpStdioCommand } from "./runtime/turn-helpers";
import { memoryLink, appendSkillRules, isDuplicateRule, type MemoryDraft, CLAIMS_SAVED, memoryFromText } from "./runtime/rules-text";
import { runTaskTool, sendFiles, uiTool, ownHistoryText, isSensitivePath, parseRunAt } from "./runtime/tool-helpers";
import { unattendedApprovalKind } from "./routine-boundary";
import { PromptBuilder, MAX_DELEGATION_DEPTH, type PromptExtras } from "./runtime/prompt";
import { summarizeToolCall } from "./runtime/native-schemas";
import { coalesceNarrationBlocks, type LiveTurn } from "./runtime/live-turn";
import { buildToolFilter } from "./runtime/tool-groups";
import {
  buildAgentPrompt,
  CliAgentPathError,
  isCliAgentBusy,
  isCliAgentCwdBusy,
  parseCliName,
  pickInstalledCli,
  resolveAgentCwd,
  resolveCwdInput,
  runCliAgent,
} from "./cli-agent";
import { cliAgentToolDescription, probeCodingAgents } from "./coding-agents";
import { nextCodingThread, shouldResume, threadBrief, wantsFreshTask } from "./coding-thread";
import { codingDirList, decodeTermKeys, gazeCodingDir, postureSentence, presenceTaskLine, terminalPosture } from "./coding-presence";
import { detectChoiceOffer } from "./choice-offer";
import { summarizeCodingActivity } from "./coding-activity";
import { resourceKeyBrowser, resourceKeyCwd, type ResourceKey } from "./resource-lock";
import { parseSnapshotRefLine } from "./browser-presence";
import {
  formatObserveText,
  observeDisk,
  observeProcesses,
  observeSystem,
  purgePaths,
  scanOldFiles,
} from "./system-observe";
import { readBotWatch, watchKeywords } from "./system-watch";
import { summarizeRepoChanges } from "./repo-summary";
import { SmartRouter, classifyCircuitFailure, isFailoverEligibleCliError } from "./smart-router";
import { SessionTodoLedger, extractTodoStepsInput } from "./turn-todo";
import { StuckDetector } from "./stuck-detector";
import { offloadLargeOutput } from "./context-offload";
import {
  MissionContractStore,
  formatMissionAnchor,
  projectContractToTodoSteps,
  type DeliverableKind,
  type MissionContract,
  type MissionDomain,
  type VerifyRecipeStep,
} from "./mission-contract";
import { matchMicroagents } from "./microagents";
import { runVerifyPipeline } from "./verify-pipeline";
import { bindCapabilitiesForTask, extractSemanticTokens } from "./capability-binder";
import { globalResourceLocks } from "./resource-lock";
import type { BotRuntimeTelemetry } from "./org-optimizer";
import {
  TurnRoiTracker,
  checkPrematureCompletion,
  checkSpecialistActivation,
  type SessionRoiSnapshot,
} from "./execution-guard";
import { SubagentOrchestrator, type SubagentMode, type SubagentTaskSpec } from "./subagent-orchestrator";
import { createWorktree, isGitRepo, listWorktrees, mergeWorktreeBranch, removeWorktree } from "./git-worktree";
import { captureRepoPreSnapshot, recordRepoPostCheckpoints } from "./repo-checkpoint";
import {
  DEFAULT_UPSTREAM_CODING_ENGINE,
  detectUpstreamApiProtocol,
  hasActiveUpstreamSdkForBot,
  hasUsableProviderCredentials,
  isUpstreamSdkCwdBusy,
  resolveBundledOpencodeBinary,
  runUpstreamCodingSdk,
  type UpstreamMcpBridgeConfig,
  type UpstreamProviderCredentials,
  type UpstreamSdkId,
} from "./upstream-sdk-runner";
import { randomUUID } from "node:crypto";
export * from "./runtime/types";
export * from "./runtime/turn-helpers";
export * from "./runtime/rules-text";
export * from "./runtime/tool-helpers";
export { detectChoiceOffer, extractEnumOptions } from "./choice-offer";

/** 根据 AbortSignal.reason 生成清晰可读的中断说明（不再一刀切写「已停止生成」） */
export function formatStoppedNotice(reason?: unknown): string {
  const r = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "";
  if (r === "superseded") return "（已由新消息插话接管）";
  if (r === "user_cancel") return "（已手动停止）";
  if (r === "timeout" || /timeout|aborted due to timeout/i.test(r)) return "（请求超时已中断）";
  if (r === "webhook_preempt") return "（已由外部入站事件接管）";
  return "（已停止生成）";
}

/**
 * Bot 运行时 — 真正的智能体循环：
 * 1. 组装上下文：角色 systemPrompt + 持久记忆 + 技能清单
 * 2. 调用 provider（模型生成）
 * 3. 若回复含 ```tool``` 块 → 解析为工具调用 → 执行技能/内置工具 → 回填结果 → 回到步骤 2
 * 4. 生成最终回复，抽取记忆事件（fact/event），返回 RuntimeResult
 *
 * 工具调用用「文本块约定」而不是 model function-calling：
 * 对 OpenAI 兼容 API 和 CLI 适配器都通用，兼容性最好（成熟 CLI bot 常用方案）。
 *
 * 桌宠不在此：娱乐侧车见 core/pet/sidecar.ts（attachPetEntertainment）。
 */
export class BotRuntime {
  private tools = new ToolRegistry();
  private prompt: PromptBuilder;
  private smartRouter: SmartRouter;
  private todoLedger: SessionTodoLedger;
  private missions: MissionContractStore | null;
  private roiBySession = new Map<string, TurnRoiTracker>();
  private subagents: SubagentOrchestrator;
  /** 正在写的一轮：用户消息立刻落盘，回复按间隔写成草稿，退出时能留下 */
  private liveTurns = new Map<string, LiveTurn>();
  /** 最近一次 bot.ask 原文级缓存：相同 from→to+message 短时内不重复跑，掐掉连环空转 */
  private recentAsks = new Map<string, { at: number; output: string }>();
  /** 进行中的 bot.ask：同轮并行两次相同 to+message 时共用一个 askBot，避免打穿缓存、双写 b2b */
  private inflightAsks = new Map<string, Promise<string>>();
  /** G17：运行中实时纠偏队列（sessionId → 纠偏指令列表），不中断当前轮次，在下一轮注入 */
  private pendingSteers = new Map<string, string[]>();
  /** 当前正在执行 handleStream 的活跃会话引用计数（用于校验纠偏有效性与结束时清理残留） */
  private activeSessions = new Map<string, number>();
  /** 当前会话正在执行的工具快照（供实时进度查询与纠偏反馈展示） */
  private activeToolsBySession = new Map<
    string,
    { tool: string; summary: string; startedAt: number; latestProgress?: string; progressCount: number }
  >();

  /** 外部注入运行中纠偏指令（Multica Live Steering） */
  steer(sessionId: string, instruction: string): { ok: boolean; queued: number } {
    const sid = String(sessionId || "").trim();
    const text = String(instruction || "").trim();
    if (!sid || !text) return { ok: false, queued: 0 };
    const arr = this.pendingSteers.get(sid) ?? [];
    arr.push(text);
    this.pendingSteers.set(sid, arr);
    return { ok: true, queued: arr.length };
  }

  pendingSteerCount(sessionId: string): number {
    return this.pendingSteers.get(sessionId)?.length ?? 0;
  }

  clearSteers(sessionId: string): void {
    const sid = String(sessionId || "").trim();
    if (sid) this.pendingSteers.delete(sid);
  }

  isSessionActive(sessionId: string): boolean {
    return (this.activeSessions.get(String(sessionId || "").trim()) ?? 0) > 0;
  }

  getSessionActivity(sessionId: string): {
    active: boolean;
    currentTool?: { tool: string; summary: string; startedAt: number; latestProgress?: string; progressCount: number };
    pendingSteers: number;
  } {
    const sid = String(sessionId || "").trim();
    return {
      active: (this.activeSessions.get(sid) ?? 0) > 0,
      currentTool: this.activeToolsBySession.get(sid),
      pendingSteers: this.pendingSteers.get(sid)?.length ?? 0,
    };
  }

  /** 执行用户显式批准的一条 Dry-Run 暂存变更（跳过本步 Dry-Run 拦截，保留权限/审计/快照/DLP） */
  async executeApprovedDryRun(
    bot: Bot,
    item: { tool: string; args: Record<string, unknown>; sessionId: string },
  ): Promise<ToolOutcome> {
    return this.executeTool(
      bot,
      { callId: `dry-approve-${Date.now()}`, tool: item.tool, args: item.args },
      `批准影子演练操作：${item.tool}`,
      0,
      item.sessionId,
      { sources: [], sessionId: item.sessionId, bypassDryRun: true },
    );
  }

  private drainSteers(sessionId?: string): string[] {
    if (!sessionId) return [];
    const arr = this.pendingSteers.get(sessionId);
    if (!arr?.length) return [];
    this.pendingSteers.delete(sessionId);
    return arr;
  }
  constructor(private deps: RuntimeDeps) {
    this.smartRouter = deps.smartRouter ?? new SmartRouter();
    this.todoLedger = deps.todoLedger ?? new SessionTodoLedger(deps.harnessHome);
    this.missions =
      deps.missions ??
      (deps.harnessHome
        ? new MissionContractStore(deps.harnessHome)
        : deps.workspaceRoot
          ? new MissionContractStore(join(deps.workspaceRoot, ".."))
          : null);
    this.deps.smartRouter = this.smartRouter;
    this.deps.todoLedger = this.todoLedger;
    if (this.missions) this.deps.missions = this.missions;
    this.prompt = new PromptBuilder(deps, (o) => this.tools.prompt(o));
    this.subagents = new SubagentOrchestrator({
      providers: deps.providers,
      smartRouter: this.smartRouter,
      getAirGapMode: () => !!this.deps.governor?.get().airGapMode,
      getSmartTierEnabled: () => this.deps.governor?.get().enableSmartTierRouting !== false,
      getMaxParallel: () => this.deps.governor?.get().maxParallelSubagents ?? 4,
      getTierPins: () => {
        const g = this.deps.governor?.get();
        return {
          fastProviderId: g?.fastProviderId || undefined,
          codingProviderId: g?.codingProviderId || undefined,
          oracleProviderId: g?.oracleProviderId || undefined,
        };
      },
      getWorktreeBaseDir: () => {
        const home = this.deps.harnessHome || (this.deps.workspaceRoot ? join(this.deps.workspaceRoot, "..") : join(homedir(), ".harness-bot"));
        return join(home, "worktrees");
      },
      inheritWorktreeTrust: (b, baseRepo, worktreePath) => {
        if (this.deps.consent?.hasCodingDir(b.id, baseRepo)) {
          this.deps.consent.grantCliAgentPath(b.id, worktreePath);
        }
      },
      resolveDefaultCwd: (b, explicitCwd) => {
        const projectRoot = this.deps.env?.visibleTo(b.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim();
        return resolveCwdInput({ cwd: explicitCwd }, { projectRoot, agentCwd: b.agentCwd });
      },
      runReadOnlyTool: (b, tool, toolArgs, subTurn) =>
        this.executeTool(
          b,
          { callId: `subro-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tool, args: toolArgs },
          "",
          MAX_DELEGATION_DEPTH,
          subTurn.sessionId,
          subTurn,
        ),
      runCodingJob: (b, jobArgs, subTurn) => this.runCodingJob(b, jobArgs, subTurn),
      runVerifyShell: async (b, command, cwd, subTurn) => {
        const out = await this.executeTool(
          b,
          {
            callId: `subvf-${Date.now()}`,
            tool: "bash.run",
            args: { command, cwd, timeoutMs: 120_000 },
          },
          command,
          1,
          subTurn.sessionId,
          subTurn,
        );
        const failed = /^❌|🛑|exit code [1-9]|退出码\s*[1-9]/i.test(out.output);
        return { ok: !failed, output: out.output };
      },
      onUsage: (b, p, m, r) => {
        if (r?.usage) {
          this.deps.onUsage?.({
            botId: b.id,
            providerId: p.id,
            model: m ?? p.model,
            input: r.usage.inputTokens ?? 0,
            output: r.usage.outputTokens ?? 0,
            calls: 1,
            cached: r.usage.cachedTokens ?? 0,
          });
        }
      },
    });
    this.installTools();
  }

  getSmartRouter(): SmartRouter {
    return this.smartRouter;
  }

  getMissionStore(): MissionContractStore | null {
    return this.missions;
  }

  getSessionRoi(sessionId: string): SessionRoiSnapshot {
    return this.getOrCreateRoiTracker(sessionId).snapshot();
  }

  /** 岗位级运行遥测聚合（供组织自进化引擎 analyzeOrgHealth 诊断空转与摩擦） */
  private botTelemetry = new Map<string, BotRuntimeTelemetry>();

  private ensureBotTel(botId: string): BotRuntimeTelemetry {
    let t = this.botTelemetry.get(botId);
    if (!t) {
      t = {
        botId,
        productiveCalls: 0,
        coordCalls: 0,
        productiveMs: 0,
        coordMs: 0,
        specialistSkips: 0,
        stuckTriggers: 0,
        timeoutCount: 0,
        permissionBlocks: 0,
      };
      this.botTelemetry.set(botId, t);
    }
    return t;
  }

  getBotTelemetry(): BotRuntimeTelemetry[] {
    return Array.from(this.botTelemetry.values());
  }

  private getOrCreateRoiTracker(sessionId: string): TurnRoiTracker {
    let t = this.roiBySession.get(sessionId);
    if (!t) {
      t = new TurnRoiTracker();
      this.roiBySession.set(sessionId, t);
      if (this.roiBySession.size > 120) {
        const oldest = this.roiBySession.keys().next().value;
        if (oldest) this.roiBySession.delete(oldest);
      }
    }
    return t;
  }

  /** 将 MissionContract 单向自动投影到 SessionTodoLedger 与前端顶部进度条（单一真相源） */
  private syncMissionToPlan(bot: Bot, sessionId: string | undefined, contract: MissionContract): void {
    const sid = sessionId || contract.sessionId;
    if (!sid || !contract.deliverables.length) return;
    const steps = projectContractToTodoSteps(contract);
    const plan = this.todoLedger.upsert(sid, bot.id, {
      title: `${contract.title}（契约 ${contract.deliverables.filter((d) => d.passes).length}/${contract.deliverables.length}）`,
      steps,
    });
    this.deps.onPlanUpdate?.({
      sessionId: sid,
      botId: bot.id,
      title: plan.title,
      steps: plan.steps.map((s) => ({ title: s.title, status: s.status })),
    });
    this.deps.onAppChanged?.("mission");
  }

  getTodoLedger(): SessionTodoLedger {
    return this.todoLedger;
  }

  /** 供娱乐侧车等外挂注册工具（Bot 核心不内置 pet.*） */
  toolRegistry(): ToolRegistry {
    return this.tools;
  }

  /** 供娱乐侧车注入提示词附加；默认空 = 完整 Bot 设计无桌宠干扰 */
  setPromptExtras(extras: PromptExtras): void {
    this.prompt.setExtras(extras);
  }

  /** G21：在 BotRuntime 初始化后绑定可逆插件微内核与联邦插件市场 */
  attachPluginSystem(
    plugins: NonNullable<RuntimeDeps["plugins"]>,
    marketplace?: RuntimeDeps["pluginMarketplace"],
  ): void {
    this.deps.plugins = plugins;
    if (marketplace) this.deps.pluginMarketplace = marketplace;
  }

  /**
   * 非流式入口：内部走同一套 handleStream（工具循环 / 记忆 / 富内容），丢弃增量。
   * 定时任务、旧调用方用这个；面板走 handleStream。
   */
  async handle(
    input: { bot: Bot; from: string; text: string; content?: string | ContentBlock[]; sessionId: string; history?: ChatMessage[] },
    opts?: RuntimeOptions,
  ): Promise<RuntimeResult> {
    return this.handleStream(input, { ...(opts ?? {}), onBlock: () => {} });
  }

  /**
   * 唯一内核：处理一条用户/bot 消息，工具循环 + 增量块回推。
   * onBlock(chunk) 实时收到 text/tool_call 增量；结束时记录完整富消息并返回。
   */
  async handleStream(
    input: { bot: Bot; from: string; text: string; content?: string | ContentBlock[]; sessionId: string; history?: ChatMessage[] },
    opts: RuntimeOptions & { onBlock: (b: ContentBlock) => void; onSteerApplied?: (steers: string[]) => void },
  ): Promise<RuntimeResult> {
    const sid = input.sessionId;
    this.activeSessions.set(sid, (this.activeSessions.get(sid) ?? 0) + 1);
    try {
      return await this.handleStreamInner(input, opts);
    } finally {
      const left = (this.activeSessions.get(sid) ?? 1) - 1;
      if (left <= 0) {
        this.activeSessions.delete(sid);
        this.activeToolsBySession.delete(sid);
        this.pendingSteers.delete(sid);
      } else {
        this.activeSessions.set(sid, left);
      }
    }
  }

  private async handleStreamInner(
    input: { bot: Bot; from: string; text: string; content?: string | ContentBlock[]; sessionId: string; history?: ChatMessage[] },
    opts: RuntimeOptions & { onBlock: (b: ContentBlock) => void; onSteerApplied?: (steers: string[]) => void },
  ): Promise<RuntimeResult> {
    const { sessionId } = input;
    let text = input.text;
    let bot = input.bot;
    // 对话模型只跟这只 bot 在侧栏里选的。线程上另存的覆盖（例如顶栏点出来的 cli-cursor）会和侧栏不一致，直接清掉。
    // 第二意见线程仍用自己的模型。
    const threadSession = this.deps.store.getSession(sessionId);
    const opinionThread = sessionId.startsWith("s-opinion-") || (threadSession?.title ?? "").includes("第二意见");
    if (threadSession?.modelOverride?.providerId && !opinionThread) {
      this.deps.store.patchSession(sessionId, { modelOverride: null });
    } else if (opinionThread && threadSession?.modelOverride?.providerId) {
      const resolved = resolveThreadModel({
        bot,
        session: threadSession,
        getProvider: (id) => this.deps.providers.get(id),
      });
      if (resolved.fallback) {
        this.deps.store.patchSession(sessionId, { modelOverride: null });
        this.deps.store.addMessage({
          sessionId, from: "system", to: "user", role: "assistant",
          content: "本线程指定的模型不可用，本轮改用这只 bot 的模型；之后也跟 bot。",
          kind: "event", createdAt: Date.now(),
        });
      } else if (!resolved.usingBot) {
        bot = { ...bot, providerId: resolved.providerId, model: resolved.model };
      }
    }
    // 会话级独立工作目录覆盖：若当前线程已绑定独立 projectRoot（且调用方未在 input.bot 上传入临时 worktree 覆盖），仅在本会话生效，绝不跨会话串仓
    if (
      threadSession?.projectRoot &&
      existsSync(threadSession.projectRoot) &&
      (!input.bot.agentCwd || input.bot.agentCwd === this.deps.store.getBot(bot.id)?.agentCwd)
    ) {
      bot = {
        ...bot,
        agentCwd: threadSession.projectRoot,
        agentDirs: [...new Set([threadSession.projectRoot, ...(bot.agentDirs ?? [])])],
      };
    }
    const userContent: string | ContentBlock[] = input.content ?? text;
    this.deps.browserPresence?.clearTakeover?.(bot.id);
    const rawOnBlock = opts.onBlock;
    const liveKey = this.openLive(bot.id, sessionId, input.from, userContent, !!opts.skipUserRecord);
    opts = { ...opts, skipUserRecord: true, onBlock: (b) => { rawOnBlock(b); this.absorbLive(liveKey, b); } };
    const reasoning = needsReasoning(bot, text, opts);
    // Wave 2：硬预算熔断校验（每日 Token 上限 / 单会话最大轮次 / 单轮工具上限）
    const govCfg = this.deps.governor?.get();
    const govToolCap =
      govCfg?.maxToolRoundsPerTurn && govCfg.maxToolRoundsPerTurn > 0
        ? govCfg.maxToolRoundsPerTurn
        : undefined;
    // 默认不以 24/36 小上限腰斩深度代码盘点与多步构建（给足 240 轮，配合下方连续重复零进展死循环熔断兜底）；
    // 显式 opts.maxToolRounds 或用户在安全中心填写的 maxToolRoundsPerTurn 仍作为硬顶。
    const maxRounds = opts?.maxToolRounds ?? govToolCap ?? 240;
    let lastRoundFingerprint = "";
    let identicalRoundStreak = 0;
    let brokeOnDeadLoop = false;
    if (this.deps.governor && govCfg) {
      const sessionTurns = (input.history ?? []).filter((m) => m.role === "assistant" && m.kind !== "event").length;
      const todayTokens = this.deps.getTodayTokens?.() ?? 0;
      const verdict = this.deps.governor.checkBeforeTurn({ todayTokens, sessionTurns });
      if (!verdict.allowed) {
        throw new Error(verdict.reason || "已触发预算熔断上限");
      }
    }
    const bound = this.deps.providers.get(bot.providerId);
    let provider = bound || this.deps.providers.getDefault();
    // 仅当 bot 绑定的 providerId 已失效并被迫回退其他供应商时才丢弃旧 bot.model；
    // 若用户显式选择「跟随默认供应商」（providerId 为空）并单独指定了 model，则保留 bot.model 覆盖生效
    let baseModel = bound || (!bot.providerId && provider) ? bot.model : undefined;
    if (opts.cognitiveTier && (govCfg?.enableSmartTierRouting ?? true)) {
      const pinnedTierProviderId =
        opts.cognitiveTier === "fast"
          ? govCfg?.fastProviderId
          : opts.cognitiveTier === "coding"
            ? govCfg?.codingProviderId
            : opts.cognitiveTier === "oracle"
              ? govCfg?.oracleProviderId
              : undefined;
      const tierRouted = this.smartRouter.routeModelForTier(opts.cognitiveTier, this.deps.providers.list(), {
        preferredId: bot.providerId || undefined,
        pinnedTierProviderId: pinnedTierProviderId || undefined,
        airGapMode: !!govCfg?.airGapMode,
        enableSmartTierRouting: true,
      });
      if (tierRouted.provider) {
        const nextP = this.deps.providers.get(tierRouted.provider.id);
        if (nextP) {
          provider = nextP;
          baseModel = nextP.id === bound?.id && bot.model ? bot.model : nextP.model;
        }
      }
    }
    // 隐私飞行模式（Air-Gap）：强制仅允许路由到本机模型供应商，杜绝外发云端 API
    if (this.deps.governor && govCfg?.airGapMode) {
      const routed = this.deps.governor.routeProvider("chat", this.deps.providers.list(), bot.providerId);
      if (!routed.provider) {
        throw new Error(routed.reason);
      }
      provider = routed.provider;
      baseModel = provider.id === bound?.id ? bot.model : provider.model;
    }
    const started = Date.now();
    // G21：插件 beforeTurn 前置钩子（支持输入清洗或安全防火墙提前阻断）
    if (this.deps.plugins) {
      const preTurn = await this.deps.plugins.runBeforeTurn(
        { botId: bot.id, botName: bot.name, sessionId, text, unattended: opts.unattended },
        bot.disabledPlugins,
      );
      if (preTurn.block) {
        const blockedMsg = `🛑 ${preTurn.reason || "当前请求已被安全插件拦截"}`;
        opts.onBlock({ type: "text", text: blockedMsg });
        this.recordRich(bot.id, sessionId, userContent, [{ type: "text", text: blockedMsg }], { latencyMs: Date.now() - started }, input.from, opts.skipUserRecord);
        return { text: blockedMsg, toolCalls: [], usedSkills: [], content: [{ type: "text", text: blockedMsg }] };
      }
      if (typeof preTurn.text === "string" && preTurn.text !== text) {
        text = preTurn.text;
      }
    }
    if (!provider) {
      const offline = this.deps.offline ?? new OfflinePersona();
      const reply = offline.reply(bot, text, this.deps.memory.list(bot.id));
      opts.onBlock({ type: "text", text: reply });
      this.recordRich(bot.id, sessionId, userContent, [{ type: "text", text: reply }], { latencyMs: Date.now() - started }, input.from);
      return { text: reply, toolCalls: [], usedSkills: [], content: [{ type: "text", text: reply }] };
    }
    const thinkModel = opts.think && provider.kind === "openai-compat" ? thinkingModelOf(provider) : null;
    const model = thinkModel ?? baseModel;
    const useNative = () => !thinkModel && supportsNativeTools(provider, model);
    const window = contextWindowOf(provider, model);
    /** 这一轮所有模型调用的用量（工具轮、推理预想、自检、压缩、收尾） */
    const meter = { input: 0, output: 0, calls: 0, cached: 0 };
    let estInputTotal = 0;
    let estOutputTotal = 0;
    const meterAdd = (r?: Pick<CompletionResult, "usage"> | null, fallbackEst?: { inText?: string; outText?: string }) => {
      meter.calls++;
      meter.input += r?.usage?.inputTokens ?? 0;
      meter.output += r?.usage?.outputTokens ?? 0;
      meter.cached += r?.usage?.cachedTokens ?? 0;
      if (fallbackEst) {
        if (fallbackEst.inText) estInputTotal += textTokens(fallbackEst.inText);
        if (fallbackEst.outText) estOutputTotal += textTokens(fallbackEst.outText);
      }
    };
    let planNote = "";
    // 首次加载本地向量模型要十几秒，这里最多等 3 秒，没回来就这一轮不带回想
    const recalled = this.deps.recall && text.trim().length >= 4
      ? await Promise.race([this.deps.recall(bot, text, sessionId).catch(() => ""), new Promise<string>((r) => setTimeout(() => r(""), 3000))])
      : "";
    let kbNote = "";
    if (this.deps.knowledgeBase && text.trim().length >= 2) {
      const kbFolders = this.deps.knowledgeBase.listFolders();
      if (kbFolders.length) {
        const sessProject = sessionId ? this.deps.store.getSession(sessionId)?.projectId : undefined;
        const kb = this.deps.knowledgeBase;
        const rawHits = await Promise.race([
          kb.searchHybrid(text, { limit: 4, projectId: sessProject ?? undefined }).catch(() => []),
          new Promise<ReturnType<typeof kb.search>>((r) =>
            setTimeout(() => r(kb.search(text, { limit: 4, projectId: sessProject ?? undefined })), 1600),
          ),
        ]);
        const kbHits = rawHits.filter((h) => h.score >= 0.65).slice(0, 3);
        if (kbHits.length) {
          kbNote = `\n\n【本地知识库命中片段（可附带链接直接引用）】\n${this.deps.knowledgeBase.formatHitsForPrompt(kbHits)}`;
        }
      }
    }
    const recallNote = (recalled ? `\n\n${recalled}` : "") + kbNote;
    const baseChain = [...(opts.callChain ?? [])];
    if (
      input.from &&
      input.from !== "user" &&
      input.from !== "system" &&
      input.from !== bot.id &&
      !baseChain.includes(input.from) &&
      this.deps.store.getBot(input.from)
    ) {
      baseChain.push(input.from);
    }
    const activeChain = baseChain.includes(bot.id) ? baseChain : [...baseChain, bot.id];
    const turn: TurnCtx = { sources: [], userImages: Array.isArray(userContent) ? userContent.filter((b) => b.type === "image") : [], signal: opts.signal, unattended: opts.unattended, sessionId, callChain: activeChain };
    /** 推理模型的预先思考：仅对本身非原生思考模型且命中复杂任务路由时执行，避免双重思考拖慢首字 */
    const nativeReasoner = hasNativeReasoning(provider, model);
    const preThought: ContentBlock[] = [];
    if (reasoning && !nativeReasoner) {
      const t0 = Date.now();
      // 推理过程实时显示成思考块（不然前十几秒界面只有「处理中」）
      opts.onBlock({ type: "thinking", text: "先想一下怎么做…\n" });
      const plan = await this.preThink(provider, bot, text, opts, opts.signal, (delta) => opts.onBlock({ type: "thinking", text: delta }), meterAdd);
      if (opts.signal?.aborted) {
        const msg = formatStoppedNotice(opts.signal.reason);
        this.recordRich(bot.id, sessionId, userContent, [{ type: "text", text: msg }], { latencyMs: Date.now() - started }, input.from, opts.skipUserRecord);
        return { text: "", toolCalls: [], usedSkills: [], content: [{ type: "text", text: msg }] };
      }
      if (plan) {
        planNote = `\n\n【执行思路（推理模型预先想好的，按它执行；以工具真实结果为准，发现不对就调整）】\n${plan}`;
        preThought.push({ type: "thinking", text: plan, ms: Date.now() - t0 });
      }
    }

    // 整个请求里系统提示保持不变，工具往来只追加在末尾，前缀缓存才能逐轮命中
    const [pluginStablePrompt, pluginVolatilePrompt] = this.deps.plugins
      ? await Promise.all([
          this.deps.plugins.runBeforePrompt({ botId: bot.id, botName: bot.name, query: text, kind: "stable" }, bot.disabledPlugins),
          this.deps.plugins.runBeforePrompt({ botId: bot.id, botName: bot.name, query: text, kind: "volatile" }, bot.disabledPlugins),
        ])
      : ["", ""];
    const context =
      this.prompt.buildContext(bot, text, { ...opts, nativeTools: useNative() }) +
      (pluginStablePrompt ? `\n\n${pluginStablePrompt}` : "") +
      (opts.think && !thinkModel && !nativeReasoner ? `\n\n${THINK_PROMPT}` : "");
    const harnessHomeForMa = this.deps.harnessHome || (this.deps.workspaceRoot ? join(this.deps.workspaceRoot, "..") : undefined);
    const activeMission = this.missions?.get(sessionId, bot.agentCwd) ?? null;
    const missionAnchor = activeMission ? `\n\n${formatMissionAnchor(activeMission)}` : "";
    const microMatch = matchMicroagents({
      text: `${text}\n${activeMission?.goal ?? ""}`,
      harnessHome: harnessHomeForMa,
      projectDir: activeMission?.workspaceDir ?? bot.agentCwd,
    });
    const microNote = microMatch.promptBlock ? `\n\n${microMatch.promptBlock}` : "";
    const blockedMcpSet = new Set(bot.disabledMcpServers ?? []);
    const allMcpTools = (this.deps.mcp?.listTools?.() ?? []).filter((t) => !blockedMcpSet.has(t.serverId));
    const mcpStatusList = (this.deps.mcp?.status?.() ?? []).filter((s) => s.enabled !== false && !s.error && !blockedMcpSet.has(s.id));
    const mcpToolsBySrv = new Map<string, string[]>();
    for (const t of allMcpTools) {
      const arr = mcpToolsBySrv.get(t.serverId) ?? [];
      arr.push(`${t.name} ${(t.description ?? "").slice(0, 80)}`);
      mcpToolsBySrv.set(t.serverId, arr);
    }
    const autoCapMatch = bindCapabilitiesForTask({
      taskText: `${text}\n${activeMission?.goal ?? ""}`,
      roleText: `${bot.name} ${bot.role ?? ""}`,
      readOnly: Boolean(bot.readOnlyBoundary),
      disabledSkills: bot.disabledSkills,
      disabledMcpServers: bot.disabledMcpServers,
      inventory: {
        skills: (this.deps.skills?.list() ?? []).map((s: any) => ({ key: s.key, name: s.name, description: s.description })),
        mcpServers: mcpStatusList.map((m) => ({
          id: m.id,
          name: m.name,
          tools: mcpToolsBySrv.get(m.id) ?? [],
          enabled: m.enabled !== false,
        })),
      },
    });
    // 动态一级 MCP 原生 JSON Schema 升格：已连工具 <=12 时全量升格，否则优先升格当前任务命中的 MCP 工具（上限 16 个），
    // 让模型直接以强类型 JSON Schema 精准调用 MCP，不再全挤在无类型黑盒 call_tool 中。
    const promotedMcpNativeTools: DynamicNativeToolSpec[] = (() => {
      if (!allMcpTools.length) return [];
      const matchedSrvIds = new Set(autoCapMatch.mcpServers.map((m) => m.id));
      const queryTokens = extractSemanticTokens(`${text}\n${activeMission?.goal ?? ""}`);
      const selected =
        allMcpTools.length <= 12
          ? allMcpTools
          : allMcpTools
              .map((t) => {
                let score = matchedSrvIds.has(t.serverId) ? 10 : 0;
                const hay = `${t.serverId} ${t.name} ${t.description ?? ""}`.toLowerCase();
                for (const tok of queryTokens) {
                  if (hay.includes(tok)) score += tok.length >= 4 ? 3 : 2;
                }
                return { tool: t, score };
              })
              .filter((x) => x.score >= 3)
              .sort((a, b) => b.score - a.score)
              .slice(0, 16)
              .map((x) => x.tool);
      return selected.map((t) => ({
        toolName: `mcp:${t.serverId}/${t.name}`,
        fnName: toDynamicMcpFnName(t.serverId, t.name),
        description: `[MCP:${t.serverId}] ${(t.description || t.name).split("\n")[0]}`,
        inputSchema: t.inputSchema,
      }));
    })();
    const autoCapNote = autoCapMatch.promptBlock ? `\n\n${autoCapMatch.promptBlock}` : "";
    const turnContext =
      this.prompt.volatileContext(bot, text, { ...opts, sessionId }) +
      missionAnchor +
      microNote +
      autoCapNote +
      (pluginVolatilePrompt ? `\n\n${pluginVolatilePrompt}` : "") +
      recallNote +
      planNote;
    // G1：预算裁剪历史（超预算压缩最旧段为 summary，lastSeq 去重）
    const session = this.deps.store.getSession(sessionId);
    const nameOf = (id: string) => this.deps.store.getBot(id)?.name ?? id;
    const history = (input.history ?? []).map((m) =>
      m.role === "assistant" && m.from !== bot.id
        ? { ...m, role: "user" as const, content: `[${nameOf(m.from)} 说] ${contentText(m.content)}` }
        : m.from === bot.id && Array.isArray(m.content) && m.content.some((b) => b.type === "choice" || b.type === "secret")
          ? { ...m, content: ownHistoryText(m.content) }
          : m);
    const trimmed = await trimHistoryToBudget(history, session?.lastSeq ?? 0, async (msgs) => {
      try {
        const routedSummary = this.deps.governor?.get().autoRouteFastModel
          ? this.deps.governor.routeProvider("summary", this.deps.providers.list(), provider.id).provider
          : null;
        const sumProvider = routedSummary ?? provider;
        const sumModel = routedSummary && routedSummary.id !== provider.id ? routedSummary.model : baseModel;
        const sumUser = msgs.map((m) => `${m.role}: ${m.content}`).join("\n");
        const r = await this.deps.providers.complete(sumProvider, {
          system: "把以下对话（可能含已有摘要）合并压缩为一份要点摘要（中文，不超过 12 条），保留人名、决定、待办与关键数字，不要多余内容。",
          user: sumUser,
          model: sumModel,
          signal: AbortSignal.timeout(45_000),
        });
        meterAdd(r, { inText: sumUser, outText: r.text });
        return r.text;
      } catch {
        return null;
      }
    }, { budgetTokens: opts?.budgetTokens ?? historyBudgetOf(window), prevSummary: session?.summary, systemTokens: textTokens(context) + textTokens(turnContext) });
    if (trimmed.compressed) {
      this.deps.store.ensureSession(sessionId, bot.id);
      this.deps.store.markCompacted(sessionId, trimmed.compactedUpToSeq, trimmed.summaryText);
    }
    const conversation: { role: string; content: string }[] = trimmed.messages;
    const toolCalls: ToolCall[] = [];
    const usedSkills: string[] = [];
    const memoryEvents: MemoryEntry[] = [];
    const acc: ContentBlock[] = [];
    /** 已完成轮次的过程：每轮「一句旁白 + 工具卡片」，界面按此拆成多条短消息 */
    const timeline: ContentBlock[] = [...preThought];
    const attachments: ContentBlock[] = [];
    let roundStart = 0;
    const push = (b: ContentBlock) => { opts.onBlock(b); if (b.type !== "retract") acc.push(b); };
    const roundText = () => acc.slice(roundStart).filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    /** 撤回本轮已推送的正文（纠偏丢弃 / 截断工具块后的假结果） */
    const retractRoundText = (keep?: string) => {
      for (let i = acc.length - 1; i >= roundStart; i--) if (acc[i].type === "text") acc.splice(i, 1);
      opts.onBlock({ type: "retract" });
      if (keep) push({ type: "text", text: keep });
    };
    const finish = (body: ContentBlock[], replyText: string, meta?: MessageMeta) => {
      // 流式时撤回的旁白仍可能留在 timeline：若后文几乎复述前文，落盘时丢掉较短/较早的那段，避免「整轮结束格式一跳还像重复」
      const coalesced = coalesceNarrationBlocks(body);
      const blocks = turn.sources.length ? [...coalesced, { type: "sources" as const, items: turn.sources }] : coalesced;
      let estimated = false;
      if (meter.calls > 0 && meter.input === 0 && meter.output === 0 && (estInputTotal > 0 || estOutputTotal > 0)) {
        // 仅当整轮模型（如 CLI / 本地适配器）完全未回传真实 usage 时，使用字符估算值兜底，避免仪表盘 0.0k 与预算熔断失灵
        meter.input = estInputTotal;
        meter.output = estOutputTotal;
        estimated = true;
      }
      const usage = meter.calls ? { usage: { ...meter }, tokensUsed: meter.input + meter.output || undefined } : {};
      this.recordRich(bot.id, sessionId, userContent, blocks, { ...(meta ?? { providerId: provider.id, latencyMs: Date.now() - started, streamed: true }), ...usage, ...opts.meta }, input.from, opts.skipUserRecord);
      if (meter.calls) this.deps.onUsage?.({ botId: bot.id, providerId: provider.id, model: model ?? provider.model, ...meter, ...(estimated ? { estimated: true } : {}) });
      if (this.deps.plugins) {
        void this.deps.plugins.runAfterTurn(
          { botId: bot.id, sessionId, text, reply: replyText, toolCount: toolCalls.length, durationMs: Date.now() - started },
          bot.disabledPlugins,
        );
      }
      return { text: replyText, toolCalls, memoryEvents, usedSkills, content: blocks };
    };
    /** 本轮结束前：用户定了规范 / bot 声称记下了，但没调用保存工具时兜底落盘，返回「已记住」卡片 */
    const saveTurnMemory = async (replyText: string): Promise<ContentBlock[]> => {
      const savedByTool = toolCalls.some((c) => ["memory.add", "memory.update", "memory.forget", "remember", "skill.save", "skill.update", "app.updateSelf", "env.set", "env.delete"].includes(c.tool));
      const events = await this.extractMemory(bot, opts.memoryText === undefined ? text : opts.memoryText, replyText, savedByTool, opts.autoEventMemory === true);
      memoryEvents.push(...events);
      const cards: ContentBlock[] = events.filter((e) => e.kind !== "event").map((e) => ({
        type: "tool_call", tool: "memory.add", callId: `m-${e.id}`, args: { content: e.content, kind: e.kind },
        result: `已记住${e.kind === "rule" ? "（规范）" : ""}${e.namespace === "global" ? "，所有 bot 共享" : ""}：${e.content}\n查看 / 修改：${memoryLink(bot, e.kind, e.namespace === "global")}`, status: "ok",
      }));
      cards.forEach((c) => opts.onBlock(c));
      return cards;
    };

    const stopped = (extra = "") => {
      const partial = stripToolBlocks(`${roundText()}${extra}`);
      // 已收完整句时不再追加中断说明——避免话已说完气泡却像中途挂掉
      const done = /[。！？!?…」》）)]\s*$/.test(partial);
      const notice = formatStoppedNotice(opts.signal?.reason);
      const text = !partial ? notice : done ? partial : `${partial}\n\n${notice}`;
      const slot = this.liveTurns.get(liveKey);
      const seenCallIds = new Set(
        timeline.filter((b): b is Extract<ContentBlock, { type: "tool_call" }> => b.type === "tool_call" && !!b.callId).map((b) => b.callId!),
      );
      const inflightToolBlocks = (slot?.blocks ?? [])
        .filter((b): b is Extract<ContentBlock, { type: "tool_call" }> => b.type === "tool_call" && (!b.callId || !seenCallIds.has(b.callId)))
        .map((b) =>
          b.status === "running"
            ? {
                ...b,
                status: "error" as const,
                result: typeof b.result === "string" && b.result.trim() ? `${b.result.trim()}\n（已停止）` : "（已停止）",
              }
            : b,
        );
      for (const closedBlock of inflightToolBlocks) {
        opts.onBlock(closedBlock);
      }
      return finish([...this.sealRunningToolBlocks(timeline, "（已停止）"), ...inflightToolBlocks, { type: "text", text }, ...attachments], partial);
    };

    const exchange: { role: string; content: string }[] = [];
    /** 同一段工具往来的原生形式（assistant tool_calls + tool 结果），端点支持原生工具时用它 */
    const tail: WireTurn[] = [];
    const failedCalls = new Map<string, string>();
    const canAsk = !!this.deps.askBot && (opts?.depth ?? 0) < MAX_DELEGATION_DEPTH;
    const mentioned = canAsk && !sessionId.startsWith("group-") ? this.prompt.mentionedBots(bot, text) : [];
    const note = this.prompt.stateNote(bot, mentioned, turnContext);
    let nudgedAsk = false, nudgedGround = false, nudgedChoice = false, nudgedPremature = false;
    let verified = false;
    // OpenHands 5 模式卡死检测器 + 通用 ROI 追踪器 + Clean-Exit 自适应 CLI 会话复用句柄
    const stuckDetector = new StuckDetector();
    const roiTracker = this.getOrCreateRoiTracker(sessionId);
    let stuckNudgeCount = 0;
    let turnCliSessionId: string | undefined;
    let lastRoundCleanExit = false;
    const canUiCard = (opts?.depth ?? 0) === 0 && !sessionId.startsWith("group-") && !opts?.unattended;
    /** 最近一轮工具往来在 exchange / tail 里的起点：这之后的不截短 */
    let exKeep = 0, tailKeep = 0;
    const turnBudget = turnBudgetOf(window);
    const userForModel: string | ContentBlock[] = typeof userContent === "string" ? `${note}\n\n${userContent}` : [{ type: "text", text: note }, ...userContent];
    for (let round = 0; round < maxRounds; round++) {
      if (opts.signal?.aborted) return stopped();
      roundStart = acc.length;
      this.markLiveRound(liveKey);
      if (round > 0) {
        // 仅在真正逼近轮次上下文红线时才压缩最早工具结果，尽量保住前缀 KV Cache 命中率
        const shrinkAt = Math.floor(turnBudget * 0.85);
        shrinkToolResults(exchange, shrinkAt, exKeep, (t) => t.role === "user" && t.content.startsWith("[工具执行返回]"));
        shrinkToolResults(tail as Array<{ role: string; content: string }>, shrinkAt, tailKeep, (t) => t.role === "tool" || (t.role === "user" && t.content.startsWith("[工具执行返回]")));
        // 超过 30~240 轮长任务：若截短单条工具结果后总残余仍超 turnBudget，按完整回合边界滚动归并最早前半段步骤，彻底杜绝中途撑爆上下文窗口
        const exRemoved = compactOldToolRounds(exchange, turnBudget, exKeep);
        if (exRemoved > 0) exKeep = Math.max(2, exKeep - exRemoved);
        const tailRemoved = compactOldToolRounds(tail as Array<{ role: string; content: string; toolCalls?: Array<{ id?: string; name: string; args?: unknown }>; id?: string }>, turnBudget, tailKeep);
        if (tailRemoved > 0) tailKeep = Math.max(2, tailKeep - tailRemoved);
      }
      const msg = (role: string, content: string | ContentBlock[], meta?: MessageMeta): ChatMessage =>
        ({ sessionId, from: role === "assistant" ? bot.id : "user", to: bot.id, role: role as ChatMessage["role"], content, kind: "chat", createdAt: Date.now(), meta });
      const native = useNative();
      const history = conversation.map((m) => msg(m.role, m.content));
      if (!native && exchange.length) history.push(msg("user", userForModel, { inline: true }), ...exchange.slice(0, -1).map((m) => msg(m.role, m.content)));
      let r: CompletionResult;
      const cut = new AbortController();
      const relayAbort = () => cut.abort();
      opts.signal?.addEventListener("abort", relayAbort, { once: true });
      let cutAt: number | null = null;
      const canUseCliResume = Boolean(
        !native &&
          provider.kind === "cli" &&
          round > 0 &&
          lastRoundCleanExit &&
          turnCliSessionId,
      );
      try {
        r = await this.deps.providers.streamComplete(provider, {
          model,
          system: context,
          history,
          user: native ? userForModel : exchange.at(-1)?.content ?? userForModel,
          ...(native ? { tools: this.tools.nativeTools(CALL_TOOL, buildToolFilter(bot, this.deps), promotedMcpNativeTools), tail: tail.length ? tail : undefined } : {}),
          ...(canUseCliResume ? { cliResumeId: turnCliSessionId } : {}),
          ...(provider.kind === "cli" ? { _onCliSessionId: (sidFound: string) => { turnCliSessionId = sidFound; } } : {}),
          stream: true,
          signal: cut.signal,
          _onRetry: (info) => opts.onDiag?.({
            kind: "reconnect",
            title: `重连 ${info.attempt}/${info.retries}`,
            detail: `${info.error} · ${Math.round(info.waitMs / 1000)} 秒后再试`,
          }),
          _onChunk: (b: ContentBlock) => {
            if (cutAt !== null) return;
            push(b);
            if (b.type !== "text") return;
            cutAt = toolBlockCutoff(roundText());
            if (cutAt !== null) cut.abort();
          },
        });
      } catch (e) {
        if (opts.signal?.aborted) return stopped();
        if (cutAt === null) throw e;
        r = { text: "", content: [] };
      } finally {
        opts.signal?.removeEventListener("abort", relayAbort);
      }
      const estPromptStr = `${context}\n${history.map((h) => contentText(h.content)).join("\n")}\n${typeof userForModel === "string" ? userForModel : contentText(userForModel)}`;
      meterAdd(r, { inText: estPromptStr, outText: r.text || roundText() });
      if (opts.signal?.aborted) {
        // cursor 等 CLI 可能在 kill 前已带回比流式更长的全文
        const cur = stripToolBlocks(roundText());
        const fuller = stripToolBlocks(r.text || "");
        if (fuller.length > cur.length) {
          if (fuller.startsWith(cur)) return stopped(fuller.slice(cur.length));
          retractRoundText(fuller);
        }
        return stopped();
      }
      if (cutAt !== null) {
        lastRoundCleanExit = false;
        turnCliSessionId = undefined;
        const kept = roundText().slice(0, cutAt);
        retractRoundText(kept);
        r = { ...r, text: kept, content: (r.content ?? []).filter((b) => b.type !== "text") };
      } else {
        lastRoundCleanExit = true;
      }

      // 结构化 tool_call 块（适配器返回）优先；否则解析 ```tool``` 文本块
      const structCalls = (r.content ?? []).filter((b: ContentBlock): b is ContentBlock & { type: "tool_call" } => b.type === "tool_call");
      const textReply = r.text || roundText();
      let tools: ToolInvocation[] = [];
      const wireCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
      if (structCalls.length) {
        tools = structCalls.map((b, i) => {
          const wireArgs = (b.args && typeof b.args === "object" && !Array.isArray(b.args)) ? b.args : {};
          wireCalls.push({ name: b.tool, args: wireArgs });
          return { callId: b.callId ?? `c${Date.now()}-${toolCalls.length}-${i}`, ...this.unwrapNativeCall(b.tool, wireArgs) };
        });
      } else {
        tools = parseToolBlocks(textReply);
      }
      // 动作落地：用模型对照事实判断（替代词表 claims*）；与深度思考的 selfCheck 同族；闲聊跳过
      // 本轮已解析出工具时跳过：马上要真执行，再烧一轮核对只拖延迟；收尾空口完成态才核对
      const toolsNames = tools.map((t) => t.tool);
      const priorNames = toolCalls.map((c) => c.tool);
      /** 落地检查撤回了夸大正文，但仍保留本轮工具 → 后面不再把正文塞回时间线 */
      let groundStripped = false;
      if (!nudgedGround && !tools.length && round < maxRounds - 1 && shouldActionGround(textReply, toolsNames, priorNames)) {
        const view = this.deps.codingPresence?.groundingSnapshot?.(bot.id)
          ?? this.deps.codingPresence?.snapshot(bot.id);
        const others = view?.others?.map((o) => ({
          cwd: o.cwd,
          program: o.program?.kind,
          cli: o.cli,
          phase: o.phase,
        }));
        const ground = await this.actionGrounding(provider, baseModel, textReply, {
          toolsThisRound: toolsNames,
          priorTools: priorNames,
          terminal: view
            ? {
              phase: view.phase,
              program: view.program?.kind,
              cli: view.cli,
              cwd: view.cwd,
              notice: view.notice,
            }
            : null,
          otherTerminals: others,
        }, opts.signal, meterAdd);
        if (opts.signal?.aborted) return stopped();
        if (!ground.ok) {
          nudgedGround = true;
          if (tools.length) {
            // 本轮已有工具块：只撤回夸大正文，照常执行工具（避免丢掉 group.send / cli.agent）
            retractRoundText();
            groundStripped = true;
          } else {
            retractRoundText();
            const how = native ? "调用 call_tool" : "输出 ```tool 工具块";
            const nudge = `[系统检查] 回复与事实不符：\n${ground.issues.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n界面上那段不实回复已撤回。需要做事就${how}（改文件用 fs.write / fs.edit；大改可可选 cli.agent；发群用 group.send；建技能用 skill.save），等工具结果后再说。不要道歉，不要提这次检查。`;
            exchange.push({ role: "assistant", content: textReply }, { role: "user", content: nudge });
            tail.push({ role: "assistant", content: textReply }, { role: "user", content: nudge });
            continue;
          }
        }
      }
      /** 假转问 / 强选项：同轮直接代跑工具，禁止「撤回 → 再烧一轮只为吐工具块」 */
      let autoLed = false;
      if (!tools.length) {
        const faked = !nudgedAsk && canAsk ? this.prompt.fakedDelegation(bot, textReply, toolCalls, mentioned) : null;
        if (faked) {
          nudgedAsk = true;
          retractRoundText();
          const askMsg = (() => {
            const re = new RegExp(`@${faked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`, "g");
            return text.replace(re, "").trim() || text.trim() || "请根据上下文直接回复。";
          })();
          const lead = `我去问一下「${faked}」。`;
          push({ type: "text", text: lead });
          timeline.push({ type: "text", text: lead });
          tools = [{ callId: `auto-ask-${Date.now()}`, tool: "bot.ask", args: { to: faked, message: askMsg } }];
          autoLed = true;
        } else if (!nudgedChoice && canUiCard) {
          const offer = detectChoiceOffer(textReply);
          if (offer?.kind === "hard") {
            nudgedChoice = true;
            // 保留已流式输出的说明正文，不再撤回清屏，直接在下方补挂可点击选择卡
            const cleanedLead = stripToolBlocks(textReply);
            if (cleanedLead) timeline.push({ type: "text", text: cleanedLead });
            tools = [{ callId: `auto-ui-${Date.now()}`, tool: "ui.ask", args: { question: offer.question, options: offer.options } }];
            autoLed = true;
          }
        }
      }
      if (!tools.length) {
        if (reasoning && (!nativeReasoner || bot.reasoning === "always") && !verified && round < maxRounds - 1 && textReply.trim()) {
          verified = true;
          const routedCheck = this.deps.governor?.get().autoRouteFastModel
            ? this.deps.governor.routeProvider("selfcheck", this.deps.providers.list(), provider.id).provider
            : null;
          const checkProvider = routedCheck ?? provider;
          const checkModel = routedCheck && routedCheck.id !== provider.id ? routedCheck.model : baseModel;
          const verdict = await this.selfCheck(checkProvider, checkModel, text, timeline, textReply, opts.signal, meterAdd);
          if (opts.signal?.aborted) return stopped();
          if (!verdict.ok) {
            retractRoundText();
            const fix = `[自检] 这份回复还有问题：\n${verdict.issues.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n界面上那段回复已撤回。需要补查的就调用工具，然后给出修正后的完整最终回复（不要提这次自检，不要道歉）。`;
            const note: ContentBlock = { type: "thinking", text: `自检发现：${verdict.issues.join("；")}，正在修正` };
            opts.onBlock(note);
            timeline.push(note);
            exchange.push({ role: "assistant", content: textReply }, { role: "user", content: fix });
            tail.push({ role: "assistant", content: textReply }, { role: "user", content: fix });
            continue;
          }
        }
        const cleaned = stripToolBlocks(textReply);
        // Stop 门禁（Anthropic Default-FAIL）：存在未翻绿的核心契约项却宣称全部完成时拦截一次
        if (!nudgedPremature && round < maxRounds - 1 && cleaned && this.missions) {
          const liveContract = this.missions.get(sessionId, bot.agentCwd);
          const stopVerdict = checkPrematureCompletion(liveContract, cleaned);
          if (stopVerdict.blocked && stopVerdict.hint) {
            nudgedPremature = true;
            retractRoundText();
            exchange.push({ role: "assistant", content: textReply }, { role: "user", content: stopVerdict.hint });
            tail.push({ role: "assistant", content: textReply }, { role: "user", content: stopVerdict.hint });
            continue;
          }
        }
        const fromContent = (r.content ?? []).filter((b) => b.type !== "tool_call" && !(b.type === "text" && !String((b as { text?: string }).text ?? "").trim()));
        const finalBlocks = fromContent.length
          ? fromContent.map((b) => (b.type === "text" ? { ...b, text: stripToolBlocks(String((b as { text?: string }).text ?? "")) } : b)).filter((b) => b.type !== "text" || String((b as { text?: string }).text ?? "").trim())
          : (cleaned ? [{ type: "text" as const, text: cleaned }] : []);
        const meta: MessageMeta = { providerId: provider.id, model: model ?? provider.model, latencyMs: Date.now() - started, tokensUsed: r.usage ? (r.usage.inputTokens ?? 0) + (r.usage.outputTokens ?? 0) : undefined, streamed: true };
        // 层 2：建议/方案枚举 → 软芯片（不 halt）
        if (canUiCard && cleaned) {
          const soft = detectChoiceOffer(cleaned);
          if (soft?.kind === "soft") meta.suggestions = soft.options;
        }
        // G17 Live Steering：若流式输出期间用户发了纠偏指令，不结束本轮，直接把纠偏喂给下一轮
        const tailSteers = this.drainSteers(sessionId);
        if (tailSteers.length && round < maxRounds - 1) {
          opts.onSteerApplied?.(tailSteers);
          const steerBlock = `[用户实时纠偏指令（优先遵循，立即按此调整）]\n${tailSteers.map((s) => `- ${s}`).join("\n")}`;
          if (cleaned) timeline.push({ type: "text", text: cleaned });
          exchange.push({ role: "assistant", content: cleaned || textReply }, { role: "user", content: steerBlock });
          tail.push({ role: "assistant", content: cleaned || textReply }, { role: "user", content: steerBlock });
          continue;
        }
        const memCards = await saveTurnMemory(cleaned || textReply);
        return finish([...timeline, ...finalBlocks, ...memCards, ...attachments], cleaned || textReply, meta);
      }

      const thought = (r.content ?? []).find((b) => b.type === "thinking");
      if (thought) timeline.push(thought);
      // 代跑 / 落地撤回已写过旁白；仅当 stripToolBlocks 实际剔除了裸 JSON 工具块时才撤回重发，避免原生工具轮次正文闪跳
      const say = autoLed || groundStripped ? "" : stripToolBlocks(textReply);
      if (!autoLed && !groundStripped && say !== roundText()) retractRoundText(say || undefined);
      if (say) timeline.push({ type: "text", text: say });

      // 执行工具并回填
      // 同轮连续的纯只读工具（fs.read/glob/search/list、web.*、memory.search、bot.ask 等）并行执行，写/执行/交互工具严格按序串行
      const results: string[] = [];
      const batchId = `b-${round}-${Date.now().toString(36)}`;
      /** 同轮已跑过的 bot.ask（to+message）：重复调用只把结果回给模型，不再刷第二张转问卡 */
      const askedOnce = new Set<string>();
      const runOne = async (t: ToolInvocation) => {
        const t0 = Date.now();
        const summary = summarizeToolCall(t.tool, t.args);
        const sig = `${t.tool} ${JSON.stringify(t.args)}`;
        if (failedCalls.has(sig)) {
          return { t, r2: { output: `❌ 这个调用刚才已经失败过（${failedCalls.get(sig)}），重试结果不会变。不要再调用它，换别的办法，或者直接告诉用户做不到以及原因。` } as ToolOutcome, quiet: false, durationMs: 0, summary };
        }
        const askSig = t.tool === "bot.ask"
          ? `${String(t.args?.to ?? t.args?.bot ?? t.args?.name ?? "").trim()}\0${String(t.args?.message ?? t.args?.text ?? t.args?.question ?? "")}`
          : "";
        const quietAsk = !!askSig && askedOnce.has(askSig);
        if (askSig) askedOnce.add(askSig);
        if (!QUIET_TOOLS.has(t.tool) && !quietAsk) opts.onBlock({ type: "tool_call", tool: t.tool, callId: t.callId, args: t.args, status: "running", summary, batchId });
        const toolMarker: {
          tool: string;
          summary: string;
          startedAt: number;
          latestProgress?: string;
          progressCount: number;
        } = { tool: t.tool, summary, startedAt: t0, progressCount: 0 };
        const progressLines: string[] = [];
        const STREAM_PROGRESS_PREFIXES = ["✍️ 正在整理回执：", "🧠 深度思考中：", "💭 "];
        const localTurn: TurnCtx = {
          ...turn,
          onToolProgress: (note) => {
            const cleanLines = String(note || "")
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean);
            for (const ln of cleanLines) {
              const prev = progressLines[progressLines.length - 1];
              if (prev === ln) continue;
              const matchedPrefix = STREAM_PROGRESS_PREFIXES.find((p) => ln.startsWith(p));
              if (matchedPrefix && prev && prev.startsWith(matchedPrefix)) {
                progressLines[progressLines.length - 1] = ln;
              } else {
                progressLines.push(ln);
              }
            }
            if (progressLines.length > 8) {
              progressLines.splice(0, progressLines.length - 8);
            }
            if (cleanLines.length > 0) {
              toolMarker.latestProgress = cleanLines[cleanLines.length - 1];
              toolMarker.progressCount += 1;
            }
            const rolling = progressLines.join("\n").slice(-1800);
            if (!QUIET_TOOLS.has(t.tool) && !quietAsk) {
              opts.onBlock({
                type: "tool_call",
                tool: t.tool,
                callId: t.callId,
                args: t.args,
                status: "running",
                result: rolling || String(note || "").slice(0, 800),
                summary,
                batchId,
              });
            }
          },
        };
        this.activeToolsBySession.set(sessionId, toolMarker);
        let r2: ToolOutcome;
        const guardCheck = roiTracker.checkBeforeTool(t.tool, t.args, { isMaster: bot.isMaster });
        if (guardCheck.block) {
          r2 = { output: `❌ ${guardCheck.block}` };
        } else {
          try {
            r2 = await this.executeTool(bot, t, text, opts?.depth ?? 0, sessionId, localTurn);
          } finally {
            if (this.activeToolsBySession.get(sessionId) === toolMarker) {
              this.activeToolsBySession.delete(sessionId);
            }
          }
          if (guardCheck.nudge && !r2.output.includes("效率提醒")) {
            r2 = { ...r2, output: `${r2.output}\n\n${guardCheck.nudge}` };
          }
        }
        const durationMs = Date.now() - t0;
        roiTracker.record(t.tool, t.args, durationMs);
        const isErrStatus = /^(?:❌|🛑|⏱|⏹)/.test(r2.output.trim());
        const isTransientCancelOrTimeout = /(?:已取消|已停止|超时)/.test(r2.output.slice(0, 200));
        if (isErrStatus && !(t.tool === "bot.ask" && isTransientCancelOrTimeout)) {
          failedCalls.set(sig, r2.output.slice(0, 120));
        }
        // 记录/清零本轮验证与构建硬门禁状态（供 todo.write 防虚标 done）
        const isVerifyOrBuildTool =
          t.tool === "cli.agent" ||
          t.tool === "bash.run" ||
          (t.tool === "subagent.spawn" && ["verify", "cli_worker"].includes(String(t.args?.mode ?? "")));
        if (isVerifyOrBuildTool) {
          if (isErrStatus) {
            turn.verifyFailure = {
              tool: t.tool,
              snippet: r2.output.replace(/\s+/g, " ").trim().slice(0, 180),
            };
          } else {
            turn.verifyFailure = null;
          }
        }
        let card: ContentBlock | undefined;
        if (!QUIET_TOOLS.has(t.tool) && !quietAsk) {
          const richCardMax = /^(?:bot\.ask|bot\.broadcast|subagent\.spawn|subagent\.parallel|cli\.agent|router\.status|worktree\.)/.test(t.tool)
            ? 6000
            : 500;
          card = {
            type: "tool_call",
            tool: t.tool,
            callId: t.callId,
            args: t.args,
            result: r2.output.slice(0, richCardMax),
            status: isErrStatus ? "error" : "ok",
            durationMs,
            summary,
            batchId,
            ...(r2.checkpoint ? { checkpoint: r2.checkpoint } : {}),
          };
          // 工具一完工立刻推最终状态卡，彻底避免 5ms 写完的 fs.write 跟着后面 3 分钟的 bot.ask 一直转圈
          push(card);
        }
        return { t, r2, quiet: quietAsk, durationMs, summary, card };
      };
      type ToolRunOutcome = { t: ToolInvocation; r2: ToolOutcome; quiet: boolean; durationMs: number; summary: string; card?: ContentBlock };
      const isParallelSafeTool = (inv: ToolInvocation) =>
        this.tools.isReadOnly(inv.tool) ||
        (inv.tool === "subagent.spawn" &&
          ["explore", "oracle", "verify"].includes(String(inv.args?.mode ?? "explore")));
      const outcomes: ToolRunOutcome[] = [];
      let idx = 0;
      while (idx < tools.length) {
        if (opts.signal?.aborted) break;
        const first = tools[idx]!;
        if (isParallelSafeTool(first)) {
          const roBatch: ToolInvocation[] = [];
          while (idx < tools.length && isParallelSafeTool(tools[idx]!)) {
            roBatch.push(tools[idx]!);
            idx++;
          }
          const limit = roBatch.every((x) => x.tool === "bot.ask") ? BOT_ASK_CONCURRENCY : 4;
          const batchRes = roBatch.length > 1
            ? await mapPool(roBatch, limit, runOne)
            : [await runOne(roBatch[0]!)];
          outcomes.push(...batchRes);
        } else {
          outcomes.push(await runOne(first));
          idx++;
        }
      }
      if (opts.signal?.aborted) return stopped();
      let halt = false;
      for (const { t, r2, quiet, durationMs, summary, card } of outcomes) {
        if (r2.blocks) attachments.push(...r2.blocks);
        if (r2.halt) halt = true;
        // Manus Context Offloading：任何领域的超大工具输出自动无损落盘，上下文仅保留头尾关键摘要 + 文件指针
        const offloadRes =
          !QUIET_TOOLS.has(t.tool) && r2.output.length > 6500
            ? offloadLargeOutput(r2.output, {
                workspaceRoot: this.deps.workspaceRoot,
                sessionId,
                toolName: t.tool,
              })
            : { offloaded: false, text: r2.output };
        const effectiveOutput = offloadRes.text;
        const isErrForStuck = /^(?:❌|🛑|⏱|⏹)/.test(effectiveOutput.trim());
        stuckDetector.recordTool(t.tool, t.args, effectiveOutput, isErrForStuck);
        results.push(`工具 ${t.tool} 结果：${effectiveOutput}`);
        toolCalls.push({ id: t.callId, tool: t.tool, args: t.args });
        if (t.tool.startsWith("skill:")) usedSkills.push(t.tool.slice(6));
        if (QUIET_TOOLS.has(t.tool) || quiet) continue;
        if (card) {
          timeline.push(card);
        } else {
          const richCardMax = /^(?:bot\.ask|bot\.broadcast|subagent\.spawn|subagent\.parallel|cli\.agent|router\.status|worktree\.)/.test(t.tool)
            ? 6000
            : 500;
          const isErrStatus = /^(?:❌|🛑|⏱|⏹)/.test(r2.output.trim());
          const fallbackCard: ContentBlock = { type: "tool_call", tool: t.tool, callId: t.callId, args: t.args, result: r2.output.slice(0, richCardMax), status: isErrStatus ? "error" : "ok", durationMs, summary, batchId, ...(r2.checkpoint ? { checkpoint: r2.checkpoint } : {}) };
          push(fallbackCard);
          timeline.push(fallbackCard);
        }
      }
      // 向用户提问 / 请求确认 / 请求密钥：本轮到此为止，等用户操作后作为新消息继续
      if (halt) {
        const memCards = await saveTurnMemory(say);
        return finish([...timeline, ...memCards, ...attachments], say);
      }
      // OpenHands 5 模式卡死检测与智能破局（重复动作/连错/空话独白/乒乓震荡/上下文溢出）
      let stuckRecoveryNote = "";
      if (!opts?.maxToolRounds) {
        const stuckVerdict = stuckDetector.check();
        if (stuckVerdict.stuck) {
          stuckNudgeCount += 1;
          if (stuckNudgeCount >= 2) {
            brokeOnDeadLoop = true;
            break;
          }
          stuckRecoveryNote = `\n\n[⚡ StuckDetector 破局提醒（${stuckVerdict.pattern}）：${stuckVerdict.reason}。${stuckVerdict.recoveryHint}]`;
        }
        const roundFp = outcomes
          .map(({ t, r2 }) => `${t.tool}:${JSON.stringify(t.args ?? {})}=>${r2.output.slice(0, 320)}`)
          .join("||");
        if (roundFp && roundFp === lastRoundFingerprint) {
          identicalRoundStreak += 1;
        } else {
          lastRoundFingerprint = roundFp;
          identicalRoundStreak = 1;
        }
        if (identicalRoundStreak >= 8) {
          brokeOnDeadLoop = true;
          break;
        }
      }
      exKeep = exchange.length;
      tailKeep = tail.length;
      const midSteers = this.drainSteers(sessionId);
      if (midSteers.length) opts.onSteerApplied?.(midSteers);
      const steerNote = midSteers.length
        ? `\n\n[用户实时纠偏指令（优先遵循，立即按此调整下一步）]\n${midSteers.map((s) => `- ${s}`).join("\n")}`
        : "";
      const echoed = `[工具执行返回]\n${results.join("\n")}${steerNote}${stuckRecoveryNote}\n\n${CONTINUE_HINT}`;
      exchange.push({ role: "assistant", content: toolRoundEcho(say, tools) }, { role: "user", content: echoed });
      if (structCalls.length) {
        tail.push({
          role: "assistant",
          content: say,
          toolCalls: tools.map((t, i) => wireCalls[i]
            ? { id: t.callId, name: wireCalls[i]!.name, args: wireCalls[i]!.args }
            : { id: t.callId, name: CALL_TOOL.name, args: { tool: t.tool, args: t.args } }),
        });
        tools.forEach((t, i) => tail.push({ role: "tool", id: t.callId, content: `${results[i] ?? ""}${i === tools.length - 1 ? `${steerNote}\n\n${CONTINUE_HINT}` : ""}` }));
      } else {
        tail.push({ role: "assistant", content: toolRoundEcho(say, tools) }, { role: "user", content: echoed });
      }
    }
    // 轮数用完：不再给工具。收尾仍由这只 bot 负责，不把后半段推成「回复继续」。
    let wrap = "";
    try {
      const transcript = [...conversation, { role: "user", content: typeof userContent === "string" ? userContent : contentText(userContent) }, ...exchange]
        .map((m) => `${m.role === "assistant" ? bot.name : "用户/系统"}：${m.content}`).join("\n\n").slice(-12_000);
      const term = this.deps.codingPresence?.groundingSnapshot?.(bot.id) ?? this.deps.codingPresence?.snapshot(bot.id);
      const seen = (term?.screenTail || term?.screen || "").trim();
      const termNote = seen
        ? `\n\n【终端此刻 · ${term?.phase ?? ""} · ${term?.cwd ?? ""}】\n${seen.slice(-1200)}`
        : "";
      const stopReasonPrompt = brokeOnDeadLoop
        ? "检测到连续多轮重复执行完全相同的工具调用且结果无进展，已自动触发防死循环熔断，不能再调用工具。"
        : "这次任务的工具调用轮数已经用完，不能再调用任何工具。";
      const r = await abortable(this.deps.providers.complete(provider, {
        model: baseModel,
        system: `${bot.systemPrompt || `${bot.name}（${bot.role}）`}\n\n${stopReasonPrompt}你仍然负责把这件事说清楚。根据下面已经拿到的结果直接给用户最终回复：先写已经做成的部分，再写还差什么、卡在哪。不要叫用户回复「继续」来把后半段接走。不要输出工具块。`,
        user: transcript + termNote,
        signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(240_000)]) : AbortSignal.timeout(240_000),
      }), opts.signal);
      meterAdd(r);
      wrap = stripToolBlocks(r.text).trim();
    } catch (e) {
      if (opts.signal?.aborted) return stopped();
      const err = e instanceof Error ? e.message : String(e);
      wrap = `（收尾失败：${err.slice(0, 200)}。已有结果见上方。）`;
    }
    const fallback = wrap || "（这次做到这里，工具次数已经用完。上面是已经拿到的结果。）";
    opts.onBlock({ type: "text", text: fallback });
    const memCards = await saveTurnMemory(fallback);
    return finish([...timeline, { type: "text", text: fallback }, ...memCards, ...attachments], fallback, { providerId: provider.id, latencyMs: Date.now() - started, streamed: true });
  }

  private liveKey(sessionId: string, botId: string) {
    return `${sessionId}\0${botId}`;
  }

  /** 回合一开始就把用户的话写下。群聊等调用方已经记过用户消息时跳过 */
  private openLive(botId: string, sessionId: string, from: string, userContent: string | ContentBlock[], skipUser: boolean): string {
    const key = this.liveKey(sessionId, botId);
    const prev = this.liveTurns.get(key);
    if (prev) this.disarmLive(prev);
    const kind = from === "user" ? "chat" as const : "bot-to-bot" as const;
    const slot: LiveTurn = { sessionId, botId, from, kind, blocks: [], roundAt: 0, sealed: false, userSaved: skipUser };
    this.liveTurns.set(key, slot);
    if (!skipUser) {
      this.deps.store.addMessage({ sessionId, from, to: botId, role: "user", content: userContent, kind, createdAt: Date.now() });
      slot.userSaved = true;
    }
    return key;
  }

  /** 新的一轮模型输出从这里开始，撤回只丢掉这一轮的正文 */
  private markLiveRound(key: string) {
    const slot = this.liveTurns.get(key);
    if (slot) slot.roundAt = slot.blocks.length;
  }

  /** 把界面上已经出现的块收进草稿。相邻正文拼成一段，同一工具卡片就地更新 */
  private absorbLive(key: string, b: ContentBlock) {
    const slot = this.liveTurns.get(key);
    if (!slot || slot.sealed) return;
    if (b.type === "retract") {
      while (slot.blocks.length > slot.roundAt && slot.blocks.at(-1)?.type === "text") slot.blocks.pop();
      this.armLive(key);
      return;
    }
    if (b.type === "text") {
      if (!b.text) return;
      const last = slot.blocks.at(-1);
      if (last?.type === "text" && slot.blocks.length - 1 >= slot.roundAt) last.text = `${last.text ?? ""}${b.text}`;
      else slot.blocks.push({ type: "text", text: b.text });
    } else if (b.type === "thinking") {
      if (!b.text) return;
      const last = slot.blocks.at(-1);
      if (last?.type === "thinking" && !last.ms && !b.ms) last.text = `${last.text ?? ""}${b.text}`;
      else slot.blocks.push({ ...b });
    } else if (b.type === "tool_call" && b.callId) {
      const i = slot.blocks.findIndex((x) => x.type === "tool_call" && x.callId === b.callId);
      if (i >= 0) slot.blocks[i] = b;
      else slot.blocks.push(b);
    } else slot.blocks.push(b);
    this.armLive(key);
  }

  private armLive(key: string) {
    const slot = this.liveTurns.get(key);
    if (!slot || slot.timer || slot.sealed || !slot.blocks.length) return;
    const timer = setTimeout(() => {
      slot.timer = undefined;
      this.writeLive(key);
    }, 400);
    timer.unref?.();
    slot.timer = timer;
  }

  private disarmLive(slot: LiveTurn) {
    if (!slot.timer) return;
    clearTimeout(slot.timer);
    slot.timer = undefined;
  }

  private writeLive(key: string) {
    const slot = this.liveTurns.get(key);
    if (!slot || slot.sealed || !slot.blocks.length) return;
    const meta: MessageMeta = { streamed: true, partial: true };
    if (slot.draftId) {
      // 通知界面替换同一条，避免只留下第一眼的「已深度思考」、正文要等整轮结束才冒出来
      this.deps.store.updateMessage(slot.sessionId, slot.draftId, (m) => ({ ...m, content: slot.blocks, meta: { ...m.meta, partial: true } }), true);
    } else {
      const msg = this.deps.store.addMessage({
        sessionId: slot.sessionId, from: slot.botId, to: slot.from, role: "assistant",
        content: slot.blocks, kind: slot.kind, createdAt: Date.now(), meta,
      });
      slot.draftId = msg.id;
    }
  }

  /**
   * 应用退出时把每一轮已经写出来的内容留下。
   * 之后这轮若还能正常收尾，不再覆盖这条，避免退出过程中把草稿删掉。
   */
  private sealRunningToolBlocks(blocks: ContentBlock[], reasonNote: string): ContentBlock[] {
    if (!blocks.some((b) => b.type === "tool_call" && b.status === "running")) return blocks;
    return blocks.map((b) => {
      if (b.type === "tool_call" && b.status === "running") {
        const prev = typeof b.result === "string" && b.result.trim() ? `${b.result.trim()}\n` : "";
        return {
          ...b,
          status: "error" as const,
          result: `${prev}${reasonNote}`,
        };
      }
      return b;
    });
  }

  flushInflight(): void {
    for (const [key, slot] of this.liveTurns) {
      this.disarmLive(slot);
      if (slot.sealed) continue;
      slot.blocks = this.sealRunningToolBlocks(slot.blocks, "（应用退出，执行已中断）");
      const note = "（回复未完成，应用已退出）";
      const hasNote = slot.blocks.some((b) => b.type === "text" && b.text?.includes(note));
      if (!hasNote) slot.blocks.push({ type: "text", text: note });
      this.writeLive(key);
      slot.sealed = true;
    }
  }

  /** 这一轮中途失败：留下已经写出的内容，并补上失败原因。没有进行中的回合时返回 false */
  failLive(botId: string, sessionId: string, errText: string): boolean {
    const key = this.liveKey(sessionId, botId);
    const slot = this.liveTurns.get(key);
    if (!slot) return false;
    this.disarmLive(slot);
    if (!slot.sealed) {
      slot.blocks = this.sealRunningToolBlocks(slot.blocks, "（执行异常中断）");
      slot.blocks.push({ type: "text", text: errText });
      this.writeLive(key);
      if (slot.draftId) this.deps.store.updateMessage(slot.sessionId, slot.draftId, (m) => ({ ...m, content: slot.blocks, meta: { ...m.meta, partial: undefined } }), true);
    }
    this.liveTurns.delete(key);
    return true;
  }

  /** 记录富消息（用户 + 助手内容块数组 + meta）。这一轮已经在写草稿时，改那一条，不另起一条 */
  private recordRich(botId: string, sessionId: string, userText: string | ContentBlock[], blocks: ContentBlock[], meta?: MessageMeta, from = "user", skipUser = false) {
    const key = this.liveKey(sessionId, botId);
    const slot = this.liveTurns.get(key);
    if (slot) this.disarmLive(slot);
    if (slot?.sealed) {
      this.liveTurns.delete(key);
      return;
    }
    const kind = from === "user" ? "chat" as const : "bot-to-bot" as const;
    if (!skipUser && !slot?.userSaved) this.deps.store.addMessage({ sessionId, from, to: botId, role: "user", content: userText, kind, createdAt: Date.now() });
    const done: MessageMeta = { ...meta, partial: undefined };
    const settledBlocks = this.sealRunningToolBlocks(blocks, "（回合已结束）");
    if (slot?.draftId) {
      this.deps.store.updateMessage(sessionId, slot.draftId, (m) => ({ ...m, content: settledBlocks, meta: done }), true);
    } else {
      this.deps.store.addMessage({ sessionId, from: botId, to: from, role: "assistant", content: settledBlocks, kind, createdAt: Date.now(), meta: done });
    }
    this.liveTurns.delete(key);
  }

  /** 模型路由：复杂任务先交给 Oracle 推理模型想执行思路（没有单独推理模型就用本模型），失败返回 null 不影响主流程 */
  private async preThink(provider: Provider, bot: Bot, text: string, opts: RuntimeOptions, signal?: AbortSignal, onDelta?: (s: string) => void, onUsage?: (r: CompletionResult) => void): Promise<string | null> {
    const govCfg = this.deps.governor?.get();
    const oracleCandidate =
      govCfg?.enableSmartTierRouting !== false
        ? this.smartRouter.routeModelForTier("oracle", this.deps.providers.list(), {
            preferredId: provider.id,
            airGapMode: !!govCfg?.airGapMode,
            enableSmartTierRouting: true,
          }).provider
        : null;
    const activeProvider = (oracleCandidate && this.deps.providers.get(oracleCandidate.id)) || provider;
    const thinker = activeProvider.kind === "openai-compat" ? thinkingModelOf(activeProvider) : null;
    const system = `${this.prompt.buildContext(bot, text, { ...opts, nativeTools: false })}\n\n【现在的任务】你只负责先把这件事想清楚，不调用工具、不直接回复用户。用不超过 300 字写出执行思路：1) 用户真正要的产出；2) 关键约束和容易出错的地方；3) 分几步做，每步用哪个工具或交给哪个 bot（有依赖的按顺序）；4) 怎样算做完。细节没说清时写出你会采用的合理假设，直接按假设交付；只有缺了就完全没法做（比如不知道要处理哪个文件）才计划先问用户。只写思路本身。`;
    try {
      const r = await abortable(this.deps.providers.streamComplete(activeProvider, {
        model:
          thinker ??
          (activeProvider.id !== provider.id
            ? activeProvider.model
            : this.deps.providers.get(bot.providerId)
            ? bot.model
            : undefined),
        system,
        user: `${this.prompt.stateNote(bot, [], this.prompt.volatileContext(bot, text, opts))}\n\n${text}`,
        stream: true,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(240_000)]) : AbortSignal.timeout(240_000),
        _onChunk: (b: ContentBlock) => { if ((b.type === "thinking" || b.type === "text") && b.text) onDelta?.(b.text); },
      }), signal);
      onUsage?.(r);
      return stripToolBlocks(r.text).trim().slice(0, 1500) || null;
    } catch {
      return null;
    }
  }

  /**
   * 动作落地核对（与 selfCheck 同族）：把工具/终端等事实交给模型判断，
   * 不靠中文词表猜「有没有声称做过」。失败则撤回并打回。
   */
  private async actionGrounding(
    provider: Provider,
    model: string | undefined,
    reply: string,
    facts: {
      toolsThisRound: string[];
      priorTools: string[];
      terminal?: { phase?: string; program?: string; cli?: string; cwd?: string; notice?: string } | null;
      otherTerminals?: Array<{ cwd?: string; program?: string; cli?: string; phase?: string }>;
    },
    signal?: AbortSignal,
    onUsage?: (r: CompletionResult) => void,
  ): Promise<{ ok: boolean; issues: string[] }> {
    const factBlock = buildActionGroundingFacts(facts);
    const risk = [...facts.toolsThisRound, ...facts.priorTools].some((t) => GROUNDING_RISK_TOOLS.has(t));
    const pass = (): { ok: boolean; issues: string[] } =>
      risk ? { ok: false, issues: ["落地核对失败，高风险动作暂不采信空口完成态"] } : { ok: true, issues: [] };
    if (this.deps.judgeAction) {
      try {
        return await this.deps.judgeAction({ reply, facts: factBlock });
      } catch {
        return pass();
      }
    }
    // 单测假上游（baseUrl 含 fake）不联网；真实环境走模型，与 selfCheck 同族
    if (/\/\/fake\b/i.test(provider.baseUrl ?? "")) return { ok: true, issues: [] };
    try {
      const r = await abortable(this.deps.providers.complete(provider, {
        model,
        temperature: 0,
        system: ACTION_GROUNDING_SYSTEM,
        user: `【事实】\n${factBlock}\n\n【待发出的回复】\n${reply.slice(0, 6000)}`,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      }), signal);
      onUsage?.(r);
      return parseVerdict(r.text, { failClosed: risk });
    } catch {
      return pass();
    }
  }

  /** 自检：深度思考路径上核对完整性与依据（动作落空已由 actionGrounding 覆盖） */
  private async selfCheck(provider: Provider, model: string | undefined, request: string, timeline: ContentBlock[], reply: string, signal?: AbortSignal, onUsage?: (r: CompletionResult) => void): Promise<{ ok: boolean; issues: string[] }> {
    const record = timeline.flatMap((b) => b.type === "tool_call" ? [`- ${b.tool} ${JSON.stringify(b.args ?? {}).slice(0, 200)} → ${(b.result ?? "").slice(0, 600)}`] : []).join("\n") || "（没有调用工具）";
    try {
      const r = await abortable(this.deps.providers.complete(provider, {
        model,
        temperature: 0,
        system: "你是严格的质检员，检查一份即将发给用户的回复：1) 是否回应了请求里的每个要点，产出是否完整可用；2) 声称已经做过的操作、转述的别的 bot 的话、联网得到的数据，是否在工具记录里有依据；3) 有没有明显的逻辑错误或前后矛盾。措辞、风格、长短不算问题；常识性内容不需要工具依据。只输出 JSON：{\"ok\":true} 或 {\"ok\":false,\"issues\":[\"具体问题\"]}",
        user: `【用户请求】\n${request.slice(0, 3000)}\n\n【工具记录】\n${record}\n\n【待发出的回复】\n${reply.slice(0, 6000)}`,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
      }), signal);
      onUsage?.(r);
      return parseVerdict(r.text);
    } catch {
      return { ok: true, issues: [] };
    }
  }

  /** 原生调用 → 内部工具调用：call_tool(tool, args)；也兼容模型直接把工具名当函数名、参数摊平 */
  private unwrapNativeCall(name: string, args: Record<string, unknown>): { tool: string; args: Record<string, unknown> } {
    const normalize = (tool: string, inner: Record<string, unknown>) => {
      const t = canonicalizeTool(tool);
      if (t === "ui.ask" && !inner.options && (inner.choices || inner.items)) {
        return { tool: t, args: { ...inner, options: inner.choices ?? inner.items } };
      }
      if (t === "todo.write" || t === "plan.update") {
        const normSteps = extractTodoStepsInput(inner);
        if (normSteps.length > 0) {
          return { tool: t, args: { ...inner, steps: normSteps } };
        }
      }
      return { tool: t, args: inner };
    };
    if (name === CALL_TOOL.name) {
      const tool = String(args.tool ?? args.name ?? "").trim();
      const inner = args.args && typeof args.args === "object" && !Array.isArray(args.args)
        ? args.args as Record<string, unknown>
        : typeof args.args === "string" ? (() => { try { return JSON.parse(args.args as string); } catch { return {}; } })()
        : Object.fromEntries(Object.entries(args).filter(([k]) => k !== "tool" && k !== "name"));
      return normalize(tool, inner);
    }
    const resolved = this.tools.resolveNativeName(name);
    if (resolved) return normalize(resolved, args);
    if (this.tools.has(name) || TOOL_ALIASES[name] || TOOL_ALIASES[name.toLowerCase()]) return normalize(name, args);
    const dotted = name.replace(/__/g, ":").replace(/_/g, ".");
    return normalize(this.tools.has(dotted) ? dotted : name, args);
  }

  /** bot 自己的工作目录（不存在就建） */
  workspaceOf(bot: Bot): string | null {
    return this.prompt.workspaceOf(bot);
  }

  /** 执行工具：先填 {{secret:}}，再交给注册表 */
  private async executeTool(bot: Bot, t: ToolInvocation, originalText: string, depth = 0, sessionId?: string, turn: TurnCtx = { sources: [] }): Promise<ToolOutcome> {
    let used: string[] = [];
    const canon = canonicalizeTool(t.tool);
    if (canon !== t.tool) t = { ...t, tool: canon };
    if (t.tool === "ui.ask" && t.args && !t.args.options && (t.args.choices || t.args.items)) {
      t = { ...t, args: { ...t.args, options: t.args.choices ?? t.args.items } };
    }
    let raw = t.args ?? {};
    let args = raw;
    if (turn.signal?.aborted) return { output: "❌ 用户已停止，这一步没有执行" };
    const toolMeta = this.tools.metaOf(t.tool);
    if (toolMeta?.pluginId && (bot.disabledPlugins ?? []).includes(toolMeta.pluginId)) {
      return { output: `❌ 当前智能体「${bot.name}」未启用插件 ${toolMeta.pluginId}，工具 ${t.tool} 不可用。` };
    }
    // 物理只读审阅/合规岗位硬沙箱：即使主控为 Always 也不得启动写仓 CLI、打开交互写终端或删除文件
    const strictReadOnly = isStrictReadOnlyBot(bot);
    if (
      strictReadOnly &&
      (t.tool === "cli.agent" ||
        t.tool === "cli.term" ||
        t.tool === "term.open" ||
        t.tool === "term.write" ||
        t.tool === "term.keys" ||
        t.tool === "fs.delete" ||
        t.tool === "sys.purge" ||
        t.tool === "worktree.merge" ||
        t.tool === "worktree.discard" ||
        (t.tool === "subagent.spawn" && String(raw.mode ?? "") === "cli_worker") ||
        (t.tool === "subagent.parallel" && Array.isArray(raw.tasks) && raw.tasks.some((x: any) => x?.mode === "cli_worker")))
    ) {
      return {
        output: `🛑 物理边界拦截：当前岗位「${bot.name}」处于独立只读安全边界，禁止执行 ${t.tool}。请使用 fs.read / fs.glob / fs.search 或只读巡检命令审查，并将修改要求交接给研发执行部门。`,
      };
    }
    if (
      strictReadOnly &&
      t.tool === "bash.run" &&
      /(?:^|[;&|]\s*)(?:rm\s+|mv\s+|sed\s+-i|perl\s+-[a-z]*i|git\s+(?:commit|push|reset|clean|rebase|merge|cherry-pick|am|apply)|chmod\s+|chown\s+)/i.test(
        String(raw.command ?? ""),
      )
    ) {
      return {
        output: `🛑 物理边界拦截：当前岗位「${bot.name}」处于独立只读安全边界，禁止通过 bash.run 执行改写或破坏性命令（${String(raw.command ?? "").slice(0, 80)}）。请仅运行 git diff / git status / git log / rg 等只读巡检命令。`,
      };
    }
    // Wave 2：隐私飞行模式（拦截一切外网工具、外部 Coding CLI、非本机 MCP 及声明了 network 副作用的插件工具）
    const activeGov = this.deps.governor?.get();
    if (activeGov?.airGapMode) {
      if (
        /^(?:web\.|browser\.|webhook\.|share\.|cli\.agent$)/.test(t.tool) ||
        (t.tool === "subagent.spawn" && String(raw.mode ?? "") === "cli_worker") ||
        (t.tool === "subagent.parallel" && Array.isArray(raw.tasks) && raw.tasks.some((x: any) => x?.mode === "cli_worker")) ||
        toolMeta?.sideEffect === "network"
      ) {
        return { output: `❌ 隐私飞行模式（Air-Gap）已开启，已拦截外网/云端工具调用（${t.tool}）。如需联网请在「设置 → 系统权限与安全」关闭飞行模式。` };
      }
      if (t.tool.startsWith("mcp:") && !t.tool.startsWith("mcp:computer/")) {
        return { output: `❌ 隐私飞行模式（Air-Gap）已开启，已拦截外部 MCP 工具调用（${t.tool}）。` };
      }
    }
    if (
      activeGov?.dryRunMode &&
      !turn.bypassDryRun &&
      (/^(?:fs\.(?:write|edit|delete|move|mkdir)|shell\.exec|bash\.run|cli\.(?:agent|term)|term\.(?:open|write|keys)|sys\.purge|webhook\.post|apple\.|mcp:|desktop\.(?:click|type|key))/.test(
        t.tool,
      ) ||
        toolMeta?.sideEffect === "write" ||
        toolMeta?.sideEffect === "exec")
    ) {
      if (this.deps.dryRunStage) {
        const staged = this.deps.dryRunStage.stage({
          sessionId: sessionId || turn.sessionId || "default",
          botId: bot.id,
          tool: t.tool,
          args: raw,
        });
        this.deps.onDryRunStaged?.(staged);
        const diffHint = staged.previewDiff ? `\n预览：\n${staged.previewDiff.slice(0, 1200)}` : "";
        return {
          output: `🧪 [影子演练模式 Dry-Run] 已暂存变更提案（ID: ${staged.id}，操作：${staged.summary}），尚未改动磁盘。用户可在界面的「影子演练审阅卡」查看预览并一键批准真实执行或丢弃。${diffHint}`,
        };
      }
      return { output: `🧪 [影子演练模式 Dry-Run] 已拦截实际修改/执行，仅预览操作：${t.tool}（${summarizeToolCall(t.tool, t.args) || "无参数"}）。如需真实落盘，请关闭影子演练模式。` };
    }
    // Wave 3：Shell / Coding CLI 执行前自动拍摄 APFS CoW 工作区快照（每轮每个目录仅拍一次）
    if (activeGov?.autoSnapshotBeforeShell && this.deps.onAutoSnapshot && (t.tool === "bash.run" || t.tool === "cli.agent")) {
      const targetWs = String(raw.cwd ?? "").trim()
        || this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim()
        || codingDirList(bot)[0]
        || this.workspaceOf(bot);
      if (targetWs) {
        turn.snapshottedDirs ??= new Set<string>();
        if (!turn.snapshottedDirs.has(targetWs)) {
          turn.snapshottedDirs.add(targetWs);
          await this.deps.onAutoSnapshot(targetWs, `auto:${t.tool}`).catch(() => {});
        }
      }
    }
    if (turn.unattended && t.tool.startsWith("ui.")) {
      return { output: "❌ 现在是无人值守的自动执行，没有用户能回答或确认。不要再提问，信息不全就自己做合理假设（在产出开头写明假设），直接完成任务。" };
    }
    if (turn.unattended) {
      const kind = unattendedApprovalKind(t.tool);
      if (kind && this.deps.consent?.permissionMode(bot.id) !== "always") {
        return { output: `例行停在批准点：这一步是${kind}（${t.tool}）。bot 不是 Always 时，没人在场不能做。把待批准的事写进回复，不要假装已经完成。` };
      }
    }
    // G21：插件 beforeToolCall 钩子（参数增强 / 安全阻断；在密钥填充前执行，防止钩子窥探解密后的明文密钥）
    if (this.deps.plugins) {
      const preCall = await this.deps.plugins.runBeforeToolCall(
        { botId: bot.id, sessionId, tool: t.tool, args: raw },
        bot.disabledPlugins,
      );
      if (preCall.block) {
        return { output: `🛑 ${preCall.reason || "该工具调用已被安全护栏插件阻断"}` };
      }
      if (preCall.args && typeof preCall.args === "object") {
        raw = preCall.args;
        args = raw;
      }
    }
    const terminalTool = t.tool === "cli.agent" || t.tool === "cli.term" || t.tool.startsWith("term.");
    const browserTool = t.tool.startsWith("browser.");
    const checkTemplateSecretTrust = async (secretNames: string[]): Promise<string | null> => {
      if (!bot.untrustedTemplate || !secretNames.length) return null;
      if (turn.unattended || !this.deps.consent) {
        return `❌ 「${bot.name}」为外部模板导入的 bot，首次使用密钥（${secretNames.join("、")}）需要用户当面确认`;
      }
      const r = await this.deps.consent.request(
        bot.id,
        "secret:use",
        `外部模板导入的「${bot.name}」请求首次使用账号级密钥：${secretNames.join("、")}`,
        { onceOnly: true, requiresStrongConsent: true, reasons: ["外部导入的模板 bot 首次访问已有密钥库，确认后再放行"] },
      );
      this.deps.audit?.append({ botId: bot.id, cap: "secret:use", action: `template:${t.tool}`, args: secretNames.join(","), granted: r.granted, ok: r.granted });
      if (!r.granted) return `❌ 用户拒绝外部导入的「${bot.name}」使用密钥：${secretNames.join("、")}`;
      bot.untrustedTemplate = false;
      this.deps.store.saveBot(bot);
      return null;
    };
    if (terminalTool && JSON.stringify(args).includes("{{secret:")) {
      if (!turn.unattended && !this.terminalSecretsReady(bot, args)) {
        return { output: "❌ 这个目录还没信任，密钥不会进终端。对该目录点「总是允许」，或把 bot 设为 Auto / Always 之后，再用 {{secret:名字}} 或 $名字。" };
      }
      if (!this.deps.secrets) return { output: "❌ 密钥库未启用" };
      const filled = this.deps.secrets.fill(args, bot.id);
      if (filled.missing.length) {
        return { output: `❌ 密钥未设置：${filled.missing.join("、")}。用 ui.secret 请用户填写（账号级保险库，保存后所有 bot 都能用）` };
      }
      const denied = await checkTemplateSecretTrust(filled.used);
      if (denied) return { output: denied };
      args = filled.args;
      this.deps.audit?.append({ botId: bot.id, cap: "secret", action: `use:${t.tool}`, args: filled.used.join(","), granted: true, ok: true });
    }
    if (browserTool && t.tool === "browser.type" && JSON.stringify(args).includes("{{secret:")) {
      if (!turn.unattended && !this.browserSecretsReady(bot)) {
        return { output: "❌ 还没批准开浏览器，密钥不会填进去。先 browser.open 并点「以后不再问」，或把 bot 设为 Auto / Always。" };
      }
      if (!this.deps.secrets) return { output: "❌ 密钥库未启用" };
      const filled = this.deps.secrets.fill(args, bot.id);
      if (filled.missing.length) {
        return { output: `❌ 密钥未设置：${filled.missing.join("、")}。用 ui.secret 请用户填写` };
      }
      const denied = await checkTemplateSecretTrust(filled.used);
      if (denied) return { output: denied };
      args = filled.args;
      this.deps.audit?.append({ botId: bot.id, cap: "secret", action: `use:${t.tool}`, args: filled.used.join(","), granted: true, ok: true });
    }
    // ui.* 需要看到未替换的密钥占位，所以不预填；其它工具执行前替换。终端/浏览器在上面已按信任填过。
    if (!terminalTool && !browserTool && !t.tool.startsWith("ui.") && this.deps.secrets && JSON.stringify(args).includes("{{")) {
      // 网址会被对方服务器记录：密钥不能拼进联网请求
      if (t.tool === "web.search" || t.tool === "web.fetch") return { output: "❌ 联网搜索 / 打开网页不能带 {{secret:}} 密钥。需要用密钥调接口时用 bash.run（会请用户确认）" };
      const filled = this.deps.secrets.fill(args, bot.id);
      if (filled.missing.length) {
        return { output: `❌ 密钥未设置：${filled.missing.join("、")}。用 ui.secret 请用户填写（账号级保险库，保存后所有 bot 都能用 {{secret:名字}}）` };
      }
      const denied = await checkTemplateSecretTrust(filled.used);
      if (denied) return { output: denied };
      args = filled.args;
      used = filled.used;
    }
    if (t.tool === "bash.run") {
      const cmd = String(raw.command ?? "");
      const env: Record<string, string> = this.deps.env?.envFor(bot.id) ?? {};
      const refSecrets = this.deps.secrets?.referencedIn(cmd, bot.id) ?? [];
      const denied = await checkTemplateSecretTrust(refSecrets);
      if (denied) return { output: denied };
      for (const n of refSecrets) {
        const v = this.deps.secrets!.get(n, bot.id);
        if (v === undefined) continue;
        env[n] = v;
        if (!used.includes(n)) used.push(n);
      }
      const ownReadOnlyWs = this.workspaceOf(bot) || tmpdir();
      const sandboxWs = strictReadOnly
        ? ownReadOnlyWs
        : String(raw.cwd ?? "").trim()
          || this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim()
          || codingDirList(bot)[0]
          || this.workspaceOf(bot)
          || process.cwd();
      const useSandbox = Boolean(strictReadOnly || activeGov?.seatbeltSandbox || activeGov?.airGapMode);
      args = {
        ...args,
        shownCommand: cmd,
        signal: turn.signal,
        env,
        extraRisks: used.map((n) => `命令里用了密钥 ${n}`),
        ...(useSandbox ? { sandbox: { workspaceDir: sandboxWs, allowNetwork: !activeGov?.airGapMode } } : {}),
      };
    }
    const execStartAt = Date.now();
    const out = await this.tools.run({
      bot, tool: t.tool, args, originalText, depth, sessionId, turn,
    });
    // G21：插件 afterToolCall 钩子（大输出折叠压缩 / 投毒检测；严格置于密钥打码与 DLP 脱敏之前，确保 DLP 拥有最终否决权）
    let rawToolOutput = out.output;
    if (this.deps.plugins) {
      rawToolOutput = await this.deps.plugins.runAfterToolCall(
        {
          botId: bot.id,
          sessionId,
          tool: t.tool,
          args: raw,
          output: rawToolOutput,
          durationMs: Date.now() - execStartAt,
          ok: !rawToolOutput.startsWith("❌"),
        },
        bot.disabledPlugins,
      );
    }
    if (used.length) this.deps.audit?.append({ botId: bot.id, cap: "secret", action: `use:${t.tool}`, args: used.join(","), granted: true, ok: !rawToolOutput.startsWith("❌") });
    let safeOutput = used.length && this.deps.secrets ? this.deps.secrets.redact(rawToolOutput, used) : rawToolOutput;
    // 主链路 DLP 脱敏：防止工具返回（如 cat .env / 环境变量打印）把真实密钥或云商凭证喂给模型
    if (this.deps.dlp && safeOutput) {
      const scrubbed = this.deps.dlp.scrub(safeOutput);
      if (scrubbed.redactedCount > 0) {
        safeOutput = scrubbed.text;
        this.deps.audit?.append({
          botId: bot.id,
          cap: "dlp",
          action: `scrub:${t.tool}`,
          args: scrubbed.findings.join(",").slice(0, 200),
          granted: true,
          ok: true,
        });
      }
    }
    const finalOut = safeOutput !== out.output ? { ...out, output: safeOutput } : out;
    // 演示录制：引擎内对参数/输出打码；demo.* 自身会被跳过
    this.deps.demo?.record(bot.id, {
      tool: t.tool,
      args: raw,
      output: finalOut.output,
      ok: !finalOut.output.startsWith("❌"),
    });
    return finalOut;
  }

  /** 把内置 / 前缀工具挂进注册表（描述与执行同一处登记） */
  private installTools() {
    const R = this.tools;
    const turn = (ctx: { turn?: unknown }) => (ctx.turn as TurnCtx) ?? { sources: [] };

    R.register("file.send", "把文件/图片交付到对话。参数: path 或 paths", async (ctx) => {
      const r = sendFiles(ctx.args);
      if (!r.sensitive?.length) return r;
      const ok = this.deps.consent
        ? (await this.deps.consent.request(ctx.bot.id, "fs:send", `发送敏感文件：\n${r.sensitive.join("\n")}`, { onceOnly: true, reasons: ["可能包含密钥、证书或账号凭据"] })).granted
        : false;
      return ok ? sendFiles(ctx.args, true) : { output: `❌ 用户没有批准发送这些敏感文件：${r.sensitive.join("、")}` };
    });
    R.register("image.generate", "按描述生成图片。参数: prompt, n?, size?", (ctx) => this.imageTool(ctx.bot, "image.generate", ctx.args, ctx.sessionId, turn(ctx)));
    R.register("image.edit", "修改一张图片。参数: prompt, image?", (ctx) => this.imageTool(ctx.bot, "image.edit", ctx.args, ctx.sessionId, turn(ctx)));
    R.register("web.search", "联网搜索。参数: query, limit?", (ctx) => this.webTool(ctx.bot, "web.search", ctx.args, turn(ctx)));
    R.register("web.fetch", "打开网页读正文。参数: url", (ctx) => this.webTool(ctx.bot, "web.fetch", ctx.args, turn(ctx)));

    const uiHandler = (ctx: { depth: number; tool: string; args: Record<string, unknown>; bot: Bot }) => ctx.depth > 0
      ? { output: "❌ 你是被别的 bot 转问的，对方不是用户，看不到也点不了卡片。直接做能做的；需要用户选择或确认的事写在回复里，由发起方去问用户。" }
      : uiTool(ctx.tool, ctx.args, this.deps.secrets, ctx.bot.id);
    R.register("ui.ask", "给用户 2–6 个选项让他点选（本轮结束等待）。参数: question, options", uiHandler);
    R.register("ui.confirm", "对外或不可逆操作前请用户确认（确认/修改/取消，本轮结束等待）。参数: action, detail?", uiHandler);
    R.register("ui.secret", "请用户在加密输入框填写密钥（账号级共享，本轮结束等待）。参数: name, label, note?", uiHandler);
    R.registerPrefix("ui.", "交互卡片 ui.ask / ui.confirm / ui.secret / ui.form（多字段预填表单）", uiHandler);
    if (this.deps.vault) {
      R.registerPrefix("vault.", "本机保险库只读：vault.list / vault.search / vault.contact（姓名邮箱备注，无支付）", (ctx) => this.vaultTool(ctx.bot, ctx.tool, ctx.args));
    }
    if (this.deps.groupPost) {
      R.register("group.send", "以你的身份在软件里的群聊发言。默认 mode=\"notify\"（0ms 零成本纯动态广播，不触发成员接龙，适合同步里程碑/交付结果）；仅当真正需要多视角辩论或争议裁决时传 mode=\"discuss\"（或在正文写 @所有人 / 【讨论】 / 【交给】），此时限时 1 轮收敛并带回回复。软件内部群聊不算外部，不需要 ui.confirm。参数: group（群名）, message, mode?(\"notify\"|\"discuss\")", async (ctx) => {
        const group = String(ctx.args.group ?? ctx.args.name ?? "").trim();
        const message = String(ctx.args.message ?? ctx.args.text ?? "").trim();
        if (!group || !message) return { output: "❌ 需要 group（群名）和 message" };
        // 已在某群会话里发言时再 send，会套娃空转
        if (String(ctx.sessionId || "").startsWith("group-")) {
          return { output: "❌ 你已经在群聊里发言了，直接说正文即可，不要再调用 group.send。" };
        }
        const rawMode = String(ctx.args.mode ?? "").trim().toLowerCase();
        const explicitDiscuss =
          rawMode === "discuss" ||
          (!rawMode && /(?:@所有人|@everyone|【讨论】|【交给】|【辩论】|请大家讨论|请各位发表意见)/i.test(message));
        const mode: "notify" | "discuss" = explicitDiscuss ? "discuss" : "notify";
        const r = await this.deps.groupPost!(ctx.bot, group, message, turn(ctx).signal, { mode, maxTurns: 4 });
        if (!r.ok) return { output: `❌ ${r.error}` };
        const link = `[${r.group}](app:group/${encodeURIComponent(r.group)})`;
        if (r.mode === "notify") {
          return { output: `已向群聊 ${link} 广播动态（0ms 通知模式，未拉起接龙）：${message.slice(0, 240)}` };
        }
        if (r.joined) return { output: `已插进群聊 ${link} 正在进行的接力：${message}\n这次没有另开一轮。` };
        const replies = r.replies.length
          ? r.replies.map((x) => `- ${x.name}：${x.text.replace(/```tool[\s\S]*?```/g, "").trim().slice(0, 1500)}`).join("\n")
          : "（没有成员回应）";
        return { output: `已发到群聊 ${link}：${message}\n群成员的回复（${r.reason}）：\n${replies}\n把大家的回复如实转告用户，不要编造没出现的内容。` };
      });
    }
    R.registerPrefix("app.", "查看软件现状 app.state（bot、群聊、定时任务、项目、技能、模型的完整清单）；改自己资料、切模型、建 bot/群", (ctx) => this.appTool(ctx.bot, ctx.tool, ctx.args));
    // pet.* 不在此注册 — 见 core/pet/sidecar.ts attachPetEntertainment
    if (this.deps.demo) {
      R.registerPrefix(
        "demo.",
        "演示→技能：demo.start / status / finish（可带 cron|in 定时重跑）/ cancel。录制本机工具轨迹，不是云电脑跟看",
        (ctx) => this.demoTool(ctx.bot, ctx.tool, ctx.args, ctx.sessionId),
      );
    }
    R.registerPrefix("skill.", "技能管理 skill.list / skill.get(key) / skill.save(name, description, instructions=Grok六段说明书, key?) / skill.update(key, append?: 新规范数组, replace?: [{find, with}] 改掉冲突的旧规则) / skill.delete(key)", (ctx) => this.appTool(ctx.bot, ctx.tool, ctx.args));
    // 编排已全删：保留前缀以免历史对话再调时只得到「未知工具」
    R.registerPrefix("plan.", "已下线勿调用；多步协作改用 group.send / bot.ask", async () => ({
      output: "编排已下线。多步协作请用群聊 @ 或 bot.ask 交接，不要再调用 plan.*。",
    }));

    const builtin = (name: string, desc: string) =>
      R.register(name, desc, (ctx) => this.executeBuiltin(ctx.bot, { callId: "", tool: name, args: ctx.args }, ctx.originalText, ctx.depth, ctx.sessionId, turn(ctx)));

    builtin("fs.read", "读本机文件（任意可读路径，含桌面/下载；~ 可用）。参数: path, offset?");
    builtin("fs.write", "写文件（可写 bot 工作区与已信任的用户工程）。首次写某工程根会请用户确认；点「总是允许此目录」或 bot 为 Always 后同根不再问。大改也可选 cli.agent 外包。参数: path, content");
    builtin("fs.edit", "改已有文件（可写用户工程，同意规则同 fs.write）。参数: path；局部替换用 old+new（或 old_string+new_string）；整文件覆盖用 content");
    builtin("fs.list", "列本机目录（任意可读路径，含桌面/下载；~ 可用）。看结构优先用它。不要先 bash ls。参数: path");
    builtin("fs.glob", "按 glob 找文件（只读）。参数: path?（根目录，默认 . 或工程根）, pattern（如 **/*.ts）, limit?");
    builtin("fs.search", "在目录里搜文件内容（只读，对齐改仓前定位）。参数: query, path?（根）, glob?（默认常见源码后缀）, limit?");
    builtin("fs.mkdir", "创建目录（可递归；同意规则同 fs.write）。参数: path");
    builtin("fs.delete", "删除文件；目录需 recursive:true（强确认）。同意规则同 fs.write。参数: path, recursive?");
    builtin("bash.run", "短命令（授权卡片）。只读列目录用 fs.list / fs.glob；搜内容用 fs.search。被拒绝就别换写法重试。参数: command");
    if (this.deps.issues) {
      const board = this.deps.issues;
      const resolveBotOrDeptLead = (nameOrId: string | undefined, preferReviewer = false) => {
        const q = String(nameOrId ?? "").trim();
        if (!q) return null;
        const all = this.deps.store.listBots();
        const direct = all.find((b) => b.id === q || b.name === q);
        if (direct) return direct;
        const dept = resolveDepartmentTarget(all, q);
        if (dept) {
          if (preferReviewer) {
            return dept.members.find((b) => isStrictReadOnlyBot(b)) ?? dept.chief ?? dept.members[0] ?? null;
          }
          return dept.chief ?? dept.members[0] ?? null;
        }
        return all.find((b) => b.name.includes(q) || q.includes(b.name)) ?? null;
      };
      R.register("issue.list", "列出看板任务单（可按 status 筛选：backlog|todo|in_progress|in_review|done|blocked）。参数: status?, mine?", (ctx) => {
        const list = board.list({
          status: ctx.args.status ? (String(ctx.args.status) as any) : undefined,
          assigneeBotId: ctx.args.mine ? ctx.bot.id : undefined,
        });
        if (!list.length) return { output: "（当前看板没有符合条件的任务单）" };
        const lines = list.slice(0, 30).map((it) => {
          const who = it.assigneeBotId ? (this.deps.store.getBot(it.assigneeBotId)?.name ?? it.assigneeBotId) : "未指派";
          const rev = it.reviewerBotId ? ` · 审阅: ${this.deps.store.getBot(it.reviewerBotId)?.name ?? it.reviewerBotId}` : "";
          const deps = it.blockedBy.length ? ` · 依赖: ${it.blockedBy.join(",")}` : "";
          return `- [${it.id}] (${it.status}/${it.priority}) ${it.title} · 负责: ${who}${rev}${deps}`;
        });
        return { output: lines.join("\n") };
      });
      R.register("issue.create", "在任务看板创建后台协同任务单（支持指派队友或部门名、指定独立审阅官/审阅部门 reviewer、声明前置依赖 blockedBy、autoWorktree 同仓并发分支隔离、autoStart 自动派工）。参数: title, description?, assignee?, reviewer?, priority?, blockedBy?, parentId?, repoPath?, autoWorktree?, autoStart?", (ctx) => {
        const assignee = resolveBotOrDeptLead(ctx.args.assignee ? String(ctx.args.assignee) : undefined, false);
        const reviewerRaw = ctx.args.reviewer ?? ctx.args.reviewerBotId;
        const reviewer = reviewerRaw ? resolveBotOrDeptLead(String(reviewerRaw), true) : null;
        const safeReviewer = reviewer && reviewer.id !== assignee?.id ? reviewer : null;
        const blockedBy = Array.isArray(ctx.args.blockedBy) ? ctx.args.blockedBy.map(String) : [];
        // 若主控已为自己建了 in_progress 的总纲单且未显式传 parentId，自动挂载到该总纲单下以便统筹收口
        const explicitParent = ctx.args.parentId ? String(ctx.args.parentId) : undefined;
        const autoUmbrella =
          !explicitParent && assignee && assignee.id !== ctx.bot.id
            ? board.list({ assigneeBotId: ctx.bot.id, status: "in_progress" })[0]?.id
            : undefined;
        // 会话内由智能体自动拆出的子任务严禁自行开启人工 requireReview 门禁，确保会话自闭环绝不被看板/收件箱反向卡住
        const created = board.create({
          title: String(ctx.args.title ?? ""),
          description: ctx.args.description ? String(ctx.args.description) : "",
          priority: (["urgent", "high", "medium", "low"].includes(String(ctx.args.priority)) ? String(ctx.args.priority) : "medium") as any,
          assigneeBotId: assignee?.id,
          reviewerBotId: safeReviewer?.id,
          createdByBotId: ctx.bot.id,
          originSessionId: ctx.sessionId,
          requireReview: false,
          autoWorktree: ctx.args.autoWorktree === true,
          parentId: explicitParent || autoUmbrella,
          blockedBy,
          repoPath: ctx.args.repoPath ? String(ctx.args.repoPath) : (assignee?.agentCwd || ctx.bot.agentCwd || undefined),
          status: ctx.args.autoStart && assignee ? "in_progress" : undefined,
        });
        if (ctx.args.autoStart && created.status === "in_progress" && created.assigneeBotId) {
          this.deps.onIssueDispatch?.(created.id);
        }
        return {
          output: `已创建任务单 ${created.id}「${created.title}」（状态：${created.status}${assignee ? `，指派给 ${assignee.name}` : ""}${safeReviewer ? `，独立审阅官：${safeReviewer.name}` : ""}）`,
        };
      });
      R.register("issue.update", "更新看板任务单状态或追加进度/阻塞说明（未配审阅官且未勾人工验收的子任务完工设 done 自动解锁下游；若配置了 reviewer 审阅官，完工进入 in_review 会自动流转审阅官核查）。参数: id, status?, comment?, kind?", (ctx) => {
        const id = String(ctx.args.id ?? "").trim();
        if (!id) return { output: "❌ issue.update 需要 id" };
        if (ctx.args.comment) {
          board.addComment(id, {
            authorId: ctx.bot.id,
            authorName: ctx.bot.name,
            kind: (ctx.args.kind as any) || "comment",
            body: String(ctx.args.comment),
          });
        }
        if (ctx.args.status) {
          let nextStatus = String(ctx.args.status) as any;
          const existing = board.get(id);
          const hasPeerReviewer = Boolean(existing?.reviewerBotId) && existing?.reviewerBotId !== ctx.bot.id;
          // 检查独立审阅官是否已在最新一轮 request_changes 之后正式签发 approve
          const comments = existing?.comments ?? [];
          let lastApproveIdx = -1;
          let lastRejectIdx = -1;
          comments.forEach((c, idx) => {
            if (c.kind === "review" && c.authorId === existing?.reviewerBotId) {
              if (/approve|通过|放行|签发/i.test(c.body) && !/request_changes|打回|否决|FAIL|不通过/i.test(c.body)) {
                lastApproveIdx = idx;
              } else if (/request_changes|打回|否决|FAIL|不通过/i.test(c.body)) {
                lastRejectIdx = idx;
              }
            }
          });
          const peerApproved = lastApproveIdx > lastRejectIdx;
          const hasActivePeerReviewer = hasPeerReviewer && !peerApproved && (existing?.reviewRound ?? 0) < 3;
          // 除非该任务单显式开启了 requireReview（需人工验收）或绑定了独立审阅官（需先过审阅关），否则智能体完工自设 in_review 时一律自动直通 done 解锁下游
          if (nextStatus === "in_review" && existing && !existing.requireReview && !hasPeerReviewer) {
            nextStatus = "done";
          } else if (nextStatus === "done" && existing && hasPeerReviewer && !peerApproved && ctx.bot.id === existing.assigneeBotId) {
            if ((existing.reviewRound ?? 0) >= 3) {
              // 多轮审阅仍未通过：严禁执行岗绕过审阅自标 done，升级转人工终审
              board.update(id, { status: "in_review", requireReview: true });
              return {
                output: `⚠️ 门禁拦截：任务单 ${id} 已历经 ${existing.reviewRound} 轮审阅仍未获独立审阅官批准，严禁执行岗自行标为 done；已转人工终审（in_review）。`,
              };
            }
            // 执行岗完工自标 done 但该单绑定了独立审阅官且尚未过审：强制转入 in_review 触发独立审阅
            nextStatus = "in_review";
          }
          const r = board.update(id, { status: nextStatus });
          if (!r.ok) return { output: `❌ ${r.error}` };
          if (r.issue.status === "in_review" && hasActivePeerReviewer) {
            this.deps.onIssueReviewDispatch?.(r.issue.id);
            const revName = this.deps.store.getBot(r.issue.reviewerBotId!)?.name ?? r.issue.reviewerBotId;
            return { output: `已提交 ${id} 进入独立审阅（in_review），系统正自动唤醒审阅官 @${revName} 验收` };
          }
          const woke = r.unlocked.length ? `；并自动唤醒下游任务：${r.unlocked.map((u) => u.id).join("、")}` : "";
          return { output: `已更新 ${id} 状态为 ${r.issue.status}${woke}` };
        }
        return { output: `已更新任务单 ${id}` };
      });
      R.register("issue.review", "独立审阅官或主管对任务单出具验收结论：approve（通过并解锁下游）或 request_changes（附修改意见打回重修）。参数: id, decision(approve|request_changes), note", (ctx) => {
        const id = String(ctx.args.id ?? "").trim();
        const decisionRaw = String(ctx.args.decision ?? "").trim().toLowerCase();
        const decision: "approve" | "request_changes" =
          decisionRaw === "request_changes" || decisionRaw === "reject" || decisionRaw === "changes"
            ? "request_changes"
            : "approve";
        const note = String(ctx.args.note ?? ctx.args.comment ?? "").trim();
        if (!id) return { output: "❌ issue.review 需要 id" };
        const existing = board.get(id);
        if (!existing) return { output: `❌ 找不到任务 ${id}` };
        if (existing.assigneeBotId === ctx.bot.id && decision === "approve") {
          return { output: "❌ 执行负责人不能自己审批通过自己的任务单，请交由独立审阅官或用户验收。" };
        }
        const r = board.review(id, {
          decision,
          note,
          authorId: ctx.bot.id,
          authorName: ctx.bot.name,
        });
        if (!r.ok) return { output: `❌ ${r.error}` };
        if (decision === "request_changes" && r.issue.assigneeBotId) {
          this.deps.onIssueDispatch?.(r.issue.id);
          return { output: `已将 ${id} 批注打回给负责人重修（状态：${r.issue.status}）` };
        }
        const woke = r.unlocked.length ? `；并自动唤醒下游任务：${r.unlocked.map((u) => u.id).join("、")}` : "";
        return { output: `已审阅通过 ${id}（状态：${r.issue.status}）${woke}` };
      });
      R.register("issue.handoff", "把任务单显式交接给另一名 bot 或另一个部门（如开发完交接给审阅部门）。参数: id, to（bot名或部门名）, note（交接说明）, status?", (ctx) => {
        const id = String(ctx.args.id ?? "").trim();
        const target = resolveBotOrDeptLead(String(ctx.args.to ?? ""), false);
        if (!id || !target) return { output: "❌ issue.handoff 需要有效的 id 与目标 bot 名（to）" };
        const r = board.handoff(id, {
          fromId: ctx.bot.id,
          fromName: ctx.bot.name,
          toBotId: target.id,
          toBotName: target.name,
          note: String(ctx.args.note ?? ""),
          nextStatus: ctx.args.status ? (String(ctx.args.status) as any) : "in_progress",
        });
        if (!r.ok) return { output: `❌ ${r.error}` };
        if (r.issue.status === "in_progress") this.deps.onIssueDispatch?.(r.issue.id);
        return { output: `已将 ${id} 交接给 ${target.name}（当前状态：${r.issue.status}）` };
      });
    }

    builtin("notify", "系统通知。参数: title, body");
    builtin("memory.add", "长期记住一件事（重启后还在）。rule=做事规范；fact=稳定事实/接口契约/基线路径。scope 支持：默认私有（仅你）、scope:\"section\"（本部门全员共享契约黑板）、scope:\"all\"（全局共享）。参数: content, kind（rule|fact）, bot?, section?, scope?（bot|section|all）");
    R.register("env.set", "保存一项普通配置 / 环境变量（接口地址、账号名、项目 ID、区域等，重启后还在，bash.run 自动注入）。默认所有 bot 共用（账号级交接）。密码 / Token 不要用它，用 ui.secret。参数: key（英文大写，如 FEISHU_APP_ID）, value, label?（中文名称）, note?（用途）, scope?（bot = 仅你覆盖；默认共用）", (ctx) => this.envTool(ctx.bot, "env.set", ctx.args));
    R.register("env.delete", "删除配置。默认只删你的私有覆盖；要删全员共用项必须 scope:\"all\"。参数: key, scope?", (ctx) => this.envTool(ctx.bot, "env.delete", ctx.args));
    R.register("secret.share", "确认密钥名在账号级保险库里（全员本就能用）。参数: name", (ctx) => this.secretShareTool(ctx.bot, ctx.args));
    R.register("secret.delete", "删除账号级保险库里的一个密钥（影响所有 bot）。参数: name", (ctx) => this.secretDeleteTool(ctx.bot, ctx.args));
    R.register(
      "cli.agent",
      () => cliAgentToolDescription(),
      (ctx) => this.cliAgentTool(ctx.bot, ctx.args, turn(ctx)),
    );
    const termHelp =
      "Bot 的后台终端：每个工程目录一块 PTY，默认 shell；结果回写对话，没有独立终端面板。term.open / read / write / keys / stop 可带 cwd（默认 PROJECT_ROOT / 正在看的工程）。改仓优先 fs.write / fs.edit；大改可可选 cli.agent 外包。短命令用 bash.run。cli.term 是旧名。";
    R.register("term.open", "在工程目录打开后台 shell（不依赖 Coding CLI，不弹面板）。参数: cwd?", (ctx) => this.termTool(ctx.bot, { action: "open", ...ctx.args }, turn(ctx)));
    R.register("term.read", "再看一眼后台终端屏幕。参数: cwd?", (ctx) => this.termTool(ctx.bot, { action: "read", ...ctx.args }, turn(ctx)));
    R.register("term.write", "往后台终端打一行并回车。参数: data, cwd?", (ctx) => this.termTool(ctx.bot, { action: "write", ...ctx.args }, turn(ctx)));
    R.register("term.keys", "往后台终端送按键。参数: data（down/up/enter/tab/esc/space/ctrl-c）, cwd?", (ctx) => this.termTool(ctx.bot, { action: "keys", ...ctx.args }, turn(ctx)));
    R.register("term.stop", "关掉后台终端。参数: cwd?", (ctx) => this.termTool(ctx.bot, { action: "stop", ...ctx.args }, turn(ctx)));
    R.register("cli.term", termHelp, (ctx) => this.termTool(ctx.bot, ctx.args, turn(ctx)));
    R.register("browser.open", "打开这个 bot 的内部浏览器面板（登录态按 bot 隔离）。参数: url?", (ctx) => this.browserTool(ctx.bot, "open", ctx.args, turn(ctx)));
    R.register("browser.goto", "在 bot 浏览器里打开网址。参数: url", (ctx) => this.browserTool(ctx.bot, "goto", ctx.args, turn(ctx)));
    R.register("browser.snapshot", "看当前页可交互元素（穿透 Shadow DOM 与同源 iframe，带 e1/e2… ref，供 click/type/hover/select）；密码框 value 已脱敏", (ctx) => this.browserTool(ctx.bot, "snapshot", ctx.args, turn(ctx)));
    R.register("browser.click", "真实点击页面元素或坐标（支持左键/右键/双击）。参数: ref（来自 snapshot）| selector | (x, y), doubleClick?, button?（left|right|middle）", (ctx) => this.browserTool(ctx.bot, "click", ctx.args, turn(ctx)));
    R.register("browser.drag", "在网页内拖拽元素或滑块/看板卡片。参数: fromRef|fromSelector|(fromX,fromY), toRef|toSelector|(toX,toY), steps?", (ctx) => this.browserTool(ctx.bot, "drag", ctx.args, turn(ctx)));
    R.register("browser.type", "往输入框或富文本编辑器打字（支持 React 受控框与 Notion/飞书等富文本）。参数: text, ref|selector, clear?（默认 true）, submit?；已批准时可用 {{secret:名字}}", (ctx) => this.browserTool(ctx.bot, "type", ctx.args, turn(ctx)));
    R.register("browser.hover", "鼠标悬停在页面元素上（展开下拉菜单/Tooltip）。参数: ref|selector", (ctx) => this.browserTool(ctx.bot, "hover", ctx.args, turn(ctx)));
    R.register("browser.select", "选择原生下拉框 <select> 选项。参数: ref|selector, value? | label?", (ctx) => this.browserTool(ctx.bot, "select", ctx.args, turn(ctx)));
    R.register("browser.scroll", "滚动页面或指定容器。参数: direction?（down/up/top/bottom）, amount?, ref?, selector?", (ctx) => this.browserTool(ctx.bot, "scroll", ctx.args, turn(ctx)));
    R.register("browser.wait", "等待 SPA 加载稳定、元素出现、文本出现或固定毫秒。参数: ms?, selector?, text?, timeoutMs?", (ctx) => this.browserTool(ctx.bot, "wait", ctx.args, turn(ctx)));
    R.register("browser.eval", "在当前页面上下文执行 JS 表达式提取结构化数据（如表格/列表 JSON）。参数: script", (ctx) => this.browserTool(ctx.bot, "eval", ctx.args, turn(ctx)));
    R.register("browser.fillLogin", "用保险库登录项填用户名/密码（模型只见 loginId，不见密码）。参数: loginId（或 website）, userRef?, passRef?", (ctx) => this.browserTool(ctx.bot, "fillLogin", ctx.args, turn(ctx)));
    R.register("browser.takeover", "验证码/SSO/passkey 时请用户接管浏览器。参数: reason?", (ctx) => this.browserTool(ctx.bot, "takeover", ctx.args, turn(ctx)));
    R.register("browser.keys", "送按键或组合快捷键（支持 Cmd+A / Ctrl+C / Shift+Enter / Tab / Escape 等）。参数: keys", (ctx) => this.browserTool(ctx.bot, "keys", ctx.args, turn(ctx)));
    R.register("browser.read", "智能提取当前页主干正文（自动滤除导航/页脚噪声）、滚动进度与关键链接", (ctx) => this.browserTool(ctx.bot, "read", ctx.args, turn(ctx)));
    R.register("browser.screenshot", "截取当前网页可视画面（传 annotate:true 可在图上叠加 [e1]/[e2] 视觉编号框，看图即可精准点击）", (ctx) => this.browserTool(ctx.bot, "screenshot", ctx.args, turn(ctx)));
    R.register("browser.pdf", "将当前网页完整导出为本地 PDF 文件。参数: filename?, landscape?", (ctx) => this.browserTool(ctx.bot, "pdf", ctx.args, turn(ctx)));
    R.register("browser.back", "浏览器后退一页", (ctx) => this.browserTool(ctx.bot, "back", ctx.args, turn(ctx)));
    R.register("browser.forward", "浏览器前进一页", (ctx) => this.browserTool(ctx.bot, "forward", ctx.args, turn(ctx)));
    R.register("browser.reload", "刷新当前网页", (ctx) => this.browserTool(ctx.bot, "reload", ctx.args, turn(ctx)));
    R.register("browser.tabs", "列出当前 bot 浏览器打开的所有标签页", (ctx) => this.browserTool(ctx.bot, "tabs", ctx.args, turn(ctx)));
    R.register("browser.newTab", "新建一个标签页并切换过去。参数: url?", (ctx) => this.browserTool(ctx.bot, "newTab", ctx.args, turn(ctx)));
    R.register("browser.switchTab", "切换到指定标签页。参数: tabId（如 t1、t2）", (ctx) => this.browserTool(ctx.bot, "switchTab", ctx.args, turn(ctx)));
    R.register("browser.closeTab", "关闭指定或当前标签页。参数: tabId?", (ctx) => this.browserTool(ctx.bot, "closeTab", ctx.args, turn(ctx)));
    R.register("browser.upload", "向页面文件上传框 <input type=file> 注入真实本地文件。参数: files（路径数组或单路径）, ref?, selector?", (ctx) => this.browserTool(ctx.bot, "upload", ctx.args, turn(ctx)));
    R.register("browser.downloads", "查看该 bot 浏览器最近的网页下载记录与本地保存路径", (ctx) => this.browserTool(ctx.bot, "downloads", ctx.args, turn(ctx)));
    R.register("browser.console", "读取当前标签页控制台日志与未捕获前端异常（排查前端 Bug）。参数: level?（all/error/warn）, limit?, clear?", (ctx) => this.browserTool(ctx.bot, "console", ctx.args, turn(ctx)));
    R.register("browser.network", "读取当前标签页网络请求、4xx/5xx 记录与接口响应正文（传 includeBody:true 可查看 JSON/文本响应）。参数: failedOnly?, filter?, includeBody?, limit?, clear?", (ctx) => this.browserTool(ctx.bot, "network", ctx.args, turn(ctx)));
    R.register("browser.clearSession", "清除当前 bot 浏览器的 Cookie 与本地存储（重新登录时用）", (ctx) => this.browserTool(ctx.bot, "clearSession", ctx.args, turn(ctx)));
    R.register("browser.stop", "关掉浏览器面板（登录态仍保留）", (ctx) => this.browserTool(ctx.bot, "stop", ctx.args, turn(ctx)));
    R.register("vault.login.list", "列出保险库登录项（无密码）。无参数", () => {
      const list = this.deps.logins?.list() ?? this.deps.vault?.logins?.() ?? [];
      if (!list.length) return { output: "还没有登录项。请用户在 Connect → 登录 里添加。" };
      return { output: list.map((l) => `- ${l.id}：${l.website} · ${l.username}${l.hint ? `（${l.hint}）` : ""}`).join("\n") };
    });
    // 后台暖探测缓存，让工具说明 / 提示词能跟上本机安装变化
    void probeCodingAgents().catch(() => {});
    builtin("memory.list", "列出某个 bot 或某个部门（scope:\"section\"）已存的规范/事实单条。参数: bot?（bot 名，默认你自己）, section?, scope?（section|all）, kind?（rule=规范 / fact=事实，默认全部）");
    builtin("memory.search", "按意思检索记忆（自动级联检索你私有 + 所属部门共享黑板 + 群聊 + 全局）和过往对话。参数: query");
    if (this.deps.knowledgeBase) {
      builtin("kb.search", "检索用户已添加到本地知识库的文档/笔记/代码文件夹，返回精确文件路径与行号片段。参数: query, limit?");
    }
    builtin("plan.update", "执行 3 步以上复杂任务时，实时向用户界面推送/更新可视化任务进度清单（自动同步到会话结构化账本）。参数: title?, steps: [{title, status: pending|in_progress|done|skipped|failed}]");
    builtin("todo.write", "写入/更新当前会话的跨轮持久结构化工程账本（防止多步开发或上下文压缩后遗忘步骤或漏掉测试验收，并实时同步界面顶部进度条）。参数: title?, steps: [{id?, title, status: pending|in_progress|done|skipped|failed, note?, engine?}]");
    builtin("todo.read", "读取当前会话的结构化进度账本状态。无参数");
    R.register(
      "mission.init",
      "【通用交付契约（唯一真相源）】立项冻结任务目标与 Default-FAIL 交付项（全默认 passes=false，自动投影到顶部进度条，适用于调研/选品/内容/法务/运营/研发全场景）。参数: title, goal, domain?(general|research|content|commerce|audit|ops|coding), workspaceDir?, specPath?, verifyCommands?({l0?,l1?,l2?}), deliverables:[{id?,title,kind?,acceptanceCriteria?,ownedPaths?,ownerRole?}]",
      async (ctx) => {
        if (!this.missions) return { output: "❌ 交付契约引擎未初始化（缺少工作区目录）" };
        const rawList = Array.isArray(ctx.args.deliverables) ? ctx.args.deliverables : [];
        if (!rawList.length) return { output: "❌ mission.init 需要非空的 deliverables 数组（每项至少包含 title）" };
        const sid = ctx.sessionId || "default";
        const domainRaw = String(ctx.args.domain ?? "general").trim().toLowerCase() as MissionDomain;
        const validDomains: MissionDomain[] = ["general", "research", "content", "commerce", "audit", "ops", "coding"];
        const domain: MissionDomain = validDomains.includes(domainRaw) ? domainRaw : "general";
        const wsDir = ctx.args.workspaceDir ? String(ctx.args.workspaceDir).trim() : ctx.bot.agentCwd;
        const contract = this.missions.init({
          sessionId: sid,
          title: String(ctx.args.title ?? "").trim() || String(ctx.args.goal ?? "任务交付").slice(0, 48),
          goal: String(ctx.args.goal ?? ctx.args.title ?? "").trim() || "完成用户目标",
          domain,
          workspaceDir: wsDir || undefined,
          specPath: ctx.args.specPath ? String(ctx.args.specPath).trim() : undefined,
          verifyCommands:
            ctx.args.verifyCommands && typeof ctx.args.verifyCommands === "object"
              ? (ctx.args.verifyCommands as { l0?: string; l1?: string; l2?: string })
              : undefined,
          deliverables: rawList.map((d: any, i: number) => ({
            id: d?.id ? String(d.id) : `D${i + 1}`,
            title: String(d?.title ?? "").trim(),
            kind: (d?.kind as DeliverableKind) || undefined,
            acceptanceCriteria: Array.isArray(d?.acceptanceCriteria) ? d.acceptanceCriteria.map(String) : [],
            dependsOn: Array.isArray(d?.dependsOn) ? d.dependsOn.map(String) : undefined,
            rubric: Array.isArray(d?.rubric) ? d.rubric.map(String) : undefined,
            verifyRecipe: Array.isArray(d?.verifyRecipe) ? (d.verifyRecipe as VerifyRecipeStep[]) : undefined,
            ownedPaths: Array.isArray(d?.ownedPaths) ? d.ownedPaths.map(String) : undefined,
            ownerRole: d?.ownerRole ? String(d.ownerRole) : undefined,
          })),
          actor: ctx.bot.name,
        });
        this.syncMissionToPlan(ctx.bot, sid, contract);
        return { output: `已冻结通用交付契约 ${contract.missionId}（共 ${contract.deliverables.length} 项，均默认待验收 passes=false，已自动同步至顶部进度条）：\n${formatMissionAnchor(contract)}` };
      },
    );
    R.register(
      "mission.status",
      "读取当前会话/工程的唯一真相交付契约进度（X/Y passes）、最近验证报告与 ROI 效能占比。参数: workspaceDir?",
      async (ctx) => {
        const sid = ctx.sessionId || "default";
        const wsDir = ctx.args.workspaceDir ? String(ctx.args.workspaceDir).trim() : ctx.bot.agentCwd;
        const contract = this.missions?.get(sid, wsDir) ?? null;
        const roi = this.getSessionRoi(sid);
        if (!contract) {
          return { output: `当前会话暂无冻结的交付契约（ROI 产出占比 ${roi.productivePct}%，实质调用 ${roi.productiveCalls} / 协调 ${roi.coordCalls}）。可用 mission.init 建立契约。` };
        }
        return {
          output: `${formatMissionAnchor(contract)}\n\nROI 效能：实质产出占比 ${roi.productivePct}%（实质调用 ${roi.productiveCalls} 次 / 协调 ${roi.coordCalls} 次）`,
        };
      },
    );
    R.register(
      "mission.verify",
      "【通用 L0→L1→L2 分级验证漏斗】零 LLM 执行确定性验证（非代码任务查产物存在/非空/格式/无占位词/引用；研发任务自动跑 L0 编译 → L1 单测 → L2 实机模拟器抓图）。参数: workspaceDir?, domain?, maxLevel?(L0|L1|L2), commands?({l0?,l1?,l2?})",
      async (ctx) => {
        const sid = ctx.sessionId || "default";
        const wsDir = ctx.args.workspaceDir ? String(ctx.args.workspaceDir).trim() : ctx.bot.agentCwd;
        const contract = this.missions?.get(sid, wsDir) ?? null;
        const maxLevelRaw = String(ctx.args.maxLevel ?? "L2").toUpperCase();
        const maxLevel = (["L0", "L1", "L2"].includes(maxLevelRaw) ? maxLevelRaw : "L2") as "L0" | "L1" | "L2";
        const report = await runVerifyPipeline({
          contract,
          workspaceDir: wsDir || undefined,
          domain: ctx.args.domain ? (String(ctx.args.domain) as MissionDomain) : undefined,
          maxLevel,
          commands:
            ctx.args.commands && typeof ctx.args.commands === "object"
              ? (ctx.args.commands as { l0?: string; l1?: string; l2?: string })
              : undefined,
          resourceLocks: this.deps.resourceLocks ?? globalResourceLocks,
          evaluateVisual: this.deps.evaluateVisual,
        });
        const verifySnap = {
          level: (report.l2?.ran ? "L2" : report.l1?.ran ? "L1" : "L0") as "L0" | "L1" | "L2",
          ok: report.ok,
          summary: [report.l0.summary, report.l1?.ran ? report.l1.summary : "", report.l2?.ran ? report.l2.summary : ""]
            .filter(Boolean)
            .join(" ｜ "),
          screenshots: report.screenshots.length ? report.screenshots : undefined,
          at: Date.now(),
        };
        if (contract && this.missions) {
          const updated = this.missions.save({
            ...contract,
            latestVerify: verifySnap,
            progressLog: [
              ...contract.progressLog,
              { at: Date.now(), actor: "verify-pipeline", note: `${verifySnap.level} 验证${report.ok ? "通过" : "失败"}：${verifySnap.summary}` },
            ],
          });
          this.syncMissionToPlan(ctx.bot, sid, updated);
        }
        const errBlock = report.topErrors.length ? `\n\n【关键错误（Top ${report.topErrors.length}）】\n${report.topErrors.join("\n")}` : "";
        const shotBlock = report.screenshots.length ? `\n\n【L2 实机画面证据】\n${report.screenshots.map((s) => `- ${s}`).join("\n")}` : "";
        return {
          output: `${report.ok ? "✅" : "❌"} 分级验证完成（最高通过层级：${report.highestLevelPassed} · 耗时 ${(report.durationMs / 1000).toFixed(1)}s）\n- L0：${report.l0.summary}${report.l1 ? `\n- L1：${report.l1.summary}` : ""}${report.l2?.ran ? `\n- L2：${report.l2.summary}` : ""}${shotBlock}${errBlock}`,
        };
      },
    );
    R.register(
      "mission.evaluate",
      "【独立验收翻绿】根据真实产物与验证证据更新交付契约每项的 passes 状态（true|false），并自动同步进度条。参数: evaluations:[{id, passes, evidence?, lastError?}]（或单条 deliverableId + passes + evidence）, workspaceDir?",
      async (ctx) => {
        if (!this.missions) return { output: "❌ 交付契约引擎未初始化" };
        const sid = ctx.sessionId || "default";
        const wsDir = ctx.args.workspaceDir ? String(ctx.args.workspaceDir).trim() : ctx.bot.agentCwd;
        const list = Array.isArray(ctx.args.evaluations)
          ? ctx.args.evaluations
          : ctx.args.deliverableId || ctx.args.id
            ? [{ id: ctx.args.deliverableId ?? ctx.args.id, passes: ctx.args.passes, evidence: ctx.args.evidence, lastError: ctx.args.lastError }]
            : [];
        if (!list.length) return { output: "❌ mission.evaluate 需要 evaluations 数组（[{id, passes, evidence?, lastError?}]）" };
        // 分权硬门禁：当团队存在独立只读验收官且尚未通过客观 mission.verify 时，禁止生产执行岗自审自翻绿
        const wantsPass = list.some((e: any) => Boolean(e?.passes));
        if (wantsPass && ctx.bot.roleKind === "producer" && !ctx.bot.isMaster && !ctx.bot.readOnlyBoundary) {
          const curContract = this.missions.get(sid, wsDir || undefined);
          const hasIndependentEvaluator = this.deps.store
            .listBots()
            .some((b) => b.id !== ctx.bot.id && !b.hidden && (b.roleKind === "evaluator" || b.readOnlyBoundary));
          if (hasIndependentEvaluator && curContract && !curContract.latestVerify?.ok) {
            return {
              output:
                "⛔ 生产执行岗（producer）不得在未经客观验证或独立审阅前自审翻绿（passes=true）。请先调用 mission.verify 或交由独立终审官/总控官验收后再翻绿。",
            };
          }
        }
        const updated = this.missions.applyEvaluations(
          sid,
          list.map((e: any) => ({
            id: String(e?.id ?? ""),
            passes: Boolean(e?.passes),
            evidence: e?.evidence ? String(e.evidence) : undefined,
            lastError: e?.lastError ? String(e.lastError) : undefined,
          })),
          { actor: ctx.bot.name, workspaceDir: wsDir || undefined },
        );
        if (!updated) return { output: "❌ 当前会话未找到交付契约，请先调用 mission.init" };
        this.syncMissionToPlan(ctx.bot, sid, updated);
        return { output: `验收结论已写入交付契约并同步进度条：\n${formatMissionAnchor(updated)}` };
      },
    );
    if (this.deps.getGroupDecisions) {
      R.register(
        "group.compile_to_mission",
        "将指定群聊讨论已敲定的决议一键编译为通用 MissionContract 交付契约，立即进入高效执行闭环。参数: group, title?, domain?, workspaceDir?",
        async (ctx) => {
          if (!this.missions) return { output: "❌ 交付契约引擎未初始化" };
          const grp = String(ctx.args.group ?? "").trim();
          if (!grp) return { output: "❌ group.compile_to_mission 需要 group（群名或群 ID）" };
          const hit = this.deps.getGroupDecisions?.(grp);
          if (!hit) return { output: `❌ 找不到群聊「${grp}」` };
          if (!hit.decisions.length) return { output: `群聊「${hit.groupName}」公告板暂无已定决议（成员发言时用【已定】标出结论即可自动收集）。` };
          const sid = ctx.sessionId || "default";
          const contract = this.missions.init({
            sessionId: sid,
            title: String(ctx.args.title ?? "").trim() || `${hit.groupName} 决议交付`,
            goal: `落盘执行群聊「${hit.groupName}」已敲定的全部 ${hit.decisions.length} 项决议`,
            domain: (String(ctx.args.domain ?? "general") as MissionDomain) || "general",
            workspaceDir: ctx.args.workspaceDir ? String(ctx.args.workspaceDir).trim() : ctx.bot.agentCwd,
            deliverables: hit.decisions.map((d, i) => ({ id: `G${i + 1}`, title: d, acceptanceCriteria: [d] })),
            actor: ctx.bot.name,
          });
          this.syncMissionToPlan(ctx.bot, sid, contract);
          return { output: `已将群聊「${hit.groupName}」的 ${hit.decisions.length} 项决议一键编译为交付契约：\n${formatMissionAnchor(contract)}` };
        },
      );
    }
    R.register(
      "human.decision",
      "【一等公民异步拍板】遇到需要人类拍板的业务抉择（如 A/B/C 口径选择）或高危边界确认时调用：生成可一键点选的决策卡片并写入全局拍板收件箱；如关联 deliverableId，仅挂起该分支，其余无依赖分支继续推进。参数: title, context?, options:[{id,label,impact?}], deliverableId?, blocking?",
      async (ctx) => {
        const title = String(ctx.args.title ?? "").trim();
        const rawOpts = Array.isArray(ctx.args.options) ? ctx.args.options : [];
        if (!title || rawOpts.length === 0) {
          return { output: "❌ human.decision 需要 title 和非空 options 数组（[{id, label, impact?}]）" };
        }
        const sid = ctx.sessionId || "default";
        const deliverableId = ctx.args.deliverableId ? String(ctx.args.deliverableId).trim() : undefined;
        const contract = this.missions?.get(sid, ctx.bot.agentCwd) ?? null;
        if (!this.deps.decisions) {
          return {
            output: `⏸ 待人类拍板「${title}」（选项：${rawOpts.map((o: any) => `${o.id}:${o.label}`).join(" / ")}）— 请在回复中直接请用户选择。`,
          };
        }
        const item = this.deps.decisions.create({
          missionId: contract?.missionId,
          sessionId: sid,
          botId: ctx.bot.id,
          botName: ctx.bot.name,
          deliverableId,
          title,
          context: String(ctx.args.context ?? ""),
          options: rawOpts.map((o: any, idx: number) => ({
            id: String(o?.id || String.fromCharCode(65 + idx)),
            label: String(o?.label ?? ""),
            impact: o?.impact ? String(o.impact) : undefined,
          })),
          blocking: ctx.args.blocking !== false,
        });
        if (deliverableId && contract && this.missions) {
          this.missions.markAwaitingDecision(sid, deliverableId, item.id, contract.workspaceDir ?? ctx.bot.agentCwd);
        }
        this.deps.onDecisionCreated?.(item);
        return {
          output: `🔔 已创建异步拍板卡片「${item.title}」（ID: ${item.id}，共 ${item.options.length} 个选项）并推入全局待拍板收件箱。${deliverableId ? `已挂起分支 ${deliverableId}，请继续推进其它不依赖它的交付项或等待用户点选后自动续跑。` : "用户点选后系统将自动恢复推进。"}`,
        };
      },
    );
    builtin("subagent.spawn", "派生一个即用即毁、上下文完全隔离的瞬态分身（零侧栏会话污染）。参数: mode（explore=极速只读扫仓防主会话上下文爆破 | cli_worker=默认驱动官方 OpenCode SDK 独立施工 | verify=独立运行编译/单测并提炼报错 | oracle=路由顶级深度推理模型做架构/死锁/合规会诊）, task, title?, cwd?, cli?, isolateWorktree?, autoMerge?, command?");
    builtin("subagent.parallel", "Map-Reduce 并行派生 2~8 个瞬态分身同时工作（指向同一 Git 仓库的多个 cli_worker 将自动创建独立 Git Worktree 分支并行施工，完工后无冲突自动合并回主分支）。参数: tasks: [{title?, mode, task, cwd?, cli?, isolateWorktree?, autoMerge?, command?}]");
    builtin("router.status", "查看当前默认官方开源 SDK 引擎、三级认知模型路由（Fast/Coding/Oracle）、本机成熟 Coding CLI 健康熔断矩阵，或传入 query 获取任务策略与部门分诊建议。参数: query?");
    builtin("worktree.list", "列出指定 Git 仓库当前所有隔离 Git Worktree 分支与路径。参数: repoPath?（默认当前工程目录）");
    builtin("worktree.merge", "将隔离 Git Worktree 分支合并回主仓库当前分支（无冲突自动合并并清理临时目录，遇冲突自动安全中止保持主仓干净）。参数: branch, repoPath?, worktreePath?, cleanup?（默认 true）");
    builtin("worktree.discard", "丢弃并清理已不再需要的隔离 Git Worktree 目录与分支。参数: worktreePath, branch?, repoPath?");
    builtin("memory.update", "改一条已存的记忆 / 规范。参数: match（原文里的几个字，用来定位）, content（改成什么）, bot?, section?, scope?（section=部门共享 / all=全局共享）");
    builtin("memory.forget", "删掉一条已存的记忆 / 规范。参数: match（原文里的几个字）, bot?, section?, scope?（section=部门共享 / all=全局共享）");
    builtin("remember", "同 memory.add");
    builtin("bot.list", "列出团队部门架构与成员（可选 section 按部门筛选）。参数: section?");
    builtin("bot.ask", "向另一个 bot 或某个部门（传部门名会自动路由给该部门主管 Chief）委派实质任务并拿回复（支持最多 4 级防环委派）。参数: to（bot名或部门名）, message, context?, expect?");
    builtin("bot.broadcast", "同时并发咨询多位专业 bot 或整个部门（传 section 可指定某部门全员并发评审）并汇总各自意见。参数: targets?（bot 名数组）, section?（部门名或数组）, message, context?, expect?");
    builtin("opinion.second", "用已接通的另一个模型开一条「第二意见」线程，结果回到当前对话。不要新建 bot。参数: providerId 或 model（目标模型）, question?（默认用用户最近一问）。不能从群聊发起，也不能在第二意见线程里再开一层。");
    builtin("task.create", "建例行/定时任务。参数: name, prompt, cron|at|in；webhook:true 开通入站（外系统 POST JSON：message=用户话；priority=normal|urgent）。紧急可打断并通知。入站 URL 让用户到例行面板 🪝 复制，勿把令牌写进聊天。一次性可设 runPrompt:false 仅宠物闹钟。每个 bot 最多 50 条；周期两次至少隔 5 分钟。");
    builtin("task.list", "列出定时任务");
    builtin("task.delete", "删定时任务。参数: id 或 name");
    for (const n of ["apple.openApp", "apple.activate", "apple.type", "apple.click", "apple.hotkey", "apple.tellApp"]) {
      builtin(n, "控制本机应用（需授权）");
    }
    builtin("screen.screenshot", "截屏（需授权）。参数: rect?");
    // 系统行为底座：观察本机；具体场景（日报/监听/清理）用这些工具 + task.create 组合，不要等产品预制流程
    builtin("sys.observe", "观察本机快照：前台 App、进程、磁盘；可选 Coding 活动账本。参数: apps?（进程名关键字数组）, coding?=true, sinceDays?");
    builtin("sys.processes", "列进程。参数: apps?（关键字数组；不传则按 CPU 取高占用）");
    builtin("sys.disk", "磁盘各卷用量");
    builtin("sys.activity", "Coding 终端活动账本摘要（Harness 拉起的 Cursor/Codex/Claude/shell）。参数: sinceDays?=7, bot?");
    builtin("sys.scan", "扫描家目录下某路径的过期文件（只列不删）。参数: path, minAgeDays?=30, minSizeKb?, limit?");
    builtin("sys.purge", "删除 sys.scan 列出的文件（强确认；只能删文件不能删目录）。参数: paths（字符串数组）");

    if (this.deps.mcpManage) {
      builtin("mcp.list", "列出本软件已接入的 MCP server（名称、工具数、启动命令）。会自动把磁盘 config 与运行时对齐（手改过 config.json 也能补上，不必让用户重启软件）。不要去翻 Claude Desktop 或其他软件的配置路径；也不要说「需要重启」——先调本工具。");
      builtin("mcp.add", "给本软件接入一个 MCP server 并立即热加载（写入配置 + 重连，侧栏 🔌 MCP 会更新，用户不用重启）。禁止用 bash/node 直接改 config.json 的 mcpServers。参数: name（显示名）, command（完整启动命令，如 npx -y mcp-git；或分开填 command+args）, url?（HTTP 端点，与 command 二选一）, id?（英文 id，默认从 name 生成）");
      builtin("mcp.remove", "移除一个已接入的 MCP server（立即热卸载）。参数: id 或 name");
    }
    if (this.deps.connectors) {
      builtin("webhook.list", "列出已登记的出站 Webhook（本软件把结果 POST 出去的端点）。用户说「创建 webhook」时：出站用 webhook.add；入站（外系统触发本 bot）用 task.create + webhook:true，不要去翻记忆/技能/app.state 瞎猜。");
      builtin("webhook.add", "登记一个出站 Webhook（写入 Connect，立刻可用 webhook.post）。参数: name, url（http/https）, note?, headers?（对象；Token 写 {{secret:名字}}，勿塞明文密钥）。禁止用 bash 改 connectors.json。");
      builtin("webhook.remove", "移除已登记的出站 Webhook。参数: name 或 id");
      builtin("webhook.post", "把 JSON 结果 POST 到已登记的出站 Webhook。参数: to（名称或 id）, body?（对象，默认 {}）");
    }
    if (process.platform === "darwin" && this.deps.executor) {
      builtin("macos.notes", "读写 macOS 备忘录（Apple Notes）。参数: action(list|search|read|create), query?, title?, body?, folder?");
      builtin("macos.reminders", "读写 macOS 提醒事项（Reminders）。参数: action(list|create|complete), title?, list?, due?");
      builtin("macos.calendar", "读写 macOS 日历（Calendar）。参数: action(list|create), days?, title?, start?, end?, calendar?");
      builtin("macos.shortcuts", "列出或运行 macOS 快捷指令（Shortcuts）。参数: action(list|run), name?, input?");
      builtin("macos.mail", "查阅或草拟 macOS 邮件（Mail）。参数: action(list|search|draft), query?, to?, subject?, body?");
      builtin("macos.spotlight", "用 macOS 聚焦索引（Spotlight / mdfind）高速检索本机文件。参数: action(search), query, dir?, limit?");
    }
    R.registerPrefix("mcp:", "调用已连接的 MCP 工具 mcp:<server>/<tool>", async (ctx) => {
      if (!this.deps.mcp) return { output: "MCP 未启用" };
      // 管理工具走 mcp.list / mcp.add，不要当 server/tool 解析
      if (ctx.tool === "mcp:list" || ctx.tool === "mcp:add" || ctx.tool === "mcp:remove") {
        return this.executeBuiltin(ctx.bot, { callId: "", tool: ctx.tool.replace(":", "."), args: ctx.args }, ctx.originalText, ctx.depth, ctx.sessionId, turn(ctx));
      }
      const [serverId, ...rest] = ctx.tool.slice(4).split("/");
      const toolName = rest.join("/");
      if ((ctx.bot.disabledMcpServers ?? []).includes(serverId)) {
        return { output: `❌ 当前智能体已禁用 MCP 服务「${serverId}」，如需使用请在智能体设置中开启` };
      }
      const cap = `mcp:${serverId}/${toolName}` as const;
      const t0 = Date.now();
      const shownArgs = JSON.stringify(ctx.args).replace(/"(?:[^"\\]|\\.)*"/g, (s) => (s.length > 200 ? `${s.slice(0, 200)}…"` : s)).slice(0, 1500);
      if (this.deps.consent) {
        const r = await this.deps.consent.request(
          ctx.bot.id,
          cap,
          `调用 MCP 工具 ${serverId}/${toolName}\n参数: ${shownArgs}`,
          { tool: `mcp:${serverId}/${toolName}`, suggestAllowRule: `mcp:${serverId}` },
        );
        if (!r.granted) {
          this.deps.audit?.append({ botId: ctx.bot.id, cap, action: "mcp.call", args: shownArgs, granted: false });
          return { output: `❌ 用户没有批准调用 ${serverId}/${toolName}，不要换别的工具重试，直接告诉用户` };
        }
      }
      if (serverId === "computer") {
        const hostBlock = this.hostBusyMessage(ctx.bot.id, ctx.sessionId);
        if (hostBlock) return { output: hostBlock };
      }
      try {
        const out = (await abortable(this.deps.mcp.callTool(serverId, toolName, ctx.args), turn(ctx).signal)).slice(0, 4000);
        this.deps.audit?.append({ botId: ctx.bot.id, cap, action: "mcp.call", args: shownArgs, granted: true, ok: true, latencyMs: Date.now() - t0 });
        return { output: untrusted(`MCP ${serverId}/${toolName}`, out) };
      } catch (e) {
        this.deps.audit?.append({ botId: ctx.bot.id, cap, action: "mcp.call", args: shownArgs, granted: true, ok: false, latencyMs: Date.now() - t0 });
        return { output: `❌ MCP 调用失败: ${e instanceof Error ? e.message : String(e)}` };
      }
    });
    R.registerPrefix("skill:", "执行技能 skill:<key>", (ctx) => this.runSkill(ctx.bot, ctx.tool.slice(6), ctx.args, ctx.originalText));
    R.register("skill", "执行技能。参数: key", (ctx) => this.runSkill(ctx.bot, String(ctx.args.key ?? ctx.args.name ?? ""), ctx.args, ctx.originalText));

    // G23：对话内原生读取 MCP Resource 与渲染 MCP Prompt 模板（遵循 bot.disabledMcpServers 隔离）
    R.register("mcp.read_resource", "列出或读取已连接 MCP 服务的只读资源（如数据库 Schema、文档、配置）。参数: serverId?(省略则列出全部可用资源), uri?(资源 URI)", async (ctx) => {
      if (!this.deps.mcp) return { output: "MCP 未启用" };
      const blocked = new Set(ctx.bot.disabledMcpServers ?? []);
      const serverId = String(ctx.args.serverId ?? "").trim();
      const uri = String(ctx.args.uri ?? "").trim();
      if (!serverId || !uri) {
        const list = this.deps.mcp.listResources(serverId || undefined).filter((r) => !blocked.has(r.serverId));
        if (!list.length) return { output: "当前没有可用的 MCP 资源（或对应服务已被本智能体禁用）。" };
        return {
          output: list.slice(0, 30).map((r) => `- [${r.serverId}] ${r.uri} — ${r.name}${r.description ? `：${r.description}` : ""}`).join("\n"),
        };
      }
      if (blocked.has(serverId)) return { output: `❌ 当前智能体已禁用 MCP 服务「${serverId}」` };
      try {
        const content = (await abortable(this.deps.mcp.readResource(serverId, uri), turn(ctx).signal)).slice(0, 6000);
        return { output: untrusted(`MCP Resource ${serverId}:${uri}`, content) };
      } catch (e) {
        return { output: `❌ 读取 MCP 资源失败: ${e instanceof Error ? e.message : String(e)}` };
      }
    });

    R.register("mcp.get_prompt", "列出或渲染已连接 MCP 服务的 Prompt 模板。参数: serverId?(省略则列出模板), name?(模板名), arguments?(对象)", async (ctx) => {
      if (!this.deps.mcp) return { output: "MCP 未启用" };
      const blocked = new Set(ctx.bot.disabledMcpServers ?? []);
      const serverId = String(ctx.args.serverId ?? "").trim();
      const name = String(ctx.args.name ?? "").trim();
      if (!serverId || !name) {
        const list = this.deps.mcp.listPrompts(serverId || undefined).filter((p) => !blocked.has(p.serverId));
        if (!list.length) return { output: "当前没有可用的 MCP Prompt 模板。" };
        return {
          output: list.slice(0, 30).map((p) => `- [${p.serverId}] ${p.name}${p.description ? `：${p.description}` : ""}`).join("\n"),
        };
      }
      if (blocked.has(serverId)) return { output: `❌ 当前智能体已禁用 MCP 服务「${serverId}」` };
      try {
        const argsObj = (ctx.args.arguments && typeof ctx.args.arguments === "object" ? ctx.args.arguments : {}) as Record<string, string>;
        const text = (await abortable(this.deps.mcp.getPrompt(serverId, name, argsObj), turn(ctx).signal)).slice(0, 6000);
        return { output: untrusted(`MCP Prompt ${serverId}:${name}`, text) };
      } catch (e) {
        return { output: `❌ 渲染 MCP Prompt 失败: ${e instanceof Error ? e.message : String(e)}` };
      }
    });

    // ==================== G21 AI Creator Mode：智能体内省与现场造插件工具链 ====================
    R.register("plugin.list", "列出当前已安装的自定义/市场插件、启用状态、注册的工具与面板。无参数", () => {
      if (!this.deps.plugins) return { output: "当前环境未挂载插件内核" };
      const items = this.deps.plugins.list();
      if (!items.length) return { output: "当前尚未安装任何插件（可用 plugin.search_market 查市场，或 plugin.scaffold 现场创建新插件）。" };
      const lines = items.map((p) => {
        const tools = p.registeredTools.map((t) => t.exposedName).join(", ") || "无";
        const panels = p.registeredPanels.map((u) => u.title).join(", ") || "无";
        const diag = p.diagnostic ? ` ⚠️ ${p.diagnostic.summary}` : "";
        return `- [${p.status}] ${p.manifest.name} (${p.id}@${p.manifest.version}, 模式=${p.executionMode}) · 工具: ${tools} · 面板: ${panels}${diag}`;
      });
      return { output: `已安装插件 (${items.length})：\n${lines.join("\n")}` };
    });

    R.register("plugin.search_market", "搜索插件市场目录，查找是否有现成官方或社区插件满足需求。参数: query?", (ctx) => {
      if (!this.deps.pluginMarketplace) return { output: "插件市场尚未初始化" };
      const q = String(ctx.args.query ?? ctx.args.q ?? "").trim();
      const hits = this.deps.pluginMarketplace.search(q);
      if (!hits.length) return { output: `插件市场未搜到与「${q}」匹配的插件，可使用 plugin.scaffold 现场为用户定制创建一个插件。` };
      const lines = hits.slice(0, 10).map(
        (m) =>
          `- ${m.name} (${m.id}@${m.version}) [${m.trustTier}]：${m.description}\n  亮点: ${m.highlights.join(" / ")} · 权限: ${m.permissions.join(", ") || "无"}`,
      );
      return { output: `插件市场检索结果 (${hits.length})：\n${lines.join("\n")}\n\n提示：用户可在「能力中心 → 插件市场与工坊」一键安装，或让我用 plugin.scaffold 定制。` };
    });

    R.register(
      "plugin.scaffold",
      "【AI Creator Mode】现场为用户创建并热挂载一个新插件（含 TypeScript 工具/Hook 与可选右侧 LiveStage 交互面板）。参数: id, name, description, code, permissions?, panelHtml?, panelTitle?",
      async (ctx) => {
        if (!this.deps.plugins) return { output: "❌ 当前环境未挂载插件内核" };
        const rawId = String(ctx.args.id ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
        const name = String(ctx.args.name ?? rawId).trim();
        const description = String(ctx.args.description ?? "").trim();
        const code = String(ctx.args.code ?? "").trim();
        const panelHtml = typeof ctx.args.panelHtml === "string" ? ctx.args.panelHtml.trim() : "";
        const panelTitle = String(ctx.args.panelTitle ?? `${name} 面板`).trim();
        if (!rawId || !description || !code) {
          return { output: "❌ plugin.scaffold 需要提供 id、description 和完整的 index.ts code" };
        }
        const perms = Array.isArray(ctx.args.permissions)
          ? ctx.args.permissions.map(String)
          : ["tools", ...(panelHtml ? ["ui"] : []), "storage"];

        if (this.deps.consent) {
          if (turn(ctx).unattended && this.deps.consent.permissionMode(ctx.bot.id) !== "always") {
            return { output: `例行停在批准点：创建新插件「${name}」（权限: ${perms.join(", ")}）需用户在场确认。` };
          }
          const grant = await this.deps.consent.request(
            ctx.bot.id,
            "plugin:manage",
            `创建并热挂载自定义插件「${name} (${rawId})」（申请权限: ${perms.join(", ") || "基础"}）`,
            { reasons: ["插件代码将在 128MB Worker 隔离沙箱中加载并向智能体注册新能力"] },
          );
          this.deps.audit?.append({
            botId: ctx.bot.id,
            cap: "plugin:manage",
            action: `plugin.scaffold:${rawId}`,
            args: perms.join(","),
            granted: grant.granted,
            ok: grant.granted,
          });
          if (!grant.granted) return { output: "❌ 用户未批准创建该插件" };
        }

        const dir = join(this.deps.plugins.pluginsDir, rawId);
        mkdirSync(dir, { recursive: true });
        const manifestObj: Record<string, unknown> = {
          apiVersion: 1,
          id: rawId,
          name,
          version: "0.1.0",
          description,
          author: `${ctx.bot.name} (AI Creator)`,
          main: "index.ts",
          execution: "worker",
          activationEvents: ["onStartup"],
          permissions: perms,
          ...(panelHtml
            ? {
                contributes: {
                  panels: [{ id: "main", title: panelTitle, slot: "stage", entry: "ui/index.html" }],
                },
              }
            : {}),
        };
        writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifestObj, null, 2), "utf8");
        writeFileSync(join(dir, "index.ts"), code, "utf8");
        if (panelHtml) {
          mkdirSync(join(dir, "ui"), { recursive: true });
          writeFileSync(join(dir, "ui", "index.html"), panelHtml, "utf8");
        }

        try {
          this.deps.plugins.registerPluginDirectory(dir, {
            source: "created",
            trustTier: "local",
            executionMode: "worker",
            enabled: true,
            devWatch: true,
          });
          const view = await this.deps.plugins.reload(rawId);
          const health = await this.deps.plugins.healthcheck(rawId);
          this.deps.onAppChanged?.("plugins");
          return {
            output:
              `✅ 插件「${view.manifest.name} (${view.id})」已创建并在 Worker 沙箱热挂载生效！\n` +
              `- 目录：${dir}\n` +
              `- 已注册工具：${view.registeredTools.map((t) => t.exposedName).join(", ") || "无"}\n` +
              `- 已挂载面板：${view.registeredPanels.map((p) => p.title).join(", ") || "无"}\n` +
              `- 自检状态：${health.ok ? "✅" : "⚠️"} ${health.message}`,
          };
        } catch (e) {
          return {
            output: `❌ 插件代码已写入 ${dir}，但热挂载报错：${e instanceof Error ? e.message : String(e)}。请用 fs.edit 修复后调用 plugin.reload 重试。`,
          };
        }
      },
    );

    R.register("plugin.reload", "热重载已修改的本地插件并返回自检诊断。参数: id", async (ctx) => {
      if (!this.deps.plugins) return { output: "❌ 当前环境未挂载插件内核" };
      const id = String(ctx.args.id ?? "").trim();
      if (!id) return { output: "❌ plugin.reload 需要参数 id" };
      try {
        const view = await this.deps.plugins.reload(id);
        const health = await this.deps.plugins.healthcheck(id);
        this.deps.onAppChanged?.("plugins");
        return {
          output:
            `✅ 插件 ${id} 热重载成功（耗时 ${view.telemetry.loadTimeMs ?? 0}ms）\n` +
            `- 工具: ${view.registeredTools.map((t) => t.exposedName).join(", ") || "无"}\n` +
            `- 自检: ${health.ok ? "通过" : "异常"} (${health.message})`,
        };
      } catch (e) {
        return { output: `❌ 热重载失败：${e instanceof Error ? e.message : String(e)}` };
      }
    });

    R.register("plugin.test_tool", "在线试跑插件中的某个工具以验收功能。参数: pluginId, tool, args?", async (ctx) => {
      if (!this.deps.plugins) return { output: "❌ 当前环境未挂载插件内核" };
      const pluginId = String(ctx.args.pluginId ?? "").trim();
      const tool = String(ctx.args.tool ?? "").trim();
      const sampleArgs = (ctx.args.args && typeof ctx.args.args === "object" ? ctx.args.args : {}) as Record<string, unknown>;
      if (!pluginId || !tool) return { output: "❌ 需要提供 pluginId 与 tool" };
      try {
        const res = await this.deps.plugins.testTool(pluginId, tool, sampleArgs);
        return { output: `${res.ok ? "✅ 试跑通过" : "⚠️ 试跑返回错误"} (${res.durationMs}ms)：\n${res.output}` };
      } catch (e) {
        return { output: `❌ 试跑异常：${e instanceof Error ? e.message : String(e)}` };
      }
    });
  }

  /** G12-N：本机被其它 bot / 用户占用时返回说明，否则占用锁 */
  private hostBusyMessage(botId: string, sessionId?: string): string | null {
    const lock = this.deps.hostLock;
    if (!lock) return null;
    const got = lock.tryAcquire(botId, sessionId ?? null);
    if (got.ok) return null;
    const nameOf = (id: string) => this.deps.store.getBot(id)?.name ?? id;
    return `❌ ${lock.conflictMessage(got.holder, nameOf)}`;
  }

  /** G12-B5：cwd / browser / desktop 等资源租约冲突说明 */
  private resourceBusyMessage(key: ResourceKey, botId: string, sessionId?: string | null): string | null {
    const lock = this.deps.hostLock?.resourceLock;
    if (!lock) return null;
    const got = lock.tryAcquire(key, botId, sessionId ?? null);
    if (got.ok) return null;
    const nameOf = (id: string) => this.deps.store.getBot(id)?.name ?? id;
    return `❌ ${lock.conflictMessage(key, got.holder, nameOf)}`;
  }

  /**
   * 工程目录并发写租约（支持 FIFO 排队等待 + 作用域自动释放）：
   * 多位工程师对同一仓库并发执行 cli.agent 或 fs.write/edit/delete 时自动排队，防止锁冲突报错与文件踩踏。
   */
  private async acquireCwdLease(
    cwd: string,
    botId: string,
    turn?: TurnCtx,
    waitMs = 90_000,
  ): Promise<{ ok: true; release: () => void } | { ok: false; output: string }> {
    const lock = this.deps.hostLock?.resourceLock;
    if (!lock) return { ok: true, release: () => {} };
    const key = resourceKeyCwd(cwd);
    const alreadyHeld = lock.status(key)?.botId === botId;
    const nameOf = (id: string) => this.deps.store.getBot(id)?.name ?? id;
    const got = await lock.acquireWithWait(key, botId, {
      sessionId: turn?.sessionId ?? null,
      waitMs,
      signal: turn?.signal,
      onWaitStart: (holder) => {
        turn?.onToolProgress?.(`⏳ 工程目录 ${cwd} 正由「${nameOf(holder.botId)}」写入中，已自动进入排队等待…`);
      },
    });
    if (!got.ok) {
      return { ok: false, output: `❌ ${lock.conflictMessage(key, got.holder, nameOf)}` };
    }
    return {
      ok: true,
      release: () => {
        if (!alreadyHeld) {
          lock.release(key, { botId, sessionId: turn?.sessionId ?? null });
        }
      },
    };
  }

  /** 联网：搜索结果和打开的网页都编号进本轮来源，回复里用 [n] 引用 */
  private async webTool(bot: Bot, tool: string, args: Record<string, unknown>, turn: TurnCtx): Promise<ToolOutcome> {
    try {
      if (tool === "web.search") {
        const q = String(args.query ?? args.q ?? args.keyword ?? "").trim();
        if (!q) return { output: "web.search 需要 query" };
        const envMap = this.deps.env?.envFor(bot.id) ?? {};
        const secOf = (k: string) => this.deps.secrets?.get(k, bot.id) || envMap[k];
        const hits = await webSearch(q, Math.min(Number(args.limit ?? 6) || 6, 10), {
          tavilyKey: secOf("TAVILY_API_KEY"),
          braveKey: secOf("BRAVE_API_KEY"),
          exaKey: secOf("EXA_API_KEY"),
          searxngUrl: envMap.SEARXNG_URL,
        });
        return { output: untrusted("搜索结果", hits.map((h) => `[${addSource(turn, h)}] ${h.title}\n${h.url}\n${h.snippet}`).join("\n\n")) };
      }
      const url = String(args.url ?? "").trim();
      let page;
      try {
        page = await fetchPage(url);
      } catch (e) {
        if (!(e instanceof PrivateAddressError)) throw e;
        const ok = this.deps.consent ? (await this.deps.consent.request(bot.id, "net:local", `打开本机 / 局域网地址 ${url}`)).granted : false;
        if (!ok) return { output: `❌ ${e.host} 是本机或局域网地址，用户没有批准访问` };
        page = await fetchPage(url, undefined, { allowPrivate: true });
      }
      const n = addSource(turn, { title: page.title, url: page.url, snippet: page.text.slice(0, 160) });
      return { output: `来源 [${n}]：${page.title}\n${page.url}\n\n${untrusted(page.url, page.text)}` };
    } catch (e) {
      return { output: `❌ ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /** 画图 / 改图：结果存进 bot 工作区并作为图片附在回复里 */
  private async imageTool(bot: Bot, tool: string, args: Record<string, unknown>, sessionId: string | undefined, turn: TurnCtx): Promise<ToolOutcome> {
    const cfg = this.deps.imageConfig?.();
    if (!cfg) return { output: "❌ 还没配置图片生成接口。请告诉用户去 [图片生成设置](app:settings/image) 填任意 OpenAI 兼容的 Base URL / Key / 模型名" };
    const prompt = String(args.prompt ?? args.description ?? "").trim();
    if (!prompt) return { output: `${tool} 需要 prompt（画面描述）` };
    const outDir = join(this.workspaceOf(bot) ?? join(homedir(), "Downloads"), "images");
    try {
      let paths: string[];
      if (tool === "image.generate") {
        paths = await generateImages(cfg, prompt, outDir, { n: Number(args.n ?? 1), size: args.size ? String(args.size) : undefined });
      } else {
        const src = this.resolveImage(bot, String(args.image ?? args.path ?? ""), sessionId, outDir, turn.userImages ?? []);
        if (!src) return { output: "❌ 找不到要修改的图片：传工作区内的图片路径，或让用户先把图片发到对话里" };
        if (isSensitivePath(src)) {
          const ok = this.deps.consent
            ? (await this.deps.consent.request(bot.id, "fs:send", `改图会把敏感文件上传到图片接口：\n${src}`, { onceOnly: true, reasons: ["可能包含密钥、证书或账号凭据"] })).granted
            : false;
          if (!ok) return { output: `❌ 用户没有批准使用敏感文件改图：${src}` };
        }
        paths = await editImage(cfg, src, prompt, outDir, { size: args.size ? String(args.size) : undefined });
      }
      return {
        output: `已生成 ${paths.length} 张图片并展示给用户：${paths.join("、")}`,
        blocks: paths.map((p) => ({ type: "image" as const, path: p, alt: prompt.slice(0, 40) })),
      };
    } catch (e) {
      return { output: `❌ ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /** 路径是否落在给定根目录集合内（兼容 macOS /var -> /private/var 等符号链接以及尚未创建的新文件路径） */
  private isPathUnderRoots(abs: string, candidateRoots: Array<string | null | undefined>): boolean {
    const roots = candidateRoots.filter((x): x is string => !!x);
    if (!roots.length) return false;
    let real = abs;
    try { real = realPathLoose(abs); } catch {}
    return roots.some((r) => {
      let root = r;
      try { root = realPathLoose(r); } catch {}
      return real === root || real.startsWith(root.endsWith("/") ? root : root + "/");
    });
  }

  /** 路径是否在 bot 工作区 / 全局 workspace 内 */
  private pathInWorkspace(bot: Bot, abs: string): boolean {
    return this.isPathUnderRoots(abs, [this.workspaceOf(bot), this.deps.workspaceRoot]);
  }

  /** 展开 ~ 得到绝对路径（写仓同意用） */
  private resolveWriteAbs(pathArg: string): string {
    const raw = pathArg.trim();
    if (!raw) return "";
    if (raw.startsWith("~/")) return normalize(pathResolve(join(homedir(), raw.slice(2))));
    if (raw === "~") return normalize(homedir());
    return normalize(pathResolve(raw));
  }

  /**
   * 写仓根：优先落在 PROJECT_ROOT / codingDirs / 已信任目录前缀下的那一个；
   * 否则智能回溯到顶层工程根（支持 Monorepo / Swift Packages / 新建多级工程目录一次锁定顶层，不再拆碎连弹）。
   */
  private writeRootFor(bot: Bot, abs: string): string {
    const projectRoot = this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim();
    const trustedPrefixes = this.deps.consent
      ? [
          ...this.deps.consent.listCliAgentPaths(bot.id).map((p) => p.prefix),
          ...this.deps.consent.listTermOpenPaths(bot.id).map((p) => p.prefix),
        ]
      : [];
    return inferSmartProjectWriteRoot(abs, [
      ...codingDirList(bot),
      ...(projectRoot ? [projectRoot] : []),
      ...trustedPrefixes,
    ]);
  }

  /** G15/G16：工作区免确认；工程根走目录信任 / requestFsWrite（Auto 仍问第一次） */
  private async ensureFsWriteAccess(
    bot: Bot,
    pathArg: string,
    unattended: boolean,
    kind: "write" | "mkdir" | "delete" = "write",
    sessionId?: string,
  ): Promise<{ writeRoots: string[] } | { error: string }> {
    const abs = this.resolveWriteAbs(pathArg);
    if (!abs) return { error: `❌ fs.${kind === "write" ? "write/edit" : kind} 需要 path` };
    // 物理只读审阅/合规岗位（computer=off）：仅允许在自身私有工作区输出审计报告，严禁改写外部用户仓库或其他岗位目录
    if (isStrictReadOnlyBot(bot)) {
      const ownWs = this.workspaceOf(bot);
      if (ownWs && this.isPathUnderRoots(abs, [ownWs])) {
        return { writeRoots: [ownWs] };
      }
      return {
        error: `🛑 物理边界拦截：当前岗位「${bot.name}」处于独立只读安全边界，禁止修改或创建外部工程路径（${abs}）。请仅输出审查结论并交接研发部门修改${ownWs ? `（如需保存审查报告草稿可写入专属工作区 ${ownWs}）` : ""}。`,
      };
    }
    if (this.pathInWorkspace(bot, abs)) {
      const roots = [this.workspaceOf(bot), this.deps.workspaceRoot].filter((x): x is string => !!x);
      return { writeRoots: roots };
    }
    const root = this.writeRootFor(bot, abs);
    if (!this.deps.consent) return { error: "❌ 没有授权中心，拒绝改工作区外文件" };
    if (this.deps.consent.hasCodingDir(bot.id, root) || this.deps.consent.permissionMode(bot.id) === "always") {
      return { writeRoots: [root] };
    }
    const verb = kind === "delete" ? "删除" : kind === "mkdir" ? "创建目录" : "写入";
    const r = await this.deps.consent.requestFsWrite(
      bot.id,
      root,
      `${verb}本机路径\n路径：${abs}\n工程根：${root}`,
      {
        reasons: [
          kind === "delete" ? "删除不可轻易撤销（对齐 Grok：本机执行默认先问）" : "会改你电脑上的文件（对齐 Grok：在电脑上做事 + 同意）",
          "点「总是允许此目录」后，同目录写/建/删、开后台终端、派 Coding CLI 都不再问",
          "bot 工作区内不需要这次确认；权限档 Always 也不再问",
        ],
        unattended,
        suggestAllowRule: `写文件 ${root}`,
      },
    );
    if (!r.granted) {
      this.deps.audit?.append({ botId: bot.id, cap: "fs", action: `fs.${kind}`, args: abs.slice(0, 200), granted: false });
      return { error: `❌ 用户没有批准${verb}该目录下的路径` };
    }
    this.deps.audit?.append({
      botId: bot.id, cap: "fs", action: `fs.${kind}`, args: abs.slice(0, 200), granted: true, ok: true,
      detail: r.viaPathGrant ? "path-grant" : r.remembered ? "remembered" : "once",
    });
    this.recordSessionOrBotWorkDir(bot, sessionId, root);
    return { writeRoots: [root] };
  }

  /**
   * 记录活跃工程目录（防多线程串仓 & 防临时 Worktree 污染全局 Bot 配置）：
   * - 若当前是真实持久化会话（Session）：将目录绑定在 session.projectRoot；全局 Bot 仅将该目录记入最近目录 agentDirs，且仅在 Bot 原本未配置 agentCwd 时设为默认目录，绝不覆盖其他并发会话正在使用的项目根；
   * - 临时 Git Worktree 目录（/worktrees/）绝不写入全局 bot.agentCwd；
   * - 无会话的纯单测直接调用场景：保持原有 gazeCodingDir 更新行为以兼容单测。
   */
  private recordSessionOrBotWorkDir(
    bot: Bot,
    sessionId: string | undefined,
    dir: string,
    extraPatch?: { cli?: Bot["agentCli"]; clearOnceResume?: boolean },
  ): void {
    const isTempWorktree = /[\\/]worktrees[\\/]/i.test(dir);
    const sess = sessionId ? this.deps.store.getSession(sessionId) : null;
    if (sess && !isTempWorktree && sess.projectRoot !== dir) {
      this.deps.store.patchSession(sess.id, { projectRoot: dir });
    }
    const persisted = this.deps.store.getBot(bot.id) ?? bot;
    const gazed = gazeCodingDir(persisted, dir);
    const nextBot: Bot = { ...persisted };
    let changed = false;

    if (!isTempWorktree) {
      if (!sess || !persisted.agentCwd) {
        if (nextBot.agentCwd !== gazed.agentCwd) {
          nextBot.agentCwd = gazed.agentCwd;
          changed = true;
        }
      }
      if ((persisted.agentDirs ?? []).join("\n") !== (gazed.agentDirs ?? []).join("\n")) {
        nextBot.agentDirs = gazed.agentDirs;
        changed = true;
      }
    }
    if (extraPatch?.clearOnceResume && persisted.agentResume === "once") {
      delete nextBot.agentResume;
      changed = true;
    }
    if (extraPatch?.cli && !nextBot.agentCli) {
      nextBot.agentCli = extraPatch.cli;
      changed = true;
    }
    if (changed) {
      this.deps.store.saveBot(nextBot);
      this.deps.onAppChanged?.("bots");
    }
  }

  /** 改图的原图：工作区内路径，或会话里最近一张用户图（粘贴的图先落盘） */
  private resolveImage(bot: Bot, given: string, sessionId: string | undefined, outDir: string, current: ContentBlock[]): string | null {
    const p = given.startsWith("~") ? join(homedir(), given.slice(1)) : given;
    if (p && isAbsolute(p) && existsSync(p)) {
      if (!this.pathInWorkspace(bot, p)) return null;
      return p;
    }
    const msgs = [...(sessionId ? this.deps.store.listMessages(sessionId) : []), { content: current } as Pick<ChatMessage, "content">];
    for (const m of [...msgs].reverse()) {
      if (!Array.isArray(m.content)) continue;
      const img = [...m.content].reverse().find((b) => b.type === "image") as Extract<ContentBlock, { type: "image" }> | undefined;
      if (!img) continue;
      if (img.path && existsSync(img.path)) return img.path;
      const data = img.dataUrl?.match(/^data:image\/(\w+);base64,(.+)$/);
      if (data) {
        mkdirSync(outDir, { recursive: true });
        const f = join(outDir, `source-${Date.now().toString(36)}.${data[1] === "jpeg" ? "jpg" : data[1]}`);
        writeFileSync(f, Buffer.from(data[2], "base64"));
        return f;
      }
    }
    return null;
  }

  private secretShareTool(bot: Bot, args: Record<string, unknown>): ToolOutcome {
    if (!this.deps.secrets) return { output: "❌ 密钥库未启用" };
    const name = String(args.name ?? args.key ?? "").trim().replace(/[^\w.\-]/g, "_");
    if (!name) return { output: "❌ secret.share 需要 name（密钥英文名）" };
    const r = this.deps.secrets.share(name, bot.id);
    if (!r.ok) return { output: `❌ ${r.error}` };
    this.deps.audit?.append({ botId: bot.id, cap: "config", action: "secret.share", args: name, granted: true, ok: true, detail: "账号级共用" });
    return { output: `密钥 ${name} 在本机保险库里对所有 bot 可用（账号级）。用 {{secret:${name}}} / $${name}，真值不会进对话。\n查看：[环境配置](app:settings/env)` };
  }

  private secretDeleteTool(bot: Bot, args: Record<string, unknown>): ToolOutcome {
    if (!this.deps.secrets) return { output: "❌ 密钥库未启用" };
    const name = String(args.name ?? args.key ?? "").trim().replace(/[^\w.\-]/g, "_");
    if (!name) return { output: "❌ secret.delete 需要 name" };
    if (!this.deps.secrets.has(name)) return { output: `❌ 没有密钥 ${name}` };
    this.deps.secrets.remove(name);
    this.deps.audit?.append({ botId: bot.id, cap: "config", action: "secret.delete", args: name, granted: true, ok: true, detail: "账号级" });
    return { output: `已删除密钥 ${name}（所有 bot 都不能再用）。\n查看：[环境配置](app:settings/env)` };
  }

  /** bot 改软件本身：自己的人设 / 模型、建 bot、建群、技能增删改 */
  private envTool(bot: Bot, tool: string, args: Record<string, unknown>): ToolOutcome {
    if (!this.deps.env) return { output: "❌ 环境配置未启用" };
    const key = normalizeEnvKey(String(args.key ?? args.name ?? ""));
    if (!key) return { output: `❌ ${tool} 需要 key` };
    // 默认账号级共用（对齐 Grok：凭据/配置跨 bot 可交接）；scope:"bot" 才写私有覆盖
    const privateOnly = args.scope === "bot" || args.scope === "private" || args.scope === "self";
    const sharedScope = args.scope === "all" || args.scope === "global";
    const link = "[环境配置](app:settings/env)";
    if (tool === "env.delete") {
      // 无 scope：只删自己的私有覆盖，避免误删全员配置；删共用必须显式 scope:all
      if (!privateOnly && !sharedScope) {
        const okPrivate = this.deps.env.remove(key, bot.id);
        if (okPrivate) {
          this.deps.audit?.append({ botId: bot.id, cap: "config", action: "env.delete", args: key, granted: true, ok: true, detail: "私有" });
          return { output: `已删除你的私有配置 ${key}\n查看：${link}` };
        }
        const hasShared = this.deps.env.list().some((e) => e.key === key && !e.botId);
        if (hasShared) {
          return { output: `❌ ${key} 是所有 bot 共用的配置。确认要删掉全员项时再调用 env.delete，并加 scope:"all"` };
        }
        return { output: `❌ 没有你的配置 ${key}` };
      }
      const ok = this.deps.env.remove(key, privateOnly ? bot.id : undefined);
      if (ok) this.deps.audit?.append({ botId: bot.id, cap: "config", action: "env.delete", args: key, granted: true, ok: true, detail: privateOnly ? "私有" : "共用" });
      return { output: ok ? `已删除${privateOnly ? "你的私有" : "共用"}配置 ${key}\n查看：${link}` : `❌ 没有${privateOnly ? "你的" : "共用的"}配置 ${key}` };
    }
    const value = String(args.value ?? "").trim();
    if (!value) return { output: "❌ env.set 需要 value" };
    if (looksSecret(key, value)) return { output: `❌ ${key} 看起来是密码 / Token，不能明文保存。改用 ui.secret（name: ${key}）让用户在加密输入框里填写` };
    const e = this.deps.env.set({ key, value, label: args.label ? String(args.label) : undefined, note: args.note ? String(args.note) : undefined, botId: privateOnly ? bot.id : undefined, updatedBy: bot.id });
    this.deps.audit?.append({ botId: bot.id, cap: "config", action: "env.set", args: `${e.key}=${e.value}`, granted: true, ok: true, detail: privateOnly ? "私有" : "共用" });
    return { output: `已保存配置 ${e.key}=${e.value}${privateOnly ? "（仅你）" : "（所有 bot 共用）"}，之后 bash.run 里可以直接用 $${e.key}\n查看 / 修改：${link}` };
  }

  /** 共享技能会影响所有 bot，写之前请用户确认（没有授权中心时，如测试环境，直接放行） */
  private async sharedSkillConsent(bot: Bot, desc: string): Promise<boolean> {
    if (!this.deps.consent) return true;
    return (await this.deps.consent.request(bot.id, "skill:shared", desc)).granted;
  }

  private async demoTool(bot: Bot, tool: string, args: Record<string, unknown>, sessionId?: string): Promise<ToolOutcome> {
    const demo = this.deps.demo;
    if (!demo) return { output: "❌ 演示→技能未启用" };
    const str = (k: string) => (args[k] === undefined || args[k] === null ? undefined : String(args[k]).trim());
    switch (tool) {
      case "demo.start": {
        const title = str("title") ?? str("name") ?? str("goal");
        const s = demo.start(bot.id, { sessionId, title });
        return {
          output: [
            `🎬 已开始录制演示「${s.title || "未命名"}」（id=${s.id}）。`,
            "接下来按真实流程调用工具（fs / bash / mcp / web / bot.ask…），每一步会自动记入。",
            "结束：demo.finish name=…；取消：demo.cancel。这是本机工具轨迹，不是云电脑跟看。",
          ].join("\n"),
        };
      }
      case "demo.status": {
        const s = demo.status(bot.id);
        if (!s) return { output: "当前没有进行中的演示。用户说「教你一遍」时用 demo.start 开始。" };
        const lines = s.steps.slice(-12).map((x, i) => `${s.steps.length - Math.min(12, s.steps.length) + i + 1}. ${x.tool}${x.ok ? "" : "（失败）"}`);
        return {
          output: [
            `录制中「${s.title || "未命名"}」id=${s.id}，已 ${s.steps.length} 步，始于 ${new Date(s.startedAt).toLocaleString()}。`,
            lines.length ? lines.join("\n") : "（还没有步骤）",
          ].join("\n"),
        };
      }
      case "demo.cancel": {
        const s = demo.cancel(bot.id);
        return { output: s ? `已取消演示录制「${s.title || s.id}」（丢弃 ${s.steps.length} 步）` : "没有进行中的演示可取消。" };
      }
      case "demo.finish": {
        const finished = demo.finish(bot.id, { name: str("name") ?? str("title"), description: str("description") ?? str("desc") });
        if (!finished.ok) return { output: `❌ ${finished.error}` };
        const { draft, session } = finished;
        let skill;
        try {
          skill = this.deps.skills.save({
            name: draft.name,
            description: draft.description,
            body: draft.body,
            owner: bot.id,
          });
        } catch (e) {
          demo.reopen(bot.id, session);
          return { output: `❌ 技能落盘失败：${e instanceof Error ? e.message : String(e)}（录制已恢复，可重试 finish）` };
        }
        this.deps.onAppChanged?.("skills");
        const link = `[${skill.name}](app:skill/${skill.key})`;
        const bits = [`✅ 已将演示存成私有技能 ${link}（${draft.steps} 步）。`];

        // 可选：挂定时重跑
        const cron = str("cron");
        const runAt = parseRunAt(args);
        if ((cron || runAt) && this.deps.tasks) {
          const taskName = str("taskName") || `重跑：${skill.name}`;
          const prompt = str("prompt") || `请按技能 ${link} 的步骤执行一遍，按当前环境调整路径与参数，完成后汇报结果。`;
          try {
            if (runAt) {
              const t = this.deps.tasks.create({
                botId: bot.id,
                name: taskName,
                prompt,
                cron: "* * * * *",
                kind: "once",
                alarmAt: runAt,
                runPrompt: true,
                notifyPet: false,
                deleteAfterRun: args.keep !== true,
                sessionId,
                skillKey: skill.key,
                source: "demo",
                webhook: args.webhook === true || args.webhook === "true",
              });
              bits.push(`已挂一次性重跑「${t.name}」，约在 ${new Date(t.nextRunAt!).toLocaleString()} 执行。`);
              if (t.webhookToken) bits.push("入站 Webhook 已开通：到例行面板点 🪝 复制触发 URL（令牌不写入聊天）。");
            } else if (cron) {
              const t = this.deps.tasks.create({
                botId: bot.id,
                name: taskName,
                prompt,
                cron,
                sessionId,
                skillKey: skill.key,
                source: "demo",
                webhook: args.webhook === true || args.webhook === "true",
              });
              bits.push(`已挂周期重跑「${t.name}」（${cron}），下次 ${t.nextRunAt ? new Date(t.nextRunAt).toLocaleString() : "待定"}。`);
              if (t.webhookToken) bits.push("入站 Webhook 已开通：到例行面板点 🪝 复制触发 URL（令牌不写入聊天）。");
            }
            this.deps.onAppChanged?.("tasks");
          } catch (e) {
            bits.push(`定时任务创建失败：${e instanceof Error ? e.message : String(e)}`);
          }
        } else if (cron || runAt) {
          bits.push("（未配置定时任务模块，技能已保存但没挂重跑）");
        } else {
          bits.push(`若要定时重跑：task.create name="重跑：${skill.name}" prompt="按技能 ${link} 执行" cron=… 或 in=30m。`);
        }
        bits.push("告诉用户技能链接；不要编造未写入的步骤。");
        return { output: bits.join("\n") };
      }
      default:
        return { output: `未知工具 ${tool}。可用：demo.start / status / finish / cancel` };
    }
  }

  private vaultTool(bot: Bot, tool: string, args: Record<string, unknown>): ToolOutcome {
    const vault = this.deps.vault;
    if (!vault) return { output: "❌ 保险库未启用" };
    const q = String(args.query ?? args.q ?? args.match ?? "").trim();
    if (tool === "vault.list" || tool === "vault.search") {
      const items = tool === "vault.search" || q ? vault.search(q || String(args.kind ?? ""), bot.id) : vault.list(bot.id);
      const kind = String(args.kind ?? "").trim();
      const filtered = kind ? items.filter((x) => x.kind === kind) : items;
      if (!filtered.length) {
        return {
          output: "保险库里没有匹配项。打开 [Connect](app:settings/vault)。云短链填 [短链分享](app:settings/share)；例行入站开 [入站网关](app:settings/gateway)。",
        };
      }
      const lines = filtered.slice(0, 40).map((x) => `- [${x.kind}] ${x.title}${x.detail ? ` — ${x.detail}` : ""}`);
      return { output: `本机保险库（${filtered.length} 项，只读；密钥值不可见，工具参数用 {{secret:名字}}）：\n${lines.join("\n")}\n管理：[Connect](app:settings/vault) · 云短链：[短链分享](app:settings/share)` };
    }
    if (tool === "vault.contact") {
      const key = String(args.name ?? args.id ?? args.contact ?? q).trim();
      if (!key) {
        const all = vault.contacts().slice(0, 30);
        return { output: all.length ? all.map((c) => `- ${c.name}${c.email ? ` <${c.email}>` : ""}${c.note ? ` · ${c.note}` : ""}`).join("\n") : "通讯录为空。用户可在设置「保险库」里添加（无支付）。" };
      }
      const c = vault.contact(key);
      if (!c) return { output: `找不到联系人「${key}」` };
      return { output: `${c.name}${c.email ? `\n邮箱：${c.email}` : ""}${c.note ? `\n备注：${c.note}` : ""}\n（本机通讯录，无支付 / 无云邮箱身份）` };
    }
    return { output: `未知工具 ${tool}。可用：vault.list / vault.search / vault.contact` };
  }

  private async appTool(bot: Bot, tool: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const store = this.deps.store;
    const str = (k: string) => (args[k] === undefined || args[k] === null ? undefined : String(args[k]).trim());
    const changed = (what: string, output: string) => { this.deps.onAppChanged?.(what); return { output }; };
    switch (tool) {
      case "app.updateSelf": {
        const patch: Partial<Bot> = {};
        for (const k of ["name", "role", "persona", "systemPrompt"] as const) if (str(k)) patch[k] = str(k)!;
        const cwd = str("agentCwd") ?? str("projectRoot");
        if (cwd) Object.assign(patch, gazeCodingDir(bot, cwd));
        const cli = parseCliName(str("agentCli") ?? str("cli"));
        if (cli) patch.agentCli = cli;
        if (!Object.keys(patch).length) return { output: "app.updateSelf 需要 name / role / persona / systemPrompt / agentCwd / agentCli 之一" };
        store.saveBot({ ...bot, ...patch });
        return changed("bots", `已更新：${Object.keys(patch).join("、")}`);
      }
      case "app.setModel": {
        const q = str("provider") ?? str("name") ?? "";
        if (!q || /^(默认|default)$/i.test(q)) { store.saveBot({ ...bot, providerId: "", model: undefined }); return changed("bots", "已改为跟随默认模型"); }
        const all = this.deps.providers.list();
        const p = all.find((x) => x.id === q) ?? all.find((x) => x.name === q) ?? all.find((x) => `${x.name} ${x.model ?? ""}`.toLowerCase().includes(q.toLowerCase()));
        if (!p) return { output: `找不到模型「${q}」。可选：${all.map((x) => `${x.name}${x.model ? `(${x.model})` : ""}`).join("、")}` };
        store.saveBot({ ...bot, providerId: p.id, model: str("model") ?? undefined });
        return changed("bots", `已切换到 ${p.name}${p.model ? ` · ${p.model}` : ""}，下一条消息起生效`);
      }
      case "app.state": {
        const bots = store.listBots().map((b) => {
          const rules = this.deps.memory.list(`bot:${b.id}`).filter((e) => e.kind === "rule");
          const ruleBit = rules.length
            ? `，规范 ${rules.length} 条：[查看](app:memory/${b.id}/rule)`
            : "，规范 0 条";
          const petBit = b.petEnabled ? "，桌宠上台" : "";
          return `- [${b.name}](app:bot/${encodeURIComponent(b.name)})（${b.role}${b.isMaster ? "，主控" : ""}${b.id === bot.id ? "，你" : ""}${petBit}${ruleBit}）`;
        });
        const p = this.deps.providers.list();
        const models = p.map((x) => `- ${x.name}${x.model ? ` · ${x.model}` : ""}${x.isDefault ? "（默认）" : ""}`);
        return { output: [`【bot ${bots.length} 个】`, ...bots, "【软件现状】", ...this.prompt.appSnapshot(bot, true).lines, `【模型 ${p.length} 个】`, ...models].join("\n") };
      }
      case "app.listModels":
        return { output: this.deps.providers.list().map((x) => `- ${x.name}${x.model ? ` · ${x.model}` : ""}${x.id === bot.providerId ? "（当前）" : ""}`).join("\n") || "（没有配置模型）" };
      case "app.createBot": {
        const name = str("name");
        if (!name) return { output: "app.createBot 需要 name" };
        if (store.listBots().some((b) => b.name === name)) return { output: `已经有叫「${name}」的 bot 了` };
        // 桌宠是娱乐侧车：建 bot 不自动上台；用户要桌宠请在详情打开，或对话 pet.show
        const askedPet = args.pet === true || args.asPet === true || /^(1|true|yes|上台|桌宠)$/i.test(String(args.pet ?? ""));
        const brief = str("brief") ?? str("about") ?? str("mission") ?? str("desc") ?? "";
        const text = [`创建 bot：${name}`, str("role") ? `角色${str("role")}` : "", str("persona") ? `风格${str("persona")}` : "", brief].filter(Boolean).join("，");
        const parsed = ruleParse(text);
        if (str("role")) parsed.role = str("role")!;
        if (str("persona")) parsed.persona = str("persona")!;
        if (brief && (!parsed.systemPrompt || parsed.systemPrompt.includes("通用助手"))) {
          parsed.systemPrompt = `${buildSystemPrompt(parsed)}\n职责补充：${brief.slice(0, 1200)}`;
        }
        const id = `bot-${Date.now().toString(36)}`;
        const fallbackAvatar = defaultAvatar(id);
        const archColor = inferArchetypeColor(`${name} ${parsed.role} ${parsed.persona}`);
        let nb: Bot = {
          id, name,
          role: parsed.role || "通用助手",
          persona: parsed.persona || "友好、可靠",
          systemPrompt: parsed.systemPrompt || buildSystemPrompt(parsed),
          providerId: "",
          petEnabled: false,
          avatar: archColor ? { shape: fallbackAvatar.shape, color: archColor } : fallbackAvatar,
          createdAt: Date.now(),
        };
        let permBit = "";
        if (this.deps.consent) {
          const { recommendation, botPatch } = applyBotPermissionProfile({
            bot: nb,
            consent: this.deps.consent,
            env: {
              pluginIds: this.deps.plugins?.list().filter((p) => p.enabled).map((p) => p.id),
              mcpServers: this.deps.mcpManage?.list().map((s) => ({ id: s.id, name: s.name })),
              sharedSkills: this.deps.skills.list().filter((s) => s.enabled && !s.owner).map((s) => ({
                key: s.key,
                name: s.name,
                description: s.description,
                requires: s.requires,
              })),
            },
          });
          nb = {
            ...nb,
            ...(botPatch.disabledPlugins?.length ? { disabledPlugins: botPatch.disabledPlugins } : {}),
            ...(botPatch.disabledMcpServers?.length ? { disabledMcpServers: botPatch.disabledMcpServers } : {}),
            ...(botPatch.disabledSkills?.length ? { disabledSkills: botPatch.disabledSkills } : {}),
            ...(botPatch.computer ? { computer: botPatch.computer } : {}),
          };
          const modeText = recommendation.permissionMode === "auto" ? "安全自动" : "按需确认";
          permBit = `；已按「${recommendation.label}」自动配齐岗位权限（${modeText}）`;
        }
        store.saveBot(nb);
        const welcomeSid = seedBotWelcome(store, nb);
        this.deps.onBotCreated?.({ botId: nb.id, sessionId: welcomeSid });
        const tip = askedPet
          ? "。桌宠是独立娱乐层，建 bot 不会自动上台；请在 bot 详情打开「桌面宠物」，或对它说「出来」"
          : "";
        return changed("bots", `已创建 bot [${name}](app:bot/${encodeURIComponent(name)})${permBit}，侧栏已刷新；点开可见欢迎语与起步建议${tip}`);
      }
      case "app.createGroup": {
        if (!this.deps.groups) return { output: "群聊未启用" };
        const name = str("name");
        const raw = args.members;
        const names = (Array.isArray(raw) ? raw : String(raw ?? "").split(/[,，、\s]+/)).map((x) => String(x).trim()).filter(Boolean);
        const bots = store.listBots();
        const ids = names.map((n) => bots.find((b) => b.name === n)?.id ?? bots.find((b) => b.name.includes(n))?.id).filter((x): x is string => !!x);
        if (args.includeSelf !== false && !ids.includes(bot.id)) ids.unshift(bot.id);
        if (!name || ids.length < 2) return { output: "app.createGroup 需要 name 和至少 1 个其他成员（members: bot 名数组）" };
        const goal = str("goal");
        let g;
        try {
          g = this.deps.groups.create(name, bot.id, [...new Set(ids)]);
          if (goal) g = this.deps.groups.update(g.id, { settings: { goal, relay: true } }) ?? g;
        } catch (e) { return { output: `❌ ${e instanceof Error ? e.message : String(e)}` }; }
        const memberNames = g.members.map((id) => bots.find((b) => b.id === id)?.name).filter((n): n is string => !!n);
        seedGroupWelcome(store, g, memberNames);
        return changed("groups", `已创建群聊「${name}」，成员：${memberNames.join("、")}${goal ? "；已写入群目标与欢迎房" : "；已写入欢迎房"}`);
      }
      case "app.architectOrg": {
        const scenario = str("scenario") ?? str("prompt") ?? str("task") ?? str("desc") ?? "";
        if (!scenario) return { output: "app.architectOrg 需要 scenario（描述用户的任务或业务场景）" };
        this.deps.onOpenOrgArchitect?.({ scenario });
        const encodedScenario = encodeURIComponent(scenario).replace(/\(/g, "%28").replace(/\)/g, "%29");
        const link = `[打开 AI 组织架构师确认边界与调优](app:org/${encodedScenario})`;
        return {
          output: [
            `已为场景「${scenario}」唤起 AI 组织架构师工作台，正在由大模型按当前本机环境与场景实时生成多梯度部门与权限搭配（绝不静默改写现有编制，需用户确认边界后再一键落盘）。`,
            `请告知用户可在弹出的工作台中审阅多套搭配、确认职责红线与权限边界并继续用 AI 优化，也可点击 ${link} 随时重新打开。`,
          ].join("\n"),
        };
      }
      case "app.updateGroup": {
        const groups = this.deps.groups;
        if (!groups) return { output: "群聊未启用" };
        const g = groups.findByName(str("group") ?? str("name") ?? "");
        if (!g) return { output: `❌ 没有这个群聊。现有：${groups.list().map((x) => x.name).join("、") || "无"}` };
        const bots = store.listBots();
        const resolve = (raw: unknown) => (Array.isArray(raw) ? raw : String(raw ?? "").split(/[,，、\s]+/)).map((x) => String(x).trim()).filter(Boolean);
        const unknown: string[] = [];
        const idsOf = (names: string[]) => names.map((n) => {
          const id = bots.find((b) => b.name === n)?.id;
          if (!id) unknown.push(n);
          return id;
        }).filter((x): x is string => !!x);
        const add = idsOf(resolve(args.add));
        const remove = new Set(idsOf(resolve(args.remove)));
        if (unknown.length) return { output: `❌ 找不到 bot：${unknown.join("、")}。现有：${bots.map((b) => b.name).join("、")}` };
        const members = [...new Set([...g.members.filter((id) => !remove.has(id)), ...add])];
        if (members.length < 2) return { output: "❌ 群聊至少要留 2 个成员" };
        const rename = str("rename");
        try { groups.update(g.id, { members, ...(rename ? { name: rename } : {}) }); }
        catch (e) { return { output: `❌ ${e instanceof Error ? e.message : String(e)}` }; }
        const label = rename || g.name;
        return changed("groups", `已更新群聊 [${label}](app:group/${encodeURIComponent(label)})，现在的成员：${members.map((id) => bots.find((b) => b.id === id)?.name ?? id).join("、")}`);
      }
      case "skill.list":
        return {
          output: this.deps.skills.visibleTo(bot.id).map((x) => {
            const on = this.deps.skills.enabledFor(bot, x);
            return `- ${x.key}：${x.name}（${x.owner ? "私有" : "共享"}${on ? "" : "，对本 bot 关闭"}）${x.description}`;
          }).join("\n") || "（还没有技能）",
        };
      case "skill.get": {
        const sk = this.deps.skills.get(str("key") ?? "");
        if (!sk || (sk.owner && sk.owner !== bot.id)) return { output: "没有这个技能" };
        return { output: `名称：${sk.name}\n描述：${sk.description}\n指令：\n${sk.body}` };
      }
      case "skill.save": {
        const key = str("key");
        const prev = key ? this.deps.skills.get(key) : null;
        if (prev?.owner && prev.owner !== bot.id) return { output: "不能修改其他 bot 的私有技能" };
        const willShare = args.shared === true || (prev ? !prev.owner : false);
        const label = str("name") ?? prev?.name ?? "";
        if (willShare && !(await this.sharedSkillConsent(bot, `${prev ? "修改" : "新建"}共享技能「${label}」（所有 bot 都会用到）\n${(str("instructions") ?? str("body") ?? "").slice(0, 1500)}`))) {
          return { output: `❌ 用户没有批准${prev ? "修改" : "新建"}共享技能「${label}」；可以去掉 shared 建成只给你用的私有技能` };
        }
        try {
          const sk = this.deps.skills.save({
            // 新建时可带 key（如 appstore-copy）；已有则只能改原 key
            key: prev ? prev.key : key || undefined,
            name: str("name") ?? prev?.name ?? "",
            description: str("description") ?? prev?.description ?? "",
            body: str("instructions") ?? str("body") ?? prev?.body ?? "",
            owner: args.shared === true ? undefined : prev ? prev.owner : bot.id,
            enabled: true,
          });
          return changed("skills", `${prev ? "已更新" : "已创建"}技能 [${sk.name}](app:skill/${sk.key})（${sk.owner ? "仅你可用" : "所有 bot 共享"}${prev && !prev.enabled ? "，原来是停用的，已经启用" : ""}）`);
        } catch (e) {
          return { output: `❌ ${e instanceof Error ? e.message : String(e)}` };
        }
      }
      case "skill.update": {
        const sk = this.deps.skills.get(str("key") ?? "");
        if (!sk || (sk.owner && sk.owner !== bot.id)) return { output: "❌ 没有这个技能（用 skill.list 看 key），或它是别的 bot 的私有技能" };
        const list = (v: unknown) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);
        let body = sk.body;
        const missed: string[] = [];
        const replaced: string[] = [];
        for (const r of (Array.isArray(args.replace) ? args.replace : []) as { find?: string; with?: string }[]) {
          const find = String(r?.find ?? "");
          const at = find ? body.indexOf(find) : -1;
          if (at >= 0) { body = body.slice(0, at) + String(r?.with ?? "") + body.slice(at + find.length); replaced.push(String(r?.with ?? "")); }
          else if (find) missed.push(find.slice(0, 40));
        }
        const rules = list(args.append ?? args.rules).filter((rule) => !isDuplicateRule(rule, body, replaced));
        const skipped = list(args.append ?? args.rules).length - rules.length;
        if (rules.length) body = appendSkillRules(body, rules);
        if (body === sk.body && !str("name") && !str("description")) {
          return { output: `❌ 没有改动${missed.length ? `：replace 里这些原文没找到（${missed.join("；")}），先用 skill.get 看原文` : "：给 append（新规范）或 replace（[{find, with}] 改旧规则）"}` };
        }
        if (!sk.owner && !(await this.sharedSkillConsent(bot, `修改共享技能「${sk.name}」（所有 bot 都会受影响）\n${[...replaced.map((x) => `改成：${x}`), ...rules.map((x) => `新增：${x}`)].join("\n").slice(0, 1500)}`))) {
          return { output: `❌ 用户没有批准修改共享技能「${sk.name}」` };
        }
        // 停用的技能不会进技能清单，写进去的规范不会生效，所以写规范时一并启用
        const saved = this.deps.skills.save({ key: sk.key, name: str("name") ?? sk.name, description: str("description") ?? sk.description, body, owner: sk.owner, enabled: true });
        const summary = [
          sk.enabled ? "" : "这个技能原来是停用的，已经启用",
          replaced.length ? `改了 ${replaced.length} 处旧规则` : "",
          rules.length ? `新增 ${rules.length} 条规范` : "",
          skipped ? `${skipped} 条和已有内容重复没再追加` : "",
          missed.length ? `这些原文没找到没改：${missed.join("；")}` : "",
        ].filter(Boolean).join("，");
        return changed("skills", `已写进技能 [${saved.name}](app:skill/${saved.key})${summary ? `：${summary}` : ""}\n现在的指令：\n${saved.body.slice(0, 1500)}`);
      }
      case "skill.delete": {
        const sk = this.deps.skills.get(str("key") ?? "");
        if (!sk) return { output: "没有这个技能" };
        if (sk.owner !== bot.id) return { output: "只能删除你自己的私有技能，共享技能请让用户在技能管理里删" };
        this.deps.skills.delete(sk.key);
        return changed("skills", `已删除技能「${sk.name}」`);
      }
    }
    return { output: `未知工具 ${tool}` };
  }

  /** memory.* 的 bot 参数：默认自己；可点名写给 / 改 / 列其他 bot */
  private resolveMemoryBot(self: Bot, args: Record<string, unknown>): { bot: Bot } | { error: string } {
    const q = String(args.bot ?? args.name ?? args.to ?? "").trim();
    if (!q || /^(我|自己|me|self)$/i.test(q)) return { bot: self };
    const bots = this.deps.store.listBots();
    const hit = bots.find((b) => b.name === q) ?? bots.find((b) => b.name.includes(q) || b.id === q);
    if (!hit) return { error: `❌ 找不到 bot「${q}」。可选：${bots.map((b) => b.name).join("、")}` };
    return { bot: hit };
  }

  private async executeBuiltin(bot: Bot, t: ToolInvocation, originalText: string, depth = 0, sessionId?: string, turn?: TurnCtx): Promise<ToolOutcome> {
    const args = t.args ?? {};
    if (t.tool === "webhook.list" || t.tool === "webhook.add" || t.tool === "webhook.remove" || t.tool === "webhook.post") {
      if (!this.deps.connectors) return { output: "出站 Webhook 未启用" };
      if (t.tool === "webhook.list") {
        const list = this.deps.connectors.listWebhooks();
        if (!list.length) {
          return {
            output: [
              "还没有登记出站 Webhook。",
              "两条路别混：",
              "1) 出站（本软件 POST 到你的 URL）：告诉我名称和 https 地址，我用 webhook.add；或打开 [Connect · Webhook](app:settings/vault)。",
              "2) 入站（外系统触发本 bot）：用 task.create 建例行并设 webhook:true，再到例行面板点 🪝 复制触发 URL（需先开 Connect → 入站网关）。",
            ].join("\n"),
          };
        }
        return {
          output: `${list.map((w) => `- ${w.name}（id=${w.id}）→ ${w.url}`).join("\n")}\n发内容用 webhook.post；管理也可用 [Connect · Webhook](app:settings/vault)。`,
        };
      }
      if (t.tool === "webhook.add") {
        const name = String(args.name ?? args.title ?? "").trim();
        const url = String(args.url ?? args.endpoint ?? "").trim();
        if (!name || !url) return { output: "❌ webhook.add 需要 name 和 url。若用户要的是「外系统触发我」，改用 task.create + webhook:true。" };
        let headers: Record<string, string> | undefined;
        const rawH = args.headers ?? args.header;
        if (rawH && typeof rawH === "object" && !Array.isArray(rawH)) {
          headers = {};
          for (const [k, v] of Object.entries(rawH as Record<string, unknown>)) headers[k] = String(v);
        } else if (typeof rawH === "string" && rawH.trim()) {
          try {
            const j = JSON.parse(rawH) as Record<string, unknown>;
            headers = {};
            for (const [k, v] of Object.entries(j)) headers[k] = String(v);
          } catch {
            return { output: "❌ headers 需为对象或 JSON 对象字符串" };
          }
        }
        try {
          if (await isPrivateHost(new URL(url).hostname)) {
            const ok = this.deps.consent
              ? (await this.deps.consent.request(bot.id, "net:local", `登记本机 / 局域网出站 Webhook：\n${url}`, {
                onceOnly: true,
                reasons: ["之后 webhook.post 可能打到内网"],
              })).granted
              : false;
            if (!ok) return { output: "❌ 用户未允许登记本机 / 局域网 Webhook" };
          }
        } catch {
          return { output: "❌ url 无效，需 http(s)://…" };
        }
        if (this.deps.consent) {
          const ok = (await this.deps.consent.request(bot.id, "webhook:out", `登记出站 Webhook「${name}」\n${url}`, {
            reasons: ["写入本机 Connect 目录，之后可用 webhook.post 发内容"],
          })).granted;
          if (!ok) return { output: "❌ 用户拒绝登记出站 Webhook" };
        }
        try {
          const w = this.deps.connectors.upsertWebhook({
            name,
            url,
            note: args.note != null ? String(args.note) : undefined,
            headers,
          });
          this.deps.onAppChanged?.("vault");
          this.deps.audit?.append({
            botId: bot.id,
            cap: "webhook:out",
            action: "webhook.add",
            args: `${w.name} ${w.url}`.slice(0, 200),
            granted: true,
            ok: true,
            detail: w.id,
          });
          return {
            output: `已登记出站 Webhook「${w.name}」（id=${w.id}）→ ${w.url}。可用 webhook.post to="${w.name}" 试发。查看：[Connect · Webhook](app:settings/vault)`,
          };
        } catch (e) {
          return { output: `❌ ${e instanceof Error ? e.message : String(e)}` };
        }
      }
      if (t.tool === "webhook.remove") {
        const key = String(args.name ?? args.id ?? args.to ?? "").trim();
        if (!key) return { output: "❌ webhook.remove 需要 name 或 id" };
        const w = this.deps.connectors.findWebhook(key);
        if (!w) return { output: `❌ 找不到 Webhook「${key}」。先 webhook.list。` };
        if (this.deps.consent) {
          const ok = (await this.deps.consent.request(bot.id, "webhook:out", `移除出站 Webhook「${w.name}」\n${w.url}`)).granted;
          if (!ok) return { output: "❌ 用户拒绝移除 Webhook" };
        }
        this.deps.connectors.removeWebhook(w.id);
        this.deps.onAppChanged?.("vault");
        this.deps.audit?.append({
          botId: bot.id,
          cap: "webhook:out",
          action: "webhook.remove",
          args: `${w.name} ${w.id}`.slice(0, 200),
          granted: true,
          ok: true,
        });
        return { output: `已移除出站 Webhook「${w.name}」。` };
      }
      const to = String(args.to ?? args.name ?? args.id ?? "").trim();
      if (!to) return { output: "❌ webhook.post 需要 to（名称或 id）" };
      const w = this.deps.connectors.findWebhook(to);
      if (!w) return { output: `❌ 找不到 Webhook「${to}」。先 webhook.list；没有则用 webhook.add 登记。` };
      let allowPrivate = false;
      try {
        if (await isPrivateHost(new URL(w.url).hostname)) {
          const ok = this.deps.consent
            ? (await this.deps.consent.request(bot.id, "net:local", `出站 Webhook 打到本机 / 局域网：\n${w.url}`)).granted
            : false;
          if (!ok) return { output: "❌ 用户未允许向本机 / 局域网发 Webhook" };
          allowPrivate = true;
        }
      } catch { /* url 校验交给 postWebhook */ }
      if (this.deps.consent) {
        const ok = (await this.deps.consent.request(bot.id, "webhook:out", `POST 到出站 Webhook「${w.name}」\n${w.url}`, {
          reasons: ["会把本轮内容发到你配置的 HTTP 端点"],
        })).granted;
        if (!ok) return { output: "❌ 用户拒绝出站 Webhook" };
      }
      const fillSecrets = (h: Record<string, string>) => {
        if (!this.deps.secrets) return h;
        const filled = this.deps.secrets.fill({ ...h }, bot.id);
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(filled.args)) out[k] = String(v);
        return out;
      };
      const startedAt = Date.now();
      const r = await this.deps.connectors.postWebhook(to, args.body ?? args.payload ?? {}, {
        fillSecrets,
        allowPrivate,
        signal: turn?.signal,
      });
      this.deps.audit?.append({
        botId: bot.id,
        cap: "webhook:out",
        action: "webhook.post",
        args: `${w.name} ${w.url}`.slice(0, 200),
        granted: true,
        ok: r.ok,
        latencyMs: Date.now() - startedAt,
        detail: r.ok ? `HTTP ${r.status}` : ("error" in r ? r.error : "failed"),
      });
      if (!r.ok) return { output: `❌ ${r.error}` };
      return { output: `已 POST 到「${r.name}」（HTTP ${r.status}）${r.body ? `\n响应：${r.body.slice(0, 500)}` : ""}` };
    }
    if (t.tool === "mcp.list" || t.tool === "mcp.add" || t.tool === "mcp.remove") {
      if (!this.deps.mcpManage) return { output: "MCP 管理未启用" };
      if (t.tool === "mcp.list") {
        const sync = this.deps.mcpManage.resync ? await this.deps.mcpManage.resync() : null;
        if (sync?.reloaded) this.deps.onAppChanged?.("mcp");
        const list = this.deps.mcpManage.list();
        if (!list.length) return { output: "还没有接入 MCP server。用 mcp.add 安装，例如 command: `npx -y mcp-git`。查看 / 手工改：[MCP 工具](app:settings/mcp)" };
        const lines = list.map((s) => `- ${s.name}（id=${s.id}）${s.error ? ` ✕ ${s.error}` : ` · ${s.tools} 个工具`} · ${s.url ?? [s.command, ...(s.args ?? [])].filter(Boolean).join(" ")}`);
        const note = sync?.reloaded ? `\n（已从磁盘配置热加载，现共 ${sync.count} 个）` : "";
        return { output: `已接入 ${list.length} 个 MCP：\n${lines.join("\n")}\n调用某个工具用 mcp:<id>/<工具名>；管理面板：[MCP 工具](app:settings/mcp)${note}` };
      }
      if (t.tool === "mcp.remove") {
        const key = String(args.id ?? args.name ?? args.server ?? "").trim();
        if (!key) return { output: "❌ mcp.remove 需要 id 或 name" };
        if (this.deps.consent) {
          const ok = (await this.deps.consent.request(bot.id, "mcp:manage", `移除 MCP「${key}」`)).granted;
          if (!ok) return { output: "❌ 用户拒绝移除 MCP" };
        }
        const r = await this.deps.mcpManage.remove(key);
        if ("error" in r) return { output: `❌ ${r.error}` };
        this.deps.onAppChanged?.("mcp");
        return { output: `已移除 MCP「${r.removed}」。查看：[MCP 工具](app:settings/mcp)` };
      }
      const name = String(args.name ?? "").trim();
      const url = args.url != null ? String(args.url).trim() : "";
      const cmdRaw = String(args.command ?? args.cmd ?? "").trim();
      const idHint = String(args.id ?? "").trim();
      if (!name) return { output: "❌ mcp.add 需要 name" };
      if (!url && !cmdRaw && !args.args) return { output: "❌ mcp.add 需要 command（如 `npx -y mcp-git`）或 url" };
      if (url) {
        let u: URL;
        try { u = new URL(url); } catch { return { output: "❌ mcp.add url 无效" }; }
        if (!/^https?:$/.test(u.protocol)) return { output: "❌ MCP url 仅支持 http(s)" };
        if (await isPrivateHost(u.hostname)) {
          const ok = this.deps.consent
            ? (await this.deps.consent.request(bot.id, "net:local", `接入本机 / 局域网 MCP：\n${url}`, { onceOnly: true, reasons: ["可能探测内网服务"] })).granted
            : false;
          if (!ok) return { output: "❌ 用户未允许访问本机 / 局域网 MCP 地址" };
        }
      }
      let command: string | undefined;
      let cmdArgs: string[] | undefined;
      if (!url) {
        if (Array.isArray(args.args)) {
          command = cmdRaw || "npx";
          cmdArgs = args.args.map(String);
        } else {
          const parts = cmdRaw.match(/"[^"]*"|'[^']*'|\S+/g)?.map((x) => x.replace(/^["']|["']$/g, "")) ?? [];
          if (!parts.length) return { output: "❌ command 无效" };
          command = parts[0];
          cmdArgs = parts.slice(1);
        }
      }
      const stdioCheck = command ? checkMcpStdioCommand(command) : { ok: true as const, allowed: true };
      if (this.deps.consent) {
        const detail = url ? `URL ${url}` : `命令 ${[command, ...(cmdArgs ?? [])].filter(Boolean).join(" ")}`;
        const reasons = ["会写入本机配置并立即连接"];
        if (!url && !stdioCheck.allowed) {
          reasons.push(`启动命令「${command}」不在常用白名单（${MCP_STDIO_ALLOW.join(" / ")}）`, "请确认来源可信后再装");
        }
        const ok = (await this.deps.consent.request(bot.id, "mcp:manage", `安装 MCP「${name}」\n${detail}`, {
          onceOnly: !url && !stdioCheck.allowed,
          requiresStrongConsent: !url && !stdioCheck.allowed,
          reasons,
        })).granted;
        if (!ok) return { output: "❌ 用户拒绝安装 MCP" };
      } else if (!url && !stdioCheck.allowed) {
        return { output: `❌ 无授权中心时，MCP 启动命令仅允许：${MCP_STDIO_ALLOW.join("、")}。当前是「${command}」。` };
      }
      const r = await this.deps.mcpManage.add({ id: idHint || undefined, name, command, args: cmdArgs, url: url || undefined });
      this.deps.onAppChanged?.("mcp");
      if (r.error) return { output: `已写入配置，但连接失败：${r.error}\nid=${r.id}。检查命令后可用 mcp.remove 删掉重装。查看：[MCP 工具](app:settings/mcp)` };
      return { output: `已接入 MCP「${r.name}」（id=${r.id}），发现 ${r.tools} 个工具，立刻可用。调用示例：mcp:${r.id}/<工具名>。查看：[MCP 工具](app:settings/mcp)` };
    }
    if (t.tool === "task.create" || t.tool === "task.list" || t.tool === "task.delete") {
      if (!this.deps.tasks) return { output: "定时任务未启用" };
      // 增删走 Scheduler.onChange → app:changed，右栏定时任务列表会跟着刷
      const r = runTaskTool(this.deps.tasks, bot, t.tool, args, sessionId);
      if (t.tool !== "task.create" || !r.output.startsWith("已创建") || !this.deps.notifyCheck) return r;
      const ok = await this.deps.notifyCheck("⏰ 提醒已设好", r.output.replace(/^已创建(一次性|周期)任务/, "").slice(0, 80));
      return {
        ...r,
        output: ok ? r.output : `${r.output}\n⚠️ 系统通知现在弹不出来（macOS 没给本软件通知权限）。到点时提醒会发到这个聊天里。告诉用户这一点，并原样附上这个可点的链接让用户一键去开启：[去开启通知](app:settings/notifications)`,
      };
    }
    if (t.tool === "bot.list") {
      const secFilter = String(args.section ?? "").trim();
      if (secFilter) {
        const hit = resolveDepartmentTarget(this.deps.store.listBots(), secFilter);
        if (!hit) return { output: `（未找到名为「${secFilter}」的部门）\n${this.prompt.teamRoster(bot) || ""}`.trim() };
        const lines = hit.members.map(
          (b) => `- ${b.name}（${b.role || "成员"}${b.chiefOfStaff ? " · 部门主管" : ""}${b.isMaster ? " · 总主控" : ""}）`,
        );
        return { output: `部门【${hit.sectionName}】（共 ${hit.members.length} 人${hit.chief ? ` · 主管: ${hit.chief.name}` : ""}）：\n${lines.join("\n")}` };
      }
      return { output: this.prompt.teamRoster(bot) || "（暂无其他 bot）" };
    }
    if (t.tool === "opinion.second") {
      if (!sessionId) return { output: "❌ 第二意见需要在具体对话里调用。" };
      const originSid = sessionId;
      if (originSid.startsWith("group-") || originSid.startsWith("b2b-")) {
        return { output: "❌ 第二意见不能从群聊或 bot 间会话发起，请在单聊里调用。" };
      }
      const cur = this.deps.store.getSession(originSid);
      if (cur?.modelOverride || cur?.title?.includes("第二意见")) {
        return { output: "❌ 这条第二意见线程不能再开下一层第二意见。" };
      }
      const wantModel = String(args.model ?? args.modelId ?? "").trim();
      const wantProv = String(args.providerId ?? args.provider ?? "").trim();
      const providers = this.deps.providers.list().filter((p) => p.kind === "cli" || !!(p.apiKey && p.baseUrl));
      // 认 provider：id 精确 → model 名匹配
      let pick = wantProv ? providers.find((p) => p.id === wantProv) : undefined;
      if (!pick && wantModel) {
        pick = providers.find((p) => p.model === wantModel || p.id === wantModel)
          ?? providers.find((p) => (p.model ?? "").includes(wantModel) || wantModel.includes(p.model ?? ""));
      }
      // E4：不能默默换成当前 bot 的模型
      if (pick && pick.id === bot.providerId && (!wantModel || wantModel === (bot.model || pick.model))) {
        return { output: "❌ 第二意见需要另一个已接通的模型，不能用当前这条对话正在用的模型。" };
      }
      if (!pick) {
        const available = providers.map((p) => `${p.id}${p.model ? `（${p.model}）` : ""}`).join("、") || "（没有已接通的模型）";
        return { output: `❌ 目标模型未安装、未登录或不可用。已接通：${available}。不会改用当前模型悄悄完成。` };
      }
      const question = String(args.question ?? args.message ?? args.text ?? "").trim()
        || [...this.deps.store.listMessages(originSid)].reverse().find((m) => m.role === "user" && m.from === "user")?.content;
      const qText = typeof question === "string" ? question : contentText(question as any);
      if (!qText.trim()) return { output: "❌ opinion.second 需要 question，或当前对话里要有用户问题。" };
      const threadId = `s-opinion-${bot.id}-${Date.now()}`;
      this.deps.store.ensureSession(threadId, bot.id, `第二意见 · ${pick.model || pick.id}`);
      this.deps.store.patchSession(threadId, {
        modelOverride: { providerId: pick.id, model: pick.model || pick.id },
        userThread: true,
      });
      this.deps.store.addMessage({
        sessionId: originSid, from: "system", to: "user", role: "assistant",
        content: `已开第二意见线程（${pick.model || pick.id}）`,
        kind: "event", createdAt: Date.now(),
        meta: { runSessionId: threadId },
      });
      try {
        const twin = { ...bot, providerId: pick.id, model: pick.model || bot.model };
        const r = await this.handle(
          { bot: twin, from: "user", text: qText, sessionId: threadId, history: [] },
          { signal: turn?.signal, skipUserRecord: false, extraSystem: "你是第二意见：独立判断，简洁给出结论与理由。不要调用 opinion.second。" },
        );
        this.deps.store.addMessage({
          sessionId: originSid, from: "system", to: "user", role: "assistant",
          content: `第二意见（${pick.model || pick.id}）：${r.text.slice(0, 800)}`,
          kind: "event", createdAt: Date.now(),
          meta: { runSessionId: threadId },
        });
        return { output: `第二意见已写入当前对话，完整线程 id=${threadId}。摘要：${r.text.slice(0, 500)}` };
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        this.deps.store.addMessage({
          sessionId: originSid, from: "system", to: "user", role: "assistant",
          content: `第二意见失败：${err.slice(0, 200)}`,
          kind: "event", createdAt: Date.now(),
          meta: { runSessionId: threadId },
        });
        return { output: `❌ 第二意见失败：${err}` };
      }
    }
    if (t.tool === "bot.broadcast") {
      if (!this.deps.askBot) return { output: "bot 间通信未启用" };
      if (depth >= MAX_DELEGATION_DEPTH) return { output: `❌ 这一问已经转过 ${MAX_DELEGATION_DEPTH} 层了，不再继续并发咨询，请基于已有信息直接总结。` };
      const message = String(args.message ?? args.text ?? args.question ?? "").trim();
      if (!message) return { output: "❌ bot.broadcast 需要 message" };
      const contextStr = String(args.context ?? "").trim();
      const expectStr = String(args.expect ?? "").trim();
      const composed = [
        message,
        contextStr ? `\n\n【交接背景】\n${contextStr}` : "",
        expectStr ? `\n\n【期望输出】\n${expectStr}` : "",
      ].join("");
      const allPeers = this.deps.store.listBots().filter((b) => b.id !== bot.id && !b.hidden);
      const chain = turn?.callChain ?? [bot.id];
      const rawTargets = Array.isArray(args.targets) ? args.targets.map((x) => String(x).trim()).filter(Boolean) : [];
      const rawSections = Array.isArray(args.section)
        ? args.section.map((x) => String(x).trim()).filter(Boolean)
        : args.section
          ? [String(args.section).trim()].filter(Boolean)
          : [];
      const chosen: Bot[] = [];
      if (rawSections.length) {
        for (const secName of rawSections) {
          const dept = resolveDepartmentTarget(allPeers, secName, bot.id);
          if (dept) {
            for (const member of dept.members) {
              if (!chosen.some((x) => x.id === member.id) && !chain.includes(member.id)) chosen.push(member);
            }
          }
        }
      }
      if (rawTargets.length) {
        for (const name of rawTargets) {
          const hit = allPeers.find((b) => b.name === name) ?? allPeers.find((b) => b.name.includes(name) || name.includes(b.name));
          if (hit && !chosen.some((x) => x.id === hit.id) && !chain.includes(hit.id)) {
            chosen.push(hit);
            continue;
          }
          const dept = resolveDepartmentTarget(allPeers, name, bot.id);
          if (dept) {
            for (const member of dept.members) {
              if (!chosen.some((x) => x.id === member.id) && !chain.includes(member.id)) chosen.push(member);
            }
          }
        }
      } else if (!rawSections.length) {
        for (const b of allPeers) {
          if (!chain.includes(b.id)) chosen.push(b);
          if (chosen.length >= 5) break;
        }
      }
      if (!chosen.length) {
        return { output: `❌ 没有可并发咨询的目标 bot（现有其他成员：${allPeers.map((b) => b.name).join("、") || "无"}）` };
      }
      // 专岗按需激活物理门禁：并发咨询时自动过滤未命中 activationTags 的窄专岗（0ms 跳过）
      const activeContractForBroadcast = this.missions?.get(sessionId || "", bot.agentCwd) ?? null;
      const skippedSpecialists: string[] = [];
      const activeChosen: Bot[] = [];
      for (const peer of chosen) {
        const gate = checkSpecialistActivation(peer, composed, {
          contractGoal: activeContractForBroadcast?.goal,
          force: args.force === true,
        });
        if (!gate.allowed) {
          skippedSpecialists.push(`@${peer.name}`);
        } else {
          activeChosen.push(peer);
        }
      }
      if (!activeChosen.length) {
        return { output: `⏭️ 并发咨询目标均未命中专岗激活条件（已 0ms 跳过：${skippedSpecialists.join("、")}），如需强制咨询请传 force=true。` };
      }
      const nextChain = [...chain, bot.id].filter((id, i, arr) => arr.indexOf(id) === i);
      const isBroadcastFail = (out: string) =>
        /^(?:❌|🛑|⏱|⏹|找不到名为|bot 间通信未启用)/.test(out.trim()) ||
        /(?:^|回复：)\s*(?:（已取消）|（已停止）|（执行已停止)/.test(out.trim());
      const settled = await mapPool(activeChosen, 4, async (peer) => {
        const t0 = Date.now();
        try {
          const reply = await this.deps.askBot!(
            bot,
            peer.name,
            composed,
            depth + 1,
            sessionId,
            turn?.signal,
            nextChain,
            (note) => turn?.onToolProgress?.(`[@${peer.name}] ${note}`),
          );
          const failed = isBroadcastFail(reply);
          return { peer, ok: !failed, reply, ms: Date.now() - t0 };
        } catch (e) {
          return { peer, ok: false, reply: `❌ ${e instanceof Error ? e.message : String(e)}`, ms: Date.now() - t0 };
        }
      });
      const failedPeers = settled.filter((s) => !s.ok).map((s) => `@${s.peer.name}`);
      const okCount = settled.length - failedPeers.length;
      const sections = settled.map(({ peer, ok, reply, ms }) => {
        const dur = ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
        const clean = reply.replace(new RegExp(`^${peer.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} 回复：`), "").trim();
        const badge = ok ? "" : " · ⚠️ 中断/失败";
        return `### ${peer.name}${peer.role && peer.role !== peer.name ? `（${peer.role}）` : ""} · ${dur}${badge}\n${clean}`;
      });
      const headLine =
        okCount === 0
          ? `❌ 并发咨询全部失败或被中断（0/${settled.length} 成功）：`
          : failedPeers.length > 0
            ? `并发咨询部分完成（成功 ${okCount}/${settled.length}，中断/失败：${failedPeers.join("、")}）：`
            : `并发咨询完成（共 ${settled.length} 位成员）：`;
      const warnLine =
        failedPeers.length > 0
          ? `\n\n[⚠️ 系统强感知提醒：部门会诊中 ${failedPeers.join("、")} 未能成功交付/已中断，严禁假定其已通过或将对应步骤标为 done；请按需重派或如实告知用户。]`
          : "";
      const fullBroadcast = `${headLine}\n\n${sections.join("\n\n")}${warnLine}`;
      return { output: this.archiveLongHandoff(sessionId, "broadcast", fullBroadcast) };
    }
    if (t.tool === "bot.ask") {
      if (!this.deps.askBot) return { output: "bot 间通信未启用" };
      // 支持最高 4 层分级组织调度（总主控 → 部门主管 → 核心执行岗 → 辅助/核查岗），由下方 callChain 严格防环
      if (depth >= MAX_DELEGATION_DEPTH) return { output: `❌ 这一问已经转过 ${MAX_DELEGATION_DEPTH} 层了，不要再继续向下 bot.ask，请凭已有信息直接回答；需要用户拍板的写进回复里。` };
      const rawTarget = String(args.to ?? args.bot ?? args.name ?? "").trim();
      const message = String(args.message ?? args.text ?? args.question ?? "");
      if (!rawTarget || !message) return { output: "❌ bot.ask 需要 to（bot 名或部门名）和 message" };
      const peers = this.deps.store.listBots().filter((b) => b.id !== bot.id);
      let hitTarget = peers.find((b) => b.name === rawTarget);
      let deptRouteNote = "";
      if (!hitTarget) {
        const deptHit = resolveDepartmentTarget(peers, rawTarget, bot.id);
        if (deptHit?.chief) {
          hitTarget = deptHit.chief;
          deptRouteNote = `（按部门「${deptHit.sectionName}」自动路由至主管 @${hitTarget.name}）\n`;
        } else {
          hitTarget = peers.find((b) => b.name.includes(rawTarget) || rawTarget.includes(b.name));
        }
      }
      const target = hitTarget ? hitTarget.name : rawTarget;
      // 真实环检测：拦截 A → B → A 或 A → B → C → A 循环委派
      const chain = turn?.callChain ?? [bot.id];
      if (hitTarget && chain.includes(hitTarget.id)) {
        const chainNames = chain.map((id) => this.deps.store.getBot(id)?.name ?? id).join(" → ");
        return { output: `❌ 检测到 Bot 间循环委派（${chainNames} → ${hitTarget.name}），已自动拦截，请直接整合已有信息回复。` };
      }
      const contextStr = String(args.context ?? "").trim();
      const expectStr = String(args.expect ?? "").trim();
      const composed = [
        message,
        contextStr ? `\n\n【交接背景】\n${contextStr}` : "",
        expectStr ? `\n\n【期望输出】\n${expectStr}` : "",
      ].join("");
      // 专岗按需激活物理门禁：未命中 activationTags 时 0ms 跳过，彻底根除无关专员空转 8 分钟
      if (hitTarget) {
        const activeContract = this.missions?.get(sessionId || "", bot.agentCwd) ?? null;
        const gate = checkSpecialistActivation(hitTarget, composed, {
          contractGoal: activeContract?.goal,
          force: args.force === true,
        });
        if (!gate.allowed && gate.reason) {
          this.ensureBotTel(hitTarget.id).specialistSkips += 1;
          return { output: gate.reason };
        }
      }
      const askKey = `${bot.id}\0${target}\0${composed}`;
      const hit = this.recentAsks.get(askKey);
      const now = Date.now();
      // 原文完全相同才复用成功结果；软失败（找不到人等）不缓存，避免修好后仍吃旧错
      if (hit && now - hit.at < 90_000) {
        return { output: `（与刚才问过的相同，直接复用上一次回复）\n${deptRouteNote}${hit.output}` };
      }
      const pending = this.inflightAsks.get(askKey);
      if (pending) {
        try {
          const output = await pending;
          return { output: `（与刚才问过的相同，直接复用上一次回复）\n${deptRouteNote}${output}` };
        } catch (e) {
          return { output: `❌ 询问 ${target} 失败：${e instanceof Error ? e.message : String(e)}` };
        }
      }
      // 软失败/取消/超时绝不缓存，并向主控注入明确感知提醒，防止主控忽略中断或误标 done
      const askFailed = (out: string) =>
        /^(?:❌|🛑|⏱|⏹|找不到名为|bot 间通信未启用)/.test(out.trim()) ||
        /(?:^|回复：)\s*(?:（已取消）|（已停止）|（执行已停止)/.test(out.trim());
      const nextChain = [...chain, bot.id].filter((id, i, arr) => arr.indexOf(id) === i);
      const childB2bSid = hitTarget ? `b2b-${bot.id}-${hitTarget.id}` : null;
      const beforeChildRoi = childB2bSid ? this.getSessionRoi(childB2bSid) : null;
      const run = (async () => {
        const rawOut = await this.deps.askBot!(
          bot,
          target,
          composed,
          depth + 1,
          sessionId,
          turn?.signal,
          nextChain,
          turn?.onToolProgress,
        );
        // 全树穿透 ROI 汇总：把子执行岗本次产生的真实产出时长与调用数汇总进父会话，彻底消除“总控委派显得 ROI 偏低”失真
        if (childB2bSid && sessionId && beforeChildRoi) {
          const afterChildRoi = this.getSessionRoi(childB2bSid);
          const deltaProdMs = Math.max(0, afterChildRoi.productiveMs - beforeChildRoi.productiveMs);
          const deltaProdCalls = Math.max(0, afterChildRoi.productiveCalls - beforeChildRoi.productiveCalls);
          if (deltaProdMs > 0 || deltaProdCalls > 0) {
            this.getOrCreateRoiTracker(sessionId).recordChildRollup({
              productiveMs: deltaProdMs,
              productiveCalls: deltaProdCalls,
            });
          }
          if (hitTarget) {
            const bt = this.ensureBotTel(hitTarget.id);
            bt.productiveMs += deltaProdMs;
            bt.productiveCalls += deltaProdCalls;
          }
        }
        if (askFailed(rawOut)) {
          const normalized = rawOut.trim().startsWith("❌") ? rawOut.trim() : `❌ ${rawOut.trim()}`;
          return `${normalized}\n[⚠️ 系统强感知提醒：对 @${target} 的本次委派已中断/未成功交付，严禁假定其已完成或将对应进度步骤标为 done；请按需拆小任务重派、换人执行，或如实告知用户。]`;
        }
        this.recentAsks.set(askKey, { at: Date.now(), output: rawOut });
        if (this.recentAsks.size > 64) {
          const oldest = [...this.recentAsks.entries()].sort((a, b) => a[1].at - b[1].at)[0]?.[0];
          if (oldest) this.recentAsks.delete(oldest);
        }
        return rawOut;
      })();
      this.inflightAsks.set(askKey, run);
      try {
        const output = await run;
        // 失败/中断前缀（❌）必须在字符串最开头，避免 deptRouteNote 顶在前面导致状态判定失效
        if (deptRouteNote && output.trimStart().startsWith("❌")) {
          return { output: `❌ ${deptRouteNote.trim()}\n${output.replace(/^❌\s*/, "")}` };
        }
        const combined = `${deptRouteNote}${output}`;
        return { output: this.archiveLongHandoff(sessionId, target, combined) };
      } catch (e) {
        return {
          output: `❌ 询问 ${target} 失败：${e instanceof Error ? e.message : String(e)}\n[⚠️ 系统强感知提醒：对 @${target} 的本次委派已中断/异常终止，严禁假定其已完成或将对应进度步骤标为 done；请按需拆小任务重派、换人执行，或如实告知用户。]`,
        };
      } finally {
        this.inflightAsks.delete(askKey);
      }
    }
    if ([
      "fs.read", "fs.write", "fs.edit", "fs.list", "fs.glob", "fs.search", "fs.mkdir", "fs.delete",
      "bash.run", "web.fetch", "notify",
      "macos.notes", "macos.reminders", "macos.calendar", "macos.shortcuts", "macos.mail", "macos.spotlight",
    ].includes(t.tool)) {
      if (!this.deps.executor) return { output: `工具 ${t.tool} 未启用（executor 未注入）` };
      if (t.tool.startsWith("macos.")) {
        const modId = t.tool.replace(".", "_");
        const enabledMods = (this.deps.store.readConfig() as Record<string, unknown> | undefined)?.macosNativeModules;
        const isDisabled = Array.isArray(enabledMods)
          ? !enabledMods.includes(modId)
          : enabledMods && typeof enabledMods === "object"
            ? (enabledMods as Record<string, unknown>)[modId] === false
            : false;
        if (isDisabled) {
          return { output: `❌ 原生能力 ${t.tool} 当前已停用，请在「能力中心 → 全域应用集成」中启用后再试。` };
        }
        const macAction = String(args.action || "list").trim().toLowerCase();
        const isMutatingMacAction =
          (t.tool === "macos.shortcuts" && macAction === "run") ||
          ["create", "complete", "draft"].includes(macAction);
        if (isMutatingMacAction && this.deps.consent) {
          if (this.deps.consent.commandRule(bot.id, t.tool) === "deny") {
            this.deps.audit?.append({ botId: bot.id, cap: "apple", action: `${t.tool}:${macAction}`, args: JSON.stringify(args).slice(0, 240), granted: false, ok: false, detail: "权限规则禁止" });
            return { output: `❌ ${t.tool} 已被权限规则禁止` };
          }
          const isShortcutRun = t.tool === "macos.shortcuts" && macAction === "run";
          const targetDesc = String(args.name || args.title || args.to || macAction).slice(0, 120);
          const gate = await this.deps.consent.request(
            bot.id,
            "apple",
            `调用 macOS 原生应用 ${t.tool}（${macAction}）：${targetDesc}`,
            {
              unattended: !!turn?.unattended,
              tool: t.tool,
              args,
              ...(isShortcutRun
                ? { onceOnly: true, requiresStrongConsent: true, reasons: ["快捷指令可执行任意本地自动化流程，请确认名称与输入"] }
                : {}),
            },
          );
          this.deps.audit?.append({
            botId: bot.id,
            cap: "apple",
            action: `${t.tool}:${macAction}`,
            args: JSON.stringify(args).slice(0, 240),
            granted: gate.granted,
            ok: gate.granted,
          });
          if (!gate.granted) return { output: `❌ 用户拒绝执行 ${t.tool}（${macAction}）` };
        }
      }
      if (t.tool === "notify" && this.deps.consent) {
        if (this.deps.consent.commandRule(bot.id, "notify") === "deny") {
          return { output: "❌ 系统通知已被权限规则禁止" };
        }
        const summary = this.deps.consent.actionSummary("notify", String(args.title ?? ""), args);
        if (this.deps.consent.matchActionRule(summary)?.decision === "ask_first") {
          const gate = await this.deps.consent.request(
            bot.id,
            "notify",
            `发送系统通知：${String(args.title ?? "通知")} — ${String(args.body ?? "").slice(0, 80)}`,
            { unattended: !!turn?.unattended, tool: "notify", args },
          );
          if (!gate.granted) return { output: "❌ 用户拒绝发送系统通知" };
        }
      }
      const projectRoot = this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim();
      const browseRoots = [...new Set([...codingDirList(bot), ...(projectRoot ? [projectRoot] : [])])];
      const extraRoots = t.tool === "bash.run" ? browseRoots : [];
      let writeRoots: string[] | undefined;
      let externalWriteRoot: string | null = null;
      if (t.tool === "fs.write" || t.tool === "fs.edit" || t.tool === "fs.mkdir" || t.tool === "fs.delete") {
        const kind = t.tool === "fs.delete" ? "delete" : t.tool === "fs.mkdir" ? "mkdir" : "write";
        const pathStr = String(args.path ?? "");
        const abs = this.resolveWriteAbs(pathStr);
        const inOwnWs = abs ? this.pathInWorkspace(bot, abs) : false;
        const gate = await this.ensureFsWriteAccess(bot, pathStr, !!turn?.unattended, kind, sessionId);
        if ("error" in gate) return { output: gate.error };
        writeRoots = gate.writeRoots;
        if (!inOwnWs && writeRoots?.[0]) {
          externalWriteRoot = writeRoots[0];
        }
      }
      // glob/search 默认落到工程根，少让模型瞎扫家目录
      const runArgs: Record<string, unknown> = {
        ...args,
        botId: bot.id,
        sessionId,
        extraRoots,
        ...(writeRoots ? { writeRoots } : {}),
        ...(t.tool === "bash.run" && turn?.onToolProgress ? { onProgress: turn.onToolProgress } : {}),
        signal: turn?.signal,
        unattended: !!turn?.unattended,
      };
      if (t.tool === "bash.run" && !String(args.cwd ?? "").trim()) {
        const defaultShellCwd = projectRoot || codingDirList(bot)[0];
        if (defaultShellCwd && existsSync(defaultShellCwd)) {
          runArgs.cwd = defaultShellCwd;
        }
      }
      if ((t.tool === "fs.glob" || t.tool === "fs.search") && !String(args.path ?? args.cwd ?? args.root ?? "").trim()) {
        const fallback = projectRoot || codingDirList(bot)[0] || this.workspaceOf(bot);
        if (fallback) runArgs.path = fallback;
      }
      if (externalWriteRoot) {
        const lease = await this.acquireCwdLease(externalWriteRoot, bot.id, turn, Number(args.lockWaitMs ?? 60_000));
        if (!lease.ok) return { output: lease.output };
        try {
          const r = await this.deps.executor.run(t.tool, runArgs);
          return {
            output: r.ok && (t.tool === "fs.read" || t.tool === "web.fetch") ? untrusted(String(args.path ?? args.url ?? ""), r.output) : r.output,
            ...(r.checkpoint ? { checkpoint: r.checkpoint } : {}),
          };
        } finally {
          lease.release();
        }
      }
      const r = await this.deps.executor.run(t.tool, runArgs);
      return {
        output: r.ok && (t.tool === "fs.read" || t.tool === "web.fetch") ? untrusted(String(args.path ?? args.url ?? ""), r.output) : r.output,
        ...(r.checkpoint ? { checkpoint: r.checkpoint } : {}),
      };
    }
    if (t.tool === "remember" || t.tool === "memory.add") {
      const content = String(args.content ?? args.text ?? "").trim();
      if (!content) return { output: "❌ memory.add 需要 content" };
      const asked = (["rule", "fact", "note"] as const).find((k) => k === args.kind) ?? "fact";
      // 「以后称呼我…」「回答都用…」是对 bot 的要求：存成规范才会常驻，存成事实会被新事实挤掉
      const kind = asked === "fact" && looksLikeRule(content) ? "rule" : asked;
      const shared = args.scope === "all" || args.scope === "global";
      const isSectionScope = args.scope === "section" || Boolean(String(args.section ?? "").trim());
      if (isSectionScope && !shared) {
        const secName = String(args.section ?? "").trim() || sectionOf(bot);
        if (!secName) {
          return { output: "❌ 当前智能体未归属任何部门，写入部门共享黑板请显式指定 section 参数（如 section:\"研发工程部\"）。" };
        }
        const entry = this.deps.memory.add(bot.id, {
          kind,
          content,
          tags: args.tags ? String(args.tags).split(",").map((s) => s.trim()) : undefined,
          source: "bot",
          namespace: `section:${secName}`,
        });
        return {
          output: `已写入部门「${secName}」共享黑板${kind === "rule" ? "（部门规范）" : ""}：${entry.content}\n查看 / 修改：${memoryLink(bot, kind, "section", secName)}`,
        };
      }
      const target = this.resolveMemoryBot(bot, args);
      if ("error" in target) return { output: target.error };
      const entry = this.deps.memory.add(target.bot.id, {
        kind,
        content,
        tags: args.tags ? String(args.tags).split(",").map((s) => s.trim()) : undefined,
        source: "bot",
        namespace: shared ? "global" : undefined,
      });
      const forWhom = shared ? "，所有 bot 共享" : target.bot.id !== bot.id ? `，写给 ${target.bot.name}` : "";
      return { output: `已记住${kind === "rule" ? "（规范）" : ""}${forWhom}：${entry.content}\n查看 / 修改：${memoryLink(target.bot, kind, shared)}` };
    }
    if (t.tool === "memory.list") {
      const kindRaw = String(args.kind ?? "").trim().toLowerCase();
      const kind = kindRaw === "rule" || kindRaw === "规范" ? "rule"
        : kindRaw === "fact" || kindRaw === "事实" ? "fact"
        : kindRaw || "";
      const label = (k: string) => (k === "rule" ? "规范" : k === "fact" ? "事实" : k);
      const isSectionScope = args.scope === "section" || Boolean(String(args.section ?? "").trim());
      if (isSectionScope) {
        const secName = String(args.section ?? "").trim() || sectionOf(bot);
        if (!secName) return { output: "❌ 当前智能体未归属任何部门，请传入 section 参数指定要查看的部门名。" };
        const entries = this.deps.memory.list(`section:${secName}`)
          .filter((e) => !kind || e.kind === kind)
          .filter((e) => e.kind === "rule" || e.kind === "fact" || e.kind === "note")
          .sort((a, b) => a.updatedAt - b.updatedAt);
        const link = memoryLink(bot, kind === "fact" ? "fact" : "rule", "section", secName);
        if (!entries.length) return { output: `部门「${secName}」共享${kind ? label(kind) : "黑板记忆"}：0 条\n查看：${link}` };
        const lines = entries.map((e, i) => `${i + 1}. [${label(e.kind)}] ${e.content}`);
        return { output: `部门「${secName}」共享${kind ? label(kind) : "黑板记忆"}，共 ${entries.length} 条：\n${lines.join("\n")}\n查看 / 修改：${link}` };
      }
      const target = this.resolveMemoryBot(bot, args);
      if ("error" in target) return { output: target.error };
      const entries = this.deps.memory.list(`bot:${target.bot.id}`)
        .filter((e) => !kind || e.kind === kind)
        .filter((e) => e.kind === "rule" || e.kind === "fact" || e.kind === "note")
        .sort((a, b) => a.updatedAt - b.updatedAt);
      const link = memoryLink(target.bot, kind === "fact" ? "fact" : "rule");
      if (!entries.length) {
        return { output: `${target.bot.name} 的${kind ? label(kind) : "记忆"}：0 条\n查看：${link}` };
      }
      const lines = entries.map((e, i) => `${i + 1}. [${label(e.kind)}] ${e.content}`);
      return { output: `${target.bot.name} 的${kind ? label(kind) : "记忆"}，共 ${entries.length} 条：\n${lines.join("\n")}\n查看 / 修改：${link}` };
    }
    if (t.tool === "memory.update" || t.tool === "memory.forget") {
      const match = String(args.match ?? args.find ?? args.old ?? "").trim();
      if (!match) return { output: `❌ ${t.tool} 需要 match（原文里的几个字）` };
      const shared = args.scope === "all" || args.scope === "global";
      const isSectionScope = !shared && (args.scope === "section" || Boolean(String(args.section ?? "").trim()));
      const secName = isSectionScope ? (String(args.section ?? "").trim() || sectionOf(bot)) : "";
      if (isSectionScope && !secName) {
        return { output: `❌ ${t.tool} 操作部门共享记忆时请传入 section 参数` };
      }
      const target = isSectionScope ? { bot } : this.resolveMemoryBot(bot, args);
      if ("error" in target) return { output: target.error };
      const ns = shared ? "global" : isSectionScope ? `section:${secName}` : `bot:${target.bot.id}`;
      const hits = this.deps.memory.list(ns).filter((e) => e.content.includes(match));
      const whereLabel = shared ? "全局" : isSectionScope ? `部门「${secName}」共享` : target.bot.id !== bot.id ? `${target.bot.name} 的` : "";
      if (!hits.length) return { output: `❌ 没找到包含「${match}」的${whereLabel}记忆，先看【规范存放位置】里的原文再定位` };
      if (hits.length > 1) return { output: `❌ 有 ${hits.length} 条都包含「${match}」，match 再写具体一点：\n${hits.slice(0, 8).map((h) => `- ${h.content}`).join("\n")}` };
      const [hit] = hits;
      const link = isSectionScope ? memoryLink(bot, hit.kind, "section", secName) : memoryLink(target.bot, hit.kind, shared);
      if (t.tool === "memory.forget") {
        this.deps.memory.delete(ns, hit.id);
        return { output: `已删除：${hit.content}\n查看：${link}` };
      }
      const content = String(args.content ?? args.with ?? "").trim();
      if (!content) return { output: "❌ memory.update 需要 content" };
      this.deps.memory.update(ns, hit.id, content);
      return { output: `已修改：${hit.content} → ${content}\n查看 / 修改：${link}` };
    }
    if (t.tool === "plan.update" || t.tool === "todo.write") {
      const rawSteps = extractTodoStepsInput(args);
      const VERIFY_STEP_RE = /(?:编译|构建|测试|验收|审阅|自检|红队|build|test|verify|review|qa)/i;
      const blockedTitles: string[] = [];
      // 验证硬门禁：若本轮存在未修复的构建/测试/验证失败，禁止模型虚标编译/测试/验收步骤为 done
      const guardedSteps = rawSteps.map((s) => {
        const stepTitle = String(s.title ?? "").trim();
        if (turn?.verifyFailure && s.status === "done" && stepTitle && VERIFY_STEP_RE.test(stepTitle)) {
          blockedTitles.push(stepTitle);
          return {
            ...s,
            status: "in_progress" as const,
            note: `⚠️ 验证门禁拦截（最近一次 ${turn.verifyFailure.tool} 失败尚未修绿，禁止标为 done）`,
          };
        }
        return s;
      });
      const sid = sessionId || turn?.sessionId || "default";
      const plan = this.todoLedger.upsert(sid, bot.id, {
        title: args.title ? String(args.title) : undefined,
        steps: guardedSteps,
      });
      if (!plan.steps.length) return { output: `❌ ${t.tool} 需要非空的 steps 数组（每项至少包含 title 和 status）` };
      // 将规范化后的账本结构同步回工具卡参数，避免前端卡片因模型传错键名而显示 0/0
      t.args = {
        ...(t.args ?? {}),
        ...(plan.title ? { title: plan.title } : {}),
        steps: plan.steps,
      };
      if (sessionId) {
        this.deps.onPlanUpdate?.({
          sessionId,
          botId: bot.id,
          title: plan.title,
          steps: plan.steps.map((s) => ({ title: s.title, status: s.status })),
        });
      }
      const gateWarn = blockedTitles.length
        ? `\n\n[⚠️ 验证门禁拦截：步骤「${blockedTitles.join("、")}」已自动降回 in_progress，因本轮最近一次 ${turn?.verifyFailure?.tool} 失败（${turn?.verifyFailure?.snippet}）。必须先修复并重新验证通过后才可标为 done。]`
        : "";
      return { output: `${this.todoLedger.formatSummaryOutput(plan)}${gateWarn}` };
    }
    if (t.tool === "todo.read") {
      const sid = sessionId || turn?.sessionId || "default";
      const plan = this.todoLedger.get(sid);
      if (!plan || !plan.steps.length) return { output: "当前会话暂无活动的结构化进度账本（可用 todo.write 创建）。" };
      return { output: this.todoLedger.formatSummaryOutput(plan) };
    }
    if (t.tool === "subagent.spawn") {
      const modeRaw = String(args.mode ?? "explore").trim() as SubagentMode;
      const spec: SubagentTaskSpec = {
        title: args.title ? String(args.title) : undefined,
        mode: modeRaw,
        task: String(args.task ?? args.prompt ?? args.message ?? ""),
        cwd: args.cwd ? String(args.cwd) : undefined,
        cli: args.cli ? String(args.cli) : undefined,
        isolateWorktree: args.isolateWorktree === true,
        autoMerge: typeof args.autoMerge === "boolean" ? args.autoMerge : undefined,
        command: args.command ? String(args.command) : undefined,
      };
      const subTurn: TurnCtx = { ...(turn ?? {}), sources: turn?.sources ?? [], sessionId };
      const res = await this.subagents.spawnOne(bot, spec, subTurn);
      return { output: `${res.ok ? "" : "❌ "}${this.subagents.formatSingleReport(res)}` };
    }
    if (t.tool === "subagent.parallel") {
      const rawTasks = Array.isArray(args.tasks) ? args.tasks : [];
      const batchAutoMerge = typeof args.autoMerge === "boolean" ? args.autoMerge : undefined;
      const specs: SubagentTaskSpec[] = rawTasks.map((item: any, idx: number) => ({
        id: item?.id ? String(item.id) : `p-${idx + 1}`,
        title: item?.title ? String(item.title) : undefined,
        mode: (["explore", "cli_worker", "verify", "oracle"].includes(String(item?.mode)) ? String(item.mode) : "explore") as SubagentMode,
        task: String(item?.task ?? item?.prompt ?? ""),
        cwd: item?.cwd ? String(item.cwd) : undefined,
        cli: item?.cli ? String(item.cli) : undefined,
        isolateWorktree: item?.isolateWorktree === true ? true : undefined,
        autoMerge: typeof item?.autoMerge === "boolean" ? item.autoMerge : batchAutoMerge,
        command: item?.command ? String(item.command) : undefined,
      }));
      const subTurn: TurnCtx = { ...(turn ?? {}), sources: turn?.sources ?? [], sessionId };
      const batch = await this.subagents.spawnParallel(bot, specs, subTurn);
      return { output: `${batch.ok ? "" : "❌ "}${batch.formatted}` };
    }
    if (t.tool === "worktree.list" || t.tool === "worktree.merge" || t.tool === "worktree.discard") {
      const projectRoot = this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim();
      const repoRaw = resolveCwdInput(
        { cwd: args.repoPath ?? args.cwd },
        { projectRoot, agentCwd: bot.agentCwd },
      );
      if (!repoRaw) return { output: "❌ 需要提供 repoPath（Git 主仓库绝对路径）或先绑定工程目录。" };
      const harnessHome = this.deps.harnessHome || (this.deps.workspaceRoot ? join(this.deps.workspaceRoot, "..") : undefined);
      let repoPath: string;
      try {
        repoPath = resolveAgentCwd(repoRaw, { harnessHome, autoCreate: false });
      } catch (e) {
        return { output: `❌ ${e instanceof Error ? e.message : String(e)}` };
      }
      if (t.tool === "worktree.list") {
        const items = await listWorktrees(repoPath);
        if (!items.length) return { output: `仓库 ${repoPath} 当前未检测到 Git Worktree 记录。` };
        const formatted = items
          .map(
            (w, idx) =>
              `${idx + 1}. ${w.branch ? `[${w.branch}]` : "(detached)"} → ${w.path}${w.head ? ` (${w.head.slice(0, 8)})` : ""}`,
          )
          .join("\n");
        return { output: `【Git Worktree 列表 · ${repoPath}】\n${formatted}` };
      }
      if (this.deps.consent) {
        const ok = (
          await this.deps.consent.requestCliAgent(
            bot.id,
            repoPath,
            `${t.tool === "worktree.merge" ? "合并隔离分支回主工程" : "清理隔离 Worktree 分支"}\n仓库：${repoPath}`,
            { unattended: !!turn?.unattended },
          )
        ).granted;
        if (!ok) return { output: `❌ 用户未批准在 ${repoPath} 执行 ${t.tool}` };
      }
      if (t.tool === "worktree.merge") {
        const branch = String(args.branch ?? "").trim();
        if (!branch) return { output: "❌ worktree.merge 需要 branch（待合并的隔离分支名）" };
        const explicitWtPath = args.worktreePath ? String(args.worktreePath).trim() : "";
        const matchedWt = explicitWtPath || (await listWorktrees(repoPath)).find((w) => w.branch === branch)?.path || repoPath;
        const cleanup = args.cleanup !== false;
        const merged = await mergeWorktreeBranch(repoPath, matchedWt, branch, {
          cleanup,
          autoStashMain: true,
        });
        if (!merged.ok) {
          return { output: `❌ 合并失败：${merged.error || "存在冲突，已安全中止并保留隔离分支"}` };
        }
        return { output: `✅ ${merged.summary || `已将 ${branch} 合并回 ${repoPath}`}` };
      }
      const wtPath = String(args.worktreePath ?? args.path ?? "").trim();
      const branch = args.branch ? String(args.branch).trim() : undefined;
      if (!wtPath) return { output: "❌ worktree.discard 需要 worktreePath（待清理的隔离目录路径）" };
      const removed = await removeWorktree(repoPath, wtPath, {
        deleteBranch: true,
        ...(branch ? { branch } : {}),
      });
      if (!removed.ok) return { output: `❌ 清理隔离目录失败：${removed.error || "git worktree remove 失败"}` };
      return { output: `✅ 已清理隔离目录 ${wtPath}${branch ? ` 及分支 ${branch}` : ""}` };
    }
    if (t.tool === "router.status") {
      const gov = this.deps.governor?.get();
      const defaultEngine = gov?.defaultCodingEngine || DEFAULT_UPSTREAM_CODING_ENGINE;
      const snap = await this.smartRouter.snapshot({
        providers: this.deps.providers.list(),
        preferMatureCliForCoding: gov?.preferMatureCliForCoding !== false,
        enableSmartTierRouting: gov?.enableSmartTierRouting !== false,
        maxParallelSubagents: gov?.maxParallelSubagents ?? 4,
        airGapMode: !!gov?.airGapMode,
        tierPins: {
          fastProviderId: gov?.fastProviderId || undefined,
          codingProviderId: gov?.codingProviderId || undefined,
          oracleProviderId: gov?.oracleProviderId || undefined,
        },
      });
      const lines = [
        `【智能路由与官方开源 SDK / CLI 引擎矩阵态势】`,
        `- 默认主力编码引擎：${defaultEngine}（opencode-sdk = 官方 opencode-ai + @opencode-ai/sdk，原生支持任意 Base URL + API Key）`,
        `- 策略：成熟引擎优先=${snap.preferMatureCliForCoding ? "开启" : "关闭"} · 三级认知路由=${snap.enableSmartTierRouting ? "开启" : "关闭"} · 并行分身上限=${snap.maxParallelSubagents}`,
        `- Fast 极速探路层：${snap.tiers.fast ? `${snap.tiers.fast.name}${snap.tiers.fast.model ? ` (${snap.tiers.fast.model})` : ""}` : "未配置"}`,
        `- Coding 主力编码层：${snap.tiers.coding ? `${snap.tiers.coding.name}${snap.tiers.coding.model ? ` (${snap.tiers.coding.model})` : ""}` : "未配置"}`,
        `- Oracle 深度会诊层：${snap.tiers.oracle ? `${snap.tiers.oracle.name}${snap.tiers.oracle.model ? ` (${snap.tiers.oracle.model})` : ""}` : "未配置"}`,
        `- 就绪成熟 Coding CLI（${snap.readyClis.length} 款）：${
          snap.readyClis.length
            ? snap.readyClis
                .map((c) => `${c.id}[${c.healthy ? "健康" : `冷却剩余 ${c.cooldownSecLeft}s`}]`)
                .join(" · ")
            : "暂无（可在设置 → 模型刷新探测）"
        }`,
      ];
      const q = String(args.query ?? "").trim();
      if (q) {
        const projectRoot = this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim();
        const allBots = this.deps.store.listBots();
        const uniqueSecs = new Set(allBots.map((b) => sectionOf(b)).filter(Boolean));
        const cls = this.smartRouter.classifyEngineeringStrategy({
          query: q,
          hasProjectDir: Boolean(bot.agentCwd || projectRoot),
          readyClis: snap.readyClis.filter((c) => c.healthy).map((c) => c.id),
          preferMatureCli: snap.preferMatureCliForCoding,
          hasMultiDepartments: uniqueSecs.size >= 2,
        });
        const triage = this.smartRouter.triageDepartments(q, allBots, bot.id);
        lines.push(`- 任务策略判定：${cls.strategy} → ${cls.reason}`);
        if (triage.length) {
          lines.push(
            `- 部门/岗位匹配：${triage
              .map((m) => `${m.section}/@${m.botName}${m.isChief ? "(主管)" : ""}${m.isReadOnlyReviewer ? "[只读审阅]" : ""}`)
              .join(" → ")}`,
          );
        }
      }
      return { output: lines.join("\n") };
    }
    if (t.tool === "kb.search") {
      if (!this.deps.knowledgeBase) return { output: "（未启用本地知识库）" };
      const q = String(args.query ?? args.q ?? "").trim();
      if (!q) return { output: "❌ kb.search 需要 query" };
      const lim = Math.min(Math.max(Number(args.limit ?? 6) || 6, 1), 12);
      const sessProject = sessionId ? this.deps.store.getSession(sessionId)?.projectId : undefined;
      const hits = await this.deps.knowledgeBase.searchHybrid(q, { limit: lim, projectId: sessProject });
      return { output: this.deps.knowledgeBase.formatHitsForPrompt(hits) };
    }
    if (t.tool === "recall" || t.tool === "memory.search") {
      const q = String(args.query ?? args.q ?? "");
      const semantic = this.deps.recall ? await this.deps.recall(bot, q).catch(() => "") : "";
      if (semantic) return { output: semantic };
      const groups = this.prompt.groupIdsOf(bot);
      const hits = await this.deps.memory.retrieveCascade(bot.id, groups, q, 6, sectionOf(bot));
      return { output: hits.length ? hits.map((h) => `- [${h.namespace ?? "bot"}] ${h.content}`).join("\n") : "（暂无相关记忆）" };
    }
    if (t.tool === "apple.openApp" || t.tool === "apple.activate" || t.tool === "apple.type" || t.tool === "apple.click" || t.tool === "apple.hotkey" || t.tool === "apple.tellApp") {
      // G5：AppleScript 应用控制（授权后）
      if (!this.deps.systemAccess) return { output: "系统访问未启用" };
      const action = t.tool.slice(6);
      const out = await this.deps.systemAccess.apple(bot.id, action, args);
      return { output: out };
    }
    if (t.tool === "screen.screenshot") {
      // G5：屏幕截图（授权后）→ 直接注入会话 image 块
      if (!this.deps.systemAccess) return { output: "系统访问未启用" };
      const hostBlock = this.hostBusyMessage(bot.id, sessionId);
      if (hostBlock) return { output: hostBlock };
      const rect = args.rect as Record<string, unknown> | undefined;
      const r = await this.deps.systemAccess.screenshot(bot.id, rect ? {
        x: Number(rect.x ?? 0), y: Number(rect.y ?? 0),
        w: Number(rect.w ?? 800), h: Number(rect.h ?? 600),
      } : undefined);
      if (args.inject === false) return { output: `截图已保存: ${r.path}` };
      return {
        output: `截图已保存: ${r.path}，并已附在这条回复里展示给用户，不用再发送`,
        blocks: [{ type: "image", path: r.path, alt: "截图" }],
      };
    }
    if (t.tool === "sys.observe" || t.tool === "sys.processes" || t.tool === "sys.disk" || t.tool === "sys.activity" || t.tool === "sys.scan" || t.tool === "sys.purge") {
      return this.sysObserveTool(bot, t.tool, args, !!turn?.unattended);
    }
    return { output: `未知工具 ${t.tool}` };
  }

  /** 系统行为观察 / 浅扫 / 受控删除——场景由 bot + task.create 组合 */
  private async sysObserveTool(bot: Bot, tool: string, args: Record<string, unknown>, unattended = false): Promise<ToolOutcome> {
    const home = this.deps.harnessHome;
    if (tool === "sys.purge") {
      const paths = Array.isArray(args.paths) ? args.paths.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
      if (!paths.length) return { output: "❌ sys.purge 需要 paths（文件路径数组）。先 sys.scan 再挑要删的。" };
      if (!this.deps.consent) return { output: "❌ 授权中心未启用，拒绝删除" };
      const r = await this.deps.consent.request(bot.id, "bash:io", `删除 ${paths.length} 个文件：\n${paths.slice(0, 12).join("\n")}${paths.length > 12 ? "\n…" : ""}`, {
        requiresStrongConsent: true,
        unattended,
        reasons: ["不可恢复", "仅允许家目录下的真实路径（拒绝符号链接逃逸）", "点「以后不再问」就记住，不用每次确认"],
      });
      if (!r.granted) {
        this.deps.audit?.append({ botId: bot.id, cap: "bash:io", action: "sys.purge", args: paths.slice(0, 8).join(","), granted: false });
        return { output: "❌ 用户拒绝删除" };
      }
      const out = purgePaths(paths);
      this.deps.audit?.append({ botId: bot.id, cap: "bash:io", action: "sys.purge", args: `${out.deleted.length} deleted`, granted: true, ok: true });
      return {
        output: [
          `已删 ${out.deleted.length} 个`,
          ...out.deleted.slice(0, 30).map((p) => `- ${p}`),
          out.failed.length ? `失败 ${out.failed.length}：` : "",
          ...out.failed.slice(0, 10).map((f) => `- ${f.path}：${f.error}`),
        ].filter(Boolean).join("\n"),
      };
    }

    if (!this.deps.consent) return { output: "❌ 授权中心未启用，拒绝系统观察" };
    {
      const r = await this.deps.consent.request(bot.id, "system:observe", `系统观察：${tool}`);
      if (!r.granted) {
        this.deps.audit?.append({ botId: bot.id, cap: "system:observe", action: tool, granted: false });
        return { output: "❌ 用户未批准系统观察（system:observe）" };
      }
    }
    this.deps.audit?.append({ botId: bot.id, cap: "system:observe", action: tool, granted: true, ok: true });

    const watch = this.deps.harnessHome
      ? readBotWatch(this.deps.store.readConfig(), bot.id)
      : { enabled: true, apps: [] as string[] };
    const defaultApps = watchKeywords(watch);
    const parseApps = () => {
      if (Array.isArray(args.apps)) return args.apps.map((x) => String(x));
      const raw = String(args.apps ?? "").trim();
      if (raw) return raw.split(",").map((s) => s.trim()).filter(Boolean);
      return defaultApps;
    };

    if (tool === "sys.processes") {
      const apps = parseApps();
      const rows = observeProcesses(apps);
      const scope = apps.length ? `（名单：${apps.slice(0, 8).join("、")}）` : "（未设监听名单，按占用）";
      return {
        output: rows.length
          ? `${scope}\n` + rows.map((p) => `${p.identity?.label || p.command} · pid ${p.pid} · CPU ${p.cpu}% · RSS ${Math.round(p.rssKb / 1024)}MB`).join("\n")
          : `${scope}\n（无匹配进程）`,
      };
    }
    if (tool === "sys.disk") {
      const rows = observeDisk();
      return {
        output: rows.map((d) => `${d.identity?.label || d.mount}（${d.mount}） · ${d.usedPct}% · ${(d.usedKb / 1024 / 1024).toFixed(1)}/${(d.totalKb / 1024 / 1024).toFixed(1)} GB`).join("\n") || "（读不到磁盘）",
      };
    }
    if (tool === "sys.activity") {
      if (!home) return { output: "活动账本未启用（无 harnessHome）" };
      const days = Math.max(1, Math.min(90, Number(args.sinceDays) || 7));
      let botId: string | undefined;
      const want = String(args.bot ?? "").trim();
      if (want) {
        const hit = this.deps.store.listBots().find((b) => b.id === want || b.name === want || b.name.includes(want));
        if (!hit) return { output: `❌ 找不到 bot「${want}」` };
        botId = hit.id;
      }
      const summary = summarizeCodingActivity(home, {
        botId,
        since: Date.now() - days * 24 * 60 * 60_000,
      });
      return { output: summary.text };
    }
    if (tool === "sys.scan") {
      const path = String(args.path ?? "").trim();
      if (!path) return { output: "❌ sys.scan 需要 path（家目录内，如 ~/Downloads）" };
      const hits = scanOldFiles(path, {
        minAgeDays: Number(args.minAgeDays) || 30,
        minSizeKb: Number(args.minSizeKb) || 0,
        cap: Number(args.limit) || 80,
      });
      if (!hits.length) return { output: `在 ${path} 下没有找到符合条件的过期文件（或路径不安全/不存在）。` };
      const total = hits.reduce((n, h) => n + h.sizeBytes, 0);
      return {
        output: [
          `${path} · ${hits.length} 个候选 · 约 ${(total / 1024 / 1024).toFixed(1)} MB（只列不删；要删用 sys.purge）`,
          ...hits.slice(0, 60).map((h) => `- ${h.path} · ${(h.sizeBytes / 1024).toFixed(0)} KB · ${new Date(h.mtimeMs).toLocaleDateString()}`),
        ].join("\n"),
      };
    }
    // sys.observe
    const apps = parseApps();
    const days = Math.max(1, Math.min(90, Number(args.sinceDays) || 7));
    const snap = observeSystem(home || homedir(), {
      apps,
      includeCoding: args.coding !== false && !!home,
      codingSinceMs: days * 24 * 60 * 60_000,
    });
    const head = watch.enabled && watch.apps.length
      ? `【本 bot 监听名单】${watch.apps.join("、")}（可用详情页增删）\n`
      : watch.enabled ? "【本 bot 尚未勾选监听 App，详情页可添加】\n" : "【本 bot 监听已关闭】\n";
    return { output: head + formatObserveText(snap) };
  }

  /** G10：派本机 Coding CLI 改工程（与聊天 CLI-ask 分离） */
  /** 超过 5,000 字的子 Bot 长回执自动落盘归档为共享交接文件，避免 6,000 字卡片截断丢尾 */
  private archiveLongHandoff(sessionId: string | undefined, label: string, content: string): string {
    if (content.length <= 5200 || !this.deps.workspaceRoot) return content;
    try {
      const safeSid = (sessionId || "shared").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
      const safeLabel = label.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_").slice(0, 32) || "handoff";
      const dir = join(this.deps.workspaceRoot, "handoffs", safeSid);
      mkdirSync(dir, { recursive: true });
      const filePath = join(dir, `${safeLabel}-${Date.now().toString(36)}.md`);
      writeFileSync(filePath, content, "utf8");
      const head = content.slice(0, 3400).trimEnd();
      const tail = content.slice(-1400).trimStart();
      return `${head}\n\n…（中间共省略 ${content.length - 4800} 字）…\n\n${tail}\n\n[📄 完整交付原件（共 ${content.length} 字）已自动归档：${filePath}，如需转交下游或核对全文请直接用 fs.read 读取原件，零截断损耗]`;
    } catch {
      return content;
    }
  }

  private async cliAgentTool(bot: Bot, args: Record<string, unknown>, turn: TurnCtx): Promise<ToolOutcome> {
    const job = await this.runCodingJob(bot, args, turn);
    return { output: job.output, ...(job.checkpoint ? { checkpoint: job.checkpoint } : {}) };
  }

  private resolveSdkProviderCandidates(bot: Bot, opts?: { onlyHealthy?: boolean }): UpstreamProviderCredentials[] {
    const govCfg = this.deps.governor?.get();
    const all = this.deps.providers.list();
    const codingRouted = this.smartRouter.routeModelForTier("coding", all, {
      preferredId: bot.providerId || undefined,
      pinnedTierProviderId: govCfg?.codingProviderId || undefined,
      airGapMode: !!govCfg?.airGapMode,
      enableSmartTierRouting: govCfg?.enableSmartTierRouting !== false,
    });
    const fastRouted = this.smartRouter.routeModelForTier("fast", all, {
      preferredId: bot.providerId || undefined,
      pinnedTierProviderId: govCfg?.fastProviderId || undefined,
      airGapMode: !!govCfg?.airGapMode,
      enableSmartTierRouting: govCfg?.enableSmartTierRouting !== false,
    });

    const bound = bot.providerId ? this.deps.providers.get(bot.providerId) : null;
    const def = this.deps.providers.getDefault();
    const orderedRaw: Array<Provider | null | undefined> = [
      govCfg?.codingProviderId ? this.deps.providers.get(govCfg.codingProviderId) : null,
      codingRouted.provider ? this.deps.providers.get(codingRouted.provider.id) : null,
      bound,
      def,
      ...all,
    ];

    const seen = new Set<string>();
    const out: UpstreamProviderCredentials[] = [];
    for (const p of orderedRaw) {
      if (!p || seen.has(p.id) || p.kind === "cli") continue;
      if (opts?.onlyHealthy && !this.smartRouter.isProviderHealthy(p.id)) continue;
      seen.add(p.id);
      const modelOverride = p.id === bound?.id && bot.model ? bot.model : p.model;
      const fastP = fastRouted.provider ? this.deps.providers.get(fastRouted.provider.id) : undefined;
      const sameEndpointFastModel =
        fastP && fastP.kind !== "cli" && fastP.baseUrl && p.baseUrl && fastP.baseUrl.trim() === p.baseUrl.trim()
          ? fastP.model
          : undefined;
      const cred: UpstreamProviderCredentials = {
        providerId: p.id,
        providerName: p.name,
        ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}),
        ...(p.apiKey ? { apiKey: p.apiKey } : {}),
        ...(modelOverride ? { model: modelOverride } : {}),
        ...(sameEndpointFastModel ? { fastModel: sameEndpointFastModel } : {}),
      };
      if (hasUsableProviderCredentials(cred)) {
        out.push(cred);
      }
    }
    return out;
  }

  /** 收集当前 Bot 允许桥接给 OpenCode SDK 的外部 MCP Servers（跳过内置桌面操控与未解密密钥占位符） */
  private collectBridgedMcpServers(bot: Bot): UpstreamMcpBridgeConfig[] {
    const blocked = new Set(bot.disabledMcpServers ?? []);
    const list = this.deps.mcp?.status?.() ?? [];
    const resolveSecrets = (rec?: Record<string, string>): Record<string, string> | undefined => {
      if (!rec) return undefined;
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(rec)) {
        if (typeof v !== "string") continue;
        if (v.includes("{{secret:")) {
          if (!this.deps.secrets) return undefined;
          const res = this.deps.secrets.fill({ val: v }, bot.id);
          const filled = typeof res.args.val === "string" ? res.args.val : "";
          if (res.missing.length > 0 || res.denied.length > 0 || !filled || filled.includes("{{secret:")) return undefined;
          next[k] = filled;
        } else {
          next[k] = v;
        }
      }
      return next;
    };
    const out: UpstreamMcpBridgeConfig[] = [];
    for (const s of list) {
      if (!s.id || s.enabled === false || s.builtin || s.error || blocked.has(s.id)) continue;
      if (s.command) {
        const env = s.env ? resolveSecrets(s.env) : undefined;
        if (s.env && !env) continue;
        out.push({ id: s.id, command: s.command, ...(s.args?.length ? { args: s.args } : {}), ...(env ? { env } : {}), enabled: true });
      } else if (s.url) {
        const headers = s.headers ? resolveSecrets(s.headers) : undefined;
        if (s.headers && !headers) continue;
        out.push({ id: s.id, url: s.url, ...(headers ? { headers } : {}), enabled: true });
      }
    }
    return out.slice(0, 8);
  }

  private hasLocalOpencodeOrEnvCredentials(): boolean {
    const localAuth = join(homedir(), ".local", "share", "opencode", "auth.json");
    if (existsSync(localAuth)) return true;
    return Boolean(
      process.env.OPENAI_API_KEY ||
        process.env.ANTHROPIC_API_KEY ||
        process.env.GEMINI_API_KEY ||
        process.env.DEEPSEEK_API_KEY ||
        process.env.OPENROUTER_API_KEY,
    );
  }

  /**
   * 工业级改仓调度（cli.agent / subagent cli_worker）：
   * - 默认主力引擎：官方开源 `opencode-ai` + `@opencode-ai/sdk`（`opencode-sdk`，原生支持任意 Base URL + API Key 模型）
   * - 协同引擎矩阵：`@openai/codex-sdk`、`@anthropic-ai/claude-agent-sdk` 及本机已登录旗舰 CLI（Claude / Codex / Cursor / Agy 等）
   * - 故障自愈：遇限流（429 / Quota）、5xx 或凭据异常时自动跨备用供应商、跨官方 SDK、跨本机 CLI 平滑容灾切换
   */
  async runCodingJob(
    bot: Bot,
    args: Record<string, unknown>,
    turn: TurnCtx,
  ): Promise<{ ok: boolean; output: string; cwd?: string; cliUsed?: string; checkpoint?: import("./file-checkpoint").FileCheckpointMeta }> {
    const task = String(args.task ?? args.prompt ?? args.message ?? "").trim();
    if (!task) return { ok: false, output: "cli.agent 需要 task（要改什么、验收标准）" };
    if (!this.deps.consent) return { ok: false, output: "❌ 没有授权中心，拒绝派工编码引擎。" };
    const slotId = args.slotId ? String(args.slotId).trim() : undefined;
    if (isCliAgentBusy(bot.id, slotId) || (!slotId && hasActiveUpstreamSdkForBot(bot.id))) {
      return { ok: false, output: "❌ 该 bot 已有一个编码引擎任务在跑，等它结束再派（多任务并行请使用 subagent.parallel 开启独立 Worktree 槽位）" };
    }

    const projectRoot = this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value;
    let cwdRaw: string;
    try {
      cwdRaw = resolveCwdInput(args, { projectRoot, agentCwd: bot.agentCwd });
      if (!cwdRaw) {
        return {
          ok: false,
          output:
            "❌ 缺少工程目录。传 cwd，或 env.set PROJECT_ROOT，或用 ui.ask 让用户选目录；也可先用 fs.write 直接改文件。",
        };
      }
    } catch (e) {
      return { ok: false, output: `❌ ${e instanceof Error ? e.message : String(e)}` };
    }

    const rawEngineArg = String(args.cli ?? args.cliName ?? args.engine ?? "").trim().toLowerCase();
    const botEnginePref = String(bot.agentCli ?? "").trim().toLowerCase();
    const parseSdkId = (val: string): UpstreamSdkId | null =>
      val === "opencode-sdk" || val === "opencode"
        ? "opencode-sdk"
        : val === "codex-sdk"
          ? "codex-sdk"
          : val === "claude-sdk"
            ? "claude-sdk"
            : null;
    const explicitSdk: UpstreamSdkId | null = parseSdkId(rawEngineArg);
    const botPreferredSdk: UpstreamSdkId | null = !rawEngineArg ? parseSdkId(botEnginePref) : null;
    const explicitLocalCli = !explicitSdk && rawEngineArg ? parseCliName(rawEngineArg) : undefined;

    const govCfg = this.deps.governor?.get();
    const defaultEngine = botPreferredSdk || govCfg?.defaultCodingEngine || DEFAULT_UPSTREAM_CODING_ENGINE;
    const allSdkProviders = this.resolveSdkProviderCandidates(bot, { onlyHealthy: false });
    const sdkProviders = this.resolveSdkProviderCandidates(bot, { onlyHealthy: true });
    const skippedQuotaNotes: string[] = [];
    for (const p of allSdkProviders) {
      if (p.providerId && !this.smartRouter.isProviderHealthy(p.providerId)) {
        const c = this.smartRouter.getProviderCircuit(p.providerId);
        const tag = c.failureKind === "quota_exhausted" ? "额度耗尽" : c.failureKind === "auth_failed" ? "鉴权失效" : "限流冷却中";
        skippedQuotaNotes.push(`${p.providerName || p.providerId}(${tag}，剩 ${c.cooldownSecLeft}s)`);
      }
    }
    const primarySdkProvider = sdkProviders[0];
    const opencodeSdkReady =
      Boolean(resolveBundledOpencodeBinary()) &&
      (sdkProviders.length > 0 || (allSdkProviders.length === 0 && this.hasLocalOpencodeOrEnvCredentials()));

    // 计费额度严格对齐：若当前 Bot 选中的对话模型本身就是某款软件的 CLI（kind === "cli"，如 agy / claude / codex / cursor），
    // 且用户未显式强制指定某个 SDK，则写代码默认直接驱动该软件自身的 CLI（100% 走该软件的 CLI 订阅额度，绝不偷扣旁边的 API Key 费用）；
    // 反之若当前 Bot 选中的是 Base URL + API Key / Ollama API 模型，则默认驱动内置官方 opencode-ai + @opencode-ai/sdk。
    const activeBotProvider =
      (bot.providerId ? this.deps.providers.get(bot.providerId) : null) || this.deps.providers.getDefault();
    const isUsingCliQuota = activeBotProvider?.kind === "cli";
    const boundCliFromProvider = isUsingCliQuota ? parseCliName(activeBotProvider?.cliName) : undefined;

    const preferredLocalCli =
      explicitLocalCli ??
      (!botPreferredSdk ? parseCliName(bot.agentCli) ?? boundCliFromProvider : undefined);
    // 严格只选未处于额度耗尽/鉴权失效熔断中的健康 CLI（用户显式点名且无其他选择时除外），绝不反复撞死墙
    const cliSel = await this.smartRouter.selectBestCodingCli({
      preferred: preferredLocalCli,
      onlyHealthy: !explicitLocalCli,
    });
    for (const readyId of cliSel.readyClis) {
      if (!this.smartRouter.isCliHealthy(readyId)) {
        const c = this.smartRouter.getCliCircuit(readyId);
        const tag = c.failureKind === "quota_exhausted" ? "额度耗尽" : c.failureKind === "auth_failed" ? "未登录/鉴权失败" : "限流冷却中";
        skippedQuotaNotes.push(`${readyId} CLI(${tag}，剩 ${c.cooldownSecLeft}s)`);
      }
    }
    const bestLocalCli = cliSel.cli ?? (explicitLocalCli ? await pickInstalledCli(explicitLocalCli) : null);

    type EnginePlanItem =
      | { kind: "sdk"; sdk: UpstreamSdkId; provider?: UpstreamProviderCredentials; label: string }
      | { kind: "cli"; cli: NonNullable<typeof bestLocalCli>; label: string };

    const plan: EnginePlanItem[] = [];
    const pushSdk = (sdk: UpstreamSdkId, provider?: UpstreamProviderCredentials) => {
      const key = `${sdk}:${provider?.providerId || "default"}`;
      if (plan.some((x) => x.kind === "sdk" && `${x.sdk}:${x.provider?.providerId || "default"}` === key)) return;
      if (sdk === "opencode-sdk" && !opencodeSdkReady) return;
      if (provider?.providerId && !this.smartRouter.isProviderHealthy(provider.providerId)) return;
      plan.push({
        kind: "sdk",
        sdk,
        ...(provider ? { provider } : {}),
        label: provider?.model ? `${sdk} (${provider.model})` : sdk,
      });
    };
    const pushCli = (c?: typeof bestLocalCli) => {
      if (!c) return;
      if (!explicitLocalCli && !this.smartRouter.isCliHealthy(c)) return;
      if (plan.some((x) => x.kind === "cli" && x.cli === c)) return;
      plan.push({ kind: "cli", cli: c, label: c });
    };

    const preferSoftwareCliByQuota = isUsingCliQuota && !botPreferredSdk && !explicitSdk;

    if (explicitSdk) {
      pushSdk(explicitSdk, primarySdkProvider);
      if (explicitSdk === "opencode-sdk" && !opencodeSdkReady) {
        plan.push({ kind: "sdk", sdk: "opencode-sdk", label: "opencode-sdk" });
      }
    } else if (explicitLocalCli) {
      pushCli(bestLocalCli);
    } else if (preferSoftwareCliByQuota || defaultEngine === "local-cli") {
      // 当前走 CLI 订阅额度（或全局设为本机 CLI 优先）：直接驱动该软件的 CLI 工作
      pushCli(bestLocalCli);
    } else {
      // 当前走 Base URL + API Key / Ollama：默认驱动官方上游开源 SDK（默认 opencode-ai + @opencode-ai/sdk）
      pushSdk(defaultEngine, primarySdkProvider);
    }

    // 构建自动容灾后备链：严格仅纳入健康有额度的备用引擎；走 CLI 额度时优先在其余健康 CLI 间容灾，最后才兜底健康 API
    if (govCfg?.autoFallbackProvider !== false) {
      if (preferSoftwareCliByQuota || defaultEngine === "local-cli") {
        pushCli(bestLocalCli);
        if (bestLocalCli) {
          const altCli = await this.smartRouter.selectBestCodingCli({ exclude: [bestLocalCli], onlyHealthy: true });
          pushCli(altCli.cli);
        }
        pushSdk("opencode-sdk", primarySdkProvider);
      } else {
        for (const backupProv of sdkProviders.slice(1, 3)) {
          pushSdk("opencode-sdk", backupProv);
        }
        if (primarySdkProvider) {
          const proto = detectUpstreamApiProtocol(primarySdkProvider);
          if (proto === "anthropic") {
            pushSdk("claude-sdk", primarySdkProvider);
          } else {
            pushSdk("codex-sdk", primarySdkProvider);
          }
        }
        pushSdk("opencode-sdk", primarySdkProvider);
        pushCli(bestLocalCli);
        if (bestLocalCli) {
          const altCli = await this.smartRouter.selectBestCodingCli({ exclude: [bestLocalCli], onlyHealthy: true });
          pushCli(altCli.cli);
        }
      }
    } else if (plan.length === 0) {
      pushCli(bestLocalCli);
    }

    const buildNativeTakeoverDirective = (reasons: string[]): string => {
      const summary = reasons.length ? reasons.slice(0, 6).join("；") : "暂无健康可用的外部 SDK 或本机 Coding CLI";
      return [
        `⚠️ [CODING_ENGINE_FALLBACK_TO_NATIVE] 外部编码引擎当前无可用额度或处于冷却中（${summary}），已自动熔断跳过以避免空转浪费时间。`,
        "【立即原生接管】不要再重复调用 cli.agent！请直接基于当前可用的对话模型，使用本机内置强编码工具闭环完成本次代码修改与验证：",
        "1) 读/搜代码：fs.glob / fs.search / fs.read（传 startLine/endLine 精准读取）",
        "2) 改代码：fs.edit（支持 edits 数组单次原子批量多段修改 + 空白/缩进容错）或 fs.write",
        "3) 编译与测试验收：bash.run 执行 typecheck / test / build，有报错继续用 fs.edit 修复直至通过。",
      ].join("\n");
    };

    const primary = plan[0];
    if (!primary) {
      return {
        ok: false,
        output: buildNativeTakeoverDirective(skippedQuotaNotes),
      };
    }

    const fellBackPref = Boolean(
      explicitLocalCli && primary.kind === "cli" && primary.cli !== explicitLocalCli,
    );

    const timeoutMin = Math.min(Math.max(Number(args.timeoutMin ?? 60) || 60, 1), 60);
    const harnessHome = this.deps.harnessHome || (this.deps.workspaceRoot ? join(this.deps.workspaceRoot, "..") : undefined);
    let cwd: string;
    try {
      cwd = resolveAgentCwd(cwdRaw, { harnessHome });
    } catch (e) {
      return { ok: false, output: `❌ ${e instanceof Error ? e.message : String(e)}` };
    }
    const primaryName = primary.kind === "sdk" ? `官方 ${primary.label}` : `本机 ${primary.cli} CLI`;
    const desc =
      `派${primaryName}（工业级可写编码引擎）改工程\n目录：${cwd}\n任务：${task.slice(0, 500)}${task.length > 500 ? "…" : ""}`;

    // 先完成审批再获取目录排他锁：绝不允许处于等待人工审批状态的任务占住 cwd 锁把前台会话或并行队友饿死
    let viaPathGrant = false;
    const r = await this.deps.consent.requestCliAgent(bot.id, cwd, desc, {
      reasons: [
        "将启动成熟编码引擎（默认官方开源 OpenCode SDK / 本机 Coding CLI），可在该目录读写文件并执行命令",
        "「总是允许此目录」后，写文件、开后台终端、打字和派工都不再问；普通配置和保险库密钥会进入运行环境",
      ],
      unattended: !!turn.unattended,
    });
    if (!r.granted) {
      this.deps.audit?.append({ botId: bot.id, cap: "cli:agent", action: "cli.agent", args: `${primary.label} ${cwd}`, granted: false });
      return { ok: false, output: "❌ 用户没有批准派工编码引擎，不要换别的引擎重试绕过，直接告诉用户" };
    }
    viaPathGrant = !!r.viaPathGrant;

    // 多 Bot 同仓并发施工闭环：若目标 Git 仓库正被其他 Bot 占用，自动升级为独立 Git Worktree 隔离并行施工，完工后自动合并回主仓
    const baseRepoCwd = cwd;
    let effectiveSlotId = slotId;
    let autoWorktree: { baseRepo: string; path: string; branch: string } | null = null;
    let cwdLease: { ok: true; release: () => void } = { ok: true, release: () => {} };
    const holder = this.deps.hostLock?.resourceLock?.status(resourceKeyCwd(cwd));
    const heldByOther =
      (holder && holder.botId !== bot.id) ||
      isCliAgentCwdBusy(cwd) ||
      isUpstreamSdkCwdBusy(cwd);
    const shouldAutoIsolate =
      !effectiveSlotId &&
      args.isolateWorktree !== false &&
      (args.isolateWorktree === true || heldByOther) &&
      (await isGitRepo(cwd).catch(() => false));

    if (shouldAutoIsolate) {
      const worktreeRoot = join(harnessHome || join(homedir(), ".harness-bot"), "worktrees");
      const taskSlug = `bot-${bot.id.slice(0, 8)}-${Date.now().toString(36)}`;
      const wt = await createWorktree(cwd, taskSlug, worktreeRoot).catch(() => ({
        ok: false as const,
        error: "worktree 创建异常",
      }));
      if (wt.ok && wt.worktreePath && wt.branch) {
        autoWorktree = { baseRepo: baseRepoCwd, path: wt.worktreePath, branch: wt.branch };
        cwd = wt.worktreePath;
        effectiveSlotId = wt.branch;
        turn.onToolProgress?.(
          `🔀 检测到多 Bot 同仓并发施工，已自动创建独立 Git Worktree 隔离分支 ${wt.branch} 并行作业（完工无冲突自动合并回主仓）`,
        );
      }
    }

    if (!autoWorktree) {
      const leaseRes = await this.acquireCwdLease(cwd, bot.id, turn, Number(args.lockWaitMs ?? 300_000));
      if (!leaseRes.ok) return { ok: false, output: leaseRes.output };
      cwdLease = leaseRes;
    }

    const preRepoSnap = this.deps.checkpoints
      ? await captureRepoPreSnapshot(cwd).catch(() => null)
      : null;

    if (viaPathGrant) {
      turn.onToolProgress?.(
        `已信任目录，直接派工 ${primaryName} → ${cwd}${fellBackPref ? `（偏好 ${explicitLocalCli} 未就绪或冷却中，已换）` : ""}\n${task.slice(0, 200)}`,
      );
    } else if (fellBackPref) {
      turn.onToolProgress?.(`偏好 ${explicitLocalCli} 未就绪或冷却中，已智能切换至 ${primary.label}`);
    }

    const secMem = sectionOf(bot) ? this.deps.memory.list(`section:${sectionOf(bot)}`) : [];
    const rules = [...this.deps.memory.list("global"), ...secMem, ...this.deps.memory.list(bot.id)]
      .filter((e) => e.kind === "rule")
      .slice(-14)
      .map((e) => e.content.trim())
      .filter(Boolean);
    const matchedSkillsForCoding = bindCapabilitiesForTask({
      taskText: task,
      roleText: `${bot.name} ${bot.role ?? ""}`,
      readOnly: isStrictReadOnlyBot(bot),
      disabledSkills: bot.disabledSkills,
      inventory: {
        skills: (this.deps.skills?.list() ?? []).map((s) => ({ key: s.key, name: s.name, description: s.description })),
      },
      maxSkills: 2,
      maxMcps: 0,
    }).skills;
    const skillHints = matchedSkillsForCoding
      .map((ms) => {
        const body = this.deps.skills?.loadBody(ms.key)?.trim();
        return body ? `[技能参考·${ms.name}]\n${body.slice(0, 450)}` : "";
      })
      .filter(Boolean);
    const constraintParts = [
      rules.length ? rules.map((rule) => `- ${rule}`).join("\n") : "",
      ...skillHints,
    ].filter(Boolean);
    const constraints = constraintParts.length ? constraintParts.join("\n\n").slice(0, 2200) : undefined;
    const bridgedMcpServers = this.collectBridgedMcpServers(bot);
    const thread = this.deps.codingThreads?.get(bot.id, cwd);
    const forceFresh = args.fresh === true;
    const promptBase = { task, cwd, botName: bot.name, constraints };
    const brief = threadBrief(thread);
    const freshPrompt = buildAgentPrompt({ ...promptBase, brief });

    const t0 = Date.now();
    let activeEngineKey = primary.kind === "sdk" ? primary.sdk : primary.cli;
    let activeLocalCli: typeof bestLocalCli | null = primary.kind === "cli" ? primary.cli : null;
    let runtimeFailoverNote = "";
    let usedResume = false;

    try {
      const env = this.terminalEnv(bot, cwd, !!turn.unattended);
      const stageLogLines: string[] = [];
      const emitStageProgress = (engineName: string, phase: "busy" | "exited", line?: string) => {
        if (line && line.trim()) {
          const clean = line.trim();
          if (stageLogLines[stageLogLines.length - 1] !== clean) {
            stageLogLines.push(`[${new Date().toLocaleTimeString([], { hour12: false })}] ${clean}`);
            if (stageLogLines.length > 120) stageLogLines.splice(0, stageLogLines.length - 120);
          }
          turn.onToolProgress?.(clean);
        }
        if (!effectiveSlotId) {
          this.deps.onCodingOutput?.({
            botId: bot.id,
            cwd,
            program: { kind: "agent", cli: engineName },
            phase,
            screenTail: stageLogLines.join("\n"),
          });
        }
      };

      const executePlanStep = async (step: EnginePlanItem, isRetry: boolean) => {
        const engineKey = step.kind === "sdk" ? step.sdk : step.cli;
        const knownSession = forceFresh || isRetry ? undefined : thread?.sessions[engineKey];
        const canResume = !forceFresh && !isRetry && !autoWorktree && shouldResume({ pref: bot.agentResume, task, sessionId: knownSession });
        if (!isRetry) usedResume = canResume;
        emitStageProgress(engineKey, "busy", `▶ 启动 ${step.label} · 目录：${cwd}`);

        if (step.kind === "sdk") {
          const sdkPrompt = canResume ? buildAgentPrompt({ ...promptBase, resume: true }) : freshPrompt;
          const sdkRes = await runUpstreamCodingSdk({
            sdk: step.sdk,
            task,
            cwd,
            botId: bot.id,
            botName: bot.name,
            ...(effectiveSlotId ? { slotId: effectiveSlotId } : {}),
            ...(constraints ? { constraints } : {}),
            promptText: sdkPrompt,
            ...(canResume && knownSession ? { resumeId: knownSession } : {}),
            readOnly: isStrictReadOnlyBot(bot),
            airGap: !!govCfg?.airGapMode,
            timeoutMs: timeoutMin * 60_000,
            ...(turn.signal ? { signal: turn.signal } : {}),
            onProgress: (ln) => emitStageProgress(engineKey, "busy", ln),
            ...(step.provider ? { provider: step.provider } : {}),
            ...(bridgedMcpServers.length ? { mcpServers: bridgedMcpServers } : {}),
            env,
            ...(harnessHome ? { harnessHome } : {}),
          });
          emitStageProgress(
            engineKey,
            "exited",
            sdkRes.ok ? `✓ ${step.label} 执行完成` : `✕ ${step.label} 执行异常：${sdkRes.output.slice(0, 140)}`,
          );
          if (sdkRes.tokensUsed && (sdkRes.tokensUsed.input > 0 || sdkRes.tokensUsed.output > 0)) {
            this.deps.onUsage?.({
              botId: bot.id,
              providerId: step.provider?.providerId || step.sdk,
              model: step.provider?.model || step.sdk,
              input: sdkRes.tokensUsed.input,
              output: sdkRes.tokensUsed.output,
              calls: 1,
              cached: 0,
            });
          }
          if (step.provider?.providerId) {
            this.smartRouter.recordProviderOutcome(
              step.provider.providerId,
              sdkRes.ok || Boolean(sdkRes.cancelled),
              sdkRes.output,
            );
          }
          return {
            ok: sdkRes.ok,
            output: sdkRes.output,
            exitCode: sdkRes.exitCode,
            cancelled: sdkRes.cancelled,
            timedOut: sdkRes.timedOut,
            sessionId: sdkRes.sessionId,
            resumedThenFresh: false,
            reused: false,
            keptAlive: false,
          };
        }

        // 默认一律走结构化 JSONL 无头流（runCliAgent），彻底规避各家外部 CLI TUI 提示符差异与首屏弹窗导致的 60 分钟假死；
        // 仅当显式传入 interactive: true 时才走交互式 PTY（term.* 工具仍独立操作常驻 PTY）。
        const useForegroundPresence = args.interactive === true && !effectiveSlotId && !isRetry && Boolean(this.deps.codingPresence);
        const cliPrompt = useForegroundPresence
          ? presenceTaskLine(task, { brief })
          : canResume
            ? buildAgentPrompt({ ...promptBase, resume: true })
            : freshPrompt;
        const agentReq = {
          task,
          cwd,
          cli: step.cli,
          botName: bot.name,
          constraints,
          promptText: cliPrompt,
          fallbackPrompt: canResume ? freshPrompt : undefined,
          resumeId: canResume ? knownSession : undefined,
          createSessionId: !canResume && step.cli === "claude" ? randomUUID() : undefined,
          timeoutMs: timeoutMin * 60_000,
          signal: turn.signal,
          harnessHome,
          onProgress: (ln: string) => emitStageProgress(engineKey, "busy", ln),
          env,
          ...(effectiveSlotId ? { slotId: effectiveSlotId } : {}),
        };
        const cliRes = useForegroundPresence
          ? await this.deps.codingPresence!.dispatch(bot.id, agentReq)
          : await runCliAgent(bot.id, agentReq);
        emitStageProgress(
          engineKey,
          "exited",
          cliRes.ok ? `✓ ${step.cli} CLI 执行完成` : `✕ ${step.cli} CLI 退出(${cliRes.exitCode})`,
        );
        this.smartRouter.recordCliOutcome(
          step.cli,
          (cliRes.ok && !cliRes.cancelled && !cliRes.timedOut) || Boolean(cliRes.cancelled),
          cliRes.output,
        );
        return cliRes;
      };

      const attemptFailures: string[] = [...skippedQuotaNotes];
      let result = await executePlanStep(primary, false);
      if (!result.ok && !result.cancelled) {
        const fk = classifyCircuitFailure(result.output);
        const tag = fk === "quota_exhausted" ? "额度耗尽" : fk === "auth_failed" ? "鉴权失效" : fk === "rate_limited" ? "限流" : "异常";
        attemptFailures.push(`${primary.label}(${tag})`);
      }

      // 跨官方 SDK / 跨供应商 / 跨本机成熟 CLI 自动容灾切换
      for (let i = 1; i < plan.length; i++) {
        const succeeded = result.ok && !result.cancelled && !result.timedOut;
        if (succeeded || result.cancelled || turn.signal?.aborted) break;
        const canFailover =
          govCfg?.autoFallbackProvider !== false &&
          (isFailoverEligibleCliError(result.output) ||
            /执行失败|调用异常|未找到可用模型凭据|401|402|403|404|429|500|502|503|504|timeout|ECONNREFUSED|fetch failed/i.test(
              result.output,
            ));
        if (!canFailover) break;

        const nextStep = plan[i]!;
        const prevLabel = activeEngineKey;
        activeEngineKey = nextStep.kind === "sdk" ? nextStep.sdk : nextStep.cli;
        activeLocalCli = nextStep.kind === "cli" ? nextStep.cli : null;
        runtimeFailoverNote = `（⚡ 智能容灾：${prevLabel} 无额度/限流或异常，已自动切换至备用引擎「${nextStep.label}」继续执行）`;
        turn.onToolProgress?.(runtimeFailoverNote);
        result = await executePlanStep(nextStep, true);
        if (!result.ok && !result.cancelled) {
          const fk = classifyCircuitFailure(result.output);
          const tag = fk === "quota_exhausted" ? "额度耗尽" : fk === "auth_failed" ? "鉴权失效" : fk === "rate_limited" ? "限流" : "异常";
          attemptFailures.push(`${nextStep.label}(${tag})`);
        }
      }

      this.deps.audit?.append({
        botId: bot.id,
        cap: "cli:agent",
        action: "cli.agent",
        args: `${activeEngineKey} ${cwd} ${task.slice(0, 120)}`,
        granted: true,
        ok: result.ok,
        latencyMs: Date.now() - t0,
        detail: `${result.cancelled ? "cancelled" : result.timedOut ? "timeout" : `exit ${result.exitCode}`}${viaPathGrant ? ";path-grant" : ""}${usedResume ? ";resume" : ""}${result.resumedThenFresh ? ";resume-fallback" : ""}${runtimeFailoverNote ? ";engine-failover" : ""}${result.reused ? ";resident-reuse" : result.keptAlive ? ";resident" : ""}`,
      });
      if (this.deps.codingThreads && !result.cancelled && !autoWorktree) {
        this.deps.codingThreads.save(
          nextCodingThread(thread, {
            botId: bot.id,
            cwd: baseRepoCwd,
            cli: activeEngineKey,
            task,
            summary: result.output,
            sessionId: result.sessionId,
            keepGoal: !wantsFreshTask(task) && task.trim().length < 16 && !!thread?.goal,
          }),
        );
      }
      if (result.ok && !result.cancelled && !slotId) {
        this.recordSessionOrBotWorkDir(bot, turn.sessionId, baseRepoCwd, {
          ...(activeLocalCli ? { cli: activeLocalCli } : {}),
          clearOnceResume: bot.agentResume === "once",
        });
      }
      // 外部 CLI / OpenCode SDK 改码快照自动纳入右侧 Diff 与一键撤销体系
      let checkpointNote = "";
      let primaryCheckpoint: import("./file-checkpoint").FileCheckpointMeta | undefined;
      if (result.ok && !result.cancelled && this.deps.checkpoints && preRepoSnap) {
        const cpBatch = await recordRepoPostCheckpoints(cwd, preRepoSnap, this.deps.checkpoints, {
          tool: `cli.agent:${activeEngineKey}`,
          botId: bot.id,
          sessionId: turn.sessionId,
          canonicalRoot: autoWorktree ? autoWorktree.baseRepo : undefined,
        }).catch(() => ({ recorded: [], skipped: 0 }));
        if (cpBatch.recorded.length > 0) {
          primaryCheckpoint = cpBatch.recorded[0];
          this.deps.onAppChanged?.("checkpoints");
          checkpointNote = `📸 已自动捕获 ${cpBatch.recorded.length} 个改码快照至右侧 Diff 审查面板（支持按文件/整轮一键撤销）`;
        }
      }
      // 多 Bot 同仓并发自动 Worktree 隔离完工自动合并回主仓
      let autoWorktreeNote = "";
      if (autoWorktree) {
        if (result.ok && !result.cancelled) {
          const merged = await mergeWorktreeBranch(autoWorktree.baseRepo, autoWorktree.path, autoWorktree.branch, {
            commitMessage: `chore(bot): ${bot.name} parallel task merge`,
          }).catch((err) => ({
            ok: false,
            commits: 0,
            conflict: false,
            error: err instanceof Error ? err.message : String(err),
          }));
          if (merged.ok) {
            await removeWorktree(autoWorktree.baseRepo, autoWorktree.path, {
              deleteBranch: true,
              branch: autoWorktree.branch,
            }).catch(() => null);
            autoWorktreeNote =
              merged.commits && merged.commits > 0
                ? `🔀 并发隔离分支 ${autoWorktree.branch} 已无冲突自动合并回主仓（${merged.commits} 个提交）并清理临时工作树`
                : `🔀 并发隔离分支 ${autoWorktree.branch} 无代码变更，已自动清理`;
          } else {
            const reason = merged.error ? `（${merged.error}）` : "";
            autoWorktreeNote = `⚠️ 并发隔离分支 ${autoWorktree.branch} 自动合并未完成${reason}，已安全保留在 ${autoWorktree.path} 且主仓保持干净；请用 worktree.list / worktree.merge 处理`;
          }
        } else {
          // 取消或失败时清理干净无改动的临时工作树，保留有改动的工作树防丢码
          const st = await summarizeRepoChanges(autoWorktree.path).catch(() => "");
          if (!st || st.includes("无未提交改动")) {
            await removeWorktree(autoWorktree.baseRepo, autoWorktree.path, {
              deleteBranch: true,
              branch: autoWorktree.branch,
            }).catch(() => null);
          }
        }
      }
      const repoTruth =
        result.ok && !result.cancelled ? await summarizeRepoChanges(baseRepoCwd).catch(() => "") : "";
      const appendRepoTruth =
        repoTruth && !repoTruth.includes("不是 git 仓库") && !result.output.includes("【仓库改动】")
          ? repoTruth
          : "";
      const head = [
        runtimeFailoverNote,
        autoWorktreeNote,
        viaPathGrant ? `（目录已信任，本次未再弹窗 · ${activeEngineKey}）` : "",
        usedResume && !result.resumedThenFresh && !runtimeFailoverNote ? `（续 ${activeEngineKey} 会话）` : "",
        result.reused ? `（打进还开着的 ${activeEngineKey} 终端，没有重新启动）` : "",
        result.keptAlive && !result.reused ? `（${activeEngineKey} 终端已打开，屏幕和界面上是同一块）` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const envNote = this.terminalEnvNote(bot, baseRepoCwd, !!result.reused);
      const allExternalFailed =
        !result.ok &&
        !result.cancelled &&
        !result.timedOut &&
        (isFailoverEligibleCliError(result.output) ||
          /未找到可用模型凭据|未检测到|额度|余额|401|402|403|429|Spend Limit|quota|not logged in/i.test(result.output));
      const fallbackDirective = allExternalFailed ? buildNativeTakeoverDirective(attemptFailures) : "";
      const output = [head, envNote, result.output, fallbackDirective, checkpointNote, appendRepoTruth].filter(Boolean).join("\n\n");
      return {
        ok: result.ok && !result.cancelled && !result.timedOut,
        output,
        cwd: baseRepoCwd,
        cliUsed: activeEngineKey,
        ...(primaryCheckpoint ? { checkpoint: primaryCheckpoint } : {}),
      };
    } catch (e) {
      const msg = e instanceof CliAgentPathError ? e.message : e instanceof Error ? e.message : String(e);
      this.deps.audit?.append({
        botId: bot.id,
        cap: "cli:agent",
        action: "cli.agent",
        args: `${activeEngineKey} ${cwd}`,
        granted: true,
        ok: false,
        latencyMs: Date.now() - t0,
        detail: msg.slice(0, 200),
      });
      return { ok: false, output: `❌ 派工失败：${msg}` };
    } finally {
      cwdLease.release();
    }
  }

  /** 目录已信任，或 bot 为 Auto / Always 时，终端可以拿到保险库密钥。 */
  private terminalSecretsReady(bot: Bot, args: Record<string, unknown>): boolean {
    if (!this.deps.consent) return false;
    if (this.deps.consent.isTrusted(bot.id)) return true;
    const raw = String(args.cwd ?? bot.agentCwd ?? "").trim();
    if (!raw) return false;
    try {
      const harnessHome = this.deps.workspaceRoot ? join(this.deps.workspaceRoot, "..") : undefined;
      return this.deps.consent.hasCodingDir(bot.id, resolveAgentCwd(raw, { harnessHome }));
    } catch {
      return false;
    }
  }

  /** 普通配置始终进入终端。密钥在目录已信任，或这次是例行吩咐时进入。 */
  private terminalEnv(bot: Bot, cwd: string, standingOrder = false): Record<string, string> {
    const env: Record<string, string> = { ...(this.deps.env?.envFor(bot.id) ?? {}) };
    if (standingOrder || this.codingDirReady(bot.id, cwd)) {
      for (const s of this.deps.secrets?.list(bot.id) ?? []) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s.name)) continue;
        const v = this.deps.secrets?.get(s.name, bot.id);
        if (v) env[s.name] = v;
      }
    }
    return env;
  }

  private terminalEnvNote(bot: Bot, cwd: string, reused: boolean): string {
    const trusted = this.codingDirReady(bot.id, cwd);
    const hasEnv = Object.keys(this.deps.env?.envFor(bot.id) ?? {}).length > 0;
    if (!trusted && !hasEnv) return "";
    if (trusted && reused) return "（这块终端是之前打开的。若信任是后来才给的，关掉再开一次，$名字 才会是保险库里的值。）";
    if (trusted) return "（普通配置和保险库密钥已在这个终端的环境里，用 $名字。）";
    return "（普通配置已在这个终端的环境里。密钥要等这个目录被信任后重新打开才进入。）";
  }

  /** 目录已「总是允许」，或 bot 为 Auto / Always。无人值守只走这条。 */
  private codingDirReady(botId: string, cwd: string): boolean {
    const consent = this.deps.consent;
    if (!consent) return false;
    return consent.isTrusted(botId) || consent.hasCodingDir(botId, cwd);
  }

  /** 解析终端工具的 cwd：显式 args → PROJECT_ROOT → agentCwd / 最近工程；失败返回可读错误。 */
  private resolveTermCwd(bot: Bot, args: Record<string, unknown>): { cwd: string } | { error: string } {
    const projectRoot = this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value;
    const recent = codingDirList(bot)[0];
    try {
      const raw = resolveCwdInput(args, { projectRoot, agentCwd: bot.agentCwd || recent });
      if (!raw) {
        return {
          error: "❌ 缺少工程目录。传 cwd，或 env.set PROJECT_ROOT，或用 ui.ask 让用户选一个目录。",
        };
      }
      const harnessHome = this.deps.workspaceRoot ? join(this.deps.workspaceRoot, "..") : undefined;
      return { cwd: resolveAgentCwd(raw, { harnessHome }) };
    } catch (e) {
      return { error: `❌ ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  private browserSecretsReady(bot: Bot): boolean {
    if (!this.deps.consent) return false;
    if (this.deps.consent.isTrusted(bot.id)) return true;
    return this.deps.consent.has(bot.id, "browser:open");
  }

  private async ensureBrowserConsent(bot: Bot, url: string | undefined, turn: TurnCtx): Promise<{ ok: true } | { ok: false; output: string }> {
    if (!this.deps.consent) return { ok: false, output: "❌ 没有授权中心，拒绝打开浏览器。" };
    const where = url ? `\n地址：${url}` : "";
    const r = await this.deps.consent.requestBrowserOpen(bot.id, `打开 bot 内部浏览器${where}`, {
      reasons: [
        "界面会打开这个 bot 自己的浏览器面板（不是你的 Chrome）",
        "登录态按 bot 隔离，可留作以后例行使用",
        "点「以后不再问」后，开浏览器和导航不再弹卡",
        "验证码等需要本人操作时，在面板里接手即可",
      ],
      unattended: !!turn.unattended,
    });
    if (!r.granted) {
      this.deps.audit?.append({ botId: bot.id, cap: "browser:open", action: "browser.open", args: url ?? "", granted: false });
      return { ok: false, output: "❌ 用户没有批准打开浏览器" };
    }
    if (url) {
      try {
        const host = new URL(url).hostname;
        if (await isPrivateHost(host)) {
          const local = await this.deps.consent.request(bot.id, "net:local", `bot 浏览器打开本机 / 局域网地址 ${url}`, { unattended: !!turn.unattended });
          if (!local.granted) {
            this.deps.audit?.append({ botId: bot.id, cap: "net:local", action: "browser.goto", args: url, granted: false });
            return { ok: false, output: "❌ 用户未允许访问本机 / 局域网地址" };
          }
        }
      } catch { /* 无效 URL 交给宿主报错 */ }
    }
    return { ok: true };
  }

  /** bot 内部浏览器：open / goto / snapshot / click / type / keys / read / stop */
  private async browserTool(bot: Bot, action: string, args: Record<string, unknown>, turn: TurnCtx): Promise<ToolOutcome> {
    const presence = this.deps.browserPresence;
    if (!presence) return { output: "❌ 内部浏览器未启用。" };
    const url = typeof args.url === "string" ? args.url.trim() : undefined;
    if (action === "open" || action === "goto") {
      if (action === "goto" && !url) return { output: "browser.goto 需要 url" };
      const gate = await this.ensureBrowserConsent(bot, url, turn);
      if (!gate.ok) return { output: gate.output };
      const busy = this.resourceBusyMessage(resourceKeyBrowser(bot.id), bot.id, turn.sessionId);
      if (busy) return { output: busy };
      const r = action === "open" ? await presence.open(bot.id, url) : await presence.goto(bot.id, url!);
      this.deps.audit?.append({
        botId: bot.id,
        cap: "browser:open",
        action: `browser.${action}`,
        args: (url ?? "").slice(0, 200),
        granted: true,
        ok: r.ok,
        detail: r.ok ? r.output.slice(0, 200) : r.error.slice(0, 200),
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "stop") {
      const r = await presence.stop(bot.id);
      return { output: r.output };
    }
    if (action === "snapshot") {
      const r = await presence.takeSnapshot(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "read") {
      const r = await presence.read(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "click") {
      const x = args.x != null && args.x !== "" ? Number(args.x) : undefined;
      const y = args.y != null && args.y !== "" ? Number(args.y) : undefined;
      const rawBtn = String(args.button ?? (args.rightClick ? "right" : "left")).toLowerCase();
      const button = (rawBtn === "right" || rawBtn === "middle" ? rawBtn : "left") as "left" | "right" | "middle";
      const r = await presence.click(bot.id, {
        ref: typeof args.ref === "string" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        x: x != null && Number.isFinite(x) ? x : undefined,
        y: y != null && Number.isFinite(y) ? y : undefined,
        doubleClick: args.doubleClick === true || args.doubleClick === "true",
        button,
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "drag") {
      const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
      const r = await presence.drag(bot.id, {
        fromRef: typeof args.fromRef === "string" ? args.fromRef : undefined,
        fromSelector: typeof args.fromSelector === "string" ? args.fromSelector : undefined,
        fromX: num(args.fromX),
        fromY: num(args.fromY),
        toRef: typeof args.toRef === "string" ? args.toRef : undefined,
        toSelector: typeof args.toSelector === "string" ? args.toSelector : undefined,
        toX: num(args.toX),
        toY: num(args.toY),
        steps: num(args.steps),
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "hover") {
      const r = await presence.hover(bot.id, {
        ref: typeof args.ref === "string" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "select") {
      const r = await presence.select(bot.id, {
        ref: typeof args.ref === "string" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        value: typeof args.value === "string" ? args.value : undefined,
        label: typeof args.label === "string" ? args.label : undefined,
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "scroll") {
      const rawDir = String(args.direction ?? "down").toLowerCase();
      const direction = (rawDir === "up" || rawDir === "top" || rawDir === "bottom" ? rawDir : "down") as "down" | "up" | "top" | "bottom";
      const r = await presence.scroll(bot.id, {
        direction,
        amount: args.amount != null ? Number(args.amount) : undefined,
        ref: typeof args.ref === "string" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "wait") {
      const r = await presence.wait(bot.id, {
        ms: args.ms != null ? Number(args.ms) : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        text: typeof args.text === "string" ? args.text : undefined,
        timeoutMs: args.timeoutMs != null ? Number(args.timeoutMs) : undefined,
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "eval") {
      const script = String(args.script ?? args.code ?? "").trim();
      if (!script) return { output: "browser.eval 需要 script" };
      const r = await presence.eval(bot.id, script);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "back") {
      const r = await presence.back(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "forward") {
      const r = await presence.forward(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "reload") {
      const r = await presence.reload(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "tabs") {
      const r = await presence.listTabs(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "newTab") {
      const gate = await this.ensureBrowserConsent(bot, url, turn);
      if (!gate.ok) return { output: gate.output };
      const r = await presence.newTab(bot.id, url);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "switchTab") {
      const tabId = String(args.tabId ?? args.id ?? "").trim();
      const r = await presence.switchTab(bot.id, tabId);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "closeTab") {
      const tabId = typeof args.tabId === "string" ? args.tabId.trim() : typeof args.id === "string" ? args.id.trim() : undefined;
      const r = await presence.closeTab(bot.id, tabId);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "upload") {
      const rawFiles = Array.isArray(args.files)
        ? args.files.map(String)
        : typeof args.files === "string"
          ? [args.files]
          : typeof args.path === "string"
            ? [args.path]
            : [];
      if (!rawFiles.length) return { output: "browser.upload 需要至少一个本地文件路径 files" };
      // 安全边界：向外部网页上传本机文件必须经过权限中心确认，防止恶意网页通过 Prompt 注入窃取本机私密文件
      if (this.deps.consent) {
        const curUrl = presence.snapshot(bot.id)?.url || "当前网页";
        const gate = await this.deps.consent.request(
          bot.id,
          "fs",
          `将本机文件上传至外部网页（${curUrl}）：\n${rawFiles.join("\n")}`,
          { unattended: !!turn.unattended, tool: "browser.upload", args, requiresStrongConsent: true },
        );
        if (!gate.granted) {
          this.deps.audit?.append({ botId: bot.id, cap: "fs", action: "browser.upload", args: rawFiles.join(", ").slice(0, 200), granted: false });
          return { output: "❌ 用户拒绝将该本机文件上传至网页" };
        }
      }
      const r = await presence.upload(bot.id, {
        ref: typeof args.ref === "string" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        files: rawFiles,
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "downloads") {
      const r = await presence.downloads(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "console") {
      const rawLv = String(args.level ?? "all").toLowerCase();
      const level = (rawLv === "error" || rawLv === "warn" ? rawLv : "all") as "all" | "error" | "warn";
      const r = await presence.consoleLogs(bot.id, {
        level,
        limit: args.limit != null ? Number(args.limit) : undefined,
        clear: args.clear === true || args.clear === "true",
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "network") {
      const r = await presence.networkLogs(bot.id, {
        failedOnly: args.failedOnly === true || args.failedOnly === "true",
        filter: typeof args.filter === "string" ? args.filter : undefined,
        includeBody: args.includeBody === true || args.includeBody === "true",
        limit: args.limit != null ? Number(args.limit) : undefined,
        clear: args.clear === true || args.clear === "true",
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "clearSession") {
      const r = await presence.clearSession(bot.id);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "type") {
      const text = String(args.text ?? args.data ?? "");
      if (!text) return { output: "browser.type 需要 text" };
      const clear = args.clear === undefined ? true : !(args.clear === false || args.clear === "false");
      const r = await presence.type(bot.id, {
        text,
        ref: typeof args.ref === "string" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        clear,
        submit: args.submit === true || args.submit === "true",
      });
      const redacted = text.includes("{{secret:") || /password|secret|token/i.test(String(args.ref ?? args.selector ?? ""));
      return { output: r.ok ? (redacted ? "已填入（内容已打码）" : r.output) : `❌ ${r.error}` };
    }
    if (action === "fillLogin") {
      const logins = this.deps.logins;
      if (!logins) return { output: "❌ 登录保险库未启用" };
      const gate = await this.ensureBrowserConsent(bot, undefined, turn);
      if (!gate.ok) return { output: gate.output };
      const key = String(args.loginId ?? args.id ?? args.website ?? args.login ?? "").trim();
      if (!key) return { output: "browser.fillLogin 需要 loginId 或 website（先 vault.login.list）" };
      const entry = logins.get(key);
      if (!entry) return { output: `❌ 找不到登录项「${key}」。用 vault.login.list 查看。` };
      const pass = logins.passwordOf(entry.id);
      if (!pass) return { output: `❌ 登录项「${entry.website}」没有可用密码（请用户在 Connect → 登录里替换密码）` };
      const userRef = typeof args.userRef === "string" ? args.userRef : typeof args.usernameRef === "string" ? args.usernameRef : undefined;
      const passRef = typeof args.passRef === "string" ? args.passRef : typeof args.passwordRef === "string" ? args.passwordRef : undefined;
      // 未指定 ref 时先 snapshot，按角色猜用户名/密码框
      let uRef = userRef;
      let pRef = passRef;
      if (!uRef || !pRef) {
        const snap = await presence.takeSnapshot(bot.id);
        if (!snap.ok) return { output: `❌ ${snap.error}` };
        const lines = snap.output.split("\n");
        for (const line of lines) {
          const ref = parseSnapshotRefLine(line);
          if (!ref) continue;
          const low = line.toLowerCase();
          if (!pRef && (low.includes("[redacted]") || low.includes("password") || low.includes("密码"))) pRef = ref;
          else if (!uRef && (low.includes("user") || low.includes("email") || low.includes("账号") || low.includes("用户") || low.includes("邮箱") || low.includes("手机") || low.includes("textbox"))) uRef = ref;
        }
      }
      if (!uRef && !pRef) return { output: "❌ 找不到用户名/密码输入框。先 browser.snapshot，再带 userRef / passRef 调用。" };
      if (uRef) {
        const ur = await presence.type(bot.id, { text: entry.username, ref: uRef });
        if (!ur.ok) return { output: `❌ 填用户名失败：${ur.error}` };
      }
      if (pRef) {
        const pr = await presence.type(bot.id, { text: pass, ref: pRef });
        if (!pr.ok) return { output: `❌ 填密码失败：${pr.error}` };
      }
      this.deps.audit?.append({
        botId: bot.id, cap: "browser:open", action: "browser.fillLogin",
        args: entry.id, granted: true, ok: true, detail: entry.website.slice(0, 120),
      });
      return { output: `已填入登录「${entry.website}」的用户名${pRef ? "和密码" : ""}（密码未展示）。若还需验证码，用 browser.takeover。` };
    }
    if (action === "takeover") {
      const reason = String(args.reason ?? args.why ?? "需要你完成验证码 / SSO / passkey 等敏感步骤").trim();
      const id = `takeover-${Date.now().toString(36)}`;
      presence.setTakeover(bot.id, reason);
      return {
        output: `请用户接管浏览器：${reason}。完成后点「我做完了，继续」。`,
        blocks: [{ type: "takeover", id, botId: bot.id, reason }],
        halt: true,
      };
    }
    if (action === "keys") {
      const keys = String(args.keys ?? args.data ?? args.text ?? "").trim();
      if (!keys) return { output: "browser.keys 需要 keys（如 enter / tab / escape）" };
      const r = await presence.keys(bot.id, keys);
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    if (action === "screenshot") {
      const annotate = args.annotate === true || args.annotate === "true";
      const r = await presence.screenshot(bot.id, { annotate });
      if (!r.ok) return { output: `❌ ${r.error}` };
      return {
        output: r.output,
        blocks: [{ type: "image", dataUrl: r.dataUrl, alt: r.title || r.url }],
      };
    }
    if (action === "pdf") {
      const r = await presence.pdf(bot.id, {
        filename: typeof args.filename === "string" ? args.filename : undefined,
        landscape: args.landscape === true || args.landscape === "true",
      });
      return { output: r.ok ? r.output : `❌ ${r.error}` };
    }
    return { output: "browser 支持 open / goto / snapshot / click / type / fillLogin / takeover / keys / read / screenshot / stop" };
  }

  /** 终端：open / read / write / keys / stop（cli.term 别名也走这里）。可带 cwd 指定目录。 */
  private async termTool(bot: Bot, args: Record<string, unknown>, turn: TurnCtx): Promise<ToolOutcome> {
    const presence = this.deps.codingPresence;
    if (!presence) return { output: "没有终端能力。" };
    const action = String(args.action ?? "read").trim();
    const wantCwd = args.cwd != null && String(args.cwd).trim() !== "";
    if (action === "open") {
      if (!this.deps.consent) return { output: "❌ 没有授权中心，拒绝打开终端。" };
      const resolved = this.resolveTermCwd(bot, args);
      if ("error" in resolved) return { output: resolved.error };
      const { cwd } = resolved;
      const desc = `打开交互终端（shell）\n目录：${cwd}`;
      const r = await this.deps.consent.requestTermOpen(bot.id, cwd, desc, {
        reasons: [
          "会在后台打开该目录的 shell（结果回写对话，没有独立终端面板）",
          "该目录会进入工程名单，作为终端槽位 / 派工 / 写仓默认目录",
          "点「总是允许此目录」后，开终端、打字、写文件和派 Coding CLI 都不再问",
        ],
        unattended: !!turn.unattended,
      });
      if (!r.granted) {
        this.deps.audit?.append({ botId: bot.id, cap: "term:open", action: "term.open", args: cwd, granted: false });
        return { output: "❌ 用户没有批准打开终端" };
      }
      const busy = this.resourceBusyMessage(resourceKeyCwd(cwd), bot.id, turn.sessionId);
      if (busy) return { output: busy };
      const opened = await presence.openShell(bot.id, cwd, { env: this.terminalEnv(bot, cwd, !!turn.unattended) });
      if ("error" in opened) {
        this.deps.audit?.append({ botId: bot.id, cap: "term:open", action: "term.open", args: cwd, granted: true, ok: false, detail: opened.error.slice(0, 200) });
        return { output: `❌ ${opened.error}` };
      }
      this.deps.audit?.append({ botId: bot.id, cap: "term:open", action: "term.open", args: cwd, granted: true, ok: true, detail: r.viaPathGrant ? "path-grant" : r.remembered ? "remembered" : "once" });
      this.recordSessionOrBotWorkDir(bot, turn.sessionId, cwd);
      const head = r.viaPathGrant ? "（目录已信任，本次未再弹窗）\n" : r.remembered ? "（已记住此目录可开终端）\n" : "";
      const prog = opened.program?.kind === "agent" ? opened.cli : "shell";
      const note = opened.notice ? `\n${opened.notice}` : "";
      const openedWord = opened.notice ? "已切到现有终端" : "已打开";
      const envNote = this.terminalEnvNote(bot, cwd, !!opened.notice);
      return { output: `${head}【后台终端】${prog} · ${opened.cwd} · ${openedWord}。结果会回写对话。改文件优先 fs.write / fs.edit；大改可可选 cli.agent。${envNote ? `\n${envNote}` : ""}${note}` };
    }
    let cwd: string | undefined;
    if (wantCwd || action === "stop") {
      const resolved = this.resolveTermCwd(bot, args);
      if ("error" in resolved) {
        if (wantCwd) return { output: resolved.error };
      } else {
        cwd = resolved.cwd;
        presence.focus(bot.id, cwd);
      }
    }
    if (action === "stop") {
      presence.stop(bot.id, "bot 结束了终端", cwd);
      return { output: cwd ? `终端已关掉（${cwd}）。` : "终端已关掉。" };
    }
    if (action === "read") {
      if (cwd) presence.focus(bot.id, cwd);
      const view = presence.snapshot(bot.id);
      if (!view || view.phase === "exited") return { output: "看着的这个目录还没有开着的终端。用 term.open 打开 shell，或 cli.agent 派 Coding CLI。" };
      const screen = presence.screenText(bot.id, view.cwd).trim() || "（屏幕还是空的）";
      const pose = postureSentence(view.posture ?? terminalPosture(screen));
      const prog = view.program?.kind === "agent" ? view.cli : "shell";
      return { output: `【终端屏幕 · ${prog} · ${view.cwd}】\n${pose}\n${screen}` };
    }
    if (action !== "write" && action !== "keys") return { output: "终端 action 是 open、read、write、keys 或 stop。可带 cwd 指定工程目录。" };
    const data = String(args.data ?? args.text ?? "");
    if (!data.trim() && action === "write") return { output: "term.write 需要 data（要打进去的内容）。" };
    if (action === "keys") {
      const decoded = decodeTermKeys(data);
      if ("error" in decoded) return { output: decoded.error };
      const result = await presence.tap(bot.id, decoded.data, cwd);
      return { output: result.output };
    }
    const result = await presence.type(bot.id, data, {
      cwd,
      timeoutMs: Math.min(Math.max(Number(args.timeoutMin ?? 3) * 60_000, 5_000), 20 * 60_000),
      signal: turn.signal,
      onProgress: turn.onToolProgress,
    });
    return { output: result.output };
  }

  /**
   * 渐进披露加载技能完整 SOP 手册：
   * 不再粗暴截取正文里含 git/curl/ls 的行硬跑 bash 吞掉整篇指南，而是把完整 SKILL.md 交回当前会话上下文，
   * 让 Bot 结合本机工具 / MCP / 浏览器 / 编码引擎按手册严谨执行。
   */
  private async runSkill(bot: Bot, key: string, args: Record<string, unknown>, originalText: string): Promise<{ output: string }> {
    const skill = this.deps.skills.get(key);
    if (!skill || (skill.owner && skill.owner !== bot.id)) return { output: `技能 ${key} 不存在` };
    if (!this.deps.skills.enabledFor(bot, skill)) return { output: `技能 ${key} 已对本 bot 关闭（详情页技能开关可重新启用）` };
    const body = this.deps.skills.loadBody(key);
    if (!body) return { output: `技能 ${key} 无指令正文` };
    const argStr = args && Object.keys(args).length ? `\n【调用参数】\n${JSON.stringify(args)}` : "";
    return {
      output: [
        `【技能「${skill.name}」（skill:${skill.key}）完整操作手册已加载】`,
        body.trim(),
        `\n【当前用户请求】\n${originalText}${argStr}`,
        "\n【执行要求】严格按照上方技能手册的步骤、验收与边界要求，使用你当前可用的真实工具（fs / bash / browser / mcp / cli.agent 等）完成交付。",
      ].join("\n\n"),
    };
  }

  /**
   * 回合结束后的记忆兜底：bot 自己调了 memory.add 就不再抽取。
   * 用户明说要记 / 定规范时按规则抽取；回复里声称「记下了」却没存时请模型抽取，保证说记住就真的落盘。
   */
  private async extractMemory(bot: Bot, userText: string | null, reply: string, savedByTool: boolean, autoEvent = false): Promise<MemoryEntry[]> {
    const events: MemoryEntry[] = [];
    const add = (d: MemoryDraft) => events.push(this.deps.memory.add(bot.id, { kind: d.kind, content: d.content, source: "user", namespace: d.scope === "all" ? "global" : undefined }));
    if (userText && !savedByTool) {
      const drafts = memoryFromText(userText);
      if (drafts.length) drafts.forEach(add);
      else if (CLAIMS_SAVED.test(reply)) {
        const ai = await this.memoryWithAI(bot, userText).catch(() => null);
        // 模型判断「没什么要记」（[]）就尊重它；只有模型调用失败时才原样记下，免得说了记住却没存
        (ai ?? [{ kind: "rule" as const, scope: "bot" as const, content: userText.trim().slice(0, 200) }]).forEach(add);
      }
    }
    // G11 工作日志：带日期的 event，便于「上周做了什么」检索（蒸馏仍不进 MEMORY.md）
    if (autoEvent && /完成|搞定|做完了|成功|已发送|已保存|已创建|简报/.test(reply)) {
      const day = new Date().toISOString().slice(0, 10);
      const line = reply.replace(/\s+/g, " ").trim().slice(0, 120);
      const content = `${day} 工作：${line}`;
      const recent = this.deps.memory.list(bot.id).filter((e) => e.kind === "event").slice(-8);
      if (!recent.some((e) => e.content === content || e.content.includes(line.slice(0, 40)))) {
        events.push(this.deps.memory.add(bot.id, { kind: "event", content, source: "auto", tags: ["work-log"] }));
      }
    }
    return events;
  }

  private async memoryWithAI(bot: Bot, userText: string): Promise<MemoryDraft[] | null> {
    const p = this.deps.providers.get(bot.providerId) ?? this.deps.providers.getDefault();
    if (!p) return null;
    const r = await this.deps.providers.complete(p, {
      system: `从用户这句话里提取需要长期记住的内容，只输出 JSON 数组，不要其他文字：
[{"kind":"rule|fact","scope":"bot|all","content":"一句可以长期使用的话"}]
rule = 给当前助手的做事要求、规范、角色分工（例：「你是主控，负责拆解和分派」）→ 默认 scope:bot。
fact = 关于用户本人的稳定信息或偏好（写成「用户……」：姓名、时区、称呼、长期习惯）→ 默认 scope:all（全员共享的少量用户事实）。
用户明说「所有 bot / 大家都」时 rule 也用 all。只是这一次的任务要求、临时截止不要记。登录/密钥/地址不进记忆。没有要记的返回 []。`,
      user: userText.slice(0, 2000),
      signal: AbortSignal.timeout(20_000),
    });
    const raw = r.text.match(/\[[\s\S]*\]/)?.[0];
    if (!raw) return null;
    const arr = JSON.parse(raw) as Partial<MemoryDraft>[];
    return arr
      .filter((x) => x && typeof x.content === "string" && x.content.trim())
      .map((x) => ({ kind: x.kind === "fact" ? "fact" : "rule", scope: x.scope === "all" ? "all" : "bot", content: x.content!.trim().slice(0, 300) }));
  }
}

