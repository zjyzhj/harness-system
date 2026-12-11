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
import { app, BrowserWindow, ipcMain, nativeTheme, systemPreferences } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "../../core/store";
import type { IssueBoard } from "../../core/issue-board";
import type { BotRuntime } from "../../core/bot-runtime";
import type { FileCheckpointStore } from "../../core/file-checkpoint";
import type { SecretStore } from "../../core/secret-store";
import { contentText } from "../../core/types";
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
  getRuntime: () => BotRuntime;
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
    });
  });
  ipcMain.handle("extreme:routerResetHealth", () => {
    getRuntime().getSmartRouter().resetHealth();
    sendUi("app:changed", "governor");
    return { ok: true };
  });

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

  ipcMain.handle("extreme:tearOffStage", (_e, mode: "diffs" | "timeline" | "artifact" | "plugins" | "board", ctx?: { botId?: string; sessionId?: string }) => {
    const safeMode = ["diffs", "timeline", "artifact", "plugins", "board"].includes(mode) ? mode : "diffs";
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
    const win = new BrowserWindow({
      width: safeMode === "board" ? 1160 : 680,
      height: 780,
      minWidth: 460,
      minHeight: 480,
      title: `Harness Bot · ${safeMode === "board" ? "任务看板" : safeMode === "diffs" ? "Diff 审阅舞台" : safeMode === "timeline" ? "行动时间轴" : safeMode === "plugins" ? "自定义插件舞台" : "Artifact 画布"}`,
      backgroundColor: isDark ? "#0a0b0e" : "#f6f5f1",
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

  return { sqliteIndex, runJournal, governor, dlp, dryRunStage, selfEvolve, localMcp, syncDlpSecrets };
}
