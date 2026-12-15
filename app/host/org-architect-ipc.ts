/**
 * AI 场景组织架构师（Scenario Org Architect）主进程 IPC 模块
 *
 * 严格 AI-Only 约束：
 * - 所有部门划分、角色搭配、群聊与自动化方案及二次调优均 100% 由真实 AI 模型生成
 * - 与普通对话统一走 providers.streamComplete 流式链路（全量支持 API / Ollama / agy / Claude / Codex / Cursor 等 CLI）
 * - 实时向渲染层推送思考/生成进度，支持用户手动取消；严格遵守 Air-Gap 断网护栏，绝不伪造本地静态模板
 */
import { ipcMain } from "electron";
import { randomUUID } from "node:crypto";
import {
  UNASSIGNED_SECTION_PLACEHOLDER,
  applyAiRefinePayload,
  attachExistingBotMatches,
  buildVariantFromExistingWorkspace,
  extractBalancedJsonObject,
  normalizeAiArchitectPayload,
  resolveProviderAndModelFromHint,
  type OrgArchitectResult,
  type OrgBlueprintVariant,
  type OrgEnvironmentContext,
  type OrgRefineResult,
  type OrgVariantTier,
} from "../../core/org-architect";
import { probeCodingAgents } from "../../core/coding-agents";
import { analyzeOrgHealth, type BotRuntimeTelemetry } from "../../core/org-optimizer";
import type { BudgetGovernor } from "../../core/budget-governor";
import type { ConsentCenter } from "../../core/consent-center";
import type { EventPipelineManager } from "../../core/event-pipelines";
import type { GroupRegistry } from "../../core/group-registry";
import type { McpServerConfig } from "../../core/mcp-client";
import type { PluginKernel } from "../../core/plugin-kernel";
import type { ProviderCenter } from "../../core/provider-center";
import type { Scheduler } from "../../core/scheduler";
import type { SkillRegistry } from "../../core/skill-registry";
import type { Store } from "../../core/store";
import type { DepartmentRecord, OrgDeploymentSnapshot, Provider } from "../../core/types";

export interface OrgArchitectIpcDeps {
  workspace: string;
  store: Store;
  providers: ProviderCenter;
  skills: SkillRegistry;
  consent?: ConsentCenter;
  groups?: GroupRegistry;
  scheduler?: Scheduler;
  pipelines?: EventPipelineManager;
  pluginKernel?: PluginKernel;
  allMcpServers: () => McpServerConfig[];
  governor?: BudgetGovernor;
  getTelemetry?: () => BotRuntimeTelemetry[];
  sendUi?: (channel: string, payload: unknown) => void;
}

function isLocalProvider(p: Provider): boolean {
  if (p.kind === "cli") return false;
  const url = String(p.baseUrl || "").toLowerCase();
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/.test(url);
}

function isProviderUsable(p: Provider, airGap: boolean): boolean {
  if (airGap) return isLocalProvider(p);
  if (p.kind === "cli") return Boolean(p.cliName || p.baseUrl);
  return Boolean(p.apiKey || isLocalProvider(p));
}

function formatProviderModelLabel(p: Provider): string {
  if (p.kind === "cli") {
    return p.model ? `${p.name} (${p.model})` : `${p.name}${p.cliName ? ` · ${p.cliName}` : ""}`;
  }
  return p.model ? `${p.name} · ${p.model}` : p.name;
}

export function registerOrgArchitectIpc(deps: OrgArchitectIpcDeps) {
  const {
    workspace,
    store,
    providers,
    skills,
    consent,
    groups,
    scheduler,
    pipelines,
    pluginKernel,
    allMcpServers,
    governor,
    getTelemetry,
    sendUi,
  } = deps;

  let activeAbort: AbortController | null = null;
  let canceledByUser = false;

  const runStreamedAiJson = async (
    llmProv: Provider,
    mode: "generate" | "refine",
    system: string,
    user: string,
    timeoutMs: number,
  ): Promise<string> => {
    // 若上一轮仍在跑，先干净取消
    if (activeAbort) {
      try { activeAbort.abort(); } catch { /* ignore */ }
    }
    const ctrl = new AbortController();
    activeAbort = ctrl;
    canceledByUser = false;

    const startedAt = Date.now();
    let thinkingChars = 0;
    let outputChars = 0;
    let lastEmit = 0;
    let timedOutKind: "idle" | "max" | null = null;
    const maxTimeoutMs = Math.max(timeoutMs, 10 * 60_000);

    const emitProgress = (phase: "connecting" | "thinking" | "generating", force = false) => {
      const now = Date.now();
      if (!force && now - lastEmit < 250) return;
      lastEmit = now;
      sendUi?.("orgArchitect:progress", {
        mode,
        phase,
        providerLabel: formatProviderModelLabel(llmProv),
        thinkingChars,
        outputChars,
        elapsedMs: now - startedAt,
      });
    };

    emitProgress("connecting", true);
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const bumpIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOutKind = "idle";
        try { ctrl.abort(); } catch { /* ignore */ }
      }, timeoutMs);
    };
    const maxTimer = setTimeout(() => {
      timedOutKind = "max";
      try { ctrl.abort(); } catch { /* ignore */ }
    }, maxTimeoutMs);
    bumpIdle();

    try {
      const completion = await providers.streamComplete(llmProv, {
        system,
        user,
        signal: ctrl.signal,
        _onChunk: (chunk) => {
          bumpIdle();
          if (chunk.type === "thinking" && chunk.text) {
            thinkingChars += chunk.text.length;
            emitProgress("thinking");
          } else if (chunk.type === "text" && chunk.text) {
            outputChars += chunk.text.length;
            emitProgress("generating");
          }
        },
      });
      if (canceledByUser) {
        throw new Error("已取消本次 AI 生成。");
      }
      if (timedOutKind) {
        throw new Error(
          timedOutKind === "max"
            ? `AI 模型（${formatProviderModelLabel(llmProv)}）总生成时长超过 ${Math.round(maxTimeoutMs / 60_000)} 分钟上限，请重试或精简场景。`
            : `AI 模型（${formatProviderModelLabel(llmProv)}）连续 ${Math.round(timeoutMs / 1000)} 秒无新输出，请重试或切换其他模型。`,
        );
      }
      return completion.text || "";
    } catch (err) {
      if (canceledByUser) {
        throw new Error("已取消本次 AI 生成。");
      }
      if (timedOutKind) {
        throw new Error(
          timedOutKind === "max"
            ? `AI 模型（${formatProviderModelLabel(llmProv)}）总生成时长超过 ${Math.round(maxTimeoutMs / 60_000)} 分钟上限，请重试或精简场景。`
            : `AI 模型（${formatProviderModelLabel(llmProv)}）连续 ${Math.round(timeoutMs / 1000)} 秒无新输出，请重试或切换其他模型。`,
        );
      }
      throw err;
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      if (activeAbort === ctrl) activeAbort = null;
    }
  };

  ipcMain.handle("orgArchitect:cancel", () => {
    if (activeAbort) {
      canceledByUser = true;
      try { activeAbort.abort(); } catch { /* ignore */ }
      activeAbort = null;
      return { ok: true };
    }
    return { ok: false };
  });

  const collectEnvContext = async (opts?: {
    preferredCwd?: string;
    preferredTier?: OrgVariantTier;
    strictIsolation?: boolean;
  }): Promise<OrgEnvironmentContext> => {
    const airGap = Boolean(governor?.get().airGapMode);
    const existingBots = store
      .listBots()
      .filter((b) => !b.hidden)
      .map((b) => ({
        id: b.id,
        name: b.name,
        role: b.role,
        persona: b.persona,
        section: b.section,
        isMaster: b.isMaster,
      }));

    const providerList = providers
      .list()
      .filter((p) => isProviderUsable(p, airGap))
      .map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        model: p.model,
        cliName: p.cliName,
        isDefault: p.isDefault,
      }));

    let installedClis: OrgEnvironmentContext["installedClis"] = [];
    try {
      const cliItems = await probeCodingAgents();
      installedClis = cliItems
        .filter((c) => c.installed || c.ready)
        .map((c) => ({ id: c.id, label: c.label, installed: c.installed, ready: c.ready }));
    } catch {
      installedClis = [];
    }

    const installedPlugins = (pluginKernel?.list() ?? []).map((p) => ({
      id: p.id,
      name: p.manifest?.name || p.id,
      description: p.manifest?.description,
      enabled: p.enabled,
    }));

    const mcpServers = (allMcpServers() ?? []).map((s) => ({
      id: s.id,
      name: s.name || s.id,
      enabled: s.enabled !== false,
    }));

    const skillList = (skills.list() ?? [])
      .filter((sk: any) => sk.enabled !== false && !sk.owner)
      .map((sk) => ({
        key: sk.key,
        name: sk.name,
        description: sk.description,
      }));

    return {
      existingBots,
      providers: providerList,
      installedClis,
      installedPlugins,
      mcpServers,
      skills: skillList,
      preferredCwd: opts?.preferredCwd?.trim() || undefined,
      preferredTier: opts?.preferredTier,
      strictIsolation: opts?.strictIsolation,
    };
  };

  const requireAiProvider = (requestedProviderId?: string): Provider => {
    const airGap = Boolean(governor?.get().airGapMode);
    const all = providers.list();
    const usable = all.filter((p) => isProviderUsable(p, airGap));

    if (requestedProviderId?.trim()) {
      const reqId = requestedProviderId.trim();
      const explicit = usable.find((p) => p.id === reqId);
      if (explicit) return explicit;
      const rawFound = all.find((p) => p.id === reqId);
      if (rawFound) {
        if (airGap && !isLocalProvider(rawFound)) {
          throw new Error(
            `当前已开启绝密断网模式（Air-Gap），所选模型「${formatProviderModelLabel(rawFound)}」需要外网连接，请切换为本机 Ollama / LMStudio 模型或关闭断网模式。`,
          );
        }
        throw new Error(
          `所选 AI 模型「${formatProviderModelLabel(rawFound)}」尚未配置有效密钥或未就绪，请在下拉框切换其他可用模型或前往「设置 → 模型与供应商」检查配置。`,
        );
      }
    }

    if (usable.length === 0) {
      if (airGap) {
        throw new Error(
          "当前处于绝密断网模式（Air-Gap），且未配置本机模型（Ollama / LMStudio）。请先配置本地模型或关闭绝密模式后再由 AI 生成部门搭配。",
        );
      }
      throw new Error(
        "未检测到可用的 AI 模型或已接入的 Coding CLI。请先在「设置 → 模型中心」配置大模型 / 本地 Ollama 或关联已登录的 Coding CLI 后再生成。",
      );
    }

    if (governor) {
      const routed = governor.routeProvider("chat", usable).provider;
      if (routed && usable.some((x) => x.id === routed.id)) return routed;
    }
    return usable.find((p) => p.isDefault) ?? usable[0]!;
  };

  ipcMain.handle("orgArchitect:environment", async () => {
    const env = await collectEnvContext();
    return {
      ...env,
      defaultWorkspace: workspace,
      airGapMode: Boolean(governor?.get().airGapMode),
    };
  });

  ipcMain.handle("orgArchitect:exportCurrent", () => {
    const allBots = store.listBots();
    const hiddenCount = allBots.filter((b) => b.hidden).length;
    const liveBots = allBots
      .filter((b) => !b.hidden)
      .map((b) => ({
        id: b.id,
        name: b.name,
        role: b.role,
        persona: b.persona,
        section: b.section,
        hidden: b.hidden,
        systemPrompt: b.systemPrompt,
        isMaster: b.isMaster,
        chiefOfStaff: b.chiefOfStaff,
        managedSections: b.managedSections,
        providerId: b.providerId,
        model: b.model,
        reasoning: b.reasoning,
        computer: b.computer,
        readOnlyBoundary: b.readOnlyBoundary,
        roleKind: b.roleKind,
        activationTags: b.activationTags,
        agentCli: b.agentCli,
        agentCwd: b.agentCwd,
        disabledSkills: b.disabledSkills,
        disabledPlugins: b.disabledPlugins,
        disabledMcpServers: b.disabledMcpServers,
        consentMode: consent?.botPermissionMode(b.id) ?? "ask",
        allowBrowser: consent?.has(b.id, "browser:open") ?? false,
      }));
    const liveDepartments = store.listDepartments();
    const liveGroups = groups?.list() ?? [];
    const liveRoutines = scheduler?.list() ?? [];
    const livePipelines = pipelines?.list() ?? [];
    const variant = buildVariantFromExistingWorkspace({
      bots: liveBots,
      departments: liveDepartments,
      groups: liveGroups,
      routines: liveRoutines,
      pipelines: livePipelines,
    });
    return {
      ...variant,
      variant,
      botCount: liveBots.length,
      hiddenCount,
      departmentCount: variant.departments.length,
      groupCount: liveGroups.length,
      routineCount: liveRoutines.length,
      pipelineCount: livePipelines.length,
    };
  });

  ipcMain.handle(
    "orgArchitect:resolveModelHint",
    (_e, input: { providerId?: string; modelHint?: string; agentCli?: string }) =>
      resolveProviderAndModelFromHint(input || {}, providers.list()),
  );

  ipcMain.handle(
    "orgArchitect:syncDepartments",
    (
      _e,
      items: Array<{
        name: string;
        mission?: string;
        boundaryNote?: string;
        color?: string;
        defaultCwd?: string;
      }>,
    ) => {
      let count = 0;
      for (const d of Array.isArray(items) ? items : []) {
        const name = String(d?.name || "").trim();
        if (!name || name === UNASSIGNED_SECTION_PLACEHOLDER || name === "未分组协作池") continue;
        store.upsertDepartment({
          name,
          mission: d.mission,
          boundaryNote: d.boundaryNote,
          color: d.color,
          defaultCwd: d.defaultCwd,
        });
        count++;
      }
      sendUi?.("app:changed", "bots");
      return { ok: true, count };
    },
  );

  ipcMain.handle("orgArchitect:listSnapshots", () =>
    store.listOrgSnapshots().map((s) => ({
      id: s.id,
      label: s.label,
      createdAt: s.createdAt,
      botCount: s.bots.filter((x) => !x.bot.hidden).length,
      departmentCount: s.departments.length,
      groupCount: s.groups.length,
    })),
  );

  ipcMain.handle("orgArchitect:createSnapshot", (_e, rawLabel?: string) => {
    const now = Date.now();
    const allBots = store.listBots();
    const snap: OrgDeploymentSnapshot = {
      id: `orgsnap-${now.toString(36)}-${randomUUID().slice(0, 6)}`,
      label: String(rawLabel || "").trim().slice(0, 80) || "组织架构变更前自动快照",
      createdAt: now,
      bots: allBots.map((b) => ({
        bot: structuredClone(b),
        consentMode: consent?.botPermissionMode(b.id) ?? "ask",
        allowBrowser: consent?.has(b.id, "browser:open") ?? false,
        cliAgentPaths: (consent?.listCliAgentPaths(b.id) ?? []).map((g) => g.prefix),
        termOpenPaths: (consent?.listTermOpenPaths(b.id) ?? []).map((g) => g.prefix),
      })),
      departments: structuredClone(store.listDepartments()),
      groups: structuredClone(groups?.list() ?? []),
      taskIds: (scheduler?.list() ?? []).map((t) => t.id),
      pipelineIds: (pipelines?.list() ?? []).map((p) => p.id),
    };
    store.saveOrgSnapshot(snap);
    return {
      ok: true,
      id: snap.id,
      label: snap.label,
      createdAt: snap.createdAt,
      botCount: snap.bots.length,
    };
  });

  ipcMain.handle("orgArchitect:restoreSnapshot", (_e, snapshotId: string) => {
    const snap = store.getOrgSnapshot(String(snapshotId || "").trim());
    if (!snap) {
      throw new Error("未找到对应的组织快照，可能已被清理。");
    }

    // 1. 恢复全体智能体实体配置与权限护栏
    store.replaceAllBots(snap.bots.map((entry) => entry.bot));
    if (consent) {
      for (const entry of snap.bots) {
        const bid = entry.bot.id;
        consent.setPermissionMode(bid, entry.consentMode);
        if (entry.allowBrowser) {
          consent.grant(bid, "browser:open", { note: "org-snapshot:restore" });
        } else {
          consent.revoke(bid, "browser:open");
        }
        consent.revokeCliAgentPath(bid);
        for (const p of entry.cliAgentPaths) consent.grantCliAgentPath(bid, p);
        for (const p of entry.termOpenPaths) consent.grantTermOpenPath(bid, p);
      }
    }

    // 2. 恢复一等公民部门元数据
    store.replaceDepartments(snap.departments as DepartmentRecord[]);

    // 3. 恢复群聊编制（清理快照之后新建的群，还原已有群成员与设置）
    if (groups) {
      const snapGroupById = new Map(snap.groups.map((g) => [g.id, g]));
      const snapGroupByName = new Map(snap.groups.map((g) => [g.name, g]));
      for (const curGrp of groups.list()) {
        if (!snapGroupById.has(curGrp.id) && !snapGroupByName.has(curGrp.name)) {
          groups.remove(curGrp.id);
        }
      }
      for (const sg of snap.groups) {
        const cur = groups.get(sg.id) ?? groups.findByName(sg.name);
        if (cur) {
          groups.update(cur.id, {
            name: sg.name,
            members: sg.members.slice(0, 16),
            settings: sg.settings,
          });
        } else if (sg.members.length >= 2) {
          const created = groups.create(sg.name, sg.admin || "user", sg.members.slice(0, 16));
          if (sg.settings) groups.update(created.id, { settings: sg.settings });
        }
      }
    }

    // 4. 清理本次部署后新增的定时例行与事件流水线
    if (scheduler) {
      const keepTasks = new Set(snap.taskIds);
      for (const t of [...scheduler.list()]) {
        if (!keepTasks.has(t.id)) scheduler.delete(t.id);
      }
    }
    if (pipelines) {
      const keepPipes = new Set(snap.pipelineIds);
      for (const p of [...pipelines.list()]) {
        if (!keepPipes.has(p.id)) pipelines.remove(p.id);
      }
    }

    sendUi?.("app:changed", "bots");
    sendUi?.("app:changed", "groups");
    sendUi?.("app:changed", "tasks");
    return {
      ok: true,
      restoredBots: snap.bots.filter((x) => !x.bot.hidden).length,
      restoredDepartments: snap.departments.length,
      restoredGroups: snap.groups.length,
      label: snap.label,
    };
  });

  ipcMain.handle("orgArchitect:diagnose", () => {
    return analyzeOrgHealth(store.listBots(), getTelemetry?.() ?? []);
  });

  ipcMain.handle(
    "orgArchitect:generate",
    async (
      _e,
      scenarioInput: string,
      opts?: {
        preferredCwd?: string;
        preferredTier?: OrgVariantTier;
        strictIsolation?: boolean;
        providerId?: string;
        allTiers?: boolean;
      },
    ): Promise<OrgArchitectResult> => {
      const scenario = String(scenarioInput || "").trim();
      if (!scenario) {
        throw new Error("请先输入你的任务或业务场景描述。");
      }

      const llmProv = requireAiProvider(opts?.providerId);
      const env = await collectEnvContext(opts);

      const cliSummary = (env.installedClis ?? []).map((c) => c.id).join(", ") || "无";
      const mcpSummary =
        (env.mcpServers ?? [])
          .filter((m) => m.enabled)
          .map((m) => m.id)
          .slice(0, 12)
          .join(", ") || "无";
      const pluginSummary =
        (env.installedPlugins ?? [])
          .filter((p) => p.enabled)
          .map((p) => p.id)
          .slice(0, 10)
          .join(", ") || "无";
      const existingBotSummary =
        (env.existingBots ?? [])
          .slice(0, 12)
          .map((b) => `${b.name}(${b.role}${b.section ? `,${b.section}` : ""}${b.isMaster ? ",主控" : ""})`)
          .join("；") || "暂无";

      const skillSummary =
        (env.skills ?? [])
          .slice(0, 14)
          .map((s) => s.key)
          .join(", ") || "无";
      const allTiersMode = opts?.allTiers === true;
      const tierRequirement = allTiersMode
        ? `- 必须紧扣用户具体业务场景，给出 3 套差异化梯度方案：tier="lite"(2~3人精干铁三角，默认高产出推荐)、tier="balanced"(3~4人制衡)、tier="enterprise"(5~6人跨部门全编制)。`
        : `- 【极速最优单方案模式】：只输出最适合本场景的 1 套最优活编制方案（variants 仅 1 项，速度提升 3 倍），优先复用【现有智能体】与【本机技能/MCP】，并一并产出首份可执行 initialContract 交付契约草案！`;

      const systemPrompt = `你是 Harness OS v5 智能活组织架构师（100% 通用多智能体操作系统）。
【硬性执行约束】
- 严禁调用任何工具（不要读文件、不要执行命令、不要联网搜索、不要反问用户）！
- 直接一次性输出严格合法的紧凑 JSON（不要任何前后解释文字），文字精炼高密度（每条职责/红线 15~30 字以内），以最快速度输出完整方案。
${tierRequirement}
- 【意图自动推理（零配置智能）】：
  1) 自动判断任务周期 executionHorizon："quick"（单次短交付）| "long_running"（大项目/多阶段/需 Autopilot Clean-Room 跨里程碑无人值守）| "recurring"（周期运营/巡检）；
  2) 从本机已有 Skills / MCP 中为每个岗位自动挑选最匹配的 boundSkills / boundMcps（绝不编造不存在的技能名）；
  3) 同时生成 initialContract（含 2~5 项可客观验收的 deliverables，带 dependsOn、rubric 质量红线与 ownedPaths），让用户「部署即一键开工」。
- 【高产出反官僚铁律（全行业通用）】：
  1) 禁止叠床架屋生成多个职能重叠的纯审阅/质检/红队岗：精干/标准方案只保留 1 个「独立质检与合规终审官」（roleKind="evaluator", readOnlyBoundary=true）；
  2) 任何窄领域专岗必须设 roleKind="specialist" 并填写 activationTags（触发关键词数组），确保无关任务 0ms 自动跳过不空转；
  3) 主控（roleKind="coordinator"）改为 ROI 结果导向（冻结交付契约 → 交主力一次成型 → 1 次独立终审翻绿），绝不写「严禁直接干小事/必须经过全部部门」；
  4) 群聊默认 maxTurns=4（日常 0ms notify 广播，仅争议才限 1 轮讨论）。
- 执行与独立审阅/合规/风控必须分权：
  1) 独立审阅/合规/安全/法务/风控岗设 roleKind="evaluator"、readOnlyBoundary=true、consentMode="ask"、computer="off"；
  2) 核心生产/调研/运营/编码执行岗设 roleKind="producer"、readOnlyBoundary=false、consentMode="auto"；
  3) computer 仅代表宿主机桌面键鼠 GUI，绝大多数岗位设 computer="off"。

输出 JSON 结构：
{
  "domainLabel": "场景领域短标题",
  "recommendedTier": "lite"|"balanced"|"enterprise",
  "rationale": "1句核心拆分、复用与周期判断理由",
  "variants": [
    {
      "tier": "lite"|"balanced"|"enterprise",
      "title": "方案名",
      "badge": "如 2部门 · 3成员 · 长程巡航",
      "summary": "1句适用场景与优势",
      "executionHorizon": "quick"|"long_running"|"recurring",
      "departments": [{"name":"部门名","mission":"1句使命","boundaryNote":"1句权限边界"}],
      "members": [
        {
          "name": "岗位名",
          "role": "头衔",
          "persona": "简短风格词",
          "section": "所属部门名",
          "roleKind": "coordinator"|"producer"|"evaluator"|"specialist",
          "activationTags": ["仅窄专岗填触发关键词，否则空数组"],
          "boundSkills": ["可选：从本机Skills挑最匹配的key"],
          "boundMcps": ["可选：从本机MCP挑最匹配的id"],
          "isMaster": false,
          "chiefOfStaff": false,
          "managedSections": [],
          "reasoning": "auto"|"always"|"off",
          "basePrompt": "1~2句贴合场景的执行指令",
          "boundary": {
            "responsibilities": ["职责1","职责2"],
            "forbidden": ["红线1","红线2"],
            "humanGates": ["人工拍板节点1"],
            "handoffTo": ["交接岗位名"],
            "consentMode": "ask"|"auto",
            "readOnlyBoundary": false,
            "computer": "off"|"host",
            "allowBrowser": false,
            "agentCli": "可选CLI"
          }
        }
      ],
      "groups": [{"name":"协同群名","goal":"群目标","memberNames":["成员1","成员2"],"maxTurns":4}],
      "routines": [{"name":"可选例行名","botName":"成员名","cron":"0 9 * * 1-5","prompt":"简短巡检指令"}],
      "pipelines": [],
      "recommendedPlugins": ["@harness/context-guard"],
      "initialContract": {
        "title": "首份交付契约标题",
        "goal": "1句可验收终极目标",
        "domain": "general"|"research"|"content"|"commerce"|"audit"|"ops"|"coding",
        "deliverables": [
          {"id":"D1","title":"可验收交付项","kind":"artifact"|"research"|"code","dependsOn":[],"rubric":["客观验收标准1"],"ownedPaths":[]}
        ]
      }
    }
  ]
}`;

      const userPrompt = [
        `请直接输出纯 JSON（严禁调用任何工具），为以下场景定制${allTiersMode ? " 3 套" : " 1 套最优"}多智能体活组织与首份交付契约草案：`,
        `【场景描述】${scenario.slice(0, 1400)}`,
        `【本机环境】CLI: ${cliSummary} | Skills: ${skillSummary} | 插件: ${pluginSummary} | MCP: ${mcpSummary}`,
        `【现有智能体（优先复用）】${existingBotSummary}`,
        opts?.preferredCwd ? `【绑定目录】${opts.preferredCwd}` : "",
        opts?.strictIsolation ? `【严格隔离】全员默认 consentMode="ask"，非必要一律 computer="off"。` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const rawText = await runStreamedAiJson(llmProv, "generate", systemPrompt, userPrompt, 180_000);
      const parsed = extractBalancedJsonObject(rawText);
      if (!parsed) {
        throw new Error(
          `AI 模型（${formatProviderModelLabel(llmProv)}）未返回合法的 JSON 结构，请点击重试或切换其他模型。`,
        );
      }

      const result = normalizeAiArchitectPayload(parsed, {
        scenario,
        providerId: llmProv.id,
        providerName: llmProv.name,
        modelLabel: formatProviderModelLabel(llmProv),
        env,
      });

      if (!result) {
        throw new Error(
          `AI 模型（${formatProviderModelLabel(llmProv)}）生成的方案缺少有效部门或成员，请补充场景细节后重试。`,
        );
      }

      return result;
    },
  );

  ipcMain.handle(
    "orgArchitect:refine",
    async (
      _e,
      input: {
        scenario: string;
        instruction: string;
        currentVariant: OrgBlueprintVariant;
        strictIsolation?: boolean;
        providerId?: string;
      },
    ): Promise<OrgRefineResult> => {
      const instruction = String(input.instruction || "").trim();
      if (!instruction) {
        throw new Error("请输入你希望 AI 优化或调整边界的指令。");
      }

      const llmProv = requireAiProvider(input.providerId);
      const env = await collectEnvContext({ strictIsolation: input.strictIsolation });
      const current = attachExistingBotMatches(input.currentVariant, env.existingBots, {
        preserveUserChoices: true,
      });

      const systemPrompt = `你是 Harness OS v5 多智能体组织架构师。
【硬性执行约束】
- 严禁调用任何工具（不要读文件、不要执行命令、不要搜索、不要反问用户），直接一次性输出严格合法的紧凑 JSON！
- 优先输出【增量变更补丁 patch】（只写本次新增、修改或停用的部门/岗位/群聊/例行/流水线，引擎会自动无损合并）！
- 必须完整保留并按需优化 roleKind（coordinator|producer|evaluator|specialist）与 activationTags（窄专岗唤醒词）；独立审阅/风控/法务/合规岗设 roleKind="evaluator"、readOnlyBoundary=true、consentMode="ask"、computer="off"；群聊默认 maxTurns=4。

输出 JSON 结构（推荐使用 patch 增量模式）：
{
  "rationale": "1句优化思路",
  "changeLog": ["具体改动1", "具体改动2"],
  "patch": {
    "title": "可选新标题",
    "summary": "可选新摘要",
    "upsertDepartments": [{"targetName":"原名(重命名时填)","name":"部门名","mission":"1句使命","boundaryNote":"1句边界"}],
    "removeDepartments": ["要移除的部门名"],
    "globalBoundaryOverride": {"consentMode":"可选:全员统一改为ask/auto"},
    "upsertMembers": [
      {
        "targetName": "修改已有成员时填原名，新增成员不填",
        "name": "岗位名",
        "role": "头衔",
        "persona": "风格词",
        "section": "所属部门名",
        "roleKind": "coordinator"|"producer"|"evaluator"|"specialist",
        "activationTags": ["窄专岗触发词，否则省略"],
        "isMaster": false,
        "chiefOfStaff": false,
        "managedSections": [],
        "reasoning": "auto"|"always"|"off",
        "basePrompt": "1~2句执行指令",
        "boundary": {
          "responsibilities": ["职责1"],
          "forbidden": ["红线1"],
          "humanGates": ["人工拍板节点1"],
          "handoffTo": ["交接岗位名"],
          "consentMode": "ask"|"auto"|"always",
          "readOnlyBoundary": false,
          "computer": "off"|"host",
          "allowBrowser": false,
          "agentCli": "可选CLI"
        }
      }
    ],
    "disableMembers": ["需停用的成员名"],
    "removeMembers": ["需彻底移除的成员名"],
    "upsertGroups": [{"name":"群名","goal":"目标","memberNames":["成员1","成员2"],"maxTurns":8}],
    "removeGroups": ["需移除的群名"],
    "clearRoutines": false,
    "upsertRoutines": [{"name":"例行名","botName":"成员名","cron":"0 9 * * 1-5","prompt":"巡检指令"}],
    "removeRoutines": ["需移除的例行名"],
    "clearPipelines": false,
    "upsertPipelines": [{"name":"流水线名","description":"说明","trigger":{"kind":"git_change|folder_watch|webhook_inbound|schedule","watchPath":"路径","cron":"可选"},"steps":[{"title":"步骤","botName":"成员名","promptTemplate":"指令"}],"createIssueOnFinish":false}],
    "removePipelines": ["需移除的流水线名"]
  }
}`;

      const compactCurrent = {
        tier: current.tier,
        title: current.title,
        departments: current.departments.map((d) => ({
          name: d.name,
          mission: d.mission,
          boundaryNote: d.boundaryNote,
        })),
        members: current.members.map((m) => ({
          name: m.name,
          enabled: m.enabled,
          role: m.role,
          section: m.section,
          roleKind: m.roleKind,
          activationTags: m.activationTags?.length ? m.activationTags : undefined,
          isMaster: m.isMaster || undefined,
          chiefOfStaff: m.chiefOfStaff || undefined,
          managedSections: m.managedSections?.length ? m.managedSections : undefined,
          consentMode: m.boundary.consentMode,
          readOnlyBoundary: Boolean(m.boundary.readOnlyBoundary),
          computer: m.boundary.computer !== "off" ? m.boundary.computer : undefined,
          allowBrowser: m.boundary.allowBrowser || undefined,
          agentCli: m.boundary.agentCli,
          handoffTo: m.boundary.handoffTo,
          forbiddenCount: m.boundary.forbidden.length,
        })),
        groups: current.groups.map((g) => ({
          name: g.name,
          goal: g.goal,
          memberNames: g.memberNames,
          maxTurns: g.maxTurns,
        })),
        routines: current.routines.map((r) => ({ name: r.name, botName: r.botName, cron: r.cron })),
        pipelines: current.pipelines.map((p) => ({ name: p.name, trigger: p.trigger.kind })),
      };

      const userPrompt = [
        `请直接输出纯 JSON（严禁调用任何工具，优先使用 patch 只输出增量变更，不要重复输出未改动成员）：`,
        `【原始场景】${String(input.scenario || "").slice(0, 600)}`,
        `【当前组织快照（共 ${current.members.length} 位成员）】${JSON.stringify(compactCurrent)}`,
        `【本次优化与边界指令】${instruction.slice(0, 600)}`,
      ].join("\n\n");

      const rawText = await runStreamedAiJson(llmProv, "refine", systemPrompt, userPrompt, 150_000);
      const parsed = extractBalancedJsonObject(rawText);
      if (!parsed || (!parsed.patch && !parsed.operations && !parsed.variant)) {
        throw new Error(
          `AI 模型（${formatProviderModelLabel(llmProv)}）未返回有效的优化草案 JSON，已保留当前编辑内容，请重试或换用其他模型。`,
        );
      }

      const normalized = applyAiRefinePayload(current, parsed, {
        instruction,
        env,
      });

      if (!normalized) {
        throw new Error(
          `AI 模型（${formatProviderModelLabel(llmProv)}）优化后的草案缺少有效成员，已保留原方案不变，请调整指令后重试。`,
        );
      }

      const rawLogs = Array.isArray(parsed.changeLog)
        ? parsed.changeLog.map((x) => String(x).trim()).filter(Boolean)
        : [];

      return {
        variant: normalized,
        source: "llm",
        providerId: llmProv.id,
        providerName: llmProv.name,
        modelLabel: formatProviderModelLabel(llmProv),
        changeLog: rawLogs.length > 0 ? rawLogs.slice(0, 8) : [`已按「${instruction.slice(0, 32)}」完成 AI 优化`],
        rationale: String(parsed.rationale ?? "已完成 AI 增量优化。").trim().slice(0, 240),
      };
    },
  );
}
