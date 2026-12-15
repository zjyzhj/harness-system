/**
 * 外部消息渠道桥接 + 文件改动快照 + 任务进度面板 + 上下文压缩 + 本地知识库 IPC
 * 从 app/main.ts 拆出，独立维护。
 */
import { app, dialog, ipcMain, shell, type BrowserWindow } from "electron";
import { realpathSync } from "node:fs";
import { ChannelBridgeManager, verifyChannelCredentials, type ChannelKind } from "../../core/channel-bridge";
import type { FileCheckpointStore } from "../../core/file-checkpoint";
import type { LocalKnowledgeBase } from "../../core/local-rag";
import type { ProviderCenter } from "../../core/provider-center";
import type { BotRuntime } from "../../core/bot-runtime";
import type { SelfEvolveLoop } from "../../core/self-evolve-loop";
import { compactSession, getSessionContextStats } from "../../core/session-context";
import type { Store } from "../../core/store";

export interface PowerToolsIpcDeps {
  home: string;
  store: Store;
  providers: ProviderCenter;
  runtime: BotRuntime;
  checkpoints: FileCheckpointStore;
  knowledgeBase: LocalKnowledgeBase;
  sessionPlans: Map<string, { title?: string; steps: Array<{ title: string; status: string }>; updatedAt: number }>;
  getSelfEvolve?: () => SelfEvolveLoop | null;
  getMainWin: () => BrowserWindow | null;
  sendUi: (channel: string, payload: unknown) => void;
}

export function registerPowerToolsIpc(deps: PowerToolsIpcDeps) {
  const { home, store, providers, runtime, checkpoints, knowledgeBase, sessionPlans, getSelfEvolve, getMainWin, sendUi } = deps;

  const recordUndoEvolve = (id: string) => {
    const evolve = getSelfEvolve?.();
    if (!evolve) return;
    const rec = checkpoints.get(id);
    if (!rec?.botId) return;
    const shortName = rec.path.split(/[\\/]/).pop() || rec.path;
    evolve.recordCorrection({
      botId: rec.botId,
      kind: "undo",
      note: `用户撤销了对 ${shortName} 的改动（工具 ${rec.tool}），后续修改该文件须先核实上下文与影响范围`,
      path: rec.path,
    });
  };

  // ---- 文件改动快照 & 一键撤销/重做/局部块回滚（File Checkpoint） ----
  ipcMain.handle("checkpoints:list", (_e, sessionId?: string) => checkpoints.list(sessionId ? String(sessionId) : undefined));
  ipcMain.handle("checkpoints:detail", (_e, id: string) => checkpoints.getFullDiff(String(id ?? "")));
  ipcMain.handle("checkpoints:netBySession", (_e, sessionId: string) => checkpoints.netBySession(String(sessionId ?? "")));
  ipcMain.handle("checkpoints:undo", (_e, id: string, opts?: { force?: boolean }) => {
    const safeId = String(id ?? "");
    const res = checkpoints.undo(safeId, opts);
    if (res?.ok) recordUndoEvolve(safeId);
    return res;
  });
  ipcMain.handle("checkpoints:redo", (_e, id: string, opts?: { force?: boolean }) => checkpoints.redo(String(id ?? ""), opts));
  ipcMain.handle("checkpoints:revertHunk", (_e, id: string, hunkIndex: number, opts?: { force?: boolean }) => {
    const safeId = String(id ?? "");
    const res = checkpoints.revertHunk(safeId, Number(hunkIndex) || 0, opts);
    if (res?.ok) recordUndoEvolve(safeId);
    return res;
  });
  ipcMain.handle("checkpoints:undoBatch", (_e, ids: string[], opts?: { force?: boolean }) => {
    const safeIds = Array.isArray(ids) ? ids.map(String) : [];
    const res = checkpoints.undoBatch(safeIds, opts);
    if (res?.ok && safeIds[0]) recordUndoEvolve(safeIds[0]);
    return res;
  });

  // ---- Agent 实时任务进度面板（内存态优先，重启后自动回源磁盘持久化 SessionTodoLedger） ----
  ipcMain.handle("plan:get", (_e, sessionId: string) => {
    const sid = String(sessionId || "");
    const mem = sessionPlans.get(sid);
    if (mem && mem.steps.length > 0) return mem;
    const persisted = runtime.getTodoLedger().get(sid);
    if (persisted && persisted.steps.length > 0) {
      const hydrated = {
        title: persisted.title,
        steps: persisted.steps.map((s) => ({ title: s.title, status: s.status })),
        updatedAt: persisted.updatedAt,
      };
      sessionPlans.set(sid, hydrated);
      return hydrated;
    }
    return mem ?? null;
  });
  ipcMain.handle("plan:clear", (_e, sessionId: string) => {
    const sid = String(sessionId || "");
    sessionPlans.delete(sid);
    runtime.getTodoLedger().clear(sid);
    sendUi("plan:state", { sessionId: sid, steps: [] });
    return { ok: true };
  });

  // ---- 外部消息渠道桥接（Telegram 双向长轮询 / 飞书・企微・Slack 出站推送） ----
  const channelBridges = new ChannelBridgeManager(home, async (ev) => {
    const bot = store.getBot(ev.botId) ?? store.listBots().find((b) => b.isMaster) ?? store.listBots()[0];
    if (!bot) return "本机还没有可用的 bot";
    store.ensureSession(ev.sessionId, bot.id, `${ev.kind.toUpperCase()} · ${ev.senderName || ev.chatId}`);
    // 外部 IM 双向会话不传 unattended:true，确保 Ask 模式下依然向 IM 推送远程拍板卡（「允许 <id>」）而非静默越权执行或注入密钥
    const r = await runtime.handleStream(
      {
        bot,
        from: "user",
        text: ev.text,
        sessionId: ev.sessionId,
        history: store.listMessages(ev.sessionId).filter((m) => m.kind !== "event").slice(-40),
      },
      { onBlock: () => {} },
    );
    sendUi("messages:new", { sessionId: ev.sessionId, from: bot.id, to: "user" });
    return r.text;
  });

  app.on("before-quit", () => {
    channelBridges.stopAll();
  });

  ipcMain.handle("channels:list", () => channelBridges.list());
  ipcMain.handle(
    "channels:upsert",
    (
      _e,
      input: {
        id?: string;
        kind: ChannelKind;
        name: string;
        botId: string;
        enabled?: boolean;
        botToken?: string;
        appToken?: string;
        appId?: string;
        appSecret?: string;
        allowedChatIds?: string[];
        webhookUrl?: string;
        signSecret?: string;
        targetEmail?: string;
        remoteApproval?: boolean;
        requireMention?: boolean;
      },
    ) => channelBridges.upsert(input),
  );
  ipcMain.handle("channels:verify", async (_e, input: any) => verifyChannelCredentials(input));
  ipcMain.handle("channels:reconnect", (_e, id: string) => channelBridges.reconnect(String(id || "")));
  ipcMain.handle("channels:events", (_e, channelId?: string, limit?: number) =>
    channelBridges.recentEvents(channelId ? String(channelId) : undefined, limit ? Number(limit) : 30),
  );
  ipcMain.handle("channels:setEnabled", (_e, id: string, enabled: boolean) => channelBridges.setEnabled(String(id || ""), !!enabled));
  ipcMain.handle("channels:remove", (_e, id: string) => channelBridges.remove(String(id || "")));
  ipcMain.handle("channels:test", (_e, id: string, text?: string) => channelBridges.testSend(String(id || ""), text));
  ipcMain.handle("channels:startPairing", (_e, id: string) => channelBridges.startPairing(String(id || "")));
  ipcMain.handle("channels:stopPairing", (_e, id: string) => {
    channelBridges.stopPairing(String(id || ""));
    return { ok: true };
  });
  ipcMain.handle("channels:pairingState", (_e, id: string) => channelBridges.getPairingState(String(id || "")));
  channelBridges.setOnStateChange(() => sendUi("app:changed", "channels"));

  // ---- 上下文占用统计 & /compact 一键压缩 ----
  ipcMain.handle("sessions:contextStats", (_e, sessionId: string) => {
    const sid = String(sessionId || "");
    const s = store.getSession(sid);
    const bot = s ? store.getBot(s.botId) : undefined;
    const prov = s?.modelOverride?.providerId
      ? providers.get(s.modelOverride.providerId)
      : bot?.providerId ? providers.get(bot.providerId) : providers.getDefault();
    const model = s?.modelOverride?.model || bot?.model || prov?.model || "";
    return getSessionContextStats(store, sid, model, prov ?? undefined);
  });

  ipcMain.handle("sessions:compact", async (_e, sessionId: string) => {
    const sid = String(sessionId || "");
    const s = store.getSession(sid);
    const bot = s ? store.getBot(s.botId) : undefined;
    const prov = s?.modelOverride?.providerId
      ? providers.get(s.modelOverride.providerId)
      : bot?.providerId ? providers.get(bot.providerId) : providers.getDefault();
    const summarize = prov
      ? async (transcript: string): Promise<string | null> => {
          const res = await providers.complete(prov, {
            system: "你是对话上下文压缩助手。请把以下历史对话提炼为结构化中文摘要，保留：1) 用户目标与约束；2) 已完成的改动/文件路径/决策；3) 尚未解决的问题。控制在 400 字以内，不要客套。",
            user: transcript,
            model: s?.modelOverride?.model || bot?.model || prov.model,
          });
          return res.text?.trim() || null;
        }
      : undefined;
    const r = await compactSession(store, sid, { keepRecent: 4, summarize });
    const mainWin = getMainWin();
    if (r.ok && mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send("threads:changed", { botId: s?.botId });
    }
    return r;
  });

  // ---- 本地知识库 RAG v2（支持文件夹 + 单文件、PDFKit 提取、项目绑定与 BM25+语义混合检索） ----
  knowledgeBase.startWatching(() => sendUi("app:changed", "kb"));
  app.on("before-quit", () => knowledgeBase.dispose());
  ipcMain.handle("kb:list", (_e, projectId?: string) => knowledgeBase.listFolders(projectId ? String(projectId) : undefined));
  ipcMain.handle("kb:status", () => knowledgeBase.semanticStatus());
  ipcMain.handle("kb:addFolder", (_e, folderPath: string, opts?: { name?: string; projectId?: string }) => {
    const folder = knowledgeBase.addFolder(String(folderPath || ""), opts);
    knowledgeBase.watchFolder(folder.id, () => sendUi("app:changed", "kb"));
    return folder;
  });
  ipcMain.handle("kb:addFile", (_e, filePath: string, opts?: { name?: string; projectId?: string }) => {
    const item = knowledgeBase.addFile(String(filePath || ""), opts);
    knowledgeBase.watchFolder(item.id, () => sendUi("app:changed", "kb"));
    return item;
  });
  ipcMain.handle("kb:updateFolder", (_e, id: string, patch: { name?: string; projectId?: string | null }) =>
    knowledgeBase.updateFolder(String(id || ""), patch || {}));
  ipcMain.handle("kb:removeFolder", (_e, id: string) => knowledgeBase.removeFolder(String(id || "")));
  ipcMain.handle("kb:reindex", (_e, id?: string) => (id ? knowledgeBase.reindexFolder(String(id)) : knowledgeBase.reindexAll()));
  ipcMain.handle("kb:search", (_e, query: string, opts?: { limit?: number; folderId?: string; projectId?: string }) =>
    knowledgeBase.searchHybrid(String(query || ""), opts));
  ipcMain.handle("kb:pickFolder", async () => {
    const mainWin = getMainWin();
    const r = await dialog.showOpenDialog(mainWin!, { title: "选择要索引的本地知识库文件夹", properties: ["openDirectory"] });
    if (r.canceled || !r.filePaths[0]) return null;
    try { return realpathSync(r.filePaths[0]); } catch { return r.filePaths[0]; }
  });
  ipcMain.handle("kb:pickFiles", async () => {
    const mainWin = getMainWin();
    const r = await dialog.showOpenDialog(mainWin!, {
      title: "选择要加入知识库的文档或代码文件",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "文档与代码", extensions: ["pdf", "docx", "doc", "rtf", "odt", "md", "markdown", "txt", "csv", "json", "yaml", "yml", "ts", "tsx", "js", "py", "go", "rs", "java", "swift", "sql", "html"] },
      ],
    });
    if (r.canceled || !r.filePaths.length) return [];
    return r.filePaths.map((p) => { try { return realpathSync(p); } catch { return p; } });
  });
  ipcMain.handle("kb:openFile", async (_e, filePath: string, revealOnly?: boolean) => {
    const p = String(filePath || "").trim();
    if (!p) return false;
    if (revealOnly) {
      shell.showItemInFolder(p);
      return true;
    }
    const err = await shell.openPath(p);
    return !err;
  });

  return { channelBridges };
}
