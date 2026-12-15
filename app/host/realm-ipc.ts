/* 灵境 2.0：经典 Presence（CRUD/音色克隆/流式对话）+ 空间指挥舱（摄像头/双源视觉/全双工 Realtime/HUD 投影/视觉纪要） */
import { ipcMain, dialog, systemPreferences, desktopCapturer, type BrowserWindow } from "electron";
import { cpSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { Store } from "../../core/store";
import type { ProviderCenter } from "../../core/provider-center";
import type { BotRuntime } from "../../core/bot-runtime";
import type { MemorySystem } from "../../core/memory-system";
import type { IssueBoard } from "../../core/issue-board";
import type { BudgetGovernor } from "../../core/budget-governor";
import type { PetSkinRegistry } from "../../core/pet-skin";
import { EMOJI_FALLBACK } from "../../core/pet-skin";
import type { ContentBlock } from "../../core/types";
import { MediaPipeAssetManager, type MediaPipeModelId } from "../../core/realm/mediapipe-assets";
import { RealmStore } from "../../core/realm/store";
import { RealmRuntime } from "../../core/realm/runtime";
import { buildPresenceSystemPrompt } from "../../core/realm/prompt";
import { PRESENCE_CONSENT_STATEMENT, type TtsConfig } from "../../core/realm/types";
import type { CreatePresenceInput } from "../../core/realm/runtime";
import { detectCompatibleRealtimeProvider, RealmRealtimeSession } from "../../core/realm/realtime-session";
import { registerRealmHudTools } from "../../core/realm/hud-tools";
import { inferRealmEmotion, StreamingSentenceSplitter } from "../../core/realm/sentence-tts-queue";
import { evaluateVisualGate, isLocalUrl, type VisionPolicy } from "../../core/realm/visual-gate";
import { synthesizeSpeechDataUrl } from "../../core/local-voice";
import type {
  HudProjectCommand,
  RealmRealtimeConfig,
  RealmRealtimeEvent,
  RealmSpatialSettings,
  RealmStreamDeltaEvent,
  RealmVisualMemoryInput,
} from "../../shared/realm-hud";

const DEFAULT_SPATIAL_SETTINGS: RealmSpatialSettings = {
  mode: "spatial",
  layout: "wings",
  opticalTone: "obsidian",
  avatarMode: "companion",
  avatarSkinId: "live2d-hiyori",
  depthLayering: true,
  headParallax: true,
  gestureControl: true,
  calmMotion: false,
  visionPolicy: "on-demand",
  speakerEchoGuard: "auto",
  autoStartMedia: false,
};

const SPATIAL_HUD_SYSTEM_GUIDE = [
  "你当前运行在 Harness OS v5「灵境 2.0 · J.A.R.V.I.S. 全息空间指挥舱」中，正通过语音与视频与用户实时协同。",
  "回复原则：",
  "1. 语音口播回复保持自然、凝练、有节奏（常规 1–4 句），避免长篇大论念代码或链接；复杂信息优先投影到右侧全息阅读舱。",
  "2. 当你要展示代码 Diff、系统架构图、Markdown 文档、视觉画面解析或可交互 HTML 微组件时，请直接调用 `hud.project` 工具（如 kind=canvas-visual / diff-review / generative-widget / vision-callout），让用户一眼可见并直接操作。",
  "3. 若用户要求「看清/宽屏审阅」可调用 `hud.layout({ preset: 'review' })`；要求「清屏/专注聊天」可调用 `hud.layout({ preset: 'focus' })` 或 `hud.dismiss({ widgetId: 'all' })`。",
].join("\n");

export function registerRealmIpc(deps: {
  home: string;
  store: Store;
  providers: ProviderCenter;
  keyCipher: { encrypt(s: string): string };
  openStoredKey: (v: unknown) => string;
  getMainWin: () => BrowserWindow | null;
  getAllWindows?: () => BrowserWindow[];
  botRuntime?: BotRuntime;
  memory?: MemorySystem;
  issueBoard?: IssueBoard;
  budgetGovernor?: BudgetGovernor;
  canvasDocs?: Map<string, string>;
  mediaPipeAssets?: MediaPipeAssetManager;
  petSkins?: PetSkinRegistry;
}) {
  const { store, providers, keyCipher, openStoredKey, getMainWin, getAllWindows, botRuntime, memory, issueBoard, budgetGovernor, canvasDocs, mediaPipeAssets, petSkins } = deps;
  const mpAssets = mediaPipeAssets ?? new MediaPipeAssetManager(deps.home);
  const realm = new RealmStore(deps.home);
  const runtime = new RealmRuntime(
    realm,
    store,
    providers,
    () => {
      const c = store.readConfig().tts as TtsConfig | undefined;
      return c?.baseUrl ? c : null;
    },
    openStoredKey,
  );

  const broadcast = (channel: string, payload: unknown) => {
    const wins = getAllWindows ? getAllWindows() : [getMainWin()].filter(Boolean) as BrowserWindow[];
    for (const w of wins) {
      if (w && !w.isDestroyed()) {
        try {
          w.webContents.send(channel, payload);
        } catch {
          /* ignore */
        }
      }
    }
  };

  const notify = () => broadcast("app:changed", "realm");
  const emitHud = (cmd: HudProjectCommand) => {
    let outbound = cmd;
    if (
      canvasDocs &&
      (cmd.op === "project" || cmd.op === "update") &&
      cmd.kind === "generative-widget" &&
      typeof cmd.payload?.html === "string" &&
      cmd.payload.html.trim()
    ) {
      const docId = `${(cmd.widgetId || "w").replace(/[^a-zA-Z0-9_-]/g, "")}-${Date.now().toString(36)}`;
      canvasDocs.set(docId, cmd.payload.html);
      // 上限 24 份防内存泄漏
      if (canvasDocs.size > 24) {
        const oldest = canvasDocs.keys().next().value;
        if (oldest) canvasDocs.delete(oldest);
      }
      outbound = {
        ...cmd,
        payload: { ...cmd.payload, canvasUrl: `harness-canvas://widget/${docId}` },
      };
    }
    broadcast("realm:hud-command", outbound);
  };
  const emitStream = (ev: RealmStreamDeltaEvent) => broadcast("realm:stream-delta", ev);
  const emitRealtime = (ev: RealmRealtimeEvent) => broadcast("realm:realtime-event", ev);

  // 注册 hud.* 空间投影工具到 BotRuntime（原生 JSON Schema，不污染非灵境调用）
  if (botRuntime) {
    registerRealmHudTools(botRuntime.toolRegistry(), emitHud);
  }

  // 活跃流式回合中止控制器（支持 Barge-in 毫秒级打断）
  const activeTurns = new Map<string, AbortController>();
  let activeRealtime: RealmRealtimeSession | null = null;

  const isAirGap = () => Boolean(budgetGovernor?.get().airGapMode);

  const resolveVoiceTts = () => {
    const tts = store.readConfig().tts as
      | { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string; voice?: string; localVoice?: string; localRate?: number }
      | undefined;
    if (!tts) return { mode: "local" as const, localVoice: "auto", localRate: 195 };
    const apiKey = tts.apiKey ? openStoredKey(tts.apiKey) : "";
    const inferredMode = tts.mode ?? (tts.baseUrl && (apiKey || isLocalUrl(tts.baseUrl)) ? "api" : "local");
    return {
      mode: inferredMode,
      baseUrl: tts.baseUrl,
      apiKey,
      model: tts.model,
      voice: tts.voice,
      localVoice: tts.localVoice || "auto",
      localRate: typeof tts.localRate === "number" ? tts.localRate : 195,
    };
  };

  // ---- G8 经典 Presence IPC（100% 向下兼容） ----

  ipcMain.handle("realm:consentText", () => PRESENCE_CONSENT_STATEMENT);
  ipcMain.handle("realm:list", (_e, includeArchived?: boolean) => realm.list(!!includeArchived));
  ipcMain.handle("realm:get", (_e, id: string) => realm.get(id) ?? null);

  ipcMain.handle("realm:create", (_e, input: CreatePresenceInput) => {
    const p = runtime.create(input);
    notify();
    return p;
  });

  ipcMain.handle("realm:update", (_e, id: string, patch: {
    name?: string; relation?: string; bio?: string; styleNotes?: string; corpus?: string; providerId?: string;
  }) => {
    const p = realm.update(id, patch);
    notify();
    return p;
  });

  ipcMain.handle("realm:archive", (_e, id: string) => {
    const p = realm.archive(id);
    notify();
    return p;
  });

  ipcMain.handle("realm:remove", (_e, id: string) => {
    realm.remove(id);
    notify();
  });

  ipcMain.handle("realm:ttsConfig", (_e, cfg?: TtsConfig & { apiKey?: string }) => {
    const all = store.readConfig();
    const cur = all.tts as TtsConfig | undefined;
    if (cfg) {
      if (!cfg.baseUrl?.trim() || !cfg.model?.trim()) throw new Error("请填写 Base URL 和模型名");
      const next: TtsConfig = {
        baseUrl: cfg.baseUrl.trim(),
        model: cfg.model.trim(),
        apiKey: cfg.apiKey === "__keep__" ? cur?.apiKey ?? "" : cfg.apiKey ? keyCipher.encrypt(cfg.apiKey) : "",
        cloneMode: cfg.cloneMode,
        uploadPath: cfg.uploadPath?.trim() || undefined,
        defaultVoice: cfg.defaultVoice?.trim() || undefined,
      };
      store.writeConfig({ ...all, tts: next });
      return { ...next, apiKey: next.apiKey ? "***" : "" };
    }
    return cur ? { ...cur, apiKey: cur.apiKey ? "***" : "" } : null;
  });

  ipcMain.handle("realm:setPresetVoice", async (_e, presenceId: string, voiceName: string) => {
    const p = await runtime.bindVoice(presenceId, { refText: voiceName, voiceName });
    notify();
    return p;
  });

  ipcMain.handle("realm:cloneVoice", async (_e, presenceId: string, refText: string) => {
    const win = getMainWin();
    const opts = {
      title: "选择参考录音（建议 8–10 秒、单人、无背景噪音）",
      properties: ["openFile"] as Array<"openFile">,
      filters: [{ name: "音频", extensions: ["mp3", "wav", "m4a", "webm", "ogg", "opus"] }],
    };
    const r = win && !win.isDestroyed()
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    const src = r.filePaths[0];
    const buf = readFileSync(src);
    const ext = extname(src).slice(1) || "mp3";
    const refPath = realm.saveRefAudio(presenceId, buf, ext);
    const p = await runtime.bindVoice(presenceId, { refPath, refText: refText || "" });
    notify();
    return p;
  });

  ipcMain.handle("realm:cloneVoiceBuf", async (_e, presenceId: string, audio: ArrayBuffer, mime: string, refText: string) => {
    const ext = mime.includes("wav") ? "wav" : mime.includes("mp4") || mime.includes("m4a") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
    const refPath = realm.saveRefAudio(presenceId, Buffer.from(audio), ext);
    const p = await runtime.bindVoice(presenceId, { refPath, refText: refText || "" });
    notify();
    return p;
  });

  ipcMain.handle("realm:previewVoice", async (_e, presenceId: string, text?: string) => {
    return runtime.previewVoice(presenceId, text);
  });

  ipcMain.handle("realm:chat", async (_e, presenceId: string, text: string, sessionId?: string) => {
    const result = await runtime.turn(presenceId, text, sessionId);
    notify();
    return result;
  });

  ipcMain.handle("realm:messages", (_e, sessionId: string) => store.listMessages(sessionId));
  ipcMain.handle("realm:sessions", (_e, presenceId: string) =>
    store.listSessions(`presence:${presenceId}`));

  // ---- 灵境 2.0：媒体权限、屏幕双源、空间配置与 HUD 总线 ----

  ipcMain.handle("realm:cameraAccess", async () => {
    if (process.platform !== "darwin") return { granted: true, status: "granted" };
    const before = systemPreferences.getMediaAccessStatus("camera");
    if (before === "granted") return { granted: true, status: "granted" };
    const granted = await systemPreferences.askForMediaAccess("camera").catch(() => false);
    const status = systemPreferences.getMediaAccessStatus("camera");
    return { granted: Boolean(granted), status };
  });

  ipcMain.handle("realm:mediaStatus", () => {
    const isMac = process.platform === "darwin";
    return {
      camera: isMac ? systemPreferences.getMediaAccessStatus("camera") : "granted",
      microphone: isMac ? systemPreferences.getMediaAccessStatus("microphone") : "granted",
      screen: isMac ? systemPreferences.getMediaAccessStatus("screen") : "granted",
      airGapMode: isAirGap(),
      live2dAvailable: true,
    };
  });

  ipcMain.handle("realm:screenSources", async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 480, height: 300 },
        fetchWindowIcons: false,
      });
      return sources.slice(0, 18).map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith("screen:") ? "screen" : "window",
        thumbnail: s.thumbnail.toDataURL(),
      }));
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle("realm:captureScreenFrame", async (_e, sourceId?: string) => {
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 1280, height: 800 },
    });
    const hit = (sourceId ? sources.find((s) => s.id === sourceId) : sources[0]) ?? sources[0];
    if (!hit) return null;
    const jpeg = hit.thumbnail.toJPEG(78);
    return {
      id: hit.id,
      name: hit.name,
      dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    };
  });

  ipcMain.handle("realm:spatialSettings", (_e, patch?: Partial<RealmSpatialSettings>) => {
    const all = store.readConfig();
    const cur = { ...DEFAULT_SPATIAL_SETTINGS, ...((all.realmSpatial as Partial<RealmSpatialSettings>) ?? {}) };
    if (!patch) return cur;
    const next: RealmSpatialSettings = { ...cur, ...patch };
    store.writeConfig({ ...all, realmSpatial: next });
    return next;
  });

  ipcMain.handle("realm:hudDispatch", (_e, cmd: HudProjectCommand) => {
    emitHud(cmd);
    return { ok: true };
  });

  // ---- 灵境 2.0：流式全双工对话（指挥官全息模式 BotRuntime + 私密 Presence 模式） ----

  ipcMain.handle("realm:abortTurn", (_e, turnId?: string) => {
    if (turnId && activeTurns.has(turnId)) {
      activeTurns.get(turnId)!.abort("barge_in");
      activeTurns.delete(turnId);
      return { ok: true, aborted: 1 };
    }
    let aborted = 0;
    for (const [id, ctrl] of activeTurns) {
      ctrl.abort("barge_in");
      activeTurns.delete(id);
      aborted++;
    }
    return { ok: true, aborted };
  });

  ipcMain.handle(
    "realm:streamChat",
    async (
      _e,
      req: {
        turnId?: string;
        mode: "spatial" | "presence";
        botId?: string;
        presenceId?: string;
        sessionId?: string;
        text: string;
        images?: string[];
        speak?: boolean;
        visionPolicy?: VisionPolicy;
        explicitScan?: boolean;
        motionDelta?: number;
      },
    ) => {
      const turnId = req.turnId || `rt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      // 打断上一个在途回合，保证新指令瞬时接管
      for (const [oldId, oldCtrl] of activeTurns) {
        oldCtrl.abort("superseded");
        activeTurns.delete(oldId);
      }
      const ctrl = new AbortController();
      activeTurns.set(turnId, ctrl);

      const userText = String(req.text || "").trim();
      if (!userText) {
        activeTurns.delete(turnId);
        throw new Error("请输入或说出内容");
      }

      try {
        // 1. 私密 Presence 模式（严守边界：未选人物直接提示，绝不静默落入助手 Bot 模式）
        if (req.mode === "presence") {
          if (!req.presenceId) {
            throw new Error("请先在「私密灵境 → 管理」中创建或选择一位人物");
          }
          const p = realm.get(req.presenceId);
          const prov = p ? providers.get(p.providerId) : null;
          const gate = evaluateVisualGate({
            policy: req.visionPolicy ?? "on-demand",
            userText,
            explicitScan: req.explicitScan,
            motionDelta: req.motionDelta,
            isLocalEndpoint: prov ? isLocalUrl(prov.baseUrl) : false,
            airGapMode: isAirGap(),
          });
          const frames = gate.allowFrame ? (req.images ?? []).slice(0, 2) : [];
          const res = await runtime.streamTurn(
            req.presenceId,
            {
              text: userText,
              sessionId: req.sessionId,
              images: frames,
              speak: req.speak !== false,
              signal: ctrl.signal,
            },
            {
              onTextDelta: (delta) =>
                emitStream({ turnId, sessionId: req.sessionId || "", presenceId: req.presenceId, type: "text_delta", text: delta }),
              onSentence: (sentence) =>
                emitStream({ turnId, sessionId: req.sessionId || "", presenceId: req.presenceId, type: "sentence", text: sentence }),
              onAudioChunk: (chunk) =>
                emitStream({
                  turnId,
                  sessionId: req.sessionId || "",
                  presenceId: req.presenceId,
                  type: "audio",
                  audioDataUrl: chunk.dataUrl,
                  audioPath: chunk.audioPath,
                  engine: chunk.engine,
                }),
              onEmotion: (emotion) =>
                emitStream({ turnId, sessionId: req.sessionId || "", presenceId: req.presenceId, type: "emotion", emotion }),
            },
          );
          emitStream({ turnId, sessionId: res.sessionId, presenceId: req.presenceId, type: "done", text: res.text });
          notify();
          return { ok: true, turnId, sessionId: res.sessionId, text: res.text, visionReason: gate.reason };
        }

        // 2. 指挥官空间模式（直连 BotRuntime 完整工具链 + hud.* 空间投影 + 句级流式 TTS）
        if (!botRuntime) throw new Error("BotRuntime 未就绪");
        const allBots = store.listBots();
        const bot =
          (req.botId ? store.getBot(req.botId) : null) ??
          allBots.find((b) => b.isMaster) ??
          allBots[0];
        if (!bot) throw new Error("请先创建一个主控智能体");

        const sid = req.sessionId || `realm-spatial-${bot.id}`;
        store.ensureSession(sid, bot.id, `灵境指挥舱 · ${bot.name}`);

        const prov = (bot.providerId ? providers.get(bot.providerId) : null) ?? providers.getDefault();
        const gate = evaluateVisualGate({
          policy: req.visionPolicy ?? "on-demand",
          userText,
          explicitScan: req.explicitScan,
          motionDelta: req.motionDelta,
          isLocalEndpoint: prov ? (prov.kind === "cli" && !prov.baseUrl ? true : isLocalUrl(prov.baseUrl)) : false,
          airGapMode: isAirGap(),
        });
        const frames = gate.allowFrame ? (req.images ?? []).slice(0, 2) : [];
        const blocks: ContentBlock[] = [{ type: "text", text: userText }];
        for (const img of frames) {
          if (typeof img === "string" && img.startsWith("data:image/")) {
            blocks.push({ type: "image", dataUrl: img });
          }
        }

        const splitter = new StreamingSentenceSplitter();
        const shouldSpeak = req.speak !== false;
        const ttsCfg = resolveVoiceTts();
        let ttsChain = Promise.resolve();
        const ttsTasks: Promise<void>[] = [];

        const enqueueSpeak = (sentence: string) => {
          if (!sentence || ctrl.signal.aborted) return;
          emitStream({ turnId, sessionId: sid, botId: bot.id, type: "sentence", text: sentence });
          if (!shouldSpeak) return;
          const synthPromise = synthesizeSpeechDataUrl(sentence, ttsCfg).catch(() => ({ ok: false as const, dataUrl: undefined, engine: undefined }));
          ttsChain = ttsChain.then(async () => {
            const out = await synthPromise;
            if (ctrl.signal.aborted) return;
            if (out.ok && out.dataUrl) {
              emitStream({
                turnId,
                sessionId: sid,
                botId: bot.id,
                type: "audio",
                audioDataUrl: out.dataUrl,
                engine: out.engine,
              });
            }
          });
          ttsTasks.push(ttsChain);
        };

        const out = await botRuntime.handleStream(
          {
            bot,
            from: "user",
            text: userText,
            content: blocks.length > 1 ? blocks : userText,
            sessionId: sid,
          },
          {
            signal: ctrl.signal,
            extraSystem: SPATIAL_HUD_SYSTEM_GUIDE,
            onBlock: (b) => {
              if (ctrl.signal.aborted) return;
              if (b.type === "text" && b.text) {
                emitStream({ turnId, sessionId: sid, botId: bot.id, type: "text_delta", text: b.text });
                for (const s of splitter.push(b.text)) enqueueSpeak(s);
              }
            },
          },
        );

        const finalText = (out.text || "").trim();
        if (!ctrl.signal.aborted) {
          for (const s of splitter.flush()) enqueueSpeak(s);
          emitStream({ turnId, sessionId: sid, botId: bot.id, type: "emotion", emotion: inferRealmEmotion(finalText) });
        }
        await Promise.allSettled(ttsTasks);
        emitStream({ turnId, sessionId: sid, botId: bot.id, type: "done", text: finalText });
        return { ok: true, turnId, sessionId: sid, botId: bot.id, text: finalText, visionReason: gate.reason };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!ctrl.signal.aborted) {
          emitStream({ turnId, sessionId: req.sessionId || "", type: "error", error: msg });
        }
        throw e;
      } finally {
        if (activeTurns.get(turnId) === ctrl) activeTurns.delete(turnId);
      }
    },
  );

  // ---- 灵境 2.0：Track 1 原生全双工 Realtime 会话主进程代理 ----

  ipcMain.handle("realm:realtimeConfig", (_e, cfg?: RealmRealtimeConfig) => {
    const all = store.readConfig();
    const cur = (all.realmRealtime as RealmRealtimeConfig | undefined) ?? {
      protocol: "stream-pipeline",
      visionPolicy: "on-demand",
    };
    const detected = detectCompatibleRealtimeProvider(store.listProviders(), undefined, openStoredKey);
    const inheritedProvider = detected
      ? {
          protocol: detected.protocol,
          providerId: detected.providerId,
          providerName: detected.providerName,
          model: detected.model,
          voice: detected.voice,
        }
      : null;

    if (!cfg) {
      return { ...cur, apiKey: cur.apiKey ? "***" : "", inheritedProvider };
    }
    const next: RealmRealtimeConfig = {
      protocol: cfg.protocol || cur.protocol || "stream-pipeline",
      baseUrl: cfg.baseUrl !== undefined ? cfg.baseUrl.trim() : cur.baseUrl,
      model: cfg.model !== undefined ? cfg.model.trim() : cur.model,
      voice: cfg.voice !== undefined ? cfg.voice.trim() : cur.voice,
      visionPolicy: cfg.visionPolicy ?? cur.visionPolicy ?? "on-demand",
      apiKey:
        cfg.apiKey === undefined || cfg.apiKey === "__keep__"
          ? cur.apiKey ?? ""
          : cfg.apiKey
            ? keyCipher.encrypt(cfg.apiKey)
            : "",
    };
    store.writeConfig({ ...all, realmRealtime: next });
    return { ...next, apiKey: next.apiKey ? "***" : "", inheritedProvider };
  });

  ipcMain.handle(
    "realm:realtimeConnect",
    async (_e, opts?: { sessionId?: string; systemPrompt?: string; presenceId?: string; protocol?: RealmRealtimeConfig["protocol"] }) => {
      if (activeRealtime) {
        activeRealtime.close();
        activeRealtime = null;
      }
      const raw = (store.readConfig().realmRealtime as RealmRealtimeConfig | undefined) ?? {
        protocol: "stream-pipeline",
      };
      const targetProto = opts?.protocol || raw.protocol || "stream-pipeline";
      if (targetProto === "stream-pipeline") {
        return { ok: true, protocol: "stream-pipeline" };
      }

      const inherited = detectCompatibleRealtimeProvider(store.listProviders(), targetProto, openStoredKey);
      const explicitKey = raw.apiKey ? openStoredKey(raw.apiKey) : "";
      const resolved: RealmRealtimeConfig = {
        ...raw,
        protocol: targetProto,
        model: raw.model || inherited?.model,
        voice: raw.voice || inherited?.voice,
        apiKey: explicitKey || inherited?.apiKey || "",
      };
      let sysPrompt = opts?.systemPrompt || SPATIAL_HUD_SYSTEM_GUIDE;
      if (opts?.presenceId) {
        const p = realm.get(opts.presenceId);
        if (p && !p.archived) {
          sysPrompt = buildPresenceSystemPrompt(p);
        }
      }
      const sid = opts?.sessionId || `realm-rt-${Date.now().toString(36)}`;
      const sess = new RealmRealtimeSession({
        sessionId: sid,
        config: resolved,
        systemPrompt: sysPrompt,
        airGapMode: isAirGap(),
        onEvent: emitRealtime,
        onHudCommand: opts?.presenceId ? undefined : emitHud,
      });
      await sess.connect();
      activeRealtime = sess;
      return { ok: true, sessionId: sid, protocol: resolved.protocol };
    },
  );

  ipcMain.handle("realm:realtimeSendAudio", (_e, pcmBase64: string, sampleRate = 16000) => {
    activeRealtime?.sendAudioChunk(pcmBase64, sampleRate);
    return { ok: Boolean(activeRealtime?.active) };
  });

  ipcMain.handle("realm:realtimeSendFrame", (_e, jpegBase64: string) => {
    if (isAirGap()) return { ok: false, blockedByAirGap: true };
    activeRealtime?.sendVideoFrame(jpegBase64);
    return { ok: Boolean(activeRealtime?.active) };
  });

  ipcMain.handle("realm:realtimeSendText", (_e, text: string) => {
    activeRealtime?.sendText(text);
    return { ok: Boolean(activeRealtime?.active) };
  });

  ipcMain.handle("realm:realtimeInterrupt", () => {
    activeRealtime?.interrupt();
    return { ok: true };
  });

  ipcMain.handle("realm:realtimeDisconnect", () => {
    activeRealtime?.close();
    activeRealtime = null;
    return { ok: true };
  });

  // ---- 灵境 2.0：视觉纪要沉淀进记忆星云与任务看板 ----

  ipcMain.handle("realm:saveVisualMemory", (_e, input: RealmVisualMemoryInput) => {
    const title = String(input.title || "灵境空间会议纪要").trim();
    const summary = String(input.summary || "").trim();
    if (!summary) throw new Error("纪要内容不能为空");
    const decisions = (input.decisions ?? []).map((d) => String(d).trim()).filter(Boolean);
    const content = [
      `【灵境视觉纪要】${title}`,
      summary,
      decisions.length ? `行动结论：\n${decisions.map((d) => `- ${d}`).join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    let memorySaved = false;
    if (memory && input.botId) {
      memory.add(input.botId, { kind: "fact", content });
      memorySaved = true;
      broadcast("app:changed", "memory");
    }

    let issueId: string | undefined;
    if (input.createIssue && issueBoard) {
      const created = issueBoard.create({
        title,
        description: content,
        assigneeBotId: input.botId || undefined,
        priority: "medium",
        labels: ["灵境纪要"],
      });
      issueId = created.id;
      broadcast("app:changed", "issues");
    }

    return { ok: true, memorySaved, issueId };
  });

  // ---- 灵境 2.0 极限升级：本地 MediaPipe 神经视觉模型管理 & 任意本地 Live2D (.model3.json) 一键导入 ----

  ipcMain.handle("realm:visionModelsStatus", () => ({
    wasmBaseUrl: "harness-model://wasm",
    airGapMode: isAirGap(),
    models: mpAssets.statusAll(),
  }));

  ipcMain.handle("realm:ensureVisionModels", async (_e, ids?: MediaPipeModelId[]) => {
    const requested: MediaPipeModelId[] = Array.isArray(ids) && ids.length > 0 ? ids : ["selfie", "face", "hand"];
    const valid = requested.filter((x): x is MediaPipeModelId => x === "selfie" || x === "face" || x === "hand");
    const results = [];
    for (const id of valid) {
      const st = await mpAssets.ensureModel(id, {
        airGapMode: isAirGap(),
        onProgress: (ev) => broadcast("realm:model-progress", ev),
      });
      results.push(st);
    }
    return {
      ok: true,
      wasmBaseUrl: "harness-model://wasm",
      models: mpAssets.statusAll(),
      downloaded: results.map((r) => r.id),
    };
  });

  ipcMain.handle("realm:importLive2dModel", async () => {
    const win = getMainWin();
    const opts = {
      title: "选择 Live2D 模型入口文件（*.model3.json）",
      properties: ["openFile"] as Array<"openFile">,
      filters: [{ name: "Live2D Cubism 4 模型", extensions: ["json"] }],
    };
    const picked = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (picked.canceled || !picked.filePaths[0]) return null;
    const modelFile = picked.filePaths[0];
    if (!modelFile.toLowerCase().endsWith(".model3.json")) {
      throw new Error("请选择 Cubism 4 规范的 *.model3.json 文件");
    }
    const rawJson = JSON.parse(readFileSync(modelFile, "utf8")) as { FileReferences?: { Moc?: string } };
    if (!rawJson?.FileReferences?.Moc) {
      throw new Error("无效的 Live2D model3.json（缺少 FileReferences.Moc）");
    }
    const srcDir = dirname(modelFile);
    const stat = statSync(modelFile);
    if (stat.size > 5 * 1024 * 1024) throw new Error("model3.json 异常过大");

    const baseName = basename(modelFile, ".model3.json").replace(/\.model3$/i, "");
    const safeSlug = `live2d-custom-${baseName.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-").slice(0, 32)}-${Date.now().toString(36).slice(-4)}`;
    const destDir = join(deps.home, "realm", "live2d", safeSlug);
    mkdirSync(destDir, { recursive: true });
    cpSync(srcDir, destDir, { recursive: true });
    const modelUrl = `harness-model://live2d/${safeSlug}/${encodeURIComponent(basename(modelFile))}`;

    const skin = {
      id: safeSlug,
      name: `${baseName}（自定义 Live2D）`,
      color: "#38bdf8",
      desc: "用户本地导入的 Live2D Cubism 4 皮套模型",
      fps: 2,
      frames: EMOJI_FALLBACK,
      live2d: { model: modelUrl },
    };
    petSkins?.register(skin);
    broadcast("app:changed", "skins");
    return { ok: true, id: skin.id, name: skin.name, model: modelUrl };
  });

  return { realm, runtime, emitHud };
}

// re-export for typing in create handler
export type { CreatePresenceInput };
