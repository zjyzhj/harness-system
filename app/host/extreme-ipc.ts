/**
 * Wave 2–4 极限能力 IPC 宿主模块：
 * - SQLite WAL + FTS5 全文索引与自动热备
 * - Durable Run Journal（崩溃断点续跑）
 * - Budget Governor（预算熔断 / 分层路由 / 飞行模式 / 影子演练 / Touch ID 策略）
 * - APFS CoW 工作区快照 + Seatbelt 沙箱 + 出站 DLP 脱敏
 * - macOS Touch ID 原生生物认证 + 副屏拆窗（Tear-off Stage）
 * - 返工自进化闭环（Correction → Rule）+ Time-Capsule 脱敏复盘导出
 * - 反向开放：Harness Bot 本地 MCP Server
 */
import { app, BrowserWindow, ipcMain, nativeTheme, powerSaveBlocker, systemPreferences } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "../../core/store";
import type { IssueBoard } from "../../core/issue-board";
import type { BotRuntime } from "../../core/bot-runtime";
import type { FileCheckpointStore } from "../../core/file-checkpoint";
import type { SecretStore } from "../../core/secret-store";
import type { ConsentCenter } from "../../core/consent-center";
import { contentText } from "../../core/types";
import { DecisionInboxStore } from "../../core/decision-inbox";
import { AutopilotEngine } from "../../core/autopilot-engine";
import { globalResourceLocks } from "../../core/resource-lock";
import type { DeliverableKind, MissionDomain } from "../../core/mission-contract";
import { SqliteSearchIndex, createDataSafetyBackup } from "../../core/sqlite-index";
import { DurableRunJournal } from "../../core/run-journal";
import { BudgetGovernor, type GovernorConfig } from "../../core/budget-governor";
import { DlpGuard } from "../../core/dlp-guard";
import { DryRunStage } from "../../core/dry-run-stage";
import {
  buildSeatbeltProfile,
  captureWorkspaceSnapshot,
  isSeatbeltAvailable,
  listWorkspaceSnapshots,
  restoreWorkspaceSnapshot,
} from "../../core/os-sandbox";
import { SelfEvolveLoop, buildTimeCapsuleTrace } from "../../core/self-evolve-loop";
import { HarnessLocalMcpServer } from "../../core/mcp-server-bridge";
import { writeHarnessMcpToExternalClient, type ExternalMcpWriteTarget } from "../../core/external-ecosystem-importer";
import { getInstalledUpstreamSdkStatus, upgradeUpstreamSdks } from "../../core/upstream-sdk-runner";
import { mergeWorktreeBranch, removeWorktree } from "../../core/git-worktree";
import { runVerifyPipeline } from "../../core/verify-pipeline";
import { projectContractToTodoSteps } from "../../core/mission-contract";

export interface ExtremeIpcDeps {
  home: string;
  distDir: string;
  store: Store;
  board: IssueBoard;
  memory: {
    add: (botId: string, entry: { kind: "fact" | "rule" | "note"; content: string }) => unknown;
    search?: (botId: string, q: string, limit?: number) => Array<{ kind: string; content: string }>;
  };
  getPipelines?: () => {
    list: () => Array<{ id: string; name: string; enabled: boolean; trigger: { kind: string }; runCount: number; lastStatus?: string }>;
    triggerPipeline: (id: string, ctx: { payload?: string }) => Promise<{ id: string; status: string; error?: string }>;
  } | null;
  secrets: SecretStore;
  checkpoints: FileCheckpointStore;
  governor?: BudgetGovernor;
  dlp?: DlpGuard;
  dryRunStage?: DryRunStage;
  decisions?: DecisionInboxStore;
  consent?: ConsentCenter;
  notifyUser?: (title: string, body: string) => void;
  getRuntime: () => BotRuntime;
  getGroupDecisions?: (groupIdOrName: string) => { groupId: string; groupName: string; decisions: string[] } | null;
  dispatchIssue: (id: string, extra?: string) => Promise<{ ok: boolean; sessionId?: string; error?: string }>;
  getInspectorEvents: (sessionId: string) => unknown[];
  getUsageSummary: () => unknown;
  sendUi: (channel: string, payload: unknown) => void;
}

export function registerExtremeIpc(deps: ExtremeIpcDeps) {
  const { home, distDir, store, board, memory, secrets, checkpoints, getRuntime, dispatchIssue, getInspectorEvents, getUsageSummary, sendUi } = deps;

  const sqliteIndex = new SqliteSearchIndex(home);
  const runJournal = new DurableRunJournal(home);
  const governor = deps.governor ?? new BudgetGovernor(home);
  const dlp = deps.dlp ?? new DlpGuard();
  const dryRunStage = deps.dryRunStage ?? new DryRunStage();
  const selfEvolve = new SelfEvolveLoop(home);
  const decisions = deps.decisions ?? new DecisionInboxStore(home);
  let powerBlockerId: number | null = null;
  const autopilot = new AutopilotEngine({
    missions: getRuntime().getMissionStore()!,
    decisions,
    resourceLocks: globalResourceLocks,
    executeWave: async (wave) => {
      const bot = store.getBot(wave.botId);
      if (!bot) return { ok: false, error: "找不到执行 Bot" };
      const rt = getRuntime();
      const wavePrompt = [
        `【Autopilot Clean-Room Wave #${wave.waveIndex}${wave.escalateMode ? " · 策略升级会诊模式" : ""}】`,
        wave.handoffMarkdown,
        "",
        `本波次聚焦推进以下 ${wave.deliverables.length} 项就绪交付物：`,
        ...wave.deliverables.map(
          (d) =>
            `- [${d.id}] ${d.title}${d.rubric?.length ? `（Rubric: ${d.rubric.join("；")}）` : ""}${d.ownedPaths?.length ? `（路径: ${d.ownedPaths.join(", ")}）` : ""}`,
        ),
        "",
        wave.escalateMode
          ? "上一波次未产生客观进度增量，请先用 subagent.spawn(mode='oracle') 或根因排查定位真正卡点，调整执行策略后再落地并验证。"
          : "请直接落地实质交付物并运行 mission.verify；遇到需人类拍板的抉择请调用 human.decision 挂起对应分支而不阻塞其它项。",
      ].join("\n");
      try {
        const res = await rt.handleStream(
          {
            bot,
            from: "user",
            text: wavePrompt,
            sessionId: wave.cleanSessionId,
            history: [],
          },
          {
            signal: wave.signal,
            unattended: true,
            onBlock: (b) => {
              sendUi("chat:stream", { ...b, sessionId: wave.rootSessionId, botId: bot.id });
            },
          },
        );
        const text = (res?.text || "").trim();
        const is429 = /\b429\b|rate.?limit|quota|too many requests/i.test(text);
        return { ok: !is429, rateLimited: is429, summary: text.slice(0, 260) };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { ok: false, rateLimited: /\b429\b|rate.?limit/i.test(msg), error: msg };
      }
    },
    onCheckpoint: async (contract, waveIndex) => {
      if (contract.workspaceDir) {
        await captureWorkspaceSnapshot(contract.workspaceDir, wsSnapRoot, `autopilot-w${waveIndex}-${contract.missionId}`).catch(() => {});
      }
    },
    onPowerLockChange: (active) => {
      try {
        if (active && powerBlockerId === null) {
          powerBlockerId = powerSaveBlocker.start("prevent-app-suspension");
        } else if (!active && powerBlockerId !== null) {
          if (powerSaveBlocker.isStarted(powerBlockerId)) powerSaveBlocker.stop(powerBlockerId);
          powerBlockerId = null;
        }
      } catch { /* ignore in headless test */ }
    },
    onStateChange: (state) => {
      sendUi("autopilot:changed", state);
      sendUi("app:changed", "mission");
    },
    onNotify: (title, body, state) => {
      deps.notifyUser?.(title, body);
      if (state.deliverySummary) {
        store.addMessage({
          sessionId: state.rootSessionId,
          from: state.botId,
          to: "user",
          role: "assistant",
          content: state.deliverySummary,
          kind: "chat",
          createdAt: Date.now(),
        });
        sendUi("messages:new", { sessionId: state.rootSessionId, from: state.botId, to: "user" });
      }
    },
  });

  // 绑定任务级 Scoped Lease 租约至 ConsentCenter：租约目录内安全读写/构建免弹窗，越界或外发仍严格拦截
  deps.consent?.setScopedLeaseChecker((cap, pathHint) => {
    if (!pathHint) return false;
    const lease = autopilot.getActiveLeaseForPath(pathHint);
    if (!lease) return false;
    if (lease.denyExternalSend && (cap === "webhook:out" || cap === "bash:net" || cap === "fs:send")) return false;
    if (cap === "fs" || cap === "cli:agent" || cap === "term:open" || cap === "bash:read" || cap === "bash:dev" || cap === "bash:io") {
      return lease.allowExecInRoots || cap === "fs";
    }
    return false;
  });

  // 用户在异步拍板收件箱点选后：自动解除分支挂起，如 Autopilot 处于 paused_human 则自动续跑
  decisions.onResolved((item) => {
    const rt = getRuntime();
    const missions = rt.getMissionStore();
    if (missions) {
      missions.clearAwaitingDecision(
        item.sessionId,
        item.id,
        `${item.chosenOptionId}: ${item.chosenLabel}${item.note ? `（${item.note}）` : ""}`,
      );
    }
    store.addMessage({
      sessionId: item.sessionId,
      from: "user",
      to: item.botId,
      role: "user",
      content: `【已完成异步拍板】「${item.title}」→ 选择 [${item.chosenOptionId}] ${item.chosenLabel}${item.note ? `\n补充说明：${item.note}` : ""}`,
      kind: "chat",
      createdAt: Date.now(),
    });
    sendUi("decisions:changed", { id: item.id, status: item.status });
    sendUi("app:changed", "mission");
    if (item.missionId) {
      const st = autopilot.getState(item.missionId);
      if (st && st.status === "paused_human") {
        try {
          autopilot.start({ rootSessionId: st.rootSessionId, botId: st.botId });
        } catch { /* ignore */ }
      }
    }
  });
  const wsSnapRoot = join(home, "ws-snapshots");
  const detachedWins = new Map<string, BrowserWindow>();

  // 同步注册钥匙串里的已知密钥值到内存 DLP（仅用于脱敏检测，绝不落盘明文）
  const syncDlpSecrets = () => {
    dlp.clearSecrets();
    try {
      for (const s of secrets.list()) {
        const val = secrets.get(s.name);
        if (val) dlp.registerSecret(s.name, val);
      }
    } catch { /* ignore */ }
  };
  syncDlpSecrets();

  // 启动后异步增量回填既有会话到 FTS5，避免历史消息搜不到
  if (sqliteIndex.available) {
    setTimeout(() => {
      try {
        sqliteIndex.backfillFromStore(store, (c) => contentText(c as any));
      } catch { /* ignore */ }
    }, 300);
  }

  // 会话删除时同步清理 FTS5 索引
  store.onSessionDeleted((sid) => {
    try { sqliteIndex.deleteSession(sid); } catch { /* ignore */ }
  });

  // 新消息落盘时实时写入 SQLite FTS5 索引
  store.onMessageAdded((m) => {
    if (!sqliteIndex.available) return;
    try {
      const sess = store.getSession(m.sessionId);
      sqliteIndex.indexMessage({
        sessionId: m.sessionId,
        botId: sess?.botId ?? m.from,
        msgId: m.id ?? Date.now(),
        role: m.role,
        createdAt: m.createdAt,
        content: contentText(m.content),
      });
    } catch { /* ignore */ }
  });

  // 反向开放：Harness Bot 本地 MCP Server
  const localMcp = new HarnessLocalMcpServer({
    homeDir: home,
    listBots: () =>
      store.listBots().filter((b) => !b.hidden).map((b) => ({
        id: b.id,
        name: b.name,
        role: b.role,
        isMaster: b.isMaster,
      })),
    listIssues: () =>
      board.list().map((i) => ({
        id: i.id,
        title: i.title,
        status: i.status,
        priority: i.priority,
        assigneeBotId: i.assigneeBotId,
      })),
    createIssue: (input) => {
      const created = board.create({
        title: input.title,
        description: input.description,
        priority: (input.priority as any) ?? "medium",
        assigneeBotId: input.assigneeBotId,
      });
      if (input.autoStart && created.assigneeBotId) {
        void dispatchIssue(created.id);
      }
      sendUi("issues:changed", { id: created.id });
      return { id: created.id, title: created.title, status: created.status };
    },
    updateIssue: (id, patch) => {
      const res = board.update(id, patch as any);
      if (!res.ok) return null;
      sendUi("issues:changed", { id: res.issue.id });
      return { id: res.issue.id, title: res.issue.title, status: res.issue.status, priority: res.issue.priority };
    },
    searchMemory: (query, botId) => {
      if (!memory.search) return [];
      const botsToSearch = botId
        ? store.listBots().filter((b) => b.id === botId || b.name === botId)
        : store.listBots().filter((b) => !b.hidden).slice(0, 8);
      const out: Array<{ botId: string; kind: string; content: string }> = [];
      for (const b of botsToSearch) {
        const hits = memory.search(b.id, query, 5) ?? [];
        for (const h of hits) {
          out.push({ botId: b.id, kind: h.kind, content: dlp.scrub(h.content).text });
        }
      }
      return out.slice(0, 20);
    },
    listPipelines: () => {
      const mgr = deps.getPipelines?.();
      if (!mgr) return [];
      return mgr.list().map((p) => ({
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        triggerKind: p.trigger.kind,
        runCount: p.runCount,
        lastStatus: p.lastStatus,
      }));
    },
    triggerPipeline: async (pipelineId, payload) => {
      const mgr = deps.getPipelines?.();
      if (!mgr) return { ok: false, error: "流水线引擎尚未就绪" };
      const run = await mgr.triggerPipeline(pipelineId, { payload: payload || "外部 MCP 客户端触发" });
      return { ok: run.status === "ok", runId: run.id, status: run.status, error: run.error };
    },
    onCallLogged: () => sendUi("app:changed", "localMcp"),
    askBot: async (botId, prompt) => {
      const bot = store.getBot(botId) ?? store.listBots().find((b) => b.name === botId || b.isMaster);
      if (!bot) throw new Error(`找不到智能体：${botId}`);
      const sid = `mcp-${bot.id}-${Date.now().toString(36)}`;
      store.ensureSession(sid, bot.id, `[MCP] ${prompt.slice(0, 32)}`);
      const res = await getRuntime().handleStream(
        {
          bot,
          from: "user",
          text: prompt,
          sessionId: sid,
          history: [],
        },
        { onBlock: () => {} },
      );
      return dlp.scrub(res.text || "").text;
    },
  });
  if (localMcp.getConfig().enabled) {
    void localMcp.start();
  }

  // ---- Wave 2: SQLite FTS5 & Backup ----
  ipcMain.handle("extreme:searchFts", (_e, q: string, opts?: { botId?: string; limit?: number }) =>
    sqliteIndex.search(String(q || ""), opts));
  ipcMain.handle("extreme:searchStats", () => sqliteIndex.stats());
  ipcMain.handle("extreme:createBackup", (_e, tag?: string) => createDataSafetyBackup(home, tag || "manual"));

  // ---- Wave 2: Durable Run Journal（断点续跑） ----
  ipcMain.handle("extreme:journalInterrupted", () => runJournal.listInterrupted());
  ipcMain.handle("extreme:journalDismiss", (_e, runId: string) => ({ ok: runJournal.dismiss(String(runId || "")) }));
  ipcMain.handle("extreme:journalResume", async (_e, runId: string) => {
    const rec = runJournal.listInterrupted().find((r) => r.runId === String(runId || ""));
    if (!rec) return { ok: false, error: "未找到该中断任务记录" };
    runJournal.dismiss(rec.runId);
    const resumePrompt = runJournal.buildResumePrompt(rec);
    if (rec.kind === "issue" && rec.issueId) {
      return dispatchIssue(rec.issueId, resumePrompt);
    }
    const bot = store.getBot(rec.botId);
    if (!bot) return { ok: false, error: "找不到原智能体" };
    const newRun = runJournal.startRun({ kind: "chat", botId: bot.id, sessionId: rec.sessionId, prompt: resumePrompt });
    void getRuntime()
      .handleStream(
        {
          bot,
          from: "user",
          text: resumePrompt,
          sessionId: rec.sessionId,
          history: store.listMessages(rec.sessionId).filter((m) => m.kind !== "event").slice(-24),
        },
        {
          onBlock: (b) => sendUi("chat:stream", { ...b, sessionId: rec.sessionId, botId: bot.id }),
        },
      )
      .then(() => runJournal.finishRun(newRun.runId, "completed"))
      .catch((e) => runJournal.finishRun(newRun.runId, "failed", e instanceof Error ? e.message : String(e)))
      .finally(() => sendUi("chat:stream", { type: "stream_end", sessionId: rec.sessionId, botId: bot.id }));
    return { ok: true, sessionId: rec.sessionId };
  });

  // ---- Wave 2: Budget Governor & Routing ----
  ipcMain.handle("extreme:governorGet", () => governor.get());
  ipcMain.handle("extreme:governorSet", (_e, patch: Partial<GovernorConfig>) => {
    const next = governor.update(patch ?? {});
    sendUi("app:changed", "governor");
    return next;
  });
  ipcMain.handle("extreme:routerStatus", async () => {
    const cfg = governor.get();
    const rt = getRuntime();
    return rt.getSmartRouter().snapshot({
      providers: store.listProviders(),
      preferMatureCliForCoding: cfg.preferMatureCliForCoding !== false,
      enableSmartTierRouting: cfg.enableSmartTierRouting !== false,
      maxParallelSubagents: cfg.maxParallelSubagents ?? 4,
      airGapMode: !!cfg.airGapMode,
      tierPins: {
        fastProviderId: cfg.fastProviderId || undefined,
        codingProviderId: cfg.codingProviderId || undefined,
        oracleProviderId: cfg.oracleProviderId || undefined,
      },
    });
  });
  ipcMain.handle("extreme:routerResetHealth", () => {
    getRuntime().getSmartRouter().resetHealth();
    sendUi("app:changed", "governor");
    return { ok: true };
  });
  ipcMain.handle("extreme:upstreamSdkStatus", () =>
    getInstalledUpstreamSdkStatus(governor.get().defaultCodingEngine || "opencode-sdk"),
  );
  ipcMain.handle("extreme:upstreamSdkUpgrade", async () => {
    const res = await upgradeUpstreamSdks();
    sendUi("app:changed", "governor");
    return res;
  });
  ipcMain.handle(
    "extreme:worktreeMerge",
    async (
      _e,
      input: { repoPath: string; worktreePath: string; branch: string; cleanup?: boolean },
    ) => {
      const repoPath = String(input?.repoPath ?? "").trim();
      const worktreePath = String(input?.worktreePath ?? "").trim();
      const branch = String(input?.branch ?? "").trim();
      if (!repoPath || !branch) {
        return { ok: false, error: "需要提供有效的 repoPath 与 branch" };
      }
      const res = await mergeWorktreeBranch(repoPath, worktreePath || repoPath, branch, {
        cleanup: input?.cleanup !== false,
        autoStashMain: true,
      });
      sendUi("files:changed", { path: repoPath });
      return res;
    },
  );
  ipcMain.handle(
    "extreme:worktreeDiscard",
    async (_e, input: { repoPath: string; worktreePath: string; branch?: string }) => {
      const repoPath = String(input?.repoPath ?? "").trim();
      const worktreePath = String(input?.worktreePath ?? "").trim();
      const branch = input?.branch ? String(input.branch).trim() : undefined;
      if (!repoPath || !worktreePath) {
        return { ok: false, error: "需要提供有效的 repoPath 与 worktreePath" };
      }
      const res = await removeWorktree(repoPath, worktreePath, {
        deleteBranch: true,
        ...(branch ? { branch } : {}),
      });
      return res;
    },
  );

  // ---- Wave 3: APFS Workspace Snapshot + Seatbelt + DLP + Touch ID + Tear-off Window ----
  ipcMain.handle("extreme:snapshotCapture", (_e, workspaceDir: string, label?: string) =>
    captureWorkspaceSnapshot(String(workspaceDir || ""), wsSnapRoot, label));
  ipcMain.handle("extreme:snapshotList", () => listWorkspaceSnapshots(wsSnapRoot));
  ipcMain.handle("extreme:snapshotRestore", (_e, snapshotId: string) =>
    restoreWorkspaceSnapshot(wsSnapRoot, String(snapshotId || "")));
  ipcMain.handle("extreme:seatbeltStatus", () => ({
    available: isSeatbeltAvailable(),
    platform: process.platform,
  }));
  ipcMain.handle("extreme:seatbeltPreview", (_e, workspaceDir: string, allowNetwork = true) =>
    buildSeatbeltProfile({ workspaceDir: String(workspaceDir || home), allowNetwork: !!allowNetwork }));
  ipcMain.handle("extreme:dryRunList", (_e, sessionId?: string) =>
    dryRunStage.list(sessionId ? String(sessionId) : undefined));
  ipcMain.handle("extreme:dryRunReject", (_e, id: string) => {
    const item = dryRunStage.reject(String(id || ""));
    if (item) sendUi("dryrun:changed", { sessionId: item.sessionId });
    return { ok: !!item, item };
  });
  ipcMain.handle("extreme:dryRunClear", (_e, sessionId?: string) => {
    dryRunStage.clear(sessionId ? String(sessionId) : undefined);
    sendUi("dryrun:changed", { sessionId: sessionId || null });
    return { ok: true };
  });
  ipcMain.handle("extreme:dryRunApprove", async (_e, id: string) => {
    const item = dryRunStage.get(String(id || ""));
    if (!item) return { ok: false, error: "找不到该影子演练提案" };
    if (item.status !== "pending") return { ok: false, error: `该提案当前状态为 ${item.status}，无法重复执行` };
    const bot = store.getBot(item.botId);
    if (!bot) return { ok: false, error: "找不到对应智能体" };
    try {
      const outcome = await getRuntime().executeApprovedDryRun(bot, item);
      dryRunStage.markApplied(item.id, outcome.output);
      sendUi("dryrun:changed", { sessionId: item.sessionId });
      sendUi("app:changed", "checkpoints");
      return { ok: !outcome.output.startsWith("❌"), output: outcome.output, item };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle("extreme:dlpScrub", (_e, text: string) => {
    syncDlpSecrets();
    return dlp.scrub(String(text ?? ""));
  });

  ipcMain.handle("extreme:touchIdStatus", () => ({
    available: process.platform === "darwin" && typeof systemPreferences.canPromptTouchID === "function" && systemPreferences.canPromptTouchID(),
  }));
  ipcMain.handle("extreme:touchIdAuth", async (_e, reason?: string) => {
    if (process.platform !== "darwin" || !systemPreferences.canPromptTouchID?.()) {
      return { ok: false, unavailable: true, error: "当前设备不支持 Touch ID" };
    }
    try {
      await systemPreferences.promptTouchID(String(reason || "批准 Harness Bot 执行高风险操作"));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Touch ID 验证已取消" };
    }
  });

  ipcMain.handle("extreme:tearOffStage", (_e, mode: "diffs" | "timeline" | "artifact" | "plugins" | "board" | "realm" | "realm-mini", ctx?: { botId?: string; sessionId?: string }) => {
    const safeMode = ["diffs", "timeline", "artifact", "plugins", "board", "realm", "realm-mini"].includes(mode) ? mode : "diffs";
    const query: Record<string, string> = { detached: safeMode };
    if (ctx?.botId) query.botId = String(ctx.botId);
    if (ctx?.sessionId) query.sessionId = String(ctx.sessionId);
    const existing = detachedWins.get(safeMode);
    if (existing && !existing.isDestroyed()) {
      if (ctx?.sessionId || ctx?.botId) {
        const entry = join(distDir, "renderer-v2", "index.html");
        void existing.loadFile(entry, { query });
      }
      existing.focus();
      return { ok: true, reused: true };
    }
    const isDark = nativeTheme.shouldUseDarkColors;
    const isRealm = safeMode === "realm";
    const isRealmMini = safeMode === "realm-mini";
    const win = new BrowserWindow({
      width: isRealm ? 1320 : isRealmMini ? 440 : safeMode === "board" ? 1160 : 680,
      height: isRealm ? 820 : isRealmMini ? 320 : 780,
      minWidth: isRealmMini ? 340 : 460,
      minHeight: isRealmMini ? 240 : 480,
      alwaysOnTop: isRealmMini,
      titleBarStyle: isRealm || isRealmMini ? "hiddenInset" : "default",
      title: `Harness Bot · ${isRealm ? "灵境全息空间指挥舱" : isRealmMini ? "迷你灵境悬浮舱" : safeMode === "board" ? "任务看板" : safeMode === "diffs" ? "Diff 审阅舞台" : safeMode === "timeline" ? "行动时间轴" : safeMode === "plugins" ? "自定义插件舞台" : "Artifact 画布"}`,
      backgroundColor: isRealm || isRealmMini ? "#050912" : isDark ? "#0a0b0e" : "#f6f5f1",
      webPreferences: {
        preload: join(distDir, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const entry = join(distDir, "renderer-v2", "index.html");
    void win.loadFile(entry, { query });
    detachedWins.set(safeMode, win);
    win.on("closed", () => detachedWins.delete(safeMode));
    return { ok: true, reused: false };
  });

  // ---- Wave 4: Self-Evolve Correction → Rule + Time-Capsule Export + Local MCP Server ----
  ipcMain.handle("extreme:evolveRecord", (_e, input: { botId: string; kind: "diff_rework" | "undo" | "steer"; note: string; path?: string }) =>
    selfEvolve.recordCorrection(input));
  ipcMain.handle("extreme:evolvePending", (_e, botId?: string) => selfEvolve.listPending(botId));
  ipcMain.handle("extreme:evolvePromote", (_e, id: string) => {
    const cand = selfEvolve.setStatus(String(id || ""), "promoted");
    if (!cand) return { ok: false, error: "找不到候选规范" };
    memory.add(cand.botId, { kind: "rule", content: cand.rule });
    sendUi("app:changed", "memory");
    return { ok: true, candidate: cand };
  });
  ipcMain.handle("extreme:evolveDismiss", (_e, id: string) => ({
    ok: !!selfEvolve.setStatus(String(id || ""), "dismissed"),
  }));

  ipcMain.handle("extreme:exportTimeCapsule", (_e, sessionId: string) => {
    const sid = String(sessionId || "");
    if (!sid) return { ok: false, error: "无效会话" };
    syncDlpSecrets();
    const sess = store.getSession(sid);
    const bot = sess?.botId ? store.getBot(sess.botId) : null;
    const capsule = buildTimeCapsuleTrace({
      sessionId: sid,
      title: sess?.title || sid,
      botName: bot?.name,
      messages: store.listMessages(sid),
      checkpoints: checkpoints.list(sid, 100),
      inspectorEvents: getInspectorEvents(sid),
      usage: getUsageSummary(),
      dlp,
    });
    const outPath = join(app.getPath("downloads"), `harness-trace-${sid.slice(0, 20)}-${Date.now().toString(36)}.json`);
    writeFileSync(outPath, JSON.stringify(capsule, null, 2), "utf8");
    return { ok: true, path: outPath, redactedSecretsCount: capsule.redactedSecretsCount };
  });

  ipcMain.handle("extreme:localMcpStatus", () => localMcp.status());
  ipcMain.handle("extreme:localMcpSetEnabled", (_e, enabled: boolean, port?: number) => localMcp.setEnabled(!!enabled, port));
  ipcMain.handle("extreme:localMcpRotateToken", () => localMcp.rotateToken());
  ipcMain.handle("extreme:localMcpWriteClient", async (_e, target: ExternalMcpWriteTarget) => {
    const cfg = localMcp.getConfig();
    if (!cfg.enabled) {
      await localMcp.setEnabled(true, cfg.port);
    }
    const st = localMcp.status();
    return writeHarnessMcpToExternalClient({
      target,
      endpointUrl: st.endpoint,
      token: st.token,
    });
  });

  // ---- v4 通用交付契约、ROI 效能遥测、分级验证与群决议一键编入契约 ----
  ipcMain.handle("extreme:missionStatus", (_e, sessionId: string) => {
    const sid = String(sessionId || "");
    const rt = getRuntime();
    const sess = sid ? store.getSession(sid) : undefined;
    const bot = sess?.botId ? store.getBot(sess.botId) : undefined;
    const contract = sid ? (rt.getMissionStore()?.get(sid, bot?.agentCwd) ?? null) : null;
    const roi = sid ? rt.getSessionRoi(sid) : { coordCalls: 0, productiveCalls: 0, coordMs: 0, productiveMs: 0, productivePct: 100, microCodeWrites: 0, updatedAt: Date.now() };
    const apState = contract ? autopilot.getState(contract.missionId) : null;
    const pendingDecisions = decisions.list({ status: "pending" });
    return { contract, roi, autopilot: apState, pendingDecisionsCount: pendingDecisions.length };
  });

  // ---- v5 异步人工拍板收件箱 + Autopilot 长程巡航 + 编组一键开工 ----
  ipcMain.handle("extreme:decisionsList", (_e, opts?: { status?: "pending" | "resolved" | "dismissed"; sessionId?: string }) =>
    decisions.list(opts),
  );
  ipcMain.handle("extreme:decisionResolve", (_e, id: string, optionId: string, note?: string) => {
    const resolved = decisions.resolve(String(id || ""), String(optionId || ""), note);
    if (!resolved) return { ok: false, error: "找不到该待拍板项" };
    return { ok: true, item: resolved };
  });
  ipcMain.handle("extreme:decisionDismiss", (_e, id: string) => {
    const ok = decisions.dismiss(String(id || ""));
    sendUi("decisions:changed", { id, status: "dismissed" });
    return { ok };
  });

  ipcMain.handle(
    "extreme:autopilotStart",
    (_e, input: { sessionId: string; botId?: string; maxWaves?: number; workspaceDir?: string; leaseRoots?: string[] }) => {
      const sid = String(input?.sessionId || "").trim();
      const sess = store.getSession(sid);
      const botId = String(input?.botId || sess?.botId || "").trim();
      if (!sid || !botId) return { ok: false, error: "缺少 sessionId 或 botId" };
      const bot = store.getBot(botId);
      const wsDir = input?.workspaceDir || bot?.agentCwd;
      const contract = getRuntime().getMissionStore()?.get(sid, wsDir);
      if (!contract) return { ok: false, error: "当前会话尚未初始化 MissionContract 契约，请先冻结交付契约。" };
      if (input?.leaseRoots?.length) {
        autopilot.grantLease({ missionId: contract.missionId, allowedRoots: input.leaseRoots });
      }
      const state = autopilot.start({
        rootSessionId: sid,
        botId,
        workspaceDir: wsDir,
        maxWaves: input?.maxWaves,
      });
      return { ok: true, state };
    },
  );
  ipcMain.handle("extreme:autopilotStop", (_e, missionId: string) => ({
    ok: autopilot.stop(String(missionId || "")),
  }));
  ipcMain.handle("extreme:autopilotStatus", (_e, missionId?: string) =>
    missionId ? autopilot.getState(String(missionId)) : autopilot.listRuns(),
  );

  ipcMain.handle(
    "extreme:missionInitFromDraft",
    (
      _e,
      input: {
        sessionId: string;
        botId: string;
        workspaceDir?: string;
        autoStartAutopilot?: boolean;
        draft: {
          title: string;
          goal: string;
          domain?: MissionDomain;
          deliverables: Array<{
            id?: string;
            title: string;
            kind?: DeliverableKind;
            dependsOn?: string[];
            rubric?: string[];
            ownedPaths?: string[];
            ownerRole?: string;
          }>;
        };
      },
    ) => {
      const rt = getRuntime();
      const missions = rt.getMissionStore();
      if (!missions) return { ok: false, error: "交付契约引擎未初始化" };
      const contract = missions.init({
        sessionId: input.sessionId,
        title: input.draft.title,
        goal: input.draft.goal,
        domain: input.draft.domain ?? "general",
        workspaceDir: input.workspaceDir,
        deliverables: input.draft.deliverables.map((d, i) => ({
          id: d.id || `D${i + 1}`,
          title: d.title,
          kind: d.kind,
          acceptanceCriteria: d.rubric ?? [],
          dependsOn: d.dependsOn,
          rubric: d.rubric,
          ownedPaths: d.ownedPaths,
          ownerRole: d.ownerRole,
        })),
        actor: "org-architect",
      });
      const steps = projectContractToTodoSteps(contract);
      rt.getTodoLedger().upsert(input.sessionId, input.botId, { title: contract.title, steps });
      let apState = null;
      if (input.autoStartAutopilot) {
        apState = autopilot.start({ rootSessionId: input.sessionId, botId: input.botId, workspaceDir: input.workspaceDir });
      }
      sendUi("app:changed", "mission");
      return { ok: true, contract, autopilot: apState };
    },
  );

  ipcMain.handle("extreme:missionVerify", async (_e, sessionId: string, maxLevel?: "L0" | "L1" | "L2") => {
    const sid = String(sessionId || "");
    const rt = getRuntime();
    const sess = sid ? store.getSession(sid) : undefined;
    const bot = sess?.botId ? store.getBot(sess.botId) : undefined;
    const missions = rt.getMissionStore();
    const contract = sid && missions ? missions.get(sid, bot?.agentCwd) : null;
    const report = await runVerifyPipeline({
      contract,
      workspaceDir: contract?.workspaceDir ?? bot?.agentCwd,
      maxLevel: maxLevel ?? "L2",
    });
    if (contract && missions) {
      const updated = missions.save({
        ...contract,
        latestVerify: {
          level: report.l2?.ran ? "L2" : report.l1?.ran ? "L1" : "L0",
          ok: report.ok,
          summary: [report.l0.summary, report.l1?.ran ? report.l1.summary : "", report.l2?.ran ? report.l2.summary : ""].filter(Boolean).join(" ｜ "),
          screenshots: report.screenshots.length ? report.screenshots : undefined,
          at: Date.now(),
        },
      });
      sendUi("app:changed", "mission");
      return { ok: report.ok, report, contract: updated };
    }
    return { ok: report.ok, report, contract: null };
  });

  ipcMain.handle("extreme:groupCompileMission", (_e, groupIdOrName: string, sessionId?: string) => {
    const rt = getRuntime();
    const missions = rt.getMissionStore();
    if (!missions) return { ok: false, error: "交付契约引擎未初始化" };
    const hit = deps.getGroupDecisions?.(String(groupIdOrName || ""));
    if (!hit) return { ok: false, error: "找不到该群聊" };
    if (!hit.decisions.length) return { ok: false, error: "当前群公告板暂无【已定】决议可编译" };
    const targetSid = String(sessionId || `group-${hit.groupId}`);
    const contract = missions.init({
      sessionId: targetSid,
      title: `${hit.groupName} 决议交付`,
      goal: `落盘执行群聊「${hit.groupName}」已敲定的全部 ${hit.decisions.length} 项决议`,
      domain: "general",
      deliverables: hit.decisions.map((d, i) => ({ id: `G${i + 1}`, title: d, acceptanceCriteria: [d] })),
      actor: "user",
    });
    const steps = projectContractToTodoSteps(contract);
    rt.getTodoLedger().upsert(targetSid, "group", { title: contract.title, steps });
    sendUi("app:changed", "mission");
    return { ok: true, count: hit.decisions.length, contract };
  });

  return { sqliteIndex, runJournal, governor, dlp, dryRunStage, selfEvolve, localMcp, syncDlpSecrets, decisions, autopilot };
}
